// Live updates for the dashboard: the page updates by itself when students
// submit a quiz, or when someone else grades or reviews a record.
//
// Firestore charges one read per document a listener receives, and the free
// plan allows 50,000 reads a day, so the listeners here are kept small:
//   - the 10 newest SUBMITTED attempts (orderBy submittedAt): a document is
//     read only when a student submits (or a record is reviewed). Progress
//     saves of students still answering are NOT read here (v3.6: that cost
//     one read per save per open dashboard and used up the daily limit
//     during a class test).
//     Teachers need the composite index attempts (grade, section,
//     submittedAt desc) from firestore.indexes.json; without it a count
//     query per class is polled every 90 s instead.
//   - Admin: the single newest result (gradedAt) and the single newest
//     review (reviewedAt), one document each, to notice grading by teachers.
//   - Teachers: one tiny "signal" document per class, live/{grade_section}.
//     Whoever grades, reviews, archives or deletes records of a class
//     touches it (one write per action, not per record).
// "Taking a quiz now" figures are count queries on the Overview (overview.js).
// The views then re-read only what they show (see dashboard.js).
//
// Quizzes, settings, students and requests have their own listeners in
// teacherState.js, students.js and requests.js.

import { db, auth, doc, setDoc, serverTimestamp, collection, query, where, orderBy, limit, onSnapshot, getCountFromServer } from "./firebase.js";
import { session, classPairs } from "./roles.js";

export const live = {
  status: "connecting",  // "connecting" | "live" | "offline"
  lastChangeAt: null
};

const listeners = new Set();
const unsubs = [];
let started = false;
let offlineSources = new Set();

