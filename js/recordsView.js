// Results table used twice on the dashboard: active results and the archive.
// One class, configured by `source`, so both views behave the same way.
//
// Browse:   Grade -> Section -> Quiz (each choice narrows the Firestore query)
// Pages:    30 records (or the number chosen in the per-page box) are read at
//           a time (Next / Previous). Only that page's
//           attempts and results are downloaded.
// Filter:   search, status, submission dates and column sorting need every
//           record of the scope, so the first time one is used the whole scope
//           is read once (in blocks of 500) and then shown 30 (or the chosen number) per page.
//           Summary cards and "all shown" actions do the same.
// Actions:  per record, on selected records, or on all records shown.

import {
  queryAttempts, queryAllAttempts, fetchResults, countAttempts, setReviewStatus, deleteRecords,
  archiveRecords, restoreRecords, isSplitScope, fetchRecordsByIds, idInScope, submitForStudents
} from "./records.js";
import { isAdmin, myGrades, mySections, NO_PERMISSION } from "./roles.js";
import { openRequestDialog } from "./requests.js";
import { logActivity } from "./auth.js";
import { pagerHtml, pageSlice, clampPage, getPageSize, setPageSize, pageAfterResize } from "./pager.js";
import { gradeAttempts, needsGrading, clearKeyCache } from "./grading.js";
import { buildBackup, summaryCsv, detailedCsv } from "./backup.js";
import { buildReport, printHtml } from "./print.js";
import { sortRows, nextSort, paintSortHeaders } from "./tableSort.js";
import { teacher, sortedQuizzes, quizTitle, appNotice, onTeacherChange } from "./teacherState.js";
import { overview } from "./analytics.js";
import { nameFor, studentFor } from "./students.js";
import {
  escapeHtml, formatDateTime, toDate, friendlyError, downloadFile, confirmDialog, pluralize,
  storage, historyLink, skeletonRows, attemptTimeUp
} from "./utilities.js";

const FLAG_THRESHOLD = 3;
const MAX_ALL = 5000; // most records read at once for sorting, filtering and summaries
const REVIEW_LABELS = { pending: "Pending review", accepted: "Accepted", declined: "Declined" };

const STATUS_FILTERS = [
  ["", "All statuses"],
  ["in_progress", "In progress"],
  ["ungraded", "Submitted, needs grading"],
  ["graded", "Graded"],
  ["pending", "Pending review"],
  ["accepted", "Accepted"],
  ["declined", "Declined"],
  ["passed", "Passed"],
  ["failed", "Failed"],
  ["failed_open", "Failed, not declined"],
  ["flagged", `Left the quiz ${FLAG_THRESHOLD}+ times`],
  ["previous", "Previous attempts (retakes)"]
];

/**
 * Turns an attempt + result into the row used by tables, analysis and exports.
 * grading: in_progress | ungraded | stale (answer key changed) | graded
 * review:  pending | accepted | declined (submitted attempts only)
 */
export function toRow(a, result, isArchive = false) {
  const quiz = teacher.quizzes.get(a.quizId);
  const submitted = a.status === "submitted";
  let grading = "in_progress";
  if (submitted) {
    if (isArchive) grading = result ? "graded" : "ungraded";
    else grading = !result ? "ungraded" : needsGrading(a, result, quiz) ? "stale" : "graded";
  }
  const review = submitted ? (a.reviewStatus || "pending") : null;
  const showMarks = submitted && result;
  return {
    id: a.id,
    attempt: a,
    result,
    quizId: a.quizId,
    quizTitle: a.quizTitle || quizTitle(a.quizId),
    // The current registered name; typedName is what was typed at the time.
    studentName: nameFor(a),
    nameLower: String(nameFor(a)).toLowerCase(),
    typedName: a.studentName,
    studentId: studentFor(a)?.id || a.studentId || "",
    rollNo: a.rollNo,
    rollNum: Number(a.rollNo),
    grade: a.grade,
    section: a.section,
    submitted,
    grading,
    gradingLabel: { in_progress: "In progress", ungraded: "Needs grading", stale: "Needs regrading", graded: "Graded" }[grading],
    review,
    reviewLabel: review ? REVIEW_LABELS[review] : "",
    statusOrder: { in_progress: 0, ungraded: 1, stale: 1, graded: 2 }[grading] * 10 + ({ pending: 0, accepted: 1, declined: 2 }[review] ?? 0),
    obtained: showMarks ? result.obtainedMarks : null,
    total: showMarks ? result.totalMarks : (quiz?.totalMarks ?? null),
    percentage: showMarks ? result.percentage : null,
    passed: grading === "graded" && result ? !!result.passed : null,
    details: grading === "graded" && result ? result.details : null,
    previous: !!a.previousAttempt,
    focusLossCount: a.focusLossCount || 0,
    fullscreenExitCount: a.fullscreenExitCount || 0,
    answeredCount: a.answeredCount || 0,
    questionCount: a.questionCount || 0,
    submittedMs: toDate(a.submittedAt)?.getTime() || 0,
    timeLimitMin: Number(a.timeLimitMin) || 0,
    timeUp: attemptTimeUp(a),
    autoSubmitted: !!a.autoSubmitted
  };
}

export class RecordsView {
  constructor(container, { source }) {
    this.el = container;
    this.source = source;
    this.isArchive = source === "archive";
    const saved = storage.get(`cq_scope_${source}`) || {};
    this.scope = { grade: saved.grade || "", section: saved.section || "", quizId: saved.quizId || "" };
    this.items = [];           // the records on hand: one page, or the whole scope when full
    this.results = new Map();
    this.rows = [];
    this.known = new Map();    // every row seen since the last load (selection across pages)
    this.selected = new Set();
    this.sort = { key: null, dir: "asc" }; // null: Firestore order (quiz, grade, section, roll)
    this.counts = { grades: new Map(), sections: new Map() };
    this.page = 0;
    this.pageSize = getPageSize(source); // rows per page (30 by default); one Firestore page = this many attempts
    this.pageStarts = [null];  // cursor before each page read so far
    this.total = 0;
    this.full = false;
    this.capped = false;
    this.loaded = false;
    this.seq = 0;
    this.renderSkeleton();
    this.bind();
    onTeacherChange(() => { if (this.loaded) { this.buildRows(); this.renderBrowse(); this.render(); } });
  }

  // ---------------------------------------------------------------- markup

