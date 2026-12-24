const { initializeApp, cert, getApps } = require("firebase-admin/app");
const { getFirestore, Timestamp } = require("firebase-admin/firestore");
class HttpsError extends Error {
  constructor(code,message){super(message);this.code=code;}
}
const { createHash } = require("node:crypto");
if (process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  if(process.env.NETLIFY==="true" || process.env.GCLOUD_PROJECT!=="demo-ees" ||
     !/^127\.0\.0\.1:(8080|8189)$/.test(process.env.FIRESTORE_EMULATOR_HOST) ||
     (process.env.FIREBASE_AUTH_EMULATOR_HOST && process.env.FIREBASE_AUTH_EMULATOR_HOST!=="127.0.0.1:9099"))
    throw Error("Invalid emulator configuration");
  if(!getApps().length)initializeApp({projectId:"demo-ees"});
} else if (require.main?.filename===require("node:path").join(__dirname,"school.cjs") && !process.env.NETLIFY) {
  if(getApps()[0]?.options.projectId!=="quiz-f4828")throw Error("School project mismatch");
} else {
  const account=JSON.parse(process.env.EES_SERVICE_ACCOUNT || "{}");
  if(!account.project_id || account.project_id!==process.env.EES_PROJECT_ID ||
     (account.project_id==="quiz-f4828" && process.env.EES_RELEASE!=="production"))throw Error("Missing or incorrect school service credentials");
  initializeApp({projectId:account.project_id,credential:cert(account)});
}
const db = getFirestore();
const hash = value => createHash("sha256").update(value).digest("hex");
const clean = s => typeof s === "string" && s.length <= 80 ? s.toUpperCase().replace(/[^A-Z0-9]/g, "") : "";
const matches = (d, g, s, r) => d && d.grade === g && d.section === s && d.rollNo === r;
const denied = {state:"none"};

