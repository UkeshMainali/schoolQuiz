// Publishing student results portal summaries from the staff dashboard (v3.3).
// See portalCore.js for what is published and why it is safe.
//
//   publishAll()        Admin: every student with an access code.
//   publishClasses()    Admin or the class's teacher: the students of some classes.
//   portalSync          keeps summaries fresh: after grading or new submissions
//                       (live updates), the affected classes are published again,
//                       at most once a minute, while the portal is switched on.

import { db, getDocs, collection } from "./firebase.js";
import { isAdmin, canSeeClass } from "./roles.js";
import { teacher } from "./teacherState.js";
import { directory, allStudents, studentFor } from "./students.js";
import { queryAllAttempts, attemptIdParts } from "./records.js";
import { loadPortalSettings, loadKeys, loadAllKeys, publishSummaries } from "./portalCore.js";

function group(attempts) {
  const by = new Map();
  attempts.forEach((a) => {
    const s = studentFor(a);
    if (!s) return;
    if (!by.has(s.id)) by.set(s.id, []);
    by.get(s.id).push(a);
  });
  return by;
}

const baseData = (settings) => ({ quizzes: [...teacher.quizzes.values()], categories: teacher.categories, settings });

/** Admin: publishes every student who has an access code. Returns the number published. */
export async function publishAll(onProgress = () => {}, settings = null) {
  if (!isAdmin()) return 0;
  settings = settings || await loadPortalSettings();
  onProgress("Reading access codes…");
  const keys = await loadAllKeys();
  if (!keys.size) return 0;
  onProgress("Reading results…");
  const [a, r] = await Promise.all([getDocs(collection(db, "attempts")), getDocs(collection(db, "results"))]);
  const attempts = a.docs.map((d) => ({ id: d.id, ...d.data() }));
  const results = new Map(r.docs.map((d) => [d.id, { id: d.id, ...d.data() }]));
  const students = allStudents().filter((s) => keys.has(s.id));
  onProgress(`Publishing ${students.length} students…`);
  return publishSummaries(students, keys, { ...baseData(settings), attemptsByStudent: group(attempts), results }, { admin: true });
}

/** Publishes the students of some classes ([{ grade, section }]). */
export async function publishClasses(pairs, settings = null) {
  settings = settings || await loadPortalSettings();
  if (!settings.enabled) return 0;
  let n = 0;
  for (const { grade, section } of pairs) {
    if (!canSeeClass(grade, section)) continue;
    const students = allStudents().filter((s) => String(s.grade) === String(grade) && String(s.section) === String(section));
    if (!students.length) continue;
    const keys = await loadKeys(students.map((s) => s.id));
    if (!keys.size) continue;
    const { items, results } = await queryAllAttempts("active", { grade: String(grade), section: String(section) }, { max: 5000 });
    n += await publishSummaries(students.filter((s) => keys.has(s.id)), keys, { ...baseData(settings), attemptsByStudent: group(items), results }, { admin: isAdmin() });
  }
  return n;
}

/** Publishes some students of one class: [{ grade, section, rollNo }] (their records only). */
export async function publishStudents(list, settings = null) {
  settings = settings || await loadPortalSettings();
  if (!settings.enabled) return 0;
  const wanted = list.filter((p) => canSeeClass(p.grade, p.section));
  const students = wanted.map((p) => allStudents().find((s) => String(s.grade) === String(p.grade)
    && String(s.section) === String(p.section) && String(s.rollNo) === String(p.rollNo))).filter(Boolean);
  if (!students.length) return 0;
  const keys = await loadKeys(students.map((s) => s.id));
  let n = 0;
  for (const s of students.filter((st) => keys.has(st.id))) {
    const { items, results } = await queryAllAttempts("active", { grade: String(s.grade), section: String(s.section), rollNo: String(s.rollNo) }, { max: 500 });
    n += await publishSummaries([s], keys, { ...baseData(settings), attemptsByStudent: group(items), results }, { admin: isAdmin() });
  }
  return n;
}

/**
 * Republishes the students whose records changed: 2 minutes after the last
 * change (at most 5 minutes after the first), reading only those students'
 * records.
 */
export const portalSync = {
  dirty: new Map(),
  timer: null,
  since: 0,
  markDirty(ids) {
    if (!directory.loaded) return;
    (ids ? [...ids] : []).forEach((id) => {
      const p = attemptIdParts(id);
      if (p && p.grade !== "?" && p.section !== "?" && p.rollNo !== "?") this.dirty.set(`${p.grade}|${p.section}|${p.rollNo}`, p);
    });
    if (!this.dirty.size) return;
    if (!this.since) this.since = Date.now();
    clearTimeout(this.timer);
    const wait = Math.min(120000, Math.max(0, 300000 - (Date.now() - this.since)));
    this.timer = setTimeout(() => this.flush(), wait);
  },
  async flush() {
    const list = [...this.dirty.values()];
    this.dirty.clear();
    this.since = 0;
    try { await publishStudents(list); } catch (err) { console.warn("Student portal not updated", err); }
  }
};
