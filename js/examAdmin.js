// Exam settings (v4.0): the staff side of examinations.
//
// One dialog per examination with two clearly separate parts:
//   Examination access  the code students type to START the exam, on/off,
//                       and the time window it can be started in.
//   Result access       a DIFFERENT code students type to SEE their result,
//                       on/off, and Publish / Withhold.
// Who may change what follows the existing permissions (firestore.rules
// check it too): exam access = whoever may edit the quiz; result access =
// whoever may manage its results; the Admin always.
//
// Publishing writes one small document per submitted attempt to
// examResults/{hash} (marks only, never answers). The hash includes the
// result code and the student's personal code (portalKeys, created on the
// Student results portal page), so a student without a personal code cannot
// see their exam result until the Admin gives them one.

import { db, auth, doc, getDoc, getDocs, writeBatch, collection, query, where, serverTimestamp, Timestamp } from "./firebase.js";
import {
  EXAM, isExam, newExamCode, cleanExamCode, codeProblem, examGateId, resultGateId, examResultId, examFromMs, examUntilMs
} from "./examCore.js";
import { attemptKey, loadAnswerKey, buildResultDoc, needsGrading } from "./grading.js";
import { queryAllAttempts } from "./records.js";
import { loadKeys } from "./portalCore.js";
import { quizAccess, openState } from "./permissions.js";
import { teacher, appNotice } from "./teacherState.js";
import { isAdmin, sectionsText, NO_PERMISSION } from "./roles.js";
import { updateStamp } from "./quizCategories.js";
import { logActivity } from "./auth.js";
import { audienceFor } from "./sharing.js";
import { escapeHtml, friendlyError, inputDialog, confirmDialog, pluralize, formatDateTime } from "./utilities.js";

export { EXAM, isExam };

const cfgRef = (id) => doc(db, "examConfig", id);
const batchSize = () => (isAdmin() ? 300 : 10); // teachers' writes are checked one by one against shares

export async function loadExamConfig(quizId) {
  const snap = await getDoc(cfgRef(quizId));
  return snap.exists() ? snap.data() : {};
}

const stampCfg = () => ({ updatedAt: serverTimestamp(), updatedBy: auth.currentUser?.uid || "" });

function listDoc(quiz, cfg, state) {
  return {
    quizId: quiz.id, title: String(quiz.title || quiz.id).slice(0, 120), subject: String(quiz.subject || "").slice(0, 80),
    grade: String(quiz.grade || ""), sections: Array.isArray(quiz.sections) ? quiz.sections.map(String) : [],
    totalMarks: Number(quiz.totalMarks) || 0, state, version: cfg.resultVersion || 1, updatedAt: serverTimestamp()
  };
}

// ------------------------------------------------------- examination code

/** Sets a new examination code (the old one stops at once). New codes start switched on. */
async function setExamCode(quiz, cfg, code) {
  const gate = await examGateId(quiz.id, code);
  const enabled = cfg.examCode ? cfg.examEnabled !== false : true;
  const b = writeBatch(db);
  if (cfg.examGate && cfg.examEnabled !== false && cfg.examGate !== gate) b.delete(doc(db, "examGates", cfg.examGate));
  if (enabled && cfg.examGate !== gate) b.set(doc(db, "examGates", gate), { quizId: quiz.id, at: serverTimestamp() });
  const next = { examCode: code, examGate: gate, examEnabled: enabled };
  b.set(cfgRef(quiz.id), { ...next, ...stampCfg() }, { merge: true });
  await b.commit();
  return { ...cfg, ...next };
}

async function setExamEnabled(quiz, cfg, on) {
  const b = writeBatch(db);
  if (on) b.set(doc(db, "examGates", cfg.examGate), { quizId: quiz.id, at: serverTimestamp() });
  else b.delete(doc(db, "examGates", cfg.examGate));
  b.set(cfgRef(quiz.id), { examEnabled: on, ...stampCfg() }, { merge: true });
  await b.commit();
  return { ...cfg, examEnabled: on };
}

// ----------------------------------------------------------- result code

