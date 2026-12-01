// Table columns (v3.5): every table in the dashboard and on the record page
// gets
//  - a drag handle on the right edge of each header cell (double-click resets
//    that table's widths, arrow keys resize a focused handle), and
//  - a collapsed "Columns" picker above it: pill toggles that show or hide
//    each column.
//
// Choices are saved to the signed-in staff member's account
// (userPrefs/{uid}), so they follow the teacher to any device. A copy is kept
// on the device so tables look right before the account copy has loaded.
// Columns are matched by their sort key or header text, so a table that gains
// or loses a column keeps the others.
//
// Tables re-render often (innerHTML), so a MutationObserver enhances each new
// table and applies the saved choices straight away.

import { auth, db, doc, getDoc, setDoc, onAuthStateChanged, serverTimestamp } from "./firebase.js";

const MIN = 44;
const SKIP = "table.skel-table, table.no-resize, #printRoot table";
const OLD_PREFIX = "ees.cols.";           // v3.4 per-device widths, migrated once
const CACHE_PREFIX = "ees.tprefs.";
const MIN_PICK = 3;                       // tables with fewer hideable columns get no picker

let uid = "";
let prefs = { tables: {}, sections: {} }; // tables: { key: { w: {col: px}, h: [col] } }, sections: { key: true } (collapsed)
let saveTimer = 0;
const open = new Set();                   // picker keys expanded during this visit

// ------------------------------------------------------------------ storage

const cacheKey = () => CACHE_PREFIX + (uid || "anon");
function readCache() { try { return JSON.parse(localStorage.getItem(cacheKey()) || "null"); } catch { return null; } }
// "dirty" marks changes not yet confirmed by the account, so a reload or a
// closed tab within the save delay does not lose them.
function writeCache(dirty = false) { try { localStorage.setItem(cacheKey(), JSON.stringify({ ...prefs, dirty })); } catch { /* storage unavailable */ } }

/** v3.4 kept widths per device under ees.cols.<key>; fold them in once. */
function oldWidths() {
  const out = {};
  try {
    Object.keys(localStorage).filter((k) => k.startsWith(OLD_PREFIX)).forEach((k) => {
      const w = JSON.parse(localStorage.getItem(k) || "null");
      if (w && typeof w === "object" && Object.keys(w).length) out[k.slice(OLD_PREFIX.length)] = { w };
    });
  } catch { /* ignore */ }
  return out;
}
function dropOldWidths() { try { Object.keys(localStorage).filter((k) => k.startsWith(OLD_PREFIX)).forEach((k) => localStorage.removeItem(k)); } catch { /* ignore */ } }

function clean(tables) {
  const out = {};
  Object.entries(tables || {}).slice(0, 150).forEach(([k, v]) => {
    if (!v || typeof v !== "object" || k.length > 120) return;
    const w = v.w && typeof v.w === "object" ? Object.fromEntries(Object.entries(v.w).filter(([, n]) => Number.isFinite(n) && n > 0).map(([c, n]) => [c, Math.round(n)])) : {};
    const h = Array.isArray(v.h) ? [...new Set(v.h.filter((c) => typeof c === "string"))].slice(0, 60) : [];
    if (Object.keys(w).length || h.length) out[k] = { ...(Object.keys(w).length ? { w } : {}), ...(h.length ? { h } : {}) };
  });
  return out;
}

let pending = false;
function saveNow() {
  clearTimeout(saveTimer);
  if (!uid || !pending) return;
  pending = false;
  const who = uid;
  setDoc(doc(db, "userPrefs", who), { tables: clean(prefs.tables), sections: cleanSections(prefs.sections), updatedAt: serverTimestamp() })
    .then(() => { if (who === uid && !pending) writeCache(false); })
    .catch((err) => { pending = true; console.warn("Table layout not saved to the account", err); });
}

function queueSave() {
  writeCache(true);
  if (!uid) return;
  pending = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 1200);
}

