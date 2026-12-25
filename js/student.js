import { studentAccess } from "./firebase.js";
import { inputDialog as askCode } from "./utilities.js";
// Student homepage (index.html): remembered details + list of quizzes for
// the student's grade, each with its own completion status.
// v4.0: two areas. "Quizzes" lists normal quizzes (unchanged). "Examinations"
// lists the exams open for the student's class; each needs its examination
// access code first (see examCore.js). "Exam results" is its own page.

import { ensureStudentAuth } from "./auth.js";
import { db, auth, doc, getDoc } from "./firebase.js";
import { isExam, tryExamCode, hasExamPass, examWindowState, examFromMs, examUntilMs, cleanExamCode } from "./examCore.js";
import { loadActiveQuizzes, checkAttempt } from "./submission.js";
import { lookupStudent, registerStudent } from "./students.js";
import {
  loadSettings, sectionsFor, validateRoll, rollLimit, normalizeName, makeAttemptId, escapeHtml,
  friendlyError, showNotice, hideNotice, storage, pending, loadError, formatDateTime, pluralize,
  ACTIVE_KEY, skeleton, PENDING_KEY, PROFILE_KEY, quizOpenFor, quizDuration, durationLabel
} from "./utilities.js";

const $ = (id) => document.getElementById(id);

let settings = null;
let profile = storage.get(PROFILE_KEY);
let quizzes = [];       // normal quizzes
let exams = [];         // examinations open for the student's class
let statuses = new Map();
let view = location.hash === "#exams" ? "exams" : "quizzes";
let examTarget = null;  // the exam whose code is being entered
let examFailures = 0;
let pendingStart = null;


// ------------------------------------------------------------------ profile
// The student types roll number, grade and section. The registered name is
// looked up in the student records and filled in (not editable). A student
// who is not registered yet types their name once and is registered.

let lookup = { state: "idle", key: "", student: null }; // idle | checking | found | new | conflict | error
let lookupTimer = null;

function fillSelect(select, values, placeholder) {
  select.innerHTML = `<option value="">${escapeHtml(placeholder)}</option>` +
    values.map((v) => `<option value="${escapeHtml(v.value)}">${escapeHtml(v.label)}</option>`).join("");
}

function updateSectionOptions(selected = "") {
  const grade = $("grade").value;
  const list = grade ? sectionsFor(settings, grade) : [];
  fillSelect($("section"), list.map((s) => ({ value: s, label: `Section ${s}` })),
    grade ? "Choose section" : "Choose grade first");
  $("section").disabled = !grade;
  if (list.includes(selected)) $("section").value = selected;
  else if (list.length === 1) $("section").value = list[0];
  checkRollLive();
}

/** Shows the allowed range for the chosen section and checks the typed roll number as it changes. */
function checkRollLive() {
  const grade = $("grade").value, section = $("section").value;
  const max = grade && section ? rollLimit(settings, grade, section) : null;
  $("rollHint").textContent = max ? `Grade ${grade}, Section ${section}: roll numbers 1 to ${max}.` : "";
  $("rollHint").hidden = !max;
  const typed = $("rollNo").value.trim();
  setFieldError("rollNo", typed ? validateRoll(typed, settings, grade, section).error : "");
  scheduleLookup();
}

function setFieldError(id, message) {
  $(id).classList.toggle("invalid", !!message);
  const box = document.querySelector(`[data-error-for="${id}"]`);
  if (box) { box.textContent = message || ""; box.hidden = !message; }
}

/** Valid roll + grade + section from the form, or null. */
function formClass() {
  const grade = $("grade").value, section = $("section").value;
  const { roll, error } = validateRoll($("rollNo").value, settings, grade, section);
  if (!grade || !section || error) return null;
  return { grade, section, roll };
}

function scheduleLookup() {
  const c = formClass();
  const key = c ? `${c.grade}_${c.section}_${c.roll}` : "";
  // Same details as the lookup already running: keep it (clearing its timer left it stuck).
  if (key === lookup.key && lookup.state !== "error") return;
  clearTimeout(lookupTimer);
  lookup = { state: c ? "checking" : "idle", key, student: null };
  renderLookup();
  if (c) lookupTimer = setTimeout(() => runLookup(c, key), 350);
}

async function runLookup(c, key) {
  try {
    const res = await lookupStudent(c.grade, c.section, c.roll);
    if (lookup.key !== key) return; // the student changed the form meanwhile
    lookup = { state: res.state, key, student: res.student || null };
  } catch (err) {
    if (lookup.key !== key) return;
    console.error(err);
    lookup = { state: "error", key, student: null, message: friendlyError(err) };
  }
  renderLookup();
}

