// Check My Results (my-results.html): a student's own performance summary.
//
// The student types grade, section, roll number and the access code from
// their slip. The page turns these into one document id and reads ONLY that
// document (studentPortal/{id}); see portalCore.js. It never reads attempts,
// results, answer keys or other students, and the rules would refuse it.
// The access code is kept in memory only (never in localStorage).

import { db, doc, getDoc } from "./firebase.js";
import { ensureStudentAuth } from "./auth.js";
import { loadPortalSettings, portalDocId, cleanCode } from "./portalCore.js";
import {
  loadSettings, sectionsFor, validateRoll, rollLimit, escapeHtml, friendlyError, showNotice, storage, PROFILE_KEY, formatDateTime
} from "./utilities.js";

const $ = (id) => document.getElementById(id);
let settings = null;
let failures = 0;

const STATUS = {
  graded: ["Completed and graded", "pill-ok", "circle-check"],
  completed: ["Completed", "pill-ok", "circle-check"],
  pending: ["Submitted · pending grading", "pill-info", "hourglass-half"],
  in_progress: ["Started, not submitted", "pill-warn", "pen"],
  not_attempted: ["Not attempted", "pill-muted", "circle"],
  attention: ["Requires attention", "pill-bad", "triangle-exclamation"]
};

function fillSelect(sel, values, placeholder) {
  sel.innerHTML = `<option value="">${escapeHtml(placeholder)}</option>` + values.map((v) => `<option value="${escapeHtml(v.value)}">${escapeHtml(v.label)}</option>`).join("");
}

function setError(id, msg) {
  $(id).classList.toggle("invalid", !!msg);
  const box = document.querySelector(`[data-error-for="${id}"]`);
  if (box) { box.textContent = msg || ""; box.hidden = !msg; }
}

function updateSections(selected = "") {
  const g = $("pGrade").value;
  const list = g ? sectionsFor(settings, g) : [];
  fillSelect($("pSection"), list.map((s) => ({ value: s, label: `Section ${s}` })), g ? "Choose section" : "Choose grade first");
  $("pSection").disabled = !g;
  if (list.includes(selected)) $("pSection").value = selected;
  else if (list.length === 1) $("pSection").value = list[0];
  rollHint();
}

function rollHint() {
  const g = $("pGrade").value, s = $("pSection").value;
  const max = g && s ? rollLimit(settings, g, s) : null;
  $("pRollHint").textContent = max ? `Roll numbers 1 to ${max}.` : "";
  $("pRollHint").hidden = !max;
}

async function start() {
  try {
    await ensureStudentAuth();
    const [s, portal] = await Promise.all([loadSettings(), loadPortalSettings()]);
    settings = s;
    $("loading").hidden = true;
    if (!portal.enabled) { $("offView").hidden = false; return; }
    fillSelect($("pGrade"), settings.grades.map((g) => ({ value: g, label: `Grade ${g}` })), "Choose grade");
    const p = storage.get(PROFILE_KEY); // grade/section/roll remembered by the quiz page (never the code)
    if (p && settings.grades.includes(p.grade)) { $("pGrade").value = p.grade; updateSections(p.section); $("pRoll").value = p.roll || ""; }
    else updateSections();
    $("formView").hidden = false;
  } catch (err) {
    console.error(err);
    $("loading").hidden = true;
    showNotice($("notice"), `Could not open Check My Results. ${friendlyError(err)}`, "error");
  }
}

$("pGrade").addEventListener("change", () => { setError("pGrade", ""); updateSections(); });
$("pSection").addEventListener("change", () => { setError("pSection", ""); rollHint(); });
$("pRoll").addEventListener("input", () => setError("pRoll", ""));
$("pCode").addEventListener("input", () => setError("pCode", ""));
$("pShowCode").addEventListener("click", () => {
  const show = $("pCode").type === "password";
  $("pCode").type = show ? "text" : "password";
  $("pShowCode").textContent = show ? "Hide" : "Show";
  $("pShowCode").setAttribute("aria-pressed", String(show));
});

