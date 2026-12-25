import { pending, loadError } from "./utilities.js";
// Exam results use the studentAccess callable. Credentials stay in memory.

import { applyVerifiedProfile, restorePersonalInput } from "./verifiedProfile.js";
import { loadPortalSettings } from "./portalCore.js";
import { ensureStudentAuth } from "./auth.js";
import { loadResultList, lookupExamResult, cleanExamCode } from "./examCore.js";
import {
  loadSettings, sectionsFor, validateRoll, escapeHtml, friendlyError, showNotice, storage, PROFILE_KEY, formatDateTime, pluralize
} from "./utilities.js";

const $ = (id) => document.getElementById(id);
let settings = null;
let lists = new Map(); // grade -> exams with result access on
let failures = 0;
let waitUntil = 0;

function fillSelect(sel, values, placeholder) {
  sel.innerHTML = `<option value="">${escapeHtml(placeholder)}</option>` + values.map((v) => `<option value="${escapeHtml(v.value)}">${escapeHtml(v.label)}</option>`).join("");
}

function setError(id, msg) {
  $(id).classList.toggle("invalid", !!msg);
  const box = document.querySelector(`[data-error-for="${id}"]`);
  if (box) { box.textContent = msg || ""; box.hidden = !msg; }
}

function showLookupError(msg) {
  $("lookupError").textContent = msg || "";
  $("lookupError").hidden = !msg;
}

function updateSections(selected = "") {
  const g = $("rGrade").value;
  const list = g ? sectionsFor(settings, g) : [];
  fillSelect($("rSection"), list.map((s) => ({ value: s, label: `Section ${s}` })), g ? "Choose section" : "Choose grade first");
  $("rSection").disabled = !g;
  if (list.includes(selected)) $("rSection").value = selected;
  else if (list.length === 1) $("rSection").value = list[0];
  updateExams();
}

async function updateExams(selected = $("rExam").value) {
  const g = $("rGrade").value, s = $("rSection").value;
  const sel = $("rExam");
  $("examEmpty").hidden=true;
  $("examRetry")?.remove();
  if (!g || !s) { fillSelect(sel, [], g ? "Choose section first" : "Choose grade first"); sel.disabled = true; return; }
  sel.disabled = true;
  fillSelect(sel, [], "Loading…");
  const finish = pending($("examEmpty").parentElement);
  try {
    if (!lists.has(g)) lists.set(g, await loadResultList(g));
  } catch (err) {
    console.error(err);
    if ($("rGrade").value !== g || $("rSection").value !== s) return;
    fillSelect(sel, [], "Examinations unavailable");
    const retry = document.createElement("div");
    retry.id = "examRetry";
    $("examEmpty").after(retry);
    loadError(retry, friendlyError(err), updateExams);
    return;
  } finally { finish(); }
  if ($("rGrade").value !== g || $("rSection").value !== s) return;
  const exams = lists.get(g)
    .filter((e) => !e.sections?.length || e.sections.map(String).includes(String(s)))
    .sort((a, b) => String(a.title).localeCompare(String(b.title), undefined, { numeric: true }));
  fillSelect(sel, exams.map((e) => ({ value: e.id, label: e.subject ? `${e.title} · ${e.subject}` : e.title })), exams.length ? "Choose examination" : "No examination results yet");
  sel.disabled = !exams.length;
  $("examEmpty").hidden=!!exams.length;
  if (exams.some((e) => e.id === selected)) sel.value = selected;
  else if (exams.length === 1) sel.value = exams[0].id;
}

async function onSubmit(e) {
  e.preventDefault();
  showLookupError("");
  const g = $("rGrade").value, s = $("rSection").value, quizId = $("rExam").value;
  const { roll, error: rollErr } = validateRoll($("rRoll").value, settings, g, s);
  const errors = {
    rGrade: g ? "" : "Choose your grade.",
    rSection: s ? "" : "Choose your section.",
    rExam: quizId ? "" : "Choose the examination.",
    rRoll: rollErr || "",
    rCode: !$("rCode").required || cleanExamCode($("rCode").value) ? "" : "Enter the result access code.",
    rPersonal: !$("rPersonal").required || cleanExamCode($("rPersonal").value).length === 8 ? "" : "Enter your 8-character personal code."
  };
  Object.entries(errors).forEach(([id, m]) => setError(id, m));
  const bad = Object.keys(errors).find((id) => errors[id]);
  if (bad) { $(bad).focus(); return; }
  const wait = waitUntil - Date.now();
  if (wait > 0) { showLookupError(`Please wait ${Math.ceil(wait / 1000)} seconds and try again.`); return; }

  const btn = $("lookupBtn");
  btn.disabled = true;
  const finish = pending($("formView"), "results");
  btn.textContent = "Checking…";
  try {
    const res = await lookupExamResult(quizId, { grade: g, section: s, roll, resultCode: $("rCode").value, personalCode: $("rPersonal").value });
    const exam = (lists.get(g) || []).find((x) => x.id === quizId);
    if (res.state === "ok") {
      failures = 0;
      renderResult(res.result, exam);
      return;
    }
    if (res.state === "none") restorePersonalInput("rPersonal");
    if (res.state === "badCode" || res.state === "none") {
      failures++;
      // Each wrong try makes the next one wait longer.
      waitUntil = Date.now() + Math.min(60000, failures > 2 ? 2000 * 2 ** (failures - 3) : 0);
    }
    if (res.state === "closed") { lists.delete(g); updateExams(""); }
    showLookupError({
      closed: "Result access for this examination is closed.",
      badCode: "The result access code is not correct for this examination.",
      pending: "Results for this examination have not been published yet. Please check again later.",
      none: "No result was found for these details. Check your roll number and personal code. If you did not take this examination, there is no result."
    }[res.state]);
  } catch (err) {
    console.error(err);
    showLookupError(`Could not check the result. ${friendlyError(err)}`);
  } finally {
    finish();
    btn.disabled = false;
    btn.textContent = "View my result";
  }
}

