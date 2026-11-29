// Sharing page (v3.3): collaboration overview for the Admin and teachers.
//
// Admin:   Shared resources · Teacher workspaces · Access management · Activity
// Teacher: Shared with me · Shared by me · Activity
//
// Everything here reads data the dashboard already has (tabs, quiz list,
// staff names); only Activity reads extra documents. Actions open the same
// dialogs as the Quizzes page, so the same permission checks apply, and
// firestore.rules enforce them on every write.

import { db, doc, getDocs, collection, query, where, orderBy, limit, writeBatch, serverTimestamp } from "./firebase.js";
import { session, isAdmin, NO_PERMISSION } from "./roles.js";
import { teacher, appNotice, onTeacherChange, setCategories, reloadQuizzes } from "./teacherState.js";
import { quizAccess, tabAccess, presetLabel, shareFor, tabIndex } from "./permissions.js";
import { loadStaff, staff, staffName, openShareDialog, describeShareChange, audienceFor, sharedSummary } from "./sharing.js";
import { updateStamp, categoryName } from "./quizCategories.js";
import { logActivity } from "./auth.js";
import { escapeHtml, friendlyError, pluralize, formatDate, formatDateTime, toDate, skeleton, inputDialog, confirmDialog } from "./utilities.js";

const when = (v) => (v ? `<span title="${escapeHtml(formatDateTime(v))}">${escapeHtml(formatDate(v))}</span>` : "—");
const quizzesIn = (tabId) => [...teacher.quizzes.values()].filter((q) => q.categoryId === tabId);
const shareList = (res, scope) => Object.entries(res.shares || {}).map(([id, p]) => `<span class="share-chip"><b>${escapeHtml(staffName(id, "Teacher"))}</b> ${escapeHtml(presetLabel(p, scope))}</span>`).join(" ") || '<span class="muted small">Not shared</span>';
const ownerOf = (r) => (r.ownerRole === "admin" || (!r.ownerRole && !r.ownerId) ? "Admin" : r.ownerName || staffName(r.ownerId, "Teacher"));

export class CollabView {
  constructor(container, { openQuizTab } = {}) {
    this.el = container;
    this.openQuizTab = openQuizTab;
    this.sub = isAdmin() ? "shared" : "withme";
    this.filters = { search: "", teacher: "", type: "", access: "" };
    this.activity = null;
    this.open = new Set(); // expanded teacher workspaces
    this.el.innerHTML = '<div data-c="body"></div>';
    this.el.addEventListener("click", (e) => this.onClick(e));
    this.el.addEventListener("input", (e) => {
      if (e.target.matches("[data-cf]")) { this.filters[e.target.dataset.cf] = e.target.value; this.renderBody(); }
    });
    this.el.addEventListener("change", (e) => {
      if (e.target.matches("[data-cf]")) { this.filters[e.target.dataset.cf] = e.target.value; this.renderBody(); }
    });
    onTeacherChange((what) => { if (this.shown && (what === "quizzes" || what === "categories")) this.renderBody(); });
  }

  async show() {
    this.shown = true;
    if (!staff.loaded) {
      this.el.querySelector('[data-c="body"]').innerHTML = skeleton("table", { cols: 5, rows: 6 });
      try { await loadStaff(); } catch (err) { appNotice(`Could not load the staff list. ${friendlyError(err)}`, "error"); }
    }
    this.render();
  }

  views() {
    return isAdmin()
      ? [["shared", "Shared resources"], ["workspaces", "Teacher workspaces"], ["access", "Access management"], ["activity", "Activity"]]
      : [["withme", "Shared with me"], ["byme", "Shared by me"], ["activity", "Activity"]];
  }

