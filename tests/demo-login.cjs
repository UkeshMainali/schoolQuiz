const {chromium}=require("playwright-core"),assert=require("node:assert/strict");
module.exports=(async()=>{
 const browser=await chromium.launch({channel:"chrome",headless:true});
 try{
  for(const staff of ["admin","owner",false]){
   const page=await browser.newPage();
   page.setDefaultTimeout(15000);
   await page.route("**/*",route=>{
    const u=new URL(route.request().url());
    return (u.hostname==="127.0.0.1" && ["4173","8080","9099"].includes(u.port)) ||
      (u.hostname==="www.gstatic.com" && u.pathname.startsWith("/firebasejs/")) ? route.continue():route.abort();
   });
   page.on("pageerror",e=>console.error(e.message));
   await page.addInitScript(()=>localStorage.setItem("cq_profile",JSON.stringify({name:"Other",grade:"6",section:"A",roll:"9"})));
   await page.goto("http://127.0.0.1:4173/"+(staff?"dashboard.html":""));
   await page.getByText(/Local demo · Sample/).first().waitFor();
   assert.equal(await page.evaluate(async()=>(await import("./js/firebase.js")).app.options.projectId),"demo-ees");
   if(staff){
    await page.fill("#loginEmail",staff);
    await page.fill("#loginPassword","Demo-test-123!");
    await page.click("#loginBtn");
    await page.waitForSelector("#appView");
    console.log(staff==="admin"?"Admin":"Teacher","username login passed");
   }else{
    await page.fill("#rollNo","1");
    await page.selectOption("#grade","6",{force:true});
    await page.selectOption("#section","A",{force:true});
    await page.waitForFunction(()=>document.querySelector("#saveProfileBtn").textContent==="Yes, this is me");
    await page.click("#saveProfileBtn");
    await page.fill("#idField","STAGE123");await page.click(".cd-ok");
    await page.waitForSelector("#homeView");
    assert.equal(await page.innerText("#profileName"),"Staging Student");
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem("cq_profile")).name),"Other");
    console.log("Student confirmation, code login and cache separation passed");
   }
   await page.close();
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
