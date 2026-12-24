// Allowlist browser assets. Never publish the server, logs, backups or test fixtures.
const fs=require("node:fs");
const dir=process.env.EES_BUILD_TEST==="1" ? "tests/.build" : "dist";
fs.mkdirSync(dir,{recursive:true});
let config;
const schoolBuild=process.env.NETLIFY==="true" && process.env.SITE_ID==="42253aca-a8e5-46a9-801f-18bff3eb8543" &&
  process.env.CONTEXT==="production" && process.env.EES_RELEASE==="production" && process.env.EES_PROJECT_ID==="quiz-f4828";
if((process.env.NETLIFY==="true" && !schoolBuild) || process.env.EES_WEB_CONFIG) {
  config=JSON.parse(process.env.EES_WEB_CONFIG || "{}");
  const fields=["apiKey","projectId","authDomain","appId"];
  if(!fields.every(k=>typeof config[k]==="string" && config[k]) ||
      config.projectId!==process.env.EES_PROJECT_ID ||
      (config.projectId==="quiz-f4828" && (process.env.CONTEXT!=="production" || process.env.EES_RELEASE!=="production")))
    throw Error("Provide matching web configuration and project ID for this environment.");
  config=Object.fromEntries(fields.map(k=>[k,config[k]]));
}
for(const entry of [...fs.readdirSync(".").filter(f=>/^[a-z0-9-]+\.html$/.test(f)),"assets","js","css"])
  fs.cpSync(entry,dir+"/"+entry,{recursive:true});

if(config)fs.writeFileSync(dir+"/js/webConfig.js","export default "+JSON.stringify(config)+";\n");