  render() {
    this.el.querySelector('[data-c="body"]').innerHTML = `
      <div class="segmented" role="tablist" aria-label="Sharing views">
        ${this.views().map(([k, label]) => `<button type="button" role="tab" data-csub="${k}" aria-selected="${k === this.sub}">${label}</button>`).join("")}
      </div>
      <div class="card filters-card collab-filters">
        <div class="filters">
          <label class="stack-field grow"><span>Search</span><input type="search" data-cf="search" placeholder="Tab or quiz name" value="${escapeHtml(this.filters.search)}"></label>
          ${isAdmin() || this.sub === "activity" ? `<label class="stack-field"><span>Teacher</span><select data-cf="teacher"><option value="">Everyone</option>${staff.list.filter((t) => t.teacherId !== session.teacherId).map((t) => `<option value="${escapeHtml(t.teacherId)}"${t.teacherId === this.filters.teacher ? " selected" : ""}>${escapeHtml(t.name || t.username)}</option>`).join("")}</select></label>` : ""}
          <label class="stack-field"><span>Type</span><select data-cf="type"><option value="">Tabs and quizzes</option><option value="tab"${this.filters.type === "tab" ? " selected" : ""}>Tabs</option><option value="quiz"${this.filters.type === "quiz" ? " selected" : ""}>Quizzes</option></select></label>
          ${this.sub === "access" ? `<label class="stack-field"><span>Access</span><select data-cf="access"><option value="">Any access</option>${["Viewer", "Contributor", "Editor", "Manager", "Custom"].map((x) => `<option${this.filters.access === x ? " selected" : ""}>${x}</option>`).join("")}</select></label>` : ""}
        </div>
      </div>
      <div data-c="view"></div>`;
    this.renderBody();
  }

  match(name) {
    const t = this.filters.search.trim().toLowerCase();
    return !t || String(name || "").toLowerCase().includes(t);
  }

  renderBody() {
    const box = this.el.querySelector('[data-c="view"]');
    if (!box) return;
    const html = {
      shared: () => this.sharedHtml(),
      workspaces: () => this.workspacesHtml(),
      access: () => this.accessHtml(),
      withme: () => this.withMeHtml(),
      byme: () => this.byMeHtml(),
      activity: () => this.activityHtml()
    }[this.sub]();
    box.innerHTML = html;
    if (this.sub === "activity" && !this.activity) this.loadActivity();
  }

  // --------------------------------------------------------- Admin views

  /** Tabs and quizzes the user owns that are shared with someone. */
  sharedRows(ownerId = session.teacherId) {
    const tabs = teacher.categories.filter((c) => c.ownerId === ownerId && Object.keys(c.shares || {}).length);
    const quizzes = [...teacher.quizzes.values()].filter((q) => (q.ownerId || (isAdmin() ? session.teacherId : "")) === ownerId && Object.keys(q.shares || {}).length);
    return [...tabs.map((t) => ({ type: "tab", r: t })), ...quizzes.map((q) => ({ type: "quiz", r: q }))]
      .filter(({ type, r }) => (!this.filters.type || this.filters.type === type) && this.match(r.name || r.title)
        && (!this.filters.teacher || Object.keys(r.shares || {}).includes(this.filters.teacher)));
  }

  resourceTable(rows, { emptyText }) {
    if (!rows.length) return `<div class="card empty">${escapeHtml(emptyText)}</div>`;
    return `<div class="card table-card"><div class="table-wrap"><table class="data-table collab-table">
      <thead><tr><th>Name</th><th>Type</th><th>Shared with</th><th>Last changed</th><th class="actions-col">Actions</th></tr></thead>
      <tbody>${rows.map(({ type, r }) => `<tr>
        <td><b>${escapeHtml(r.name || r.title)}</b>${type === "quiz" && r.categoryId ? `<div class="small muted">Tab: ${escapeHtml(categoryName(r.categoryId, teacher.categories))}</div>` : ""}</td>
        <td>${type === "tab" ? '<span class="badge badge-info">Tab</span>' : '<span class="badge">Quiz</span>'}</td>
        <td class="share-cell">${shareList(r, type)}</td>
        <td class="small nowrap">${when(r.updatedAt)}${r.updatedByName ? `<div class="muted">${escapeHtml(r.updatedByName)}</div>` : ""}</td>
        <td class="actions-cell"><button type="button" class="btn btn-small" data-cshare="${type}:${escapeHtml(r.id)}" data-icon="user-group">Share…</button>
          ${type === "tab" ? `<button type="button" class="btn btn-small" data-copen="${escapeHtml(r.id)}">Open</button>` : r.categoryId ? `<button type="button" class="btn btn-small" data-copen="${escapeHtml(r.categoryId)}">Open tab</button>` : ""}</td>
      </tr>`).join("")}</tbody></table></div></div>`;
  }

  sharedHtml() {
    return `<p class="small muted section-note">Your tabs and quizzes that teachers can use. Share a tab or quiz from the Quizzes page, or here.</p>`
      + this.resourceTable(this.sharedRows(), { emptyText: "You have not shared any tab or quiz yet. Open a tab on the Quizzes page and press Share…, or use Share… in a quiz's ⋯ menu." });
  }

