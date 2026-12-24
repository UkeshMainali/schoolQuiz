// Student identities.
//
//   students/{studentId}               name, grade, section, rollNo (the stable id never changes)
//   studentIndex/{grade_section_roll}  { studentId, name, grade, section, rollNo }
//
// The index lets the student page find a registered student from roll
// number + grade + section (roll numbers are only unique inside a section),
// and makes duplicate registration impossible: an index document can only
// be created once. Attempts store the studentId; their copied studentName
// is kept as history, and every page shows the CURRENT name from here.

import {
  db, doc, getDoc, getDocs, collection, query, where, writeBatch, serverTimestamp, auth, onSnapshot,
  getCountFromServer, Timestamp
} from "./firebase.js";
import { isAdmin, classPairs, session } from "./roles.js";

export const studentKey = (grade, section, roll) => `${grade}_${section}_${roll}`;

export const directory = {
  byId: new Map(),   // studentId -> student
  byKey: new Map(),  // "6_A_12" -> student
  loaded: false
};

function put(s) {
  directory.byId.set(s.id, s);
  directory.byKey.set(studentKey(s.grade, s.section, s.rollNo), s);
}

/** Loads every student the user may see (Admin: all; teacher: their classes). */
export async function loadStudents() {
  directory.byId.clear();
  directory.byKey.clear();
  const pairs = classPairs({});
  const snaps = pairs === null
    ? [await getDocs(collection(db, "students"))]
    : await Promise.all(pairs.map((p) => getDocs(query(collection(db, "students"), where("grade", "==", p.grade), where("section", "==", p.section)))));
  snaps.forEach((snap) => snap.docs.forEach((d) => put(fromDoc(d))));
  directory.loaded = true;
  saveCacheSoon(0);
}

// ------------------------------------------------- copy kept on this computer
//
// v3.6: the student list is kept in this browser (localStorage, per staff
// account), so opening the dashboard does not read every student again.
// When the page opens it reads only what changed since last time:
//   - students created or edited since then (createdAt / updatedAt after the
//     last change seen), and
//   - one count per scope: if the number of students differs from the copy
//     (someone was deleted or moved away), that scope is read again in full.
// While the page is open, listeners on the same "changed since" queries
// bring new changes (one read each). Signing out deletes the copy.
// Teachers need two composite indexes (firestore.indexes.json); without them
// their classes are read in full as before.

const CACHE_VERSION = 1;
const cacheKey = () => `ees.students.${db.app?.options?.projectId || 'demo-ees'}.${auth.currentUser?.uid || "?"}`;
const ms = (t) => (t?.toMillis ? t.toMillis() : typeof t === "number" ? t : t instanceof Date ? t.getTime() : 0);
let watermark = 0; // newest createdAt/updatedAt seen (server time, ms)

/** A student document as kept in memory (timestamps as milliseconds, so the copy can be saved). */
function fromDoc(d) {
  const data = d.data();
  const out = { id: d.id };
  Object.entries(data).forEach(([k, v]) => { out[k] = v instanceof Timestamp ? v.toMillis() : v; });
  watermark = Math.max(watermark, ms(data.createdAt), ms(data.updatedAt));
  return out;
}

let saveTimer = null;
function saveCacheSoon(wait = 2000) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(cacheKey(), JSON.stringify({ v: CACHE_VERSION, scope: scopeKey(), at: watermark, students: [...directory.byId.values()] }));
    } catch (err) { console.info("Student list not kept on this computer", err?.name || err); }
  }, wait);
}

function readCache() {
  try {
    const c = JSON.parse(localStorage.getItem(cacheKey()) || "null");
    if (!c || c.v !== CACHE_VERSION || c.scope !== scopeKey() || !Array.isArray(c.students)) return null;
    return c;
  } catch { return null; }
}

/** Which classes the copy covers (a teacher's classes can change). */
function scopeKey() {
  const pairs = classPairs({});
  return pairs === null ? "all" : pairs.map((p) => `${p.grade}|${p.section}`).sort().join(",");
}

const inPair = (s, p) => !p || (String(s.grade) === String(p.grade) && String(s.section) === String(p.section));
const pairFilters = (p) => (p ? [where("grade", "==", p.grade), where("section", "==", p.section)] : []);