async function loadAccount(user) {
  saveNow();
  uid = user?.uid || "";
  const cached = readCache();
  prefs = { tables: clean(cached?.tables), sections: cleanSections(cached?.sections) };
  reapplyAll();
  if (!uid) return;
  try {
    const snap = await getDoc(doc(db, "userPrefs", uid));
    if (user.uid !== uid) return;
    if (snap.exists() && !cached?.dirty) {
      prefs = { tables: clean(snap.data().tables), sections: cleanSections(snap.data().sections) };
      writeCache();
    } else if (snap.exists()) {
      // This device has changes the account has not received yet: they win.
      prefs = { tables: { ...clean(snap.data().tables), ...prefs.tables }, sections: { ...cleanSections(snap.data().sections), ...prefs.sections } };
      queueSave();
    } else {
      // First time: keep what this device had (including v3.4 widths) and save it to the account.
      prefs = { tables: { ...oldWidths(), ...prefs.tables }, sections: prefs.sections };
      if (Object.keys(prefs.tables).length || Object.keys(prefs.sections).length) queueSave(); else writeCache();
    }
    dropOldWidths();
    reapplyAll();
  } catch (err) {
    console.warn("Table layout not loaded from the account", err);
  }
}

function cleanSections(v) {
  const out = {};
  Object.entries(v && typeof v === "object" ? v : {}).slice(0, 150).forEach(([k, on]) => { if (on === true && k.length <= 120) out[k] = true; });
  return out;
}

// Collapsed sections (js/collapse.js) share this storage.
const prefListeners = new Set();
export const isSectionCollapsed = (key) => !!prefs.sections[key];
export function setSectionCollapsed(key, on) {
  if (on) prefs.sections[key] = true; else delete prefs.sections[key];
  queueSave();
}
export function onPrefsChange(fn) { prefListeners.add(fn); }

const entry = (key) => prefs.tables[key] || {};
function setEntry(key, next) {
  const c = clean({ [key]: next })[key];
  if (c) prefs.tables[key] = c; else delete prefs.tables[key];
  queueSave();
}

// ------------------------------------------------------------------ columns

const headRow = (table) => table.tHead?.rows[table.tHead.rows.length - 1] || null;
const colName = (th, i) => (th.dataset.sort || th.textContent.trim().replace(/\s+/g, " ").toLowerCase() || `#${i}`).slice(0, 60);
const colLabel = (th) => (th.dataset.label || th.textContent).trim().replace(/\s+/g, " ");
const skipCell = (th) => th.classList.contains("col-check") || th.classList.contains("sel-col") || !!th.querySelector('input[type="checkbox"]') || th.colSpan > 1;
const pickable = (th) => !skipCell(th) && !th.classList.contains("actions-col") && !!colLabel(th);

/** Stable key for a table: its own data-resize, else the page area and table class. */
function tableKey(table) {
  if (table.dataset.resize) return table.dataset.resize;
  const area = table.closest("[id]")?.id || location.pathname.split("/").pop() || "page";
  const cls = [...table.classList].filter((c) => !["compact", "data-table", "col-resized"].includes(c)).sort().join(".") || "table";
  return `${area}:${cls}`;
}

/** Header cells with their column position (1-based, counting colspans). */
function columns(table) {
  const row = headRow(table);
  if (!row) return [];
  let pos = 1;
  return [...row.cells].map((th, i) => { const c = { th, i, pos, name: colName(th, i) }; pos += th.colSpan || 1; return c; });
}

// One style sheet holds the hide rules of every table on the page.
let sheet = null;
const cssId = (key) => key.replace(/[^A-Za-z0-9_-]/g, "_");
function updateHideCss() {
  if (!sheet) { sheet = document.createElement("style"); sheet.id = "colPickerCss"; document.head.appendChild(sheet); }
  const rules = [];
  document.querySelectorAll("table[data-ck]").forEach((t) => {
    const hidden = new Set(entry(t._resizeKey).h || []);
    if (!hidden.size) return;
    columns(t).forEach((c) => {
      if (hidden.has(c.name) && pickable(c.th)) rules.push(`table[data-ck="${t.dataset.ck}"] > * > tr > :nth-child(${c.pos}):not([colspan])`);
    });
  });
  const uniq = [...new Set(rules)];
  const css = uniq.length ? `${uniq.join(",\n")} { display: none; }` : "";
  if (sheet.textContent !== css) sheet.textContent = css;
}

const isHidden = (th) => getComputedStyle(th).display === "none";

/** Current width, grown to fit content that was spilling over (so nothing gets cut when frozen). */
function natural(table, th, i) {
  let w = th.getBoundingClientRect().width;
  const extra = (el) => el.scrollWidth - el.clientWidth;
  w += Math.max(0, extra(th));
  [...table.tBodies[0].rows].slice(0, 30).forEach((r) => { const c = r.cells[i]; if (c && c.colSpan === 1) w = Math.max(w, c.getBoundingClientRect().width + Math.max(0, extra(c))); });
  return Math.ceil(w);
}

/**
 * Section lists (.abbr-fit) show full names when their column is wide enough
 * and short codes otherwise. Tables in their natural layout keep the default.
 */
