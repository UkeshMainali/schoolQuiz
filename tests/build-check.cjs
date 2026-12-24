const fs=require("node:fs"),assert=require("node:assert/strict");
const {spawnSync}=require("node:child_process");
function build(projectId,env={}) {
  const web={projectId,authDomain:projectId+".firebaseapp.com",apiKey:"example",appId:"example",private_key:"SECRET_SENTINEL"};
  return spawnSync(process.execPath,["tests/build-site.cjs"],{encoding:"utf8",env:{...process.env,EES_BUILD_TEST:"1",NETLIFY:"true",CONTEXT:"deploy-preview",EES_RELEASE:"staging",EES_SERVICE_ACCOUNT:"SECRET_SENTINEL",EES_PROJECT_ID:projectId,EES_WEB_CONFIG:JSON.stringify(web),...env}});
}
assert.notEqual(build("quiz-f4828",{EES_RELEASE:"production"}).status,0);
assert.notEqual(build("demo-ees",{EES_PROJECT_ID:"other"}).status,0);
const r=build("demo-ees");assert.equal(r.status,0,r.stderr);
assert.ok(fs.existsSync("tests/.build/404.html"));
const config=fs.readFileSync("tests/.build/js/webConfig.js","utf8");
assert.match(config,/demo-ees/);
for(const file of fs.readdirSync("tests/.build",{recursive:true})){
  assert.doesNotMatch(file,/^(?:tests|functions|netlify|data|node_modules|firestore)/);
  if(/\.(js|html|css|json)$/.test(file))assert.doesNotMatch(fs.readFileSync("tests/.build/"+file,"utf8"),/SECRET_SENTINEL|quiz-f4828|BEGIN PRIVATE KEY/);
}
console.log("Preview rejects live and mismatched projects. Synthetic build contains only public configuration.");