/** Reads one scope (null = everything) in full, replacing it in the directory. */
async function reloadScope(p) {
  const snap = await getDocs(query(collection(db, "students"), ...pairFilters(p)));
  [...directory.byId.values()].filter((s) => inPair(s, p)).forEach((s) => removeLocal(s));
  snap.docs.forEach((d) => put(fromDoc(d)));
}

function removeLocal(s) {
  directory.byId.delete(s.id);
  const key = studentKey(s.grade, s.section, s.rollNo);
  if (directory.byKey.get(key)?.id === s.id) directory.byKey.delete(key);
}

function applyChange(d, type) {
  const old = directory.byId.get(d.id);
  if (old) removeLocal(old);
  if (type !== "removed") put(fromDoc(d));
}

/**
 * Brings the directory up to date and keeps it so. Resolves after the first
 * sync; onChange() runs for each later change.
 */
export async function watchStudents(onChange = () => {}) {
  const pairs = classPairs({});
  const scopes = pairs === null ? [null] : pairs;
  if (!scopes.length) { directory.loaded = true; return; }
  const cache = readCache();
  let since = 0;
  if (cache) {
    cache.students.forEach((st) => put(st));
    watermark = cache.at || 0;
    // A few minutes back: server timestamps of writes still in flight can be a little older.
    since = Math.max(0, watermark - 5 * 60000);
  }
  directory.loaded = true;
  const after = Timestamp.fromMillis(since);
  const whole = new Set();
  for (const p of scopes) {
    if (!cache) { await reloadScope(p); continue; }
    try {
      // Created or edited since last time, then a count to notice deletions.
      const [created, edited] = await Promise.all(["createdAt", "updatedAt"].map((f) =>
        getDocs(query(collection(db, "students"), ...pairFilters(p), where(f, ">", after)))));
      [...created.docs, ...edited.docs].forEach((d) => applyChange(d, "modified"));
      const n = (await getCountFromServer(query(collection(db, "students"), ...pairFilters(p)))).data().count;
      const have = [...directory.byId.values()].filter((st) => inPair(st, p)).length;
      if (n !== have) await reloadScope(p);
    } catch (err) {
      if (err?.code !== "failed-precondition") throw err;
      console.info("Student list: index missing, this class is read in full.", err.message);
      whole.add(p);
    }
  }
  // Keep listening from now on (a few minutes back, see above).
  const from = Timestamp.fromMillis(Math.max(0, watermark - 5 * 60000));
  scopes.forEach((p) => (whole.has(p) ? watchWhole(p, onChange) : watchChanges(p, from, onChange)));
  saveCacheSoon(0);
}

/** Live: students created or edited after `after` (one read per change). */
function watchChanges(p, after, onChange) {
  ["createdAt", "updatedAt"].forEach((f) => {
    let first = true;
    onSnapshot(query(collection(db, "students"), ...pairFilters(p), where(f, ">", after)), (snap) => {
      const changes = snap.docChanges();
      changes.forEach((ch) => {
        // Leaving this class's query means moved away; in the "everything" query it means nothing.
        if (ch.type === "removed" && !p) return;
        applyChange(ch.doc, ch.type);
      });
      if (first) { first = false; return; }
      if (changes.length) { saveCacheSoon(); onChange(); }
    }, (err) => {
      if (err?.code === "failed-precondition") { watchWhole(p, onChange); return; }
      console.warn("Live students stopped", err);
    });
  });
}

/** Without the index: the whole class, as before v3.6. */
const wholeWatched = new Set();
function watchWhole(p, onChange) {
  const k = p ? `${p.grade}|${p.section}` : "all";
  if (wholeWatched.has(k)) return;
  wholeWatched.add(k);
  let first = true;
  onSnapshot(query(collection(db, "students"), ...pairFilters(p)), (snap) => {
    [...directory.byId.values()].filter((s) => inPair(s, p)).forEach((s) => removeLocal(s));
    snap.docs.forEach((d) => put(fromDoc(d)));
    if (first) { first = false; return; }
    saveCacheSoon();
    onChange();
  }, (err) => console.warn("Live students stopped", err));
}

/** The registered student an attempt belongs to (by id, else by grade/section/roll), or null. */
export function studentFor(a) {
  if (!a) return null;
  if (a.studentId && directory.byId.has(a.studentId)) return directory.byId.get(a.studentId);
  // The Admin sees every student, so an unknown id means the student was
  // deleted (or the record came back from a backup): fall back to whoever is
  // registered with that grade + section + roll number now. Teachers only
  // see their classes, so for them an unknown id may be a student who moved.
  if (a.studentId && !isAdmin()) return null;
  return directory.byKey.get(studentKey(a.grade, a.section, a.rollNo)) || null;
}