function renderLookup() {
  const box = $("lookupStatus");
  const nameField = $("nameField");
  const name = $("fullName");
  const btn = $("saveProfileBtn");
  const st = lookup.state;
  box.className = "lookup-status";
  box.hidden = st === "idle";
  nameField.hidden = !(st === "found" || st === "new");
  setFieldError("fullName", "");
  if (st === "checking") {
    box.innerHTML = skeleton("inline");
  } else if (st === "found") {
    box.classList.add("is-found");
    box.innerHTML = '<i class="fa-solid fa-circle-check" aria-hidden="true"></i> We found your record.';
    $("fullNameLabel").textContent = "Your name";
    name.value = lookup.student.name;
    name.readOnly = true;
    name.classList.add("is-locked");
    $("nameHint").textContent = "Not your name? Check your roll number, grade and section. If they are right, ask your teacher to correct it.";
    $("nameHint").hidden = false;
  } else if (st === "new") {
    box.classList.add("is-new");
    box.innerHTML = '<i class="fa-solid fa-user-plus" aria-hidden="true"></i> No record yet for this roll number. Type your full name to register.';
    $("fullNameLabel").textContent = "Full name";
    if (name.readOnly) name.value = profile && !profile.studentId ? profile.name || "" : "";
    name.readOnly = false;
    name.classList.remove("is-locked");
    $("nameHint").hidden = true;
  } else if (st === "conflict") {
    box.classList.add("is-error");
    box.textContent = "These details do not match a student record correctly. Check your roll number, grade and section, or ask your teacher.";
  } else if (st === "error") {
    box.classList.add("is-error");
    loadError(box, "Could not check your record.", checkRollLive);
  }
  btn.disabled = !(st === "found" || st === "new");
  btn.textContent = st === "found" ? "Yes, this is me" : st === "new" ? "Register and see my quizzes" : "Continue";
}

function showProfileForm(editing, message = "") {
  homeVersion++;
  hideNotice($("notice"));
  $("homeView").hidden = true;
  $("profileCard").hidden = false;
  $("profileTitle").textContent = editing ? "Edit my details" : "Find your student record";
  $("profileIntro").textContent = message || "Enter your roll number, grade and section to confirm your name.";
  $("profileIntro").hidden = false;
  $("cancelProfileBtn").hidden = !storage.get(PROFILE_KEY);
  fillSelect($("grade"), settings.grades.map((g) => ({ value: g, label: `Grade ${g}` })), "Choose grade");
  $("rollNo").value = editing && profile ? profile.roll : "";
  $("grade").value = editing && profile && settings.grades.includes(profile.grade) ? profile.grade : (settings.grades.length === 1 ? settings.grades[0] : "");
  $("fullName").value = "";
  $("fullName").readOnly = true;
  lookup = { state: "idle", key: "", student: null };
  ["rollNo", "grade", "section", "fullName"].forEach((id) => setFieldError(id, ""));
  updateSectionOptions(editing && profile ? profile.section : "");
  $("rollNo").focus();
}

let verifying=false, homeVersion=0, switching=false;
async function onSaveProfile(e) {
  e.preventDefault();
  if(verifying)return;
  verifying=true;
  const finish=pending($("profileCard"));
  const form=$("profileForm"),button=$("saveProfileBtn");
  form.setAttribute("aria-busy","true");
  form.inert=true;
  button.disabled=true;
  button.textContent="Verifying…";
  hideNotice($("notice"));
  try{
    await ensureStudentAuth();
    await confirmProfile();
  }catch(error){
    console.error("Student confirmation",error.code,error.message);
    showNotice($("notice"),"Could not confirm your details. "+friendlyError(error),"error");
  }finally{
    finish();
    verifying=false;
    form.inert=false;
    form.removeAttribute("aria-busy");
    if(!$("profileCard").hidden)renderLookup();
  }
}

