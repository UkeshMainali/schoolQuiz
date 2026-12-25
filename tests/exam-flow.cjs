// Run via tests/staging.cjs --exam-flow under disposable Auth + Firestore emulators.
const assert=require("node:assert/strict");
module.exports=async({browser,page,db,accounts,password,seed,run,roll,sid,qid})=>{
 const origin="http://127.0.0.1:4173/";
 assert.equal(process.env.FIRESTORE_EMULATOR_HOST,"127.0.0.1:8080");
 assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,"127.0.0.1:9099");
 const other=run+"other";
 await seed("studentIndex/6_B_1",{studentId:other,name:"Other Student",grade:"6",section:"B",rollNo:"1"});
 await seed("portalKeys/"+other,{code:"OTHER123",issuedAt:new Date()});
 const outsider=await page(browser);
 await outsider.evaluate(async()=>{
   await a.ensureStudentAuth();
   if((await f.studentAccess({action:"login",grade:"6",section:"B",roll:"1",personalCode:"OTHER123"})).state!=="ok")throw Error("Second login");
 });
 for(const width of [1366,375,390]){
  const timed=width===390,staff=width===375?accounts.owner:accounts.admin;
  const opts={viewport:{width,height:width<500?812:800},isMobile:width<500,hasTouch:width<500};
  const admin=await page(browser,opts),student=await page(browser,opts);
  for(const p of [admin,student])p.setDefaultTimeout(12000);
  const exam={id:run+"exam"+width,title:"Science examination "+width,subject:"Science",description:"Read each question carefully.",grade:"6",sections:["A"],openSections:["A"],active:true,ownerId:staff.teacherId,ownerRole:staff.role,sharedWith:[],shares:{},assessmentType:"examination",questionCount:1,totalMarks:3,durationMin:timed?1:15};
  const id=exam.id,aid=id+"_6_A_"+roll;
  const read=async k=>(await db.doc(k).get()).data();
  await seed("quizzes/"+id,exam);
  for(const k of ["answerKeys","quizContent"])await seed(k+"/"+id,await read(k+"/"+qid));
  await admin.evaluate(async({staff,password,exam})=>{
    const u=await a.teacherSignIn(staff.email,password);
    if((await a.staffState(u)).state!=="staff")throw Error("Staff login");
    (await import("./js/roles.js")).setSession(staff);
    (await import("./js/teacherState.js")).teacher.settings=(await import("./js/utilities.js")).DEFAULT_SETTINGS;
    const link=document.createElement("link");link.rel="stylesheet";link.href="css/dashboard.css";document.head.append(link);
    await (await import("./js/examAdmin.js")).openExamSettings(exam);
  },{staff,password,exam});
  for(const kind of ["exam","result"]){
    await admin.click('[data-kind='+kind+'][data-es-act=generate]');
    await admin.waitForSelector('[data-kind='+kind+'][data-es-act=copy]');
  }
  const cfg=await read("examConfig/"+id);
  assert.ok(cfg.examCode&&cfg.resultCode&&cfg.examCode!==cfg.resultCode);
  assert.equal(await outsider.evaluate(async id=>{
    if((await f.studentQuizzes({})).some(q=>q.id===id))return false;
    try{await f.studentQuizzes({id});return false}catch(e){return e.code==="functions/permission-denied"}
  },id),true);
  console.log(width,"separate codes and class isolation passed");
  const p=student,click=s=>p.click(s),wait=s=>p.waitForSelector(s);
  const fits=async sel=>{
    await wait(sel);
    assert.ok(await p.locator(sel).first().evaluate(el=>el.getBoundingClientRect().right<=innerWidth+2&&document.documentElement.scrollWidth<=innerWidth+2),sel+" overflow");
  };
  await p.goto(origin+"index.html#exams");
  await p.fill("#rollNo",roll);
  await p.selectOption("#grade","6",{force:true});await p.selectOption("#section","A",{force:true});
  await wait("#lookupStatus.is-found");await click("#saveProfileBtn");
  await p.fill("#idField","STAGE123");await click(".cd-ok");
  await fits(".exam-item");
  await click("[data-exam="+id+"]");
  await p.fill("#examCode",cfg.resultCode);await click("#examVerify");await wait("#examCodeError");
  await p.fill("#examCode",cfg.examCode);await click("#examVerify");await fits("#examStart");await click("#examStart");
  await fits("#beginBtn");await click("#beginBtn");await fits("#questionScreen");
  await click('.option:has(input[value="A"])');await click("#reviewBtn");await fits("#reviewScreen");
  await p.waitForSelector('#saveStatus[data-kind=ok]',{state:'attached'});
  const before=await read("attempts/"+aid);
  assert.equal(before.answers.id,"A");assert.ok(before.timerStartedAt);
  await p.reload();await wait("#beginBtn");await click("#beginBtn");
  await wait("#quizTimer");await p.waitForSelector('.option.selected input[value="A"]',{state:"attached"});
  assert.ok(before.timerStartedAt.isEqual((await read("attempts/"+aid)).timerStartedAt));
  console.log(width,staff.role,"saved answer and original timer restored");
  if(timed){
    await p.waitForSelector("#doneCard",{timeout:75000});
    assert.equal((await read("attempts/"+aid)).autoSubmitted,true);
    console.log(width,"real timer auto-submit passed");
  }else{
    await click("#reviewBtn");await click("#submitBtn");await click("#submitConfirm");await wait("#doneCard");
  }
  const attempt=await read("attempts/"+aid);
  assert.equal(attempt.status,"submitted");assert.equal(attempt.answers.id,"A");assert.equal(attempt.studentId,sid);
  console.log(width,"entry, fullscreen start, answer, review and submission passed");
  assert.ok(await p.evaluate(async id=>{
    try{await (await import("./js/firebase.js")).studentQuizzes({id});return false}
    catch(e){return e.code==="functions/permission-denied"}
  },id));
  const lookup=code=>p.evaluate(async({roll,id,code})=>(await import("./js/firebase.js")).studentAccess({action:"exam",grade:"6",section:"A",roll,quizId:id,resultCode:code}),{roll,id,code});
  assert.equal((await lookup(cfg.resultCode)).state,"pending");
  await admin.click("[data-es-act=publish]");await admin.waitForSelector("[data-es-act=withhold]");
  const published=await lookup(cfg.resultCode);
  assert.equal(published.state,"ok");assert.equal(published.result.obtained,3);
  assert.notEqual(await outsider.evaluate(async({id,resultCode})=>(await f.studentAccess({action:"exam",grade:"6",section:"B",roll:"1",quizId:id,resultCode})).state,{id,resultCode:cfg.resultCode}),"ok");
  assert.notEqual((await lookup(cfg.examCode)).state,"ok");
  await p.goto(origin+"exam-results.html");await wait("#formView");
  await p.selectOption("#rExam",id,{force:true});
  await p.fill("#rCode",cfg.resultCode);
  if(await p.isVisible("#rPersonal"))await p.fill("#rPersonal","STAGE123");
  await click("#lookupBtn");await fits("#resultView");
  assert.ok((await p.innerText("#resultView")).includes(exam.title));
  await admin.click("[data-es-act=withhold]");await admin.waitForSelector("[data-es-act=publish]");
  assert.equal((await lookup(cfg.resultCode)).state,"pending");
  console.log(width,"grading, result publication, code isolation, lookup and withholding passed");
  await p.close();await admin.close();
 }
 await outsider.close();
};