  workspacesHtml() {
    const teachers = staff.list.filter((t) => t.role === "teacher" && (!this.filters.teacher || t.teacherId === this.filters.teacher));
    // Owners that are no longer teachers (deleted accounts) still show, so their work can be transferred.
    const known = new Set(staff.list.map((t) => t.teacherId));
    const orphanIds = [...new Set([...teacher.categories.filter((c) => c.ownerRole === "teacher").map((c) => c.ownerId),
      ...[...teacher.quizzes.values()].filter((q) => q.ownerRole === "teacher").map((q) => q.ownerId)])].filter((id) => id && !known.has(id));
    const orphans = orphanIds.map((id) => ({ teacherId: id, name: [...teacher.quizzes.values()].find((q) => q.ownerId === id)?.ownerName || teacher.categories.find((c) => c.ownerId === id)?.ownerName || "Former teacher", status: "deleted", role: "teacher" }));
    const list = [...teachers, ...orphans.filter((t) => !this.filters.teacher || t.teacherId === this.filters.teacher)];
    if (!list.length) return '<div class="card empty">No teachers yet.</div>';
    return `<p class="small muted section-note">Every teacher's own tabs and quizzes. You can open, edit, move, share or delete them without signing in as the teacher. Ownership stays with the teacher unless you transfer it.</p>`
      + list.map((t) => {
        const tabs = teacher.categories.filter((c) => c.ownerId === t.teacherId && this.match(c.name) && this.filters.type !== "quiz");
        const quizzes = [...teacher.quizzes.values()].filter((q) => q.ownerId === t.teacherId);
        const loose = quizzes.filter((q) => !q.categoryId || !tabIndex.has(q.categoryId));
        const openNow = this.open.has(t.teacherId);
        const qRow = (q) => `<tr><td>${escapeHtml(q.title)}<div class="small muted">${escapeHtml(q.creatorName || (q.creatorId && q.creatorId !== q.ownerId ? staffName(q.creatorId) : "") || "")}</div></td>
          <td class="small">${q.archived ? '<span class="badge badge-muted">Archived</span>' : q.active ? '<span class="badge badge-success">Open</span>' : '<span class="badge">Closed</span>'}</td>
          <td class="small nowrap">${when(q.createdAt || q.importedAt)}</td><td class="small nowrap">${when(q.updatedAt)}${q.updatedByName && q.updatedBy !== q.ownerId ? `<div class="muted">${escapeHtml(q.updatedByName)}</div>` : ""}</td>
          <td class="share-cell small">${Object.keys(q.shares || {}).length ? shareList(q, "quiz") : ""}</td></tr>`;
        const quizTable = (qs) => qs.length ? `<table class="data-table compact ws-quizzes"><thead><tr><th>Quiz</th><th>Status</th><th>Created</th><th>Last changed</th><th>Shared</th></tr></thead><tbody>${qs.filter((q) => this.match(q.title) || this.match(categoryName(q.categoryId, teacher.categories))).map(qRow).join("")}</tbody></table>` : '<p class="small muted">No quizzes.</p>';
        return `<div class="card ws-card${t.status !== "active" ? " is-inactive" : ""}">
          <div class="ws-head">
            <button type="button" class="ws-toggle" data-cws="${escapeHtml(t.teacherId)}" aria-expanded="${openNow}">
              <i class="fa-solid fa-chevron-${openNow ? "down" : "right"}" aria-hidden="true"></i>
              <span class="avatar" aria-hidden="true">${escapeHtml(String(t.name || "?").charAt(0).toUpperCase())}</span>
              <span><b>${escapeHtml(t.name || t.username)}</b>${t.status === "disabled" ? ' <span class="badge">Deactivated</span>' : t.status === "deleted" ? ' <span class="badge badge-warning">Account deleted</span>' : ""}
              <span class="small muted ws-meta">${pluralize(teacher.categories.filter((c) => c.ownerId === t.teacherId).length, "tab")} · ${pluralize(quizzes.length, "quiz", "quizzes")}</span></span>
            </button>
            <button type="button" class="btn btn-small" data-ctransfer="${escapeHtml(t.teacherId)}" data-icon="right-left"${quizzes.length || teacher.categories.some((c) => c.ownerId === t.teacherId) ? "" : " disabled"}>Transfer ownership…</button>
          </div>
          ${openNow ? `<div class="ws-body">
            ${tabs.map((c) => `<div class="ws-tab">
              <div class="ws-tab-head"><span><i class="fa-solid fa-folder" aria-hidden="true"></i> <b>${escapeHtml(c.name)}</b> <span class="small muted">created ${when(c.createdAt)} · changed ${when(c.updatedAt)} · ${escapeHtml(sharedSummary(c))}</span></span>
                <span class="ws-actions"><button type="button" class="btn btn-small" data-copen="${escapeHtml(c.id)}">Open in Quizzes</button><button type="button" class="btn btn-small" data-cshare="tab:${escapeHtml(c.id)}" data-icon="user-group">Share…</button></span></div>
              ${quizTable(quizzesIn(c.id))}</div>`).join("") || (this.filters.type === "quiz" ? "" : '<p class="small muted">No tabs.</p>')}
            ${loose.length && this.filters.type !== "tab" ? `<div class="ws-tab"><div class="ws-tab-head"><span><i class="fa-regular fa-folder" aria-hidden="true"></i> <b>Not in one of their tabs</b></span></div>${quizTable(loose)}</div>` : ""}
          </div>` : ""}
        </div>`;
      }).join("");
  }