async function confirmProfile() {
  // Use the latest limits: the teacher may have changed them since the page opened.
  settings = await loadSettings();
  const errors = {
    rollNo: validateRoll($("rollNo").value, settings, $("grade").value, $("section").value).error,
    grade: !$("grade").value ? "Please choose your grade." : "",
    section: !$("section").value ? "Please choose your section." : ""
  };
  Object.entries(errors).forEach(([id, msg]) => setFieldError(id, msg));
  const c = formClass();
  if (!c) { const bad = Object.keys(errors).find((id) => errors[id]); if (bad) $(bad).focus(); return; }
  if (`${c.grade}_${c.section}_${c.roll}` !== lookup.key) { scheduleLookup(); return; }
  const btn = $("saveProfileBtn");
  if (lookup.state === "found") {
    profile = { name: lookup.student.name, studentId: lookup.student.id, roll: c.roll, grade: c.grade, section: c.section };
  } else if (lookup.state === "new") {
    const name = normalizeName($("fullName").value);
    const err = !name ? "Please enter your full name." : name.length < 2 ? "Name is too short." : !/[A-Za-zऀ-ॿ]/.test(name) ? "Please enter your name in letters." : "";
    setFieldError("fullName", err);
    if (err) { $("fullName").focus(); return; }
    btn.disabled = true;
    btn.textContent = "Registering…";
    try {
      const reg = await registerStudent({ name, grade: c.grade, section: c.section, roll: c.roll });
      if (reg.existing) {
        // Someone registered this roll number a moment ago: never join them silently.
        lookup = { state: "found", key: lookup.key, student: { id: reg.id, name: reg.name } };
        renderLookup();
        showNotice($("notice"), "This roll number was just registered. Check the name below: press \"Yes, this is me\" only if it is you.", "warning");
        return;
      }
      profile = { name: reg.name, studentId: reg.id, roll: c.roll, grade: c.grade, section: c.section };
    } catch (err2) {
      console.error(err2);
      showNotice($("notice"), `Could not register. ${friendlyError(err2)}`, "error");
      renderLookup();
      return;
    }
  } else return;
  await showHome({sync:false});
}

/** A saved profile is only valid if its grade and section still exist and its roll number is allowed. */
function profileIsValid(p) {
  return p && p.name && p.roll && settings.grades.includes(p.grade) && sectionsFor(settings, p.grade).includes(p.section)
    && !validateRoll(p.roll, settings, p.grade, p.section).error;
}

/**
 * Checks the saved profile against the student records (one read): picks up
 * a name the Admin corrected, and asks the student to confirm their details
 * if their record changed or they have not registered yet.
 * Returns true when the quiz list can be shown.
 */
async function syncProfile() {
  let res;
  try { res = await lookupStudent(profile.grade, profile.section, profile.roll); } catch (err) { console.warn("Lookup failed; using saved details", err); return true; }
  if (res.state === "found" && (!profile.studentId || profile.studentId === res.student.id)) {
    if (!profile.studentId) {
      showProfileForm(true, "Please confirm your details once.");
      $("cancelProfileBtn").hidden = true;
      return false;
    }
    if (profile.name !== res.student.name) profile.name = res.student.name;
    return true;
  }
  if (res.state === "new" && !profile.studentId) {
    showProfileForm(true, "Please register once: check your details and press Register.");
    $("cancelProfileBtn").hidden = true;
    return false;
  }
  showProfileForm(true, "Your student record has changed. Please enter your details again, or ask your teacher.");
  $("cancelProfileBtn").hidden = true;
  return false;
}

// --------------------------------------------------------------- quiz list

async function showHome({ sync = true } = {}) {
  if (sync && !(await syncProfile())) return;
  let practiceIds = [];
  $("practiceBtn").hidden = true;
  const { grade, section, roll, studentId } = profile;
  try {
    const request = { action: "login", grade, section, roll };
    let response = await studentAccess(request);
    let retry=false;
    while (response.state === "required" || (retry && response.state === "none")) {
      const personalCode = await askCode({ title: retry ? "Check your access code" : "Verify your identity", text: retry ? "That code did not match. Try again or ask your teacher for help." : "Use the personal code from your school to open your quizzes and results.", field: { type: "password", label: "Student access code", maxLength: 40 }, okText: "Continue" });
      if (!personalCode) return showProfileForm(true, "Enter your details to continue.");
      retry=true;
      $("saveProfileBtn").textContent="Verifying…";
      try { response = await studentAccess({ ...request, personalCode }); }
      finally { $("saveProfileBtn").textContent="Continue"; }
    }
    practiceIds = response.practiceIds || [];
    if (response.state !== "ok" || response.studentId !== studentId)
      return showProfileForm(true, response.state === "locked" ? "Too many attempts. Try again in five minutes." : "Check your details and personal code, or contact your school.");
  } catch(error) {
    console.error("Student session",error.code,error.message);
    const message=error.code==="functions/internal"||error.code==="functions/not-found" ?
      "The school sign-in service is unavailable. Try again or contact your school." :
      "Could not verify your session. Check your connection and try again.";
    showProfileForm(true,message);
    showNotice($("notice"),message,"error");
    return;
  }
  storage.set(PROFILE_KEY,profile);
  hideNotice($("notice"));
  const version=++homeVersion;
  $("profileCard").hidden = true;
  $("homeView").hidden = false;
  $("profileName").textContent = profile.name;
  $("profileAvatar").textContent = initials(profile.name);
  $("profileMeta").innerHTML = [["Roll no.", profile.roll], ["Grade", profile.grade], ["Section", profile.section]]
    .map(([k, v]) => `<div><dt>${k}</dt><dd>${escapeHtml(v)}</dd></div>`).join("");
  $("allDone").hidden = true;
  document.querySelector(".list-head").hidden = false;
  $("quizList").innerHTML = $("examList").innerHTML = skeleton("list", { rows: 3 });
  $("practiceBtn").hidden=true;
  applyView();
  $("progressText").textContent = "";
  void loadHomeContent({version,grade,section,roll,practiceIds});
}

