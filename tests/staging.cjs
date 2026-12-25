const backend=require("node:module").createRequire(require.resolve("../functions/index.js"));
const preview=process.argv.includes("--preview") || process.argv.includes("--login-smoke");
const assert=require("node:assert/strict"),fs=require("node:fs");
process.env.FIRESTORE_EMULATOR_HOST="127.0.0.1:8080";
process.env.FIREBASE_AUTH_EMULATOR_HOST="127.0.0.1:9099";
const {initializeApp}=backend("firebase-admin/app");
const {getFirestore,Timestamp}=backend("firebase-admin/firestore");
const {getAuth}=backend("firebase-admin/auth");
const app=initializeApp({projectId:"demo-ees"}),db=getFirestore(app),auth=getAuth(app);
const run=preview?"demo":"r"+Date.now(),password="Demo-test-123!";
const seed=(p,v)=>db.doc(p).set(v);
const accounts={};
const qid=run+"quiz",sid=run+"student",roll=preview?"1":String(1+Math.floor(Math.random()*99999));
async function setup(){
 for(const name of ["admin","owner","limited","shared","disabled"]){
  const email=(preview?"":run)+name+"@example.test",u=await auth.createUser({email,password});
  const staff={teacherId:name,uid:u.uid,email,name,role:name==="admin"?"admin":"teacher",status:name==="disabled"?"disabled":"active",classes:{"6":["A"]}};
  await seed("teachers/"+u.uid,staff); accounts[name]=staff;
  if(preview)await seed("usernames/"+name,{email,teacherId:name,uid:u.uid});
 }
 const student={grade:"6",section:"A",rollNo:roll,name:"Staging Student",studentId:sid};
 await seed("studentIndex/6_A_"+roll,student);
 await seed("students/"+sid,{...student,status:"active"});
 await seed("settings/portal",{login:{all:true},version:1,enabled:true});
 await seed("portalKeys/"+sid,{grade:student.grade,section:student.section,rollNo:roll,name:student.name,code:"STAGE123",issuedAt:Timestamp.now()});
 const questions=[{id:"id",text:"Two plus two?",type:"mcq",marks:3,options:[{id:"A",text:"4"},{id:"B",text:"3"}]}];
 await seed("tabs/"+run,{ownerId:"admin",name:"Science",shares:{},sharedWith:[]});
 await seed("quizzes/"+qid,{grade:"6",sections:["A"],active:true,title:"Staging",categoryId:run,creatorId:"owner",ownerId:"owner",questionCount:1,totalMarks:3,shares:{},sharedWith:[]});
 await seed("quizContent/"+qid,{questions});
 await seed("answerKeys/"+qid,{questions:questions.map(q=>({...q,correctOptionId:"A"}))});
}
process.env.GCLOUD_PROJECT="demo-ees";
const {handler}=process.env.EES_PACKAGED ? require("./.pack/ees/ees.js") : require("../netlify/functions/ees.cjs");
const hosted=process.env.EES_PREVIEW_URL;
if(hosted&&!/^https:\/\/[0-9a-f]{24}--takedigiquiz\.netlify\.app$/.test(hosted))throw Error("Unexpected preview");
const files=new Map();
async function previewFile(path){
 const response=await fetch(hosted+"/"+path);
 if(!response.ok && !(path==="404.html" && response.status===404))throw Error("Hosted file missing "+path);
 const bytes=Buffer.from(await response.arrayBuffer());
 if(path.endsWith(".html")){
  const scripts=html=>[...html.matchAll(/<script[^>]*src=[\x22\x27]([^\x22\x27]+)[\x22\x27]/gi)].map(m=>m[1]).join();
  assert.equal(scripts(bytes.toString()),scripts(fs.readFileSync("tests/.build/"+path,"utf8")));
 }else if(!bytes.equals(fs.readFileSync("tests/.build/"+path)))throw Error("Preview differs from release "+path);
 return bytes;
}
const server=require("node:http").createServer(async(req,res)=>{
 if(req.url==="/.netlify/functions/ees"){
   let body="";
   req.on("data",chunk=>body+=chunk);
   req.on("end",async()=>{
     const reply=await handler({httpMethod:req.method,headers:req.headers,body});
     res.writeHead(reply.statusCode,reply.headers);res.end(reply.body);
   });
   return;
 }
 const path=req.url.slice(1).split("?")[0] || "index.html";
 if(!/^(js|css|assets)\/[\w./-]+$|^[\w-]+\.html$/.test(path)||path.includes("..")||!fs.existsSync(path)){res.writeHead(404);return res.end()}
 res.setHeader("Content-Type",path.endsWith(".js")?"text/javascript":path.endsWith(".css")?"text/css":"text/html");
 if(hosted){
  if(!files.has(path))files.set(path,previewFile(path));
  try{return res.end(await files.get(path))}catch(e){console.error(e.message);res.writeHead(502);return res.end()}
 }
 res.end(fs.readFileSync(path));
});
async function page(browser,options={}){
 const p=await browser.newPage(options);
 p.on("requestfailed",r=>{if(r.url().startsWith("http://127"))console.log(r.url().split("?")[0],r.failure())});
 p.on("console",m=>{if(m.type()==="error" && !m.text().includes("Failed to load resource"))console.log(m.text().slice(0,300))});
 p.on("pageerror",e=>console.error(e.message));
 await p.route("**/*",async route=>{
  const url=new URL(route.request().url());
  if(url.hostname==="www.gstatic.com" && url.pathname.startsWith("/firebasejs/"))return route.continue();
  if(url.hostname!=="127.0.0.1")return route.abort();
  if(["4173","8080","5001","9099"].includes(url.port))return route.continue();
  const path=url.pathname.slice(1);
  if(!/^(js|css|assets)\/[\w./-]+$|^[\w-]+\.html$/.test(path)||path.includes("..")||!fs.existsSync(path))return route.abort();
  return route.fulfill({path});
 });
 await p.goto("http://127.0.0.1:4173/404.html?emulator=1");
 await p.evaluate(async()=>{
  const f=window.f=await import("./js/firebase.js");
  if(f.app.options.projectId!=="demo-ees")throw Error("Expected demo project");
  window.a=await import("./js/auth.js");
 });
 return p;
}
async function loginChecks(browser){
 const p=await page(browser);
 const errors=[];
 p.on("pageerror",e=>errors.push(e.message));
 p.on("console",m=>{if(m.type()==="error"&&/TypeError|FirebaseError/.test(m.text()))errors.push(m.text());});
 await p.goto("http://127.0.0.1:4173/index.html?emulator=1");
 const identify=async number=>{
   await p.waitForSelector("#profileCard");
   await p.fill("#rollNo",number);
   await p.selectOption("#grade","6",{force:true});
   await p.selectOption("#section","A",{force:true});
   await p.waitForFunction(()=>document.querySelector("#saveProfileBtn").textContent==="Yes, this is me");
   await p.click("#saveProfileBtn");
 };
 await p.fill("#rollNo","0");
 assert.equal(await p.isDisabled("#saveProfileBtn"),true);
 await identify(roll);
 await p.fill("#idField","WRONG123");await p.click(".cd-ok");
 await p.waitForSelector("#idField");
 assert.equal(await p.evaluate(()=>localStorage.getItem("demo-ees.cq_profile")),null);
 await p.fill("#idField","STAGE123");await p.click(".cd-ok");
 await p.waitForSelector("#homeView");assert.equal(await p.innerText("#profileName"),"Staging Student");
 await p.click("#switchStudentBtn");await p.waitForSelector("#profileCard");
 assert.equal(await p.evaluate(()=>localStorage.getItem("demo-ees.cq_profile")),null);
 await db.doc("portalKeys/"+sid).update({disabled:true});
 await identify(roll);
 await p.fill("#idField","STAGE123");await p.click(".cd-ok");
 await p.waitForSelector("#idField");
 await p.click(".cd-cancel");await p.waitForSelector("#profileCard");
 assert.equal(await p.evaluate(()=>localStorage.getItem("demo-ees.cq_profile")),null);
 await db.doc("portalKeys/"+sid).update({disabled:false});
 await db.doc("settings/portal").update({login:{all:true,"6_A":false}});
 await seed("studentIndex/6_A_100001",{grade:"6",section:"A",rollNo:"100001",name:"Second Student",studentId:"second"});
 await identify("100001");await p.waitForSelector("#homeView");
 assert.equal(await p.innerText("#profileName"),"Second Student");
 await p.click("#switchStudentBtn");await p.waitForSelector("#profileCard");
 await db.doc("settings/portal").update({login:{all:true}});
 assert.deepEqual(errors,[]);
 await p.close();console.log("First-time confirmation, wrong code, retry, switch and optional login passed");
}
async function runTests(browser){
 await loginChecks(browser);
 const admin=await page(browser);
 for(const name of Object.keys(accounts)){
  const p=name==="admin"?admin:await page(browser);
  const result=await p.evaluate(async ({staff,password,qid})=>{
   window.staffId=staff.teacherId;const user=await a.teacherSignIn(staff.email,password);
   const state=await a.staffState(user);
   const {setSession}=await import("./js/roles.js");setSession(staff);
   const checks=[];
   for(const action of ["exportJson","exportExcel","merge"]){
    try{await f.quizBank({id:qid,action});checks.push(true)}
    catch(e){if(e.code!=="functions/permission-denied")throw e;checks.push(false)}
   }
   return [state.state,...checks];
  },{staff:accounts[name],password,qid});
  console.log(name,result);
  assert.deepEqual(result.slice(1),["admin","owner"].includes(name)?[true,true,true]:[name==="shared",false,false]);
  if(name==="admin"){
    await p.evaluate(async id=>{
      const ref=f.doc(f.db,"quizzes",id);
      await f.updateDoc(ref,{shares:{shared:{view:true,exportJson:true,editAll:true,keys:false,marks:false,selection:true,randomization:false,assessment:false}},sharedWith:["shared"]});
      const q=(await f.getDoc(ref)).data();
      if(q.ownerId!=="owner" || q.creatorId!=="owner")throw Error("Sharing changed ownership");
    },qid);
    await p.evaluate(async()=>{
      const {templates}=await import("./js/templates.js");
      const lib=await templates([{teacherId:"shared",name:"Shared"}]);
      const box=document.body.appendChild(document.createElement("details"));
      lib.attach(box,()=>{});
      box.querySelector("[data-name]").value="Staging preset";
      box.querySelector("[data-manager]").checked=true;
      box.querySelector("[data-op=save]").click();
      await new Promise((ok,bad)=>{let n=0;const timer=setInterval(()=>{if(box.querySelector("[role=status]").textContent.startsWith("Saved")){clearInterval(timer);ok()}else if(++n>100){clearInterval(timer);bad(Error("preset write failed"))}},100)});
      if(!Object.values((await templates([])).choices()).some(x=>x.label==="Staging preset"))throw Error("Missing saved template");
    });
    console.log("Permission template persistence passed");
  }
  if(["limited","shared","owner"].includes(name)){
    const permissions=await p.evaluate(async id=>{
      const {teacher,reloadQuizzes}=await import("./js/teacherState.js");
      await reloadQuizzes();
      const values=[teacher.quizzes.has(id)];
      for(const path of ["quizzes","answerKeys"]){
        try{await f.getDoc(f.doc(f.db,path,id));values.push(true)}
        catch(e){if(e.code!=="permission-denied")throw e;values.push(false)}
      }
      return values;
    },qid);
    assert.deepEqual(permissions,[name!=="limited",name!=="limited",name==="owner"]);
  }
  if(["limited","shared"].includes(name)){
    const checks=await p.evaluate(async id=>{
      const ref=f.doc(f.db,"quizzes",id);
      const actions=[()=>f.updateDoc(ref,{selection:{start:1,count:1,random:false}}),()=>f.updateDoc(ref,{shuffleOptions:false}),
        ()=>f.updateDoc(ref,{assessmentType:"test"}),()=>f.updateDoc(ref,{testKey:true}),
        ()=>f.updateDoc(ref,{markPolicy:{grace:2,first:0,free:0,repeat:0,cap:0,hidden:false,fullscreen:false,negative:false}}),
        ()=>f.setDoc(f.doc(f.db,"permissionTemplates","user-"+window.staffId),{items:{},updatedBy:window.staffId,updatedAt:f.serverTimestamp()})];
      const results=[];
      for(const op of actions){try{await op();results.push(true)}catch(e){if(e.code!=="permission-denied")throw e;results.push(false)}}
      return results;
    },qid);
    assert.deepEqual(checks,[name==="shared",false,false,false,false,name==="shared"]);
    console.log(name,"direct grant enforcement passed");
  }
  if(["owner","admin","shared","limited"].includes(name)){
    const ids=Array.from({length:40},(_,i)=>run+"action"+i);
    if(name==="admin")for(const id of ids){
      await seed("quizzes/"+id,{ownerId:"owner",title:"Action "+id,grade:"6",sections:["A"],durationMin:15,active:false,questionCount:1,shares:{shared:{view:true,exportJson:true,exportPdf:true,merge:true}},sharedWith:["shared"]});
      for(const col of ["quizContent","answerKeys"])await seed(col+"/"+id,(await db.doc(col+"/"+qid).get()).data());
    }
    for(const count of (name==="limited"?[1,2]:[1,2,5,10,25,40]))for(const action of ["duplicate","exportJson","exportPdf"]){
      const download=action==="exportJson"&&name!=="limited"?p.waitForEvent("download",{timeout:180000}):null;
      const check=await p.evaluate(async({ids,action})=>{
        const {exportBanks}=await import("./js/quizExport.js");
        window.print=()=>{};
        const output=await exportBanks(ids.map(id=>({id,ownerId:"owner"})),action,()=>{});
        const articles=document.querySelectorAll("#printRoot article").length;
        window.dispatchEvent(new Event("afterprint"));
        return {done:output.done.map(x=>x.copyId||x.id),errors:output.failed.map(x=>x.message),articles};
      },{ids:ids.slice(0,count),action});
      assert.equal(check.done.length,name==="limited"?0:count,JSON.stringify(check));
      if(download)assert.equal(JSON.parse(fs.readFileSync(await (await download).path(),"utf8")).lessons.length,count);
      if(action==="exportPdf"&&name!=="limited")assert.equal(check.articles,count);
      if(action==="duplicate")for(const id of check.done){
        const copy=(await db.doc("quizzes/"+id).get()).data();
        assert.equal(copy.ownerId,name);assert.equal(copy.creatorId,name);assert.equal(copy.durationMin,15);assert.equal(copy.active,false);
        assert.equal((await db.doc("answerKeys/"+id).get()).data().questions[0].correctOptionId,"A");
      }
    }
    console.log(name,"duplicate, JSON and print authorization passed",name==="limited"?"1,2":"1,2,5,10,25,40");
    if(name==="owner"){
      const path="quizContent/"+ids[1], original=(await db.doc(path).get()).data();
      await db.doc(path).delete();
      await p.evaluate(async ids=>{
        const {exportBanks}=await import("./js/quizExport.js");
        window.partial=await exportBanks(ids.map(id=>({id,ownerId:"owner"})),"duplicate",()=>{});
        if(partial.failed.length!==1||partial.done.length!==2)throw Error("Incorrect partial result");
      },[ids[0],ids[1],ids[2],ids[0]]);
      await seed(path,original);
      await p.evaluate(async()=>{
        const {exportBanks}=await import("./js/quizExport.js");
        const retry=partial.failed.map(f=>f.item);
        for(let i=0;i<2;i++){
          const output=await exportBanks(retry,"duplicate",()=>{});
          if(output.done.length!==1 || output.done[0].copyId!==retry[0].copyId)throw Error("Unsafe retry");
        }
      });
      console.log("Partial duplicate, deduplication and idempotent retry passed");
    }
  }
  if(name==="owner"){
   await p.evaluate(async id=>{
     const ref=f.doc(f.db,"quizzes",id);
     const {quizAccess,tabIndex}=await import("./js/permissions.js");
     const q=(await f.getDoc(ref)).data();
     tabIndex.set(q.categoryId,{ownerId:"admin"});
     if(!quizAccess(q).full||quizAccess(q).via!=="owner")throw Error("Owner lost access");
     await f.updateDoc(ref,{description:"Owner edited in another tab"});
     try{await f.updateDoc(ref,{ownerId:"shared"});throw Error("Owner reassignment was allowed")}
     catch(e){if(e.code!=="permission-denied")throw e}
   },qid);
   await p.evaluate(async run=>{
    const {QuizAdmin}=await import("./js/quizAdmin.js");
    const {teacher}=await import("./js/teacherState.js");
    teacher.settings=(await import("./js/utilities.js")).DEFAULT_SETTINGS;
    const qa=window.qa=new QuizAdmin(document.body.appendChild(document.createElement("div")));
    const lessons=Array.from({length:25},(_,i)=>({lessonId:run+"unit"+i,title:run+" Test "+i,grade:"6",questions:[{id:"q",question:"Question "+i,options:["One","Two"],correctOptionId:"A"}]}));
    await qa.readFiles([new File([JSON.stringify({lessons})],"sample.json")]);
    await qa.doImport();
    if(qa.imp)throw Error(qa.el.querySelector("[data-q=preview]").innerText.slice(-400));
   },run);
   assert.equal((await db.collection("quizzes").where("ownerId","==","owner").get()).docs.filter(d=>d.data().title.startsWith(run)).length,25);
   console.log("25 teacher imports through actual SDK passed");
   const ids=await p.evaluate(async run=>{
    const {teacher}=await import("./js/teacherState.js");
    const ids=[...teacher.quizzes.values()].filter(q=>q.title.startsWith(run)).slice(0,2).map(q=>q.id);
    window.qa.selected=new Set(ids);
    await window.qa.bulkAction("merge");
    if(!window.qa.imp || window.qa.plan().quizzes[0].quiz.questions.length!==2)throw Error("Bad merge preview");
    await window.qa.doImport();
    if(!ids.every(id=>teacher.quizzes.has(id)))throw Error("Original deleted");
    window.qa.selected=new Set(ids);
    await window.qa.bulkAction("merge");
    document.querySelector("[data-cleanup]").checked=true;
    window.cleanupDone=window.qa.doImport();
    return ids;
   },run);
   for(const id of ids){
    await p.locator(".cd-check").check({timeout:5000});
    await p.locator(".cd-ok").click({timeout:5000});
   }
   await p.evaluate(()=>window.cleanupDone);
   for(const id of ids)assert.equal((await db.doc("quizzes/"+id).get()).exists,false);
   const merged=(await db.collection("quizzes").where("sourceQuizIds","array-contains",ids[0]).get()).docs;
   assert.equal(merged.length,2);
   console.log("Merge preview, retain, delete after creation and provenance passed");
  }
  if(p!==admin)await p.close();
 }
 const student=await page(browser);
 const hash=require("node:crypto").createHash("sha256").update(["ees-portal","6","A",roll,"STAGE123"].join("|")).digest("hex");
 await seed("studentPortal/"+hash,{grade:"6",section:"A",rollNo:roll,version:1,items:[]});
 const result=await student.evaluate(async({qid,roll})=>{
   await a.ensureStudentAuth();
   const r=await f.studentAccess({action:"login",grade:"6",section:"A",roll,personalCode:"STAGE123"});
   if(r.state!=="ok")throw Error("login "+r.state);
   const info={grade:"6",section:"A",roll};
   if((await f.studentAccess({...info,action:"identity"})).state!=="verified")throw Error("Missing verified profile");
   if((await f.studentAccess({...info,action:"summary"})).state!=="ok")throw Error("Valid session rejected");
   if((await f.studentAccess({...info,roll:"999999",action:"summary"})).state==="ok")throw Error("Identity change accepted");
   const quiz=await f.studentQuizzes({id:qid});
   const start={id:qid,start:true,attemptId:qid+"_6_A_"+roll,order:["id"],optionOrder:{id:["A","B"]}};
   const attempts=await Promise.allSettled([f.studentQuizzes(start),f.studentQuizzes(start)]);
   const ref=f.doc(f.db,"attempts",start.attemptId);
   await f.updateDoc(ref,{answers:{id:"A"},answeredCount:1,status:"submitted",submittedAt:f.serverTimestamp(),lastSavedAt:f.serverTimestamp()});
   return [quiz.questionCount,attempts.filter(x=>x.status==="fulfilled").length];
 },{qid,roll});
 assert.deepEqual(result,[1,1]);console.log("Anonymous sign-in, concurrent start and submission passed");
 await admin.evaluate(async id=>{
  const {buildBackup,parseBackup}=await import("./js/backup.js");
  const {archiveRecords,restoreRecords,importRecords}=await import("./js/records.js");
  const {loadStudents}=await import("./js/students.js");
  const portal=await import("./js/portalCore.js");
  const profile={grade:"6",section:"A",rollNo:"1",name:"Student"};
  const summary=portal.studentSummary(profile,[{id:"hidden",title:"Hidden",active:true,portalVisibility:"hide"}],[],new Map());
  if(portal.buildPortalDoc(profile,summary,portal.normalizePortal({enabled:true}),[],new Set()).items.length)throw Error("Visibility override ignored");
  const {buildResultDoc,loadAnswerKey,attemptKey}=await import("./js/grading.js");
  await loadStudents();
  const get=async c=>(await f.getDocFromServer(f.doc(f.db,c,id))).data();
  const attempt={...await get("attempts"),id};
  const current=await loadAnswerKey(attempt.quizId);
  const historical=await attemptKey(attempt,{...current,questions:[]});
  const result=buildResultDoc(attempt,historical,{},40);
  if(result.obtainedMarks!==3)throw Error("grade mismatch");
  await f.setDoc(f.doc(f.db,"results",id),result);
  const ref=f.doc(f.db,"results",id);
  const row=await get("results");
  const blocked=async task=>{
    try {await task;} catch(e){if(e.code==="permission-denied")return;throw e}
    throw Error("Unaudited result change accepted");
  };
  await blocked(f.updateDoc(ref,{obtainedMarks:42}));
  await blocked(f.deleteDoc(ref));
  await blocked(f.deleteDoc(f.doc(f.db,"scoreHistory",id,"changes",row.historyId)));
  await blocked(f.setDoc(f.doc(f.db,"scoreHistory",id,"changes","forged"),{actor:f.auth.currentUser.uid,at:f.serverTimestamp()}));
  if((await get("results")).obtainedMarks!==3)throw Error("Result changed after rejection");
  const rows=[{id,attempt,result:row}];
  const backup=parseBackup(buildBackup(rows,"active"));
  if(backup.error||backup.records[0].attempt.answers.id!=="A")throw Error("backup lost answer");
  await archiveRecords(rows,()=>{});
  if(await get("attempts"))throw Error("archive failed");
  await restoreRecords([{id,attempt:await get("archivedAttempts"),result:await get("archivedResults")}],()=>{});
  if((await get("results")).obtainedMarks!==3)throw Error("restore failed");
  await importRecords("archive",backup.records,()=>{});
  if((await get("archivedAttempts")).answers.id!=="A")throw Error("import failed");
 },qid+"_6_A_"+roll);
 const examId=run+"exam";
 const exam={id:examId,assessmentType:"examination",title:"Exam",ownerId:"admin",grade:"6",sections:["A"],active:true,questionCount:1,totalMarks:3};
 await seed("quizzes/"+examId,exam);
 for(const c of ["quizContent","answerKeys"])await seed(c+"/"+examId,(await db.doc(c+"/"+qid).get()).data());
 await admin.evaluate(async exam=>{
   const {teacher}=await import("./js/teacherState.js");
   teacher.settings=(await import("./js/utilities.js")).DEFAULT_SETTINGS;
   await (await import("./js/examAdmin.js")).openExamSettings(exam);
 },exam);
 for(const kind of ["exam","result"]){
   await admin.locator('[data-kind="'+kind+'"][data-es-act=generate]').click({timeout:7000});
   await admin.waitForSelector('[data-kind="'+kind+'"][data-es-act=copy]',{timeout:7000});
 }
 const cfg=(await db.doc("examConfig/"+examId).get()).data();
 await student.evaluate(async({exam,cfg,roll,sid})=>{
   const {tryExamCode}=await import("./js/examCore.js");
   const who={grade:"6",section:"A",roll,studentId:sid};
   if((await tryExamCode(exam,who,cfg.resultCode,f.auth.currentUser.uid)).ok)throw Error("Result code let student enter");
   if(!(await tryExamCode(exam,who,cfg.examCode,f.auth.currentUser.uid)).ok)throw Error("Entry denied");
   const attemptId=exam.id+"_6_A_"+roll;
   await f.studentQuizzes({id:exam.id,start:true,attemptId,order:["id"],optionOrder:{id:["A","B"]}});
   await f.updateDoc(f.doc(f.db,"attempts",attemptId),{answers:{id:"A"},answeredCount:1,status:"submitted",submittedAt:f.serverTimestamp(),lastSavedAt:f.serverTimestamp()});
   window.lookup=code=>f.studentAccess({...who,action:"exam",quizId:exam.id,resultCode:code});
   if((await window.lookup(cfg.resultCode)).state!=="pending")throw Error("Unpublished result exposed");
 },{exam,cfg,roll,sid});
 await admin.locator("[data-es-act=publish]").click();
 await admin.waitForSelector("[data-es-act=withhold]",{timeout:12000});
 assert.equal((await student.evaluate(c=>window.lookup(c),cfg.resultCode)).result.obtained,3);
 assert.notEqual((await student.evaluate(c=>window.lookup(c),cfg.examCode)).state,"ok");
 await admin.locator("[data-es-act=withhold]").click();
 await admin.waitForSelector("[data-es-act=publish]",{timeout:7000});
 assert.equal((await student.evaluate(c=>window.lookup(c),cfg.resultCode)).state,"pending");
 console.log("Exam generation, entry, separate credentials, grading, publication and withholding passed");
 const history=db.collection("scoreHistory").doc(qid+"_6_A_"+roll).collection("changes");
 let changes;
 for(let i=0;i<25;i++){
   changes=await history.get();if(changes.size>=3)break;
   await new Promise(ok=>setTimeout(ok,500));
 }
 assert.ok(changes.size>=3,"Expected grade, archive and restore history");
 assert.ok(changes.docs.some(d=>d.data().current?.final===3));
 console.log("Unaudited writes, deletion and forged history rejected. Real grading, score history, backup, archive, restore and backup import passed");
}
(async()=>{
 await new Promise(resolve=>server.listen(4173,"127.0.0.1",resolve));
 if(hosted)console.log("Testing assets from",hosted);
 await setup();
 for(const header of ["","Bearer invalid"]){
   const r=await fetch("http://127.0.0.1:4173/.netlify/functions/ees",{method:"POST",headers:{"Content-Type":"application/json",authorization:header},body:JSON.stringify({name:"studentAccess",auth:{uid:"admin"},data:{action:"logout"}})});
   assert.equal(r.status,401);
 }
 console.log("Missing and invalid authentication rejected");
 if(process.argv.includes("--login-smoke")){
   await require("./demo-login.cjs");
   return;
 }
 if(preview){
   console.log("Local demo ready at http://127.0.0.1:4173/ and http://127.0.0.1:4173/dashboard.html");
   console.log("Demo only. Staff admin / Demo-test-123! or student Grade 6 A, roll 1, code STAGE123");
   return new Promise(resolve=>server.once("close",resolve));
 }
 const {chromium}=require("playwright-core");
 const browser=await chromium.launch({channel:"chrome",headless:true});
 try{
  if(process.argv.includes("--exam-flow"))await require("./exam-flow.cjs")({browser,page,db,accounts,password,seed,run,roll,sid,qid});
  else if(process.env.EES_LOGIN_ONLY)await loginChecks(browser);
  else await runTests(browser);
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{server.close();return db.terminate()});