exports.studentAccess = {run: async ({auth, data}) => {
  if (!auth) throw new HttpsError("unauthenticated", "Sign in first.");
  if (data?.action === "logout") { await db.doc("studentSessions/"+auth.uid).delete(); return {state:"ok"}; }
  const { action, grade:g, section:s, roll:r, quizId:q, personalCode, resultCode } = data || {};
  if (!["login","summary","exam","practice","identity"].includes(action) ||
      ![g,s].every(v => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9 -]{0,29}$/.test(v)) ||
      typeof r !== "string" || !/^[1-9][0-9]{0,5}$/.test(r) ||
      (["exam","practice"].includes(action) && (typeof q !== "string" || !/^[^/]{1,200}$/.test(q) || /^\.{1,2}$/.test(q))))
    throw new HttpsError("invalid-argument","Check student details.");
  const uid = auth.uid, identity = [g,s,r].join("_");
  return db.runTransaction(async tx => {
    const now = Date.now();
    const get = async path => (await tx.get(db.doc(path))).data();
    const rate = db.doc("studentLimits/" + hash(identity));
    const counter = (await tx.get(rate)).data();
    const failures = counter?.until.toMillis() > now ? counter.count : 0;
    const fail = () => {
      tx.set(rate,{count:failures+1,until:failures ? counter.until : Timestamp.fromMillis(now+300000)});
      return denied;
    };
    const index = await get("studentIndex/"+identity);
    if (!index?.studentId) return denied;
    const studentId = index.studentId;
    const policy = await get("settings/portal") || {};
    const key = await get("portalKeys/"+studentId);
    const session = await get("studentSessions/"+uid);
    const version = policy.version || 1;
    const required = policy.login?.[g+"_"+s] ?? policy.login?.[g] ?? policy.login?.all ?? false;
    const usable = key?.issuedAt && !key.disabled && (!key.expiresAt || key.expiresAt.toMillis()>now);
    const verified = usable && matches(session,g,s,r) && session.studentId === studentId &&
      session.version === version && session.expiresAt.toMillis()>now && session.issuedAt?.isEqual(key.issuedAt);
    if (action==="identity") return {state:verified ? "verified" : "required"};
    const proof = usable && clean(personalCode) && clean(personalCode) === clean(key.code);
    const practice = policy.practice || {};
    const allowed = practice.enabled && practice.classes?.includes(g+"_"+s);
    const practiceIds = allowed ? (practice.all ? "all" : practice.ids || []) : [];
    if (action === "practice") {
      if (!matches(session,g,s,r) || session.studentId !== studentId || session.version !== version ||
          session.expiresAt.toMillis() <= now || (required && !verified) ||
          (practiceIds !== "all" && !practiceIds.includes(q))) return denied;
      const quiz = await get("quizzes/"+q);
      if (!quiz?.active || quiz.archived || (quiz.assessmentType || "normal") !== "normal" ||
          (quiz.grade && quiz.grade !== g) || (quiz.sections?.length && !quiz.sections.includes(s)) ||
          (Array.isArray(quiz.openSections) && !quiz.openSections.includes(s))) return denied;
      const keyDoc = await get("answerKeys/"+q);
      const content = await get("quizContent/"+q);
      const images = new Map((content?.questions || []).map(item=>[item.id,item.image || ""]));
      if (!keyDoc?.questions?.length) return denied;
      const selected=await selectedQuestions(tx,q+"_"+identity,studentId,quiz,keyDoc.questions);
      return {state:"ok",questions:selected.map(item=>({...item,image:images.get(item.id)||""}))};
    }
    if (action === "login" && required && !verified && !personalCode) return {state:failures>=5?"locked":"required"};
    if (failures >= 5 && !(action === "login" && (verified || !required))) return {state:"locked"};
    if ((action !== "login" || required) && !verified && !proof) return fail();
    if (action === "login") {
      if (verified) return {state:"ok",studentId,practiceIds};
      tx.set(db.doc("studentSessions/"+uid),{studentId,grade:g,section:s,rollNo:r,version,
        issuedAt:proof ? key.issuedAt : null, expiresAt:Timestamp.fromMillis(now+4*3600000)});
      return {state:"ok",studentId,practiceIds};
    }
    // Results always require a personal credential, even in classes with optional login.
    if (personalCode ? !proof : !verified) return fail();
    if (action === "summary") {
      if (!policy.enabled) return denied;
      const id = hash(["ees-portal",g,s,r,clean(key.code)].join("|"));
      const summary = await get("studentPortal/"+id);
      if (!matches(summary,g,s,r) || summary.version !== version) return denied;
      return {state:"ok",summary:{...summary,updatedAt:summary.updatedAt?.toMillis() || null}};
    }
    const cfg = await get("examConfig/"+q);
    const list = await get("examResultList/"+q);
    if (!cfg?.resultEnabled || !list) return {state:"closed"};
    if (!cfg.resultCode || (!policy.resultOptional && (!clean(resultCode) || clean(cfg.resultCode) !== clean(resultCode))) ||
        (clean(resultCode) && clean(cfg.examCode) === clean(resultCode))) return fail();
    if (list.state !== "published" || cfg.resultState !== "published" || cfg.resultVersion !== list.version)
      return {state:"pending"};
    const attempt = await get("attempts/"+q+"_"+identity);
    if (!matches(attempt,g,s,r) || attempt.studentId !== studentId || attempt.status !== "submitted" ||
        attempt.quizId !== q || !attempt.submittedAt) return denied;
    const rid = hash(["ees-exam-result",q,g,s,r,clean(cfg.resultCode),clean(key.code)].join("|"));
    const result = await get("examResults/"+rid);
    if (!matches(result,g,s,r) || result.quizId !== q || result.version !== list.version ||
        !attempt.submittedAt.isEqual(result.submittedAt)) return denied;
    return {state:"ok",result:{...result,submittedAt:result.submittedAt.toMillis(),updatedAt:null}};
  });
}};