async function loadHomeContent({version,grade,section,roll,practiceIds}) {
  try {
    const all = await loadActiveQuizzes(grade,section);
    if(version!==homeVersion)return;
    all.sort((a, b) => String(a.title).localeCompare(String(b.title), undefined, { numeric: true }));
    // One small read per quiz to show its status for this student.
    const results = await Promise.all(all.map((q) =>
      checkAttempt(makeAttemptId(q.id,grade,section,roll)).catch(() => ({ state: "unknown" }))));
    if(version!==homeVersion)return;
    statuses = new Map(all.map((q, i) => [q.id, results[i]]));
    quizzes = all.filter((q) => !isExam(q));
    exams = all.filter(isExam);
    const practice = quizzes.filter(q=>quizOpenFor(q, grade, section) && (q.assessmentType || "normal")==="normal" && (practiceIds==="all" || practiceIds.includes(q.id)));
    $("practiceBtn").hidden = practiceIds!=="all" && !practiceIds.length;
    $("practiceBtn").onclick = async () => {
      if (!practice.length) {
        $("quizzesPane").hidden=$("examsPane").hidden=true;
        $("practiceEmpty").hidden=false;
        document.querySelectorAll(".student-tabs button").forEach(b=>{
          b.classList.toggle("is-active",b.id==="practiceBtn");
          b.setAttribute("aria-pressed",String(b.id==="practiceBtn"));
        });
        return;
      }
      const finish=pending($("homeView"),"list");
      $("practiceBtn").disabled=true;
      let openClassroomPicker;
      try { ({openClassroomPicker}=await import("./classroom.js")); }
      catch { showNotice($("notice"),"Could not open Live Classroom. Please try again.","error");return; }
      finally {finish(); $("practiceBtn").disabled=false;}
      if(version!==homeVersion)return;
      openClassroomPicker(practice, async quiz=>{
        const result = await studentAccess({action:"practice",grade,section,roll,quizId:quiz.id});
        if (result.state !== "ok") throw new Error("Practice unavailable. Sign in again.");
        return result.questions;
      });
    };
    if (!location.hash && !quizzes.length && exams.length) view = "exams";
    renderQuizList();
    renderExamList();
    applyView();
  } catch (err) {
    if(version!==homeVersion)return;
    console.error(err);
    const retry = () => {
      $("quizList").innerHTML=$("examList").innerHTML=skeleton("list",{rows:3});
      void loadHomeContent({version,grade,section,roll,practiceIds});
    };
    for(const id of ["quizList","examList"])loadError($(id),"Could not load available quizzes and exams.",retry);
  }
}

function initials(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "?";
}

/** The completion card: every open quiz is done, or there is no quiz open. */
function showAllDone(kind) {
  const box = $("allDone");
  box.hidden = !kind;
  if (!kind) return;
  const empty = kind === "empty";
  box.classList.toggle("is-empty", empty);
  box.querySelector(".all-done-icon i").className = empty ? "fa-regular fa-calendar" : "fa-solid fa-check";
  $("allDoneTitle").textContent = empty ? "No quizzes open right now" : "All quizzes completed";
  $("allDoneText").textContent = empty
    ? `Nothing is open for Grade ${profile.grade}, Section ${profile.section} yet.`
    : "There are no quizzes left for you right now.";
}

function statusOf(quiz) {
  const s = statuses.get(quiz.id) || { state: "unknown" };
  if (s.state === "mine" && s.attempt.status === "submitted") return { key: "done", label: "Completed", badge: "badge-success", when: s.attempt.submittedAt };
  if (s.state === "mine") return { key: "progress", label: `In progress (${s.attempt.answeredCount || 0}/${s.attempt.questionCount})`, badge: "badge-warning" };
  if (s.state === "taken") return { key: "taken", label: "Started on another device", badge: "badge-danger" };
  if (s.state === "none") return { key: "new", label: "Not started", badge: "" };
  return { key: "unknown", label: "Status unavailable", badge: "" };
}

