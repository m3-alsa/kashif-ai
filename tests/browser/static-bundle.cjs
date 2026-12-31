// Serve the test SPA directly from its build, without a server or a live API.
const path = require("node:path");
const fs = require("node:fs");
const types = {js:"text/javascript",css:"text/css",html:"text/html",woff2:"font/woff2",png:"image/png"};
module.exports = function respond(req,root,route){
  const p=new URL(req.url()).pathname;
  const file=p===route?"index.html":p.slice(1);
  if(!/^(assets\/[\w.-]+|index\.html|\w+\.(png|ico))$/.test(file)||!fs.existsSync(path.join(root,file)))return req.abort();
  return req.respond({contentType:types[file.split(".").pop()]||"application/octet-stream",body:fs.readFileSync(path.join(root,file))});
};