/** True when an attempt's studentId points at no existing student (Admin only; needs the full directory). */
export function danglingLink(a) {
  return !!(a && a.studentId && isAdmin() && directory.loaded && !directory.byId.has(a.studentId));
}

/** Current name for an attempt or result; the name typed at the time if not registered. */
export function nameFor(a) {
  return studentFor(a)?.name || a?.studentName || "";
}

export function allStudents() { return [...directory.byId.values()]; }

// ----------------------------------------------------------- student page

/**
 * Looks up roll number + grade + section.
 * { state: "found", student: { id, name } } | { state: "new" } | { state: "conflict" }
 */
export async function lookupStudent(grade, section, roll) {
  const snap = await getDoc(doc(db, "studentIndex", studentKey(grade, section, roll)));
  if (!snap.exists()) return { state: "new" };
  const d = snap.data();
  if (!d.studentId || !d.name || String(d.grade) !== String(grade) || String(d.section) !== String(section) || String(d.rollNo) !== String(roll)) {
    return { state: "conflict" };
  }
  return { state: "found", student: { id: d.studentId, name: d.name } };
}

/**
 * A new student registers. If someone registered the same roll number a
 * moment earlier, that registration is returned instead ({ existing: true }).
 */
export async function registerStudent({ name, grade, section, roll }) {
  const ref = doc(collection(db, "students"));
  const batch = writeBatch(db);
  batch.set(ref, {
    name, nameLower: name.toLowerCase(), grade, section, rollNo: roll, status: "active",
    createdAt: serverTimestamp(), createdBy: "student", createdUid: auth.currentUser.uid
  });
  batch.set(doc(db, "studentIndex", studentKey(grade, section, roll)), { studentId: ref.id, name, grade, section, rollNo: roll });
  try {
    await batch.commit();
    return { id: ref.id, name, existing: false };
  } catch (err) {
    if (err?.code === "permission-denied") {
      const again = await lookupStudent(grade, section, roll).catch(() => null);
      if (again?.state === "found") return { ...again.student, existing: true };
    }
    throw err;
  }
}

// ------------------------------------------------------------- Admin only

function stamp() { return { updatedAt: serverTimestamp(), updatedBy: session.teacherId }; }

/**
 * Links the attempts of one grade + section + roll number to a student: older
 * attempts made before students had ids, and attempts whose student no longer
 * exists (deleted, or records restored from a backup). Attempts of another
 * existing student are never touched.
 */
export async function linkOldAttempts(student) {
  let linked = 0;
  for (const col of ["attempts", "archivedAttempts"]) {
    const snap = await getDocs(query(collection(db, col),
      where("grade", "==", student.grade), where("section", "==", student.section), where("rollNo", "==", student.rollNo)));
    const todo = snap.docs.filter((d) => {
      const sid = d.data().studentId;
      return !sid || (sid !== student.id && !directory.byId.has(sid));
    });
    // A dangling id might be a student that was added a moment ago elsewhere: check those once.
    const unknown = [...new Set(todo.map((d) => d.data().studentId).filter(Boolean))];
    const alive = new Set();
    for (const id of unknown) if ((await getDoc(doc(db, "students", id))).exists()) alive.add(id);
    const list = todo.filter((d) => !alive.has(d.data().studentId));
    for (let i = 0; i < list.length; i += 400) {
      const batch = writeBatch(db);
      list.slice(i, i + 400).forEach((d) => batch.update(d.ref, { studentId: student.id }));
      await batch.commit();
    }
    linked += list.length;
  }
  return linked;
}

/** Admin adds a student by hand. Throws "taken" if the roll number is registered. */
export async function createStudent({ name, grade, section, rollNo }) {
  const key = studentKey(grade, section, rollNo);
  if ((await getDoc(doc(db, "studentIndex", key))).exists()) throw Object.assign(new Error("taken"), { code: "taken" });
  const ref = doc(collection(db, "students"));
  const data = { name, nameLower: name.toLowerCase(), grade, section, rollNo, status: "active", createdAt: serverTimestamp(), createdBy: "admin", ...stamp() };
  const batch = writeBatch(db);
  batch.set(ref, data);
  batch.set(doc(db, "studentIndex", key), { studentId: ref.id, name, grade, section, rollNo });
  await batch.commit();
  const s = { id: ref.id, ...data, createdAt: Date.now(), updatedAt: Date.now() };
  put(s);
  saveCacheSoon();
  return s;
}