function renderQuizList() {
  document.querySelector(".list-head").hidden = !quizzes.length;
  const open = quizzes.filter((q) => statusOf(q).key !== "done").length;
  $("quizCount").textContent = open;
  $("quizCount").hidden = !open;
  if (!quizzes.length) {
    $("quizList").innerHTML = "";
    showAllDone("empty");
    return;
  }
  const done = quizzes.filter((q) => statusOf(q).key === "done").length;
  showAllDone(done === quizzes.length ? "done" : "");
  $("progressText").textContent = `${done} of ${pluralize(quizzes.length, "quiz", "quizzes")} completed`;
  $("quizList").innerHTML = quizzes.map((q) => {
    const st = statusOf(q);
    const lessonInfo = q.merged && Array.isArray(q.lessons) && q.lessons.length > 1
      ? `${q.lessons.length} lessons: ${q.lessons.map((l) => l.title).join(", ")}`
      : (q.subject || "");
    let action;
    if (st.key === "done") action = `<span class="small muted">Submitted ${escapeHtml(formatDateTime(st.when))}</span>`;
    else if (st.key === "taken") action = `<span class="small muted">Ask your teacher for help</span>`;
    else action = `<button type="button" class="btn ${st.key === "progress" ? "btn-success" : "btn-primary"}" data-start="${escapeHtml(q.id)}">${st.key === "progress" ? "Continue" : "Start"}</button>`;
    return `
      <article class="quiz-item card${st.key === "done" ? " is-done" : ""}">
        <div class="quiz-item-main">
          <div class="exam-kicker"><i class="fa-solid fa-list-check" aria-hidden="true"></i>${q.assessmentType==="test"?"Test":"Quiz"}${q.testKey?" · Entry key required":""}</div>
          <h2 class="quiz-item-title">${escapeHtml(q.title)}</h2>
          <div class="quiz-item-meta">
            <span>${q.grade ? `Grade ${escapeHtml(q.grade)}` : "All grades"}</span>
            <span>${pluralize(q.questionCount || 0, "question")}</span>
            <span>${q.selection ? "Marks shown before Begin" : pluralize(q.totalMarks || 0, "mark")}</span>
            ${quizDuration(q) ? `<span class="quiz-item-time"><i class="fa-solid fa-stopwatch" aria-hidden="true"></i>${escapeHtml(durationLabel(quizDuration(q)))}</span>` : ""}
          </div>
          ${lessonInfo ? `<div class="small muted">${escapeHtml(lessonInfo)}</div>` : ""}
          ${q.description ? `<div class="student-note small" tabindex="0">${escapeHtml(q.description)}</div>` : ""}
        </div>
        <div class="quiz-item-side">
          <span class="badge ${st.badge}">${escapeHtml(st.label)}</span>
          ${action}
        </div>
      </article>`;
  }).join("");
}

async function onQuizListClick(e) {
  const btn = e.target.closest("[data-start]");
  if (!btn) return;
  const quiz = quizzes.find((q) => q.id === btn.dataset.start);
  if (!quiz) return;
  const attemptId = makeAttemptId(quiz.id, profile.grade, profile.section, profile.roll);
  if (statusOf(quiz).key === "progress") {
    storage.set(ACTIVE_KEY, { attemptId, quizId: quiz.id, quizTitle: quiz.title, studentName: profile.name });
    location.href = "quiz.html";
    return;
  }
  if (quiz.testKey) {
    const code = await askCode({title:"Test access",field:{label:"Test key",type:"password",maxLength:40},okText:"Verify"});
    if (!code) return;
    try {
      const res = await tryExamCode(quiz,examStudent(),code,auth.currentUser.uid);
      if (!res.ok) return showNotice($("notice"),"Check the test key and availability, or wait before trying again.","warning");
    } catch { return showNotice($("notice"),"Could not verify the test key.","error"); }
  }
  pendingStart = quiz;
  $("confirmDetails").innerHTML = [
    ["Quiz", quiz.title], ["Questions", quiz.questionCount],
    ...(quizDuration(quiz) ? [["Time limit", `${durationLabel(quizDuration(quiz), { long: true })} (starts when you press Begin)`]] : []),
    ["Name", profile.name],
    ["Roll number", profile.roll], ["Grade", profile.grade], ["Section", profile.section]
  ].map(([k, v]) => `<dt>${k}</dt><dd>${escapeHtml(v)}</dd>`).join("");
  $("confirmModal").hidden = false;
  $("confirmStart").focus();
}

