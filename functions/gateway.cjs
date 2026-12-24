const {getAuth}=require("firebase-admin/auth");

const codes={"invalid-argument":400,"unauthenticated":401,"permission-denied":403,"failed-precondition":409};
function response(statusCode,data) {
  return {statusCode,headers:{"Content-Type":"application/json","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"},body:JSON.stringify(data)};
}
exports.handler=async event=>{
  if(event.httpMethod!=="POST")return response(405,{error:"invalid-argument"});
  if(!/^application\/json(?:;|$)/i.test(event.headers["content-type"]||"") || event.isBase64Encoded)
    return response(415,{error:"invalid-argument"});
  if(!event.body || Buffer.byteLength(event.body)>1024*1024)return response(413,{error:"invalid-argument"});
  let body;
  try {body=JSON.parse(event.body)} catch {return response(400,{error:"invalid-argument"})}
  if(!["studentAccess","studentQuizzes","quizBank"].includes(body?.name))return response(400,{error:"invalid-argument"});
  const bearer=/^Bearer ([^\s]+)$/.exec(event.headers.authorization||"");
  if(!bearer)return response(401,{error:"unauthenticated"});
  let services;
  try {services=require("./index")} catch {return response(503,{error:"unavailable"})}
  let token;
  try {token=await getAuth().verifyIdToken(bearer[1],true)}
  catch {return response(401,{error:"unauthenticated"})}
  try {
    const data=await services[body.name].run({auth:{uid:token.uid},data:body.data});
    return response(200,{data});
  } catch(e) {
    if(Object.hasOwn(codes,e.code))return response(codes[e.code],{error:e.code,message:e.message});
    console.error("School service failed",body.name,typeof e.code==="number"?e.code:"internal");
    return response(500,{error:"internal"});
  }
};
