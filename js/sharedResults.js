// Results of one shared quiz (v3.3), for teachers who were given "View
// results" on a quiz outside their own classes. The Results page lists a
// teacher's own classes; this dialog lists every attempt of one quiz.
// "Manage results" also allows grading those attempts. firestore.rules check
// both permissions on every read and write.

import { db, doc, getDocs, collection, query, where, writeBatch } from "./firebase.js";
import { loadAnswerKey, buildResultDoc, needsGrading } from "./grading.js";
import { quizAccess } from "./permissions.js";
import { nameFor } from "./students.js";
import { teacher, appNotice } from "./teacherState.js";
import { logActivity } from "./auth.js";
import { audienceFor } from "./sharing.js";
import { escapeHtml, friendlyError, pluralize, formatDateTime, toDate } from "./utilities.js";
import { NO_PERMISSION as NO_PERMISSION_TEXT } from "./roles.js";

const PER_BATCH = 10;

export async function openQuizResults(quiz) {
  const access = quizAccess(quiz);
  if (!access.viewResults) { appNotice(NO_PERMISSION_TEXT, "error"); return; }
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.innerHTML = `
    <div class="modal modal-wide shared-results" role="dialog" aria-modal="true" aria-labelledby="srTitle">
      <h2 id="srTitle">Results: ${escapeHtml(quiz.title)}</h2>
      <p class="small muted">Shared with you${access.manageResults ? " (you may grade)" : " (view only)"}. Answer sheets open from the Results page of the class's teacher or the Admin.</p>
      <div data-sr="body"><div class="loading"><span class="spinner"></span> Loading…</div></div>
      <div class="actions"><span data-sr="tools"></span><button type="button" class="btn" data-sr="close">Close</button></div>
    </div>`;
  document.body.appendChild(backdrop);
  const $ = (k) => backdrop.querySelector(`[data-sr="${k}"]`);
  const close = () => { document.removeEventListener("keydown", onKey); backdrop.remove(); };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  $("close").addEventListener("click", close);

  let attempts = [], results = new Map(), key = null;
  const load = async () => {
    const [a, r] = await Promise.all([
      getDocs(query(collection(db, "attempts"), where("quizId", "==", quiz.id))),
      getDocs(query(collection(db, "results"), where("quizId", "==", quiz.id)))
    ]);
    attempts = a.docs.map((d) => ({ id: d.id, ...d.data() })).filter((x) => !x.previousAttempt);
    results = new Map(r.docs.map((d) => [d.id, { id: d.id, ...d.data() }]));
    try { key = await loadAnswerKey(quiz.id); } catch { key = null; }
  };
  const render = () => {
    const pass = Number(quiz.passPercent ?? teacher.settings?.passPercent ?? 40);
    const rows = attempts.slice().sort((x, y) => String(x.grade).localeCompare(String(y.grade), undefined, { numeric: true })
      || String(x.section).localeCompare(String(y.section)) || Number(x.rollNo) - Number(y.rollNo));
    const todo = rows.filter((x) => x.status === "submitted" && needsGrading(x, results.get(x.id), key));
    $("body").innerHTML = rows.length ? `<div class="table-wrap"><table class="data-table compact">
      <thead><tr><th>Student</th><th>Class</th><th class="num">Roll</th><th>Status</th><th class="num">Marks</th><th class="num">%</th><th>Submitted</th></tr></thead>
      <tbody>${rows.map((x) => {
        const res = results.get(x.id);
        const graded = x.status === "submitted" && res && !needsGrading(x, res, key);
        const st = x.status !== "submitted" ? '<span class="badge">In progress</span>'
          : graded ? `<span class="badge ${res.percentage >= pass ? "badge-success" : "badge-warning"}">Graded</span>` : '<span class="badge badge-info">Needs grading</span>';
        return `<tr><td>${escapeHtml(nameFor(x))}</td><td class="nowrap">Grade ${escapeHtml(x.grade)} ${escapeHtml(x.section)}</td><td class="num">${escapeHtml(x.rollNo)}</td>
          <td>${st}${x.reviewStatus === "declined" ? ' <span class="badge badge-muted">Declined</span>' : ""}</td>
          <td class="num">${graded ? `${escapeHtml(res.obtainedMarks)} / ${escapeHtml(res.totalMarks)}` : "—"}</td><td class="num">${graded ? escapeHtml(res.percentage) : "—"}</td>
          <td class="small nowrap">${x.submittedAt ? escapeHtml(formatDateTime(toDate(x.submittedAt))) : "—"}</td></tr>`;
      }).join("")}</tbody></table></div>
      <p class="small muted">${pluralize(rows.length, "attempt")} · ${pluralize(todo.length, "needs", "need")} grading</p>`
      : '<p class="empty">No student has started this quiz yet.</p>';
    $("tools").innerHTML = access.manageResults && todo.length && key ? `<button type="button" class="btn btn-success" data-sr="grade" data-icon="clipboard-check">Grade ${pluralize(todo.length, "attempt")}</button>` : "";
    $("tools").querySelector("[data-sr=grade]")?.addEventListener("click", () => grade(todo));
  };
  const grade = async (todo) => {
    const btn = $("tools").querySelector("[data-sr=grade]");
    if (btn) { btn.disabled = true; btn.textContent = "Grading…"; }
    try {
      const pass = Number(teacher.settings?.passPercent) || 40;
      for (let i = 0; i < todo.length; i += PER_BATCH) {
        const batch = writeBatch(db);
        todo.slice(i, i + PER_BATCH).forEach((a) => batch.set(doc(db, "results", a.id), buildResultDoc(a, key, results.get(a.id)?.overrides || {}, pass)));
        await batch.commit();
      }
      logActivity("results_graded", `Graded ${todo.length} attempts of the shared quiz "${quiz.title}"`, quiz.id, { visibleTo: audienceFor(quiz), resourceType: "quiz", resourceId: quiz.id, resourceName: quiz.title });
      appNotice(`Graded ${pluralize(todo.length, "attempt")} of "${quiz.title}".`, "success");
      await load();
      render();
    } catch (err) {
      console.error(err);
      appNotice(err?.code === "permission-denied" ? NO_PERMISSION_TEXT : friendlyError(err), "error");
      if (btn) { btn.disabled = false; btn.textContent = "Grade"; }
    }
  };
  try { await load(); render(); } catch (err) {
    console.error(err);
    $("body").innerHTML = `<div class="notice notice-error">${escapeHtml(err?.code === "permission-denied" ? NO_PERMISSION_TEXT : friendlyError(err))}</div>`;
  }
}
