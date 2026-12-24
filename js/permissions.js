// Sharing and permissions for tabs and quizzes (v3.3).
//
// Storage
//   tabs/{tabId}     a quiz tab: name, ownerId, ownerRole, ownerName, order,
//                    shares { teacherId: { view: true, create: true, ... } },
//                    sharedWith [teacherId] (the keys of shares, for queries)
//   quizzes/{id}     the same shares / sharedWith fields for a single quiz
//
// Rules (the same ones firestore.rules enforce on every write):
//   - The Admin can do everything, everywhere.
//   - A teacher has full control of their own quizzes in any tab.
//   - Anywhere else a teacher can only do what a share allows. A share given
//     on the quiz itself wins over the share of its tab (inheritance with
//     override). Without "view" a share gives nothing.
//   - Removing a tab share removes the access it gave, except to quizzes that
//     were shared with the teacher directly.
//   - Sharing one quiz never opens its tab.
// The checks in this file only decide what the screens offer; changing them
// in the browser gives no extra access.

import { session, isAdmin } from "./roles.js";

/** Every permission, in the order shown. scope: where it makes sense ("tab", "quiz" or both). */
export const PERMS = [
  { key: "view", label: "View", text: "Can view the shared tab or quiz.", scope: "both" },
  { key: "create", label: "Create quiz", text: "Can create new quizzes inside the shared tab.", scope: "tab" },
  { key: "editOwn", label: "Edit own quizzes", text: "Can edit quizzes they created.", scope: "both" },
  { key: "editAll", label: "Edit all quizzes", text: "Can edit quizzes created by other teachers or the Admin.", scope: "both" },
  { key: "deleteOwn", label: "Delete own quizzes", text: "Can delete quizzes they created.", scope: "both" },
  { key: "deleteAll", label: "Delete all quizzes", text: "Can delete other teachers' or the Admin's quizzes.", scope: "both" },
  ...[["exportJson","Export JSON"],["exportExcel","Export Excel"],["exportPdf","Export PDF"],["merge","Merge or duplicate"]].map(([key,label]) => ({key,label,text:"Allows a copy of questions and answers.",scope:"both"})),
  { key: "selection", label: "Question selection", text: "Requires edit rights on the quiz.", scope: "both" },
  { key: "randomization", label: "Shuffle questions and options", text: "Requires edit rights on the quiz.", scope: "both" },
  { key: "assessment", label: "Change assessment type", text: "Requires edit rights on the quiz.", scope: "both" },
  { key: "keys", label: "Configure quiz keys and availability", text: "Requires edit rights on the quiz.", scope: "both" },
  { key: "marks", label: "Manage grace marks and penalties", text: "Requires edit rights on the quiz.", scope: "both" },
  { key: "questions", label: "Manage questions", text: "Can replace the questions of quizzes they may edit.", scope: "both" },
  { key: "move", label: "Move quizzes", text: "Can move quizzes between tabs they have permission to manage.", scope: "both" },
  { key: "publish", label: "Publish quizzes", text: "Can open quizzes for students and close them.", scope: "both" },
  { key: "archive", label: "Archive quizzes", text: "Can archive and unarchive quizzes.", scope: "both" },
  { key: "manageTab", label: "Manage tab", text: "Can rename and organise the shared tab.", scope: "tab" },
  { key: "share", label: "Share access", text: "Can give other teachers access (never more than their own).", scope: "both" },
  { key: "viewResults", label: "View results", text: "Can see the results of these quizzes.", scope: "both" },
  { key: "manageResults", label: "Manage results", text: "Can grade, accept and decline results of these quizzes.", scope: "both" }
];
export const PERM_KEYS = PERMS.map((p) => p.key);

const on = (...keys) => Object.fromEntries(PERM_KEYS.map((k) => [k, keys.includes(k)]));
export const PRESETS = {
  viewer: { label: "Viewer", text: "Can only view.", perms: on("view") },
  contributor: { label: "Contributor", text: "Creates quizzes and manages their own.", perms: on("view", "create", "editOwn", "deleteOwn", "questions", "viewResults") },
  editor: { label: "Editor", text: "Also edits other people's quizzes.", perms: on("view", "create", "editOwn", "editAll", "deleteOwn", "questions", "move", "viewResults") },
  manager: { label: "Manager", text: "Manages almost everything in the tab.", perms: on(...PERM_KEYS.filter((k) => !["share","merge","exportJson","exportExcel","exportPdf"].includes(k))) }
};

