// Examinations (v4.0): shared logic for students and staff.
//
// An examination is a quiz with assessmentType "examination". Its list
// document stays public (title, subject, time, marks), but its questions are
// unlocked only by an EXAMINATION ACCESS CODE, and its results only by a
// separate RESULT ACCESS CODE plus the student's own personal code (the one
// on their Check My Results slip). No server is used: firestore.rules check
// everything, and the codes never appear in a document students can read.
//
//   examConfig/{quizId}       both codes and their state (staff only)
//   examGates/{hash}          exists while the exam code works; hash of quizId + code
//   examTries/{quizId_g_s_r}  each code try is recorded first (8 quick tries, then 1 a minute)
//   examPasses/{uid_quizId}   accepted only if the try matches a gate and the student is
//                             registered and eligible; it unlocks the questions
//   resultGates/{hash}        exists while result access is on; hash of quizId + result code
//   examResultList/{quizId}   public list: exams with result access on (withheld / published)
//   examResults/{hash}        one student's result, no answers; readable only when published
//
// Hashes are SHA-256 (hex) of texts with different prefixes, so an exam code
// can never work as a result code, and a code of one exam never opens another.

import { db, doc, getDoc, getDocs, setDoc, collection, query, where, serverTimestamp, increment } from "./firebase.js";

export const EXAM = "examination";
export const isExam = (q) => q?.assessmentType === EXAM;

/** Codes: letters and digits only, upper case (dashes and spaces are ignored). */
export const cleanExamCode = (v) => String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
export const CODE_MIN = 4, CODE_MAX = 24;

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L
/** A random code shown as XXXX-XXXX. */
export function newExamCode(length = 8) {
  const out = [];
  const bytes = new Uint8Array(length * 3);
  crypto.getRandomValues(bytes);
  for (const b of bytes) { if (b < 248 && out.length < length) out.push(ALPHABET[b % 31]); }
  if (out.length < length) return newExamCode(length);
  return out.join("").replace(/(.{4})(?=.)/g, "$1-");
}

/** Problem with a custom code, or "". */
export function codeProblem(v) {
  const c = cleanExamCode(v);
  if (!/^[A-Za-z0-9 -]*$/.test(String(v || "").trim())) return "Use letters, digits and dashes only.";
  if (c.length < CODE_MIN) return `Use at least ${CODE_MIN} letters or digits.`;
  if (c.length > CODE_MAX) return `Use at most ${CODE_MAX} letters or digits.`;
  return "";
}

async function sha256(text) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export const examGateId = (quizId, code) => sha256(`ees-exam|${quizId}|${cleanExamCode(code)}`);
export const resultGateId = (quizId, code) => sha256(`ees-result|${quizId}|${cleanExamCode(code)}`);
export const examResultId = (quizId, grade, section, roll, resultCode, personalCode) =>
  sha256(`ees-exam-result|${quizId}|${String(grade).trim()}|${String(section).trim()}|${String(roll).trim()}|${cleanExamCode(resultCode)}|${cleanExamCode(personalCode)}`);

// ------------------------------------------------------------ availability

const ms = (v) => (v?.toMillis ? v.toMillis() : v instanceof Date ? v.getTime() : v ? new Date(v).getTime() : null);
export const examFromMs = (q) => ms(q.examFrom);
export const examUntilMs = (q) => ms(q.examUntil);

/** "upcoming" | "ended" | "open" by the availability window (the open/close switch is separate). */
export function examWindowState(q, now = Date.now()) {
  const from = examFromMs(q), until = examUntilMs(q);
  if (from && now < from) return "upcoming";
  if (until && now > until) return "ended";
  return "open";
}

// ---------------------------------------------------------------- students

/**
 * Tries an examination access code for one student. One write records the
 * try (the rules limit how often), a second asks for the pass. Resolves
 * { ok: true } or { ok: false, reason: "code" | "wait" | "denied" }.
 */
export async function tryExamCode(quiz, student, code, uid) {
  const gate = await examGateId(quiz.id, code);
  const key = `${quiz.id}_${student.grade}_${student.section}_${student.roll}`;
  try {
    await setDoc(doc(db, "examTries", key), {
      uid, quizId: quiz.id, grade: student.grade, section: student.section, rollNo: student.roll,
      guess: gate, n: increment(1), at: serverTimestamp()
    }, { merge: true });
  } catch (err) {
    if (err?.code === "permission-denied") return { ok: false, reason: "wait" };
    throw err;
  }
  try {
    await setDoc(doc(db, "examPasses", `${uid}_${quiz.id}`), {
      uid, quizId: quiz.id, gate, grade: student.grade, section: student.section, rollNo: student.roll,
      studentId: student.studentId || "", at: serverTimestamp()
    });
    return { ok: true };
  } catch (err) {
    if (err?.code === "permission-denied") return { ok: false, reason: "code" };
    throw err;
  }
}

/** True when this browser already holds an accepted pass for the student. */
export async function hasExamPass(quizId, student, uid) {
  try {
    const snap = await getDoc(doc(db, "examPasses", `${uid}_${quizId}`));
    const p = snap.exists() ? snap.data() : null;
    return !!p && p.grade === student.grade && p.section === student.section && p.rollNo === student.roll;
  } catch { return false; }
}

/** Exams with result access on, for one grade (public list). */
export async function loadResultList(grade) {
  const snap = await getDocs(query(collection(db, "examResultList"), where("grade", "==", String(grade))));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/**
 * Looks up one student's exam result. Resolves:
 *   { state: "closed" }    result access is off
 *   { state: "badCode" }   the result access code is wrong
 *   { state: "pending" }   results are not published yet
 *   { state: "none" }      no result for these details (not attempted, wrong roll or personal code)
 *   { state: "ok", result }
 */
export async function lookupExamResult(quizId, { grade, section, roll, resultCode, personalCode }) {
  const list = await getDoc(doc(db, "examResultList", quizId));
  if (!list.exists()) return { state: "closed" };
  const gate = await getDoc(doc(db, "resultGates", await resultGateId(quizId, resultCode)));
  if (!gate.exists() || gate.data().quizId !== quizId) return { state: "badCode" };
  // Not published yet: the same answer for everybody (nothing about any student).
  if (list.data().state !== "published") return { state: "pending" };
  try {
    const snap = await getDoc(doc(db, "examResults", await examResultId(quizId, grade, section, roll, resultCode, personalCode)));
    if (!snap.exists()) return { state: "none" };
    return { state: "ok", result: snap.data(), list: list.data() };
  } catch (err) {
    // Withheld again a moment ago, or published under an older result code.
    if (err?.code === "permission-denied") return { state: "pending" };
    throw err;
  }
}