function fitAbbr(table) {
  const frozen = table.classList.contains("col-resized");
  table.querySelectorAll(".abbr-fit").forEach((el) => {
    if (!frozen) { el.classList.toggle("is-short", el.dataset.auto === "1"); return; }
    const td = el.closest("td, th");
    if (!td) return;
    const cs = getComputedStyle(td);
    const avail = td.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    el.classList.remove("is-short");
    if (Math.max(el.scrollWidth, el.offsetWidth) > avail + 0.5) el.classList.add("is-short");
  });
}

/** Fixes every visible column at its current (or saved) width, so one can change on its own. */
function freeze(table, saved) {
  const row = headRow(table);
  if (!row) return;
  const ths = [...row.cells];
  const widths = ths.map((th, i) => {
    if (isHidden(th)) return 0;
    const w = saved?.[colName(th, i)];
    return w && !skipCell(th) ? w : natural(table, th, i);
  });
  ths.forEach((th, i) => { if (widths[i]) th.style.width = `${Math.round(widths[i])}px`; });
  table.style.tableLayout = "fixed";
  table.style.width = `${Math.round(widths.reduce((a, b) => a + b, 0))}px`;
  table.style.minWidth = "0";
  table.classList.add("col-resized");
  fitAbbr(table);
}

function unfreeze(table) {
  const row = headRow(table);
  if (row) [...row.cells].forEach((th) => { th.style.width = ""; });
  table.style.tableLayout = table.style.width = table.style.minWidth = "";
  table.classList.remove("col-resized");
  fitAbbr(table);
}

/** Applies the saved widths to one table (hide rules are page-wide CSS). */
function applyWidths(table) {
  unfreeze(table);
  const w = entry(table._resizeKey).w;
  if (!w || !Object.keys(w).length) { table._pendingFreeze = false; return; }
  if (table.offsetParent !== null) { table._pendingFreeze = false; freeze(table, w); } else table._pendingFreeze = true;
}

function resetWidths(table) {
  setEntry(table._resizeKey, { h: entry(table._resizeKey).h });
  unfreeze(table);
}

function saveWidths(table) {
  const row = headRow(table);
  if (!row) return;
  const e = entry(table._resizeKey);
  const w = { ...(e.w || {}) };
  [...row.cells].forEach((th, i) => { if (!skipCell(th) && th.style.width && !isHidden(th)) w[colName(th, i)] = parseInt(th.style.width, 10); });
  setEntry(table._resizeKey, { ...e, w });
}

function startDrag(e, table, th) {
  e.preventDefault();
  e.stopPropagation();
  if (!table.classList.contains("col-resized")) freeze(table, entry(table._resizeKey).w);
  const startX = e.clientX;
  const startW = th.getBoundingClientRect().width;
  const startT = table.getBoundingClientRect().width;
  const handle = e.currentTarget;
  handle.setPointerCapture?.(e.pointerId);
  document.body.classList.add("col-resizing");
  const move = (ev) => {
    const w = Math.max(MIN, Math.round(startW + ev.clientX - startX));
    th.style.width = `${w}px`;
    table.style.width = `${Math.round(startT + w - startW)}px`;
    fitAbbr(table);
  };
  const up = () => {
    handle.removeEventListener("pointermove", move);
    handle.removeEventListener("pointerup", up);
    handle.removeEventListener("pointercancel", up);
    document.body.classList.remove("col-resizing");
    saveWidths(table);
  };
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", up);
  handle.addEventListener("pointercancel", up);
}

/** Keyboard: Left/Right arrows on a focused handle change the width by 16px. */
function keyResize(e, table, th) {
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  e.preventDefault();
  if (!table.classList.contains("col-resized")) freeze(table, entry(table._resizeKey).w);
  const w = Math.max(MIN, th.getBoundingClientRect().width + (e.key === "ArrowRight" ? 16 : -16));
  const diff = w - th.getBoundingClientRect().width;
  th.style.width = `${Math.round(w)}px`;
  table.style.width = `${Math.round(table.getBoundingClientRect().width + diff)}px`;
  fitAbbr(table);
  saveWidths(table);
}

// ------------------------------------------------------------------ picker

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const pickCols = (table) => columns(table).filter((c) => pickable(c.th));