exports.quizBank = {run: async ({auth,data}) => {
  const {id,action} = data || {};
  if (!auth || typeof id !== "string" || !/^[^/]{1,300}$/.test(id) ||
      !["exportJson","exportExcel","exportPdf","merge"].includes(action))
    throw new HttpsError("invalid-argument","Invalid quiz request.");
  return db.runTransaction(async tx => {
    const load = async path => (await tx.get(db.doc(path))).data();
    const staff = await load("teachers/"+auth.uid);
    const q = await load("quizzes/"+id);
    if (!q || !staff || (staff.status || "active") !== "active")
      throw new HttpsError("permission-denied","Access denied.");
    const tid = staff.teacherId || auth.uid;
    const tab = staff.role!=="admin" && q.ownerId!==tid && !q.shares?.[tid] && typeof q.categoryId==="string" && q.categoryId && !q.categoryId.includes("/") ? await load("tabs/"+q.categoryId) : null;
    const grant = q.shares?.[tid] ?? tab?.shares?.[tid];
    const owner = q.ownerId === tid;
    if (staff.role !== "admin" && !(staff.role === "teacher" &&
        (owner || (grant?.view === true && grant[action] === true))))
      throw new HttpsError("permission-denied","This quiz has not been shared for this action.");
    const stored=await load("answerKeys/"+id);
    const key=stored?.questions ? stored : Array.isArray(q.questions) ? {questions:q.questions} : null;
    const content = q.questions || (await load("quizContent/"+id))?.questions;
    if (!Array.isArray(key?.questions) || !key.questions.length || !Array.isArray(content) || key.questions.length !== content.length || [...content,...key.questions].some(item=>!item?.id))
      throw new HttpsError("failed-precondition","Incomplete question bank.");
    const byId = new Map(key.questions.map(item=>[item.id,item]));
    const questions = content.map(item=>{
      if (!byId.has(item.id)) throw new HttpsError("failed-precondition","Question and answer IDs differ.");
      return {...item,...byId.get(item.id),text:item.text || item.question || "",question:item.text || item.question || ""};
    });
    return {lessonId:id,title:q.title,grade:q.grade || "",subject:q.subject || "",description:q.description || "",
      version:q.version || "1",passPercent:q.passPercent ?? null,durationMin:q.durationMin || 0,
      sections:q.sections || [],assessmentType:q.assessmentType || "normal",questions,
      selection:q.selection || null,shuffleQuestions:q.shuffleQuestions!==false,shuffleOptions:q.shuffleOptions!==false,
      minTimeMin:q.minTimeMin || 0,minQuestionSec:q.minQuestionSec || 0,markPolicy:q.markPolicy || null,
      sourceQuizIds:q.sourceQuizIds || [],testKey:!!q.testKey,merged:!!q.merged,lessons:q.lessons||[]};
  });
}};

const { randomInt } = require("node:crypto");
const metadata = ["title","subject","description","grade","sections","openSections","active","archived",
  "assessmentType","questionCount","totalMarks","durationMin","minTimeMin","minQuestionSec","merged",
  "shuffleQuestions","shuffleOptions","markPolicy","testKey","selection"];
