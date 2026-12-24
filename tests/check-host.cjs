const assert=require("node:assert/strict"),fs=require("node:fs");
const host=process.argv[2],live=host==="https://takedigiquiz.netlify.app";
if(!live&&!/^https:\/\/[a-f0-9]{24}--takedigiquiz\.netlify\.app$/.test(host))throw Error("Unexpected host");
(async()=>{
 const root=live?"dist":"tests/.build",files=fs.readdirSync(root,{recursive:true}).filter(f=>fs.statSync(root+"/"+f).isFile());
 let cursor=0;
 await Promise.all(Array.from({length:6},async()=>{
  while(cursor<files.length){
   const file=files[cursor++].replaceAll("\\","/");
   const r=await fetch(host+"/"+file);
   assert.ok(r.ok || (file==="404.html"&&r.status===404),file+" "+r.status);
   const buf=Buffer.from(await r.arrayBuffer()),src=fs.readFileSync(root+"/"+file);
   if(file.endsWith(".html")){
    const scripts=b=>Array.from(b.toString().matchAll(/<script[^>]*src=["']([^"']+)["']/gi),m=>m[1]);
    assert.deepEqual(scripts(buf),scripts(src),file);
    assert.ok(buf.toString().includes("<title>"),file);
   }else assert.ok(buf.equals(src),file+" differs");
  }
 }));
 console.log(files.length,"public assets checked");
 for(const f of ["functions/index.js","tests/staging.cjs","firestore.rules","netlify.toml","school-release.patch",".env"]){
  const r=await fetch(host+"/"+f);assert.equal(r.status,404,f);
 }
 const url=host+"/.netlify/functions/ees";
 for(const header of ["","Bearer invalid"]){
  const r=await fetch(url,{method:"POST",headers:{"content-type":"application/json",authorization:header},body:JSON.stringify({name:"studentAccess",data:{action:"login"}})});
  console.log(header?"Invalid token":"No token",r.status);
  assert.ok(live?r.status===401:[401,403,503].includes(r.status));
 }
 console.log("Private resources protected and anonymous requests rejected");
})().catch(e=>{console.error(e.message);process.exitCode=1});