function renderPicker(picker, table) {
  const key = table._resizeKey;
  const cols = pickCols(table);
  const hidden = new Set(entry(key).h || []);
  const shown = cols.filter((c) => !hidden.has(c.name)).length;
  const expanded = open.has(key);
  const btn = picker.querySelector(".col-pick-btn");
  btn.setAttribute("aria-expanded", String(expanded));
  btn.classList.toggle("is-filtered", shown < cols.length);
  btn.querySelector(".col-pick-count").textContent = ""; // v3.7: no count on the button (the tooltip has it)
  btn.title = shown < cols.length ? `Columns: ${shown} of ${cols.length} shown` : "Columns";
  const pills = picker.querySelector(".col-pills");
  pills.hidden = !expanded;
  if (!expanded) { pills.innerHTML = ""; return; }
  pills.innerHTML = cols.map((c) => {
    const on = !hidden.has(c.name);
    return `<button type="button" class="col-pill${on ? " on" : ""}" data-col="${esc(c.name)}" aria-pressed="${on}"${on && shown === 1 ? " disabled" : ""}>${on ? '<i class="fa-solid fa-check" aria-hidden="true"></i>' : ""}<span>${esc(colLabel(c.th))}</span></button>`;
  }).join("") + (shown < cols.length ? `<button type="button" class="col-pill col-pill-all" data-all="1">Show all</button>` : "");
}

function toggleColumn(table, name, all) {
  const key = table._resizeKey;
  const e = entry(key);
  const cols = pickCols(table).map((c) => c.name);
  let h = new Set(e.h || []);
  if (all) h = new Set([...h].filter((n) => !cols.includes(n)));
  else if (h.has(name)) h.delete(name);
  else if (cols.filter((n) => !h.has(n)).length > 1) h.add(name);
  setEntry(key, { ...e, h: [...h] });
  const same = [...document.querySelectorAll("table[data-ck]")].filter((t) => t._resizeKey === key);
  same.forEach(unfreeze);
  updateHideCss();
  same.forEach((t) => { applyWidths(t); if (t._picker) renderPicker(t._picker, t); });
}

const wrapOf = (table) => (table.parentElement?.classList.contains("table-wrap") ? table.parentElement : null);

/** Puts the table's scroll buttons on the picker's row, to save a line. */
function adoptScrollBar(picker, wrap) {
  const bar = wrap?.previousElementSibling;
  if (!bar || !bar.classList.contains("hscroll-bar")) return;
  if (picker.classList.contains("col-picker-inline")) {
    // A picker in a toolbar slot takes the scroll buttons along into the toolbar.
    const slot = picker.parentNode;
    slot.querySelectorAll(":scope > .hscroll-bar").forEach((b) => b.remove());
    slot.insertBefore(bar, picker);
    return;
  }
  picker.querySelectorAll(":scope > .hscroll-bar").forEach((b) => b.remove());
  picker.insertBefore(bar, picker.querySelector(".col-pick-anchor"));
}

/** A table may name a slot elsewhere in its card for the button (data-picker-slot). */
function slotFor(table) {
  const name = table.dataset.pickerSlot;
  if (!name) return null;
  return (table.closest(".card, section, [id]") || document).querySelector(`[data-picker-slot="${name}"]`);
}

function attachPicker(table) {
  if (pickCols(table).length < MIN_PICK) return;
  const wrap = wrapOf(table);
  const slot = slotFor(table);
  let picker;
  let before = wrap || table;
  if (slot) picker = [...slot.querySelectorAll(":scope > .col-picker")].find((p) => p.dataset.key === table._resizeKey);
  else {
    if (before.previousElementSibling?.classList.contains("hscroll-bar")) before = before.previousElementSibling;
    // Reuse the picker left by an earlier render of the same table.
    const prev = before.previousElementSibling;
    if (prev && prev.classList.contains("col-picker") && prev.dataset.key === table._resizeKey) picker = prev;
  }
  if (!picker) {
    picker = document.createElement("div");
    picker.className = `col-picker${slot ? " col-picker-inline" : ""}`;
    picker.dataset.key = table._resizeKey;
    picker.innerHTML = `<span class="col-pick-anchor"><button type="button" class="btn btn-small col-pick-btn" data-icon="none" aria-expanded="false" aria-label="Columns" title="Columns"><i class="fa-solid fa-table-columns" aria-hidden="true"></i><span class="col-pick-count"></span></button><div class="col-pills" role="group" aria-label="Columns shown" hidden></div></span>`;
    if (slot) slot.appendChild(picker); else before.parentNode.insertBefore(picker, before);
  }
  picker._table = table;
  table._picker = picker;
  picker.onclick = (e) => {
    const t = picker._table;
    if (!t) return;
    if (e.target.closest(".col-pick-btn")) {
      const was = open.has(t._resizeKey);
      closePickers();
      if (!was) open.add(t._resizeKey);
      renderPicker(picker, t);
      return;
    }
    const pill = e.target.closest(".col-pill");
    if (pill && !pill.disabled) toggleColumn(t, pill.dataset.col, !!pill.dataset.all);
  };
  adoptScrollBar(picker, wrap);
  renderPicker(picker, table);
}