/** fn(event): { type: "records", ids: [attemptId], why } | { type: "status" } */
export function onLive(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit(event) {
  if (event.type === "records") live.lastChangeAt = new Date();
  listeners.forEach((fn) => { try { fn(event); } catch (e) { console.error(e); } });
}

function setOnline(source, fromCache) {
  if (fromCache) offlineSources.add(source); else offlineSources.delete(source);
  const next = offlineSources.size ? "offline" : "live";
  if (next !== live.status) { live.status = next; emit({ type: "status" }); }
}

const me = () => [session.name, session.username, auth.currentUser?.email, auth.currentUser?.uid].filter(Boolean);
const ms = (t) => (t?.toMillis ? t.toMillis() : 0);

/** Starts the listeners once, after the profile is known. */
export function startLive() {
  if (started) return;
  started = true;
  const pairs = classPairs({}); // null for the Admin
  const scopes = pairs === null ? [null] : pairs;
  if (!scopes.length) { live.status = "live"; emit({ type: "status" }); return; }
  scopes.forEach((sc, i) => {
    const classFilters = sc ? [where("grade", "==", sc.grade), where("section", "==", sc.section)] : [];
    watchSubmitted(`sub${i}`, classFilters, sc);
    if (sc) {
      watchSignal(sc);
    } else {
      watchNewest(`res${i}`, "results", classFilters, "gradedAt", (d) => !me().includes(d.gradedBy || ""));
      watchNewest(`rev${i}`, "attempts", classFilters, "reviewedAt", (d) => !me().includes(d.reviewedBy || ""));
    }
  });
}

const signalKey = (grade, section) => `${grade}_${section}`;

/** Teachers: the class's signal document changed (not by me) -> its records changed. */
function watchSignal(sc) {
  let first = true;
  unsubs.push(onSnapshot(doc(db, "live", signalKey(sc.grade, sc.section)), (snap) => {
    if (first) { first = false; return; }
    if (snap.metadata.hasPendingWrites || !snap.exists()) return;
    const d = snap.data();
    if (d.by === auth.currentUser?.uid) return;
    // Unknown ids: the class's records on screen are re-read.
    emit({ type: "records", ids: [`?_${sc.grade}_${sc.section}_?`], why: d.what || "changed" });
  }, (err) => console.warn("Live class updates stopped:", err?.message || err)));
}

/**
 * Tells other open dashboards that records of these classes changed.
 * pairs: [{ grade, section }]. One small write per class; failures are ignored
 * (the change itself is already saved).
 */
export function signalClasses(pairs, what = "changed") {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const keys = new Set((pairs || []).filter((p) => p && p.grade && p.section).map((p) => signalKey(p.grade, p.section)));
  keys.forEach((key) => {
    setDoc(doc(db, "live", key), { at: serverTimestamp(), by: uid, what: String(what).slice(0, 20) })
      .catch((err) => console.info("Live signal not sent", key, err?.code || err));
  });
}

export function stopLive() {
  unsubs.splice(0).forEach((u) => { try { u(); } catch { /* ignore */ } });
  started = false;
}

/** The newest submissions: one read per new submission, not per progress save. */
function watchSubmitted(source, classFilters, sc) {
  let first = true;
  // "> 1970" leaves out attempts still in progress (submittedAt null) without another index.
  const q = query(collection(db, "attempts"), ...classFilters, where("submittedAt", ">", new Date(0)), orderBy("submittedAt", "desc"), limit(10));
  unsubs.push(onSnapshot(q, { includeMetadataChanges: true }, (snap) => {
    setOnline(source, snap.metadata.fromCache);
    if (first) { first = false; return; }
    if (snap.metadata.hasPendingWrites) return;
    const ids = snap.docChanges().filter((ch) => ch.type !== "removed").map((ch) => ch.doc.id);
    if (ids.length) emit({ type: "records", ids, why: "attempt" });
  }, (err) => {
    if (err?.code === "failed-precondition" && sc) {
      console.info(`Index missing for live submissions; checking every 90 s instead. ${err.message}`);
      setOnline(source, false);
      pollSubmitted(sc);
      return;
    }
    console.warn("Live updates (submissions) stopped:", err?.message || err);
    setOnline(source, true);
  }));
}

/** Without the index: one count query per class every 90 s while the page is visible. */
const POLL_MS = 90000;
function pollSubmitted(sc) {
  let last = null;
  const q = query(collection(db, "attempts"), where("grade", "==", sc.grade), where("section", "==", sc.section), where("status", "==", "submitted"));
  const tick = async () => {
    if (document.hidden) return;
    try {
      const n = (await getCountFromServer(q)).data().count;
      if (last !== null && n !== last) emit({ type: "records", ids: [`?_${sc.grade}_${sc.section}_?`], why: "attempt" });
      last = n;
    } catch (err) { console.info("Submission check failed", err?.code || err); }
  };
  tick();
  const id = setInterval(tick, POLL_MS);
  unsubs.push(() => clearInterval(id));
}

/** Listens to the newest document by `field` and reports when a new one (not written by me) arrives. */
function watchNewest(source, col, classFilters, field, notMine) {
  let lastKey = null;
  const q = query(collection(db, col), ...classFilters, orderBy(field, "desc"), limit(1));
  unsubs.push(onSnapshot(q, (snap) => {
    if (snap.metadata.hasPendingWrites) return;
    const d = snap.docs[0];
    const key = d ? `${d.id}|${ms(d.data()[field])}` : "";
    const changed = lastKey !== null && key !== lastKey;
    lastKey = key;
    if (changed && d && notMine(d.data())) emit({ type: "records", ids: [d.id], why: col === "results" ? "graded" : "reviewed" });
  }, (err) => {
    // Teachers without the optional composite index: submissions still update live.
    if (err?.code === "failed-precondition") console.info(`Optional index missing for live ${field} updates. ${err.message}`);
    else console.warn(`Live updates (${field}) stopped:`, err?.message || err);
  }));
}

/** Small "Live" pill: green when connected, grey while reconnecting. */
export function liveBadgeHtml() {
  const on = live.status === "live";
  return `<span class="live-dot ${on ? "on" : ""}" aria-hidden="true"></span>${on ? "Live" : live.status === "offline" ? "Reconnecting…" : "Connecting…"}`;
}

