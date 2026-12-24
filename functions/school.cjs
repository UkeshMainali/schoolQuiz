// Workstation-only server. Never include this entry point in a public build.
const fs=require("node:fs"),path=require("node:path"),http=require("node:http");
const root=path.resolve(__dirname,".."),host="127.0.0.1:4174",origin="http://"+host;
const projectId="quiz-f4828";
const mime={".html":"text/html",".js":"text/javascript",".css":"text/css",".jpg":"image/jpeg",".png":"image/png",".svg":"image/svg+xml",".webp":"image/webp",".ico":"image/x-icon",".woff2":"font/woff2",".webmanifest":"application/manifest+json"};
async function start(){
 if(process.env.NETLIFY || process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST)throw Error("Do not run from an emulator or host.");
 const folder=path.join(process.env.APPDATA,"firebase");
 const files=fs.readdirSync(folder).filter(n=>n.endsWith("_application_default_credentials.json"));
 if(files.length!==1)throw Error("Expected one signed-in Firebase CLI account.");
 process.env.GOOGLE_APPLICATION_CREDENTIALS=path.join(folder,files[0]);
 const {initializeApp,applicationDefault}=require("firebase-admin/app");
 const app=initializeApp({projectId,credential:applicationDefault()});
 const db=require("firebase-admin/firestore").getFirestore(app);
 const auth=require("firebase-admin/auth").getAuth(app);
 const web=(await import("../js/webConfig.js")).default;
 if(web.projectId!==projectId)throw Error("Wrong web project.");
 await db.collection("students").limit(1).select().get();
 try{await auth.getUser("ees-check-"+require("node:crypto").randomUUID())}
 catch(e){if(e.code!=="auth/user-not-found")throw e}
 require("./index");
 const {handler}=require("./gateway.cjs");
 const server=http.createServer(async(req,res)=>{
  const reply=(code,body="")=>{res.statusCode=code;res.end(body)};
  res.setHeader("Cache-Control","private, no-store");
  res.setHeader("X-Frame-Options","DENY");
  res.setHeader("X-Content-Type-Options","nosniff");
  res.setHeader("Cross-Origin-Resource-Policy","same-origin");
  res.setHeader("Referrer-Policy","strict-origin-when-cross-origin");
  try{
   if(req.headers.host!==host || (req.headers.origin && req.headers.origin!==origin))return reply(403);
   const url=req.url.split("?")[0];
   if(url==="/.netlify/functions/ees"){
    if(req.method!=="POST" || req.headers.origin!==origin)return reply(403);
    const chunks=[];let size=0;
    for await(const chunk of req){size+=chunk.length;if(size>1048576)return reply(413);chunks.push(chunk)}
    const r=await handler({httpMethod:"POST",headers:req.headers,body:Buffer.concat(chunks).toString("utf8")});
    res.writeHead(r.statusCode,r.headers);return res.end(r.body);
   }
   if(req.method!=="GET" && req.method!=="HEAD")return reply(405);
   const file=url==="/" ? "index.html" : url.slice(1);
   if(!/^(?:[a-z0-9-]+\.html|(?:js|css|assets)\/[\w.\/-]+)$/.test(file)||file.includes(".."))return reply(404);
   const type=mime[path.extname(file)];
   if(!type)return reply(404);
   res.setHeader("Content-Type",type+"; charset=utf-8");
   if(file==="js/webConfig.js")return reply(200,"export default "+JSON.stringify({...web,localSchool:true})+";");
   reply(200,await fs.promises.readFile(path.join(root,file)));
  }catch(e){reply(e.code==="ENOENT"?404:500)}
 });
 server.on("error",e=>{console.error("Server unavailable",e.code);process.exit(1)});
 server.listen(4174,"127.0.0.1",()=>console.log("LIVE school project ready",origin,"Press Ctrl+C to stop."));
}
start().catch(e=>{console.error("School service unavailable. Check Firebase CLI login and network.",e.code||e.name);process.exit(1)});