  renderSkeleton() {
    const a = this.isArchive;
    const admin = isAdmin();
    const menu = (label, which, items) => `
      <details class="menu">
        <summary class="btn btn-small">${label}</summary>
        <div class="menu-list">${items.map(([verb, text]) => `<button type="button" data-act="${verb}-${which}">${escapeHtml(text)}</button>`).join("")}</div>
      </details>`;
    this.el.innerHTML = `
      ${a ? '<div class="section-title"><h2>Archived records</h2></div>' : ""}
      <div class="browse card">
        <div class="browse-row"><span class="browse-label">Grade</span><div class="chips" data-level="grade"></div></div>
        <div class="browse-row" data-row="section"><span class="browse-label">Section</span><div class="chips" data-level="section"></div></div>
        <div class="browse-row"><label class="browse-label" for="${this.source}-quiz">Quiz</label>
          <select id="${this.source}-quiz" class="scope-quiz"></select>
          <button type="button" class="btn btn-small" data-act="refresh">Refresh</button>
          <span class="small muted data-info"></span>
        </div>
      </div>

      ${a ? "" : '<div class="summary-grid compact" data-summary></div>'}
      ${a ? "" : `<div class="notice notice-warning grade-banner" data-grade-banner hidden>
        <span data-grade-text></span>
        <button type="button" class="btn btn-primary btn-small" data-act="grade-eligible">Grade all eligible</button>
      </div>`}

      <div class="card table-card records-card">
        <div class="filters">
          <label class="stack-field grow"><span>Search</span><input type="search" data-filter="search" placeholder="Name or roll no." aria-label="Search by name or roll number"></label>
          <label class="stack-field"><span>Status</span><select data-filter="status" aria-label="Status">${STATUS_FILTERS.map(([v, l]) => `<option value="${v}">${escapeHtml(l)}</option>`).join("")}</select></label>
          <label class="stack-field date-field"><span>Submitted from</span><input type="date" data-filter="from" aria-label="Submitted from"></label>
          <label class="stack-field date-field"><span>To</span><input type="date" data-filter="to" aria-label="Submitted to"></label>
          <button type="button" class="btn btn-ghost" data-act="clear-filters" hidden>Clear</button>
        </div>

        <div class="table-head">
          <span class="small muted" data-count></span>
          <div class="table-actions">
            <span class="qcols" data-picker-slot="rec-cols"></span>
            ${admin ? menu("Print", "filtered", [["print", "Results by student (shown)"], ["sheets", "Answer sheets by student (shown)"]]) : ""}
            ${admin ? menu("Export", "filtered", [["csv", "Summary CSV (shown)"], ["detailcsv", "Detailed CSV with answers (shown)"], ["backup", "Backup file, JSON (shown)"]]) : ""}
            <details class="menu menu-right">
              <summary class="btn btn-small">More</summary>
              <div class="menu-list">
                ${a ? `
                <button type="button" data-act="restore-filtered">Restore all shown</button>
                <button type="button" data-act="delete-filtered" class="danger">Permanently delete all shown…</button>` : admin ? `
                <button type="button" data-act="accept-filtered">Accept all shown</button>
                <button type="button" data-act="decline-filtered">Decline all shown</button>
                <button type="button" data-act="regrade-filtered">Regrade all shown</button>
                <button type="button" data-act="archive-filtered">Archive all shown</button>
                <button type="button" data-act="delete-filtered" class="danger">Delete all shown…</button>` : `
                <button type="button" data-act="accept-filtered">Accept all shown</button>
                <button type="button" data-act="decline-filtered">Decline all shown</button>
                <button type="button" data-act="regrade-filtered">Regrade all shown</button>
                <button type="button" data-act="request-filtered">Ask the Admin to print, export or remove these…</button>`}
              </div>
            </details>
          </div>
        </div>

        <div class="selection-bar" data-selection hidden>
          <b data-sel-count></b>
          ${a ? `
          <button type="button" class="btn btn-small" data-act="restore-selected">Restore</button>` : `
          <button type="button" class="btn btn-small" data-act="submit-selected" data-sel-submit hidden>Submit</button>
          <button type="button" class="btn btn-small" data-act="grade-selected">Grade</button>
          <button type="button" class="btn btn-small" data-act="accept-selected">Accept</button>
          <button type="button" class="btn btn-small" data-act="decline-selected">Decline</button>`}
          ${admin ? menu("Print", "selected", [["print", "Results by student"], ["sheets", "Answer sheets by student"]]) : ""}
          ${admin ? menu("Export", "selected", [["csv", "Summary CSV"], ["detailcsv", "Detailed CSV with answers"], ["backup", "Backup file (JSON)"]]) : ""}
          ${a || !admin ? "" : '<button type="button" class="btn btn-small" data-act="archive-selected">Archive</button>'}
          ${admin ? '<button type="button" class="btn btn-small btn-danger" data-act="delete-selected">Delete</button>' : '<button type="button" class="btn btn-small" data-act="request-selected" data-icon="paper-plane">Ask the Admin…</button>'}
          <button type="button" class="btn-link small" data-act="select-shown" data-sel-shown hidden></button>
          <button type="button" class="btn-link small" data-act="clear-selection">Clear selection</button>
        </div>

        <div class="table-wrap">
          <table class="data-table records-table" data-picker-slot="rec-cols">
            <thead>
              <tr>
                <th class="col-check"><input type="checkbox" data-act="select-all" aria-label="Select all shown records"></th>
                <th data-sort="studentName">Student</th>
                <th data-sort="rollNum" class="num">Roll</th>
                <th data-sort="grade">Grade</th>
                <th data-sort="section">Section</th>
                <th data-sort="quizTitle">Quiz</th>
                <th data-sort="obtained" class="num">Marks</th>
                <th data-sort="percentage" class="num">%</th>
                <th data-sort="statusOrder">Status</th>
                <th data-sort="focusLossCount" class="num" title="Times the student left the quiz page">Left</th>
                <th data-sort="submittedMs">Submitted</th>
                <th class="col-actions"><span class="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody data-body></tbody>
          </table>
        </div>
        <div class="empty" data-empty hidden></div>
        <div data-pager></div>
      </div>`;
    this.$ = (sel) => this.el.querySelector(sel);
  }

  bind() {
    this.el.addEventListener("click", (e) => this.onClick(e));
    this.el.addEventListener("change", (e) => this.onChange(e));
    this.$('[data-filter="search"]').addEventListener("input", () => { this.page = 0; this.render(); });
    document.addEventListener("click", (e) => {
      this.el.querySelectorAll("details.menu[open]").forEach((d) => { if (!d.contains(e.target)) d.open = false; });
    });
  }

  // ---------------------------------------------------------------- loading

  saveScope() { storage.set(`cq_scope_${this.source}`, this.scope); }

  showLoading() {
    this.$("[data-body]").innerHTML = skeletonRows(12, 8);
    this.$(".records-table").hidden = false;
    this.$("[data-empty]").hidden = true;
    this.$("[data-pager]").innerHTML = "";
  }

