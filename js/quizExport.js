import { auth, db, doc, runTransaction, Timestamp, quizBank } from "./firebase.js";
import { escapeHtml as esc, downloadFile } from "./utilities.js";
import { printHtml } from "./print.js";
import { loadXlsx } from "./bankFormats.js";

import {session,isAdmin,displayName} from "./roles.js";
import {toQuizContent,toAnswerKey,toQuizMeta} from "./questionBank.js";

// Only full owners and assigned administrators can use the direct read.
// A shared export is always checked by the callable, including tab grants.
async function readBank(item,action) {
  if (!isAdmin() && item.ownerId!==session.teacherId) return quizBank({id:item.id,action});
  return runTransaction(db,async tx=>{
    const uid=auth.currentUser?.uid;
    if (!uid) throw Error("Sign in again.");
    const get=async (col,id=item.id)=>(await tx.get(doc(db,col,id))).data();
    const staff=await get("teachers",uid), q=await get("quizzes");
    if (!q) throw Error("Quiz no longer exists.");
    if (!staff || (staff.status||"active")!=="active" ||
        !(staff.role==="admin" || (staff.role==="teacher" && (staff.teacherId||uid)===q.ownerId)))
      throw Error("Quiz access changed. Refresh your list.");
    const content=q.questions || (await get("quizContent"))?.questions;
    const key=(await get("answerKeys"))?.questions || q.questions;
    if (!Array.isArray(content)||!Array.isArray(key)||!content.length||key.length!==content.length)
      throw Error("Incomplete question bank. Check the source file.");
    const byId=new Map(key.map(x=>[x.id,x]));
    if(byId.size!==key.length||content.some(x=>!x?.id||!byId.has(x.id)))throw Error('Question and answer IDs differ.');
    const questions=content.map(x=>({...x,...byId.get(x.id),text:x.text||x.question||"",question:x.text||x.question||""}));
    const bank={lessonId:item.id,questions,grade:'',subject:''};
    for(const field of ["title","grade","subject","description","version","passPercent","durationMin","sections","assessmentType","selection","shuffleQuestions","shuffleOptions","minTimeMin","minQuestionSec","markPolicy","sourceQuizIds","testKey","merged","lessons"])
      if(q[field]!=null)bank[field]=q[field];
    return bank;
  });
}

function validate(bank) {
  if(!bank?.title || !Array.isArray(bank.questions) || !bank.questions.length)throw Error("Missing title or questions.");
  const ids=new Set();
  for(const q of bank.questions){
    if(!q?.id || ids.has(q.id)||!q.text)throw Error("Missing or repeated question ID or missing text.");
    ids.add(q.id);
    q.type ||= "mcq"; q.marks ??= 1;
    if(q.type==="short_answer"){
      if(!Array.isArray(q.acceptedAnswers)||!q.acceptedAnswers.length)throw Error("Missing accepted answers for "+q.id);
      q.trimWhitespace??=true;q.caseSensitive??=false;
    }else if(!Array.isArray(q.options)||!q.options.some(o=>o.id===q.correctOptionId))throw Error("Missing answer for "+q.id);
  }
  return bank;
}

async function duplicate(bank,id) {
  const ownerId=session.teacherId, ownerName=displayName(), at=Timestamp.now();
  const copy={...bank,title:(bank.title.slice(0,110)+" (copy)")};
  const assigned=session.classes[bank.grade]||[];
  const sections=isAdmin()?bank.sections||[]:assigned.filter(x=>!bank.sections?.length||bank.sections.includes(x));
  if(!isAdmin()&&!sections.length)throw Error("No assigned section for this grade. Ask the Admin to assign one.");
  const meta={...toQuizMeta(copy),ownerId,creatorId:ownerId,ownerName,creatorName:ownerName,createdBy:ownerName,
    ownerRole:isAdmin()?"admin":"teacher",sections,categoryId:"",active:false,archived:false,shares:{},sharedWith:[],
    createdAt:at,importedAt:at,sourceQuizIds:[bank.lessonId]};
  for(const k of ["selection","durationMin","minTimeMin","minQuestionSec","markPolicy","shuffleQuestions","shuffleOptions","assessmentType","testKey","passPercent"])
    if(bank[k]!=null)meta[k]=bank[k];
  await runTransaction(db,async tx=>{
    const ref=doc(db,"quizzes",id),existing=(await tx.get(ref)).data();
    if(existing){
      if(existing.creatorId===ownerId && existing.sourceQuizIds?.[0]===bank.lessonId)return;
      throw Error("Copy ID already in use.");
    }
    tx.set(ref,meta);
    tx.set(doc(db,"quizContent",id),toQuizContent(copy));
    tx.set(doc(db,"answerKeys",id),{...toAnswerKey(copy),importedAt:at});
  });
}