/**
 * Changes a student's name and/or class. The student keeps their id, so all
 * attempts stay linked. The old name is remembered in previousNames.
 */
export async function updateStudent(student, { name, grade, section, rollNo }) {
  if (!isAdmin()) throw Object.assign(new Error("admin only"), { code: "permission-denied" });
  const oldKey = studentKey(student.grade, student.section, student.rollNo);
  const newKey = studentKey(grade, section, rollNo);
  const moving = oldKey !== newKey;
  if (moving) {
    if ((await getDoc(doc(db, "studentIndex", newKey))).exists()) throw Object.assign(new Error("taken"), { code: "taken" });
    await linkOldAttempts(student);
  }
  const previousNames = [...new Set([...(student.previousNames || []), ...(name !== student.name ? [student.name] : [])])].slice(-10);
  const changes = { name, nameLower: name.toLowerCase(), grade, section, rollNo, previousNames, ...stamp() };
  const batch = writeBatch(db);
  batch.update(doc(db, "students", student.id), changes);
  if (moving) batch.delete(doc(db, "studentIndex", oldKey));
  batch.set(doc(db, "studentIndex", newKey), { studentId: student.id, name, grade, section, rollNo });
  await batch.commit();
  directory.byKey.delete(oldKey);
  const s = { ...student, ...changes, updatedAt: Date.now() };
  put(s);
  saveCacheSoon();
  return s;
}

/** Removes a student's identity. Their quiz records are kept (and keep their typed name). */
export async function deleteStudent(student) {
  if (!isAdmin()) throw Object.assign(new Error("admin only"), { code: "permission-denied" });
  const key = studentKey(student.grade, student.section, student.rollNo);
  const batch = writeBatch(db);
  batch.delete(doc(db, "students", student.id));
  const idx = await getDoc(doc(db, "studentIndex", key));
  if (idx.exists() && idx.data().studentId === student.id) batch.delete(idx.ref);
  await batch.commit();
  directory.byId.delete(student.id);
  if (directory.byKey.get(key)?.id === student.id) directory.byKey.delete(key);
  saveCacheSoon();
}

const ROLL_RE = /^[1-9][0-9]{0,5}$/;
const CLASS_RE = /^[A-Za-z0-9][A-Za-z0-9 -]{0,29}$/;

const cleanName = (n) => String(n || "").trim().replace(/\s+/g, " ").slice(0, 80);
const when = (a) => (a.submittedAt?.toMillis?.() || a.startedAt?.toMillis?.() || 0);
const validClass = (g, s, roll) => ROLL_RE.test(String(roll ?? "")) && CLASS_RE.test(String(g ?? "")) && CLASS_RE.test(String(s ?? ""));

/** Commits [{ ops: [{ type, ref, data }] }] in batches; the ops of one entry always share a batch. */
async function commitGroups(writes, onProgress = () => {}) {
  let batch = writeBatch(db), n = 0, done = 0;
  const total = writes.reduce((s, w) => s + w.ops.length, 0);
  for (const w of writes) {
    if (n + w.ops.length > 400) { await batch.commit(); done += n; onProgress(`Saving… ${done} of ${total} changes`); batch = writeBatch(db); n = 0; }
    w.ops.forEach((op) => { if (op.type === "set") batch.set(op.ref, op.data); else if (op.type === "delete") batch.delete(op.ref); else batch.update(op.ref, op.data); });
    n += w.ops.length;
  }
  if (n) await batch.commit();
}

/**
 * Repairs the link between quiz records and student identities (Admin):
 *
 *  1. Records with no studentId (made before student ids existed) are linked
 *     to the student registered with their grade + section + roll number, or
 *     a student is created for them (using the most recent name).
 *  2. Records whose studentId points at a student that no longer exists
 *     (the student was deleted, or the records came back from a backup) are
 *     linked to the student registered with their grade + section + roll
 *     number now. If nobody is registered there, the missing student is
 *     re-created with its ORIGINAL id, so the records need no change and a
 *     later restore of the same backup links up by itself.
 *
 * Records of an existing student are never touched, nothing is deleted, and
 * it is safe to run again. Returns { created, restored, linked, skipped }.
 */
