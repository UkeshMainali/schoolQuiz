import webConfig from "./webConfig.js";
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
  doc, getDoc, getDocFromServer, getDocs, setDoc as sdkSet, updateDoc, deleteDoc, collection, query, where,
  orderBy, limit, startAfter, writeBatch as sdkBatch, serverTimestamp, Timestamp, documentId,
  getCountFromServer, runTransaction, addDoc, onSnapshot, increment
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";

// Only the dedicated loopback server opts into the real project.
const localSchool = location.origin==="http://127.0.0.1:4174" && webConfig.localSchool===true;
const useEmulator = !localSchool && ["localhost","127.0.0.1","[::1]"].includes(location.hostname);
if(localSchool){
  const note=document.createElement("aside");
  note.setAttribute("role","status");
  note.style.cssText="padding:8px;background:#fff3cb;color:#392900;text-align:center;font:600 14px/1.5 system-ui";
  note.textContent="Live school records · Changes here will be saved to Firebase.";
  document.body.prepend(note);
}
const firebaseConfig = useEmulator ? {projectId:"demo-ees",apiKey:"demo-ees",authDomain:"demo-ees.firebaseapp.com",appId:"demo-ees"} : webConfig;

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

// Staff pages keep a local copy of what the live listeners have read
// (quizzes, students, tabs...). When the dashboard is opened again, Firestore
// sends only what changed instead of everything (each document read counts
// toward the free daily limit). Student pages keep nothing on the device.
// The copy is deleted when staff sign out (see clearLocalData).
const staffPage = /\/(dashboard|result)(\.html)?$/.test(location.pathname);
function makeDb() {
  if (staffPage && !useEmulator && !localSchool) {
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

if (useEmulator) {
  const note=document.createElement("aside");
  note.setAttribute("role","status");
  note.style.cssText="padding:8px 12px;background:#fff3cb;color:#392900;text-align:center;font:600 14px/1.5 system-ui;position:relative;z-index:10";
  note.textContent="Local demo · Sample records only. Use demo accounts. Your school credentials will not work here.";
  if(location.port!=="4173"){
    const link=document.createElement("a");
    link.href="http://127.0.0.1:4173"+location.pathname;
    link.textContent=" Open the demo after running Start-Demo.cmd";
    note.append(link);
  }
  document.body.prepend(note);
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


export const studentAccess = data => invoke("studentAccess",data);
export const studentQuizzes = data => invoke("studentQuizzes",data);
export const quizBank = data => invoke("quizBank",data);
async function invoke(name,data={}) {
  if(!auth.currentUser) throw Object.assign(Error("Sign in first."),{code:"functions/unauthenticated"});
  const token=await auth.currentUser.getIdToken();
  const response=await fetch("/.netlify/functions/ees",{
    method:"POST",cache:"no-store",redirect:"error",credentials:"omit",
    headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},
    body:JSON.stringify({name,data}),signal:AbortSignal.timeout(name==="studentAccess"?20000:70000)
  });
  const body=await response.json().catch(()=>null);
  if(!response.ok || !body || !Object.hasOwn(body,"data"))
    throw Object.assign(Error(body?.message || "School service unavailable."),{code:"functions/"+(body?.error || "internal")});
  return body.data;
}

// History is part of the same atomic commit. Rules independently check both
// score projections, the writer, timestamp, and the unique change identifier.
function score(d) {
  return d ? {raw:d.rawMarks ?? d.obtainedMarks ?? null,grace:d.graceMarks ?? 0,
    penalty:d.penaltyMarks ?? 0,final:d.obtainedMarks ?? null,total:d.totalMarks ?? null,incidents:d.incidents ?? 0} : null;
}
function writeBatch(database) {
  const batch=sdkBatch(database), changes=[];
  const wrapper={
    set(ref,data,...options) {
      if(ref.parent.id==="results") {
        if(options.length)throw Error("Result writes require a complete score.");
        changes.push([ref,data]);
      } else batch.set(ref,data,...options);
      return wrapper;
    },
    delete(ref) {
      if(ref.parent.id==="results")changes.push([ref,null]);
      else batch.delete(ref);
      return wrapper;
    },
    update(...args){batch.update(...args);return wrapper;},
    async commit(){
      await Promise.all(changes.map(async ([ref,data])=>{
        const old=(await getDocFromServer(ref)).data();
        if(!old && !data){batch.delete(ref);return;}
        const path=collection(database,"scoreHistory",ref.id,"changes");
        const event=data ? doc(path) : doc(path,"removed-"+(old.historyId || "legacy"));
        if(data)batch.set(ref,{...data,historyId:event.id});
        else batch.delete(ref);
        batch.set(event,{actor:auth.currentUser.uid,at:serverTimestamp(),quizId:data?.quizId ?? old?.quizId ?? "",
          previous:score(old),current:score(data)});
      }));
      return batch.commit();
    }
  };
  return wrapper;
}
function setDoc(ref,data,...options){
  return ref.parent.id==="results" ? writeBatch(db).set(ref,data,...options).commit() : sdkSet(ref,data,...options);
}

export {
  signInAnonymously, signInWithEmailAndPassword, signOut, onAuthStateChanged,
  sendPasswordResetEmail, updatePassword, reauthenticateWithCredential, EmailAuthProvider, addDoc,
  doc, getDoc, getDocFromServer, getDocs, setDoc, updateDoc, deleteDoc, collection, query, where,
  orderBy, limit, startAfter, writeBatch, serverTimestamp, Timestamp, documentId,
  getCountFromServer, runTransaction, onSnapshot, increment
};