  /** One row per teacher and resource they can reach through a share. */
  accessEntries() {
    const out = [];
    teacher.categories.forEach((c) => Object.entries(c.shares || {}).forEach(([id, p]) => out.push({ teacherId: id, type: "tab", r: c, perms: p, via: "Tab" })));
    [...teacher.quizzes.values()].forEach((q) => Object.entries(q.shares || {}).forEach(([id, p]) => out.push({ teacherId: id, type: "quiz", r: q, perms: p, via: "Quiz (direct)" })));
    return out.filter((e) => (!this.filters.teacher || e.teacherId === this.filters.teacher) && (!this.filters.type || e.type === this.filters.type)
      && this.match(e.r.name || e.r.title) && (!this.filters.access || presetLabel(e.perms, e.type) === this.filters.access));
  }

  accessHtml() {
    const rows = this.accessEntries().sort((a, b) => staffName(a.teacherId).localeCompare(staffName(b.teacherId)) || String(a.r.name || a.r.title).localeCompare(String(b.r.name || b.r.title)));
    if (!rows.length) return '<div class="card empty">No access matches these filters. Nothing is shared yet, or the filters are too narrow.</div>';
    return `<p class="small muted section-note">Who can reach which tab or quiz, and how. Quizzes inside a shared tab follow the tab unless they are shared directly (that wins).</p>
      <div class="card table-card"><div class="table-wrap"><table class="data-table collab-table">
      <thead><tr><th>Teacher</th><th>Resource</th><th>Owner</th><th>Access</th><th>Through</th><th class="actions-col">Actions</th></tr></thead>
      <tbody>${rows.map((e) => `<tr>
        <td><b>${escapeHtml(staffName(e.teacherId, "Unknown teacher"))}</b>${staff.byId.get(e.teacherId)?.status === "disabled" ? ' <span class="badge">Deactivated</span>' : ""}</td>
        <td>${e.type === "tab" ? '<i class="fa-solid fa-folder muted" aria-hidden="true"></i>' : '<i class="fa-solid fa-file-lines muted" aria-hidden="true"></i>'} ${escapeHtml(e.r.name || e.r.title)}${e.type === "tab" ? ` <span class="small muted">${pluralize(quizzesIn(e.r.id).length, "quiz", "quizzes")}</span>` : ""}</td>
        <td class="small">${escapeHtml(ownerOf(e.r))}</td>
        <td><span class="badge badge-info" title="${escapeHtml(Object.entries(e.perms).filter(([, v]) => v).map(([k]) => k).join(", "))}">${escapeHtml(presetLabel(e.perms, e.type))}</span></td>
        <td class="small">${escapeHtml(e.via)}</td>
        <td class="actions-cell"><button type="button" class="btn btn-small" data-cshare="${e.type}:${escapeHtml(e.r.id)}">Change…</button>
          <button type="button" class="btn btn-small btn-danger" data-crevoke="${e.type}:${escapeHtml(e.r.id)}:${escapeHtml(e.teacherId)}">Revoke</button></td>
      </tr>`).join("")}</tbody></table></div></div>`;
  }

  // ------------------------------------------------------- teacher views

