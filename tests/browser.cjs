const host=process.env.EES_PREVIEW_URL || "http://localhost";
if(host!=="http://localhost"&&!/^https:\/\/[0-9a-f]{24}--takedigiquiz\.netlify\.app$/.test(host))throw Error("Unexpected host");
const {chromium}=require("playwright-core");
const fs=require("fs"),assert=require("node:assert/strict");
const user={name:"Test Student",grade:"6",section:"A",roll:"1",studentId:"one"};
const quiz={id:"quiz1",grade:"6",title:"Science revision",subject:"Science",sections:["A"],active:true,totalMarks:5,questionCount:1,durationMin:30,questions:[{id:"q1",text:"What is 2 + 2?",options:[{id:"a",text:"4"},{id:"b",text:"5"}],marks:5,type:"mcq"}]};
const moduleText=fs.readFileSync("js/firebase.js","utf8");
const exportsList=moduleText.split("export {").pop().split("};")[0].split(",").map(k=>k.trim()).filter(Boolean);
const stub=`
 const user=${JSON.stringify(user)}, quiz=${JSON.stringify(quiz)};
 export const db={},auth={currentUser:{uid:"student"}},app={},STAFF_EMAIL_DOMAIN="test",clearLocalData=()=>{},createAuthAccount=()=>{},quizBank=async ({id})=>({...quiz,lessonId:id,questions:quiz.questions.map(q=>({...q,question:q.text,correctOptionId:"a"}))});
 export const studentAccess=async d=>window.restoredProfile?{state:"ok",studentId:"one",practiceIds:"all"}:d.action==='practice'?new Promise(resolve=>setTimeout(()=>resolve({state:"ok",questions:[{...quiz.questions[0],correctOptionId:"a"}]}),350)):d.action==='exam'?{state:'ok',result:{status:'graded',passed:true,grade:'6',section:'A',rollNo:'1',studentName:'Test Student',title:'Science',rawMarks:18,graceMarks:2,penaltyMarks:1,obtained:19,total:25,percentage:76,passPercent:40}}:d.personalCode==="ACCESS"?{state:"ok",studentId:"one",practiceIds:["quiz1"]}:{state:"required"};
 export const studentQuizzes=async d=>window.restoredProfile?window.restoredProfile(quiz):d.start?{...d,timeLimitMin:30,answers:{},currentIndex:0}:d.id?quiz:[quiz,{...quiz,id:"exam1",title:"Midyear science examination",assessmentType:"examination",description:"Read all questions carefully before starting."}];
 export const onAuthStateChanged=(a,cb)=>{queueMicrotask(()=>cb(a.currentUser));return ()=>{}};
 export const doc=(db,c,id)=>c+"/"+id;
 export const getDoc=async path=>({exists:()=>path.startsWith("studentIndex")||path==="examConfig/cleanup",data:()=>path==="examConfig/cleanup"?{examCode:"test",resultCode:"result",examGate:"entry",resultGate:"results"}:path.startsWith("teachers/")?{teacherId:"admin",role:"admin"}:path==="quizzes/quiz1"?quiz:path==="answerKeys/quiz1"?{questions:quiz.questions.map(q=>({...q,correctOptionId:"a"}))}:path.startsWith("studentIndex")?{...user,rollNo:"1"}:undefined});
 export const getDocs=async()=>({docs:location.search==='?published'?[{id:'exam',data:()=>({title:'Science',grade:'6',sections:['A']})}]:[]});
 export const writeBatch=()=>({update:(path,data)=>window.edited=data,set:()=>{},commit:async()=>{}});
 export const Timestamp={now:()=>new Date()};
 window.attempted=[];window.saved=[];
 export const runTransaction=async(db,fn)=>{
   const writes=[];
   const result=await fn({get:getDoc,set:(path,data)=>writes.push([path,data])});
   if(!writes.length)return result;
   if(writes.length!==3)throw Error("Wrong write count");
   window.attempted.push(writes[0][0]);
   if(window.attempted.length===10)throw Object.assign(Error("Denied"),{code:"permission-denied"});
   window.saved.push(writes[0][0]);
 };
 export const getDocFromServer=async()=>({data:()=>({timerStartedAt:new Date(),lastSavedAt:new Date()})});
 ${exportsList.filter(k=>!["onAuthStateChanged","doc","getDoc","getDocs","getDocFromServer","Timestamp","runTransaction","writeBatch"].includes(k)).map(k=>"export const "+k+"=()=>{};").join("\n")}
`;
(async()=>{
 const browser=await chromium.launch({channel:"chrome",headless:true});
 try{
 for(const [width,height] of [[1366,768],[768,1024],[375,667]]){
  const p=await browser.newPage({viewport:{width,height}});
  const errors=[];
  p.on("pageerror",e=>{console.error(e.message);errors.push(e.message)});
  p.on("console",m=>{if(m.type()==="error" && !m.text().includes("Failed to load resource")) console.log(m.text())});
  await p.route("**/*",route=>{
   const url=new URL(route.request().url());
   if(url.pathname.endsWith("xlsx.full.min.js"))return route.fulfill({path:require.resolve("xlsx/dist/xlsx.full.min.js")});
   if(url.origin!==host)return route.abort();
   const path=url.pathname.slice(1);
   if(!/^(js|css|assets)\/[\w./-]+$|^[\w-]+\.html$/.test(path)||path.includes("..")||!fs.existsSync(path))return route.abort();
   if(path==="js/firebase.js")return route.fulfill({contentType:"text/javascript",body:stub});
   if(process.env.EES_PREVIEW_URL)return route.continue();
   return route.fulfill({path});
  });
  await p.addInitScript(u=>localStorage.setItem("cq_profile",JSON.stringify(u)),user);
  p.setDefaultTimeout(process.env.EES_PREVIEW_URL?30000:4000);
  for(const page of ["dashboard","my-results","exam-results","quiz","result","index"]){
    await p.route("**/js/firebase.js",route=>route.abort());
    await p.goto(host+"/"+page+".html");
    await p.waitForSelector("[data-boot] .skeleton");
    await p.waitForSelector("[data-boot] .load-retry button");
    await p.unroute("**/js/firebase.js");
  }
  await p.click("[data-boot] .load-retry button");
  await p.fill("#idField","ACCESS");
  await p.click(".cd-ok");
  await p.waitForSelector("#practiceBtn");
  assert.equal(await p.locator("[data-boot]:visible").count(),0);
  const shot=async name=>{if(process.env.EES_PRINT_CHECK)await p.screenshot({animations:"disabled",path:"tests/layout-"+name+width+".png"})};
  await shot("portal");
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const checkCard=async selector=>{
    await p.waitForSelector(selector);
    assert.ok(await p.locator(selector).first().evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().right<=innerWidth));
  };
  await checkCard("#quizList .quiz-item");
  await p.click("#practiceBtn");
  await checkCard(".cm-practice-row");
  assert.equal(await p.locator(".cm-practice-row").count(),1);
  assert.equal(await p.locator(".cm-picker select,.cm-picker [data-reset]").count(),0);
  await p.fill(".cm-pick-search","missing");
  assert.equal(await p.locator(".cm-practice-row").count(),0);
  await p.fill(".cm-pick-search","SCIENCE");
  await checkCard(".cm-practice-row");
  await shot("classroom");
  await p.click(".cm-practice-row [data-quiz]");
  await p.waitForSelector(".cm-stage .skeleton");
  await p.waitForSelector(".cm-question");
  await p.click(".cm-option[data-opt=a]");
  await p.waitForSelector(".cm-option.is-correct");
  await p.click(".cm-exit");
  await p.click('[data-view=exams]');
  await checkCard("#examList .exam-item");
  await shot("exams");
  await p.click('[data-view=quizzes]');
  await p.click("[data-start]");
  await p.click("#confirmStart");
  await p.waitForSelector("#beginBtn");
  const box=await p.locator("#beginBtn").boundingBox();
  console.log(width,height,"Begin bottom",box.y+box.height);
  assert.ok(box.y+box.height<=height);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await p.click("#beginBtn");
  await p.waitForSelector("#questionScreen");
  assert.equal(await p.textContent("#questionText"),"What is 2 + 2?");
  await p.goto(host+"/404.html");
  await p.evaluate(async quiz=>{
    const {teacher}=await import("./js/teacherState.js");
    const {setSession}=await import("./js/roles.js");
    const {DEFAULT_SETTINGS}=await import("./js/utilities.js");
    const {QuizAdmin}=await import("./js/quizAdmin.js");
    const {OverviewView}=await import("./js/overview.js");
    const panel=document.createElement("section");
    const overview=new OverviewView(panel);
    overview.adminStats=overview.recentActivity=overview.recentAttempts=async()=>[];
    overview.classStats=async()=>{throw new Error("Simulated overview failure")};
    overview.render=()=>{panel.innerHTML='<button data-ov="refresh">Refresh now</button>'};
    await overview.load();
    const retry=panel.querySelector(".load-retry button");
    if(!retry||panel.querySelector(".skeleton"))throw Error("Missing overview recovery");
    overview.classStats=async()=>[];
    retry.click();
    await new Promise(resolve=>setTimeout(resolve,0));
    const refresh=panel.querySelector("[data-ov=refresh]");
    if(!refresh)throw Error("Overview retry did not render");
    overview.classStats=async()=>{throw new Error("Simulated refresh failure")};
    await overview.load();
    if(!panel.contains(refresh)||refresh.disabled)throw Error("Lost overview during refresh");
    const {PortalAdmin}=await import("./js/portalAdmin.js");
    const {normalizePortal}=await import("./js/portalCore.js");
    setSession({uid:"admin",role:"admin"});teacher.settings=DEFAULT_SETTINGS;
    teacher.quizzes.set(quiz.id,quiz);
    document.head.insertAdjacentHTML("beforeend",'<link rel="stylesheet" href="css/dashboard.css">');
    document.body.innerHTML='<main><div id="qa"></div><div id="pa"></div></main>';
    const qa=new QuizAdmin(document.querySelector("#qa"));
    window.qa=qa;qa.show();qa.selected.add(quiz.id);qa.renderSelection();
    const pa=new PortalAdmin(document.querySelector("#pa"));
    const {clearExamData}=await import("./js/examAdmin.js");
    const deletes=[];
    await clearExamData({id:"cleanup"},{batch:{delete:path=>deletes.push(path)}});
    if(deletes.join(",")!=="examGates/entry,resultGates/results,examResultList/cleanup,examConfig/cleanup")throw Error("Unexpected exam cleanup "+deletes);
    const {directory}=await import("./js/students.js");
    directory.loaded=true;
    directory.byId.set("current",{id:"current",grade:"6",section:"A",rollNo:"2",name:"Test"});
    pa.draft=normalizePortal({});pa.keys=new Map([["former",{code:"SECRET"}]]);pa.quizDraft=new Map();pa.render();
    const status=document.querySelector("[data-p=keyHealth]").textContent;
    if(!status.includes("Roll 2")||!status.includes("former")||status.includes("SECRET"))throw Error("Code mismatch warning failed");
  },quiz);
  const summary=p.locator('#pa [data-group=practice]>summary');
  const login=p.locator('#pa [data-group=login]>summary');
  await login.press("Enter");
  await p.waitForSelector("#pa [data-login=all]",{state:"attached"});
  await login.evaluate(el=>el.scrollIntoView());
  await shot("login-settings");
  assert.ok(await p.locator("#pa .policy-card").evaluateAll(cards=>cards.every(el=>el.scrollWidth<=el.clientWidth+1)));
  await login.press("Space");
  await summary.focus();
  await summary.press("Enter");
  await p.waitForSelector("#pa [data-group=practice][open]");
  await p.waitForSelector("#pa [data-practice=enabled]",{state:"attached"});
  await summary.evaluate(el=>el.scrollIntoView());
  await shot("practice-settings");
  await summary.press("Space");
  await p.waitForSelector("#pa [data-group=practice]:not([open])");
  await p.evaluate(quiz=>{void qa.editQuiz({...quiz,questionCount:200,totalMarks:350})},quiz);
  await p.waitForSelector("#eqName");
  await p.selectOption("#drawMode","random");
  await p.fill("#selectCount","201");
  await p.click(".modal-edit button[type=submit]");
  assert.match(await p.innerText(".modal-edit [data-err]"),/200/);
  await p.fill("#selectCount","25");
  assert.equal(await p.innerText("#drawSize"),"25");
  await shot("editor");
  assert.ok(await p.evaluate(()=>[...document.querySelectorAll(".me-grid,.modal-edit")].every(el=>el.scrollWidth<=el.clientWidth+1)));
  assert.ok(await p.locator("#shuffleOptions").isChecked());
  assert.ok(await p.locator("[data-login]").count()>1);
  assert.equal(await p.locator("[data-bulk=exportJson]").count(),1);
  assert.ok(await p.evaluate(()=>document.querySelector(".modal-edit").getBoundingClientRect().width<=innerWidth));
  const note="Remember to check your answers. ".repeat(32);
  await p.fill("#eqDesc",note);
  assert.ok(await p.evaluate(()=>{const e=document.querySelector("#eqDesc");return e.scrollHeight>e.clientHeight && e.clientHeight<=192}));
  await p.locator(".mark-settings summary").press("Enter");
  await p.waitForSelector(".mark-settings[open]");
  await p.evaluate(async()=>{
    const summary=document.querySelector(".mark-settings summary");
    summary.click(); summary.click();
    await new Promise(ok=>setTimeout(ok,240));
    if(!summary.parentElement.open)throw Error("Rapid reversal failed");
  });
  const switches=p.locator(".mark-settings fieldset > label.check input");
  await switches.nth(0).check();
  await p.fill("[data-policy=grace]","3");
  await switches.nth(0).uncheck();await switches.nth(0).check();
  assert.equal(await p.inputValue("[data-policy=grace]"),"3");
  await switches.nth(1).check();
  await p.check("[data-policy=hidden]");
  await p.fill("[data-policy=first]","2");await p.fill("[data-policy=cap]","5");
  await shot("penalties");
  await p.click(".modal-edit button[type=submit]");
  await p.waitForFunction(()=>window.edited?.selection?.random);
  assert.equal(await p.evaluate(()=>window.edited.description),note);
  assert.equal(await p.evaluate(()=>window.edited.markPolicy.grace),3);
  assert.deepEqual(await p.evaluate(()=>window.edited.selection),{start:1,count:25,random:true});
  await p.evaluate(async quiz=>{const {teacher}=await import("./js/teacherState.js");teacher.quizzes.set(quiz.id,quiz);window.qa.selected.add(quiz.id);},quiz);
  if(width===1366){
    await p.evaluate(async ()=>{
      const lessons=Array.from({length:25},(_,i)=>({lessonId:"unit-"+i,title:"Test "+i,grade:"6",questions:[{id:"q",question:"Q"+i,options:["one","two"],correctOptionId:"A"}]}));
      await window.qa.readFiles([new File([JSON.stringify({lessons})],"sample.json")]);
      await window.qa.doImport();
    });
    assert.match(await p.textContent("[data-q=preview]"),/24 saved · 1 failed/);
    await p.evaluate(()=>document.querySelector("[data-q=preview] button").click());
    await p.waitForFunction(()=>window.saved.length===25);
    assert.deepEqual(await p.evaluate(()=>[window.attempted.length,new Set(window.saved).size]),[26,25]);
    console.log("25-quiz preview, partial failure and retry passed");
    const invoke=action=>p.evaluate(async action=>{
      const {exportBanks}=await import("./js/quizExport.js");
      await exportBanks([{id:"quiz1"}],action,()=>{});
    },action);
    for(const kind of ["exportJson","exportExcel"]){
      const [download]=await Promise.all([p.waitForEvent("download"),invoke(kind)]);
      const bytes=fs.readFileSync(await download.path());
      if(kind==="exportJson"){
        const {parseQuestionBank}=await import("../js/questionBank.js");
        const bank=parseQuestionBank(bytes.toString(),"export.json");
        assert.deepEqual(bank.errors,[]);
        assert.equal(bank.lessons[0].questions[0].correctOptionId,"a");
      }else{
        const x=require("xlsx"),book=x.read(bytes);
        assert.equal(book.Sheets["Quiz 1"].D3.v,"4");
      }
    }
    await p.evaluate(()=>window.print=()=>{});
    for(const action of ["exportPdf","exportPdfKey"]){
      await invoke(action);
      const pageText=await p.textContent("#printRoot");
      assert.equal(pageText.includes("Answer · 4"),action==="exportPdfKey");
      if(process.env.EES_PRINT_CHECK)await p.evaluate(()=>{
        const article=document.querySelector("#printRoot article");
        article.querySelector("b").textContent+=" Explain the steps you used to check your calculation, then select the correct option below. ".repeat(2);
        for(let i=2;i<=6;i++){const copy=article.cloneNode(true);copy.querySelector("b").textContent=copy.querySelector("b").textContent.replace(/^1/,i);article.parentNode.appendChild(copy)}
      });
      const pdf=await p.pdf({format:"A4"});
      if(process.env.EES_PRINT_CHECK)fs.writeFileSync("tests/"+action+".pdf",pdf);
      assert.equal(pdf.subarray(0,4).toString(),"%PDF");
    }
    console.log("JSON reimport, Excel cell and both PDF variants passed");
    for(const action of ["exportJson","exportPdf"]){
      const download=action==="exportJson"?p.waitForEvent("download"):null;
      const counts=await p.evaluate(async action=>{
        const {exportBanks}=await import("./js/quizExport.js");
        const r=await exportBanks([{id:"quiz1"},{id:"missing"},{id:"quiz1"}],action,()=>{});
        return [r.done.length,r.failed.length,r.failed[0].item.id];
      },action);
      assert.deepEqual(counts,[1,1,"missing"]);
      if(download)assert.equal(JSON.parse(fs.readFileSync(await (await download).path(),"utf8")).lessons.length,1);
    }
    console.log("Partial JSON and print, missing bank and repeated selection passed");
  }
  await p.evaluate(async()=>{
    const {initCollapse}=await import("./js/collapse.js");initCollapse();
    const card=document.querySelector("[data-collapse]");
    const b=card.querySelector(".collapse-btn");
    b.click();b.click();b.click();
    await new Promise(ok=>setTimeout(ok,260));
    if(!card.classList.contains("is-collapsed")||b.getAttribute("aria-expanded")!=="false")throw Error("Failed to collapse dashboard");
    b.click();
    await new Promise(ok=>setTimeout(ok,260));
    if(card.classList.contains("is-collapsed")||b.getAttribute("aria-expanded")!=="true")throw Error("Failed to expand dashboard");
  });
  await p.goto(host+"/404.html");
  await p.evaluate(async html=>{
    document.head.insertAdjacentHTML("beforeend",'<link rel="stylesheet" href="css/dashboard.css">');
    document.body.innerHTML='<div class="app" id="appView">'+new DOMParser().parseFromString(html,"text/html").querySelector(".sidebar").outerHTML+'<main class="app-main"></main></div>';
    document.querySelector("#userBox").hidden=false;
    document.querySelector('[data-tab="quizzes"]').classList.add("active");
    await import("./js/sidebar.js");
  },fs.readFileSync("dashboard.html","utf8"));
  if(width<=960)await p.click("#navToggle");
  if(width===375)await p.emulateMedia({reducedMotion:"reduce"});
  await p.click(".more-toggle");
  assert.equal(await p.locator(".more-toggle").evaluate(el=>getComputedStyle(el,"::after").content),"none");
  if(width===375)assert.equal(await p.evaluate(()=>document.querySelector(".nav-more").getAnimations().length),0);
  await p.waitForSelector('[data-tab="settings"]');
  await shot("sidebar");
  await p.click("#navToggle");
  assert.equal(await p.getAttribute("#navToggle","aria-expanded"),"false");
  await shot("collapsed");
  if(width>960)assert.ok(await p.evaluate(()=>[...document.querySelectorAll(".side-nav .tab")].every(el=>el.querySelector("svg")?.getBoundingClientRect().width>=16)));
  await p.click("#navToggle");
  assert.equal(await p.getAttribute("#navToggle","aria-expanded"),"true");
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await p.goto(host+"/exam-results.html");
  await p.waitForSelector("#examEmpty");
  await p.goto(host+"/exam-results.html?published");
  await p.fill("#rPersonal","ABCDEFGH");await p.fill("#rCode","TEST1234");
  await p.click("#lookupBtn");
  await p.waitForSelector(".mark-breakdown");
  assert.match(await p.innerText(".mark-breakdown"),/Penalty.*1/);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await shot("result");
  // Simulate a restored profile, stale class entries and one failed list request.
  await p.emulateMedia({reducedMotion:"reduce"});
  await p.addInitScript(()=>{
    let tries=0;
    window.restoredProfile=async quiz=>{
      await new Promise(resolve=>setTimeout(resolve,450));
      if(!tries++)throw Error("Simulated list failure");
      return [quiz,{...quiz,id:"closed",active:false},{...quiz,id:"otherGrade",grade:"8"},
        {...quiz,id:"otherSection",openSections:["B"]},{...quiz,id:"old",archived:true}];
    };
  });
  await p.goto(host+"/index.html#exams");
  await p.waitForSelector("#examList .skeleton");
  assert.equal(await p.locator("#examList .skel").first().evaluate(el=>getComputedStyle(el).animationName),"none");
  await p.click("#examList .load-retry button");
  await p.waitForSelector("#examList .is-empty");
  await p.click("#practiceBtn");
  await p.waitForSelector(".cm-practice-row");
  assert.deepEqual(await p.locator(".cm-practice-row [data-quiz]").evaluateAll(nodes=>nodes.map(n=>n.dataset.quiz)),["quiz1"]);
  assert.deepEqual(errors,[]);
  await p.close();
 }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
