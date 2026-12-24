const gateway = require("../../functions/gateway.cjs");
exports.handler = async event => {
  if (process.env.EES_PROJECT_ID === "quiz-f4828" &&
      event.headers?.host !== "takedigiquiz.netlify.app") {
    return {statusCode:403,headers:{"Cache-Control":"no-store"},body:'{"error":"permission-denied"}'};
  }
  return gateway.handler(event);
};