$("lookupForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const grade = $("pGrade").value, section = $("pSection").value;
  const { roll, error } = validateRoll($("pRoll").value, settings, grade, section);
  const code = cleanCode($("pCode").value);
  setError("pGrade", grade ? "" : "Choose your grade.");
  setError("pSection", section ? "" : "Choose your section.");
  setError("pRoll", grade && section ? error : ($("pRoll").value.trim() ? "" : "Enter your roll number."));
  setError("pCode", code.length === 8 ? "" : code ? "The access code has 8 letters and numbers." : "Enter the access code from your slip.");
  if (!grade || !section || error || code.length !== 8) return;
  const btn = $("lookupBtn");
  btn.disabled = true;
  btn.textContent = "Checking…";
  $("lookupError").hidden = true;
  try {
    // A short wait after wrong attempts makes guessing slower.
    if (failures) await new Promise((r) => setTimeout(r, Math.min(8000, 1000 * 2 ** (failures - 1))));
    const id = await portalDocId(grade, section, roll, code);
    let snap = null;
    try { snap = await getDoc(doc(db, "studentPortal", id)); } catch (err) { if (err?.code !== "permission-denied") throw err; }
    if (!snap || !snap.exists()) {
      failures++;
      // Disabled meanwhile?
      const portal = await loadPortalSettings().catch(() => null);
      if (portal && !portal.enabled) { $("formView").hidden = true; $("offView").hidden = false; return; }
      $("lookupError").innerHTML = "We could not find results for these details. Check your grade, section, roll number and access code. <span class=\"small\">If they are correct, your results may be being updated: try again in a few minutes, or ask your teacher.</span>";
      $("lookupError").hidden = false;
      return;
    }
    failures = 0;
    $("pCode").value = "";
    render(snap.data());
  } catch (err) {
    console.error(err);
    $("lookupError").textContent = `Something went wrong. ${friendlyError(err)}`;
    $("lookupError").hidden = false;
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-magnifying-glass-chart" aria-hidden="true"></i> Check My Results';
  }
});

const has = (v) => v !== undefined && v !== null;

function ring(percent, label) {
  const p = Math.max(0, Math.min(100, Number(percent) || 0));
  return `<div class="ring" style="--p:${p}" role="img" aria-label="${escapeHtml(label)}: ${p}%"><span>${has(percent) ? `${p}%` : "—"}</span></div>`;
}

