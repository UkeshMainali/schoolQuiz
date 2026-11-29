// Quiz tabs (categories) for the Quizzes page.
//
// Storage (v3.3): one document per tab in tabs/{tabId}
//   { name, ownerId, ownerRole "admin"|"teacher", ownerName, order,
//     shares { teacherId: { view, create, ... } }, sharedWith [teacherId],
//     createdAt, createdBy, updatedAt, updatedBy, updatedByName }
//   quizzes/{id}.categoryId   the tab a quiz belongs to
//
// Before v3.3 the Admin's tabs were a list in settings/quizCategories and each
// teacher's in teacherSettings/{teacherId}. Those lists are copied once into
// tabs/ with the SAME ids (ensureTabsMigrated), so every quiz keeps its tab;
// the old documents are left as they are.
//
// A quiz with no categoryId, or one whose tab was removed or is not visible
// to the user, has "No tab": it shows under All quizzes. Deleting a tab first
// moves its quizzes, then removes the tab: quizzes and student records are
// never deleted.

import {
  db, doc, getDoc, getDocs, collection, query, where, writeBatch, serverTimestamp, setDoc, updateDoc, deleteDoc
} from "./firebase.js";
import { isAdmin, session } from "./roles.js";
import { tabIndex } from "./permissions.js";

export const ALL = "__all";
export const SHARED_QUIZZES = "__shared"; // teachers: quizzes shared with them one by one
export const UNCATEGORIZED = "";
export const UNCATEGORIZED_NAME = "No tab"; // quizzes without a tab show only under All quizzes
const MOVES_PER_BATCH = 400;

const newTabId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const myOwner = () => ({ ownerId: session.teacherId, ownerRole: isAdmin() ? "admin" : "teacher", ownerName: session.name || session.username || (isAdmin() ? "Admin" : "Teacher") });
const stamp = () => ({ updatedAt: serverTimestamp(), updatedBy: session.teacherId, updatedByName: session.name || session.username || "" });

export const cleanCategories = (list) => (Array.isArray(list) ? list : [])
  .filter((c) => c && typeof c.id === "string" && c.id && typeof c.name === "string" && c.name.trim())
  .map((c) => ({ ...c, name: c.name.trim(), shares: c.shares && typeof c.shares === "object" ? c.shares : {}, sharedWith: Array.isArray(c.sharedWith) ? c.sharedWith : [] }));

