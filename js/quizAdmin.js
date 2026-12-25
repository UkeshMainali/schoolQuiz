import { pending } from "./utilities.js";
import {reveal} from './disclosure.js';
import { exportBanks } from "./quizExport.js";
// Quizzes tab: add quizzes from question-bank files (each lesson separately
// or several lessons merged), and manage existing quizzes (open/close, edit
// details, archive, answer key, delete).
//
// Every quiz gets its own document id. Adding a quiz never replaces an
// existing one unless the teacher explicitly chooses "Replace".
//
// Storage per quiz (all written together in one batch):
//   quizzes/{id}      list document: title, grade, counts, status (students can read open quizzes)
//   quizContent/{id}  questions and options, no answers (students can read while the quiz is open)
//   answerKeys/{id}   correct answers (teacher only)

import { importQueue } from "./importQueue.js";
import { db, doc, runTransaction, writeBatch, serverTimestamp, Timestamp } from "./firebase.js";
import { parseQuestionBank, buildQuiz, toQuizMeta, toQuizContent, toAnswerKey } from "./questionBank.js";
import { isExcelFile, excelToBank, downloadJsonTemplate, downloadExcelTemplate } from "./bankFormats.js";
import { loadAnswerKey, clearKeyCache } from "./grading.js";
import { teacher, reloadQuizzes, reloadCategories, setCategories, appNotice, onTeacherChange } from "./teacherState.js";
import { pagerHtml, pageSlice, clampPage, getPageSize, setPageSize, pageAfterResize } from "./pager.js";
import { escapeHtml, friendlyError, confirmDialog, inputDialog, formModal, pluralize, formatDateTime, formatDate, toDate, storage, skeleton, quizDuration, durationLabel, MAX_DURATION_MIN, quizMinTime, quizMinQuestionSec, MAX_MIN_QUESTION_SEC } from "./utilities.js";
import { openClassroom, openClassroomPicker } from "./classroom.js";
import { sortRows, nextSort, paintSortHeaders } from "./tableSort.js";
import { session, isAdmin, myGrades, mySections, sectionsText, sectionsHtml, NO_PERMISSION } from "./roles.js";
import { quizAccess, tabAccess, canMoveTo, accessLabel, shareFor, presetLabel, canGrant, openState, openChange, openTargets } from "./permissions.js";
import { openShareDialog, describeShareChange, audienceFor, sharedSummary, loadStaff, staffName } from "./sharing.js";
import { openQuizResults } from "./sharedResults.js";
import { countAttempts, attemptIdParts } from "./records.js";
import { logActivity } from "./auth.js";
import { isExam, openExamSettings, clearExamData } from "./examAdmin.js";
import {
  ALL, SHARED_QUIZZES, UNCATEGORIZED, addCategory, renameCategory, saveShares, deleteCategory, moveQuizzes,
  nameProblem, categoryOf, categoryName, updateStamp
} from "./quizCategories.js";

// Bulk changes: the Admin writes many quizzes per batch; a teacher's writes are
// checked against tab and quiz shares by the rules, so they go in small batches.
const bulkBatchSize = () => (isAdmin() ? 400 : 10);
const TAB_KEY = "cq_quiz_tab";
const archiveChange=q=>({archived:true,active:false,...(Array.isArray(q.openSections)?{openSections:[]}:{})});
function deletionWarning(quizzes) {
  const used=quizzes.filter(q=>q.firstOpenedAt || q.openedSections?.length || q.active);
  return "Deleting a quiz removes its questions and answer key. Existing result records remain, but older attempts may become impossible to regrade. Archive instead to keep the original bank."+
    (used.length?" "+used.length+" selected quizzes have been opened for students.":"");
}

// Sort values for the quiz table columns.
const STATUS_ORDER = (q) => (q.archived ? 2 : isOpen(q) ? 0 : 1);
/** Open from this user's point of view: for one of their sections (Admin: for any). */
const isOpen = (q) => openState(q, teacher.settings).openForMe;
const QUIZ_VALUE = {
  title: (q) => q.title,
  id: (q) => q.id,
  grade: (q) => q.grade,
  category: (q) => { const c = categoryOf(q, teacher.categories); return c ? categoryName(c, teacher.categories) : null; }, // no tab = empty, sorts last
  questions: (q) => (typeof q.questionCount === "number" ? q.questionCount : null),
  marks: (q) => (typeof q.totalMarks === "number" ? q.totalMarks : null),
  status: STATUS_ORDER,
  created: (q) => toDate(q.createdAt || q.importedAt)?.getTime() ?? null,
  owner: (q) => ownerLabel(q),
  attempts: (q) => null // filled in by the view (counts load lazily)
};

const gradeLabel = (g) => (g ? `Grade ${escapeHtml(g)}` : "Any grade");
/** "Section A, B", or "All sections" (none chosen, or every section of the grade chosen). */
const sectionsLabel = (q) => escapeHtml(sectionsText(teacher.settings, q.grade, q.sections, { prefix: (q.sections || []).length === 1 ? "Section " : "Sections " }));
// Key-backed classroom presentation requires appropriate access.
const canPresent = a => a.full || a.questions || a.manageResults || a.viewResults;
export function ownerLabel(q) {
  if (q.ownerRole === "teacher") return q.ownerName || "Teacher";
  return q.ownerId ? (q.ownerName || staffName(q.ownerId,q.ownerRole === "admin" ? "Admin" : "Teacher")) : "Unassigned (older quiz)";
}
/** Who created a quiz (stays the same when the Admin transfers ownership). */
export function creatorLabel(q) {
  if (q.creatorName) return q.creatorName;
  if (q.creatorId && q.creatorId !== q.ownerId) return staffName(q.creatorId, q.createdBy || "");
  return ownerLabel(q);
}
const accessLabelForTab = (tab) => presetLabel(shareFor(tab), "tab");
const typeSummary = (questions) => Object.entries(questions.reduce((m, q) => ({ ...m, [q.type]: (m[q.type] || 0) + 1 }), {}))
  .map(([t, n]) => `${n} ${t.replace("_", " ")}`).join(", ");

// ------------------------------------------------------------ test duration
const DURATION_PRESETS = [15, 30, 45, 60];

/** Test duration input: quick choices plus a box for any number of minutes (empty = no time limit). */
function durationFieldHtml(id, minutes) {
  const m = Number(minutes) || 0;
  return `<div class="duration-field" data-duration>
    <div class="duration-presets" role="group" aria-label="Quick choices">
      <button type="button" class="chip-btn${m === 0 ? " active" : ""}" data-dur="0" data-icon="infinity">No time limit</button>
      ${DURATION_PRESETS.map((n) => `<button type="button" class="chip-btn${m === n ? " active" : ""}" data-dur="${n}" data-icon="none">${n} min</button>`).join("")}
    </div>
    <div class="duration-custom"><input type="number" id="${id}" data-dur-input min="1" max="${MAX_DURATION_MIN}" step="1" inputmode="numeric" value="${m || ""}" placeholder="Custom" aria-label="Test duration in minutes"><span class="muted small">minutes</span></div>
  </div>`;
}

/** Wires the quick-choice buttons of a duration field. onChange(minutes|null) gets null for an invalid entry. */
function bindDurationField(root, onChange = () => {}) {
  const box = root.querySelector("[data-duration]");
  if (!box) return;
  const input = box.querySelector("[data-dur-input]");
  const paint = () => {
    const v = readDuration(box);
    box.querySelectorAll("[data-dur]").forEach((b) => b.classList.toggle("active", v !== null && Number(b.dataset.dur) === v));
    onChange(v);
  };
  box.addEventListener("click", (e) => {
    const b = e.target.closest("[data-dur]");
    if (!b) return;
    input.value = b.dataset.dur === "0" ? "" : b.dataset.dur;
    paint();
  });
  input.addEventListener("input", paint);
}

/** Minutes from a duration field: 0 = no time limit, null = not a whole number from 1 to 600. */
function readDuration(root) {
  const raw = String(root.querySelector("[data-dur-input]")?.value ?? "").trim();
  if (raw === "") return 0;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= MAX_DURATION_MIN ? n : null;
}

/** Minimum time fields (v3.7): earliest submit in minutes, time on each question in seconds. Empty = none. */
function minTimeFieldsHtml(quiz) {
  const m = quizMinTime(quiz), s = quizMinQuestionSec(quiz);
  return `<div class="min-time-fields">
    <div class="field"><label for="mtMin">Earliest submit (min)</label><input type="number" id="mtMin" data-mt-min min="0" max="${MAX_DURATION_MIN}" step="1" inputmode="numeric" value="${m || ""}" placeholder="Any time"></div>
    <div class="field"><label for="mtQ">Each question (sec)</label><input type="number" id="mtQ" data-mt-q min="0" max="${MAX_MIN_QUESTION_SEC}" step="1" inputmode="numeric" value="${s || ""}" placeholder="None"></div>
  </div>`;
}

/** { minTimeMin, minQuestionSec } from the fields, or { error }. durationMin: the test duration chosen (0 = none). */
function readMinTimes(root, durationMin) {
  const num = (sel) => { const raw = String(root.querySelector(sel)?.value ?? "").trim(); return raw === "" ? 0 : Number(raw); };
  const minTimeMin = num("[data-mt-min]"), minQuestionSec = num("[data-mt-q]");
  if (!Number.isInteger(minTimeMin) || minTimeMin < 0 || minTimeMin > MAX_DURATION_MIN) return { error: `Earliest submit: enter whole minutes from 1 to ${MAX_DURATION_MIN}, or leave it empty.` };
  if (durationMin && minTimeMin >= durationMin) return { error: "Earliest submit must be shorter than the test duration." };
  if (!Number.isInteger(minQuestionSec) || minQuestionSec < 0 || minQuestionSec > MAX_MIN_QUESTION_SEC) return { error: `Time on each question: enter whole seconds from 1 to ${MAX_MIN_QUESTION_SEC}, or leave it empty.` };
  return { minTimeMin, minQuestionSec };
}

const durationBadge = (q) => (quizDuration(q)
  ? `<span class="badge badge-info duration-badge" title="Time limit"><i class="fa-solid fa-stopwatch" aria-hidden="true"></i>${escapeHtml(durationLabel(quizDuration(q)))}</span>`
  : '<span class="badge badge-muted duration-badge" title="No time limit"><i class="fa-solid fa-infinity" aria-hidden="true"></i>No limit</span>');

export class QuizAdmin {
  constructor(container) {
    this.el = container;
    this.imp = null;
    this.filters = { search: "", grade: "", status: "", owner: "", mine: "" };
    this.attemptCounts = new Map(); // quizId -> number (loaded for the quizzes on screen)
    this.sort = { key: "grade", dir: "asc" }; // then title
    this.tab = storage.get(TAB_KEY) ?? ALL;
    this.selected = new Set();
    this.qpage = 0;
    this.qsize = getPageSize("quizzes");
    this.el.innerHTML = `
      <div class="card" data-collapse="quizzes:add">
        <div class="card-head"><div><h2>Add quizzes</h2></div>
          <details class="menu menu-right" data-q="formats"><summary class="btn btn-small" data-icon="download">Download format</summary>
            <div class="menu-list"><button type="button" data-fmt="json" data-icon="file-code">JSON format</button><button type="button" data-fmt="excel" data-icon="file-excel">Excel format</button></div>
          </details>
        </div>
        <label class="file-drop">
          <input type="file" class="native-hidden" accept=".json,application/json,.xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel" multiple data-q="file" aria-label="Question bank files">
          <span class="file-drop-icon" aria-hidden="true"></span>
          <span class="file-drop-text"><b>Choose question bank files</b> or drop them here</span>
          
        </label>
        <div data-q="preview"></div>
      </div>

      <div class="card cm-launch">
        <span class="cm-launch-icon" aria-hidden="true"><i class="fa-solid fa-chalkboard-user"></i></span>
        <div class="cm-launch-text"><h2>Live Classroom Mode</h2></div>
        <button type="button" class="btn btn-primary" data-q="live-pick" data-icon="play">Start Live Classroom</button>
      </div>

      <div class="card table-card quiz-table-card">
        <div class="qtabs-bar">
          <div class="qtabs" role="tablist" aria-label="Quiz tabs" data-q="tabs"></div>
          <div class="qtabs-extra" data-q="tabs-extra"></div>
          <button type="button" class="btn btn-small btn-ghost qtabs-add" data-q="new-tab" data-icon="plus" aria-label="New tab"><span class="btn-text">New tab</span></button>
        </div>
        <h2 class="sr-only" data-q="tab-title">All quizzes</h2>
        <div class="qtoolbar">
          <label class="qsearch"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i><input type="search" data-q="search" placeholder="Search" aria-label="Search quizzes by title or ID"></label>
          <div class="qfilter"><select data-q="grade" aria-label="Grade"></select></div>
          ${isAdmin() ? '<div class="qfilter"><select data-q="owner" aria-label="Owner"></select></div>'
            : '<div class="qfilter"><select data-q="mine" aria-label="Show"><option value="">All my quizzes</option><option value="own">Created by me</option><option value="shared">Shared with me</option></select></div>'}
          <div class="qfilter"><select data-q="status" aria-label="Status">
            <option value="">Open and closed</option><option value="open">Open</option><option value="closed">Closed</option><option value="archived">Archived</option><option value="all">All, including archived</option>
          </select></div>
          <div class="qtoolbar-end">
            <span class="muted small qcount" data-q="count"></span>
            <button type="button" class="btn btn-small btn-icon" data-q="refresh" data-icon="none" aria-label="Refresh" title="Refresh"><i class="fa-solid fa-rotate" aria-hidden="true"></i></button>
            <span class="qcols" data-picker-slot="quiz-cols"></span>
            <div class="qtab-actions" data-q="tab-actions"></div>
          </div>
        </div>
        <div data-q="operation" class="quiz-operation" role="status" aria-live="polite" hidden></div>
        <div class="selection-bar bulk-bar quiz-bulk" data-q="selection" hidden>
          <b data-q="sel-count"></b>
          <div class="bulk-actions" data-q="bulk"></div>
          <button type="button" class="btn-link small" data-q="clear-selection">Clear selection</button>
        </div>
        <div class="table-wrap">
          <table class="data-table quiz-table" data-picker-slot="quiz-cols">
            <thead><tr>
              <th class="col-check"><input type="checkbox" data-q="select-all" aria-label="Select all quizzes shown"></th>
              <th data-sort="title">Quiz</th>
              <th data-sort="id">ID</th>
              <th data-sort="grade">Grade</th>
              <th>Sections</th>
              <th data-sort="status">Status</th>
              <th>Open in</th>
              <th data-sort="category">Tab</th>
              <th data-sort="owner">Created by</th>
              <th data-sort="questions" class="num">Questions</th>
              <th data-sort="marks" class="num">Marks</th>
              <th>Time</th>
              <th data-sort="attempts" class="num" title="Student attempts${isAdmin() ? "" : " in your classes"}">Attempts</th>
              <th>Access</th>
              <th data-sort="created">Created</th>
              <th class="actions-col">Actions</th>
            </tr></thead>
            <tbody data-q="list"></tbody>
          </table>
        </div>
        <div data-q="pager"></div>
      </div>
      <div data-q="key"></div>`;
    this.$ = (s) => this.el.querySelector(`[data-q="${s}"]`);
    this.bind();
    onTeacherChange((what) => {
      if (what === "students" || !this.shown) return;
      this.fillGradeFilter();
      this.renderList();
      // Keep an import the user is working on as it is; only settings change its choices.
      if (this.imp && what === "settings") this.renderImport();
    });
  }