function renderResult(r, exam) {
  const graded = r.status === "graded";
  const statusPill = graded
    ? (typeof r.passed === "boolean" ? `<span class="pill ${r.passed ? "pill-ok" : "pill-bad"}"><i class="fa-solid ${r.passed ? "fa-circle-check" : "fa-circle-xmark"}" aria-hidden="true"></i>${r.passed ? "Passed" : "Not passed"}</span>` : "")
    : r.status === "declined"
      ? '<span class="pill pill-bad"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>Requires attention · see your teacher</span>'
      : '<span class="pill pill-info"><i class="fa-solid fa-hourglass-half" aria-hidden="true"></i>Submitted · marks not ready yet</span>';
  const facts = [
    ["Name", r.studentName],
    ["Grade", r.grade], ["Section", r.section], ["Roll number", r.rollNo],
    ["Submitted", r.submittedAt ? `${formatDateTime(r.submittedAt)}${r.autoSubmitted ? " (time up)" : ""}` : "—"]
  ];
  $("resultView").innerHTML = `
    <article class="card exam-result">
      <div class="exam-result-head">
        <div>
          <div class="exam-kicker"><i class="fa-solid fa-file-signature" aria-hidden="true"></i>Examination result${exam?.subject ? ` · ${escapeHtml(exam.subject)}` : ""}</div>
          <h1>${escapeHtml(r.title || exam?.title || "")}</h1>
        </div>
        ${statusPill}
      </div>
      ${graded ? `<div class="exam-score">
        <div class="exam-score-main"><b>${escapeHtml(r.obtained)}</b><span>/ ${escapeHtml(r.total)}</span></div>
        <div class="exam-score-side">
          <div><span class="muted small">Percentage</span><b>${escapeHtml(r.percentage)}%</b></div>
          ${r.passPercent ? `<div><span class="muted small">Pass mark</span><b>${escapeHtml(r.passPercent)}%</b></div>` : ""}
          <div><span class="muted small">Total marks</span><b>${escapeHtml(pluralize(r.total, "mark"))}</b></div>
        </div>
        ${r.rawMarks==null?"":`<div class="mark-breakdown"><span>Raw marks <b>${escapeHtml(r.rawMarks)}</b></span><span>Grace <b>+${escapeHtml(r.graceMarks??0)}</b></span><span>Penalty <b>−${escapeHtml(r.penaltyMarks??0)}</b></span></div>`}
      </div>` : ""}
      <dl class="exam-facts">${facts.map(([k, v]) => `<div${k === "Submitted" ? ' class="is-wide"' : ""}><dt>${k}</dt><dd>${escapeHtml(v ?? "—")}</dd></div>`).join("")}</dl>
      <div class="form-actions">
        <button type="button" class="btn" id="anotherBtn" data-icon="arrow-left">Check another result</button>
        <button type="button" class="btn" id="printBtn" data-icon="print">Print</button>
      </div>
    </article>`;
  $("formView").hidden = true;
  $("resultView").hidden = false;
  $("anotherBtn").addEventListener("click", () => {
    $("resultView").hidden = true;
    $("resultView").innerHTML = "";
    $("rCode").value = "";
    $("rPersonal").value = "";
    $("formView").hidden = false;
  });
  $("printBtn").addEventListener("click", () => window.print());
  window.scrollTo({ top: 0 });
}

async function start() {
  try {
    await ensureStudentAuth();
    settings = await loadSettings();
    if ((await loadPortalSettings()).resultOptional) { $("rCode").required=false; $("rCode").closest(".field").hidden=true; }
    fillSelect($("rGrade"), settings.grades.map((g) => ({ value: g, label: `Grade ${g}` })), "Choose grade");
    const p = storage.get(PROFILE_KEY); // grade/section/roll remembered on this device (never a code)
    if (p && settings.grades.includes(p.grade)) { $("rGrade").value = p.grade; $("rRoll").value = p.roll || ""; updateSections(p.section); await applyVerifiedProfile(p,"r","rPersonal"); }
    else updateSections();
    $("loading").hidden = true;
    $("formView").hidden = false;
  } catch (err) {
    console.error(err);
    loadError($("loading"), `Could not open examination results. ${friendlyError(err)}`);
  }
}

$("rGrade").addEventListener("change", () => { setError("rGrade", ""); updateSections(); });
$("rSection").addEventListener("change", () => { setError("rSection", ""); updateExams(); });
$("rExam").addEventListener("change", () => setError("rExam", ""));
["rRoll", "rCode", "rPersonal"].forEach((id) => $(id).addEventListener("input", () => { setError(id, ""); showLookupError(""); }));
$("rShowPersonal").addEventListener("click", () => {
  const show = $("rPersonal").type === "password";
  $("rPersonal").type = show ? "text" : "password";
  $("rShowPersonal").textContent = show ? "Hide" : "Show";
  $("rShowPersonal").setAttribute("aria-pressed", String(show));
});
$("lookupForm").addEventListener("submit", onSubmit);

start();
