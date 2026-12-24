const {chromium}=require("playwright-core"),assert=require("node:assert/strict");
(async()=>{
 const origin="http://127.0.0.1:4174";
 const post=from=>fetch(origin+"/.netlify/functions/ees",{method:"POST",headers:{"Content-Type":"application/json",Origin:from},body:JSON.stringify({name:"studentAccess",data:{action:"login"}})});
 assert.equal((await post(origin)).status,401);
 assert.equal((await post("https://example.invalid")).status,403);
 for(const path of ["functions/school.cjs","firestore.rules","school-debug.log"])assert.equal((await fetch(origin+"/"+path)).status,404);
 const browser=await chromium.launch({channel:"chrome",headless:true});
 try{
  const page=await browser.newPage();
  await page.route("**/*",route=>{
   const u=new URL(route.request().url());
   if((u.origin===origin && route.request().method()==="GET") ||
      (u.origin==="https://www.gstatic.com" && u.pathname.startsWith("/firebasejs/")))return route.continue();
   return route.abort();
  });
  for(const url of ["/dashboard.html","/"]){
   await page.goto(origin+url);
   await page.getByText(/Live school records/).first().waitFor({timeout:12000});
   assert.equal(await page.evaluate(async()=>(await import("./js/firebase.js")).app.options.projectId),"quiz-f4828");
   if(url!=="/")await page.waitForSelector("#loginForm");
   console.log(url,"original Firebase selected");
  }
 }finally{await browser.close()}
 console.log("No real sign-ins. Cross-origin and missing-token requests rejected.");
})().catch(e=>{console.error(e);process.exitCode=1});