  stamp() {
    return `updated ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  }

  /** Starts over for the current scope: the count, then page 1 (or everything if sorting or filtering is on). */
  async load() {
    const seq = ++this.seq;
    this.items = [];
    this.results = new Map();
    this.rows = [];
    this.known.clear();
    this.selected.clear();
    this.page = 0;
    this.pageStarts = [null];
    this.full = false;
    this.capped = false;
    this.fullLoad = null;
    const info = this.$(".data-info");
    info.textContent = "Loading…";
    this.showLoading();
    try {
      this.total = await countAttempts(this.source, this.scope);
      if (seq !== this.seq) return;
      if (this.needsFull()) await this.loadFull(seq);
      else await this.loadPage(0, seq);
      if (seq !== this.seq) return;
      this.loaded = true;
      info.textContent = this.stamp();
      this.loadCounts();
      this.renderBrowse();
      this.render();
    } catch (err) {
      if (seq !== this.seq) return;
      console.error(err);
      info.textContent = "";
      this.$("[data-body]").innerHTML = "";
      appNotice(`Could not load records. ${friendlyError(err)}`, "error");
    }
  }

  /** Opens a grade / section (and optionally a status filter), e.g. from the Overview. */
  openScope({ grade = "", section = "", status = "" } = {}) {
    this.scope.grade = grade;
    this.scope.section = section;
    const q = teacher.quizzes.get(this.scope.quizId);
    if (q && q.grade && grade && q.grade !== grade) this.scope.quizId = "";
    ["search", "from", "to"].forEach((f) => { this.$(`[data-filter="${f}"]`).value = ""; });
    this.$('[data-filter="status"]').value = status;
    this.saveScope();
    this.load();
  }

  // ----------------------------------------------------------- live updates

  /**
   * Called when records changed elsewhere (a student submitted, someone else
   * graded). ids: the changed attempt ids, or null for "anything may have
   * changed". Records on screen are re-read one by one; a new record in this
   * scope re-reads the current page. No loading screen, and the page,
   * filters, sorting and selection stay as they are.
   */
  async liveUpdate(ids) {
    if (!this.loaded || this.isArchive) return;
    // A retake copy "<id>~<time>" also means the original <id> moved away.
    const all = ids ? [...new Set([...ids].flatMap((id) => (String(id).includes("~") ? [id, String(id).split("~")[0]] : [id])))] : null;
    const list = all ? all.filter((id) => idInScope(id, this.scope)) : null;
    if (list && !list.length) return;
    if (this.liveBusy) { this.liveAgain = list && this.liveAgain !== null ? [...(this.liveAgain || []), ...list] : null; return; }
    this.liveBusy = true;
    try {
      const onScreen = new Set(this.items.map((a) => a.id));
      const exact = list && list.every((id) => !id.includes("?"));
      // Known records: re-read only those (2 reads each). Everything else
      // re-reads the page, at most once a minute during live updates.
      if (exact && (this.full || list.every((id) => onScreen.has(id)))) await this.patchRecords(list);
      else if (list) this.reloadSoon();
      else await this.quietReload();
    } catch (err) {
      console.warn("Live update failed", err);
    } finally {
      this.liveBusy = false;
      const again = this.liveAgain;
      this.liveAgain = undefined;
      if (again !== undefined) this.liveUpdate(again ? new Set(again) : null);
    }
  }

  /** A quiet reload, at most once a minute (live updates of records not on screen). */
  reloadSoon() {
    if (this.reloadTimer) return;
    const wait = Math.max(0, 60000 - (Date.now() - (this.reloadedAt || 0)));
    this.reloadTimer = setTimeout(async () => {
      this.reloadTimer = null;
      if (this.el.closest(".tab-panel")?.hidden) { this.staleLive = true; return; }
      this.reloadedAt = Date.now();
      try { await this.quietReload(); } catch (err) { console.warn("Live update failed", err); }
    }, wait);
  }

  /** True when an attempt belongs to the current scope. */
  inScope(a) {
    const sc = this.scope;
    return (!sc.grade || String(a.grade) === String(sc.grade)) && (!sc.section || String(a.section) === String(sc.section))
      && (!sc.quizId || a.quizId === sc.quizId) && (!sc.rollNo || String(a.rollNo) === String(sc.rollNo))
      && (!sc.studentId || a.studentId === sc.studentId);
  }

  /** Re-reads a few records (2 reads each). With the whole scope loaded, new ones are added. */
  async patchRecords(ids) {
    const seq = this.seq;
    const fresh = await fetchRecordsByIds(ids);
    if (seq !== this.seq) return;
    const byId = new Map(fresh.map((r) => [r.id, r]));
    const known = new Set(this.items.map((a) => a.id));
    this.items = this.items.filter((a) => !ids.includes(a.id) || byId.has(a.id)).map((a) => byId.get(a.id)?.attempt || a);
    if (this.full) {
      fresh.forEach((r) => {
        if (!known.has(r.id) && this.inScope(r.attempt)) { this.items.push(r.attempt); this.total += 1; }
      });
    }
    ids.forEach((id) => {
      const r = byId.get(id);
      if (r?.result) this.results.set(id, r.result); else this.results.delete(id);
      if (!r) { this.selected.delete(id); this.known.delete(id); }
    });
    this.buildRows();
    this.render();
    this.$(".data-info").textContent = this.stamp();
  }

  /** Same as load(), without a loading screen, keeping the page, filters and selection. */
  async quietReload() {
    const seq = ++this.seq;
    const total = await countAttempts(this.source, this.scope);
    if (seq !== this.seq) return;
    if (this.full) {
      const all = await queryAllAttempts(this.source, this.scope, { max: MAX_ALL });
      if (seq !== this.seq) return;
      Object.assign(this, { items: all.items, results: all.results, capped: all.capped, total: all.capped ? total : all.items.length });
    } else {
      this.total = total;
      await this.loadPage(this.page, seq, { quiet: true });
      if (seq !== this.seq) return;
    }
    this.buildRows();
    const known = new Set(this.items.map((a) => a.id));
    if (this.full) [...this.selected].forEach((id) => { if (!known.has(id)) this.selected.delete(id); });
    this.$(".data-info").textContent = this.stamp();
    this.loadCounts();
    this.render();
  }

  /** Reads page n (0-based) from Firestore: pageSize attempts and their results. */
  async loadPage(n, seq = this.seq, { quiet = false } = {}) {
    if (!quiet) this.showLoading();
    const page = await queryAttempts(this.source, this.scope, { pageSize: this.pageSize, cursor: this.pageStarts[n] });
    const results = await fetchResults(this.source, page.items.map((a) => a.id));
    if (seq !== this.seq) return;
    this.items = page.items;
    this.results = results;
    this.page = n;
    this.pageStarts.length = n + 1;
    if (page.hasMore) this.pageStarts.push(page.cursor);
    if (!page.hasMore) this.total = n * this.pageSize + page.items.length;
    if (n === 0 && (!page.hasMore || page.items.length >= this.total)) this.full = true; // everything fits on one page
    this.buildRows();
  }

  /** Reads every record of the scope (up to MAX_ALL). Returns false if a newer load started. */
  async loadFull(seq = this.seq) {
    this.showLoading();
    const info = this.$(".data-info");
    info.textContent = `Loading all ${this.total} records…`;
    const all = await queryAllAttempts(this.source, this.scope, {
      max: MAX_ALL,
      onProgress: (n) => { if (seq === this.seq) info.textContent = `Loading… ${n} of ${this.total}`; }
    });
    if (seq !== this.seq) return false;
    this.items = all.items;
    this.results = all.results;
    this.capped = all.capped;
    this.full = true;
    this.page = 0;
    if (!all.capped) this.total = all.items.length;
    this.buildRows();
    info.textContent = this.stamp();
    return true;
  }

  /** Makes sure the whole scope is loaded (once); renders when it arrives. */
  async ensureFull() {
    if (this.full) return true;
    if (!this.fullLoad) {
      const seq = this.seq;
      this.fullLoad = this.loadFull(seq)
        .then((ok) => { if (ok) this.render(); return ok; })
        .catch((err) => {
          console.error(err);
          this.$(".data-info").textContent = "";
          appNotice(`Could not load all records. ${friendlyError(err)}`, "error");
          return false;
        })
        .finally(() => { this.fullLoad = null; });
    }
    return (await this.fullLoad) && this.full;
  }

  async goToPage(n) {
    if (this.full) { this.page = n; this.render(); }
    else {
      try { await this.loadPage(n); this.render(); } catch (err) { console.error(err); appNotice(`Could not load the page. ${friendlyError(err)}`, "error"); this.render(); }
    }
    this.$(".table-card").scrollIntoView({ block: "start", behavior: "smooth" });
  }

  /** After records were removed: re-read the current page (page mode) or drop them locally (full). */
  async afterRemove(ids) {
    ids.forEach((id) => { this.results.delete(id); this.selected.delete(id); this.known.delete(id); });
    if (this.full) {
      this.items = this.items.filter((a) => !ids.has(a.id));
      this.total = Math.max(0, this.total - ids.size);
      this.buildRows();
      this.render();
      return;
    }
    const seq = ++this.seq;
    try {
      this.total = await countAttempts(this.source, this.scope);
      if (seq !== this.seq) return;
      await this.loadPage(this.page, seq);
      if (seq === this.seq && !this.items.length && this.page > 0) await this.loadPage(this.page - 1, seq);
      if (seq === this.seq) this.render();
    } catch (err) {
      console.error(err);
      this.load();
    }
  }

  /** Small count queries for the Grade / Section chips. */
  async loadCounts() {
    try {
      const grades = myGrades(teacher.settings);
      const gCounts = await Promise.all(grades.map((g) => countAttempts(this.source, { grade: g, quizId: this.scope.quizId })));
      this.counts.grades = new Map(grades.map((g, i) => [g, gCounts[i]]));
      this.counts.sections = new Map();
      if (this.scope.grade) {
        const secs = this.sectionChoices();
        const sCounts = await Promise.all(secs.map((s) => countAttempts(this.source, { grade: this.scope.grade, section: s, quizId: this.scope.quizId })));
        this.counts.sections = new Map(secs.map((s, i) => [s, sCounts[i]]));
      }
      this.renderBrowse();
    } catch (err) {
      console.warn("Counts unavailable", err);
    }
  }

  sectionChoices() {
    const g = this.scope.grade;
    const fromSettings = mySections(teacher.settings, g);
    if (!isAdmin()) return fromSettings;
    const seen = this.items.filter((a) => a.grade === g).map((a) => a.section);
    return [...new Set([...fromSettings, ...seen, ...(this.scope.section ? [this.scope.section] : [])])];
  }

  // ------------------------------------------------------------- row model

  buildRows() {
    this.rows = this.items.map((a) => toRow(a, this.results.get(a.id) || null, this.isArchive));
    this.rows.forEach((r) => this.known.set(r.id, r));
  }

  filtersOn() {
    return ["search", "status", "from", "to"].some((f) => this.$(`[data-filter="${f}"]`).value);
  }

  /** Sorting and filtering apply to every record of the scope, so they need all of it. */
  needsFull() {
    // A teacher's scope covering several classes is read whole (one query per class).
    return !!this.sort.key || this.filtersOn() || isSplitScope(this.scope);
  }

  selectedRows() {
    return [...this.selected].map((id) => this.known.get(id)).filter(Boolean);
  }

  filteredRows() {
    const term = this.$('[data-filter="search"]').value.trim().toLowerCase();
    const status = this.$('[data-filter="status"]').value;
    const from = this.$('[data-filter="from"]').value;
    const to = this.$('[data-filter="to"]').value;
    const fromMs = from ? new Date(`${from}T00:00:00`).getTime() : null;
    const toMs = to ? new Date(`${to}T23:59:59.999`).getTime() : null;
    const rollTerm = term.replace(/^0+(?=\d)/, "");
    return this.rows.filter((r) => {
      if (term && !(r.nameLower.includes(term) || String(r.rollNo) === rollTerm)) return false;
      if ((fromMs || toMs) && !r.submittedMs) return false;
      if (fromMs && r.submittedMs < fromMs) return false;
      if (toMs && r.submittedMs > toMs) return false;
      switch (status) {
        case "in_progress": return r.grading === "in_progress";
        case "ungraded": return r.grading === "ungraded" || r.grading === "stale";
        case "graded": return r.grading === "graded";
        case "pending": case "accepted": case "declined": return r.review === status;
        case "passed": return r.passed === true;
        case "failed": return r.passed === false;
        case "failed_open": return r.passed === false && r.review !== "declined";
        case "flagged": return r.focusLossCount >= FLAG_THRESHOLD;
        case "previous": return r.previous;
        default: return true;
      }
    });
  }

  sortedRows(rows) {
    return sortRows(rows, this.sort);
  }

  // -------------------------------------------------------------- rendering

  renderBrowse() {
    const s = this.scope;
    const chip = (level, value, label, count) =>
      `<button type="button" class="chip${(s[level] || "") === value ? " active" : ""}" data-scope-${level}="${escapeHtml(value)}">${escapeHtml(label)}${count !== undefined ? ` <span class="chip-count">${count}</span>` : ""}</button>`;
    const grades = myGrades(teacher.settings);
    if (s.grade && !grades.includes(s.grade)) { s.grade = ""; s.section = ""; }
    this.$('[data-level="grade"]').innerHTML = chip("grade", "", isAdmin() ? "All grades" : "All my classes") +
      grades.map((g) => chip("grade", g, `Grade ${g}`, this.counts.grades.get(g))).join("");
    const secRow = this.$('[data-row="section"]');
    secRow.hidden = !s.grade;
    if (s.grade) {
      this.$('[data-level="section"]').innerHTML = chip("section", "", "All sections") +
        this.sectionChoices().map((x) => chip("section", x, x, this.counts.sections.get(x))).join("");
    }
    const quizSel = this.$(".scope-quiz");
    const quizzes = sortedQuizzes({ grade: s.grade, includeArchived: true });
    quizSel.innerHTML = `<option value="">All quizzes${s.grade ? ` for Grade ${escapeHtml(s.grade)}` : ""}</option>` +
      quizzes.map((q) => `<option value="${escapeHtml(q.id)}">${escapeHtml(q.title)}${q.grade && !s.grade ? ` (Grade ${escapeHtml(q.grade)})` : ""}${q.archived ? " [archived]" : ""}</option>`).join("");
    if (s.quizId && !quizzes.some((q) => q.id === s.quizId)) {
      quizSel.insertAdjacentHTML("beforeend", `<option value="${escapeHtml(s.quizId)}">${escapeHtml(quizTitle(s.quizId))}</option>`);
    }
    quizSel.value = s.quizId;
  }

  statusCell(r) {
    if (r.grading === "in_progress") return r.timeUp
      ? `<span class="badge badge-warning" title="The time limit is over but the quiz was not submitted">Time up · ${r.answeredCount}/${r.questionCount}</span>`
      : `<span class="badge">In progress ${r.answeredCount}/${r.questionCount}</span>`;
    const g = r.grading === "graded"
      ? (r.passed ? '<span class="badge badge-success">Pass</span>' : '<span class="badge badge-danger">Fail</span>')
      : `<span class="badge badge-warning">${r.gradingLabel}</span>`;
    const rv = r.review === "accepted" ? '<span class="badge badge-info">Accepted</span>'
      : r.review === "declined" ? '<span class="badge badge-danger-outline">Declined</span>'
        : '<span class="badge badge-muted">Pending review</span>';
    return `<div class="status-stack">${g}${rv}${r.autoSubmitted ? '<span class="badge" title="Submitted automatically when the time ran out">Auto-submitted</span>' : ""}${r.previous ? '<span class="badge">Previous attempt</span>' : ""}</div>`;
  }

  rowActions(r) {
    const history = historyLink(r.grade, r.section, r.rollNo);
    const view = `result.html?id=${encodeURIComponent(r.id)}${this.isArchive ? "&source=archive" : ""}`;
    const items = [
      `<a href="${view}" target="_blank">View details</a>`,
      `<a href="${history}">Student record</a>`
    ];
    if (this.isArchive) {
      items.push(`<button type="button" data-row-act="restore" data-id="${escapeHtml(r.id)}">Restore</button>`);
    } else {
      if (r.timeUp) items.push(`<button type="button" data-row-act="submit" data-id="${escapeHtml(r.id)}" data-icon="stopwatch">Submit (time is up)</button>`);
      else if (r.grading === "in_progress" && !r.previous) items.push(`<button type="button" data-row-act="submit" data-id="${escapeHtml(r.id)}" data-icon="paper-plane">Submit for the student</button>`);
      if (r.submitted) {
        items.push(`<button type="button" data-row-act="grade" data-id="${escapeHtml(r.id)}">${r.grading === "graded" ? "Recalculate" : "Grade"}</button>`);
        if (r.review !== "accepted") items.push(`<button type="button" data-row-act="accept" data-id="${escapeHtml(r.id)}">Accept</button>`);
        if (r.review !== "declined") items.push(`<button type="button" data-row-act="decline" data-id="${escapeHtml(r.id)}">Decline</button>`);
        if (r.review !== "pending") items.push(`<button type="button" data-row-act="pending" data-id="${escapeHtml(r.id)}">Mark pending review</button>`);
      }
      if (isAdmin()) {
        items.push(`<button type="button" data-row-act="print" data-id="${escapeHtml(r.id)}">Print report</button>`);
        items.push(`<button type="button" data-row-act="archive" data-id="${escapeHtml(r.id)}">Archive</button>`);
      }
    }
    if (isAdmin()) items.push(`<button type="button" data-row-act="delete" data-id="${escapeHtml(r.id)}" class="danger">${this.isArchive ? "Delete permanently" : "Delete"}</button>`);
    else items.push(`<button type="button" data-row-act="request" data-id="${escapeHtml(r.id)}">Ask the Admin…</button>`);
    return `<details class="menu row-menu"><summary class="btn btn-small" aria-label="Actions for ${escapeHtml(r.studentName)}">⋯</summary><div class="menu-list">${items.join("")}</div></details>`;
  }

  render() {
    if (!this.loaded) return;
    if (this.needsFull() && !this.full) { this.showLoading(); this.ensureFull(); return; }
    const all = this.rows;
    const shown = this.full ? this.sortedRows(this.filteredRows()) : all;
    this.shown = shown; // "all shown": every matching record, on every page
    if (this.full) { // a selection never includes records the filters hide
      const ids = new Set(shown.map((r) => r.id));
      [...this.selected].forEach((id) => { if (!ids.has(id)) this.selected.delete(id); });
    }
    if (this.full) this.page = clampPage(this.page, shown.length, this.pageSize);
    const pageRows = this.full ? pageSlice(shown, this.page, this.pageSize) : all;
    this.pageRows = pageRows;

    if (!this.isArchive) { if (this.full) this.renderSummary(all); else this.renderSummaryPlaceholder(); }

    paintSortHeaders(this.el, this.sort);

    this.$("[data-body]").innerHTML = pageRows.map((r) => `
      <tr data-id="${escapeHtml(r.id)}" class="${this.selected.has(r.id) ? "selected" : ""}">
        <td class="col-check"><input type="checkbox" data-select="${escapeHtml(r.id)}"${this.selected.has(r.id) ? " checked" : ""} aria-label="Select ${escapeHtml(r.studentName)}"></td>
        <td class="name-cell"><a href="result.html?id=${encodeURIComponent(r.id)}${this.isArchive ? "&source=archive" : ""}" target="_blank">${escapeHtml(r.studentName)}</a></td>
        <td class="num">${escapeHtml(r.rollNo)}</td>
        <td>${escapeHtml(r.grade)}</td>
        <td>${escapeHtml(r.section)}</td>
        <td class="quiz-cell">${escapeHtml(r.quizTitle)}</td>
        <td class="num">${r.obtained === null ? "—" : `${r.obtained}/${r.total}`}</td>
        <td class="num">${r.percentage === null ? "—" : `${r.percentage}%`}</td>
        <td>${this.statusCell(r)}</td>
        <td class="num">${r.focusLossCount >= FLAG_THRESHOLD ? `<span class="badge badge-warning">${r.focusLossCount}</span>` : r.focusLossCount}</td>
        <td class="small nowrap">${r.submittedMs ? escapeHtml(formatDateTime(r.attempt.submittedAt)) : "—"}</td>
        <td class="col-actions">${this.rowActions(r)}</td>
      </tr>`).join("");

    this.$('[data-act="clear-filters"]').hidden = !this.filtersOn();
    const capped = this.capped ? ` (first ${MAX_ALL.toLocaleString()} only: choose a grade or quiz)` : "";
    this.$("[data-count]").textContent = this.full && this.filtersOn()
      ? `Showing ${shown.length} of ${pluralize(all.length, "record")}${capped}`
      : `${pluralize(this.full ? all.length : this.total, "record")}${capped}`;
    const empty = this.$("[data-empty]");
    if (!all.length) {
      empty.textContent = this.isArchive ? "No archived records here." : "No student records here yet.";
      empty.hidden = false;
    } else if (!shown.length) {
      empty.textContent = "No records match these filters.";
      empty.hidden = false;
    } else empty.hidden = true;
    this.$(".records-table").hidden = !shown.length;
    const pg = { size: this.pageSize, sizeKey: this.source, label: "records" };
    this.$("[data-pager]").innerHTML = this.full
      ? pagerHtml({ ...pg, page: this.page, total: shown.length })
      : pagerHtml({ ...pg, page: this.page, total: this.total, reachable: this.pageStarts.length - 1 });
    this.renderSelection();
  }

  renderSummary(rows) {
    const o = overview(rows);
    const unit = o.unit === "marks" ? (o.totalMarks ? ` / ${o.totalMarks}` : "") : "%";
    const cards = [
      ["Students", o.totalStudents],
      ["Submissions", o.totalSubmissions, o.inProgress ? `${o.inProgress} in progress` : ""],
      ["Graded", o.graded, o.declined ? `${o.declined} declined (not counted)` : ""],
      [o.unit === "marks" ? "Average marks" : "Average score", o.average === null ? "—" : `${o.average}${unit}`],
      [o.unit === "marks" ? "Highest" : "Highest score", o.highest === null ? "—" : `${o.highest}${unit}`],
      [o.unit === "marks" ? "Lowest" : "Lowest score", o.lowest === null ? "—" : `${o.lowest}${unit}`],
      ["Needs grading", o.ungraded, "", o.ungraded ? "warn" : ""]
    ];
    this.$("[data-summary]").innerHTML = cards.map(([label, value, sub, kind]) => `
      <div class="summary-card ${kind || ""}">
        <div class="summary-label">${escapeHtml(label)}</div>
        <div class="summary-value">${escapeHtml(value)}</div>
        ${sub ? `<div class="summary-sub">${escapeHtml(sub)}</div>` : ""}
      </div>`).join("");
    const eligible = this.eligibleForGrading(rows).length;
    this.$("[data-grade-banner]").hidden = eligible === 0;
    this.$("[data-grade-text]").textContent = `${pluralize(eligible, "submission")} ${eligible === 1 ? "needs" : "need"} grading.`;
  }

  renderSummaryPlaceholder() {
    this.$("[data-summary]").innerHTML = `<div class="summary-lazy card"><span class="small muted">The summary uses all ${pluralize(this.total, "record")}.</span>
      <button type="button" class="btn btn-small" data-act="load-summary">Show summary</button></div>`;
    this.$("[data-grade-banner]").hidden = true;
  }

  renderSelection() {
    const sel = this.selectedRows();
    const n = sel.length;
    this.$("[data-selection]").hidden = n === 0;
    const submitBtn = this.$("[data-sel-submit]");
    if (submitBtn) submitBtn.hidden = !sel.some((r) => r.grading === "in_progress" && !r.previous);
    this.$("[data-sel-count]").textContent = `${n} selected`;
    const total = this.full ? (this.shown || []).length : this.total;
    const more = this.$("[data-sel-shown]");
    more.hidden = !(n > 0 && n < total);
    more.textContent = `Select all ${total.toLocaleString()}${this.full && this.filtersOn() ? " shown" : ""}`;
    const all = this.$('[data-act="select-all"]');
    const shownIds = (this.pageRows || []).map((r) => r.id);
    const selShown = shownIds.filter((id) => this.selected.has(id)).length;
    all.checked = shownIds.length > 0 && selShown === shownIds.length;
    all.indeterminate = selShown > 0 && selShown < shownIds.length;
  }

  // ----------------------------------------------------------------- events

  /** A new records-per-page choice: re-page what is loaded, or read page 1 again with the new size. */
  async changePageSize(value) {
    const size = setPageSize(this.source, value);
    if (size === this.pageSize) return;
    if (this.full) {
      this.page = pageAfterResize(this.page, this.pageSize, size, (this.shown || this.rows).length);
      this.pageSize = size;
      this.render();
      return;
    }
    // Firestore pages: the saved cursors belong to the old size, so start again at page 1.
    this.pageSize = size;
    this.pageStarts = [null];
    const seq = ++this.seq;
    try { await this.loadPage(0, seq); if (seq === this.seq) this.render(); } catch (err) { console.error(err); appNotice(`Could not load the page. ${friendlyError(err)}`, "error"); }
  }

  onChange(e) {
    const t = e.target;
    if (t.matches("[data-page-size]")) { this.changePageSize(t.value); return; }
    if (t.matches("[data-select]")) {
      if (t.checked) this.selected.add(t.dataset.select); else this.selected.delete(t.dataset.select);
      t.closest("tr").classList.toggle("selected", t.checked);
      this.renderSelection();
    } else if (t.matches('[data-act="select-all"]')) {
      (this.pageRows || []).forEach((r) => { if (t.checked) this.selected.add(r.id); else this.selected.delete(r.id); });
      this.render();
    } else if (t.matches("[data-filter]") && t.dataset.filter !== "search") { // search re-renders on input; its blur "change" would close a menu just opened
      this.page = 0;
      this.render();
    } else if (t.matches('[data-scope="grade"]')) {
      this.scope.grade = t.value;
      this.scope.section = "";
      const q = teacher.quizzes.get(this.scope.quizId);
      if (q && q.grade && this.scope.grade && q.grade !== this.scope.grade) this.scope.quizId = "";
      this.saveScope();
      this.load();
    } else if (t.matches('[data-scope="section"]')) {
      this.scope.section = t.value;
      this.saveScope();
      this.load();
    } else if (t.matches(".scope-quiz")) {
      this.scope.quizId = t.value;
      this.saveScope();
      this.load();
    }
  }

  async onClick(e) {
    const scopeBtn = e.target.closest("[data-scope-grade],[data-scope-section]");
    if (scopeBtn) {
      if (scopeBtn.hasAttribute("data-scope-grade")) {
        this.scope.grade = scopeBtn.dataset.scopeGrade;
        this.scope.section = "";
        const q = teacher.quizzes.get(this.scope.quizId);
        if (q && q.grade && this.scope.grade && q.grade !== this.scope.grade) this.scope.quizId = "";
      } else {
        this.scope.section = scopeBtn.dataset.scopeSection;
      }
      this.saveScope();
      this.load();
      return;
    }
    const th = e.target.closest("th[data-sort]");
    if (th) {
      this.sort = nextSort(this.sort, th.dataset.sort, ["obtained", "percentage", "submittedMs", "focusLossCount"]);
      this.page = 0;
      this.render();
      return;
    }
    const pageBtn = e.target.closest("[data-page]");
    if (pageBtn) { if (!pageBtn.disabled) this.goToPage(Number(pageBtn.dataset.page)); return; }
    const rowBtn = e.target.closest("[data-row-act]");
    if (rowBtn) {
      rowBtn.closest("details")?.removeAttribute("open");
      const row = this.rows.find((r) => r.id === rowBtn.dataset.id);
      if (row) this.runAction(rowBtn.dataset.rowAct, [row], "this record");
      return;
    }
    const act = e.target.closest("[data-act]");
    if (!act || act.matches('input[type="checkbox"]')) return;
    act.closest("details")?.removeAttribute("open");
    const name = act.dataset.act;
    if (name === "refresh") { this.load(); return; }
    if (name === "load-summary") { this.ensureFull(); return; }
    if (name === "clear-filters") {
      ["search", "status", "from", "to"].forEach((f) => { this.$(`[data-filter="${f}"]`).value = ""; });
      this.page = 0;
      this.render();
      return;
    }
    if (name === "clear-selection") { this.selected.clear(); this.render(); return; }
    if (name === "select-shown") {
      if (!(await this.ensureFull())) return;
      (this.shown || []).forEach((r) => this.selected.add(r.id));
      this.render();
      return;
    }
    this.bulk(name);
  }

  async bulk(name) {
    const [verb, which] = name.split("-");
    if (name !== "grade-eligible" && which !== "selected" && which !== "filtered") return;
    // Actions on "all shown" (and grading all eligible) cover every page.
    if (which !== "selected" && !(await this.ensureFull())) return;
    if (name === "grade-eligible") { this.runAction("grade", this.eligibleForGrading(this.rows), "eligible records"); return; }
    const targets = which === "selected" ? this.selectedRows() : (this.shown || []);
    this.runAction(verb === "regrade" ? "regrade" : verb, targets, which === "selected" ? "selected records" : "records shown");
  }

  eligibleForGrading(rows) {
    return rows.filter((r) => r.submitted && r.review !== "declined" && (r.grading === "ungraded" || r.grading === "stale"));
  }

  // ---------------------------------------------------------------- actions

  scopeDescription() {
    const parts = [];
    if (this.scope.grade) parts.push(`Grade ${this.scope.grade}`);
    if (this.scope.section) parts.push(`Section ${this.scope.section}`);
    if (this.scope.quizId) parts.push(quizTitle(this.scope.quizId));
    const status = this.$('[data-filter="status"]');
    if (status.value) parts.push(status.options[status.selectedIndex].text);
    const term = this.$('[data-filter="search"]').value.trim();
    if (term) parts.push(`Search "${term}"`);
    const from = this.$('[data-filter="from"]').value, to = this.$('[data-filter="to"]').value;
    if (from || to) parts.push(`Submitted ${from || "…"} to ${to || "…"}`);
    return parts.join(" · ") || "All records";
  }

  async runAction(verb, rows, label) {
    if (!rows.length) { appNotice("There are no records for this action.", "info"); return; }
    const adminOnly = ["print", "sheets", "csv", "detailcsv", "backup", "archive", "restore", "delete"];
    if (!isAdmin() && adminOnly.includes(verb)) { appNotice(NO_PERMISSION, "error"); return; }
    try {
      switch (verb) {
        case "request": return void await openRequestDialog({
          types: ["print_records", "export_records", "archive_records", "delete_records", "other"],
          records: rows.slice(0, 200).map((r) => ({ id: r.id, studentName: r.studentName, quizTitle: r.quizTitle, grade: r.grade, section: r.section, rollNo: r.rollNo })),
          intro: rows.length > 200 ? "Only the first 200 records are attached to one request." : ""
        });
        case "grade": return await this.grade(rows.filter((r) => r.submitted && r.review !== "declined"), rows);
        case "regrade": {
          const ok = await confirmDialog({ title: `Regrade ${pluralize(rows.length, "record")}?`, text: "Uses the current answer keys. Manual corrections are kept.", okText: "Regrade" });
          if (ok) await this.grade(rows.filter((r) => r.submitted && r.review !== "declined"), rows);
          return;
        }
        case "accept": case "decline": case "pending": return await this.review(verb, rows);
        case "submit": case "submit-expired": {
          const list = rows.filter((r) => r.grading === "in_progress" && !r.previous);
          if (!list.length) { appNotice("Nothing to submit: no quiz in progress is selected.", "info"); return; }
          const ok = await confirmDialog({ title: `Submit ${pluralize(list.length, "quiz", "quizzes")} for the student?`, text: "The saved answers are submitted as they are.", okText: "Submit" });
          if (!ok) return;
          appNotice(`Submitting ${pluralize(list.length, "quiz", "quizzes")}…`, "info");
          await submitForStudents(list, (d, t) => appNotice(`Submitting ${d} of ${t}…`, "info"));
          logActivity("attempts_submitted", `Submitted ${pluralize(list.length, "quiz", "quizzes")} for students`, list.map((r) => r.id).join(",").slice(0, 200));
          appNotice(`Submitted ${pluralize(list.length, "quiz", "quizzes")}. You can grade ${list.length === 1 ? "it" : "them"} now.`, "success");
          this.onChanged?.("review", list.map((r) => r.id));
          return void await this.patchRecords(list.map((r) => r.id));
        }
        case "print": return await this.print(rows, false);
        case "sheets": return await this.print(rows, true);
        case "csv": return this.exportCsv(rows);
        case "detailcsv": return await this.exportDetailedCsv(rows);
        case "backup": return this.exportBackup(rows);
        case "archive": return await this.archive(rows, label);
        case "restore": return await this.restore(rows);
        case "delete": return await this.delete(rows, label);
        default: return undefined;
      }
    } catch (err) {
      console.error(err);
      const partial = err?.completed ? ` ${err.completed} record(s) were completed before the error; the rest were not changed.` : "";
      appNotice(`The action did not finish. ${friendlyError(err)}${partial}`, "error");
      if (err?.completed) this.load();
    }
  }

  async grade(rows, original) {
    const skippedDeclined = original.filter((r) => r.review === "declined").length;
    const skippedOpen = original.filter((r) => !r.submitted).length;
    if (!rows.length) {
      appNotice(`Nothing to grade.${skippedDeclined ? " Declined submissions are not graded." : ""}${skippedOpen ? " Quizzes still in progress cannot be graded." : ""}`, "info");
      return;
    }
    appNotice(`Grading ${pluralize(rows.length, "submission")}…`, "info");
    clearKeyCache();
    const { graded, skipped, results } = await gradeAttempts(rows.map((r) => r.attempt), this.results, teacher.settings.passPercent,
      (done, total) => appNotice(`Grading ${done} of ${total}…`, "info"));
    results.forEach((r, id) => this.results.set(id, r));
    this.buildRows();
    this.render();
    const notes = [];
    if (skipped.length) notes.push(`${skipped.length} could not be graded because their quiz has no answer key (import the question bank again).`);
    if (skippedDeclined) notes.push(`${skippedDeclined} declined skipped.`);
    if (skippedOpen) notes.push(`${skippedOpen} still in progress skipped.`);
    appNotice(`Graded ${pluralize(graded, "submission")}. ${notes.join(" ")}`.trim(), skipped.length ? "warning" : "success");
    this.onChanged?.("grade", rows.map((r) => r.id));
  }

  async review(status, rows) {
    const eligible = rows.filter((r) => r.submitted);
    if (!eligible.length) { appNotice("Only submitted quizzes can be accepted or declined.", "info"); return; }
    let note = "";
    if (status === "decline") {
      const ok = await confirmDialog({
        title: `Decline ${pluralize(eligible.length, "submission")}?`,
        text: "They are left out of grades and averages. You can accept them later.",
        okText: "Decline"
      });
      if (!ok) return;
      note = "Declined by teacher";
    }
    const value = status === "accept" ? "accepted" : status === "decline" ? "declined" : "pending";
    const verb = { accepted: "Accepting", declined: "Declining", pending: "Updating" }[value];
    appNotice(`${verb} ${pluralize(eligible.length, "submission")}…`, "info");
    await setReviewStatus(eligible, value, note, (d, t) => appNotice(`${verb} ${d} of ${t}…`, "info"));
    const now = new Date();
    eligible.forEach((r) => Object.assign(r.attempt, { reviewStatus: value, reviewedAt: now }));
    this.buildRows();
    this.render();
    appNotice(`${pluralize(eligible.length, "submission")} marked as ${REVIEW_LABELS[value].toLowerCase()}.`, "success");
    this.onChanged?.("review", eligible.map((r) => r.id));
  }

  async print(rows, includeAnswers) {
    appNotice(`Preparing the report…`, "info");
    const single = rows.length === 1;
    const html = await buildReport(rows.map((r) => ({ id: r.id, attempt: r.attempt, result: r.result })), {
      title: single ? "Quiz report" : includeAnswers ? "Answer sheets" : (this.isArchive ? "Archived results by student" : "Results by student"),
      subtitle: this.scopeDescription(),
      quizzes: teacher.quizzes,
      passPercent: teacher.settings.passPercent,
      includeAnswers: single || includeAnswers
    });
    appNotice(`Report ready. Choose "Save as PDF" in the print dialog for one combined PDF.`, "success");
    printHtml(html);
  }

  fileStem() {
    const s = this.scope;
    return [this.isArchive ? "archive" : "results", s.grade && `grade-${s.grade}`, s.section && `section-${s.section}`, s.quizId, new Date().toISOString().slice(0, 10)]
      .filter(Boolean).join("_").replace(/[^A-Za-z0-9_.-]+/g, "-");
  }

  exportCsv(rows) {
    downloadFile(`${this.fileStem()}_summary.csv`, summaryCsv(rows));
    appNotice(`Exported ${pluralize(rows.length, "record")} to a summary CSV.`, "success");
  }

  async exportDetailedCsv(rows) {
    appNotice("Preparing the detailed CSV…", "info");
    const csv = await detailedCsv(rows, { quizzes: teacher.quizzes, passPercent: teacher.settings.passPercent });
    downloadFile(`${this.fileStem()}_detailed.csv`, csv);
    appNotice(`Exported ${pluralize(rows.length, "record")} to a detailed CSV (one row per question).`, "success");
  }

  exportBackup(rows) {
    downloadFile(`${this.fileStem()}_backup.json`, buildBackup(rows.map((r) => ({ id: r.id, attempt: r.attempt, result: r.result })), this.source), "application/json");
    appNotice(`Downloaded a backup of ${pluralize(rows.length, "record")}.`, "success");
  }

  async archive(rows, label) {
    const ok = await confirmDialog({
      title: `Archive ${pluralize(rows.length, "record")}?`,
      text: `The ${label} move to the Archive. You can restore them later.`,
      okText: "Archive"
    });
    if (!ok) return;
    const n = await archiveRecords(rows.map((r) => ({ id: r.id, attempt: r.attempt, result: r.result })),
      (d, t) => appNotice(`Archiving ${d} of ${t}…`, "info"));
    this.removeRows(rows);
    logActivity("records_archived", `Archived ${pluralize(n, "record")} (${this.scopeDescription()})`);
    appNotice(`Archived ${pluralize(n, "record")}. Find them on the Archive & backup tab.`, "success");
    this.onChanged?.("move", rows.map((r) => r.id));
  }

  async restore(rows) {
    const ok = await confirmDialog({ title: `Restore ${pluralize(rows.length, "record")}?`, text: "They move back to the Results tab.", okText: "Restore" });
    if (!ok) return;
    const { restored, renamed } = await restoreRecords(rows.map((r) => ({ id: r.id, attempt: r.attempt, result: r.result })),
      (d, t) => appNotice(`Restoring ${d} of ${t}…`, "info"));
    this.removeRows(rows);
    appNotice(`Restored ${pluralize(restored, "record")} to Results.${renamed ? ` ${renamed} got a new ID because the student already has a newer attempt for that quiz.` : ""}`, "success");
    this.onChanged?.("move", rows.map((r) => r.id));
  }

  async delete(rows, label) {
    const n = rows.length;
    const filtered = label === "records shown";
    const res = await confirmDialog({
      title: `${this.isArchive ? "Permanently delete" : "Delete"} ${pluralize(n, "record")}?`,
      text: `This permanently deletes the ${label}. It cannot be undone.`,
      okText: `Delete ${pluralize(n, "record")}`,
      danger: true,
      option: { label: "Download a backup file of these records first (recommended)", checked: true },
      check: filtered || n > 1 ? `Yes, delete these ${pluralize(n, "record")}` : ""
    });
    if (!res) return;
    if (res.option) this.exportBackup(rows);
    const done = await deleteRecords(this.source, rows, (d, t) => appNotice(`Deleting ${d} of ${t}…`, "info"));
    this.removeRows(rows);
    logActivity("records_deleted", `Deleted ${pluralize(done, "record")}${this.isArchive ? " from the archive" : ""} (${this.scopeDescription()})`);
    appNotice(`Deleted ${pluralize(done, "record")}.`, "success");
    this.onChanged?.("delete", rows.map((r) => r.id));
  }

  removeRows(rows) {
    this.afterRemove(new Set(rows.map((r) => r.id)));
    this.loadCounts();
  }
}