/** A clean permission map: every key, true/false only. */
export function cleanPerms(p, scope = "tab") {
  const out = {};
  PERMS.forEach(({ key, scope: s }) => { out[key] = p?.[key] === true && (s === "both" || s === scope); });
  return out;
}

/** "viewer" | "contributor" | "editor" | "manager" | "custom" for a permission map. */
export function presetOf(perms, scope = "tab") {
  const p = cleanPerms(perms, scope);
  for (const [id, preset] of Object.entries(PRESETS)) {
    const want = cleanPerms(preset.perms, scope);
    if (PERM_KEYS.every((k) => want[k] === p[k])) return id;
  }
  return "custom";
}

export function presetLabel(perms, scope = "tab") {
  const id = presetOf(perms, scope);
  return id === "custom" ? "Custom" : PRESETS[id].label;
}

/** Number of granted permissions (for short labels). */
export const permCount = (p) => PERM_KEYS.filter((k) => p && p[k] === true).length;

// ---------------------------------------------------------------- tabs

/** Tab directory used by the checks below: id -> tab (filled by teacherState). */
export const tabIndex = new Map();

export function tabOf(quiz) {
  const id = quiz?.categoryId || "";
  return id ? tabIndex.get(id) || null : null;
}

export function shareFor(doc, teacherId = session.teacherId) {
  const s = doc?.shares && doc.shares[teacherId];
  return s && typeof s === "object" ? s : null;
}

/** The tab is the signed-in teacher's own. */
export const ownsTab = (tab) => !!tab && tab.ownerId === session.teacherId;

/** What the signed-in user may do in a tab. */
export function tabAccess(tab) {
  if (!tab) return { view: false };
  if (isAdmin()) return { admin: true, owner: tab.ownerId === session.teacherId, view: true, create: true, manageTab: true, share: true, deleteTab: true, move: true };
  if (ownsTab(tab)) return { owner: true, view: true, create: true, manageTab: true, share: true, deleteTab: true, move: true };
  const s = shareFor(tab);
  const ok = (k) => !!(s && s.view === true && s[k] === true);
  return { shared: !!(s && s.view === true), perms: s ? cleanPerms(s, "tab") : null, view: ok("view"), create: ok("create"), manageTab: ok("manageTab"), share: ok("share"), deleteTab: false, move: ok("move") };
}

// ---------------------------------------------------------------- quizzes

/** The permissions that apply to the signed-in teacher for a quiz: direct share, else the tab's. */
export function sharePerms(quiz) {
  const direct = shareFor(quiz);
  if (direct) return { perms: direct, via: "quiz" };
  const tab = tabOf(quiz);
  const t = tab ? shareFor(tab) : null;
  return t ? { perms: t, via: "tab" } : { perms: null, via: null };
}

/** The quiz is in a tab that belongs to someone else. */
export function inForeignTab(quiz) {
  const tab = tabOf(quiz);
  return !!tab && tab.ownerId !== session.teacherId;
}

/**
 * Everything the signed-in user may do with one quiz:
 * { view, edit, del, questions, move, publish, archive, share, viewResults, manageResults, own, full, via }
 */
export function quizAccess(quiz) {
  const all = (v) => ({ selection:v,randomization:v,assessment:v,keys:v,marks:v,merge:v,exportJson:v,exportExcel:v,exportPdf:v,view: v, edit: v, del: v, questions: v, move: v, publish: v, archive: v, share: v, viewResults: v, manageResults: v });
  if (!quiz) return { ...all(false), own: false, full: false, via: null };
  if (isAdmin()) return { ...all(true), own: quiz.ownerId === session.teacherId, full: true, via: "admin" };
  const own = quiz.ownerId === session.teacherId;
  if (own) return { ...all(true), own: true, full: true, via: "owner" };
  const { perms, via } = sharePerms(quiz);
  const ok = (k) => !!(perms && perms.view === true && perms[k] === true);
  const fieldAccess = cleanPerms(perms,"quiz");
  const mayEdit = ok(own ? "editOwn" : "editAll");
  return {
    ...Object.fromEntries(["selection","randomization","assessment","keys","marks"].map(k=>[k, mayEdit && fieldAccess[k]])),
    own,
    full: false,
    via,
    merge:ok("merge"),exportJson:ok("exportJson"),exportExcel:ok("exportExcel"),exportPdf:ok("exportPdf"),
    view: ok("view"),
    edit: ok(own ? "editOwn" : "editAll"),
    del: ok(own ? "deleteOwn" : "deleteAll"),
    questions: ok("questions") && ok(own ? "editOwn" : "editAll"),
    move: ok("move") || (own && !perms),
    publish: ok("publish"),
    archive: ok("archive"),
    share: ok("share"),
    viewResults: ok("viewResults"),
    manageResults: ok("manageResults"),
    perms: perms ? cleanPerms(perms, "quiz") : null
  };
}

