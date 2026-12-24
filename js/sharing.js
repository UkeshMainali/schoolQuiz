import { templates } from "./templates.js";
// Sharing dialogs and the staff directory (v3.3).
//
//   staffDirectory/{teacherId}  { name, username, role, status }  names of the
//   staff, readable by every staff member (teachers cannot read teachers/),
//   kept up to date by the Admin's dashboard.
//
// The share dialog edits the `shares` map of a tab or quiz. The Admin saves
// everything in one write. A teacher with "Share access" saves one teacher
// at a time (lastShareTarget names who changed), never granting more than
// their own permissions and never "Share access" itself; firestore.rules
// check exactly that.

import { db, doc, getDocs, collection, query, where, writeBatch, serverTimestamp } from "./firebase.js";
import { session, isAdmin } from "./roles.js";
import { PERMS, PERM_KEYS, PRESETS, cleanPerms, presetOf, canGrant, tabIndex } from "./permissions.js";
import { saveShares } from "./quizCategories.js";
import { escapeHtml, pluralize } from "./utilities.js";

export const staff = { list: [], byId: new Map(), loaded: false };

/** Every teacher (and the Admin) by teacherId. The Admin also refreshes staffDirectory/. */
export async function loadStaff({ force = false } = {}) {
  if (staff.loaded && !force) return staff.list;
  let list = [];
  if (isAdmin()) {
    const snap = await getDocs(query(collection(db, "teachers"), where("role", "==", "teacher")));
    list = snap.docs.map((d) => ({ teacherId: d.data().teacherId || d.id, uid: d.id, name: d.data().name || "", username: d.data().username || "", role: "teacher", status: d.data().status || "active" }));
    list.push({ teacherId: session.teacherId, uid: session.uid, name: session.name || "Admin", username: session.username || "", role: "admin", status: "active" });
    syncDirectory(list).catch((err) => console.warn("Staff directory not updated", err));
  } else {
    const snap = await getDocs(collection(db, "staffDirectory"));
    list = snap.docs.map((d) => ({ teacherId: d.id, ...d.data() }));
    if (!list.some((t) => t.teacherId === session.teacherId)) list.push({ teacherId: session.teacherId, name: session.name, username: session.username, role: "teacher", status: "active" });
  }
  staff.list = list.sort((a, b) => (a.role === "admin" ? -1 : b.role === "admin" ? 1 : String(a.name).localeCompare(String(b.name))));
  staff.byId = new Map(list.map((t) => [t.teacherId, t]));
  staff.loaded = true;
  return staff.list;
}

/** Admin: writes the names teachers may see (only when something changed). */
async function syncDirectory(list) {
  const snap = await getDocs(collection(db, "staffDirectory"));
  const have = new Map(snap.docs.map((d) => [d.id, d.data()]));
  const batch = writeBatch(db);
  let n = 0;
  list.forEach((t) => {
    const data = { name: t.name, username: t.username, role: t.role, status: t.status };
    const old = have.get(t.teacherId);
    have.delete(t.teacherId);
    if (old && old.name === data.name && old.username === data.username && old.role === data.role && old.status === data.status) return;
    batch.set(doc(db, "staffDirectory", t.teacherId), { ...data, updatedAt: serverTimestamp() });
    n++;
  });
  have.forEach((_, id) => { batch.delete(doc(db, "staffDirectory", id)); n++; });
  if (n) await batch.commit();
}

export const staffName = (id, fallback = "") => staff.byId.get(id)?.name || fallback || (id === session.teacherId ? session.name : "") || "Unknown";
export const teachersOnly = () => staff.list.filter((t) => t.role === "teacher");

/** Teacher ids who should see activity about a quiz or tab (for the activity log). */
export function audienceFor(resource, kind = "quiz") {
  const ids = new Set();
  if (!resource) return [];
  if (resource.ownerId) ids.add(resource.ownerId);
  if (resource.creatorId) ids.add(resource.creatorId);
  (resource.sharedWith || Object.keys(resource.shares || {})).forEach((id) => ids.add(id));
  if (kind === "quiz" && resource.categoryId && tabIndex.has(resource.categoryId)) {
    const tab = tabIndex.get(resource.categoryId);
    if (tab.ownerId) ids.add(tab.ownerId);
    (tab.sharedWith || []).forEach((id) => ids.add(id));
  }
  ids.add(session.teacherId);
  return [...ids].filter(Boolean).slice(0, 50);
}