function render(d) {
  const st = d.stats || {};
  const show = d.show || {};
  const s = d.student || {};
  const items = Array.isArray(d.items) ? d.items : [];
  const first = s.name ? String(s.name).split(" ")[0] : "";
  const cards = [];
  if (has(st.completion)) cards.push(`<div class="pcard pcard-ring">${ring(st.completion, "Completion")}<div><div class="pcard-label">Completed</div><div class="pcard-value">${has(st.completed) && has(st.assigned) ? `${st.completed} of ${st.assigned}` : `${st.completion}%`}</div><div class="pcard-sub">assessments</div></div></div>`);
  if (has(st.overall)) cards.push(`<div class="pcard pcard-ring pcard-blue">${ring(st.overall, "Overall percentage")}<div><div class="pcard-label">Overall</div><div class="pcard-value">${st.overall}%</div><div class="pcard-sub">${has(st.obtained) ? `${st.obtained}${has(st.gradedPossible) ? ` of ${st.gradedPossible}` : ""} marks in graded work` : "of graded work"}</div></div></div>`);
  else if (has(st.possible)) cards.push(`<div class="pcard"><div class="pcard-label">Total possible marks</div><div class="pcard-value">${st.possible}</div></div>`);
  const mini = [
    has(st.assigned) && ["list-check", "Assigned", st.assigned],
    has(st.completed) && ["circle-check", "Completed", st.completed],
    has(st.remaining) && ["clock", "Remaining", st.remaining],
    has(st.pending) && ["hourglass-half", "Pending grading", st.pending]
  ].filter(Boolean);
  const list = items.length ? `<ul class="assess-list">${items.map((i) => {
    const [label, cls, icon] = STATUS[i.status] || [];
    const pct = has(i.percent) ? i.percent : null;
    return `<li class="assess-item">
      <div class="assess-main">
        <div class="assess-title">${escapeHtml(i.title)}</div>
        <div class="assess-meta">${i.category ? `<span class="assess-cat">${escapeHtml(i.category)}</span>` : ""}${show.scores && Number(i.maxMarks) > 0 ? `<span>Out of ${escapeHtml(i.maxMarks)} marks</span>` : ""}</div>
        ${pct !== null ? `<div class="assess-bar" aria-hidden="true"><span style="width:${Math.max(2, Math.min(100, pct))}%"></span></div>` : ""}
      </div>
      <div class="assess-side">
        ${has(i.obtained) ? `<div class="assess-score">${escapeHtml(i.obtained)}<span>/${escapeHtml(i.maxMarks)}</span></div><div class="assess-pct">${escapeHtml(pct)}%</div>` : ""}
        ${label ? `<span class="pill ${cls}"><i class="fa-solid fa-${icon}" aria-hidden="true"></i>${escapeHtml(label)}</span>` : ""}
      </div></li>`;
  }).join("")}</ul>` : '<div class="portal-empty"><i class="fa-regular fa-folder-open" aria-hidden="true"></i><p>No results to show yet. When your teacher releases results, they appear here.</p></div>';
  const trend = Array.isArray(d.trend) && d.trend.length >= 2 && show.charts ? `<div class="card portal-section"><h2>How you are doing</h2>
    <div class="trend" role="img" aria-label="Percentage in each graded assessment">${d.trend.map((t) => `<div class="trend-col" title="${escapeHtml(t.title)}: ${t.percent}%"><span class="trend-val">${Math.round(t.percent)}</span><span class="trend-bar" style="height:${Math.max(3, t.percent)}%"></span><span class="trend-label">${escapeHtml(t.title)}</span></div>`).join("")}</div></div>` : "";
  $("formView").hidden = true;
  $("resultView").hidden = false;
  $("resultView").innerHTML = `
    <div class="card portal-hello">
      <div class="portal-avatar" aria-hidden="true">${escapeHtml((s.name || "?").split(/\s+/).slice(0, 2).map((w) => w.charAt(0)).join("").toUpperCase() || "★")}</div>
      <div class="portal-who">
        <h1>${s.name ? `Hi, ${escapeHtml(first)}!` : "Your results"}</h1>
        <div class="muted">${s.name ? `${escapeHtml(s.name)} · ` : ""}Grade ${escapeHtml(s.grade)} · Section ${escapeHtml(s.section)} · Roll ${escapeHtml(s.rollNo)}</div>
      </div>
      <button type="button" class="btn" id="doneBtn" data-icon="right-from-bracket">Done</button>
    </div>
    ${cards.length ? `<div class="pcards">${cards.join("")}</div>` : ""}
    ${mini.length ? `<div class="pminis">${mini.map(([icon, label, v]) => `<div class="pmini"><i class="fa-solid fa-${icon}" aria-hidden="true"></i><span class="pmini-v">${escapeHtml(v)}</span><span class="pmini-l">${label}</span></div>`).join("")}</div>` : ""}
    ${has(st.completion) ? `<div class="card portal-section"><div class="progress-head"><span>Assessment completion</span><b>${st.completion}%</b></div><div class="progress-big"><span style="width:${Math.min(100, st.completion)}%"></span></div></div>` : ""}
    ${trend}
    <div class="card portal-section"><h2>Your assessments</h2>${list}</div>
    <p class="small muted portal-updated">Updated ${escapeHtml(formatDateTime(d.updatedAt))}. Ask your teacher if something looks wrong.</p>`;
  $("doneBtn").addEventListener("click", () => {
    $("resultView").innerHTML = "";
    $("resultView").hidden = true;
    $("formView").hidden = false;
    window.scrollTo(0, 0);
  });
  window.scrollTo(0, 0);
}

start();