function studentMeta(id,q,policy) {
  const out = Object.fromEntries(metadata.filter(k=>q[k]!==undefined).map(k=>[k,q[k]]));
  if (q.selection) { out.questionCount=q.selection.count; out.totalMarks=null; }
  return {...out,id,entryOptional:policy.entryOptional===true,examFrom:q.examFrom?.toMillis() || null,examUntil:q.examUntil?.toMillis() || null,
    testKey:q.assessmentType==="test" && (policy.requireTestKeys || !!q.testKey)};
}
function permits(q,s) {
  return q?.active && !q.archived && (!q.grade || q.grade===s.grade) &&
    (!q.sections?.length || q.sections.includes(s.section)) &&
    (!Array.isArray(q.openSections) || q.openSections.includes(s.section));
}
async function selectedQuestions(tx,aid,studentId,q,all) {
  if (!q.selection) return all;
  const ref=db.doc("questionSets/"+aid);
  const previous=(await tx.get(ref)).data();
  const stamp=JSON.stringify([studentId,q.importedAt?.toMillis()||0,q.selection.start,q.selection.count,q.selection.random,q.selection.positions||[]]);
  if (previous?.stamp===stamp) return all.filter(item=>previous.ids.includes(item.id));
  else {
    const selected=choose(all,q.selection);
    tx.set(ref,{stamp,studentId,selection:q.selection,ids:selected.map(item=>item.id)});
    return selected;
  }
}
function choose(questions,selection) {
  if (!selection) return questions;
  if (Array.isArray(selection.positions)) {
    const indices=selection.positions;
    if (!indices.length || new Set(indices).size!==indices.length || indices.some(i=>!Number.isInteger(i)||i<1||i>questions.length)) throw new HttpsError("failed-precondition","Invalid question positions.");
    return indices.map(i=>questions[i-1]);
  }
  const {start,count,random}=selection;
  if (![start,count].every(Number.isSafeInteger) || start<1 || count<1 || start-1+count>questions.length)
    throw new HttpsError("failed-precondition","Invalid question selection.");
  if (!random) return questions.slice(start-1,start-1+count);
  const indices=questions.map((_,i)=>i);
  for(let i=0;i<count;i++){
    const j=randomInt(i,indices.length);
    [indices[i],indices[j]]=[indices[j],indices[i]];
  }
  return indices.slice(0,count).sort((a,b)=>a-b).map(i=>questions[i]);
}