/**
 * Sets a new result code. The version goes up, so results published with
 * the old code stop opening at once; they are published again when they
 * had been published before.
 */
async function setResultCode(quiz, cfg, code) {
  const gate = await resultGateId(quiz.id, code);
  const enabled = cfg.resultCode ? cfg.resultEnabled !== false : true;
  const version = (cfg.resultVersion || 0) + 1;
  const state = cfg.resultState || "withheld";
  const b = writeBatch(db);
  if (cfg.resultGate && cfg.resultEnabled !== false && cfg.resultGate !== gate) b.delete(doc(db, "resultGates", cfg.resultGate));
  if (enabled && cfg.resultGate !== gate) b.set(doc(db, "resultGates", gate), { quizId: quiz.id, at: serverTimestamp() });
  const next = { resultCode: code, resultGate: gate, resultEnabled: enabled, resultVersion: version, resultState: state };
  if (enabled) b.set(doc(db, "examResultList", quiz.id), listDoc(quiz, next, state));
  b.set(cfgRef(quiz.id), { ...next, ...stampCfg() }, { merge: true });
  await b.commit();
  return { ...cfg, ...next };
}

async function setResultEnabled(quiz, cfg, on) {
  const b = writeBatch(db);
  if (on) {
    b.set(doc(db, "resultGates", cfg.resultGate), { quizId: quiz.id, at: serverTimestamp() });
    b.set(doc(db, "examResultList", quiz.id), listDoc(quiz, cfg, cfg.resultState || "withheld"));
  } else {
    b.delete(doc(db, "resultGates", cfg.resultGate));
    b.delete(doc(db, "examResultList", quiz.id));
  }
  b.set(cfgRef(quiz.id), { resultEnabled: on, ...stampCfg() }, { merge: true });
  await b.commit();
  return { ...cfg, resultEnabled: on };
}

async function setResultState(quiz, cfg, state, extra = {}) {
  const b = writeBatch(db);
  if (cfg.resultEnabled !== false) b.set(doc(db, "examResultList", quiz.id), listDoc(quiz, cfg, state));
  b.set(cfgRef(quiz.id), { resultState: state, ...extra, ...stampCfg() }, { merge: true });
  await b.commit();
  return { ...cfg, resultState: state, ...extra };
}

// ------------------------------------------------------------- publishing

/** The exam's attempts and results this user may read. */
async function loadExamRecords(quiz) {
  const a = quizAccess(quiz);
  if (isAdmin() || (!a.full && a.viewResults)) {
    const [as, rs] = await Promise.all([
      getDocs(query(collection(db, "attempts"), where("quizId", "==", quiz.id))),
      getDocs(query(collection(db, "results"), where("quizId", "==", quiz.id)))
    ]);
    return { items: as.docs.map((d) => ({ id: d.id, ...d.data() })), results: new Map(rs.docs.map((d) => [d.id, { id: d.id, ...d.data() }])) };
  }
  // A teacher's own classes (the rules want one grade and section per query).
  return queryAllAttempts("active", { quizId: quiz.id, ...(quiz.grade ? { grade: quiz.grade } : {}) });
}

/**
 * Writes examResults for every submitted attempt (grading first where
 * needed), removes documents that no longer belong, and returns a report.
 */