async function confirmStart() {
  if (!pendingStart) return;
  // Check the roll number again with fresh settings before starting.
  $("confirmStart").disabled = true;
  const finish=pending($("confirmDetails").parentElement);
  try {settings = await loadSettings();}
  finally {finish();$("confirmStart").disabled = false;}
  if(!pendingStart)return;
  if (!profileIsValid(profile)) {
    $("confirmModal").hidden = true;
    pendingStart = null;
    showProfileForm(true);
    $("cancelProfileBtn").hidden = true;
    checkRollLive();
    showNotice($("notice"), "Your details no longer match the school settings. Please check them before starting.", "warning");
    return;
  }
  storage.set(PENDING_KEY, {
    quizId: pendingStart.id,
    student: { name: profile.name, roll: profile.roll, grade: profile.grade, section: profile.section, studentId: profile.studentId || "" }
  });
  storage.remove(ACTIVE_KEY);
  location.href = "quiz.html";
}

// ------------------------------------------------------------ examinations

function applyView() {
  $("practiceEmpty").hidden=true;
  $("practiceBtn").classList.remove("is-active");
  $("practiceBtn").setAttribute("aria-pressed","false");
  document.querySelectorAll(".student-tabs [data-view]").forEach((b) => {
    const on = b.dataset.view === view;
    b.classList.toggle("is-active", on);
    b.setAttribute("aria-pressed", String(on));
  });
  $("quizzesPane").hidden = view !== "quizzes";
  $("examsPane").hidden = view !== "exams";
}

function setView(v) {
  view = v;
  history.replaceState(null, "", v === "exams" ? "#exams" : location.pathname + location.search);
  applyView();
}

const when = (msv) => formatDateTime(new Date(msv));
function availabilityText(q) {
  const from = examFromMs(q), until = examUntilMs(q);
  if (from && until) return `${when(from)} – ${when(until)}`;
  if (from) return `From ${when(from)}`;
  if (until) return `Until ${when(until)}`;
  return "";
}

function examStatus(q) {
  const st = statusOf(q);
  if (st.key === "done") return { ...st, label: "Submitted" };
  if (st.key === "progress" || st.key === "taken") return st;
  const w = examWindowState(q);
  if (w === "upcoming") return { key: "upcoming", label: "Not started yet", badge: "badge-info" };
  if (w === "ended") return { key: "ended", label: "Ended", badge: "badge-muted" };
  return { key: "new", label: "Available", badge: "badge-success" };
}

function renderExamList() {
  const pending = exams.filter((q) => ["new", "progress"].includes(examStatus(q).key)).length;
  $("examCount").textContent = pending;
  $("examCount").hidden = !pending;
  const done = exams.filter((q) => examStatus(q).key === "done").length;
  $("examProgress").textContent = exams.length ? `${done} of ${pluralize(exams.length, "examination")} submitted` : "";
  if (!exams.length) {
    $("examList").innerHTML = `<div class="card all-done is-empty"><span class="all-done-icon" aria-hidden="true"><i class="fa-regular fa-calendar"></i></span>
      <h2>No examinations right now</h2><p class="muted">Nothing is open for Grade ${escapeHtml(profile.grade)}, Section ${escapeHtml(profile.section)}. If you expected an exam, confirm your section and entry time with your teacher.</p></div>`;
    return;
  }
  const rank = { progress: 0, new: 1, upcoming: 2, taken: 3, done: 4, ended: 5, unknown: 6 };
  exams.sort((a, b) => (rank[examStatus(a).key] ?? 6) - (rank[examStatus(b).key] ?? 6));
  $("examList").innerHTML = exams.map((q) => {
    const st = examStatus(q);
    const avail = availabilityText(q);
    let action;
    if (st.key === "done") action = `<span class="small muted">Submitted ${escapeHtml(formatDateTime(st.when))}</span>`;
    else if (st.key === "taken") action = `<span class="small muted">Ask your teacher for help</span>`;
    else if (st.key === "upcoming" || st.key === "ended") action = "";
    else action = `<button type="button" class="btn ${st.key === "progress" ? "btn-success" : "btn-primary"}" data-exam="${escapeHtml(q.id)}" data-icon="none"><i class="fa-solid ${st.key === "progress" ? "fa-arrow-right" : "fa-key"}" aria-hidden="true"></i>${st.key === "progress" ? "Continue" : "Enter"}</button>`;
    return `
      <article class="quiz-item card exam-item${st.key === "done" ? " is-done" : ""}">
        <div class="quiz-item-main">
          <div class="exam-kicker"><i class="fa-solid fa-file-signature" aria-hidden="true"></i>Examination${q.subject ? ` · ${escapeHtml(q.subject)}` : ""}</div>
          <h2 class="quiz-item-title">${escapeHtml(q.title)}</h2>
          <div class="quiz-item-meta">
            <span>${pluralize(q.questionCount || 0, "question")}</span>
            <span>${q.selection ? "Marks shown before Begin" : pluralize(q.totalMarks || 0, "mark")}</span>
            <span class="quiz-item-time"><i class="fa-solid fa-stopwatch" aria-hidden="true"></i>${quizDuration(q) ? escapeHtml(durationLabel(quizDuration(q))) : "No time limit"}</span>
          </div>
          ${q.description ? `<div class="student-note small" tabindex="0">${escapeHtml(q.description)}</div>` : ""}
          ${avail ? `<div class="small muted exam-window"><i class="fa-regular fa-calendar" aria-hidden="true"></i>${escapeHtml(avail)}</div>` : ""}
        </div>
        <div class="quiz-item-side">
          <span class="badge ${st.badge}">${escapeHtml(st.label)}</span>
          ${action}
        </div>
      </article>`;
  }).join("");
}