exports.studentQuizzes = {run: async ({auth,data})=>{
  const id=data?.id,uid=auth?.uid;
  const refuse=()=>{throw new HttpsError("permission-denied","Return to the student portal and verify access.");};
  if (!uid || (id!==undefined && (typeof id!=="string" || !/^[^/]{1,300}$/.test(id)))) refuse();
  return db.runTransaction(async tx=>{
    const get=async path=>(await tx.get(db.doc(path))).data();
    const s=await get("studentSessions/"+uid);
    const now=Date.now(),policy=await get("settings/portal") || {};
    if (!s || s.expiresAt.toMillis()<=now || (policy.version||1)!==s.version) refuse();
    const identity=[s.grade,s.section,s.rollNo].join("_");
    const index=await get("studentIndex/"+identity);
    if (index?.studentId!==s.studentId) refuse();
    if (policy.login?.[s.grade+"_"+s.section] ?? policy.login?.[s.grade] ?? policy.login?.all) {
      const k=await get("portalKeys/"+s.studentId);
      if (!k?.issuedAt || k.disabled || !s.issuedAt?.isEqual(k.issuedAt) || k.expiresAt?.toMillis()<=now) refuse();
    }
    if (id===undefined) {
      const list=await tx.get(db.collection("quizzes").where("active","==",true).select(...metadata,"examFrom","examUntil"));
      return list.docs.filter(d=>permits(d.data(),s)).map(d=>studentMeta(d.id,d.data(),policy));
    }
    const q=await get("quizzes/"+id);
    if (!permits(q,s)) refuse();
    const out=studentMeta(id,q,policy);
    const aid=id+"_"+identity;
    const attempt=await get("attempts/"+aid);
    if (attempt && (attempt.uid!==uid || attempt.studentId!==s.studentId || attempt.status!=="in_progress")) refuse();
    if (!attempt && (q.assessmentType==="examination" || out.testKey) &&
        (out.examFrom>now || (out.examUntil && out.examUntil<now))) refuse();
    if (!attempt && ((q.assessmentType==="examination" && !out.entryOptional) || out.testKey)) {
      const pass=await get("examPasses/"+uid+"_"+id);
      const cfg=await get("examConfig/"+id);
      if (!pass || pass.studentId!==s.studentId || pass.grade!==s.grade || pass.section!==s.section ||
          pass.rollNo!==s.rollNo || !cfg?.examEnabled || cfg.examGate!==pass.gate ||
          (await get("examGates/"+pass.gate))?.quizId!==id || out.examFrom>now || (out.examUntil && out.examUntil<now)) refuse();
    }
    if (data.start) {
      const school=await get("settings/school");
      const max=school?.classSizes?.[s.grade+"-"+s.section];
      if (attempt || data.attemptId!==aid || !index.name || (max>0 && Number(s.rollNo)>max)) refuse();
    }
    const all=attempt?.bankVersion ? (await get("attemptContent/"+attempt.bankVersion))?.questions :
      q.questions || (await get("quizContent/"+id))?.questions;
    if (!all?.length || new Set(all.map(item=>item.id)).size!==all.length)
      throw new HttpsError("failed-precondition","This question bank is empty or has duplicate IDs. Contact your teacher.");
    const key=data.start ? (await get("answerKeys/"+id)) || (q.questions ? {questions:q.questions} : null) : null;
    if (data.start && !key?.questions?.length) refuse();
    const bankVersion=data.start ? hash(JSON.stringify([id,all,key.questions])) : null;
    const isNewBank=bankVersion && !(await tx.get(db.doc("bankVersions/"+bankVersion))).exists;
    const selected=attempt ? all.filter(item=>attempt.order.includes(item.id)) : await selectedQuestions(tx,aid,s.studentId,q,all);
    const questions=selected.map(item=>({
      id:item.id,text:item.text || item.question || "",type:item.type||"mcq",marks:item.marks||1,
      image:item.image||"",lessonTitle:item.lessonTitle||"",lessonId:item.lessonId||"",
      options:(item.options||[]).map(o=>({id:o.id,text:o.text}))
    }));
    if (data.start) {
      const {order,optionOrder}=data;
      const same=(a,b)=>Array.isArray(a) && a.length===b.length && new Set(a).size===b.length && b.every(v=>a.includes(v));
      if (!questions.length || !same(order,questions.map(item=>item.id)) ||
          !optionOrder || !same(Object.keys(optionOrder),order) ||
          questions.some(item=>!same(optionOrder[item.id],item.options.map(o=>o.id)))) refuse();
      const at=Timestamp.now();
      const keyIds=new Set(key.questions.map(item=>item.id));
      if (keyIds.size!==key.questions.length || order.some(k=>!keyIds.has(k))) refuse();
      if (isNewBank) {
        tx.set(db.doc("attemptContent/"+bankVersion),{questions:all});
        tx.set(db.doc("attemptKeys/"+bankVersion),{quizId:id,questions:key.questions});
        tx.create(db.doc("bankVersions/"+bankVersion),{quizId:id,createdAt:at});
      }
      tx.delete(db.doc("questionSets/"+aid));
      const record={uid,bankVersion,totalMarks:questions.reduce((sum,item)=>sum+Number(item.marks),0),quizId:id,quizTitle:q.title,studentId:s.studentId,studentName:index.name,
        nameLower:index.name.toLowerCase(),grade:s.grade,section:s.section,rollNo:s.rollNo,
        status:"in_progress",questionCount:order.length,order,optionOrder,answers:{},answeredCount:0,currentIndex:0,
        focusLossCount:0,fullscreenExitCount:0,events:[],startedAt:at,lastSavedAt:at,submittedAt:null,
        ...(q.markPolicy ? {markPolicy:q.markPolicy} : {}),
        ...(q.durationMin ? {timeLimitMin:q.durationMin,timerStartedAt:null} : {})};
      // Allow a timed attempt to finish even if it begins near the session boundary.
      // Key revocation, key expiry and school policy changes still apply immediately.
      if (q.durationMin && q.durationMin<=600) {
        const through=now+(q.durationMin+5)*60000;
        if (s.expiresAt.toMillis()<through) tx.update(db.doc("studentSessions/"+uid),{expiresAt:Timestamp.fromMillis(through)});
      }
      tx.create(db.doc("attempts/"+aid),record);
      return {...record,id:aid,startedAt:now,lastSavedAt:now};
    }
    return {...out,questions,questionCount:questions.length,totalMarks:questions.reduce((a,b)=>a+Number(b.marks),0)};
  });
}};

