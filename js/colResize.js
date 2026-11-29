// Resizable table columns (v3.4). Every table in the dashboard and on the
// record page gets a drag handle on the right edge of each header cell.
// Widths are remembered per table on this device (localStorage) and are
// matched to columns by their header text, so a table that gains or loses a
// column keeps the others. Double-click a handle to reset that table.
//
// Tables re-render often (innerHTML), so a MutationObserver enhances each new
// table and applies the saved widths straight away.

const PREFIX = "ees.cols.";
const MIN = 44;
const SKIP = "table.skel-table, table.no-resize, #printRoot table";

const read = (key) => { try { return JSON.parse(localStorage.getItem(PREFIX + key) || "null") || {}; } catch { return {}; } };
const write = (key, v) => { try { if (Object.keys(v).length) localStorage.setItem(PREFIX + key, JSON.stringify(v)); else localStorage.removeItem(PREFIX + key); } catch { /* storage unavailable: widths last until refresh */ } };

const headRow = (table) => table.tHead?.rows[table.tHead.rows.length - 1] || null;
const colName = (th, i) => (th.dataset.sort || th.textContent.trim().replace(/\s+/g, " ").toLowerCase() || `#${i}`).slice(0, 60);
const skipCell = (th) => th.classList.contains("col-check") || th.classList.contains("sel-col") || !!th.querySelector('input[type="checkbox"]') || th.colSpan > 1;

/** Stable key for a table: its own data-resize, else the page area and table class. */
function tableKey(table) {
  if (table.dataset.resize) return table.dataset.resize;
  const area = table.closest("[id]")?.id || location.pathname.split("/").pop() || "page";
  const cls = [...table.classList].filter((c) => !["compact", "data-table", "col-resized"].includes(c)).sort().join(".") || "table";
  return `${area}:${cls}`;
}

/** Current width, grown to fit content that was spilling over (so nothing gets cut when frozen). */
function natural(table, th, i) {
  let w = th.getBoundingClientRect().width;
  const extra = (el) => el.scrollWidth - el.clientWidth;
  w += Math.max(0, extra(th));
  [...table.tBodies[0].rows].slice(0, 30).forEach((r) => { const c = r.cells[i]; if (c && c.colSpan === 1) w = Math.max(w, c.getBoundingClientRect().width + Math.max(0, extra(c))); });
  return Math.ceil(w);
}

/** Fixes every column at its current (or saved) width, so one can change on its own. */
function freeze(table, saved) {
  const row = headRow(table);
  if (!row) return;
  const ths = [...row.cells];
  const widths = ths.map((th, i) => {
    const w = saved?.[colName(th, i)];
    return w && !skipCell(th) ? w : natural(table, th, i);
  });
  ths.forEach((th, i) => { th.style.width = `${Math.round(widths[i])}px`; });
  table.style.tableLayout = "fixed";
  table.style.width = `${Math.round(widths.reduce((a, b) => a + b, 0))}px`;
  table.style.minWidth = "0";
  table.classList.add("col-resized");
}

function reset(table) {
  write(table._resizeKey, {});
  const row = headRow(table);
  if (row) [...row.cells].forEach((th) => { th.style.width = ""; });
  table.style.tableLayout = table.style.width = table.style.minWidth = "";
  table.classList.remove("col-resized");
}

function save(table) {
  const row = headRow(table);
  if (!row) return;
  const out = { ...read(table._resizeKey) };
  [...row.cells].forEach((th, i) => { if (!skipCell(th) && th.style.width) out[colName(th, i)] = parseInt(th.style.width, 10); });
  write(table._resizeKey, out);
}

function startDrag(e, table, th) {
  e.preventDefault();
  e.stopPropagation();
  if (!table.classList.contains("col-resized")) freeze(table, read(table._resizeKey));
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
  };
  const up = () => {
    handle.removeEventListener("pointermove", move);
    handle.removeEventListener("pointerup", up);
    handle.removeEventListener("pointercancel", up);
    document.body.classList.remove("col-resizing");
    save(table);
  };
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", up);
  handle.addEventListener("pointercancel", up);
}

/** Keyboard: Left/Right arrows on a focused handle change the width by 16px. */
function keyResize(e, table, th) {
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  e.preventDefault();
  if (!table.classList.contains("col-resized")) freeze(table, read(table._resizeKey));
  const w = Math.max(MIN, th.getBoundingClientRect().width + (e.key === "ArrowRight" ? 16 : -16));
  const diff = w - th.getBoundingClientRect().width;
  th.style.width = `${Math.round(w)}px`;
  table.style.width = `${Math.round(table.getBoundingClientRect().width + diff)}px`;
  save(table);
}

export function enhanceTable(table) {
  if (table._resizeReady || table.matches(SKIP)) return;
  const row = headRow(table);
  if (!row || !row.cells.length || !table.tBodies.length) return;
  table._resizeReady = true;
  table._resizeKey = tableKey(table);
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
    grip.addEventListener("dblclick", (e) => { e.preventDefault(); e.stopPropagation(); reset(table); });
    grip.addEventListener("keydown", (e) => keyResize(e, table, th));
    th.appendChild(grip);
  });
  const saved = read(table._resizeKey);
  if (Object.keys(saved).length && table.offsetParent !== null) freeze(table, saved);
  else if (Object.keys(saved).length) table._pendingFreeze = true;
}

function scan(root) {
  if (!(root instanceof Element) && root !== document) return;
  const list = root instanceof Element && root.matches("table") ? [root] : root.querySelectorAll("table");
  list.forEach((t) => {
    enhanceTable(t);
    // A table built while hidden (another tab) gets its saved widths once shown.
    if (t._pendingFreeze && t.offsetParent !== null) { t._pendingFreeze = false; freeze(t, read(t._resizeKey)); }
  });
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
}
