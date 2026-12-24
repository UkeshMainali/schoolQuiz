// Shared state for the teacher pages: school settings, quiz tabs, the quiz
// list and the student directory. They are kept up to date by Firestore
// listeners (live updates): the first snapshot is the normal load, and after
// that only changed documents are read.

import { db, collection, query, where, getDocs, doc, onSnapshot } from "./firebase.js";
import { loadSettings, normalizeSettings, showNotice, hideNotice } from "./utilities.js";
import { loadCategories, ensureTabsMigrated, tabQueries, cleanCategories, sortTabs, indexTabs } from "./quizCategories.js";
import { loadStudents, watchStudents } from "./students.js";
import { session, quizForMyClasses, isAdmin } from "./roles.js";
import { quizAccess } from "./permissions.js";

export const teacher = {
  settings: null,
  quizzes: new Map(), // quizId -> quiz list document (no questions for new quizzes)
  categories: [], // quiz tabs the user can see: [{ id, name, ownerId, shares, ... }] from tabs/
  listeners: new Set()
};

export async function loadTeacherData() {
  const [settings] = await Promise.all([loadSettings(), migrateAndLoadTabs().then(watchQuizzes), watchStudentDirectory()]);
  teacher.settings = settings;
  watchSettings();
}

let watching = false;

function quizQueries() {
  const quizzes=collection(db,"quizzes"), id=session.teacherId;
  if (isAdmin()) return [quizzes];
  return [query(quizzes,where("ownerId","==",id)),query(quizzes,where("sharedWith","array-contains",id)),
    ...teacher.categories.filter(t=>t.shares?.[id]?.view===true).map(t=>query(quizzes,where("categoryId","==",t.id)))];
}
let stopLists=[];
function watchQuizzes() {
  stopLists.forEach(stop=>stop());
  const sources=quizQueries(), parts=sources.map(()=>[]);
  teacher.quizzes.clear();
  return Promise.all(sources.map((source,i)=>new Promise(resolve=>{
    const apply=docs=>{
      parts[i]=docs.map(quizEntry);
      teacher.quizzes=new Map(parts.flat());
      notify("quizzes");
      resolve();
    };
    stopLists.push(onSnapshot(source,snap=>apply(snap.docs),err=>{
      console.warn("Quiz list unavailable",err);
      apply([]);
    }));
  })));
}

/** Live student directory (names shown everywhere). */
function watchStudentDirectory() {
  return watchStudents(() => notify("students")).catch(async (err) => {
    console.warn("Live students unavailable", err);
    await reloadStudents();
  });
}

/** School settings and quiz tabs changed by the Admin (or in another tab) show at once. */
function watchSettings() {
  if (watching) return;
  watching = true;
  let firstS = true, firstC = true;
  onSnapshot(doc(db, "settings", "school"), (snap) => {
    if (firstS) { firstS = false; return; } // the same data loadSettings() just read
    if (snap.metadata.hasPendingWrites) return;
    teacher.settings = normalizeSettings(snap.exists() ? snap.data() : {});
    notify("settings");
  }, (err) => console.warn("Live settings unavailable", err));
  // Tabs (own + shared with me, or all for the Admin): a share given or
  // removed by the Admin shows at once.
  const queries = tabQueries();
  const parts = queries.map(() => new Map());
  queries.forEach((q, i) => {
    let first = true;
    onSnapshot(q, (snap) => {
      parts[i] = new Map(snap.docs.map((d) => [d.id, { id: d.id, ...d.data() }]));
      if (first) { first = false; return; } // the same data loadCategories() just read
      const all = new Map();
      parts.forEach((m) => m.forEach((t, id) => all.set(id, t)));
      setCategories(sortTabs(cleanCategories([...all.values()])));
    }, (err) => console.warn("Live quiz tabs unavailable", err));
  });
  void firstC;
}

async function migrateAndLoadTabs() {
  try {
    teacher.categories = await ensureTabsMigrated();
  } catch (err) {
    console.warn("Could not load quiz tabs", err);
  }
  // The Admin keeps the staff directory current, so every teacher can pick
  // colleagues in the share dialog (it only writes when something changed).
  // Checked at most twice a day per device (the Add teacher page refreshes it after every change).
  let last = 0;
  try { last = Number(localStorage.getItem("ees.staffSync") || 0); } catch { /* storage blocked */ }
  if (isAdmin() && Date.now() - last > 12 * 3600e3) {
    import("./sharing.js").then((m) => m.loadStaff())
      .then(() => { try { localStorage.setItem("ees.staffSync", String(Date.now())); } catch { /* ignore */ } })
      .catch((err) => console.warn("Staff directory not updated", err));
  }
}