  withMeHtml() {
    const me = session.teacherId;
    const tabs = teacher.categories.filter((c) => c.ownerId !== me && shareFor(c)).filter((c) => this.filters.type !== "quiz" && this.match(c.name));
    const quizzes = [...teacher.quizzes.values()].filter((q) => q.ownerId !== me && shareFor(q)).filter((q) => this.filters.type !== "tab" && this.match(q.title));
    if (!tabs.length && !quizzes.length) return '<div class="card empty">Nothing is shared with you yet. When the Admin or a colleague shares a tab or quiz, it appears here and on the Quizzes page under Shared with me.</div>';
    const row = (type, r) => {
      const p = shareFor(r);
      return `<tr><td><b>${escapeHtml(r.name || r.title)}</b>${type === "quiz" && r.categoryId && tabIndex.has(r.categoryId) ? `<div class="small muted">In tab ${escapeHtml(categoryName(r.categoryId, teacher.categories))}</div>` : ""}</td>
        <td>${type === "tab" ? '<span class="badge badge-info">Tab</span>' : '<span class="badge">Quiz</span>'}</td>
        <td class="small">${escapeHtml(ownerOf(r))}</td>
        <td><span class="badge badge-info">${escapeHtml(presetLabel(p, type))}</span><div class="small muted perm-summary">${escapeHtml(permSummary(p, type))}</div></td>
        <td class="actions-cell">${type === "tab" ? `<button type="button" class="btn btn-small" data-copen="${escapeHtml(r.id)}">Open</button>` : `<button type="button" class="btn btn-small" data-copen="__shared">Open</button>`}
          ${(type === "tab" ? tabAccess(r).share : quizAccess(r).share) ? `<button type="button" class="btn btn-small" data-cshare="${type}:${escapeHtml(r.id)}" data-icon="user-group">Share…</button>` : ""}</td></tr>`;
    };
    return `<div class="card table-card"><div class="table-wrap"><table class="data-table collab-table">
      <thead><tr><th>Name</th><th>Type</th><th>Owner</th><th>Your access</th><th class="actions-col">Actions</th></tr></thead>
      <tbody>${tabs.map((c) => row("tab", c)).join("")}${quizzes.map((q) => row("quiz", q)).join("")}</tbody></table></div></div>`;
  }

  byMeHtml() {
    return `<p class="small muted section-note">Your own tabs and quizzes that you shared. The Admin can always see and manage them.</p>`
      + this.resourceTable(this.sharedRows(session.teacherId), { emptyText: "You have not shared anything. Open one of your tabs on the Quizzes page and press Share…." });
  }

  // ------------------------------------------------------------ activity