/** Tabs a quiz may be moved to by the signed-in user ("" = no tab). */
export function canMoveTo(quiz, tabId) {
  if (isAdmin()) return true;
  const own = quiz.ownerId === session.teacherId;
  if (tabId === "") return own;
  const tab = tabIndex.get(tabId);
  if (!tab) return false;
  const a = tabAccess(tab);
  if (own) return a.owner || a.create || a.move;
  return !a.owner && a.move;
}

/** Short label of the user's access to a quiz, for badges. */
export function accessLabel(quiz) {
  const a = quizAccess(quiz);
  if (isAdmin()) return "";
  if (a.full) return "Owner";
  if (a.perms) return presetLabel(a.perms, "quiz");
  if (a.own) return "Owner (view only)";
  return a.view ? "View" : "";
}

/** Can the signed-in teacher grant `perms` to someone whose current share is `current`? (mirrors the rules) */
export function canGrant(resourceAccess, ownerOfResource, myPerms, perms, current) {
  if (isAdmin()) return true;
  if (!resourceAccess.share) return false;
  if (perms?.share) return false; // only the Admin can let others share
  if (ownerOfResource) return true;
  const sub = (p) => !p || PERM_KEYS.every((k) => p[k] !== true || myPerms?.[k] === true);
  return sub(perms) && sub(current);
}

// ------------------------------------------------- opening per section (v3.4)
// Each teacher opens and closes a quiz for their OWN sections only, so a
// teacher who was given "Publish" on a shared quiz never opens it for another
// teacher's classes. quiz.openSections lists the sections of quiz.grade that
// may start it now; openedSections remembers every section it was ever opened
// for (Check My Results counts it as assigned there). Older quizzes without
// openSections are open for their sections (or the whole grade) while active.

const gradeSections = (settings, g) => (settings?.sectionsByGrade && settings.sectionsByGrade[g]) || [];

/** Sections the quiz is open for now. */
export function openSetOf(q, settings) {
  if (Array.isArray(q.openSections)) return q.openSections.map(String);
  if (!q.active) return [];
  const secs = Array.isArray(q.sections) && q.sections.length ? q.sections : gradeSections(settings, String(q.grade || ""));
  return secs.map(String);
}

/** The sections this user opens or closes with Open/Close. */
export function openTargets(q, settings) {
  const g = String(q.grade || "");
  if (!g) return [];
  const quizSecs = Array.isArray(q.sections) ? q.sections.map(String) : [];
  if (isAdmin()) return quizSecs.length ? quizSecs : gradeSections(settings, g).map(String);
  const mine = (session.classes?.[g] || []).map(String);
  // The owner opens the quiz for the sections it was made for; a teacher it was
  // shared with opens it for all of their own sections of that grade.
  const own = q.ownerId === session.teacherId;
  return own && quizSecs.length ? mine.filter((s) => quizSecs.includes(s)) : mine;
}

/** { open, mine, openForMe, others } from this user's point of view. */
export function openState(q, settings) {
  const open = openSetOf(q, settings);
  const mine = openTargets(q, settings);
  const openForMe = isAdmin() ? open.length > 0 : mine.some((s) => open.includes(s));
  return { open, mine, openForMe, others: open.filter((s) => !mine.includes(s)) };
}

/**
 * The fields to write to open (true) or close (false) the quiz for this user's
 * sections. Older quizzes of no grade only switch "active" (Admin).
 */
export function openChange(q, settings, opening) {
  if (!q.grade) return { active: opening };
  const before = openSetOf(q, settings);
  const mine = openTargets(q, settings);
  const after = opening ? [...new Set([...before, ...mine])]
    : isAdmin() ? [] : before.filter((s) => !mine.includes(s));
  const change = { openSections: after, active: after.length > 0 };
  if (opening) change.openedSections = [...new Set([...(Array.isArray(q.openedSections) ? q.openedSections : before), ...mine])];
  return change;
}
