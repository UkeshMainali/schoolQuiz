import { studentQuizzes } from "./firebase.js";
// Student-side Firestore operations for quiz attempts.
// A student writes only to attempts/{attemptId}; rules lock it after submit.

import {
  db, doc, getDoc, getDocFromServer, updateDoc,
  serverTimestamp
} from "./firebase.js";
import { withTimeout, toDate } from "./utilities.js";

// The backend returns only eligible, answer-free data, including older inline banks.
export function loadActiveQuizzes() { return studentQuizzes({}); }
export async function loadQuiz(id) {
  try { return await studentQuizzes({id}); }
  catch (err) {
    if (err.code === "functions/permission-denied") return null;
    throw err;
  }
}

/**
 * Checks attempts/{attemptId}.
 * Returns { state: "none" } | { state: "mine", attempt } | { state: "taken" }
 * "taken" means someone else (another browser) already started this quiz with
 * the same grade, section and roll number.
 */
export async function checkAttempt(attemptId) {
  try {
    const snap = await getDoc(doc(db, "attempts", attemptId));
    if (!snap.exists()) return { state: "none" };
    return { state: "mine", attempt: { id: snap.id, ...snap.data() } };
  } catch (err) {
    if (err?.code === "permission-denied") return { state: "taken" };
    throw err;
  }
}

export function createAttempt(attemptId, {quiz,order,optionOrder}) {
  return studentQuizzes({id:quiz.id,start:true,attemptId,order,optionOrder});
}

function progressFields(state) {
  return {
    answers: state.answers,
    answeredCount: Object.values(state.answers).filter((v) => String(v ?? "").trim() !== "").length,
    currentIndex: state.currentIndex,
    focusLossCount: state.focusLossCount,
    fullscreenExitCount: state.fullscreenExitCount,
    events: state.events.slice(-200),
    lastSavedAt: serverTimestamp()
  };
}

/** Saves progress (answers + warnings). One write. */
export async function saveProgress(attemptId, state) {
  await withTimeout(updateDoc(doc(db, "attempts", attemptId), progressFields(state)), 15000);
}

/**
 * Starts the timer of a timed attempt: one write that sets timerStartedAt to
 * the SERVER's clock (the rules only accept request.time, once), then one
 * read from the server to learn that time. Returns { startMs, offsetMs }:
 * offsetMs = server clock − this device's clock, so the countdown is right
 * even when the device's clock is wrong.
 */
export async function startTimer(attemptId, state) {
  const ref = doc(db, "attempts", attemptId);
  const t0 = Date.now();
  await withTimeout(updateDoc(ref, { ...progressFields(state), timerStartedAt: serverTimestamp() }), 15000);
  const t1 = Date.now();
  const snap = await withTimeout(getDocFromServer(ref), 10000);
  const data = snap.data() || {};
  const startMs = toDate(data.timerStartedAt)?.getTime();
  const serverNow = toDate(data.lastSavedAt)?.getTime() || startMs;
  return { startMs, offsetMs: serverNow - (t0 + t1) / 2, attempt: data };
}

/**
 * Measures the server clock for an attempt whose timer already runs (after a
 * refresh): touches lastSavedAt only (allowed even after the deadline) and
 * reads it back. Returns { offsetMs, attempt }.
 */
export async function syncClock(attemptId) {
  const ref = doc(db, "attempts", attemptId);
  const t0 = Date.now();
  await withTimeout(updateDoc(ref, { lastSavedAt: serverTimestamp() }), 15000);
  const t1 = Date.now();
  const snap = await withTimeout(getDocFromServer(ref), 10000);
  const data = snap.data() || {};
  const serverNow = toDate(data.lastSavedAt)?.getTime();
  return { offsetMs: serverNow ? serverNow - (t0 + t1) / 2 : 0, attempt: data };
}

/**
 * Final submission in ONE write. If the first try times out but actually
 * reached the server, a retry is denied by the rules (attempt already
 * submitted), so we re-read the attempt to confirm instead of failing.
 *   timeUp: the time limit ran out (unanswered questions are allowed)
 *   keepServerAnswers: submit only the status, with the answers the server
 *     already has (used when answers changed too late to be accepted)
 */
export async function submitAttempt(attemptId, state, { timeUp = false, keepServerAnswers = false } = {}) {
  const ref = doc(db, "attempts", attemptId);
  const fields = keepServerAnswers
    ? { lastSavedAt: serverTimestamp() }
    : progressFields(state);
  try {
    await withTimeout(updateDoc(ref, {
      ...fields,
      status: "submitted",
      submittedAt: serverTimestamp(),
      ...(timeUp ? { autoSubmitted: true } : {})
    }), 20000);
    return { ok: true };
  } catch (err) {
    try {
      // Must ask the server: the local cache would already show our pending write.
      const snap = await withTimeout(getDocFromServer(ref), 10000);
      if (snap.exists() && snap.data().status === "submitted") return { ok: true, alreadySubmitted: true, attempt: snap.data() };
    } catch { /* fall through */ }
    throw err;
  }
}