/** Display order: the user's own tabs first (in their order), then the Admin's, then teachers'. */
export function sortTabs(list) {
  const rank = (t) => (t.ownerId === session.teacherId ? 0 : t.ownerRole === "admin" ? 1 : 2);
  return list.slice().sort((a, b) => rank(a) - rank(b)
    || String(a.ownerName || "").localeCompare(String(b.ownerName || ""))
    || (Number(a.order) || 0) - (Number(b.order) || 0)
    || a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/** Queries for the tabs the user may see: all (Admin), else own + shared with them. */
export function tabQueries() {
  if (isAdmin()) return [collection(db, "tabs")];
  return [
    query(collection(db, "tabs"), where("ownerId", "==", session.teacherId)),
    query(collection(db, "tabs"), where("sharedWith", "array-contains", session.teacherId))
  ];
}

export function indexTabs(list) {
  tabIndex.clear();
  list.forEach((t) => tabIndex.set(t.id, t));
}

export async function loadCategories() {
  const snaps = await Promise.all(tabQueries().map((q) => getDocs(q)));
  const map = new Map();
  snaps.forEach((s) => s.docs.forEach((d) => map.set(d.id, { id: d.id, ...d.data() })));
  const list = sortTabs(cleanCategories([...map.values()]));
  indexTabs(list);
  return list;
}

/**
 * Copies the tabs kept by older versions into tabs/ (same ids), once.
 * The Admin copies their own and every teacher's; a teacher copies their own
 * (in case the Admin has not signed in since the upgrade). Safe to repeat.
 */
export async function ensureTabsMigrated() {
  const existing = await loadCategories();
  const have = new Set(existing.map((t) => t.id));
  const writes = [];
  const add = (c, i, owner) => {
    if (!c?.id || have.has(c.id) || !String(c.name || "").trim()) return;
    have.add(c.id);
    writes.push({ id: c.id, data: { name: String(c.name).trim().slice(0, 40), ...owner, order: i, shares: {}, sharedWith: [], createdAt: serverTimestamp(), createdBy: owner.ownerId, migrated: true, ...stamp() } });
  };
  try {
    if (isAdmin()) {
      const s = await getDoc(doc(db, "settings", "quizCategories"));
      (s.exists() ? s.data().categories || [] : []).forEach((c, i) => add(c, i, { ownerId: session.teacherId, ownerRole: "admin", ownerName: session.name || "Admin" }));
      const [ts, teachers] = await Promise.all([getDocs(collection(db, "teacherSettings")), getDocs(query(collection(db, "teachers"), where("role", "==", "teacher")))]);
      const names = new Map(teachers.docs.map((d) => [d.data().teacherId || d.id, d.data().name || d.data().username || "Teacher"]));
      ts.docs.forEach((d) => (d.data().categories || []).forEach((c, i) => add(c, i, { ownerId: d.id, ownerRole: "teacher", ownerName: names.get(d.id) || "Teacher" })));
    } else {
      const s = await getDoc(doc(db, "teacherSettings", session.teacherId));
      (s.exists() ? s.data().categories || [] : []).forEach((c, i) => add(c, i, myOwner()));
    }
  } catch (err) {
    console.warn("Older quiz tabs could not be read", err);
  }
  for (let i = 0; i < writes.length; i += 400) {
    const batch = writeBatch(db);
    writes.slice(i, i + 400).forEach((w) => batch.set(doc(db, "tabs", w.id), w.data));
    await batch.commit();
  }
  return writes.length ? loadCategories() : existing;
}

/** Error message for a tab name, or "". Names only need to be unique among one owner's tabs. */
export function nameProblem(name, categories, exceptId = null, ownerId = session.teacherId) {
  const n = String(name || "").trim();
  if (!n) return "Enter a name for the tab.";
  if (n.length > 40) return "Use at most 40 characters.";
  const lower = n.toLowerCase();
  if (["all quizzes", "all", "shared quizzes", UNCATEGORIZED_NAME.toLowerCase()].includes(lower)) return `"${n}" is reserved. Choose another name.`;
  if (categories.some((c) => c.id !== exceptId && c.ownerId === ownerId && c.name.toLowerCase() === lower)) return `A tab called "${n}" already exists.`;
  return "";
}

export async function addCategory(name, categories = []) {
  const id = newTabId();
  const order = Math.max(-1, ...categories.filter((c) => c.ownerId === session.teacherId).map((c) => Number(c.order) || 0)) + 1;
  const data = { name: name.trim(), ...myOwner(), order, shares: {}, sharedWith: [], createdAt: serverTimestamp(), createdBy: session.teacherId, ...stamp() };
  await setDoc(doc(db, "tabs", id), data);
  return { id, tab: { id, ...data, createdAt: new Date(), updatedAt: new Date() } };
}

export async function renameCategory(id, name) {
  await updateDoc(doc(db, "tabs", id), { name: name.trim(), ...stamp() });
}

/** Saves the sharing of a tab or quiz. shares: { teacherId: perms }; target: the one teacher changed (teachers must name it). */
export async function saveShares(col, id, shares, target = null) {
  const clean = Object.fromEntries(Object.entries(shares).filter(([, p]) => p && p.view));
  await updateDoc(doc(db, col, id), { shares: clean, sharedWith: Object.keys(clean), lastShareTarget: target || "", ...stamp() });
  return clean;
}

/** Sets categoryId on quizzes (in batches). Only that field and the update stamp change. */
export async function moveQuizzes(quizIds, categoryId, perBatch = MOVES_PER_BATCH) {
  for (let i = 0; i < quizIds.length; i += perBatch) {
    const batch = writeBatch(db);
    quizIds.slice(i, i + perBatch).forEach((id) => batch.update(doc(db, "quizzes", id), { categoryId, ...stamp() }));
    await batch.commit();
  }
}

/** Moves the tab's quizzes to moveTo (another tab id, or "" for no tab), then removes the tab. */
export async function deleteCategory(id, quizIds, moveTo = UNCATEGORIZED) {
  if (moveTo === id) throw new Error("Choose a different tab for the quizzes.");
  if (quizIds.length) await moveQuizzes(quizIds, moveTo);
  await deleteDoc(doc(db, "tabs", id));
}

/** Gives a tab to another owner (Admin; used when a teacher leaves). */
export async function transferTab(id, owner) {
  await updateDoc(doc(db, "tabs", id), { ...owner, ...stamp() });
}

/** The tab id a quiz is shown under ("" when it has none or its tab is not visible). */
export function categoryOf(quiz, categories) {
  const id = quiz.categoryId || "";
  return id && categories.some((c) => c.id === id) ? id : UNCATEGORIZED;
}

export function categoryName(id, categories) {
  return id ? categories.find((c) => c.id === id)?.name || UNCATEGORIZED_NAME : UNCATEGORIZED_NAME;
}

export { stamp as updateStamp };
