// Verify the shared HTTP feedback contract without contacting a server.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const ts=require("../../apps/web/node_modules/typescript");
const read=name=>fs.readFileSync(path.resolve(__dirname,"../..",name),"utf8");
const compiled=ts.transpileModule(read("apps/web/src/features/access/api.ts"),{
  compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}
});
const api={};
new Function("exports",compiled.outputText)(api);
const locale=ts.createSourceFile("locale.tsx",read("apps/web/src/locale.tsx"),ts.ScriptTarget.Latest,true);
const dict=locale.statements.flatMap(s=>ts.isVariableStatement(s)?s.declarationList.declarations:[])
  .find(d=>d.name.text==="ar").initializer.properties;
const translations=new Map(dict.map(p=>[p.name.text,p.initializer.text]));
const contract=read("docs/api/contracts.d.ts").match(/export type Problem = \{ "code": (.*?), "message"/);
const codes=contract[1].split(" | ").map(value=>JSON.parse(value));
function message(code,field,context){
  const err=new api.Fault({code,message:"RAW_SERVER_TEXT",issues:field?[{path:field}]:[]},409);
  return api.explain(err,context);
}
const managerHint="Keep at least one active manager.";
assert.notEqual(message("invalid_transition"),managerHint);
assert.equal(message("invalid_transition",null,"disable-manager"),managerHint);
for(const code of [...codes,"unexpected"]){
  const hint=message(code);
  assert.notEqual(hint,"RAW_SERVER_TEXT");
  assert.match(translations.get(hint)??"",/[ء-ي]/,code+" · "+hint);
}
for(const field of ["/login","/phone","/email","/digital_address","/temporary_password","/replacement"]){
  assert.match(translations.get(message("invalid",field))??"",/[ء-ي]/,field);
  assert.equal(message("forbidden",field),message("forbidden"));
}
// Engagement validation must use the same translated labels as its controls.
const editorSource=read("apps/web/src/features/engagements/Editor.tsx");
const editor=ts.createSourceFile("Editor.tsx",editorSource,ts.ScriptTarget.Latest,true);
const labels=editor.statements.flatMap(s=>ts.isVariableStatement(s)?s.declarationList.declarations:[])
  .find(d=>d.name.text==="fieldLabels")?.initializer.properties;
assert.ok(labels,"Missing engagement field labels");
const fields=new Map(labels.map(p=>[p.name.text,p.initializer.text]));
for(const [,name] of editorSource.matchAll(/\bname="([^"]+)"/g)){
  assert.match(translations.get(fields.get(name))??"",/[ء-ي]/,name);
}
console.log("PASS",codes.length,"problem codes, unknown response, contextual manager hint and field errors");