function closePickers(except = null) {
  if (!open.size) return;
  document.querySelectorAll(".col-picker").forEach((p) => {
    if (p === except || !p._table || !open.has(p._table._resizeKey)) return;
    open.delete(p._table._resizeKey);
    renderPicker(p, p._table);
  });
}

// ------------------------------------------------------------------ setup

export function enhanceTable(table) {
  if (table._resizeReady || table.matches(SKIP)) return;
  const row = headRow(table);
  if (!row || !row.cells.length || !table.tBodies.length) return;
  table._resizeReady = true;
  table._resizeKey = tableKey(table);
  table.dataset.ck = cssId(table._resizeKey);
  [...row.cells].forEach((th) => {
    if (skipCell(th) || th.querySelector(".col-grip")) return;
    th.classList.add("has-grip");
    const grip = document.createElement("span");
    grip.className = "col-grip";
    grip.setAttribute("role", "separator");
    grip.setAttribute("aria-orientation", "vertical");
    grip.setAttribute("aria-label", "Resize column");
    grip.tabIndex = 0;
    grip.title = "Drag to resize · double-click to reset";
    grip.addEventListener("pointerdown", (e) => startDrag(e, table, th));
    grip.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); });
    grip.addEventListener("dblclick", (e) => { e.preventDefault(); e.stopPropagation(); resetWidths(table); });
    grip.addEventListener("keydown", (e) => keyResize(e, table, th));
    th.appendChild(grip);
  });
  attachPicker(table);
  updateHideCss();
  if (entry(table._resizeKey).w) applyWidths(table);
}

function reapplyAll() {
  prefListeners.forEach((fn) => { try { fn(); } catch (err) { console.warn(err); } });
  updateHideCss();
  document.querySelectorAll("table[data-ck]").forEach((t) => {
    applyWidths(t);
    if (t._picker) renderPicker(t._picker, t);
  });
}

function scan(root) {
  if (!(root instanceof Element) && root !== document) return;
  const list = root instanceof Element && root.matches("table") ? [root] : root.querySelectorAll("table");
  let gone = false;
  list.forEach((t) => {
    enhanceTable(t);
    // A table built while hidden (another tab) gets its saved widths once shown.
    if (t._pendingFreeze && t.offsetParent !== null) { t._pendingFreeze = false; freeze(t, entry(t._resizeKey).w); }
    if (t._picker) adoptScrollBar(t._picker, wrapOf(t));
    if (t.classList.contains("col-resized") && t.querySelector(".abbr-fit")) fitAbbr(t);
  });
  // Pickers whose table is gone (the area re-rendered without it) are removed.
  document.querySelectorAll(".col-picker").forEach((p) => { if (!p._table || !p._table.isConnected) { p.remove(); gone = true; } });
  if (gone) updateHideCss();
}

/** Starts watching the page for tables. Safe to call more than once. */
export function initColumnResize() {
  if (window.__colResize) return;
  window.__colResize = true;
  scan(document);
  let queued = false;
  const flush = () => { queued = false; scan(document); };
  new MutationObserver((records) => {
    if (queued) return;
    if (records.some((r) => r.addedNodes.length || r.attributeName === "hidden")) { queued = true; requestAnimationFrame(flush); }
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  onAuthStateChanged(auth, (user) => { loadAccount(user); });
  // Tapping short section codes shows the full names (and back).
  document.addEventListener("click", (e) => {
    const el = e.target.closest?.(".abbr-fit");
    if (el && (el.classList.contains("is-short") || el.classList.contains("show-full"))) el.classList.toggle("show-full");
  });
  // The column list closes when clicking elsewhere or pressing Escape.
  document.addEventListener("click", (e) => { if (!e.target.closest?.(".col-picker")) closePickers(); }, true);
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !open.size) return;
    const p = document.activeElement?.closest?.(".col-picker");
    closePickers();
    p?.querySelector(".col-pick-btn")?.focus();
  });
  // Send unsaved changes straight away when the page is hidden or closed.
  addEventListener("pagehide", saveNow);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") saveNow(); });
}