  async loadActivity() {
    const box = this.el.querySelector('[data-c="view"]');
    try {
      let snap;
      if (isAdmin()) snap = await getDocs(query(collection(db, "activity"), orderBy("at", "desc"), limit(300)));
      else {
        try {
          snap = await getDocs(query(collection(db, "activity"), where("visibleTo", "array-contains", session.teacherId), orderBy("at", "desc"), limit(200)));
        } catch (err) {
          // Without the optional index: read them unordered and sort here.
          console.warn("Activity index missing, reading without order", err);
          snap = await getDocs(query(collection(db, "activity"), where("visibleTo", "array-contains", session.teacherId), limit(500)));
        }
      }
      this.activity = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (toDate(b.at)?.getTime() || 0) - (toDate(a.at)?.getTime() || 0));
    } catch (err) {
      console.error(err);
      this.activity = [];
      if (box) box.innerHTML = `<div class="notice notice-error">Could not load the activity. ${escapeHtml(friendlyError(err))}</div>`;
      return;
    }
    if (this.sub === "activity") this.renderBody();
  }

  activityHtml() {
    if (!this.activity) return skeleton("table", { cols: 4, rows: 6 });
    const RES = /^(tab_|quiz_|results_graded|ownership_)/;
    const list = this.activity.filter((a) => (isAdmin() ? true : a.visibleTo)
      && (!this.filters.teacher || a.actorId === this.filters.teacher)
      && (!this.filters.type || a.resourceType === this.filters.type || (!a.resourceType && this.filters.type === "quiz" && /^quiz_/.test(a.action)))
      && this.match(`${a.text} ${a.resourceName || ""}`));
    const icon = (a) => ({ tab: "folder", quiz: "file-lines" }[a.resourceType] || (RES.test(a.action) ? "file-lines" : "circle-dot"));
    return `<div class="card table-card"><div class="card-head"><div><h2>Activity</h2><p class="card-sub">${isAdmin() ? "Everything done in the dashboard, newest first." : "Changes to tabs and quizzes you can access, newest first."}</p></div>
      <button type="button" class="btn btn-small" data-cact="refresh">Refresh</button></div>
      ${list.length ? `<ul class="activity-list">${list.slice(0, 300).map((a) => `<li>
        <span class="act-icon" aria-hidden="true"><i class="fa-solid fa-${icon(a)}"></i></span>
        <div><div>${escapeHtml(a.text)}</div><div class="small muted">${escapeHtml(a.actorName || "Someone")} · ${a.role === "admin" ? "Admin" : "Teacher"} · ${escapeHtml(formatDateTime(a.at))}</div></div></li>`).join("")}</ul>`
        : '<p class="empty">No activity to show.</p>'}</div>`;
  }

  // -------------------------------------------------------------- events

  resource(type, id) {
    return type === "tab" ? teacher.categories.find((c) => c.id === id) : teacher.quizzes.get(id);
  }

  async share(type, id) {
    const r = this.resource(type, id);
    if (!r) return;
    const a = type === "tab" ? tabAccess(r) : quizAccess(r);
    if (!a.share) { appNotice(NO_PERMISSION, "error"); return; }
    const res = await openShareDialog({ kind: type, resource: r, access: a, myPerms: type === "tab" ? shareFor(r) : a.perms, ownerOfResource: isAdmin() || a.owner || a.full });
    if (!res) return;
    this.applyShares(type, r, res.shares);
    const name = r.name || r.title;
    logActivity(`${type}_shared`, `Changed access to the ${type} "${name}": ${describeShareChange(res, type)}`, r.id,
      { visibleTo: [...new Set([...audienceFor(r, type), ...res.changed])], resourceType: type, resourceId: r.id, resourceName: name });
    appNotice(`Access to "${name}" saved.`, "success");
    this.renderBody();
  }

  applyShares(type, r, shares) {
    if (type === "tab") setCategories(teacher.categories.map((c) => (c.id === r.id ? { ...c, shares, sharedWith: Object.keys(shares) } : c)));
    else Object.assign(r, { shares, sharedWith: Object.keys(shares) });
  }

  async revoke(type, id, teacherId) {
    const r = this.resource(type, id);
    if (!r) return;
    const name = r.name || r.title;
    const ok = await confirmDialog({
      title: `Remove ${staffName(teacherId)}'s access?`,
      text: `${staffName(teacherId)} can no longer use the ${type} "${name}"${type === "tab" ? " or its quizzes (except quizzes shared with them directly, and their own quizzes)" : ""}. Nothing is deleted.`,
      okText: "Remove access", danger: true
    });
    if (!ok) return;
    const shares = { ...(r.shares || {}) };
    delete shares[teacherId];
    const col = type === "tab" ? "tabs" : "quizzes";
    const batch = writeBatch(db);
    batch.update(doc(db, col, r.id), { shares, sharedWith: Object.keys(shares), lastShareTarget: teacherId, ...updateStamp() });
    await batch.commit();
    this.applyShares(type, r, shares);
    logActivity(`${type}_shared`, `Removed ${staffName(teacherId)}'s access to the ${type} "${name}"`, r.id, { visibleTo: [...audienceFor(r, type), teacherId], resourceType: type, resourceId: r.id, resourceName: name });
    appNotice(`${staffName(teacherId)} no longer has access to "${name}".`, "success");
    this.renderBody();
  }

  async transfer(fromId) {
    const from = staff.byId.get(fromId) || { teacherId: fromId, name: [...teacher.quizzes.values()].find((q) => q.ownerId === fromId)?.ownerName || "Former teacher" };
    const options = [{ value: session.teacherId, label: `${session.name || "Admin"} (Admin)` },
      ...staff.list.filter((t) => t.role === "teacher" && t.teacherId !== fromId && t.status === "active").map((t) => ({ value: t.teacherId, label: t.name || t.username }))];
    const to = await inputDialog({
      title: `Transfer ${from.name}'s tabs and quizzes`,
      text: "The new owner gets their tabs and the quizzes they own. Who created each quiz is kept, and student attempts and results do not change.",
      field: { type: "select", label: "New owner", options, value: session.teacherId },
      okText: "Transfer"
    });
    if (to === null) return;
    const res = await transferOwnership(fromId, to === session.teacherId ? { teacherId: to, name: session.name || "Admin", role: "admin" } : staff.byId.get(to));
    appNotice(`Transferred ${pluralize(res.tabs, "tab")} and ${pluralize(res.quizzes, "quiz", "quizzes")} to ${res.toName}.`, "success");
    this.renderBody();
  }

  onClick(e) {
    const t = e.target;
    const sub = t.closest("[data-csub]");
    if (sub) { this.sub = sub.dataset.csub; this.render(); return; }
    const ws = t.closest("[data-cws]");
    if (ws) { const id = ws.dataset.cws; if (this.open.has(id)) this.open.delete(id); else this.open.add(id); this.renderBody(); return; }
    const op = t.closest("[data-copen]");
    if (op) { this.openQuizTab?.(op.dataset.copen); return; }
    const run = (fn) => fn().catch((err) => { console.error(err); appNotice(err?.code === "permission-denied" ? NO_PERMISSION : friendlyError(err), "error"); });
    const sh = t.closest("[data-cshare]");
    if (sh) { const [type, id] = sh.dataset.cshare.split(":"); run(() => this.share(type, id)); return; }
    const rv = t.closest("[data-crevoke]");
    if (rv) { const [type, id, tid] = rv.dataset.crevoke.split(":"); run(() => this.revoke(type, id, tid)); return; }
    const tr = t.closest("[data-ctransfer]");
    if (tr) { run(() => this.transfer(tr.dataset.ctransfer)); return; }
    if (t.closest('[data-cact="refresh"]')) { this.activity = null; this.renderBody(); }
  }
}