function quizEntry(d) {
  const data = d.data();
  // Older quizzes keep their questions inline; drop them from memory here.
  const { questions, ...meta } = data;
  if (Array.isArray(questions) && meta.questionCount === undefined) meta.questionCount = questions.length;
  if (Array.isArray(questions)) meta.legacyInline = true;
  return [d.id, { id: d.id, ...meta }];
}

/** Student names and ids (shown instead of the names typed on old quizzes). */
export async function reloadStudents() {
  try {
    await loadStudents();
  } catch (err) {
    console.warn("Could not load students", err);
  }
  notify("students");
}

/** Reads the quiz tabs. A failure leaves the previous list (quizzes still show under Uncategorized). */
export async function reloadCategories() {
  try {
    teacher.categories = await loadCategories();
  } catch (err) {
    console.warn("Could not load quiz tabs", err);
  }
  notify("categories");
}

export function setCategories(list) {
  teacher.categories = list;
  indexTabs(list);
  if (stopLists.length && !isAdmin()) void watchQuizzes();
  notify("categories");
}

/** Reads the quiz list documents (small: questions live in quizContent). */
export async function reloadQuizzes() {
  const snapshots = await Promise.all(quizQueries().map(source=>getDocs(source)));
  teacher.quizzes = new Map(snapshots.flatMap(snap=>snap.docs.map(quizEntry)));
  notify("quizzes");
}

export function setSettings(settings) {
  teacher.settings = settings;
  notify("settings");
}

/** Other parts of the dashboard can react when quizzes or settings change. */
export function onTeacherChange(fn) { teacher.listeners.add(fn); }
function notify(what) { teacher.listeners.forEach((fn) => { try { fn(what); } catch (e) { console.error(e); } }); }

export function sortedQuizzes({ grade = "", includeArchived = false } = {}) {
  return [...teacher.quizzes.values()]
    .filter((q) => includeArchived || !q.archived)
    .filter((q) => quizForMyClasses(q) || quizAccess(q).viewResults) // teachers: their quizzes, those for their classes and shared ones
    .filter((q) => !grade || !q.grade || String(q.grade) === String(grade))
    .sort((a, b) => String(a.grade).localeCompare(String(b.grade), undefined, { numeric: true }) ||
      String(a.title).localeCompare(String(b.title), undefined, { numeric: true }));
}

export function quizTitle(quizId, fallback = "") {
  return teacher.quizzes.get(quizId)?.title || fallback || quizId;
}

const noticeEl = () => document.getElementById("appNotice") || document.getElementById("notice"); // result.html uses #notice

// The dashboard notice sits at the top of the page. While it is scrolled out of
// view, a copy floats at the bottom of the window so progress stays visible.
let toast = null;
function setupToast() {
  const el = document.getElementById("appNotice");
  if (!el || toast || typeof IntersectionObserver === "undefined") return;
  toast = document.createElement("div");
  toast.className = "notice notice-toast";
  toast.setAttribute("role", "status");
  toast.hidden = true;
  toast.innerHTML = '<span data-toast-text></span><button type="button" class="notice-toast-close" aria-label="Close">×</button>';
  document.body.appendChild(toast);
  let inView = true;
  let dismissed = false;
  const sync = () => {
    const text = el.hidden ? "" : el.textContent;
    toast.querySelector("[data-toast-text]").textContent = text;
    toast.className = `${el.className} notice-toast`;
    toast.hidden = !text || inView || dismissed;
  };
  new IntersectionObserver(([e]) => { inView = e.isIntersecting; sync(); }).observe(el);
  new MutationObserver(() => { dismissed = false; sync(); }).observe(el, { attributes: true, childList: true, characterData: true, subtree: true });
  toast.querySelector("button").addEventListener("click", () => { dismissed = true; sync(); });
}
if (typeof document !== "undefined") setupToast();

export function appNotice(text, type = "info") {
  const el = noticeEl();
  if (!el) return;
  setupToast();
  showNotice(el, text, type);
  if (type === "success") {
    clearTimeout(appNotice.timer);
    appNotice.timer = setTimeout(() => hideNotice(el), 8000);
  }
}
export function clearAppNotice() { hideNotice(noticeEl()); }
