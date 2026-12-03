// Student results portal: shared logic (v3.3).
//
// How it stays private without a server
// -------------------------------------
// Students never read attempts, results or the student list. Staff
// dashboards PUBLISH one small summary document per student:
//
//   studentPortal/{docId}   only what the Admin allows students to see
//                           (marks, percentages, statuses). Never questions,
//                           answers, answer sheets or teacher notes.
//   portalKeys/{studentId}  { code, docId, grade, section, rollNo, name }
//                           staff only: the student's access code.
//
// docId = SHA-256("ees-portal|grade|section|roll|ACCESS-CODE"). The student
// types grade, section, roll number and the access code from their slip; the
// page computes the id and reads that ONE document. Listing the collection is
// refused by the rules, so nobody can browse other students, and guessing a
// document means guessing a random 8-character code (about 850 billion
// possibilities per student).
//
// The rules also refuse the document when the portal is switched off, or when
// it was published under older visibility settings (its version differs from
// settings/portal.version): changing what students may see hides every
// summary at once until it is published again with the new settings.
//
// Assignment completion tracking (the calculation used here)
// ---------------------------------------------------------
// A quiz is ASSIGNED to a student when it is for the student's grade (and
// section, or all sections), is not archived, and has been opened for
// students at least once (firstOpenedAt, or open now). A quiz the student
// attempted always counts. For each assigned quiz the student's latest
// attempt decides the status:
//   graded       submitted, graded with the current answer key, not declined
//   pending      submitted, waiting for (re)grading
//   attention    the teacher declined the submission
//   in_progress  started, not submitted
//   not_attempted
// Completed = graded + pending. Remaining = assigned - completed.
// Overall % = marks obtained (graded) / total marks of ALL assigned quizzes:
// a quiz not attempted counts as 0, never as "left out".

import { db, doc, getDoc, getDocs, collection, query, where, writeBatch, serverTimestamp, deleteDoc, setDoc } from "./firebase.js";
import { needsGrading } from "./grading.js";

export const PORTAL_DOC = ["settings", "portal"];

export const INFO_FIELDS = [
  ["name", "Student name"],
  ["assigned", "Number of assigned assessments"],
  ["completed", "Number of completed assessments"],
  ["remaining", "Number of remaining assessments"],
  ["pending", "Pending grading (count and status)"],
  ["completion", "Completion percentage"],
  ["overall", "Overall marks and percentage"],
  ["possible", "Total possible marks"],
  ["scores", "Individual quiz scores"],
  ["statuses", "Assessment statuses"],
  ["charts", "Performance charts"]
];

export const PORTAL_DEFAULTS = {
  enabled: false,
  version: 1,
  categories: {},        // tabId -> true (visible) / false (hidden); missing = categoryDefault
  categoryDefault: true,
  noTabVisible: true,    // quizzes in no tab
  aggregates: "visible", // "visible": totals use only visible assessments; "all": every assigned one
  info: Object.fromEntries(INFO_FIELDS.map(([k]) => [k, true]))
};

export function normalizePortal(data = {}) {
  const d = data || {};
  return {
    ...PORTAL_DEFAULTS,
    ...d,
    enabled: d.enabled === true,
    version: Number.isInteger(d.version) ? d.version : 1,
    categories: d.categories && typeof d.categories === "object" ? d.categories : {},
    categoryDefault: d.categoryDefault !== false,
    noTabVisible: d.noTabVisible !== false,
    aggregates: d.aggregates === "all" ? "all" : "visible",
    info: { ...PORTAL_DEFAULTS.info, ...(d.info || {}) }
  };
}

export async function loadPortalSettings() {
  const snap = await getDoc(doc(db, ...PORTAL_DOC));
  return normalizePortal(snap.exists() ? snap.data() : {});
}

// ------------------------------------------------------------ access codes

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L
export function generateCode(length = 8) {
  const bytes = new Uint8Array(length * 2);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < bytes.length && out.length < length; i++) {
    if (bytes[i] < 248) out += ALPHABET[bytes[i] % 31]; // 248 = 8 x 31: no bias
  }
  return out.length === length ? out : generateCode(length);
}

export const cleanCode = (v) => String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
export const formatCode = (c) => cleanCode(c).replace(/(.{4})(?=.)/g, "$1-");

