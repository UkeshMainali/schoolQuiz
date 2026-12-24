import assert from "node:assert/strict";
import {importQueue} from "../js/importQueue.js";
import {adjustScore} from "../js/adjustments.js";
import {buildRandomOrder} from "../js/randomizer.js";
import {parseQuestionBank,buildQuiz} from "../js/questionBank.js";
globalThis.window={crypto:globalThis.crypto};
const commits=new Set();
const items=Array.from({length:25},(_,i)=>i);
const first=await importQueue(items,async id=>{
 if(id===9)throw Error("Denied");
 commits.add(id);
},()=>{});
assert.equal(first.saved.length,24);
assert.equal(first.failed[0].item,9);
await importQueue(first.failed.map(x=>x.item),async id=>{assert(!commits.has(id));commits.add(id)},()=>{});
assert.equal(commits.size,25);
const policy={hidden:true,fullscreen:true,free:3,first:2,repeat:1,cap:5,grace:2};
const events=Array.from({length:12},(_,i)=>({type:"tab_hidden",at:new Date(i*3000).toISOString()}));
for(const [n,penalty] of [[0,0],[3,0],[4,2],[5,3],[11,5]]){
 const result=adjustScore(7,policy,events.slice(0,n));
 assert.equal(result.penaltyMarks,penalty);
 assert.equal(result.obtainedMarks,9-penalty);
 assert.deepEqual(adjustScore(7,policy,events.slice(0,n)),result);
}
assert.equal(adjustScore(0,policy,events).obtainedMarks,0);
assert.equal(adjustScore(0,{...policy,negative:true},events).obtainedMarks,-3);
assert.equal(adjustScore(1,policy,[events[0],{...events[0],type:"fullscreen_exit"},{...events[2],type:"window_blur"}]).incidents,1);
const lesson=(id,question)=>({lessonId:id,title:id,grade:"6",questions:[{id:"q1",question,options:["a","b"],correctOptionId:"A",marks:2,explanation:"reason"}]});
const {lessons,errors}=parseQuestionBank({lessons:[lesson("one","First"),lesson("two","Second"),lesson("three","First")]});
assert.deepEqual(errors,[]);
const {quiz,warnings}=buildQuiz(lessons,{merge:true,grade:"6",title:"Review"});
assert.equal(quiz.questions.length,2);
assert.equal(warnings.length,1);
assert.equal(quiz.questions[0].explanation,"reason");
for(const shuffleQuestions of [false,true])for(const shuffleOptions of [false,true]){
 const {order,optionOrder}=buildRandomOrder({...quiz,shuffleQuestions,shuffleOptions});
 if(!shuffleQuestions)assert.deepEqual(order,quiz.questions.map(q=>q.id));
 for(const q of quiz.questions){
   assert.ok(optionOrder[q.id].includes(q.correctOptionId));
   if(!shuffleOptions)assert.deepEqual(optionOrder[q.id],["A","B"]);
 }
}
console.log("Retry, score thresholds, cap, negative floor, grouping, merge and independent shuffle checks passed");
const long="a".repeat(80);
const sameText=parseQuestionBank({lessons:[lesson("one","Prompt"),lesson("two","Prompt")]});
sameText.lessons[1].questions[0].correctOptionId="B";
const distinct=buildQuiz(sameText.lessons,{merge:true,grade:"6"});
assert.equal(distinct.quiz.questions.length,2);
const longIds=buildQuiz([{lessonId:long,title:"Length",questions:[{id:"1",text:"One"},{id:"2",text:"Two"}]}],{merge:true,grade:"6"}).quiz.questions;
assert.equal(new Set(longIds.map(q=>q.id)).size,2);
assert.ok(longIds.every(q=>q.id.length<=80));
console.log("Distinct answer variants and long merged IDs passed");
