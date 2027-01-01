const fs=require("node:fs");
const path=require("node:path");
const ts=require("../../apps/web/node_modules/typescript");
const root=path.resolve(__dirname,"../../apps/web/src");
function parse(name){
  return ts.createSourceFile(name,fs.readFileSync(path.join(root,name),"utf8"),ts.ScriptTarget.Latest,true);
}
function dictionary(file,variable){
  return parse(file).statements.flatMap(s=>ts.isVariableStatement(s)?s.declarationList.declarations:[])
    .find(d=>d.name.text===variable).initializer;
}
const scanLabels=dictionary("features/scan/labels.ts","scanLabels");
const keys=new Set(dictionary("locale.tsx","ar").properties.flatMap(p=>{
  if(!ts.isSpreadAssignment(p))return [p.name.text];
  if(p.expression.text!=="scanLabels")throw Error("Unknown translation source");
  return scanLabels.properties.map(label=>label.name.text);
}));
const attributes=new Set(["title","placeholder","alt","aria-label","aria-description"]);
// Product names, protocol identifiers, examples and stable record prefixes stay literal.
// Never exempt a missing translation key even when it matches a technical label.
const exceptions=new Set([
  "KASHIF","AI","UTC","English","kashif AI","name@example.org","OpenAPI","OpenAPI JSON","API","CSV",
  "Nmap ·","Nuclei ·","Nmap XML · Nuclei JSONL","JSON","JSONL","XML","· Word / PDF","KASHIF AI /",
  "Nmap","Nuclei","SHA-256","SHA-256 ·","· SHA-256","MiB","Asia/Riyadh",
  "host.status","host.address","template-id","matched-at","kashif-recovery-",
  "GiB","· REST",".json","→ r","API ·",
  "F-","EV-","v","· v","r","· r","P","SA","A","B",
]);
let failures=0;
for(const name of fs.readdirSync(root,{recursive:true}).filter(f=>f.endsWith(".tsx"))){
  const file=parse(name);
  function check(node){
    let kind;
    // CSS selectors and machine state must keep the same codes in both languages.
    if(ts.isJsxAttribute(node)&&node.name.text.startsWith("data-")&&
      node.initializer&&ts.isJsxExpression(node.initializer)&&node.initializer.expression&&
      ts.isCallExpression(node.initializer.expression)&&node.initializer.expression.expression.getText(file)==="t"){
      console.error(name,node.name.text,"translated data attribute");
      failures++;
    }
    if(ts.isJsxText(node))kind="literal";
    if(ts.isStringLiteral(node)){
      let branch=node;
      // Follow visible fragments such as "Upload "+format, but never treat a
      // fragment inside t(prefix+format) as a complete dictionary key.
      let fragment=false;
      while(ts.isBinaryExpression(branch.parent)&&branch.parent.operatorToken.kind===ts.SyntaxKind.PlusToken){
        fragment=true;
        branch=branch.parent;
      }
      while((ts.isConditionalExpression(branch.parent)&&branch!==branch.parent.condition)||
        (ts.isBinaryExpression(branch.parent)&&branch===branch.parent.right&&
          [ts.SyntaxKind.BarBarToken,ts.SyntaxKind.QuestionQuestionToken,ts.SyntaxKind.AmpersandAmpersandToken]
            .includes(branch.parent.operatorToken.kind)))branch=branch.parent;
      const parent=branch.parent;
      if(!fragment&&ts.isCallExpression(parent)&&parent.expression.getText(file)==="t"&&!keys.has(node.text))kind="missing";
      if(ts.isCallExpression(parent)&&parent.expression.getText(file)==="window.confirm")kind="dialog";
      if(ts.isJsxAttribute(parent)&&attributes.has(parent.name.text))kind="attribute";
      if(ts.isJsxExpression(parent)&&(!ts.isJsxAttribute(parent.parent)||attributes.has(parent.parent.name.text)))kind="expression";
    }
    if(kind){
      const text=node.text.trim();
      if(/[a-z]/i.test(text)&&(kind==="missing"||!exceptions.has(text))){
        console.error(name+":"+(file.getLineAndCharacterOfPosition(node.getStart(file)).line+1),kind,text);
        failures++;
      }
    }
    ts.forEachChild(node,check);
  }
  check(file);
}
// These workflow enums appear via title(code), outside literal JSX checks.
const contracts=parse("../../../docs/api/contracts.d.ts");
for(const [model,field] of Object.entries({Task:"state",Operation:"state",Attempt:"outcome",Output:"state",Reading:"state"})){
  const definition=contracts.statements.find(s=>ts.isTypeAliasDeclaration(s)&&s.name.text===model);
  const values=definition.type.members.find(m=>m.name.text===field).type.types;
  for(const entry of values){
    const key=entry.literal.text.replaceAll("_"," ").replace(/^./,c=>c.toUpperCase());
    const label=model==="Reading"&&key!=="Running"?"Reading "+key.toLowerCase():key;
    if(!keys.has(label)){
      console.error(model,field,"missing",label);
      failures++;
    }
  }
}
if(failures)process.exitCode=1;
else console.log("PASS static JSX, literal keys and workflow contract labels");