function examStudent() {
  return { name: profile.name, roll: profile.roll, grade: profile.grade, section: profile.section, studentId: profile.studentId || "" };
}

async function onExamListClick(e) {
  const btn = e.target.closest("[data-exam]");
  if (!btn) return;
  const quiz = exams.find((q) => q.id === btn.dataset.exam);
  if (!quiz) return;
  const st = examStatus(quiz);
  if (st.key === "progress") {
    // Same browser with an accepted code: continue straight away.
    btn.disabled = true;
    const finish=pending(btn.closest(".quiz-item")?.querySelector(".quiz-item-main"));
    let ok;
    try {ok = quiz.entryOptional || await hasExamPass(quiz.id, examStudent(), auth.currentUser?.uid);}
    catch {showNotice($("notice"),"Could not check exam entry. Please try again.","error");return;}
    finally {finish();btn.disabled=false;}
    if (ok) { continueExam(quiz); return; }
  }
  openExamModal(quiz);
  if (quiz.entryOptional) showExamRules(quiz);
}

function openExamModal(quiz) {
  examTarget = quiz;
  $("examModalTitle").textContent = quiz.title;
  $("examDetails").innerHTML = [
    ...(quiz.subject ? [["Subject", quiz.subject]] : []),
    ["Questions", quiz.questionCount], ["Total marks", quiz.totalMarks ?? "—"],
    ["Time limit", quizDuration(quiz) ? durationLabel(quizDuration(quiz), { long: true }) : "None"],
    ["Name", profile.name], ["Roll number", profile.roll], ["Grade", profile.grade], ["Section", profile.section]
  ].map(([k, v]) => `<dt>${k}</dt><dd>${escapeHtml(v)}</dd>`).join("");
  $("examCodeStep").hidden = false;
  $("examStartStep").hidden = true;
  $("examCode").value = "";
  setExamError("");
  $("examVerify").disabled = false;
  $("examModal").hidden = false;
  $("examCode").focus();
}

function closeExamModal() { $("examModal").hidden = true; examTarget = null; }

function setExamError(msg) {
  $("examCodeError").textContent = msg;
  $("examCodeError").hidden = !msg;
  $("examCode").classList.toggle("invalid", !!msg);
}

async function verifyExamCode(e) {
  e.preventDefault();
  const quiz = examTarget;
  if (!quiz || $("examCodeStep").hidden) return;
  const code = $("examCode").value;
  if (!cleanExamCode(code)) { setExamError("Enter the examination access code."); $("examCode").focus(); return; }
  const btn = $("examVerify");
  btn.disabled = true;
  const finish = pending($("examCodeStep"));
  btn.textContent = "Checking…";
  setExamError("");
  try {
    settings = await loadSettings();
    if (!profileIsValid(profile)) { closeExamModal(); showNotice($("notice"), "Your details no longer match the school settings. Please check them.", "warning"); return; }
    const w = examWindowState(quiz);
    if (w !== "open") { setExamError(w === "upcoming" ? "This examination has not started yet." : "This examination has ended."); return; }
    const res = await tryExamCode(quiz, examStudent(), code, auth.currentUser.uid);
    if (!res.ok) {
      examFailures++;
      setExamError(res.reason === "wait"
        ? "Too many tries. Wait one minute, then try again."
        : "This code is not valid for this examination, or the examination is not open for you.");
      // Each wrong code makes the next try wait a little longer.
      await new Promise((r) => setTimeout(r, Math.min(8000, 600 * examFailures)));
      return;
    }
    examFailures = 0;
    const st = examStatus(quiz);
    if (st.key === "progress") { closeExamModal(); continueExam(quiz); return; }
    showExamRules(quiz);
  } catch (err) {
    console.error(err);
    setExamError(`Could not check the code. ${friendlyError(err)}`);
  } finally {
    finish();
    btn.disabled = false;
    btn.textContent = "Verify code";
  }
}