/** "Shared with Sita, Ram and 2 more" */
export function sharedSummary(resource) {
  const ids = Object.keys(resource?.shares || {});
  if (!ids.length) return "Not shared";
  const names = ids.map((id) => staffName(id, "a teacher"));
  return `Shared with ${names.slice(0, 2).join(", ")}${names.length > 2 ? ` and ${names.length - 2} more` : ""}`;
}

// ------------------------------------------------------------- share dialog

const presetOptions = (choices, value) => [...Object.entries(choices).map(([id, p]) => [id, p.label]), ["custom", "Custom"]]
  .map(([id, label]) => `<option value="${escapeHtml(id)}"${id === value ? " selected" : ""}>${escapeHtml(label)}</option>`).join("");

/**
 * Opens the share dialog for a tab (kind "tab", col "tabs") or a quiz (kind
 * "quiz", col "quizzes"). access: what the user may do (tabAccess/quizAccess);
 * myPerms: the user's own permissions (teachers sharing a shared resource).
 * Saves and resolves with the new shares map, or null when cancelled.
 */
export async function openShareDialog({ kind, resource, access, myPerms = null, ownerOfResource = false, dryRun = false }) {
  await loadStaff();
  const scope = kind;
  const perms = PERMS.filter((p) => p.scope === "both" || p.scope === scope);
  const original = Object.fromEntries(Object.entries(resource.shares || {}).map(([id, p]) => [id, cleanPerms(p, scope)]));
  const draft = JSON.parse(JSON.stringify(original));
  const people = teachersOnly().filter((t) => t.teacherId !== resource.ownerId && t.teacherId !== session.teacherId);
  const library = await templates(teachersOnly());
  const expanded = new Set();
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.innerHTML = `
    <form class="modal modal-wide share-modal" role="dialog" aria-modal="true" aria-labelledby="shTitle" novalidate>
      <h2 id="shTitle">Share ${kind === "tab" ? "tab" : dryRun ? "" : "quiz"}${dryRun ? "" : ":"} ${escapeHtml(resource.name || resource.title)}</h2>
      ${dryRun ? '' : ""}
      <p class="small muted">${kind === "tab"
        ? "Teachers get these permissions for every quiz in this tab. A quiz shared on its own keeps its own permissions."
        : "These permissions apply to this quiz only and win over the permissions of its tab. The tab itself is not shared."}
        ${isAdmin() ? "" : " You can give at most the permissions you have yourself."}</p>
      <details data-sh="templates"></details>
      <div class="share-tools">
        <input type="search" data-sh="search" placeholder="Search teachers" aria-label="Search teachers">
        <span class="small muted" data-sh="count"></span>
      </div>
      <div class="share-list" data-sh="list"></div>
      <p class="small error-text" data-sh="err" hidden></p>
      <div class="actions">
        <button type="button" class="btn" data-sh="cancel">Cancel</button>
        <button type="submit" class="btn btn-primary" data-sh="save">Save access</button>
      </div>
    </form>`;
  const $ = (k) => backdrop.querySelector(`[data-sh="${k}"]`);
  const allowed = (id, p) => canGrant(access, ownerOfResource, myPerms, p, original[id] || null);
  const render = () => {
    const term = $("search").value.trim().toLowerCase();
    const shown = people.filter((t) => !term || `${t.name} ${t.username}`.toLowerCase().includes(term));
    $("count").textContent = `${pluralize(Object.keys(draft).length, "teacher")} with access`;
    $("list").innerHTML = shown.length ? shown.map((t) => {
      const id = escapeHtml(t.teacherId);
      const p = draft[t.teacherId];
      const has = !!p;
      const preset = Object.entries(library.choices()).find(([,v])=>JSON.stringify(cleanPerms(v.perms,scope))===JSON.stringify(p))?.[0] || "custom";
      const locked = !isAdmin() && !allowed(t.teacherId, null);
      return `<div class="share-row${has ? " is-on" : ""}${t.status === "disabled" ? " row-muted" : ""}">
        <div class="share-main">
          <label class="check share-who"><input type="checkbox" data-sh-on="${id}"${has ? " checked" : ""}${locked ? " disabled" : ""}>
            <span><b>${escapeHtml(t.name || t.username)}</b> <span class="small muted">${escapeHtml(t.username || "")}${t.status === "disabled" ? " · deactivated" : ""}</span></span></label>
          ${has ? `<label class="share-preset"><span class="sr-only">Access level for ${escapeHtml(t.name)}</span><select data-sh-preset="${id}"${locked ? " disabled" : ""}>${presetOptions(library.choices(), preset)}</select></label>
          <button type="button" class="btn btn-small btn-ghost" data-sh-more="${id}" data-icon="${expanded.has(t.teacherId) ? "chevron-up" : "sliders"}">${expanded.has(t.teacherId) ? "Hide" : "Customise"}</button>` : ""}
        </div>
        ${has && expanded.has(t.teacherId) ? `<div class="perm-grid">${perms.map((x) => `<label class="chip-check" title="${escapeHtml(x.text)}"><input type="checkbox" data-sh-perm="${id}" value="${x.key}"${p[x.key] ? " checked" : ""}${locked || (x.key === "view") ? " disabled" : ""}><span>${escapeHtml(x.label)}</span></label>`).join("")}</div>` : ""}
      </div>`;
    }).join("") : `<p class="empty small">${people.length ? "No teacher matches this search." : "There are no other teachers yet. Add teachers first."}</p>`;
  };
  library.attach($("templates"),render);
  render();
  document.body.appendChild(backdrop);
  $("search").focus();
  backdrop.addEventListener("input", (e) => { if (e.target === $("search")) render(); });
  backdrop.addEventListener("change", (e) => {
    const t = e.target;
    if (t.dataset.shOn) {
      if (t.checked) { draft[t.dataset.shOn] = cleanPerms(original[t.dataset.shOn] || PRESETS.contributor.perms, scope); }
      else delete draft[t.dataset.shOn];
    } else if (t.dataset.shPreset) {
      const v = t.value;
      if (v === "custom") expanded.add(t.dataset.shPreset);
      else draft[t.dataset.shPreset] = cleanPerms(library.choices()[v].perms, scope);
    } else if (t.dataset.shPerm) {
      const p = draft[t.dataset.shPerm];
      if (p) { p[t.value] = t.checked; p.view = true; }
    } else return;
    render();
  });
  backdrop.addEventListener("click", (e) => {
    const more = e.target.closest("[data-sh-more]");
    if (more) { const id = more.dataset.shMore; if (expanded.has(id)) expanded.delete(id); else expanded.add(id); render(); }
  });
  return new Promise((resolve) => {
    const done = (v) => { document.removeEventListener("keydown", onKey); backdrop.remove(); resolve(v); };
    const onKey = (e) => { if (e.key === "Escape" && !document.querySelector(".cselect.is-open")) done(null); };
    document.addEventListener("keydown", onKey);
    $("cancel").addEventListener("click", () => done(null));
    backdrop.querySelector("form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const changed = [...new Set([...Object.keys(original), ...Object.keys(draft)])]
        .filter((id) => JSON.stringify(original[id] || null) !== JSON.stringify(draft[id] || null));
      const err = $("err");
      if (dryRun) { if (!changed.length) { done(null); return; } done({ shares: draft, changed, before: original }); return; }
      if (!changed.length) { done(null); return; }
      const bad = changed.filter((id) => !allowed(id, draft[id] || null));
      if (bad.length) {
        err.textContent = `You cannot give ${bad.map((id) => staffName(id)).join(", ")} these permissions (more than your own, or Share access).`;
        err.hidden = false;
        return;
      }
      $("save").disabled = true;
      $("save").textContent = "Saving…";
      const col = kind === "tab" ? "tabs" : "quizzes";
      try {
        let saved;
        if (isAdmin()) saved = await saveShares(col, resource.id, draft);
        else {
          // One teacher per write, so the rules can check each grant.
          let cur = { ...original };
          for (const id of changed) {
            if (draft[id]) cur[id] = draft[id]; else delete cur[id];
            saved = await saveShares(col, resource.id, cur, id);
            cur = saved;
          }
        }
        done({ shares: saved, changed, before: original });
      } catch (ex) {
        console.error(ex);
        err.textContent = ex?.code === "permission-denied" ? "You don't have permission to change this access. Please contact the Admin." : String(ex?.message || ex);
        err.hidden = false;
        $("save").disabled = false;
        $("save").textContent = "Save access";
      }
    });
  });
}

/** One line per changed teacher, for the activity log: "Sita: Contributor", "Ram: removed". */
export function describeShareChange({ changed, shares, before }, scope) {
  return changed.map((id) => {
    const p = shares[id];
    if (!p) return `${staffName(id)}: access removed`;
    const preset = presetOf(p, scope);
    const label = preset === "custom" ? `custom (${PERM_KEYS.filter((k) => p[k]).length} permissions)` : PRESETS[preset].label;
    return `${staffName(id)}: ${before[id] ? "changed to " : ""}${label}`;
  }).join("; ");
}