async function syncResults(quiz, cfg, onProgress = () => {}) {
  onProgress("Reading submissions…");
  const { items, results } = await loadExamRecords(quiz);
  const attempts = items.filter((x) => !x.previousAttempt && x.status === "submitted");
  let key = null;
  try { key = await loadAnswerKey(quiz.id, { refresh: true }); } catch { key = null; }
  const pass = Number(teacher.settings?.passPercent) || 40;

  // Grade what is not graded yet (or was graded with an older answer key).
  const todo = key ? attempts.filter((x) => x.reviewStatus !== "declined" && needsGrading(x, results.get(x.id), key)) : [];
  for (let i = 0; i < todo.length; i += 2) {
    onProgress(`Grading ${Math.min(i + 2, todo.length)} of ${todo.length}…`);
    const chunk = todo.slice(i, i + 2);
    const b = writeBatch(db);
    const built = [];
    for (const x of chunk) built.push([x,buildResultDoc(x,await attemptKey(x,key),results.get(x.id)?.overrides || {},pass)]);
    built.forEach(([x, data]) => b.set(doc(db, "results", x.id), data));
    try {
      await b.commit();
      built.forEach(([x, data]) => results.set(x.id, { ...data, id: x.id, gradedAt: new Date() }));
    } catch (err) { console.warn("Could not grade some exam attempts", err); }
  }

  onProgress("Reading personal codes…");
  const ids = [...new Set(attempts.map((x) => x.studentId).filter(Boolean))];
  const keys = await loadKeys(ids);
  const docs = new Map();
  const report = { published: 0, noCode: 0, pending: 0, declined: 0 };
  for (const x of attempts) {
    const pk = x.studentId ? keys.get(x.studentId) : null;
    if (!pk?.code) { report.noCode++; continue; }
    const r = results.get(x.id);
    const graded = !!r && (!key || !needsGrading(x, r, key)) && x.reviewStatus !== "declined";
    const status = x.reviewStatus === "declined" ? "declined" : graded ? "graded" : "pending";
    if (status === "pending") report.pending++;
    if (status === "declined") report.declined++;
    const id = await examResultId(quiz.id, x.grade, x.section, x.rollNo, cfg.resultCode, pk.code);
    docs.set(id, {
      quizId: quiz.id, version: cfg.resultVersion || 1, title: String(quiz.title || x.quizTitle || "").slice(0, 120),
      studentName: pk.name || x.studentName || "", grade: String(x.grade), section: String(x.section), rollNo: String(x.rollNo),
      status,
      ...(graded && r.rawMarks!=null ? {rawMarks:r.rawMarks,graceMarks:r.graceMarks,penaltyMarks:r.penaltyMarks} : {}),
      obtained: graded ? Number(r.obtainedMarks) || 0 : null,
      total: graded ? Number(r.totalMarks) || 0 : Number(quiz.totalMarks) || null,
      percentage: graded ? Number(r.percentage) || 0 : null,
      passPercent: graded ? Number(r.passPercent) || null : null,
      passed: graded ? !!r.passed : null,
      submittedAt: x.submittedAt || null, autoSubmitted: !!x.autoSubmitted, updatedAt: serverTimestamp()
    });
    report.published++;
  }

  // Documents published before that no longer belong (old code, new personal code, retake).
  let stale = [];
  try {
    const old = await getDocs(query(collection(db, "examResults"), where("quizId", "==", quiz.id)));
    stale = old.docs.map((d) => d.id).filter((id) => !docs.has(id));
  } catch (err) { console.warn("Could not list older exam results", err); }

  const ops = [...[...docs].map(([id, data]) => ["set", id, data]), ...stale.map((id) => ["del", id])];
  for (let i = 0; i < ops.length; i += batchSize()) {
    onProgress(`Publishing ${Math.min(i + batchSize(), ops.length)} of ${ops.length}…`);
    const b = writeBatch(db);
    ops.slice(i, i + batchSize()).forEach(([op, id, data]) => (op === "set" ? b.set(doc(db, "examResults", id), data) : b.delete(doc(db, "examResults", id))));
    await b.commit();
  }
  return report;
}

function reportText(r) {
  const parts = [`${pluralize(r.published, "result")} ready`];
  if (r.pending) parts.push(`${r.pending} not graded yet`);
  if (r.declined) parts.push(`${r.declined} declined`);
  if (r.noCode) parts.push(`${pluralize(r.noCode, "student")} without a personal code`);
  return parts.join(" · ");
}

// ----------------------------------------------------------------- dialog