function permSummary(p, scope) {
  const names = { create: "create", editOwn: "edit own", editAll: "edit all", deleteOwn: "delete own", deleteAll: "delete all", questions: "questions", move: "move", publish: "publish", archive: "archive", manageTab: "manage tab", share: "share", viewResults: "results", manageResults: "grade" };
  const on = Object.keys(names).filter((k) => p?.[k] && (scope === "tab" || !["create", "manageTab"].includes(k)));
  return on.length ? `Can ${on.map((k) => names[k]).join(", ")}` : "View only";
}

/**
 * Gives every tab and quiz owned by one teacher to another owner (Admin), for
 * example before deleting a teacher. Quizzes keep creatorId / creatorName, so
 * who made them is never lost; attempts and results are not touched.
 * to: { teacherId, name, role }. Returns { tabs, quizzes, toName }.
 */
export async function transferOwnership(fromId, to) {
  if (!isAdmin()) throw Object.assign(new Error("admin only"), { code: "permission-denied" });
  const [tabsSnap, quizSnap] = await Promise.all([
    getDocs(query(collection(db, "tabs"), where("ownerId", "==", fromId))),
    getDocs(query(collection(db, "quizzes"), where("ownerId", "==", fromId)))
  ]);
  const owner = { ownerId: to.teacherId, ownerRole: to.role === "admin" ? "admin" : "teacher", ownerName: to.name || (to.role === "admin" ? "Admin" : "Teacher") };
  const fromName = staffName(fromId, quizSnap.docs[0]?.data().ownerName || tabsSnap.docs[0]?.data().ownerName || "a former teacher");
  const ops = [];
  tabsSnap.docs.forEach((d) => ops.push([d.ref, { ...owner, previousOwner: fromName, previousOwnerId: fromId, ...updateStamp() }]));
  quizSnap.docs.forEach((d) => {
    const q = d.data();
    ops.push([d.ref, { ...owner, creatorId: q.creatorId || fromId, creatorName: q.creatorName || q.ownerName || fromName, previousOwner: fromName, previousOwnerId: fromId, ...updateStamp() }]);
  });
  for (let i = 0; i < ops.length; i += 400) {
    const batch = writeBatch(db);
    ops.slice(i, i + 400).forEach(([ref, data]) => batch.update(ref, data));
    await batch.commit();
  }
  logActivity("ownership_transferred", `Transferred ${tabsSnap.size} tabs and ${quizSnap.size} quizzes from ${fromName} to ${owner.ownerName}`, fromId,
    { visibleTo: [fromId, to.teacherId], resourceType: "quiz", resourceName: `${fromName}'s workspace` });
  await reloadQuizzes().catch(() => {});
  return { tabs: tabsSnap.size, quizzes: quizSnap.size, toName: owner.ownerName };
}

export { serverTimestamp };