export async function repairStudentLinks(onProgress = () => {}, { only = null } = {}) {
  if (!isAdmin()) throw Object.assign(new Error("admin only"), { code: "permission-denied" });
  onProgress("Reading students…");
  await loadStudents();
  const todo = []; // attempts to look at: unlinked or dangling
  if (only) {
    only.forEach((a) => { if (!a.studentId || !directory.byId.has(a.studentId)) todo.push(a); });
  } else {
    for (const col of ["attempts", "archivedAttempts"]) {
      onProgress(`Reading ${col === "attempts" ? "results" : "the archive"}…`);
      const snap = await getDocs(collection(db, col));
      snap.docs.forEach((d) => {
        const a = d.data();
        if (!a.studentId || !directory.byId.has(a.studentId)) todo.push({ ref: d.ref, col, ...a });
      });
    }
  }
  let created = 0, restored = 0, linked = 0, skipped = 0;
  const writes = [];
  const link = (a, id) => { writes.push({ ops: [{ type: "update", ref: a.ref, data: { studentId: id } }] }); linked++; };
  const addStudent = (id, g, name, otherNames, how) => {
    const ref = id ? doc(db, "students", id) : doc(collection(db, "students"));
    const key = studentKey(g.grade, g.section, g.rollNo);
    const data = { name, nameLower: name.toLowerCase(), grade: g.grade, section: g.section, rollNo: g.rollNo, status: "active", createdAt: serverTimestamp(), createdBy: how, previousNames: otherNames };
    writes.push({ ops: [
      { type: "set", ref, data },
      { type: "set", ref: doc(db, "studentIndex", key), data: { studentId: ref.id, name, grade: g.grade, section: g.section, rollNo: g.rollNo } }
    ] });
    const s = { id: ref.id, ...data, createdAt: Date.now() };
    put(s);
    return s;
  };
  const namesOf = (list) => {
    // The spelling used most often wins (ties: the latest record).
    const sorted = list.slice().sort((x, y) => when(y) - when(x));
    const count = new Map();
    sorted.forEach((a) => { const n = cleanName(a.studentName); if (n) count.set(n, (count.get(n) || 0) + 1); });
    const name = [...count.entries()].reduce((best, e) => (e[1] > best[1] ? e : best), [cleanName(sorted[0].studentName), 0])[0];
    return { name, others: [...new Set(sorted.map((a) => cleanName(a.studentName)).filter((n) => n && n !== name))].slice(0, 10) };
  };

  // 2. Dangling ids, one group per missing student.
  const dangling = new Map();
  todo.filter((a) => a.studentId).forEach((a) => {
    if (!dangling.has(a.studentId)) dangling.set(a.studentId, []);
    dangling.get(a.studentId).push(a);
  });
  for (const [oldId, list] of dangling) {
    const usable = list.filter((a) => validClass(a.grade, a.section, a.rollNo));
    skipped += list.length - usable.length;
    if (!usable.length) continue;
    // Records whose grade + section + roll number has a registered student go to that student.
    const rest = [];
    usable.forEach((a) => {
      const s = directory.byKey.get(studentKey(a.grade, a.section, String(a.rollNo)));
      if (s) link(a, s.id); else rest.push(a);
    });
    if (!rest.length) continue;
    const newest = rest.slice().sort((x, y) => when(y) - when(x))[0];
    const { name, others } = namesOf(rest);
    if (name.length < 2) { skipped += rest.length; continue; }
    // Re-create the missing student under its original id: these records then need no change.
    addStudent(oldId, { grade: String(newest.grade), section: String(newest.section), rollNo: String(newest.rollNo) }, name, others, "restore");
    restored++;
  }

  // 1. Records without any studentId, grouped by grade + section + roll number.
  const groups = new Map();
  todo.filter((a) => !a.studentId).forEach((a) => {
    if (!validClass(a.grade, a.section, a.rollNo)) { skipped++; return; }
    const key = studentKey(a.grade, a.section, String(a.rollNo));
    if (!groups.has(key)) groups.set(key, { grade: String(a.grade), section: String(a.section), rollNo: String(a.rollNo), attempts: [] });
    groups.get(key).attempts.push(a);
  });
  for (const [key, g] of groups) {
    let student = directory.byKey.get(key);
    if (!student) {
      const { name, others } = namesOf(g.attempts);
      if (name.length < 2) { skipped += g.attempts.length; continue; }
      student = addStudent(null, g, name, others, "migration");
      created++;
    }
    g.attempts.forEach((a) => link(a, student.id));
  }
  await commitGroups(writes, onProgress);
  await loadStudents();
  return { created, restored, linked, skipped };
}