const correct = q => q.type === "short_answer" ? q.acceptedAnswers.join(" / ") :
  q.options.find(o => o.id === q.correctOptionId)?.text || "";

export async function exportBanks(items, action, progress) {
  if(action==="merge"){
    const lessons=[];
    for(const item of items){
      progress("Reading quiz "+(lessons.length+1)+" of "+items.length);
      lessons.push(validate(await readBank(item,action)));
    }
    return lessons;
  }
  const jobs=[...new Map(items.map(item=>[item.id,item])).values()];
  const lessons=[],failed=[],done=[];
  const grant=action==="duplicate"?"merge":action==="exportPdfKey"?"exportPdf":action;
  for(const item of jobs){
    progress("Processing "+(done.length+failed.length+1)+" of "+jobs.length+" · "+(item.title||item.id));
    const job=action==="duplicate"&&!item.copyId?{...item,copyId:"copy-"+crypto.randomUUID()}:item;
    try {
      const bank=validate(await readBank(job,grant));
      if(action.startsWith("exportPdf")){
        for(const question of bank.questions)if(question.image && /^(https:\/\/|data:image\/(png|jpeg|webp);base64,)/i.test(question.image)){
          const image=new Image();image.src=question.image;
          await image.decode().catch(()=>{throw Error("Could not load the illustration for "+question.id);});
        }
      }
      if(action==="duplicate")await duplicate(bank,job.copyId);
      else lessons.push(bank);
      done.push(job);
    }catch(error){
      console.error("Quiz operation",action,item.id,error.code,error.message);
      failed.push({item:job,message:error.code==="functions/internal"?"Quiz service unavailable. Check the quizBank deployment and logs.":error.message});
    }
    await new Promise(resolve=>setTimeout(resolve,0));
  }
  const result={done,failed};
  if(!lessons.length)return result;
  const name=lessons.length===1 ? lessons[0].title.replace(/[^\p{L}\p{N} _-]/gu,"").trim().slice(0,90)||"quiz" : "EES-"+lessons.length+"-quizzes";
  if(action==="exportJson"){
    const parts=['{"lessons":['];
    for(const [i,lesson] of lessons.entries()){
      if(i)parts.push(",");
      parts.push(JSON.stringify(lesson));
      if(i%4===3)await new Promise(resolve=>setTimeout(resolve,0));
    }
    parts.push("]}");
    downloadFile(name+".json",new Blob(parts,{type:"application/json"}),"application/json");
  }
  else if (action === "exportExcel") {
    const x = await loadXlsx(), book = x.utils.book_new();
    lessons.forEach((l,i) => {
      const rows = [[l.title],["No.","Question","Options","Correct answer","Marks","Explanation"]];
      l.questions.forEach((q,j)=>rows.push([j+1,q.text,(q.options||[]).map(o=>o.id+". "+o.text).join(" | "),correct(q),q.marks,q.explanation||""]));
      const sheet = x.utils.aoa_to_sheet(rows);
      sheet["!cols"] = [7,60,60,30,10,45].map(wch=>({wch}));
      x.utils.book_append_sheet(book,sheet,"Quiz "+(i+1));
    });
    x.writeFile(book,name+".xlsx");
  } else {
    const answers = action === "exportPdfKey";
    await printHtml(lessons.map(l=>`<section class="bank-print"><div class="bank-kicker">EES · ${answers?"Answer key":"Question paper"}</div><h1>${esc(l.title)}</h1>
      <p>Grade ${esc(l.grade)} · ${esc(l.subject)} · ${l.questions.length} ${l.questions.length===1?"question":"questions"}</p>
      ${l.questions.map((q,j)=>`<article>
      <b>${j+1}. ${esc(q.text)} (${esc(q.marks)})</b>
      ${q.image && /^(https:\/\/|data:image\/(png|jpeg|webp);base64,)/i.test(q.image) ? `<img alt="Question illustration" src="${esc(q.image)}">` : ""}
      ${(q.options||[]).map((o,k)=>`<div>${String.fromCharCode(65+k)}. ${esc(o.text)}</div>`).join("")}
      ${answers ? `<strong>Answer · ${esc(correct(q))}</strong>${q.explanation?`<div>${esc(q.explanation)}</div>`:""}` : ""}</article>`).join("")}</section>`).join(""));
  }
  return result;
}
