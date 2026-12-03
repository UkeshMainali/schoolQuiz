// Firebase initialisation. Every other module imports Firebase from here so
// the SDK version is defined in exactly one place.
//
// The API key below is NOT a secret. Firebase web keys only identify the
// project; the data is protected by Firebase Authentication + Firestore
// Security Rules (see firestore.rules).

import { initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js";
import {
  getAuth, connectAuthEmulator, signInAnonymously, signInWithEmailAndPassword,
  signOut, onAuthStateChanged, sendPasswordResetEmail, createUserWithEmailAndPassword,
  inMemoryPersistence, setPersistence, updatePassword, reauthenticateWithCredential, EmailAuthProvider
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js";
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, memoryLocalCache,
  terminate, clearIndexedDbPersistence, connectFirestoreEmulator,
  doc, getDoc, getDocFromServer, getDocs, setDoc, updateDoc, deleteDoc, collection, query, where,
  orderBy, limit, startAfter, writeBatch, serverTimestamp, Timestamp, documentId,
  getCountFromServer, runTransaction, addDoc, onSnapshot, increment
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyBNtmsFGgq2vdoHjYJmkDgJh0aN_a_TcNM",
  authDomain: "quiz-f4828.firebaseapp.com",
  projectId: "quiz-f4828",
  storageBucket: "quiz-f4828.firebasestorage.app",
  messagingSenderId: "83497826359",
  appId: "1:83497826359:web:e920718ba72edd663fa7b2",
  measurementId: "G-K0P89HKTLX"
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

// Staff pages keep a local copy of what the live listeners have read
// (quizzes, students, tabs...). When the dashboard is opened again, Firestore
// sends only what changed instead of everything (each document read counts
// toward the free daily limit). Student pages keep nothing on the device.
// The copy is deleted when staff sign out (see clearLocalData).
const staffPage = /\/(dashboard|result)(\.html)?$/.test(location.pathname);
function makeDb() {
  if (staffPage) {
    try {
      return initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
    } catch (err) {
      console.warn("Local cache unavailable", err);
    }
  }
  return initializeFirestore(app, { localCache: memoryLocalCache() });
}
export const db = makeDb();

/** Deletes the staff page's local copy (on sign out). The page must reload afterwards. */
export async function clearLocalData() {
  // The student list kept by students.js (v3.6).
  try {
    Object.keys(localStorage).filter((k) => k.startsWith("ees.students.")).forEach((k) => localStorage.removeItem(k));
  } catch { /* storage blocked */ }
  if (!staffPage) return;
  try {
    await terminate(db);
    await clearIndexedDbPersistence(db);
  } catch (err) {
    console.warn("Local cache not cleared", err);
  }
}

// Local testing only: open any page with ?emulator=1 on localhost to use the
// Firebase Emulator Suite instead of the live project. Ignored elsewhere.
const isLocal = ["localhost", "127.0.0.1"].includes(location.hostname);
if (isLocal && new URLSearchParams(location.search).has("emulator")) {
  sessionStorage.setItem("useEmulator", "1");
}
const useEmulator = isLocal && sessionStorage.getItem("useEmulator") === "1";
if (useEmulator) {
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
}

/** Domain of the made-up sign-in emails of teacher accounts (they never receive mail). */
export const STAFF_EMAIL_DOMAIN = `staff.${firebaseConfig.authDomain}`;

/**
 * Creates a Firebase Authentication account WITHOUT signing the Admin out.
 * A second, temporary Firebase app is used for the new account, then removed.
 * Returns the new account's uid.
 */
export async function createAuthAccount(email, password) {
  const temp = initializeApp(firebaseConfig, `account-${Date.now()}`);
  try {
    const tempAuth = getAuth(temp);
    if (useEmulator) connectAuthEmulator(tempAuth, "http://127.0.0.1:9099", { disableWarnings: true });
    await setPersistence(tempAuth, inMemoryPersistence);
    const cred = await createUserWithEmailAndPassword(tempAuth, email, password);
    const uid = cred.user.uid;
    await signOut(tempAuth);
    return uid;
  } finally {
    await deleteApp(temp).catch(() => {});
  }
}

export {
  signInAnonymously, signInWithEmailAndPassword, signOut, onAuthStateChanged,
  sendPasswordResetEmail, updatePassword, reauthenticateWithCredential, EmailAuthProvider, addDoc,
  doc, getDoc, getDocFromServer, getDocs, setDoc, updateDoc, deleteDoc, collection, query, where,
  orderBy, limit, startAfter, writeBatch, serverTimestamp, Timestamp, documentId,
  getCountFromServer, runTransaction, onSnapshot, increment
};