/** One-time setup for records made before student ids existed (now part of repairStudentLinks). */
export async function migrateStudents(onProgress = () => {}) {
  return repairStudentLinks(onProgress);
}

/**
 * Counts records in a list of attempts that are not linked to an existing
 * student although they could be (Admin): { dangling, unlinked }.
 */
export function linkProblems(attempts) {
  let dangling = 0, unlinked = 0;
  attempts.forEach((a) => { if (!a.studentId) unlinked++; else if (danglingLink(a)) dangling++; });
  return { dangling, unlinked };
}

/**
 * Merges student `from` into student `into` (Admin): every quiz record of
 * `from` (results and archive) is linked to `into`, `from`'s names are kept
 * as earlier names of `into`, then `from` is removed. Quiz records are never
 * deleted. `from` may also be { danglingId } or { grade, section, rollNo }
 * for records that have no registered student.
 */
export async function mergeStudents(from, into) {
  if (!isAdmin()) throw Object.assign(new Error("admin only"), { code: "permission-denied" });
  if (from.id && from.id === into.id) throw new Error("Choose a different student.");
  const fromId = from.id || from.danglingId || null;
  const writes = [];
  let moved = 0;
  const seen = new Set();
  for (const col of ["attempts", "archivedAttempts"]) {
    const queries = [];
    if (fromId) queries.push(query(collection(db, col), where("studentId", "==", fromId)));
    if (from.grade && from.section && from.rollNo) {
      queries.push(query(collection(db, col), where("grade", "==", String(from.grade)), where("section", "==", String(from.section)), where("rollNo", "==", String(from.rollNo))));
    }
    for (const q of queries) {
      const snap = await getDocs(q);
      snap.docs.forEach((d) => {
        const sid = d.data().studentId;
        const mine = sid === fromId || !sid || (!directory.byId.has(sid) && sid !== into.id);
        if (!mine || sid === into.id || seen.has(d.ref.path)) return;
        seen.add(d.ref.path);
        writes.push({ ops: [{ type: "update", ref: d.ref, data: { studentId: into.id } }] });
        moved++;
      });
    }
  }
  const fromStudent = from.id ? directory.byId.get(from.id) || from : null;
  const extraNames = [fromStudent?.name, ...(fromStudent?.previousNames || []), from.name].filter((n) => n && n !== into.name);
  const previousNames = [...new Set([...(into.previousNames || []), ...extraNames])].slice(-10);
  writes.push({ ops: [{ type: "update", ref: doc(db, "students", into.id), data: { previousNames, ...stamp() } }] });
  await commitGroups(writes);
  if (fromStudent) await deleteStudent(fromStudent);
  const s = directory.byId.get(into.id);
  if (s) s.previousNames = previousNames;
  return { moved };
}

/**
 * Before restoring records from a backup (Admin): decides which student each
 * record belongs to so restored records never end up "not registered".
 *   - studentId of an existing student: kept.
 *   - studentId of a missing student: the student registered with the same
 *     grade + section + roll number now, else that student is re-created
 *     with its original id (from the backup's student list when present).
 *   - no studentId: the student registered with that grade + section + roll.
 * Returns { records (with studentId resolved), students: [new student docs], linked, restored }.
 */