/** The document id of a student's summary (hex SHA-256). */
export async function portalDocId(grade, section, roll, code) {
  const text = `ees-portal|${String(grade).trim()}|${String(section).trim()}|${String(roll).trim()}|${cleanCode(code)}`;
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// -------------------------------------------------------------- visibility

/** Is a quiz visible to students? The quiz's own setting wins over its tab's. */
export function quizVisible(quiz, settings, tabIds = null) {
  if (quiz.portalVisibility === "show") return true;
  if (quiz.portalVisibility === "hide") return false;
  const cat = quiz.categoryId && (!tabIds || tabIds.has(quiz.categoryId)) ? quiz.categoryId : "";
  if (!cat) return settings.noTabVisible;
  const v = settings.categories[cat];
  return v === undefined ? settings.categoryDefault : v === true;
}

/** Quizzes assigned to a student (see the header). attemptedIds: quizzes the student attempted. */
export function assignedQuizzes(student, quizzes, attemptedIds = new Set()) {
  return quizzes.filter((q) => {
    if (attemptedIds.has(q.id)) return true;
    if (q.archived) return false;
    if (q.grade && String(q.grade) !== String(student.grade)) return false;
    // Per-section opening (v3.4): assigned once it was opened for the student's section.
    if (Array.isArray(q.openSections)) {
      const opened = [...q.openSections, ...(Array.isArray(q.openedSections) ? q.openedSections : [])].map(String);
      return opened.includes(String(student.section));
    }
    const secs = Array.isArray(q.sections) ? q.sections : [];
    if (secs.length && !secs.includes(String(student.section))) return false;
    return !!(q.active || q.firstOpenedAt);
  });
}

/** Status of one assigned quiz from the student's latest attempt and its result. */
export function assessmentStatus(attempt, result, quiz) {
  if (!attempt) return "not_attempted";
  if (attempt.status !== "submitted") return "in_progress";
  if (attempt.reviewStatus === "declined") return "attention";
  if (!result || needsGrading(attempt, result, quiz)) return "pending";
  return "graded";
}

const round1 = (n) => Math.round(n * 10) / 10;

/**
 * The full (internal) summary of one student. attempts / results: the
 * student's attempts and results. Every assigned quiz is included.
 */
export function studentSummary(student, quizzes, attempts, results) {
  const latest = new Map();
  attempts.filter((a) => !a.previousAttempt).forEach((a) => {
    const cur = latest.get(a.quizId);
    const t = (x) => x.submittedAt?.toMillis?.() || x.startedAt?.toMillis?.() || 0;
    if (!cur || t(a) > t(cur)) latest.set(a.quizId, a);
  });
  // Examinations (v4.0) have their own result access (result code + publishing),
  // so they never appear in Check My Results.
  const quizList = assignedQuizzes(student, quizzes.filter((q) => q.assessmentType !== "examination"), new Set(latest.keys()));
  const items = quizList.map((q) => {
    const a = latest.get(q.id) || null;
    const r = a ? results.get(a.id) || null : null;
    const status = assessmentStatus(a, r, q);
    const max = Number(status === "graded" ? r.totalMarks : q.totalMarks) || Number(q.totalMarks) || 0;
    const obtained = status === "graded" ? Number(r.obtainedMarks) || 0 : null;
    return {
      quizId: q.id, title: q.title || q.id, categoryId: q.categoryId || "", maxMarks: max,
      obtained, percent: status === "graded" && max ? round1((obtained / max) * 100) : null, status,
      when: (a?.submittedAt?.toMillis?.() || q.firstOpenedAt?.toMillis?.() || q.createdAt?.toMillis?.() || 0)
    };
  });
  return { items };
}

/** Totals over a list of items. */
export function totals(items) {
  const n = (s) => items.filter((i) => i.status === s).length;
  const graded = n("graded"), pending = n("pending");
  const obtained = items.reduce((s, i) => s + (i.obtained || 0), 0);
  const possible = items.reduce((s, i) => s + (i.maxMarks || 0), 0);
  // Overall % only counts graded work: quizzes not taken yet never lower it.
  const gradedPossible = items.filter((i) => i.status === "graded").reduce((s, i) => s + (i.maxMarks || 0), 0);
  return {
    assigned: items.length, completed: graded + pending, graded, pending,
    remaining: items.length - graded - pending, attention: n("attention"), notAttempted: n("not_attempted"), inProgress: n("in_progress"),
    completion: items.length ? round1(((graded + pending) / items.length) * 100) : null,
    obtained: round1(obtained), possible: round1(possible), gradedPossible: round1(gradedPossible),
    overall: gradedPossible ? round1((obtained / gradedPossible) * 100) : null
  };
}

/**
 * The document students may read: only the fields the Admin allows, only
 * visible assessments (with names). Nothing about questions or answers is
 * ever included.
 */
export function buildPortalDoc(student, summary, settings, categories, tabIds) {
  const info = settings.info;
  const visible = summary.items.filter((i) => quizVisible({ portalVisibility: i.portalVisibility, categoryId: i.categoryId }, settings, tabIds));
  const t = totals(settings.aggregates === "all" ? summary.items : visible);
  const stats = {};
  if (info.assigned) stats.assigned = t.assigned;
  if (info.completed) stats.completed = t.completed;
  if (info.remaining) stats.remaining = t.remaining;
  if (info.pending) stats.pending = t.pending;
  if (info.completion) stats.completion = t.completion;
  if (info.overall) { stats.obtained = t.obtained; stats.gradedPossible = t.gradedPossible; stats.overall = t.overall; }
  if (info.possible) stats.possible = t.possible;
  const catName = (id) => categories.find((c) => c.id === id)?.name || "";
  const items = visible.slice().sort((a, b) => a.when - b.when).map((i) => {
    const out = { title: i.title.slice(0, 120), category: catName(i.categoryId) };
    let status = i.status;
    if (status === "pending" && !info.pending) status = "completed";
    if (info.statuses) out.status = status;
    if (info.scores) {
      if (i.maxMarks) out.maxMarks = i.maxMarks;
      if (i.status === "graded") { out.obtained = i.obtained; out.percent = i.percent; }
    }
    return out;
  });
  const docData = {
    version: settings.version,
    grade: String(student.grade), section: String(student.section), rollNo: String(student.rollNo),
    student: { grade: String(student.grade), section: String(student.section), rollNo: String(student.rollNo), ...(info.name ? { name: student.name } : {}) },
    stats,
    items,
    show: { scores: !!info.scores, statuses: !!info.statuses, charts: !!info.charts, pending: !!info.pending },
    updatedAt: serverTimestamp()
  };
  if (info.charts && info.scores) {
    docData.trend = items.filter((i) => typeof i.percent === "number").slice(-20).map((i) => ({ title: i.title.slice(0, 40), percent: i.percent }));
  }
  return docData;
}

// -------------------------------------------------------------- publishing

/**
 * Publishes the summaries of the given students (staff). keys: Map
 * studentId -> portalKeys data. data: { quizzes, categories, settings,
 * attemptsByStudent: Map studentId -> attempts, results: Map attemptId -> result }.
 * A student whose class changed gets a new document id; the old one is removed.
 */
export async function publishSummaries(students, keys, data, { admin = false } = {}) {
  const tabIds = new Set(data.categories.map((c) => c.id));
  const quizzes = data.quizzes.map((q) => q);
  const visibilityOf = new Map(quizzes.map((q) => [q.id, q.portalVisibility || ""]));
  const ops = [];
  for (const s of students) {
    const key = keys.get(s.id);
    if (!key?.code) continue;
    const summary = studentSummary(s, quizzes, data.attemptsByStudent.get(s.id) || [], data.results);
    summary.items.forEach((i) => { i.portalVisibility = visibilityOf.get(i.quizId); });
    const docId = await portalDocId(s.grade, s.section, s.rollNo, key.code);
    if (!admin && key.docId !== docId) continue; // class or roll changed: the Admin publishes it (and updates the key)
    ops.push({ type: "set", ref: doc(db, "studentPortal", docId), data: buildPortalDoc(s, summary, data.settings, data.categories, tabIds) });
    if (key.docId && key.docId !== docId) ops.push({ type: "delete", ref: doc(db, "studentPortal", key.docId) });
    if (key.docId !== docId || key.grade !== String(s.grade) || key.section !== String(s.section) || key.rollNo !== String(s.rollNo) || key.name !== s.name) {
      ops.push({ type: "update", ref: doc(db, "portalKeys", s.id), data: { docId, grade: String(s.grade), section: String(s.section), rollNo: String(s.rollNo), name: s.name } });
    }
  }
  for (let i = 0; i < ops.length; i += 300) {
    const batch = writeBatch(db);
    ops.slice(i, i + 300).forEach((op) => (op.type === "set" ? batch.set(op.ref, op.data) : op.type === "delete" ? batch.delete(op.ref) : batch.update(op.ref, op.data)));
    await batch.commit();
  }
  return ops.filter((o) => o.type === "set").length;
}

/** Access codes of these students (missing ones are left out). */
export async function loadKeys(studentIds) {
  const out = new Map();
  for (let i = 0; i < studentIds.length; i += 20) {
    const snaps = await Promise.all(studentIds.slice(i, i + 20).map((id) => getDoc(doc(db, "portalKeys", id)).catch(() => null)));
    snaps.forEach((s) => { if (s?.exists()) out.set(s.id, s.data()); });
  }
  return out;
}

/** Every access code (Admin). */
export async function loadAllKeys() {
  const snap = await getDocs(collection(db, "portalKeys"));
  return new Map(snap.docs.map((d) => [d.id, d.data()]));
}

/** Gives a student a new access code (Admin). The old code stops working at once. */
export async function issueCode(student, oldKey = null) {
  const code = generateCode();
  const docId = await portalDocId(student.grade, student.section, student.rollNo, code);
  const batch = writeBatch(db);
  batch.set(doc(db, "portalKeys", student.id), { code, docId, grade: String(student.grade), section: String(student.section), rollNo: String(student.rollNo), name: student.name, issuedAt: serverTimestamp() });
  if (oldKey?.docId) batch.delete(doc(db, "studentPortal", oldKey.docId));
  await batch.commit();
  return { code, docId, grade: String(student.grade), section: String(student.section), rollNo: String(student.rollNo), name: student.name };
}

/** Removes a student's access code and their published summary (Admin). */
export async function removeCode(studentId, key) {
  const batch = writeBatch(db);
  if (key?.docId) batch.delete(doc(db, "studentPortal", key.docId));
  batch.delete(doc(db, "portalKeys", studentId));
  await batch.commit();
}

export { query, where, collection, getDocs, setDoc, deleteDoc };