const toInput = (msv) => {
  if (!msv) return "";
  const d = new Date(msv);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** Opens Exam settings for one examination. onChanged(quiz) after quiz fields change. */
export async function openExamSettings(quiz, { onChanged = () => {} } = {}) {
  const a = quizAccess(quiz);
  const canExam = isAdmin() || a.keys;
  const canResult = isAdmin() || a.manageResults;
  if (!canExam && !canResult && !a.view) { appNotice(NO_PERMISSION, "error"); return; }

  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.innerHTML = `<div class="modal modal-wide exam-settings" role="dialog" aria-modal="true" aria-labelledby="esTitle">
    <div class="me-head"><h2 id="esTitle">Exam settings</h2><button type="button" class="me-close" data-es="close" aria-label="Close">×</button></div>
    <div data-es="body"><div class="loading"><span class="spinner"></span> Loading…</div></div>
  </div>`;
  document.body.appendChild(backdrop);
  const $ = (k) => backdrop.querySelector(`[data-es="${k}"]`);
  const close = () => { document.removeEventListener("keydown", onKey); backdrop.remove(); };
  const onKey = (e) => { if (e.key === "Escape" && !document.querySelector(".modal-backdrop:not(:has(.exam-settings))")) close(); };
  document.addEventListener("keydown", onKey);
  $("close").addEventListener("click", close);

  let cfg = {};
  let busy = "";
  let lastReport = "";
  try { cfg = await loadExamConfig(quiz.id); } catch (err) {
    $("body").innerHTML = `<p class="notice notice-error">${escapeHtml(err?.code === "permission-denied" ? NO_PERMISSION : friendlyError(err))}</p>`;
    return;
  }

  const log = (action, text) => logActivity(action, text, quiz.id, { visibleTo: audienceFor(quiz), resourceType: "quiz", resourceId: quiz.id, resourceName: quiz.title });

  const codeBox = (kind, code, can) => `
    <div class="es-code${code ? "" : " is-empty"}">
      <code data-es="${kind}Code">${code ? escapeHtml(code) : "No code yet"}</code>
      <div class="es-code-actions">
        ${code ? `<button type="button" class="btn btn-small" data-es-act="copy" data-kind="${kind}" data-icon="copy">Copy</button>` : ""}
        ${can ? `<button type="button" class="btn btn-small" data-es-act="generate" data-kind="${kind}" data-icon="rotate">${code ? "Regenerate" : "Generate"}</button>
        <button type="button" class="btn btn-small" data-es-act="custom" data-kind="${kind}" data-icon="pen">Custom…</button>` : ""}
      </div>
    </div>`;

  const sw = (act, on, can, label) => `<label class="switch switch-sm"><input type="checkbox" data-es-act="${act}"${on ? " checked" : ""}${can ? "" : " disabled"}><span class="switch-track" aria-hidden="true"></span><span class="sr-only">${label}</span></label>`;

  const render = () => {
    const os = openState(quiz, teacher.settings);
    const eligible = `${quiz.grade ? `Grade ${escapeHtml(quiz.grade)}` : "Any grade"} · ${escapeHtml(sectionsText(teacher.settings, quiz.grade, quiz.sections))}`;
    const openText = quiz.archived ? "Archived" : os.open.length ? `Open for ${escapeHtml(os.open.join(", "))}` : "Closed";
    const examOn = !!cfg.examCode && cfg.examEnabled !== false;
    const resOn = !!cfg.resultCode && cfg.resultEnabled !== false;
    const state = cfg.resultState || "withheld";
    $("body").innerHTML = `
      <p class="es-sub"><b>${escapeHtml(quiz.title)}</b><span>${eligible}</span><span class="badge ${os.open.length && !quiz.archived ? "badge-success" : ""}">${openText}</span></p>
      <div class="es-grid">
        <section class="es-part es-exam">
          <h3><i class="fa-solid fa-key" aria-hidden="true"></i>${quiz.assessmentType==="test"?"Test key":"Examination access code"}</h3>
          ${codeBox("exam", cfg.examCode, canExam)}
          <div class="es-row"><span>Code active</span>${cfg.examCode ? sw("examOn", examOn, canExam, "Examination code active") : '<span class="muted small">—</span>'}</div>
          <div class="es-window">
            <div class="field"><label for="esFrom">Available from</label><input type="datetime-local" id="esFrom" value="${toInput(examFromMs(quiz))}"${canExam ? "" : " disabled"}></div>
            <div class="field"><label for="esUntil">Available until</label><input type="datetime-local" id="esUntil" value="${toInput(examUntilMs(quiz))}"${canExam ? "" : " disabled"}></div>
          </div>
          ${canExam ? '<div class="es-row es-row-end"><button type="button" class="btn btn-small" data-es-act="window" data-icon="calendar-check">Save times</button></div>' : ""}
        </section>
        <section class="es-part es-result" ${quiz.assessmentType==="test"?"hidden":""}>
          <h3><i class="fa-solid fa-award" aria-hidden="true"></i>Result access code</h3>
          ${codeBox("result", cfg.resultCode, canResult)}
          <div class="es-row"><span>Result access</span>${cfg.resultCode ? sw("resultOn", resOn, canResult, "Result access on") : '<span class="muted small">—</span>'}</div>
          <div class="es-row"><span>Results</span><span class="badge ${state === "published" ? "badge-success" : "badge-warning"}">${state === "published" ? "Published" : "Withheld"}</span></div>
          ${cfg.publishedAt ? `<div class="es-row small muted"><span>Last updated</span><span>${escapeHtml(formatDateTime(cfg.publishedAt))}</span></div>` : ""}
          ${canResult && cfg.resultCode ? `<div class="es-row es-row-end">
            ${state === "published"
              ? `<button type="button" class="btn btn-small" data-es-act="withhold" data-icon="eye-slash">Withhold</button><button type="button" class="btn btn-small btn-primary" data-es-act="publish" data-icon="rotate">Update results</button>`
              : `<button type="button" class="btn btn-small btn-primary" data-es-act="publish" data-icon="bullhorn">Publish results</button>`}
          </div>` : ""}
          ${lastReport ? `<p class="small muted es-report">${escapeHtml(lastReport)}</p>` : ""}
        </section>
      </div>
      ${busy ? `<p class="es-busy"><span class="spinner"></span> ${escapeHtml(busy)}</p>` : ""}
      <p class="small error-text" data-es="err" hidden></p>`;
    backdrop.querySelectorAll("[data-es-act]").forEach((el) => { if (busy) el.disabled = true; });
  };

  const fail = (err) => {
    console.error(err);
    busy = "";
    render();
    const box = $("err");
    box.textContent = err?.code === "permission-denied" ? NO_PERMISSION : friendlyError(err);
    box.hidden = false;
  };

  const askCustom = async (kind) => {
    const other = kind === "exam" ? cfg.resultCode : cfg.examCode;
    const v = await inputDialog({
      title: kind === "exam" ? "Custom examination access code" : "Custom result access code",
      field: { label: "Code", value: (kind === "exam" ? cfg.examCode : cfg.resultCode) || "", maxLength: 40 },
      okText: "Save code",
      validate: (x) => codeProblem(x) || (other && cleanExamCode(other) === cleanExamCode(x) ? "The examination code and the result code must be different." : "")
    });
    return v ? v.trim().toUpperCase().replace(/\s+/g, "-") : null;
  };

  const run = async (label, fn) => {
    busy = label;
    render();
    try { await fn(); busy = ""; render(); } catch (err) { fail(err); }
  };

  backdrop.addEventListener("click", async (e) => {
    const el = e.target.closest("button[data-es-act]");
    if (!el || busy) return;
    const act = el.dataset.esAct, kind = el.dataset.kind;
    if (act === "copy") {
      const code = kind === "exam" ? cfg.examCode : cfg.resultCode;
      try { await navigator.clipboard.writeText(code); appNotice(`${kind === "exam" ? "Examination" : "Result"} code copied.`, "success"); } catch { /* clipboard blocked */ }
      return;
    }
    if (act === "generate" || act === "custom") {
      const current = kind === "exam" ? cfg.examCode : cfg.resultCode;
      let code;
      if (act === "custom") code = await askCustom(kind);
      else {
        if (current && !(await confirmDialog({
          title: `Regenerate the ${kind === "exam" ? "examination" : "result"} code?`,
          text: "The current code stops working at once.",
          okText: "Regenerate"
        }))) return;
        const other = cleanExamCode(kind === "exam" ? cfg.resultCode : cfg.examCode);
        do code = newExamCode(); while (cleanExamCode(code) === other);
      }
      if (!code) return;
      if (kind === "exam") {
        await run("Saving…", async () => {
          cfg = await setExamCode(quiz, cfg, code);
          log("exam_code", `${current ? "Changed" : "Set"} the examination access code of "${quiz.title}"`);
        });
      } else {
        await run("Saving…", async () => {
          const wasPublished = !!cfg.publishedAt;
          cfg = await setResultCode(quiz, cfg, code);
          log("exam_result_code", `${current ? "Changed" : "Set"} the result access code of "${quiz.title}"`);
          // Results published with the old code are hidden now: publish them again with the new one.
          if (wasPublished) {
            const report = await syncResults(quiz, cfg, (t) => { busy = t; render(); });
            cfg = await setResultState(quiz, cfg, cfg.resultState || "withheld", { publishedAt: Timestamp.now() });
            lastReport = reportText(report);
          }
        });
      }
      return;
    }
    if (act === "window") {
      const from = backdrop.querySelector("#esFrom").value, until = backdrop.querySelector("#esUntil").value;
      const f = from ? new Date(from) : null, u = until ? new Date(until) : null;
      if (f && u && u <= f) { const box = $("err"); box.textContent = "The end must be after the start."; box.hidden = false; return; }
      await run("Saving…", async () => {
        const changes = { examFrom: f ? Timestamp.fromDate(f) : null, examUntil: u ? Timestamp.fromDate(u) : null, ...updateStamp() };
        const b = writeBatch(db);
        b.update(doc(db, "quizzes", quiz.id), changes);
        await b.commit();
        Object.assign(quiz, changes, { updatedAt: new Date() });
        log("exam_window", `Changed when "${quiz.title}" can be started`);
        onChanged(quiz);
      });
      return;
    }
    if (act === "publish") {
      await run("Publishing…", async () => {
        const report = await syncResults(quiz, cfg, (t) => { busy = t; render(); });
        const first = cfg.resultState !== "published";
        cfg = await setResultState(quiz, cfg, "published", { publishedAt: Timestamp.now() });
        lastReport = reportText(report);
        log("exam_results_published", `${first ? "Published" : "Updated"} the results of "${quiz.title}" (${report.published})`);
      });
      return;
    }
    if (act === "withhold") {
      await run("Saving…", async () => {
        cfg = await setResultState(quiz, cfg, "withheld");
        log("exam_results_withheld", `Withheld the results of "${quiz.title}"`);
      });
    }
  });

  backdrop.addEventListener("change", async (e) => {
    const el = e.target.closest("input[data-es-act]");
    if (!el || busy) return;
    const on = el.checked;
    if (el.dataset.esAct === "examOn") {
      await run("Saving…", async () => {
        cfg = await setExamEnabled(quiz, cfg, on);
        log("exam_code", `${on ? "Switched on" : "Revoked"} the examination access code of "${quiz.title}"`);
      });
    } else if (el.dataset.esAct === "resultOn") {
      await run("Saving…", async () => {
        cfg = await setResultEnabled(quiz, cfg, on);
        log("exam_result_code", `${on ? "Switched on" : "Switched off"} result access of "${quiz.title}"`);
      });
    }
  });

  render();
}

/** Queue exam cleanup with the quiz deletion so both succeed or fail together. */
export async function clearExamData(quiz, { keepConfig = false, batch = null } = {}) {
  const cfg = await loadExamConfig(quiz.id);
  if (!cfg.examCode && !cfg.resultCode) return;
  const b = batch || writeBatch(db);
  if (cfg.examGate && cfg.examEnabled !== false) b.delete(doc(db, "examGates", cfg.examGate));
  if (cfg.resultGate && cfg.resultEnabled !== false) b.delete(doc(db, "resultGates", cfg.resultGate));
  b.delete(doc(db, "examResultList", quiz.id));
  if (keepConfig) b.set(cfgRef(quiz.id), { examEnabled: false, resultEnabled: false, ...stampCfg() }, { merge: true });
  else b.delete(cfgRef(quiz.id));
  if (!batch) await b.commit();
}
