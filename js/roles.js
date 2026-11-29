// Who is signed in to the dashboard and what they may do.
//
// The profile comes from teachers/{authUid}. These helpers only decide what
// the screens show; firestore.rules enforce the same limits on every read
// and write, so changing this code in the browser gives no extra access.

export const session = {
  uid: "",
  role: "",          // "admin" | "teacher"
  teacherId: "",     // stable id (survives a password reset)
  name: "",
  username: "",
  email: "",
  classes: {}        // { "6": ["A", "B"] } (teachers only)
};

export function setSession(profile) {
  Object.assign(session, {
    uid: profile.uid,
    role: profile.role,
    teacherId: profile.teacherId || profile.uid,
    name: profile.name || "",
    username: profile.username || "",
    email: profile.email || "",
    classes: cleanClasses(profile.classes)
  });
}

export const isAdmin = () => session.role === "admin";
export const isTeacher = () => session.role === "teacher";
export const displayName = () => session.name || session.username || session.email || "Admin";

/** { "6": ["A","B"] } with empty grades removed and sections de-duplicated. */
export function cleanClasses(classes) {
  const out = {};
  if (!classes || typeof classes !== "object") return out;
  Object.entries(classes).forEach(([g, list]) => {
    const secs = [...new Set((Array.isArray(list) ? list : []).map(String).filter(Boolean))];
    if (secs.length) out[String(g)] = secs;
  });
  return out;
}

/** True when the user may see records of this grade + section. */
export function canSeeClass(grade, section) {
  if (isAdmin()) return true;
  return (session.classes[String(grade)] || []).includes(String(section));
}

/** Grades the user works with (all grades from settings for the Admin). */
export function myGrades(settings) {
  if (isAdmin()) return settings.grades;
  const mine = Object.keys(session.classes);
  // Keep the School settings order; grades no longer in settings go last.
  return [...settings.grades.filter((g) => mine.includes(g)), ...mine.filter((g) => !settings.grades.includes(g))];
}

/** Sections of one grade the user works with. */
export function mySections(settings, grade) {
  const all = (settings.sectionsByGrade && settings.sectionsByGrade[grade]) || [];
  if (isAdmin()) return all;
  const mine = session.classes[String(grade)] || [];
  return [...all.filter((s) => mine.includes(s)), ...mine.filter((s) => !all.includes(s))];
}

/**
 * Every (grade, section) pair a scope covers for this user. The Admin can
 * query any scope directly (returns null = "no split needed"); a teacher's
 * queries must name one of their grades AND sections, so a wider scope is
 * split into one query per class.
 */
export function classPairs(scope = {}) {
  if (isAdmin()) return null;
  const pairs = [];
  Object.entries(session.classes).forEach(([g, secs]) => {
    if (scope.grade && String(scope.grade) !== g) return;
    secs.forEach((s) => {
      if (scope.section && String(scope.section) !== s) return;
      pairs.push({ grade: g, section: s });
    });
  });
  return pairs;
}

/**
 * Display text for the sections chosen in one grade. When every section the
 * grade has in School settings is chosen it says "All sections" (so a long
 * list never crowds the screen). The current settings are used each time, so
 * the wording follows sections being added, removed or renamed. Only the
 * text changes: the stored list stays exactly as it is.
 *   secs empty -> emptyText (quizzes: "All sections"; teachers: "None")
 */
export function sectionsText(settings, grade, secs, { emptyText = "All sections", prefix = "" } = {}) {
  const chosen = [...new Set((Array.isArray(secs) ? secs : []).map(String).filter(Boolean))];
  if (!chosen.length) return emptyText;
  const all = (settings?.sectionsByGrade && settings.sectionsByGrade[String(grade)]) || [];
  if (all.length && all.every((x) => chosen.includes(String(x)))) return "All sections";
  return `${prefix}${chosen.join(", ")}`;
}

const escSec = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/**
 * Short codes for the sections of a grade: the first letter, or the shortest
 * start that tells two sections apart (CHOOYU and COSMOS become CH and CO).
 * Worked out from every section of the grade, so a code is the same everywhere.
 */
export function sectionCodes(settings, grade, extra = []) {
  const names = [...new Set([...(((settings?.sectionsByGrade || {})[String(grade)]) || []), ...extra].map(String).filter(Boolean))];
  const low = names.map((n) => n.toLowerCase());
  const out = new Map();
  names.forEach((n, i) => {
    let k = 1;
    while (k < n.length && low.some((o, j) => j !== i && o.startsWith(low[i].slice(0, k)))) k++;
    out.set(n, n.slice(0, k).toUpperCase());
  });
  return out;
}

/**
 * HTML for a list of sections in a table cell. Long lists show short codes
 * (full names on hover, on tap, or when the column is made wide enough).
 * item(name) may return { cls, title } for one section.
 */
export function sectionsHtml(settings, grade, secs, { emptyText = "All", item = null } = {}) {
  const chosen = [...new Set((Array.isArray(secs) ? secs : []).map(String).filter(Boolean))];
  if (!chosen.length) return escSec(emptyText);
  const all = ((settings?.sectionsByGrade || {})[String(grade)]) || [];
  if (!item && all.length && all.every((x) => chosen.includes(String(x)))) return "All";
  const codes = sectionCodes(settings, grade, chosen);
  const wrap = (n, text) => { const o = item ? item(n) || {} : {}; return o.cls || o.title ? `<span class="${o.cls || ""}"${o.title ? ` title="${escSec(o.title)}"` : ""}>${escSec(text)}</span>` : escSec(text); };
  const full = chosen.map((n) => wrap(n, n)).join(", ");
  const fullText = chosen.join(", ");
  const shortText = chosen.map((n) => codes.get(n)).join(", ");
  if (shortText === fullText) return full;
  const short = chosen.map((n) => wrap(n, codes.get(n))).join(", ");
  return `<span class="abbr-fit${fullText.length > 12 ? " is-short" : ""}" data-auto="${fullText.length > 12 ? 1 : 0}" title="${escSec(fullText)}"><span class="af-full">${full}</span><span class="af-short">${short}</span></span>`;
}

/** "Grade 6: A, B · Grade 7: All sections" */
export function classesLabel(classes, settings = null) {
  const entries = Object.entries(cleanClasses(classes));
  if (!entries.length) return "No classes assigned";
  return entries
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([g, secs]) => `Grade ${g}: ${settings ? sectionsText(settings, g, secs) : secs.join(", ")}`).join(" · ");
}

/** A quiz belongs to the user (teachers), or any quiz (Admin). */
export function ownsQuiz(quiz) {
  if (isAdmin()) return true;
  return !!quiz && quiz.ownerId === session.teacherId;
}

/** Quizzes whose results a teacher may meet: their own and those for their classes. */
export function quizForMyClasses(quiz) {
  if (isAdmin() || !quiz) return true;
  if (quiz.ownerId === session.teacherId) return true;
  const g = String(quiz.grade || "");
  if (!g) return true;
  const mine = session.classes[g];
  if (!mine) return false;
  const secs = Array.isArray(quiz.sections) ? quiz.sections : [];
  return !secs.length || secs.some((s) => mine.includes(s));
}

export const NO_PERMISSION = "You don't have permission to perform this operation. Please contact the Admin.";