  show() {
    this.shown = true;
    this.fillGradeFilter();
    this.renderList();
  }

  bind() {
    this.$("file").addEventListener("change", (e) => this.readFiles([...e.target.files]));
    this.$("search").addEventListener("input", (e) => { this.filters.search = e.target.value; this.qpage = 0; this.renderList(); });
    this.$("grade").addEventListener("change", (e) => { this.filters.grade = e.target.value; this.qpage = 0; this.renderList(); });
    this.$("status").addEventListener("change", (e) => { this.filters.status = e.target.value; this.qpage = 0; this.renderList(); });
    this.$("owner")?.addEventListener("change", (e) => { this.filters.owner = e.target.value; this.qpage = 0; this.renderList(); });
    this.$("mine")?.addEventListener("change", (e) => { this.filters.mine = e.target.value; this.qpage = 0; this.renderList(); });
    this.$("bulk").addEventListener("click", (e) => {
      const b = e.target.closest("[data-bulk]");
      if (!b || b.disabled) return;
      b.closest("details")?.removeAttribute("open");
      this.run(() => this.bulkAction(b.dataset.bulk));
    });
    this.$("refresh").addEventListener("click", async () => {
      this.attemptCounts.clear();
      try { await Promise.all([reloadQuizzes(), reloadCategories()]); appNotice("Quiz list refreshed.", "success"); } catch (err) { appNotice(friendlyError(err), "error"); }
    });
    this.$("list").addEventListener("click", (e) => this.onListClick(e));
    this.$("list").addEventListener("change", (e) => {
      const box = e.target.closest("[data-select]");
      if (!box) return;
      if (box.checked) this.selected.add(box.dataset.select); else this.selected.delete(box.dataset.select);
      box.closest("tr").classList.toggle("selected", box.checked);
      this.renderSelection();
    });
    this.$("select-all").addEventListener("change", (e) => {
      this.visibleQuizzes().forEach((q) => { if (e.target.checked) this.selected.add(q.id); else this.selected.delete(q.id); });
      this.renderList();
    });
    this.$("clear-selection").addEventListener("click", () => { this.selected.clear(); this.renderList(); });
    // 30 quizzes per page by default; sorting and filtering always use the whole list.
    this.$("pager").addEventListener("change", (e) => {
      if (!e.target.matches("[data-page-size]")) return;
      const size = setPageSize("quizzes", e.target.value);
      this.qpage = pageAfterResize(this.qpage, this.qsize, size, this.visibleQuizzes().length);
      this.qsize = size;
      this.renderList();
    });
    this.$("pager").addEventListener("click", (e) => {
      const b = e.target.closest("[data-page]");
      if (!b || b.disabled) return;
      this.qpage = Number(b.dataset.page);
      this.renderList();
      this.el.querySelector(".quiz-table").scrollIntoView({ block: "start", behavior: "smooth" });
    });
    this.el.querySelector(".quiz-table thead").addEventListener("click", (e) => {
      const th = e.target.closest("th[data-sort]");
      if (!th) return;
      this.sort = nextSort(this.sort, th.dataset.sort, ["questions", "marks", "created", "attempts"]);
      this.qpage = 0;
      this.renderList();
    });
    this.$("tabs").addEventListener("click", (e) => {
      const t = e.target.closest("[data-tab-id]");
      if (!t) return;
      t.closest("details")?.removeAttribute("open");
      this.setTab(t.dataset.tabId);
    });
    this.$("tabs-extra").addEventListener("click", (e) => {
      const t = e.target.closest("[data-tab-id]");
      if (!t) return;
      t.closest("details")?.removeAttribute("open");
      this.setTab(t.dataset.tabId);
    });
    this.$("tabs").addEventListener("keydown", (e) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
      const tabs = [...this.$("tabs").querySelectorAll("[data-tab-id]")];
      const i = tabs.indexOf(document.activeElement);
      if (i < 0) return;
      e.preventDefault();
      const j = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : (i + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
      this.setTab(tabs[j].dataset.tabId);
      this.$("tabs").querySelector(`[data-tab-id="${CSS.escape(tabs[j].dataset.tabId)}"]`)?.focus();
    });
    this.$("new-tab").addEventListener("click", () => this.run(() => this.newTab()));
    this.$("live-pick").addEventListener("click", () => this.run(() => openClassroomPicker(this.classroomQuizzes())));
    this.$("tabs").addEventListener("scroll", () => this.updateTabFades(), { passive: true });
    // The tab row only scrolls sideways: a mouse wheel scrolls it left/right.
    this.$("tabs").addEventListener("wheel", (e) => {
      const strip = this.$("tabs");
      if (strip.scrollWidth <= strip.clientWidth || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      strip.scrollLeft += e.deltaY;
    }, { passive: false });
    window.addEventListener("resize", () => { if (this.shown) this.updateTabFades(); });
    this.$("tab-actions").addEventListener("click", (e) => {
      const b = e.target.closest("[data-tab-act]");
      if (!b) return;
      b.closest("details")?.removeAttribute("open");
      const act = b.dataset.tabAct;
      this.run(() => (act === "rename" ? this.renameTab() : act === "share" ? this.shareTab() : this.deleteTab()));
    });
    this.$("formats").addEventListener("click", (e) => {
      const b = e.target.closest("[data-fmt]");
      if (!b) return;
      b.closest("details")?.removeAttribute("open");
      if (b.dataset.fmt === "json") downloadJsonTemplate();
      else downloadExcelTemplate().catch((err) => appNotice(err?.message || "The Excel format could not be created.", "error"));
    });
    const preview = this.$("preview");
    preview.addEventListener("change", (e) => this.onImportChange(e));
    preview.addEventListener("input", (e) => {
      if (e.target.dataset.imp === "title") { this.imp.mergeTitle = e.target.value; this.renderPlan(); }
      if (e.target.dataset.imp === "qtitle") { (this.imp.titles ||= {})[e.target.dataset.key] = e.target.value; }
    });
    preview.addEventListener("click", (e) => {
      if (e.target.closest('[data-imp="add"]')) this.doImport();
      if (e.target.closest('[data-imp="cancel"]')) this.resetImport();
    });
    document.addEventListener("click", (e) => {
      this.el.querySelectorAll("details.menu[open]").forEach((d) => { if (!d.contains(e.target)) d.open = false; });
    });
  }

  // ------------------------------------------------------------ quiz tabs

  /** Runs a teacher action and shows any error. */
  async run(fn) {
    try { await fn(); } catch (err) { console.error(err); appNotice(friendlyError(err), "error"); }
  }

  tabExists(id) { return id === ALL || (id === SHARED_QUIZZES && this.directShared().length > 0) || teacher.categories.some((c) => c.id === id); }

  /** Quizzes that can be presented in Live Classroom Mode: every quiz the user may open the answer key of. */
  classroomQuizzes() {
    return [...teacher.quizzes.values()].filter((q) => !q.archived && canPresent(quizAccess(q)));
  }

  /** The quizzes this page shows: all for the Admin; a teacher's own and those shared with them. */
  myQuizzes() { return [...teacher.quizzes.values()].filter((q) => isAdmin() || quizAccess(q).view); }

  /** Teachers: quizzes shared with them one by one (not through a tab they can see). */
  directShared() {
    if (isAdmin()) return [];
    return this.myQuizzes().filter((q) => q.ownerId !== session.teacherId && shareFor(q) && categoryOf(q, teacher.categories) === UNCATEGORIZED);
  }

  /** The quizzes listed under a tab id (ALL, SHARED_QUIZZES or a tab). */
  inTab(q, tab = this.tab) {
    if (tab === ALL) return true;
    if (tab === SHARED_QUIZZES) return q.ownerId !== session.teacherId && !!shareFor(q) && categoryOf(q, teacher.categories) === UNCATEGORIZED;
    return categoryOf(q, teacher.categories) === tab;
  }

  currentTab() { return teacher.categories.find((c) => c.id === this.tab) || null; }

  setTab(id) {
    this.tab = this.tabExists(id) ? id : ALL;
    storage.set(TAB_KEY, this.tab);
    this.qpage = 0;
    this.renderList();
    if (this.imp) this.renderImport();
  }

  /** Quizzes counted on each tab, with the current status filter. */
  tabCounts() {
    const counts = new Map([[ALL, 0], [SHARED_QUIZZES, 0]]);
    teacher.categories.forEach((c) => counts.set(c.id, 0));
    this.myQuizzes().filter((q) => this.statusMatches(q)).forEach((q) => {
      const c = categoryOf(q, teacher.categories);
      counts.set(ALL, counts.get(ALL) + 1);
      counts.set(c, (counts.get(c) || 0) + 1);
      if (this.inTab(q, SHARED_QUIZZES)) counts.set(SHARED_QUIZZES, counts.get(SHARED_QUIZZES) + 1);
    });
    return counts;
  }

  renderTabs() {
    if (!this.tabExists(this.tab)) this.tab = ALL;
    const counts = this.tabCounts();
    const me = session.teacherId;
    const mine = teacher.categories.filter((c) => c.ownerId === me);
    const others = teacher.categories.filter((c) => c.ownerId !== me);
    // v3.7: no counts on the tabs (the toolbar shows the count of the open tab).
    const btn = (id, name, extra = "", icon = "", title = "") => {
      const on = id === this.tab;
      return `<button type="button" role="tab" class="qtab${on ? " active" : ""}${extra}" data-tab-id="${escapeHtml(id)}" aria-selected="${on}" tabindex="${on ? 0 : -1}" title="${escapeHtml(title || `${counts.get(id) || 0} quizzes`)}">
        ${icon}<span class="qtab-name">${escapeHtml(name)}</span></button>`;
    };
    const shareIcon = '<i class="fa-solid fa-user-group qtab-icon" aria-hidden="true"></i>';
    let html = btn(ALL, "All quizzes") + mine.map((c) => btn(c.id, c.name, Object.keys(c.shares || {}).length ? " is-shared-out" : "", Object.keys(c.shares || {}).length ? shareIcon : "")).join("");
    let extra = "";
    if (isAdmin()) {
      // Teachers' tabs: a menu grouped by teacher, plus the open one in the row.
      const cur = others.find((c) => c.id === this.tab);
      if (cur) html += `<span class="qtabs-sep" aria-hidden="true"></span>${btn(cur.id, cur.name, " is-teacher", "", `${cur.ownerName || "Teacher"} · ${counts.get(cur.id) || 0} quizzes`)}`;
      if (others.length) {
        const byOwner = new Map();
        others.forEach((c) => { const k = c.ownerName || "Teacher"; if (!byOwner.has(k)) byOwner.set(k, []); byOwner.get(k).push(c); });
        extra = `<details class="menu menu-right teacher-tabs-menu"><summary class="btn btn-small" data-icon="users">Teacher tabs</summary>
          <div class="menu-list">${[...byOwner.entries()].map(([owner, list]) => `<div class="menu-label">${escapeHtml(owner)}</div>${list.map((c) => `<button type="button" data-tab-id="${escapeHtml(c.id)}" data-icon="folder">${escapeHtml(c.name)} <span class="muted small">${counts.get(c.id) || 0}</span></button>`).join("")}`).join("")}</div></details>`;
      }
    } else {
      if (others.length || this.directShared().length) {
        html += `<span class="qtabs-sep" aria-hidden="true"><span>Shared with me</span></span>`
          + others.map((c) => btn(c.id, c.name, " is-shared", shareIcon)).join("")
          + (this.directShared().length ? btn(SHARED_QUIZZES, "Shared quizzes", " is-shared", '<i class="fa-solid fa-share-nodes qtab-icon" aria-hidden="true"></i>') : "");
      }
    }
    this.$("tabs").innerHTML = html;
    this.$("tabs-extra").innerHTML = extra;
    // Keep the active tab in view by scrolling the tab row only (never the page).
    const strip = this.$("tabs");
    const active = strip.querySelector(".qtab.active");
    if (active) {
      if (active.offsetLeft < strip.scrollLeft) strip.scrollLeft = active.offsetLeft - 12;
      else if (active.offsetLeft + active.offsetWidth > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = active.offsetLeft + active.offsetWidth - strip.clientWidth + 12;
    }
    this.updateTabFades();
    const custom = this.currentTab();
    this.$("tab-title").textContent = custom ? custom.name : this.tab === SHARED_QUIZZES ? "Shared quizzes" : "All quizzes";
    const a = custom ? tabAccess(custom) : null;
    const info = [];
    if (custom) {
      if (custom.ownerId !== me) info.push(`${custom.ownerRole === "admin" ? "Admin" : escapeHtml(custom.ownerName || "Teacher")}'s tab`);
      if (!isAdmin() && a.shared) info.push(`Your access: ${escapeHtml(accessLabelForTab(custom))}`);
      if (a.owner || isAdmin()) info.push(escapeHtml(sharedSummary(custom)));
    }
    const acts = custom ? [
      a.share ? '<button type="button" data-tab-act="share" data-icon="user-group">Share…</button>' : "",
      a.manageTab ? '<button type="button" data-tab-act="rename" data-icon="pen">Rename…</button>' : "",
      a.deleteTab ? '<button type="button" data-tab-act="delete" class="danger" data-icon="trash">Delete tab…</button>' : ""
    ].filter(Boolean) : [];
    this.$("tab-actions").innerHTML = custom && (acts.length || info.length) ? `
      <details class="menu menu-right tab-menu">
        <summary class="btn btn-small btn-icon" aria-label="Tab options" title="Tab options"><i class="fa-solid fa-ellipsis" aria-hidden="true"></i></summary>
        <div class="menu-list">${info.map((x) => `<div class="menu-label">${x}</div>`).join("")}${acts.join("")}</div>
      </details>` : "";
  }

  /** Fades the edge of the tab row where more tabs are hidden. */
  updateTabFades() {
    const strip = this.$("tabs");
    const bar = strip.parentElement;
    bar.classList.toggle("fade-left", strip.scrollLeft > 2);
    bar.classList.toggle("fade-right", strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 2);
  }

  async newTab() {
    const name = await inputDialog({
      title: "New tab",
      field: { type: "text", label: "Tab name", maxLength: 40, value: "" },
      okText: "Create tab",
      validate: (v) => nameProblem(v, teacher.categories)
    });
    if (name === null) return;
    const { id, tab } = await addCategory(name, teacher.categories);
    setCategories([...teacher.categories, tab]);
    this.setTab(id);
    logActivity("tab_created", `Created the tab "${name}"`, id, { visibleTo: [session.teacherId], resourceType: "tab", resourceId: id, resourceName: name });
    appNotice(`Tab "${name}" created.`, "success");
  }

  async renameTab() {
    const cat = this.currentTab();
    if (!cat) return;
    if (!tabAccess(cat).manageTab) { appNotice(NO_PERMISSION, "error"); return; }
    const name = await inputDialog({
      title: "Rename tab",
      field: { type: "text", label: "Tab name", maxLength: 40, value: cat.name },
      okText: "Rename",
      validate: (v) => nameProblem(v, teacher.categories, cat.id, cat.ownerId)
    });
    if (name === null || name === cat.name) return;
    await renameCategory(cat.id, name);
    setCategories(teacher.categories.map((c) => (c.id === cat.id ? { ...c, name } : c)));
    logActivity("tab_renamed", `Renamed the tab "${cat.name}" to "${name}"`, cat.id, { visibleTo: audienceFor(cat, "tab"), resourceType: "tab", resourceId: cat.id, resourceName: name });
    appNotice(`Tab renamed to "${name}". Its quizzes did not change.`, "success");
  }

  async shareTab() {
    const cat = this.currentTab();
    if (!cat) return;
    const a = tabAccess(cat);
    if (!a.share) { appNotice(NO_PERMISSION, "error"); return; }
    const res = await openShareDialog({ kind: "tab", resource: cat, access: a, myPerms: shareFor(cat), ownerOfResource: a.owner || isAdmin() });
    if (!res) return;
    setCategories(teacher.categories.map((c) => (c.id === cat.id ? { ...c, shares: res.shares, sharedWith: Object.keys(res.shares) } : c)));
    logActivity("tab_shared", `Changed access to the tab "${cat.name}": ${describeShareChange(res, "tab")}`, cat.id,
      { visibleTo: [...new Set([...audienceFor(cat, "tab"), ...res.changed])], resourceType: "tab", resourceId: cat.id, resourceName: cat.name });
    appNotice(`Access to "${cat.name}" saved. ${sharedSummary({ shares: res.shares })}.`, "success");
  }

  async deleteTab() {
    const cat = this.currentTab();
    if (!cat) return;
    if (!tabAccess(cat).deleteTab) { appNotice(NO_PERMISSION, "error"); return; }
    // Every quiz on this tab, archived ones included.
    const ids = [...teacher.quizzes.values()].filter((q) => q.categoryId === cat.id).map((q) => q.id);
    let moveTo = UNCATEGORIZED;
    if (ids.length) {
      const sameOwner = teacher.categories.filter((c) => c.id !== cat.id && (isAdmin() ? c.ownerId === cat.ownerId || c.ownerId === session.teacherId : c.ownerId === session.teacherId));
      const others = [...sameOwner.map((c) => ({ value: c.id, label: c.ownerId === session.teacherId ? c.name : `${c.name} (${c.ownerName || "teacher"})` })), { value: UNCATEGORIZED, label: "No tab (they stay under All quizzes)" }];
      if (!isAdmin() && ids.some((id) => teacher.quizzes.get(id)?.ownerId !== session.teacherId)) {
        appNotice("This tab has quizzes created by other people. Ask the Admin to delete it.", "error");
        return;
      }
      const chosen = await inputDialog({
        title: `Delete the "${cat.name}" tab?`,
        text: `Its ${pluralize(ids.length, "quiz", "quizzes")} will be moved, not deleted.${Object.keys(cat.shares || {}).length ? " Teachers it was shared with lose access through this tab." : ""}`,
        field: { type: "select", label: `Move the ${pluralize(ids.length, "quiz", "quizzes")} to`, options: others, value: others[0].value },
        okText: "Move quizzes and delete tab",
        danger: true,
        check: `Yes, delete the "${cat.name}" tab`
      });
      if (chosen === null) return;
      moveTo = chosen;
    } else {
      const ok = await confirmDialog({ title: `Delete the "${cat.name}" tab?`, text: "The tab is empty.", okText: "Delete tab", danger: true });
      if (!ok) return;
    }
    await deleteCategory(cat.id, ids, moveTo);
    ids.forEach((id) => { const q = teacher.quizzes.get(id); if (q) q.categoryId = moveTo; });
    const list = teacher.categories.filter((c) => c.id !== cat.id);
    setCategories(list);
    logActivity("tab_deleted", `Deleted the tab "${cat.name}"${ids.length ? ` (${ids.length} quizzes moved to ${categoryName(moveTo, list)})` : ""}`, cat.id, { visibleTo: audienceFor(cat, "tab"), resourceType: "tab", resourceId: cat.id, resourceName: cat.name });
    this.setTab(ids.length && moveTo ? moveTo : ALL);
    appNotice(`Tab "${cat.name}" deleted.${ids.length ? ` ${pluralize(ids.length, "quiz was", "quizzes were")} ${moveTo ? `moved to ${categoryName(moveTo, list)}` : "kept with no tab (see All quizzes)"}.` : ""}`, "success");
  }

  /** Tabs offered when moving: those every chosen quiz may go to. */
  moveTargets(quizzes) {
    const label = (c) => (c.ownerId === session.teacherId ? c.name : `${c.name} · ${c.ownerRole === "admin" ? "Admin" : c.ownerName || "teacher"}`);
    const opts = teacher.categories.filter((c) => quizzes.some((q) => canMoveTo(q, c.id))).map((c) => ({ value: c.id, label: label(c) }));
    if (quizzes.some((q) => canMoveTo(q, UNCATEGORIZED))) opts.push({ value: UNCATEGORIZED, label: "No tab (only under All quizzes)" });
    return opts;
  }

  /** Asks for a tab and moves the quizzes there (only categoryId changes). */
  async moveDialog(ids) {
    let quizzes = ids.map((id) => teacher.quizzes.get(id)).filter(Boolean);
    const skipped = quizzes.filter((q) => !quizAccess(q).move);
    quizzes = quizzes.filter((q) => quizAccess(q).move);
    if (!quizzes.length) { appNotice(NO_PERMISSION, "error"); return; }
    const first = quizzes[0];
    const current = quizzes.length === 1 ? categoryOf(first, teacher.categories) : null;
    const options = this.moveTargets(quizzes);
    if (!options.length) { appNotice("There is no tab you may move these quizzes to.", "info"); return; }
    const fallback = options.some((o) => o.value === this.tab) && this.tab !== current ? this.tab : options.find((o) => o.value !== current)?.value ?? options[0].value;
    const to = await inputDialog({
      title: quizzes.length === 1 ? `Move "${first.title}"` : `Move ${quizzes.length} quizzes`,
      text: [teacher.categories.length ? "" : "No tabs yet. Create one with New tab first.", skipped.length ? `${pluralize(skipped.length, "selected quiz", "selected quizzes")} you may not move will be left as they are.` : ""].filter(Boolean).join(" "),
      field: { type: "select", label: "Move to tab", options, value: fallback },
      okText: "Move"
    });
    if (to === null) return;
    const allowed = quizzes.filter((q) => canMoveTo(q, to));
    const moving = allowed.filter((q) => categoryOf(q, teacher.categories) !== to || (q.categoryId || "") !== to).map((q) => q.id);
    const notAllowed = quizzes.length - allowed.length;
    if (!moving.length) { appNotice(to ? `Already in ${categoryName(to, teacher.categories)}.` : "These quizzes already have no tab.", "info"); return; }
    await moveQuizzes(moving, to, bulkBatchSize());
    moving.forEach((id) => Object.assign(teacher.quizzes.get(id), { categoryId: to, updatedAt: new Date() }));
    this.logBulk("quiz_moved", `Moved ${pluralize(moving.length, "quiz", "quizzes")} to ${to ? `the tab "${categoryName(to, teacher.categories)}"` : "no tab"}`, moving);
    this.selected.clear();
    this.renderList();
    const note = notAllowed ? ` ${pluralize(notAllowed, "quiz was", "quizzes were")} not moved (you may not put ${notAllowed === 1 ? "it" : "them"} in that tab).` : "";
    appNotice((to ? `Moved ${pluralize(moving.length, "quiz", "quizzes")} to ${categoryName(to, teacher.categories)}.` : `Removed ${pluralize(moving.length, "quiz", "quizzes")} from their tab. They are under All quizzes.`) + note, "success");
  }

  /** One activity entry for an action on several quizzes (visible to everyone with access to them). */
  logBulk(action, text, ids) {
    const qs = ids.map((id) => teacher.quizzes.get(id)).filter(Boolean);
    const visibleTo = [...new Set(qs.flatMap((q) => audienceFor(q, "quiz")))];
    const names = qs.map((q) => q.title).join(", ");
    logActivity(action, `${text}: ${names}`.slice(0, 300), ids.join(",").slice(0, 200),
      { visibleTo, resourceType: "quiz", resourceId: ids.length === 1 ? ids[0] : "", resourceName: qs.length === 1 ? qs[0].title : `${qs.length} quizzes` });
  }

  // ------------------------------------------------------------ quiz list

  fillGradeFilter() {
    const sel = this.$("grade");
    const grades = [...new Set([...myGrades(teacher.settings), ...this.myQuizzes().map((q) => q.grade).filter(Boolean)])];
    sel.innerHTML = '<option value="">All grades</option>' + grades.map((g) => `<option value="${escapeHtml(g)}">Grade ${escapeHtml(g)}</option>`).join("");
    sel.value = grades.includes(this.filters.grade) ? this.filters.grade : "";
    this.filters.grade = sel.value;
    const own = this.$("owner");
    if (own) {
      const owners = [...new Map(this.myQuizzes().map((q) => [q.ownerRole === "admin" ? "__admin" : q.ownerId || "__legacy", ownerLabel(q).replace(" (older quiz)", "")])).entries()]
        .sort((a, b) => (a[0] === "__admin" ? -1 : b[0] === "__admin" ? 1 : a[1].localeCompare(b[1])));
      own.innerHTML = '<option value="">Everyone</option>' + owners.map(([id, name]) => `<option value="${escapeHtml(id)}">${escapeHtml(name)}</option>`).join("");
      own.value = owners.some(([id]) => id === this.filters.owner) ? this.filters.owner : "";
      this.filters.owner = own.value;
    }
  }

  statusMatches(q) {
    switch (this.filters.status) {
      case "open": return !q.archived && isOpen(q);
      case "closed": return !q.archived && !isOpen(q);
      case "archived": return !!q.archived;
      case "all": return true;
      default: return !q.archived;
    }
  }

  /** Tab + filters + search, then sorted: the complete list the table shows. */
  visibleQuizzes() {
    const term = this.filters.search.trim().toLowerCase();
    const list = this.myQuizzes()
      .filter((q) => this.inTab(q))
      .filter((q) => !this.filters.mine || (this.filters.mine === "own" ? q.ownerId === session.teacherId : q.ownerId !== session.teacherId))
      .filter((q) => this.statusMatches(q))
      .filter((q) => !this.filters.grade || String(q.grade) === this.filters.grade)
      .filter((q) => !this.filters.owner || (this.filters.owner === "__admin" ? q.ownerRole === "admin" : (q.ownerId || "__legacy") === this.filters.owner))
      .filter((q) => !term || String(q.title).toLowerCase().includes(term) || q.id.toLowerCase().includes(term));
    return sortRows(list, this.sort, {
      value: (q, k) => (k === "attempts" ? (this.attemptCounts.has(q.id) ? this.attemptCounts.get(q.id) : null) : QUIZ_VALUE[k](q)),
      tieBreak: (a, b) => String(a.title).localeCompare(String(b.title), undefined, { numeric: true })
    });
  }

  renderList() {
    this.renderTabs();
    // Forget selections that no longer exist.
    [...this.selected].forEach((id) => { if (!teacher.quizzes.has(id)) this.selected.delete(id); });
    const list = this.visibleQuizzes();
    this.qpage = clampPage(this.qpage, list.length, this.qsize);
    const shown = pageSlice(list, this.qpage, this.qsize);
    const archivedCount = this.myQuizzes().filter((q) => q.archived && this.inTab(q)).length;
    const hiddenArchived = archivedCount && !["archived", "all"].includes(this.filters.status);
    this.$("count").textContent = `${pluralize(list.length, "quiz", "quizzes")}${hiddenArchived ? ` · ${archivedCount} archived hidden` : ""}`;
    paintSortHeaders(this.el.querySelector(".quiz-table"), this.sort);
    let empty = "";
    if (!list.length) {
      const anyHere = this.myQuizzes().some((q) => this.inTab(q));
      empty = !this.myQuizzes().length ? "No quizzes yet. Add a question bank file above."
        : !anyHere ? (this.tab === ALL ? "No quizzes yet." : "No quizzes in this tab yet.")
          : "No quizzes match these filters.";
    }
    this.$("list").innerHTML = shown.length ? shown.map((q) => this.quizRow(q)).join("") : `<tr><td colspan="16" class="empty">${escapeHtml(empty)}</td></tr>`;
    this.loadAttemptCounts(shown);
    this.$("pager").innerHTML = pagerHtml({ page: this.qpage, size: this.qsize, total: list.length, label: "quizzes", sizeKey: "quizzes" });
    const all = this.$("select-all");
    const selShown = list.filter((q) => this.selected.has(q.id)).length;
    all.checked = !!list.length && selShown === list.length;
    all.indeterminate = selShown > 0 && selShown < list.length;
    this.renderSelection();
  }

  /** Live update: students started or submitted; recount those quizzes' attempts. */
  liveUpdate(ids) {
    let changed = false;
    ids.forEach((id) => { const p = attemptIdParts(id); if (p && this.attemptCounts.delete(p.quizId)) changed = true; });
    if (changed && this.shown) this.renderList();
  }

  /** Counts attempts for the quizzes on screen (1 small count query each; cached). */
  async loadAttemptCounts(quizzes) {
    const todo = quizzes.filter((q) => !this.attemptCounts.has(q.id) && !this.counting?.has(q.id));
    if (!todo.length) return;
    this.counting = this.counting || new Set();
    todo.forEach((q) => this.counting.add(q.id));
    await Promise.all(todo.map(async (q) => {
      try {
        const n = await countAttempts("active", { quizId: q.id });
        this.attemptCounts.set(q.id, n);
        const cell = this.$("list").querySelector(`[data-attempts="${CSS.escape(q.id)}"]`);
        if (cell) cell.textContent = String(n);
      } catch (err) {
        console.warn("Attempt count unavailable", q.id, err);
      } finally {
        this.counting.delete(q.id);
      }
    }));
  }

  renderSelection() {
    const n = this.selected.size;
    this.$("selection").hidden = !n;
    this.$("sel-count").textContent = `${pluralize(n, "quiz", "quizzes")} selected`;
    if (!n) { this.$("bulk").innerHTML = ""; return; }
    const sel = this.selectedQuizzes();
    const count = (k, test = () => true) => sel.filter((q) => quizAccess(q)[k] && test(q)).length;
    const nMove = count("move");
    const nOpen = count("publish", (q) => !q.archived && !isOpen(q) && canOpen(q));
    const nClose = count("publish", (q) => !q.archived && isOpen(q));
    const nDur = count("edit", (q) => !q.archived);
    const nArch = count("archive", (q) => !q.archived);
    const nUnarch = count("archive", (q) => q.archived);
    const nDel = count("del");
    const nShare = count("share");
    const b = (act, label, n, icon, cls = "") => `<button type="button" class="btn btn-small ${cls}" data-bulk="${act}" data-icon="${icon}"${n ? "" : " disabled"} title="${n ? `${n} of ${sel.length} selected` : "None of the selected quizzes allows this for you"}">${label}${n && n !== sel.length ? ` <span class="chip-count">${n}</span>` : ""}</button>`;
    const m = (act, label, n, icon, cls = "") => `<button type="button" data-bulk="${act}" data-icon="${icon}" class="${cls}"${n ? "" : " disabled"}>${label}${n && n !== sel.length ? ` (${n})` : ""}</button>`;
    this.$("bulk").innerHTML = `
      ${b("move", "Move to tab…", nMove, "folder-open")}
      ${b("open", "Open", nOpen, "lock-open")}
      ${b("close", "Close", nClose, "lock")}
      ${b("duration", "Set timing…", nDur, "stopwatch")}
      <details class="menu menu-right"><summary class="btn btn-small" data-icon="ellipsis">More</summary><div class="menu-list">
        ${m("duplicate","Duplicate",count("merge"),"copy")}
        ${sel.length>1?m("merge","Merge quizzes…",count("merge") === sel.length ? sel.length : 0,"copy"):""}
        ${m("exportJson","Download JSON",count("exportJson") === sel.length ? sel.length : 0,"copy")}
        ${m("exportExcel","Download Excel",count("exportExcel") === sel.length ? sel.length : 0,"copy")}
        ${m("exportPdf","Print / PDF · questions",count("exportPdf") === sel.length ? sel.length : 0,"copy")}
        ${m("exportPdfKey","Print / PDF · answers",count("exportPdf") === sel.length ? sel.length : 0,"copy")}
        ${m("archive", "Archive", nArch, "box-archive")}
        ${m("unarchive", "Unarchive", nUnarch, "box-open")}
        ${isAdmin() || nShare ? m("share", "Share with teachers…", nShare, "user-group") : ""}
        ${m("delete", "Delete…", nDel, "trash", "danger")}
      </div></details>`;
  }

  selectedQuizzes() { return [...this.selected].map((id) => teacher.quizzes.get(id)).filter(Boolean); }

  // ------------------------------------------------------------ bulk actions

  /** Applies one action to the selected quizzes the user may change; the rest are left as they are. */
  async operate(action,items) {
    if(this.processing)return;
    const box=this.$("operation");
    this.processing=true;
    box.hidden=false;
    const report=text=>{box.textContent=text;};
    box.scrollIntoView({block:'nearest'});
    const retry=jobs=>{
      const button=document.createElement("button");
      button.type="button";button.className="btn btn-small";button.textContent="Retry failed quizzes";
      button.onclick=()=>this.operate(action,jobs);
      box.append(button);
    };
    try{
      const {done,failed}=await exportBanks(items,action,report);
      const verb=action==="duplicate"?"copied as closed quizzes":action.startsWith("exportPdf")?"prepared for printing":"prepared for download";
      report(done.length+" "+verb+" · "+failed.length+" failed");
      if(failed.length){
        const list=document.createElement("ul");
        for(const {item,message} of failed){
          const li=document.createElement("li");
          li.textContent=(item.title||item.id)+" — "+message;list.append(li);
        }
        box.append(list);retry(failed.map(x=>x.item));
      }
      if(action==="duplicate"&&done.length){
        done.forEach(x=>this.selected.delete(x.id));
        this.renderSelection();
        await reloadQuizzes().catch(()=>box.append(" Copies saved. Refresh the quiz list."));
      }
    }catch(error){
      report("Could not prepare the output. "+friendlyError(error));
      if(action!=="duplicate")retry(items);
    }finally{this.processing=false;}
  }

  async bulkAction(act) {
    const sel = this.selectedQuizzes();
    if (!sel.length) return;
    if (act === "duplicate" || act.startsWith("export")) return this.operate(act,sel);
    if (act === "merge") {
      if (this.imp) return appNotice("Finish the current import first.", "warning");
      const lessons = await exportBanks(sel,act,msg=>appNotice(msg,"info"));
      if (!lessons) return;
      const bank = new File([JSON.stringify({lessons})],"selected-quizzes.json",{type:"application/json"});
      await this.readFiles([bank]);
      this.imp.mode = sel.length > 1 ? "merge" : "separate";
      if (this.imp.errors.length || this.imp.lessons.length !== sel.length) {
        this.resetImport();
        return appNotice("Some source questions could not be imported. Check the source banks before merging.","error");
      }
      this.imp.sourceIds = sel.map(q=>q.id);
      this.imp.mergeTitle = sel.map(q=>q.title).join(" + ").slice(0,120);
      this.imp.lessons.forEach((lesson,i)=>{lesson.sourceId=sel[i].id;});
      this.renderImport();
      const preview = this.$("preview");
      preview.closest(".card").classList.remove("is-collapsed");
      preview.scrollIntoView({block:"start"});
      return appNotice("Review the questions, title and class before adding. Original quizzes are retained.","info");
    }
    const need = { move: "move", open: "publish", close: "publish", duration: "edit", archive: "archive", unarchive: "archive", delete: "del", share: "share" }[act];
    const ok = sel.filter((q) => quizAccess(q)[need]);
    const notMine = sel.length - ok.length;
    const skipNote = notMine ? ` ${pluralize(notMine, "selected quiz was", "selected quizzes were")} skipped (no permission).` : "";
    if (!ok.length) { appNotice(NO_PERMISSION, "error"); return; }
    if (act === "move") return this.moveDialog(ok.map((q) => q.id));
    if (act === "share") return this.bulkShare(ok);
    if (act === "open" || act === "close") {
      const opening = act === "open";
      let list = ok.filter((q) => !q.archived && isOpen(q) !== opening);
      const blocked = opening ? list.filter((q) => !canOpen(q)) : [];
      list = list.filter((q) => !blocked.includes(q));
      if (!list.length) { appNotice(opening ? "The selected quizzes are already open (or archived)." : "The selected quizzes are already closed.", "info"); return; }
      const sure = await confirmDialog({ title: `${opening ? "Open" : "Close"} ${pluralize(list.length, "quiz", "quizzes")}?`, text: opening ? (isAdmin() ? "Students of each quiz's sections can start them at once." : "Students of your own sections can start them at once. Other teachers' sections are not changed.") : (isAdmin() ? "Students of every section can no longer start them. Attempts already started can still be submitted." : "Students of your sections can no longer start them. Other teachers' sections are not changed."), okText: opening ? "Open" : "Close" });
      if (!sure) return;
      const changes = new Map(list.map((q) => [q.id, { ...openChange(q, teacher.settings, opening), ...(opening && !q.firstOpenedAt ? { firstOpenedAt: Timestamp.now() } : {}) }]));
      await this.bulkUpdate(list, (q) => changes.get(q.id));
      this.logBulk(opening ? "quiz_opened" : "quiz_closed", `${opening ? "Opened" : "Closed"} ${pluralize(list.length, "quiz", "quizzes")}`, list.map((q) => q.id));
      return this.bulkDone(`${opening ? "Opened" : "Closed"} ${pluralize(list.length, "quiz", "quizzes")}.${blocked.length ? ` ${pluralize(blocked.length, "quiz is", "quizzes are")} for a grade you have no section in, and stayed closed.` : ""}${skipNote}`);
    }
    if (act === "duration") {
      const list = ok.filter((q) => !q.archived);
      const picked = await durationDialog(list);
      if (!picked) return;
      const minutes = picked.m;
      await this.bulkUpdate(list, () => ({ durationMin: minutes, minTimeMin: picked.minTimeMin, minQuestionSec: picked.minQuestionSec }));
      this.logBulk("quiz_edited", `Set the time limit to ${minutes ? durationLabel(minutes, { long: true }) : "none"} for ${pluralize(list.length, "quiz", "quizzes")}`, list.map((q) => q.id));
      const extra = [picked.minTimeMin && `earliest submit after ${durationLabel(picked.minTimeMin, { long: true })}`, picked.minQuestionSec && `${picked.minQuestionSec} s on each question`].filter(Boolean).join(", ");
      return this.bulkDone(`${minutes ? `Time limit set to ${durationLabel(minutes, { long: true })}` : "No time limit"}${extra ? `, ${extra}` : ""} for ${pluralize(list.length, "quiz", "quizzes")}.${skipNote}`);
    }
    if (act === "archive" || act === "unarchive") {
      const arch = act === "archive";
      const list = ok.filter((q) => !!q.archived !== arch);
      if (!list.length) { appNotice(arch ? "The selected quizzes are already archived." : "None of the selected quizzes is archived.", "info"); return; }
      const sure = await confirmDialog({ title: `${arch ? "Archive" : "Unarchive"} ${pluralize(list.length, "quiz", "quizzes")}?`, text: arch ? "They are closed and hidden from students. Student records are kept. You can unarchive them later." : "They come back closed; open them when students should see them.", okText: arch ? "Archive" : "Unarchive" });
      if (!sure) return;
      await this.bulkUpdate(list, (q) => arch ? archiveChange(q) : { archived: false });
      this.logBulk(arch ? "quiz_archived" : "quiz_unarchived", `${arch ? "Archived" : "Unarchived"} ${pluralize(list.length, "quiz", "quizzes")}`, list.map((q) => q.id));
      return this.bulkDone(`${arch ? "Archived" : "Unarchived"} ${pluralize(list.length, "quiz", "quizzes")}.${arch && !["archived", "all"].includes(this.filters.status) ? " Choose Status: Archived to see them." : ""}${skipNote}`);
    }
    if (act === "delete") {
      const res = await confirmDialog({
        title: `Delete ${pluralize(ok.length, "quiz", "quizzes")}?`,
        text: deletionWarning(ok)+skipNote,
        okText: `Delete ${pluralize(ok.length, "quiz", "quizzes")}`, danger: true, check: `Yes, permanently delete ${pluralize(ok.length, "quiz", "quizzes")}`
      });
      if (!res) return;
      // Each exam can require seven deletes, including its access gates.
      const size = isAdmin() ? 70 : 2;
      for (let i = 0; i < ok.length; i += size) {
        const batch = writeBatch(db);
        const group = ok.slice(i, i + size);
        for (const q of group) {
          if (isExam(q) || q.assessmentType === "test") await clearExamData(q, { batch });
          for (const c of ["quizzes", "quizContent", "answerKeys"]) batch.delete(doc(db, c, q.id));
        }
        await batch.commit();
        this.logBulk("quiz_deleted", `Deleted ${pluralize(group.length, "quiz", "quizzes")}`, group.map(q => q.id));
      }
      clearKeyCache();
      this.$("key").innerHTML = "";
      await reloadQuizzes();
      return this.bulkDone(`Deleted ${pluralize(ok.length, "quiz", "quizzes")}.${skipNote}`);
    }
    return undefined;
  }

  /** Updates several quiz documents (fields from change(q) plus the update stamp). */
  async bulkUpdate(list, change) {
    const size = bulkBatchSize();
    for (let i = 0; i < list.length; i += size) {
      const batch = writeBatch(db);
      list.slice(i, i + size).forEach((q) => batch.update(doc(db, "quizzes", q.id), { ...change(q), ...updateStamp() }));
      await batch.commit();
      list.slice(i, i + size).forEach((q) => Object.assign(q, change(q), { updatedAt: new Date() }));
    }
  }

  bulkDone(message) {
    this.selected.clear();
    this.renderList();
    appNotice(message, "success");
  }

  /** Admin (or teachers allowed to share): the same access for several quizzes at once. */
  async bulkShare(list) {
    if (list.length === 1) return this.shareQuiz(list[0]);
    const res = await openShareDialog({ kind: "quiz", resource: { id: "", title: `${list.length} quizzes`, shares: {} }, access: { share: true }, myPerms: null, ownerOfResource: true, dryRun: true });
    if (!res) return undefined;
    if (!isAdmin()) return this.teacherBulkShare(list, res);
    // Adds or changes the chosen teachers' access on every quiz; other teachers' access stays.
    const size = bulkBatchSize();
    for (let i = 0; i < list.length; i += size) {
      const batch = writeBatch(db);
      list.slice(i, i + size).forEach((q) => {
        const shares = { ...(q.shares || {}), ...res.shares };
        batch.update(doc(db, "quizzes", q.id), { shares, sharedWith: Object.keys(shares), lastShareTarget: "", ...updateStamp() });
        q.shares = shares; q.sharedWith = Object.keys(shares);
      });
      await batch.commit();
    }
    this.logBulk("quiz_shared", `Shared ${pluralize(list.length, "quiz", "quizzes")}: ${describeShareChange(res, "quiz")}`, list.map((q) => q.id));
    return this.bulkDone(`Shared ${pluralize(list.length, "quiz", "quizzes")}.`);
  }

  /**
   * A teacher shares several quizzes at once. Same rules as one at a time:
   * one teacher per write, never "Share access", and on a quiz shared with
   * them at most their own permissions. Quizzes where the access cannot be
   * given are skipped and reported.
   */
  async teacherBulkShare(list, res) {
    const targets = Object.keys(res.shares || {});
    if (!targets.length) return undefined;
    if (targets.some((id) => res.shares[id]?.share)) { appNotice("Only the Admin can give Share access.", "error"); return undefined; }
    let done = 0;
    const skipped = new Set();
    for (const q of list) {
      const a = quizAccess(q);
      let cur = { ...(q.shares || {}) };
      for (const id of targets) {
        if (id === q.ownerId || !canGrant(a, a.full, a.perms, res.shares[id], cur[id])) { skipped.add(q.id); continue; }
        try {
          cur = await saveShares("quizzes", q.id, { ...cur, [id]: res.shares[id] }, id);
          done++;
        } catch (err) {
          console.error(err);
          skipped.add(q.id);
        }
      }
      q.shares = cur; q.sharedWith = Object.keys(cur);
    }
    const ok = list.filter((q) => !skipped.has(q.id));
    if (done) this.logBulk("quiz_shared", `Shared ${pluralize(ok.length, "quiz", "quizzes")}: ${describeShareChange(res, "quiz")}`, ok.map((q) => q.id));
    this.bulkDone(`Shared ${pluralize(ok.length, "quiz", "quizzes")}.${skipped.size ? ` ${pluralize(skipped.size, "quiz was", "quizzes were")} skipped: you cannot give that access there (more than your own access, or the teacher owns it).` : ""}`);
    return undefined;
  }

  async shareQuiz(quiz) {
    const a = quizAccess(quiz);
    if (!a.share) { appNotice(NO_PERMISSION, "error"); return; }
    const res = await openShareDialog({ kind: "quiz", resource: quiz, access: a, myPerms: a.perms, ownerOfResource: a.full });
    if (!res) return;
    Object.assign(quiz, { shares: res.shares, sharedWith: Object.keys(res.shares) });
    logActivity("quiz_shared", `Changed access to the quiz "${quiz.title}": ${describeShareChange(res, "quiz")}`, quiz.id,
      { visibleTo: [...new Set([...audienceFor(quiz), ...res.changed])], resourceType: "quiz", resourceId: quiz.id, resourceName: quiz.title });
    this.renderList();
    appNotice(`Access to "${quiz.title}" saved. ${sharedSummary(quiz)}.`, "success");
  }

  quizRow(q) {
    const id = escapeHtml(q.id);
    const a = quizAccess(q);
    const lessons = Array.isArray(q.lessons) ? q.lessons : [];
    const kind = q.merged
      ? `<span class="badge badge-info" title="${escapeHtml(lessons.map((l) => l.title).join(", "))}">Merged · ${lessons.length} lessons</span>`
      : '<span class="badge badge-muted">Individual</span>';
    const os = openState(q, teacher.settings);
    const secList = (l) => l.map((x) => escapeHtml(x)).join(", ");
    const status = q.archived ? '<span class="badge badge-muted">Archived</span>'
      : (os.openForMe ? '<span class="badge badge-success">Open</span>' : '<span class="badge">Closed</span>');
    const openIn = !q.archived && q.grade && os.open.length
      ? sectionsHtml(teacher.settings, q.grade, os.open, { item: (x) => (isAdmin() || os.mine.includes(x) ? null : { cls: "muted", title: "Opened by another teacher" }) })
      : '<span class="muted">—</span>';
    const timeCell = quizDuration(q) ? escapeHtml(durationLabel(quizDuration(q))) : '<span class="muted">—</span>';
    const cat = categoryOf(q, teacher.categories);
    const created = q.createdAt || q.importedAt;
    const sel = this.selected.has(q.id);
    const nShared = Object.keys(q.shares || {}).length;
    const access = accessLabel(q);
    const creator = creatorLabel(q);
    const owner = ownerLabel(q);
    const items = [
      ...[["duplicate","Duplicate","merge"],["exportJson","Download JSON","exportJson"],["exportExcel","Download Excel","exportExcel"],["exportPdf","Print / PDF · questions","exportPdf"],["exportPdfKey","Print / PDF · answers","exportPdf"]].filter(([, ,grant])=>a[grant]).map(([action,label])=>`<button type="button" data-act="${action}" data-id="${id}">${label}</button>`),
      (isExam(q) || q.assessmentType==="test") && (isAdmin() || a.keys || a.manageResults) ? `<button type="button" data-act="exam" data-id="${id}" data-icon="key">${q.assessmentType==="test" ? "Test key" : "Exam settings"}…</button>` : "",
      a.move ? `<button type="button" data-act="move" data-id="${id}" data-icon="folder-open">Move to tab…</button>` : "",
      a.share ? `<button type="button" data-act="share" data-id="${id}" data-icon="user-group">Share…</button>` : "",
      canPresent(a) ? `<button type="button" data-act="key" data-id="${id}">View answer key</button>` : "",
      !isAdmin() && !a.full && a.viewResults ? `<button type="button" data-act="results" data-id="${id}" data-icon="table-list">Results</button>` : "",
      a.archive ? `<button type="button" data-act="${q.archived ? "unarchive" : "archive"}" data-id="${id}">${q.archived ? "Unarchive" : "Archive"}</button>` : "",
      a.del ? `<button type="button" data-act="delete" data-id="${id}" class="danger">Delete…</button>` : ""
    ].filter(Boolean);
    return `
      <tr class="${sel ? "selected" : ""}">
        <td class="col-check"><input type="checkbox" data-select="${id}"${sel ? " checked" : ""} aria-label="Select ${escapeHtml(q.title)}"></td>
        <td>
          <div class="quiz-title">${escapeHtml(q.title)}${isExam(q) ? ' <span class="badge badge-exam" title="Examination: students need its access code">Exam</span>' : ""}</div>
          ${q.merged ? `<div class="small muted quiz-sub" title="${escapeHtml(lessons.map((l) => l.title).join(", "))}">${lessons.length} lessons merged</div>` : ""}
        </td>
        <td class="nowrap"><code class="quiz-id">${id}</code></td>
        <td class="nowrap">${q.grade ? escapeHtml(q.grade) : '<span class="muted">Any</span>'}</td>
        <td class="nowrap">${sectionsHtml(teacher.settings, q.grade, q.sections)}</td>
        <td class="nowrap">${status}</td>
        <td class="nowrap">${openIn}</td>
        <td class="nowrap">${cat ? escapeHtml(categoryName(cat, teacher.categories)) : '<span class="muted">—</span>'}</td>
        <td class="small owner-cell">${escapeHtml(creator)}${owner !== creator ? `<div class="muted">Owner: ${escapeHtml(owner)}</div>` : ""}</td>
        <td class="num">${q.questionCount ?? "—"}</td>
        <td class="num">${q.totalMarks ?? "—"}</td>
        <td class="nowrap">${timeCell}</td>
        <td class="num" data-attempts="${id}">${this.attemptCounts.has(q.id) ? this.attemptCounts.get(q.id) : '<span class="muted">…</span>'}</td>
        <td class="nowrap">${nShared && (isAdmin() || a.full) ? `<span class="share-count" title="${escapeHtml(sharedSummary(q))}"><i class="fa-solid fa-user-group" aria-hidden="true"></i>${nShared}</span>` : access && access !== "Owner" ? escapeHtml(access) : '<span class="muted">—</span>'}</td>
        <td class="small nowrap" title="${created ? escapeHtml(formatDateTime(created)) : ""}${q.updatedAt ? ` · Last changed ${escapeHtml(formatDateTime(q.updatedAt))}${q.updatedByName ? ` by ${escapeHtml(q.updatedByName)}` : ""}` : ""}">${created ? escapeHtml(formatDate(created)) : "—"}</td>
        <td class="actions-cell">
          ${q.archived || !a.publish || (!os.openForMe && !canOpen(q)) ? "" : `<button type="button" class="btn btn-small" data-act="toggle" data-id="${id}">${os.openForMe ? "Close" : "Open"}</button>`}
          ${a.edit ? `<button type="button" class="btn btn-small" data-act="edit" data-id="${id}">Edit</button>` : ""}
          ${canPresent(a) ? `<button type="button" class="btn btn-small btn-live" data-act="live" data-id="${id}" data-icon="chalkboard-user" title="Live Classroom Mode: present this quiz to the class" aria-label="Live Classroom Mode for ${escapeHtml(q.title)}">Live</button>` : ""}
          ${items.length ? `<details class="menu menu-right">
            <summary class="btn btn-small" aria-label="More actions">⋯</summary>
            <div class="menu-list">${items.join("")}</div>
          </details>` : ""}
        </td>
      </tr>`;
  }

  async onListClick(e) {
    const btn = e.target.closest("button[data-act]");
    if (!btn) return;
    btn.closest("details")?.removeAttribute("open");
    const quiz = teacher.quizzes.get(btn.dataset.id);
    if (!quiz) return;
    const act = btn.dataset.act;
    if (act==="duplicate" || act.startsWith("export")) return this.operate(act,[quiz]);
    if (act === "live") { this.run(() => openClassroom(quiz)); return; }
    if (act === "exam") { this.run(() => openExamSettings(quiz, { onChanged: () => this.renderList() })); return; }
    const a = quizAccess(quiz);
    const need = { toggle: "publish", archive: "archive", unarchive: "archive", edit: "edit", move: "move", delete: "del", share: "share", results: "viewResults", key: "view" }[act];
    try {
      if (need && !a[need]) { appNotice(NO_PERMISSION, "error"); return; }
      const log = (action, text) => logActivity(action, text, quiz.id, { visibleTo: audienceFor(quiz), resourceType: "quiz", resourceId: quiz.id, resourceName: quiz.title });
      if (act === "toggle") {
        const opening = !isOpen(quiz);
        if (opening && !canOpen(quiz)) { appNotice(`You have no section of Grade ${quiz.grade || "?"} to open this quiz for. Contact the Admin.`, "error"); return; }
        const secs = openTargets(quiz, teacher.settings);
        const where = quiz.grade && secs.length ? ` for Section ${secs.join(", ")}` : "";
        await this.setStatus(quiz, openChange(quiz, teacher.settings, opening), `"${quiz.title}" is now ${opening ? `open${where}` : `closed${isAdmin() ? "" : where}`}.`);
        log(opening ? "quiz_opened" : "quiz_closed", `${opening ? "Opened" : "Closed"} quiz "${quiz.title}"${isAdmin() && !opening ? "" : where}`);
      }
      else if (act === "archive") {
        const ok = await confirmDialog({
          title: `Archive "${quiz.title}"?`,
          text: "It is hidden from students. You can unarchive it later.",
          okText: "Archive quiz"
        });
        if (ok) { await this.setStatus(quiz, archiveChange(quiz), `"${quiz.title}" was archived. Choose Status: Archived to see it.`); log("quiz_archived", `Archived quiz "${quiz.title}"`); }
      } else if (act === "unarchive") { await this.setStatus(quiz, { archived: false }, `"${quiz.title}" was unarchived. It is closed; press Open when students should see it.`); log("quiz_unarchived", `Unarchived quiz "${quiz.title}"`); }
      else if (act === "edit") await this.editQuiz(quiz);
      else if (act === "move") await this.moveDialog([quiz.id]);
      else if (act === "share") await this.shareQuiz(quiz);
      else if (act === "results") await openQuizResults(quiz);
      else if (act === "key") await this.showAnswerKey(quiz);
      else if (act === "delete") await this.deleteQuiz(quiz);
    } catch (err) {
      console.error(err);
      appNotice(err?.code === "permission-denied" ? NO_PERMISSION : friendlyError(err), "error");
    }
  }

  async setStatus(quiz, changes, message) {
    // The first time a quiz is opened it counts as assigned to its students (Check My Results).
    const opened = changes.active && !quiz.firstOpenedAt && (!changes.openSections || changes.openSections.length) ? { firstOpenedAt: serverTimestamp() } : {};
    const batch = writeBatch(db);
    batch.update(doc(db, "quizzes", quiz.id), { ...changes, ...opened, ...updateStamp() });
    await batch.commit();
    Object.assign(quiz, changes, opened.firstOpenedAt ? { firstOpenedAt: new Date() } : {}, { updatedAt: new Date() });
    this.renderList();
    appNotice(message, "success");
  }

  async editQuiz(quiz) {
    const a = quizAccess(quiz);
    // Only the owner (or the Admin) changes who takes a quiz; shared editors change the rest.
    const lockClasses = !isAdmin() && !a.full && !a.own;
    const grades = [...new Set([...myGrades(teacher.settings), ...(quiz.grade ? [quiz.grade] : [])])];
    const values = await editDialog(quiz, grades, teacher.settings.passPercent, { lockClasses });
    if (!values) return;
    const passChanged = (values.passPercent ?? null) !== (quiz.passPercent ?? null);
    const gradeChanged = values.grade !== (quiz.grade || "") || values.sections.join() !== (quiz.sections || []).join();
    const durationChanged = values.durationMin !== quizDuration(quiz);
    const meta = { title: values.title, description: values.description, passPercent: values.passPercent, durationMin: values.durationMin,
      minTimeMin: values.minTimeMin, minQuestionSec: values.minQuestionSec, ...updateStamp() };
    if (a.randomization) Object.assign(meta,{shuffleQuestions:values.shuffleQuestions,shuffleOptions:values.shuffleOptions});
    if (a.marks) meta.markPolicy = values.markPolicy;
    if (a.selection) meta.selection = values.selection;
    if (a.keys) meta.testKey = values.testKey;
    const typeChanged = values.assessmentType !== (quiz.assessmentType || "normal");
    if (typeChanged && a.assessment) meta.assessmentType = values.assessmentType;
    if (!lockClasses) Object.assign(meta, { grade: values.grade, sections: values.sections });
    // A new grade: the old grade's open sections no longer apply, so the quiz closes.
    if (!lockClasses && values.grade !== (quiz.grade || "") && quiz.active) Object.assign(meta, { active: false, openSections: [] });
    const keyChanges = { title: values.title, passPercent: values.passPercent };
    // A new pass mark changes results, so give the answer key a new version
    // stamp: existing results then show "Needs regrading".
    if (passChanged) {
      const importedAt = Timestamp.now();
      meta.importedAt = importedAt;
      keyChanges.importedAt = importedAt;
      if (!quiz.importedAt) keyChanges.version = quiz.version || "1";
    }
    const batch = writeBatch(db);
    batch.update(doc(db, "quizzes", quiz.id), meta);
    batch.set(doc(db, "answerKeys", quiz.id), keyChanges, { merge: true });
    appNotice("Saving quiz…");
    await batch.commit();
    clearKeyCache();
    Object.assign(quiz, meta, { updatedAt: new Date() });
    logActivity("quiz_edited", `Edited quiz "${values.title}"${quiz.ownerId !== session.teacherId ? ` (owner: ${ownerLabel(quiz)})` : ""}`, quiz.id, { visibleTo: audienceFor(quiz), resourceType: "quiz", resourceId: quiz.id, resourceName: values.title });
    this.renderList();
    const notes = [];
    if (gradeChanged && !lockClasses) notes.push("Only students of the chosen grade and sections see it.");
    if (passChanged) notes.push("Existing results now show Needs regrading so the new pass mark can be applied.");
    if (durationChanged) notes.push(values.durationMin ? `Time limit: ${durationLabel(values.durationMin, { long: true })} for attempts started from now on.` : "No time limit for attempts started from now on.");
    if (typeChanged) notes.push(values.assessmentType === "examination" ? "It is now an examination: set its access codes under ⋯ → Exam settings." : values.assessmentType==="test" ? "Configure its key under Test key." : "It is now a normal quiz.");
    appNotice(`Saved "${values.title}". ${notes.join(" ")}`.trim(), "success");
    await reloadQuizzes();
  }

  async deleteQuiz(quiz) {
    const res = await confirmDialog({
      title: `Delete "${quiz.title}"?`,
      text: deletionWarning([quiz]),
      okText: "Delete quiz",
      danger: true,
      check: "Yes, permanently delete this quiz"
    });
    if (!res) return;
    const batch = writeBatch(db);
    if (isExam(quiz) || quiz.assessmentType === "test") await clearExamData(quiz, { batch });
    ["quizzes", "quizContent", "answerKeys"].forEach((c) => batch.delete(doc(db, c, quiz.id)));
    await batch.commit();
    logActivity("quiz_deleted", `Deleted quiz "${quiz.title}"${quiz.ownerId !== session.teacherId ? ` (owner: ${ownerLabel(quiz)})` : ""}`, quiz.id, { visibleTo: audienceFor(quiz), resourceType: "quiz", resourceId: quiz.id, resourceName: quiz.title });
    clearKeyCache();
    this.$("key").innerHTML = "";
    await reloadQuizzes();
    appNotice(`"${quiz.title}" was deleted.`, "success");
  }

  async showAnswerKey(quiz) {
    const box = this.$("key");
    box.innerHTML = skeleton("table", { cols: 4, rows: 5 });
    box.scrollIntoView({ behavior: "smooth", block: "start" });
    try {
      const key = await loadAnswerKey(quiz.id, { refresh: true });
      if (!key) { box.innerHTML = '<div class="notice notice-warning">No answer key was found for this quiz. Add the question bank again and choose Replace.</div>'; return; }
      const showLesson = key.questions.some((q) => q.lessonTitle) && quiz.merged;
      box.innerHTML = `
        <div class="card">
          <div class="card-head"><h3>Answer key: ${escapeHtml(quiz.title)}</h3><button type="button" class="btn btn-small" data-hide>Hide answer key</button></div>
          <p class="small muted">Pass mark: ${escapeHtml(key.passPercent ?? teacher.settings.passPercent)}%${key.passPercent ? "" : " (school default)"} · Version ${escapeHtml(key.version || "1")}</p>
          <div class="table-wrap">
          <table class="data-table compact">
            <thead><tr><th>#</th>${showLesson ? "<th>Lesson</th>" : ""}<th>Question</th><th>Type</th><th>Correct answer</th><th class="num">Marks</th><th>Explanation</th></tr></thead>
            <tbody>${key.questions.map((q, i) => {
              const answer = q.type === "short_answer"
                ? `${(q.acceptedAnswers || []).map(escapeHtml).join(" / ")}<div class="small muted">${q.caseSensitive ? "Case sensitive" : "Not case sensitive"}</div>`
                : `${escapeHtml(q.correctOptionId)}. ${escapeHtml((q.options || []).find((o) => o.id === q.correctOptionId)?.text || "")}`;
              return `<tr><td>${i + 1}</td>${showLesson ? `<td class="small">${escapeHtml(q.lessonTitle || "")}</td>` : ""}<td>${escapeHtml(q.text)}</td><td class="small">${escapeHtml(q.type.replace("_", " "))}</td><td>${answer}</td><td class="num">${q.marks}</td><td class="small">${escapeHtml(q.explanation || "")}</td></tr>`;
            }).join("")}</tbody>
          </table>
          </div>
        </div>`;
      box.querySelector("[data-hide]").addEventListener("click", () => { box.innerHTML = ""; });
    } catch (err) {
      box.innerHTML = `<div class="notice notice-error">${escapeHtml(friendlyError(err))}</div>`;
    }
  }

  // --------------------------------------------------------------- import

  resetImport() {
    this.imp = null;
    this.$("file").value = "";
    this.$("preview").innerHTML = "";
  }

  async readFiles(files) {
    const finish = pending(this.$("preview"), "editor");
    try { await this.parseFiles(files); } finally { finish(); }
  }

  async parseFiles(files) {
    if (!files.length) { this.resetImport(); return; }
    const imp = { lessons: [], errors: [], warnings: [], mode: "separate", mergeTitle: "", onCollision: "keep", open: false, categoryId: null, sections: {}, durationMin: 0, durationTouched: false };
    for (const file of files) {
      let text;
      if (isExcelFile(file)) {
        try {
          const res = await excelToBank(await file.arrayBuffer(), file.name);
          if (res.error) { imp.errors.push(res.error); continue; }
          text = res.bank;
        } catch (err) { imp.errors.push(err?.message || `${file.name} could not be read.`); continue; }
      } else {
        try { text = await file.text(); } catch { imp.errors.push(`${file.name} could not be read.`); continue; }
      }
      const parsed = parseQuestionBank(text, file.name);
      imp.errors.push(...parsed.errors);
      imp.warnings.push(...parsed.warnings);
      const grades = myGrades(teacher.settings);
      parsed.lessons.forEach((l) => {
        const gradeOk = grades.includes(l.grade);
        imp.lessons.push({ ...l, include: true, chosenGrade: gradeOk ? l.grade : (grades.length === 1 ? grades[0] : "") });
      });
    }
    this.imp = imp;
    this.renderImport();
  }

  renderImport() {
    if (this.imp?.saving) return;
    const imp = this.imp;
    const grades = myGrades(teacher.settings);
    // New quizzes go to the selected tab unless the teacher picks another one here.
    const creatable = (id) => id === UNCATEGORIZED || (teacher.categories.some((c) => c.id === id) && tabAccess(teacher.categories.find((c) => c.id === id)).create);
    if (!imp.tabTouched || (imp.categoryId && !creatable(imp.categoryId))) imp.categoryId = creatable(this.tab) ? this.tab : UNCATEGORIZED;
    let html = "";
    if (imp.errors.length) html += `<div class="notice notice-error"><b>Some lessons could not be read:</b><ul>${imp.errors.map((m) => `<li>${escapeHtml(m)}</li>`).join("")}</ul></div>`;
    if (imp.warnings.length) html += `<div class="notice notice-warning"><ul>${imp.warnings.map((m) => `<li>${escapeHtml(m)}</li>`).join("")}</ul></div>`;
    if (!imp.lessons.length) {
      this.$("preview").innerHTML = html + (imp.errors.length ? "" : '<div class="notice notice-error">No lessons with questions were found in the selected files.</div>');
      return;
    }
    html += `
      <h4>1. Choose lessons and their grade</h4>
      <div class="table-wrap">
      <table class="data-table compact import-table">
        <thead><tr><th><input type="checkbox" data-imp="all" aria-label="Select all lessons" ${imp.lessons.every((l) => l.include) ? "checked" : ""}></th><th>Lesson</th><th>File</th><th class="num">Questions</th><th>Types</th><th class="num">Marks</th><th>Grade</th></tr></thead>
        <tbody>${imp.lessons.map((l, i) => {
          const badGrade = l.grade && !grades.includes(l.grade);
          return `<tr>
            <td><input type="checkbox" data-imp="inc" data-i="${i}" ${l.include ? "checked" : ""} aria-label="Include ${escapeHtml(l.title)}"></td>
            <td>${escapeHtml(l.title)}<div class="small muted"><code>${escapeHtml(l.lessonId)}</code></div></td>
            <td class="small">${escapeHtml(l.source)}</td>
            <td class="num">${l.questions.length}</td>
            <td class="small">${escapeHtml(typeSummary(l.questions))}</td>
            <td class="num">${l.questions.reduce((s, q) => s + q.marks, 0)}</td>
            <td>
              <select data-imp="grade" data-i="${i}" aria-label="Grade for ${escapeHtml(l.title)}">
                <option value="">Choose…</option>
                ${grades.map((g) => `<option value="${escapeHtml(g)}" ${g === l.chosenGrade ? "selected" : ""}>Grade ${escapeHtml(g)}</option>`).join("")}
              </select>
              ${badGrade ? `<div class="small error-text">The file says grade "${escapeHtml(l.grade)}", which is ${isAdmin() ? "not in School settings" : "not one of your grades"}.</div>` : ""}
              ${!l.grade ? '<div class="small muted">No grade in the file.</div>' : ""}
            </td>
          </tr>`;
        }).join("")}</tbody>
      </table>
      </div>

      <h4>2. Separate quizzes or one merged quiz?</h4>
      <div class="radio-cards">
        <label class="radio-card"><input type="radio" name="impMode" data-imp="mode" value="separate" ${imp.mode === "separate" ? "checked" : ""}>
          <span><b>Separate quizzes</b></span></label>
        <label class="radio-card"><input type="radio" name="impMode" data-imp="mode" value="merge" ${imp.mode === "merge" ? "checked" : ""}>
          <span><b>Merge into one quiz</b></span></label>
      </div>
      <div class="field merge-title" ${imp.mode === "merge" ? "" : "hidden"}>
        <label for="impTitle">Title of the merged quiz</label>
        <input type="text" id="impTitle" data-imp="title" maxlength="120" value="${escapeHtml(imp.mergeTitle)}" placeholder="e.g. Science revision: lessons 1 to 3">
      </div>

      <h4>3. Who takes the quiz</h4>
      <div data-imp="sections"></div>

      <h4>4. Options</h4>
      <div class="field">
        <label for="impDuration">Test duration</label>
        ${durationFieldHtml("impDuration", imp.durationMin)}
        
      </div>
      <div class="field">
        <label for="impTab">Add the new quizzes to this tab</label>
        <select id="impTab" data-imp="tab">
          ${[...teacher.categories.filter((c) => tabAccess(c).create).map((c) => [c.id, c.ownerId === session.teacherId ? c.name : `${c.name} · ${c.ownerRole === "admin" ? "Admin" : c.ownerName || "teacher"}`]), [UNCATEGORIZED, "No tab (only under All quizzes)"]].map(([id, name]) => `<option value="${escapeHtml(id)}" ${id === imp.categoryId ? "selected" : ""}>${escapeHtml(name)}</option>`).join("")}
        </select>
        
      </div>
      <div class="field">
        <label for="impCollision">If a quiz with the same ID already exists</label>
        <select id="impCollision" data-imp="collision" ${imp.sourceIds?"disabled":""}>
          <option value="keep" ${imp.onCollision === "keep" ? "selected" : ""}>Keep both: save the new one under a new ID (recommended)</option>
          <option value="replace" ${imp.onCollision === "replace" ? "selected" : ""}>Replace the existing quiz (same ID, new questions)</option>
        </select>
      </div>
      <label class="check"><input type="checkbox" data-imp="open" ${imp.open ? "checked" : ""}> Open the new quizzes for students now</label>

      <h4>5. Check and add</h4>
      <div data-imp="plan"></div>`;
    this.$("preview").innerHTML = html;
    bindDurationField(this.$("preview"), (v) => {
      imp.durationTouched = true;
      imp.durationMin = v;
      this.renderPlan();
    });
    this.renderSections();
    this.renderPlan();
  }

  /** Section choice for each grade used by the ticked lessons. */
  renderSections() {
    const box = this.$("preview").querySelector('[data-imp="sections"]');
    if (!box) return;
    const imp = this.imp;
    const used = [...new Set(imp.lessons.filter((l) => l.include && l.chosenGrade).map((l) => l.chosenGrade))];
    if (!used.length) { box.innerHTML = '<p class="small muted">Choose a grade for the lessons first.</p>'; return; }
    box.innerHTML = used.map((g) => {
      const secs = mySections(teacher.settings, g);
      if (!(g in imp.sections)) imp.sections[g] = isAdmin() ? [] : secs.slice();
      const chosen = imp.sections[g];
      const all = isAdmin() && !chosen.length;
      return `<div class="class-row">
        <span class="class-grade">Grade ${escapeHtml(g)}</span>
        <div class="class-secs">
          ${isAdmin() ? `<label class="chip-check"><input type="checkbox" data-imp="sec-all" data-g="${escapeHtml(g)}"${all ? " checked" : ""}><span>All sections</span></label>` : ""}
          ${secs.map((x) => `<label class="chip-check"><input type="checkbox" data-imp="sec" data-g="${escapeHtml(g)}" value="${escapeHtml(x)}"${chosen.includes(x) ? " checked" : ""}><span>${escapeHtml(x)}</span></label>`).join("")}
        </div></div>`;
    }).join("") + ``;
  }

  onImportChange(e) {
    const t = e.target;
    const imp = this.imp;
    if (!imp || !t.dataset.imp) return;
    const i = Number(t.dataset.i);
    switch (t.dataset.imp) {
      case "all": imp.lessons.forEach((l) => { l.include = t.checked; }); this.renderImport(); return;
      case "inc": imp.lessons[i].include = t.checked; this.renderSections(); break;
      case "grade": imp.lessons[i].chosenGrade = t.value; this.renderSections(); break;
      case "sec": {
        const g = t.dataset.g;
        const set = new Set(imp.sections[g] || []);
        if (t.checked) set.add(t.value); else set.delete(t.value);
        imp.sections[g] = mySections(teacher.settings, g).filter((x) => set.has(x));
        this.renderSections();
        break;
      }
      case "sec-all": imp.sections[t.dataset.g] = []; this.renderSections(); break;
      case "mode":
        imp.mode = t.value;
        this.$("preview").querySelector(".merge-title").hidden = imp.mode !== "merge";
        break;
      case "collision": imp.onCollision = t.value; break;
      case "open": imp.open = t.checked; break;
      case "tab": imp.categoryId = t.value; imp.tabTouched = true; break;
      default: return;
    }
    this.renderPlan();
  }

  /** Works out which quizzes would be created, under which ids. */
  plan() {
    const imp = this.imp;
    const problems = [];
    const warnings = [];
    const included = imp.lessons.filter((l) => l.include);
    if (!included.length) problems.push("Tick at least one lesson.");
    if (imp.durationMin === null) problems.push(`Test duration: enter whole minutes from 1 to ${MAX_DURATION_MIN}, or choose No time limit.`);
    included.filter((l) => !l.chosenGrade).forEach((l) => problems.push(`Choose a grade for "${l.title}".`));
    if (!isAdmin()) {
      [...new Set(included.map((l) => l.chosenGrade).filter(Boolean))]
        .filter((g) => !(imp.sections[g] || []).length).forEach((g) => problems.push(`Tick at least one section of Grade ${g}.`));
    }
    let built = [];
    if (!problems.length) {
      if (imp.mode === "merge") {
        const gradesUsed = [...new Set(included.map((l) => l.chosenGrade))];
        if (included.length < 2) problems.push("Tick at least two lessons to merge.");
        else if (gradesUsed.length > 1) problems.push(`Lessons from different grades (${gradesUsed.join(", ")}) cannot be merged into one quiz.`);
        else {
          const r = buildQuiz(included, { title: imp.mergeTitle, grade: gradesUsed[0], merge: true });
          built = [r.quiz];
          warnings.push(...r.warnings);
          if (!r.quiz.questions.length) problems.push("The merged quiz has no questions.");
        }
      } else {
        built = included.map((l) => {
          const r = buildQuiz([l], { grade: l.chosenGrade, title: imp.titles?.[l.key] });
          warnings.push(...r.warnings);
          return { ...r.quiz, srcKey: l.key };
        });
      }
    }
    const used = new Set();
    const quizzes = built.map((quiz) => {
      const base = quiz.quizId;
      const existing = teacher.quizzes.get(base);
      let id = base;
      let action = "new";
      if (!imp.sourceIds && existing && imp.onCollision === "replace" && !used.has(base) && quizAccess(existing).questions) {
        action = "replace";
      } else if (existing || used.has(base)) {
        let n = 2;
        while (teacher.quizzes.has(`${base}-${n}`) || used.has(`${base}-${n}`)) n++;
        id = `${base}-${n}`;
        action = "copy";
      }
      used.add(id);
      // A replaced quiz keeps its time limit unless a duration was chosen here.
      const durationMin = action === "replace" && !imp.durationTouched ? quizDuration(existing) : (imp.durationMin || 0);
      return { quiz: { ...quiz, quizId: id, sections: (imp.sections[quiz.grade] || []).slice() }, id, base, existing, action, durationMin };
    });
    return { quizzes, problems, warnings };
  }

  renderPlan() {
    const box = this.$("preview").querySelector('[data-imp="plan"]');
    if (!box) return;
    const { quizzes, problems, warnings } = this.plan();
    const actionText = (p) => ({
      new: '<span class="badge badge-info">New quiz</span>',
      copy: `<span class="badge badge-info">New quiz</span><div class="small muted">Gets a new ID (<code>${escapeHtml(p.base)}</code> is taken).</div>`,
      replace: `<span class="badge badge-warning">Replaces "${escapeHtml(p.existing?.title || p.base)}"</span><div class="small error-text">Submitted work will need regrading.</div>`
    })[p.action];
    let html = "";
    if (warnings.length) html += `<div class="notice notice-warning"><ul>${warnings.map((m) => `<li>${escapeHtml(m)}</li>`).join("")}</ul></div>`;
    if (problems.length) html += `<div class="notice notice-error"><ul>${problems.map((m) => `<li>${escapeHtml(m)}</li>`).join("")}</ul></div>`;
    if (quizzes.length) {
      html += `
        <div class="table-wrap">
        <table class="data-table compact">
          <thead><tr><th>Quiz</th><th>ID</th><th>Grade and sections</th><th class="num">Questions</th><th class="num">Marks</th><th>Time limit</th><th>What happens</th></tr></thead>
          <tbody>${quizzes.map((p) => `<tr>
            <td>${p.quiz.srcKey ? `<input type="text" class="imp-title" data-imp="qtitle" data-key="${escapeHtml(p.quiz.srcKey)}" maxlength="120" value="${escapeHtml(p.quiz.title)}" aria-label="Quiz title">` : escapeHtml(p.quiz.title)}${p.quiz.merged ? `<div class="small muted">Merged: ${p.quiz.lessons.map((l) => escapeHtml(l.title)).join(" + ")}</div>` : ""}</td>
            <td class="small"><code>${escapeHtml(p.id)}</code></td>
            <td class="nowrap">${gradeLabel(p.quiz.grade)}<div class="small muted">${sectionsLabel(p.quiz)}</div></td>
            <td class="num">${p.quiz.questions.length}</td>
            <td class="num">${p.quiz.questions.reduce((s, q) => s + q.marks, 0)}</td>
            <td class="nowrap">${durationBadge({ durationMin: p.durationMin })}</td>
            <td>${actionText(p)}</td></tr>`).join("")}</tbody>
        </table>
        </div>`;
    }
    if (this.imp.sourceIds) {
      html += quizzes.map(({quiz}) => `<details><summary>Preview · ${escapeHtml(quiz.title)}</summary><ol>${quiz.questions.map(q=>`<li>${escapeHtml(q.text)} · ${q.marks} marks<br>${escapeHtml((q.options||[]).map(o=>o.text).join(" / "))}<br><b>Answer</b> ${escapeHtml(q.acceptedAnswers?.join(" / ") || q.options?.find(o=>o.id===q.correctOptionId)?.text || "")}</li>`).join("")}</ol></details>`).join("");
    }
    if (this.imp.sourceIds && this.imp.mode==="merge" && !problems.length) {
      const sources = this.imp.lessons.filter(l=>l.include).map(l=>teacher.quizzes.get(l.sourceId));
      if (!warnings.length && sources.every(q=>q && quizAccess(q).del && !q.active && !isExam(q) && q.assessmentType!=="test"))
        html += '<label class="check"><input type="checkbox" data-cleanup> Ask to delete closed originals after saving the merge</label>';
    }
    const n = quizzes.length;
    const newCount = quizzes.filter((p) => p.action !== "replace").length;
    if (newCount) html += `<p class="small muted">${newCount === n ? (this.imp.categoryId ? "These quizzes go" : "These quizzes are added") : `The ${pluralize(newCount, "new quiz", "new quizzes")} ${this.imp.categoryId ? (newCount === 1 ? "goes" : "go") : (newCount === 1 ? "is added" : "are added")}`} ${this.imp.categoryId ? ` to the <b>${escapeHtml(categoryName(this.imp.categoryId, teacher.categories))}</b> tab` : " in no tab (they show under All quizzes)"}.</p>`;
    html += `<div class="actions-row">
      <button type="button" class="btn btn-primary" data-imp="add" ${problems.length || !n ? "disabled" : ""}>Add ${pluralize(n, "quiz", "quizzes")}</button>
      <button type="button" class="btn" data-imp="cancel">Cancel</button></div>`;
    box.innerHTML = html;
  }

  async doImport() {
    const btn = this.$("preview").querySelector('[data-imp="add"]');
    btn.disabled = true;
    btn.textContent = "Checking…";
    try {
      // Re-read the quiz list so ids are checked against the latest data.
      const before = this.plan().quizzes.map((p) => `${p.id}:${p.action}`).join();
      await reloadQuizzes();
      const { quizzes, problems } = this.plan();
      if (problems.length) { this.renderPlan(); return; }
      if (quizzes.map((p) => `${p.id}:${p.action}`).join() !== before) {
        this.renderPlan();
        appNotice("The quiz list changed since you chose the files (perhaps in another tab). Check the list below and press Add again.", "warning");
        return;
      }
      if (quizzes.some((p) => p.action === "replace")) {
        const names = quizzes.filter((p) => p.action === "replace").map((p) => `"${p.existing.title}"`).join(", ");
        const ok = await confirmDialog({ title: "Replace existing quizzes?", text: `${names} will get new questions. Student records are kept.`, okText: "Replace", danger: true });
        if (!ok) { this.renderPlan(); return; }
      }
      this.imp.cleanup = !!this.$("preview").querySelector("[data-cleanup]:checked");
      if (this.imp.sourceIds) this.imp.sourceIds = this.imp.lessons.filter(l=>l.include).map(l=>l.sourceId);
      await this.saveImport(quizzes, Timestamp.now());
    } catch (err) {
      appNotice(friendlyError(err), "error");
      if (this.imp) this.renderPlan();
    }
  }

  async saveImport(items, importedAt, previous = 0) {
    const preview = this.$("preview");
    this.imp.saving = true;
    this.$("file").disabled = true;
    preview.innerHTML = '<p role="status">Saving quizzes…</p>';
    const status = preview.firstElementChild;
    const total = previous + items.length;
    const { saved, failed } = await importQueue(items, (item) =>
        runTransaction(db, async (batch) => {
          const { quiz, id, existing, action, durationMin } = item;
          const current = await batch.get(doc(db, "quizzes", id));
          if (current.data()?.importedAt?.isEqual(importedAt)) return;
          const latest = current.data() || {};
          if (Array.isArray(latest.questions)) {
            latest.questionCount ??= latest.questions.length;
            latest.legacyInline=true;
            delete latest.questions;
          }
          if (action === "replace" ? !current.exists() ||
              JSON.stringify(Object.entries(latest).sort()) !== JSON.stringify(Object.entries(existing).filter(([k]) => k !== "id").sort())
              : current.exists()) throw new Error("Quiz changed since preview. Review the files again.");
          const replacing = action === "replace";
          const acc = replacing ? quizAccess(existing) : null;
          if (existing?.selection && replacing) {
            const limit=quiz.questions.length, selection=existing.selection;
            if (selection.start-1+selection.count>limit || selection.positions?.some(n=>n>limit))
              throw new Error("The new bank is too short for the saved question selection. Edit the selection first.");
          }
          // Ownership: new quizzes belong to whoever adds them; a replaced quiz keeps its owner,
          // creator and sharing (and, for shared editors, its class, status and archive state).
          const owner = replacing && existing.ownerId
            ? { ownerId: existing.ownerId, ownerRole: existing.ownerRole || (existing.ownerId===session.teacherId && isAdmin()?"admin":"teacher"), ownerName: existing.ownerName || "" }
            : { ownerId: session.teacherId, ownerRole: isAdmin() ? "admin" : "teacher", ownerName: session.name || (isAdmin() ? "Admin" : session.username) };
          const keep = replacing ? Object.fromEntries(["assessmentType", "testKey", "selection", "sourceQuizIds", "examFrom", "examUntil", "minTimeMin", "minQuestionSec", "shuffleQuestions", "shuffleOptions", "markPolicy", "creatorId", "creatorName", "shares", "sharedWith", "lastShareTarget", "previousOwner", "portalVisibility", "firstOpenedAt", "openedSections"]
            .filter((k) => existing[k] !== undefined).map((k) => [k, existing[k]])) : { creatorId: session.teacherId, creatorName: owner.ownerName };
          const lockClasses = replacing && !isAdmin() && !acc.full && !acc.own;
          batch.set(doc(db, "quizzes", id), {
            ...toQuizMeta(quiz),
            ...(this.imp.sourceIds ? {sourceQuizIds:this.imp.sourceIds} : {}),
            ...owner,
            ...keep,
            sections: lockClasses ? (existing.sections || []) : (quiz.sections || []),
            ...(lockClasses ? { grade: existing.grade || "" } : {}),
            createdBy: replacing ? (existing.createdBy || owner.ownerName) : owner.ownerName,
            passPercent: quiz.passPercent ?? null,
            durationMin: durationMin || 0,
            ...importOpenFields(replacing ? existing : null, { ...toQuizMeta(quiz), sections: lockClasses ? (existing.sections || []) : (quiz.sections || []), ...(lockClasses ? { grade: existing.grade || "" } : {}), ownerId: owner.ownerId }, this.imp.open, !replacing || acc.publish),
            ...(this.imp.open && !(replacing && existing.firstOpenedAt) && (!replacing || acc.publish) ? { firstOpenedAt: importedAt } : {}),
            archived: replacing && !acc.archive ? !!existing.archived : false,
            // replaced quizzes keep their tab; new ones go to the chosen tab
            categoryId: replacing ? (existing.categoryId || UNCATEGORIZED) : (this.imp.categoryId || UNCATEGORIZED),
            source: quiz.source || "",
            importedAt,
            createdAt: (replacing && existing.createdAt) || importedAt,
            ...updateStamp()
          });
          batch.set(doc(db, "quizContent", id), toQuizContent(quiz));
          batch.set(doc(db, "answerKeys", id), { ...toAnswerKey(quiz), importedAt, source: quiz.source || "" });
        }), (ok, bad) => {
          status.textContent = (previous + ok + bad) + " of " + total + " checked · " + (previous + ok) + " saved · " + bad + " failed";
        });
    this.$("file").disabled = false;
    clearKeyCache();
    for (const { id, quiz } of saved) {
      await logActivity(quiz.merged ? "quiz_merged" : "quiz_created", (quiz.merged ? "Merged " : "Imported ") + quiz.title, id, {
        visibleTo: [session.teacherId], resourceType: "quiz", resourceId: id, resourceName: quiz.title
      });
    }
    if (failed.length) {
      const list = document.createElement("ul");
      for (const { item, error } of failed) {
        const li = document.createElement("li");
        li.textContent = item.quiz.title + " (" + item.id + ") — " + (error.code || "") + " " + (error.code ? friendlyError(error) : error.message);
        list.append(li);
      }
      preview.append(list);
      preview.insertAdjacentHTML("beforeend", '<button type="button" class="btn btn-primary">Retry failed quizzes</button> <button type="button" class="btn" data-imp="cancel">Done</button>');
      preview.querySelector("button").onclick = () => this.saveImport(failed.map(f => f.item), importedAt, previous + saved.length);
    } else {
      const cleanup = this.imp.cleanup ? this.imp.sourceIds : [];
      const opened = this.imp.open;
      this.resetImport();
      appNotice("Saved " + total + " quizzes." + (opened ? "" : " Check their open status before sharing."), "success");
      for (const id of cleanup) {
        const q=teacher.quizzes.get(id);
        if (!q || q.active || !quizAccess(q).del || isExam(q) || q.assessmentType==="test") continue;
        if (q.firstOpenedAt || q.openedSections?.length || await countAttempts("active",{quizId:id}).catch(()=>null)!==0) {
          appNotice("Kept "+q.title+" to protect attempt history. Review it before archiving.","warning");
          continue;
        }
        try { await this.deleteQuiz(q); }
        catch { appNotice("The merge was saved. Could not remove "+q.title+".","warning"); }
      }
    }
    await reloadQuizzes().catch(() => appNotice("Refresh the quiz list to see saved changes.", "warning"));
  }
}

/** Modal form for a quiz's details. Resolves with the new values or null. */
/**
 * Open state of an added or replaced quiz: "Open now" opens it for the user's
 * sections; a replaced quiz otherwise keeps its open sections (if its grade did not change).
 */
function importOpenFields(existing, next, openNow, mayPublish) {
  const settings = teacher.settings;
  if (existing && (!mayPublish || !openNow)) {
    if (String(existing.grade || "") !== String(next.grade || "") && existing.active) return { active: false, ...(next.grade ? { openSections: [] } : {}) };
    return Array.isArray(existing.openSections) ? { active: !!existing.active, openSections: existing.openSections } : { active: !!existing.active };
  }
  if (!openNow) return { active: false, ...(next.grade ? { openSections: [] } : {}) };
  const base = existing && String(existing.grade || "") === String(next.grade || "") ? existing : { ...next, active: false, openSections: [] };
  return openChange({ ...base, grade: next.grade, sections: next.sections, ownerId: next.ownerId }, settings, true);
}

/** The user has at least one section to open this quiz for (Admin: always). */
function canOpen(q) {
  if (isAdmin()) return true;
  return !!q.grade && openTargets(q, teacher.settings).length > 0;
}


function editDialog(quiz, grades, defaultPass, { lockClasses = false } = {}) {
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.innerHTML = `
    <form class="modal modal-edit" role="dialog" aria-modal="true" aria-labelledby="eqTitle" novalidate>
      <div class="me-head">
        <h2 id="eqTitle">Edit quiz</h2>
        <button type="button" class="me-close" data-cancel aria-label="Close">×</button>
      </div>
      <div class="me-grid">
        <section class="me-col">
          <h3 class="me-title">Quiz details</h3>
          <div class="field"><label for="eqName">Title</label><input type="text" id="eqName" maxlength="120" required></div>
          <div class="field"><label for="eqType">Assessment type</label><select id="eqType">
            <option value="normal">Normal practice quiz</option>
            <option value="test">Test</option>
            <option value="examination"${Array.isArray(quiz.questions) ? " disabled" : ""}>Examination</option>
          </select></div>
          ${lockClasses ? `<div class="field"><span class="label">Grade and sections</span><p>${gradeLabel(quiz.grade)} · ${sectionsLabel(quiz)}</p></div>` : `<div class="field"><label for="eqGrade">Grade</label>
            <select id="eqGrade">${grades.map((g) => `<option value="${escapeHtml(g)}">Grade ${escapeHtml(g)}</option>`).join("")}${quiz.grade ? "" : '<option value="">Any grade (older quiz)</option>'}</select></div>
          <div class="field"><span class="label">Sections</span><div class="class-secs" id="eqSecs"></div></div>`}
          <div class="field"><label for="eqDesc">Note for students</label><textarea id="eqDesc" rows="3" placeholder="Optional"></textarea></div>
        </section>
        <section class="me-col">
          <h3 class="me-title">Questions</h3>
          <div class="bank-stats"><div>Question bank<strong id="bankSize"></strong></div><div>Per student<strong id="drawSize"></strong></div></div>
          <div class="field"><label for="drawMode">Selection method</label>
            <select id="drawMode"><option value="all">All questions</option><option value="first">First questions</option><option value="range">Question range</option><option value="random">Random for each student</option><option value="manual">Choose question numbers</option></select>
          </div>
          <div class="draw-fields">
            <div class="field" hidden><label for="selectStart">Start at</label><input id="selectStart" type="number" min="1"></div>
            <div class="field" hidden><label for="selectCount">Questions per student</label><input id="selectCount" type="number" min="1"></div>
            <div class="field" hidden><label for="selectPositions">Question numbers</label><input id="selectPositions" placeholder="1, 4, 7"></div>
          </div>
          <p id="drawHint" class="small muted" aria-live="polite"></p>
          <div class="draw-order">
          <label class="check"><input id="shuffleQuestions" type="checkbox" ${quiz.shuffleQuestions !== false ? "checked" : ""}> Shuffle questions</label>
          <label class="check"><input id="shuffleOptions" type="checkbox" ${quiz.shuffleOptions !== false ? "checked" : ""}> Shuffle answer options</label>
          </div>
        </section>
        <section class="me-col"><h3 class="me-title">Timing and access</h3>
          <div class="field"><label for="eqDuration">Test duration</label>${durationFieldHtml("eqDuration", quizDuration(quiz))}</div>
          ${minTimeFieldsHtml(quiz)}
          <label class="check"><input type="checkbox" id="testKey" ${quiz.testKey?"checked":""}> Require key for Test (school requirements take priority)</label>
          <p id="accessHint" class="small muted"></p>
        </section>
        <section class="me-col"><h3 class="me-title">Marks and evaluation</h3>
          <div class="field me-pass"><label for="eqPass">Pass mark (%)</label><input type="number" id="eqPass" min="1" max="100" placeholder="School default (${escapeHtml(defaultPass)}%)"></div>
          <details class="mark-settings"><summary>Grace marks and activity penalties</summary>
            <p class="small">Applies to new attempts. Grading starts from the raw score.</p>
            ${[["hidden","Count hidden tabs"],["fullscreen","Count fullscreen exits"],["negative","Allow negative scores"]].map(([k,label]) => `<label class="check"><input type="checkbox" data-policy="${k}" ${quiz.markPolicy?.[k] ? "checked" : ""}> ${label}</label>`).join("")}
            ${[["grace","Grace marks"],["free","Allowed incidents"],["first","First deduction"],["repeat","Each additional incident"],["cap","Maximum deduction"]].map(([k,label]) => `<label class="field">${label}<input type="number" data-policy="${k}" min="0" max="10000" step="${k==="free"?1:0.01}" required value="${Number(quiz.markPolicy?.[k]) || 0}"></label>`).join("")}
          </details>
        </section>
      </div>
      <p class="small error-text" data-err role="alert"></p>
      <div class="actions"><button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn btn-primary">Save changes</button></div>
    </form>`;
  const f = backdrop.querySelector("form");
  const q = (s) => backdrop.querySelector(s);
  q("#eqName").value = quiz.title || "";
  if (!lockClasses) q("#eqGrade").value = quiz.grade || "";
  let chosenSecs = Array.isArray(quiz.sections) ? quiz.sections.slice() : [];
  const renderSecs = () => {
    if (lockClasses) return;
    const g = q("#eqGrade").value;
    const secs = g ? mySections(teacher.settings, g) : [];
    const all = isAdmin() && !chosenSecs.length;
    q("#eqSecs").innerHTML = !g ? '<span class="small muted">Every grade and section (older quiz).</span>'
      : (isAdmin() ? `<label class="chip-check"><input type="checkbox" data-all${all ? " checked" : ""}><span>All sections</span></label>` : "")
        + secs.map((x) => `<label class="chip-check"><input type="checkbox" value="${escapeHtml(x)}"${chosenSecs.includes(x) ? " checked" : ""}><span>${escapeHtml(x)}</span></label>`).join("");
  };
  renderSecs();
  q("#eqGrade")?.addEventListener("change", () => { chosenSecs = isAdmin() ? [] : mySections(teacher.settings, q("#eqGrade").value).slice(); renderSecs(); });
  q("#eqSecs")?.addEventListener("change", (e) => {
    if (e.target.matches("[data-all]")) chosenSecs = [];
    else chosenSecs = [...q("#eqSecs").querySelectorAll("input[value]:checked")].map((b) => b.value);
    renderSecs();
  });
  q("#eqDesc").value = quiz.description || "";
  q("#eqType").value = quiz.assessmentType || "normal";
  const access = quizAccess(quiz);
  for (const [permission, selector] of Object.entries({
    selection:"#selectStart,#selectCount,#selectPositions,#drawMode",
    randomization:"#shuffleQuestions,#shuffleOptions", marks:"[data-policy]", keys:"#testKey", assessment:"#eqType"
  })) if (!access[permission]) backdrop.querySelectorAll(selector).forEach(input=>{input.disabled=true;input.title="Ask the owner for permission";});
  const panel=q(".mark-settings");
  const policyInput=k=>q('[data-policy="'+k+'"]');
  function policyGroup(title,label,enabled,keys,hint){
    const group=document.createElement("fieldset");
    group.innerHTML='<legend>'+title+'</legend><label class="check"><input type="checkbox"> '+label+'</label><div><p class="small muted">'+hint+'</p></div>';
    const toggle=group.querySelector("input"),fields=group.querySelector("div");
    toggle.checked=enabled;toggle.disabled=!access.marks;
    panel.append(group);
    for(const key of keys){
      if(key==="first")fields.insertAdjacentHTML("beforeend","<h4>Deductions</h4>");
      fields.append(policyInput(key).parentElement);
    }
    const apply=open=>fields.hidden=!open;
    apply(enabled);
    toggle.onchange=()=>reveal(fields,toggle.checked,apply);
    return toggle;
  }
  const graceOn=policyGroup("Grace marks","Add marks to each score",Number(quiz.markPolicy?.grace)>0,["grace"],"Added before any deductions.");
  const penaltyOn=policyGroup("Unusual activity","Apply automatic deductions",!!(quiz.markPolicy?.hidden||quiz.markPolicy?.fullscreen),["hidden","fullscreen","free","first","repeat","cap","negative"],"Select events to count. Events less than 1.5 seconds apart count once.");
  const size=Number(quiz.questionCount)||0, selection=quiz.selection;
  const mode=q("#drawMode"), countField=q("#selectCount"), startField=q("#selectStart"), manualField=q("#selectPositions");
  mode.value=selection?.positions?"manual":selection?.random?"random":selection?.start>1?"range":selection?"first":"all";
  startField.value=selection?.start||1;
  countField.value=selection?.count||"";
  countField.max=startField.max=size;
  manualField.value=selection?.positions?.join(", ")||"";
  q("#bankSize").textContent=size;
  function refreshDraw(){
    const method=mode.value, manual=method==="manual";
    countField.parentElement.hidden=manual||method==="all";
    startField.parentElement.hidden=method!=="range";
    manualField.parentElement.hidden=!manual;
    const number=method==="all"?size:manual?manualField.value.split(",").filter(x=>x.trim()).length:Number(countField.value);
    q("#drawSize").textContent=number>0&&number<=size?number:"—";
    q("#drawHint").textContent=!size?"This bank is empty. Add questions before assigning it.":(method==="random"?"Each student draws from the full bank without repeats. The draw stays fixed during the attempt. ":method==="range"?"Enter a starting position and the number of questions. ":manual?"Separate distinct question numbers with commas. ":"")+(method==="all"&&quiz.totalMarks?quiz.totalMarks+" marks in total.":"Total marks depend on the selected questions.");
    const type=q("#eqType").value;
    q("#testKey").parentElement.hidden=type!=="test";
    q("#accessHint").textContent=type==="examination"?"Manage entry codes, dates and results in Exam settings.":type==="test"?"School requirements take priority. Manage the code under Test key.":"Open or close this quiz from the quiz list.";
  }
  refreshDraw();
  let dirty=false;
  const warn=e=>{if(dirty){e.preventDefault();e.returnValue="";}};
  window.addEventListener("beforeunload",warn);
  f.addEventListener("input",()=>{dirty=true;q("[data-err]").textContent="";refreshDraw();});
  f.addEventListener("change",()=>{dirty=true;refreshDraw();});
  q("#eqPass").value = quiz.passPercent ?? "";
  bindDurationField(backdrop);
  document.body.appendChild(backdrop);
  q("#eqName").focus();
  return new Promise((resolve) => {
    const done = (v) => { if (!v && dirty && !confirm("Discard your unsaved quiz changes?")) return; window.removeEventListener("beforeunload",warn); document.removeEventListener("keydown", onKey); backdrop.remove(); resolve(v); };
    const onKey = (e) => { if (e.key === "Escape") done(null); };
    document.addEventListener("keydown", onKey);
    backdrop.querySelectorAll("[data-cancel]").forEach((b) => b.addEventListener("click", () => done(null)));
    f.addEventListener("submit", (e) => {
      e.preventDefault();
      const title = q("#eqName").value.trim();
      const passRaw = q("#eqPass").value.trim();
      const pass = passRaw === "" ? null : Number(passRaw);
      if (!title) { q("[data-err]").textContent = "Enter a title."; return; }
      if (pass !== null && !(pass >= 1 && pass <= 100)) { q("[data-err]").textContent = "The pass mark must be between 1 and 100."; return; }
      const durationMin = readDuration(backdrop);
      if (durationMin === null) { q("[data-err]").textContent = `Test duration: enter whole minutes from 1 to ${MAX_DURATION_MIN}, or choose No time limit.`; return; }
      const mins = readMinTimes(backdrop, durationMin);
      if (mins.error) { q("[data-err]").textContent = mins.error; return; }
      const grade = lockClasses ? (quiz.grade || "") : q("#eqGrade").value;
      const sections = lockClasses ? (quiz.sections || []) : grade ? chosenSecs.filter((x) => mySections(teacher.settings, grade).includes(x)) : [];
      if (!lockClasses && !isAdmin() && (!grade || !sections.length)) { q("[data-err]").textContent = "Choose a grade and at least one of your sections."; return; }
      const markPolicy = {...quiz.markPolicy};
      for (const input of f.querySelectorAll("[data-policy]")) {
        if(!access.marks || !(input.dataset.policy==='grace'?graceOn:penaltyOn).checked){markPolicy[input.dataset.policy]??=input.type==='checkbox'?false:0;continue;}
        if (!input.checkValidity()) { input.closest("details").open = true; input.reportValidity(); return; }
        markPolicy[input.dataset.policy] = input.type === "checkbox" ? input.checked : input.valueAsNumber;
      }
      if(!graceOn.checked)markPolicy.grace=0;
      if(!penaltyOn.checked)markPolicy.hidden=markPolicy.fullscreen=false;
      if(access.marks && penaltyOn.checked && !markPolicy.hidden && !markPolicy.fullscreen){panel.open=true;policyInput('hidden').focus();q('[data-err]').textContent='Select at least one activity to monitor.';return;}
      if (access.marks && (markPolicy.hidden || markPolicy.fullscreen) && (!markPolicy.first || !markPolicy.cap)) {
        panel.open=true;policyInput(markPolicy.first?'cap':'first').focus();
        q("[data-err]").textContent = "Set a positive first deduction and maximum deduction."; return;
      }
      const random=mode.value==="random", manual=mode.value==="manual";
      const positions=manual?manualField.value.split(",").map(v=>Number(v.trim())):null;
      const start=mode.value==="range"?startField.valueAsNumber:1;
      const count=mode.value==="all"||manual?0:countField.valueAsNumber;
      if(!size || (manual && (positions.some(n=>!Number.isInteger(n)||n<1||n>size)||new Set(positions).size!==positions.length))){
        q("[data-err]").textContent=size?"Enter distinct question numbers from 1 to "+size+".":"This bank is empty. Add questions first.";manualField.focus();return;
      }
      if(!manual && mode.value!=="all" && (!Number.isInteger(start)||start<1||!Number.isInteger(count)||count<1||start-1+count>size)){
        q("[data-err]").textContent="Choose a whole number of questions within the bank of "+size+".";countField.focus();return;
      }
      done({ selection:positions ? {start:1,count:positions.length,random:false,positions} : count ? {start,count,random} : null, testKey:q("#testKey").checked, markPolicy, shuffleQuestions:q("#shuffleQuestions").checked, shuffleOptions:q("#shuffleOptions").checked, title, grade, sections, description: q("#eqDesc").value, passPercent: pass, durationMin, assessmentType: q("#eqType").value, ...mins });
    });
  });
}

/** Asks for one test duration for several quizzes. Resolves with minutes (0 = no limit) or null. */
async function durationDialog(list) {
  const current = [...new Set(list.map((q) => quizDuration(q)))];
  const sameMins = new Set(list.map((q) => `${quizMinTime(q)}|${quizMinQuestionSec(q)}`)).size === 1;
  const v = await formModal({
    title: `Timing of ${pluralize(list.length, "quiz", "quizzes")}`,
    okText: "Save",
    body: `<div class="field"><label for="bdDuration">Test duration</label>${durationFieldHtml("bdDuration", current.length === 1 ? current[0] : 0)}
      <p class="small muted">${current.length === 1 ? `Now: ${current[0] ? durationLabel(current[0], { long: true }) : "no time limit"}.` : "Different time limits now."}</p></div>
      ${minTimeFieldsHtml(sameMins ? list[0] : {})}
      <p class="small error-text" data-err hidden></p>`,
    onOpen: (root) => bindDurationField(root),
    collect: (root) => {
      const m = readDuration(root);
      const err = root.querySelector("[data-err]");
      if (m === null) { err.textContent = `Enter whole minutes from 1 to ${MAX_DURATION_MIN}, or choose No time limit.`; err.hidden = false; return null; }
      const mins = readMinTimes(root, m);
      if (mins.error) { err.textContent = mins.error; err.hidden = false; return null; }
      return { m, ...mins };
    }
  });
  return v || null;
}