export async function planImportLinks(records, backupStudents = []) {
  await loadStudents();
  const fromFile = new Map((backupStudents || []).filter((s) => s && s.id).map((s) => [s.id, s]));
  const restore = new Map(); // id -> student data
  const takenKeys = new Map(); // key -> id restored in this import
  let linked = 0;
  // One name per student: the spelling used most often in the file (ties: the latest
  // submission). Other spellings are kept as previous names.
  const spellings = new Map(); // student id or class key -> Map(name -> {n, at})
  const atOf = (a) => { const t = a.submittedAt || a.lastSavedAt || a.startedAt; return t?.toMillis ? t.toMillis() : Date.parse(t?.__timestamp || t || 0) || 0; };
  records.forEach((r) => {
    const a = r.attempt || {};
    const k = a.studentId || studentKey(a.grade, a.section, String(a.rollNo));
    const name = cleanName(a.studentName || "");
    if (name.length < 2) return;
    if (!spellings.has(k)) spellings.set(k, new Map());
    const m = spellings.get(k);
    const e = m.get(name) || { n: 0, at: 0 };
    m.set(name, { n: e.n + 1, at: Math.max(e.at, atOf(a)) });
  });
  const bestName = (k) => {
    const m = spellings.get(k);
    if (!m) return { name: "", others: [] };
    const sorted = [...m.entries()].sort((x, y) => y[1].n - x[1].n || y[1].at - x[1].at);
    return { name: sorted[0][0], others: sorted.slice(1).map(([n]) => n) };
  };
  const out = records.map((r) => {
    const a = r.attempt;
    const key = studentKey(a.grade, a.section, String(a.rollNo));
    const sid = a.studentId;
    if (sid && (directory.byId.has(sid) || restore.has(sid))) return r;
    const registered = directory.byKey.get(key);
    if (registered) {
      if (sid !== registered.id) linked++;
      return { ...r, attempt: { ...a, studentId: registered.id } };
    }
    if (takenKeys.has(key)) {
      linked++;
      return { ...r, attempt: { ...a, studentId: takenKeys.get(key) } };
    }
    if (!validClass(a.grade, a.section, a.rollNo)) return r;
    const f = sid ? fromFile.get(sid) : null;
    const voted = bestName(sid || key);
    const name = cleanName(f?.name || voted.name || a.studentName);
    if (name.length < 2) return r;
    const id = sid || doc(collection(db, "students")).id;
    // The backup's own student details are used when they match this record's class.
    const g = f && validClass(f.grade, f.section, f.rollNo) && !directory.byKey.has(studentKey(f.grade, f.section, String(f.rollNo)))
      ? { grade: String(f.grade), section: String(f.section), rollNo: String(f.rollNo) }
      : { grade: String(a.grade), section: String(a.section), rollNo: String(a.rollNo) };
    const gKey = studentKey(g.grade, g.section, g.rollNo);
    if (takenKeys.has(gKey)) { linked++; return { ...r, attempt: { ...a, studentId: takenKeys.get(gKey) } }; }
    restore.set(id, { name, grade: g.grade, section: g.section, rollNo: g.rollNo, previousNames: [...new Set([...(f?.previousNames || []), ...voted.others])].filter((n) => typeof n === "string" && n !== name).slice(0, 10) });
    takenKeys.set(gKey, id);
    if (gKey !== key) takenKeys.set(key, id);
    return sid ? r : { ...r, attempt: { ...a, studentId: id } };
  });
  return { records: out, students: [...restore.entries()].map(([id, s]) => ({ id, ...s })), linked, restored: restore.size };
}

/** Writes the students planned by planImportLinks (a student and its index always together). */
export async function restoreStudents(list) {
  if (!list.length) return;
  await commitGroups(list.map((s) => {
    const data = { name: s.name, nameLower: s.name.toLowerCase(), grade: s.grade, section: s.section, rollNo: s.rollNo, status: "active", createdAt: serverTimestamp(), createdBy: "restore", previousNames: s.previousNames || [] };
    return { ops: [
      { type: "set", ref: doc(db, "students", s.id), data },
      { type: "set", ref: doc(db, "studentIndex", studentKey(s.grade, s.section, s.rollNo)), data: { studentId: s.id, name: s.name, grade: s.grade, section: s.section, rollNo: s.rollNo } }
    ] };
  }));
  await loadStudents();
}

/** Students referenced by records, for a backup file (so a restore brings back the same identities). */
export function studentsForBackup(attempts) {
  const ids = new Set(attempts.map((a) => a?.studentId).filter(Boolean));
  return [...ids].map((id) => directory.byId.get(id)).filter(Boolean)
    .map((s) => ({ id: s.id, name: s.name, grade: s.grade, section: s.section, rollNo: s.rollNo, previousNames: s.previousNames || [] }));
}

/** True once migrateStudents has finished (settings/migrations.students). */
export async function studentsMigrated() {
  const snap = await getDoc(doc(db, "settings", "migrations"));
  return snap.exists() && snap.data().students === true;
}

export async function markStudentsMigrated(summary) {
  const batch = writeBatch(db);
  batch.set(doc(db, "settings", "migrations"), { students: true, studentsAt: serverTimestamp(), studentsSummary: summary }, { merge: true });
  await batch.commit();
}