function showExamRules(quiz) {
  const mins = quizDuration(quiz);
  $("examRules").innerHTML = [
    mins ? `The timer (${escapeHtml(durationLabel(mins, { long: true }))}) starts when you press Begin and does not stop.` : "",
    "The examination opens in fullscreen. Do not leave it until you submit.",
    "You can take this examination once. Your answers are saved as you go.",
    "Your details cannot be changed after you start."
  ].filter(Boolean).map((t) => `<li>${t}</li>`).join("");
  $("examCodeStep").hidden = true;
  $("examStartStep").hidden = false;
  $("examStart").focus();
}

function continueExam(quiz) {
  storage.set(ACTIVE_KEY, { attemptId: makeAttemptId(quiz.id, profile.grade, profile.section, profile.roll), quizId: quiz.id, quizTitle: quiz.title, studentName: profile.name, exam: true });
  location.href = "quiz.html";
}

function startExam() {
  const quiz = examTarget;
  if (!quiz) return;
  storage.set(PENDING_KEY, { quizId: quiz.id, exam: true, student: examStudent() });
  storage.remove(ACTIVE_KEY);
  location.href = "quiz.html";
}

// --------------------------------------------------------------------- init

async function init() {
  if($("loading").querySelector(".load-retry"))$("loading").innerHTML=skeleton("portal",{rows:2});
  try {
    await ensureStudentAuth();
    settings = await loadSettings();
    // "Check My Results" shows only while the Admin has the results portal switched on.
    getDoc(doc(db, "settings", "portal")).then((snap) => { $("portalCard").hidden = !(snap.exists() && snap.data().enabled === true); }).catch(() => {});
    if (profileIsValid(profile)) await showHome();
    else {
      const keep = profile;
      profile = keep && keep.name ? keep : null;
      showProfileForm(!!profile);
      if (profile) {
        $("cancelProfileBtn").hidden = true;
        const gradeOk = settings.grades.includes(profile.grade) && sectionsFor(settings, profile.grade).includes(profile.section);
        showNotice($("notice"), gradeOk
          ? "Your roll number is not allowed for your section in the school settings. Please check it, or ask your teacher."
          : "Your grade or section has changed in the school settings. Please check your details.", "warning");
      }
    }
  } catch (err) {
    loadError($("loading"), "Could not load the quiz site.", init);
    return;
  }
  $("loading").hidden=true;
}

$("profileForm").addEventListener("submit", onSaveProfile);
$("grade").addEventListener("change", () => updateSectionOptions());
$("section").addEventListener("change", () => checkRollLive());
$("rollNo").addEventListener("input", () => checkRollLive());
$("cancelProfileBtn").addEventListener("click", () => {
  profile=storage.get(PROFILE_KEY);
  if(profile)showHome();
  else showProfileForm(false);
});
const editDetails = () => { showProfileForm(true); };
const switchStudent = async () => {
  if(switching)return;
  switching=true;
  homeVersion++;
  $("homeView").inert=true;
  try { await studentAccess({action:"logout"}); }
  catch { showNotice($("notice"),"Could not end this session. Reconnect and try again.","error"); return; }
  finally {switching=false;$("homeView").inert=false;}
  quizzes=[];exams=[];statuses.clear();
  for(const id of ['profileName','profileMeta','profileAvatar','quizList','examList'])$(id).replaceChildren();
  $('practiceBtn').onclick=null;
  storage.remove(PROFILE_KEY);
  storage.remove(ACTIVE_KEY);
  storage.remove(PENDING_KEY);
  profile = null;
  showProfileForm(false);
  window.scrollTo({ top: 0 });
};
$("editProfileBtn").addEventListener("click", editDetails);
$("switchStudentBtn").addEventListener("click", switchStudent);
$("allDoneEdit").addEventListener("click", editDetails);
$("allDoneSwitch").addEventListener("click", switchStudent);
$("quizList").addEventListener("click", onQuizListClick);
$("examList").addEventListener("click", onExamListClick);
document.querySelectorAll(".student-tabs [data-view]").forEach((b) => b.addEventListener("click", () => setView(b.dataset.view)));
$("examForm").addEventListener("submit", verifyExamCode);
$("examStart").addEventListener("click", startExam);
document.querySelectorAll("[data-exam-cancel]").forEach((b) => b.addEventListener("click", closeExamModal));
$("examCode").addEventListener("input", () => setExamError(""));
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("examModal").hidden) closeExamModal(); });
$("confirmBack").addEventListener("click", () => { $("confirmModal").hidden = true; pendingStart = null; });
$("confirmStart").addEventListener("click", confirmStart);
$("fullName").addEventListener("input", () => setFieldError("fullName", ""));

init();
