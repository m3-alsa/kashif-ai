import type {ReportDocument,ReportSection,ReportInput} from "../../../../../docs/api/contracts";

export type Draft={document:ReportDocument;summary:string};
export type Kind=ReportSection["kind"];
export const labels={
  cover:"Cover",contents:"Table of contents",summary:"Executive summary",text:"Text section",table:"Table",
  image:"Evidence image",page_break:"Page break",findings:"Findings",inventory:"Assets and Services",
  evidence:"Evidence Index",risks:"Risks",chart:"Severity chart",recommendations:"Recommendations"
};
export const legacy=(snapshot_id:string):ReportDocument=>({
  schema:1,snapshot_id,sections:(["cover","summary","inventory","findings","recommendations","evidence"] as Kind[])
    .map(kind=>({id:kind,kind}))
});
export const bytes=(input:ReportInput)=>new TextEncoder().encode(JSON.stringify(input)).byteLength;
export type Mark=NonNullable<ReportSection["marks"]>[number];
export type Format="bold"|"italic"|"underline";
const flags:Format[]=["bold","italic","underline"];

// Keep UTF-16 offsets outside the edited span. Never transfer an old mark to replacement text.
export function rebase(marks:Mark[]|undefined,old:string,next:string){
  if(!marks?.length||old===next)return marks;
  let start=0,tail=0;
  while(start<old.length&&old[start]===next[start])start++;
  while(tail<Math.min(old.length,next.length)-start&&old[old.length-1-tail]===next[next.length-1-tail])tail++;
  if(/[\uDC00-\uDFFF]/.test(old[start]??""))start--;
  if(/[\uDC00-\uDFFF]/.test(old[old.length-tail]??""))tail--;
  const shift=next.length-old.length;
  return marks.flatMap(m=>m.end<=start?[m]:m.start>=old.length-tail?[{...m,start:m.start+shift,end:m.end+shift}]:
    [{...m,end:Math.min(m.end,start)},{...m,start:Math.max(m.start,old.length-tail)+shift,end:m.end+shift}].filter(r=>r.end>r.start));
}
export function rebaseSummary(doc:ReportDocument|undefined,old:string,next:string){
  if(!doc||old===next)return doc;
  return {...doc,sections:doc.sections.map(s=>s.kind==="summary"&&s.marks?.length?
    {...s,marks:rebase(s.marks,old,next)}:s)};
}

/** Split overlapping character styles into a single ordered run per range. */
export function formatSection(section:ReportSection,flag:Format,start:number,end:number):ReportSection{
  if(start===end)return {...section,[flag]:!section[flag]};
  const marks=section.marks??[];
  const edges=[...new Set([start,end,...marks.flatMap(m=>[m.start,m.end])])].sort((a,b)=>a-b);
  const formatted:Mark[]=[];
  for(let i=1;i<edges.length;i++){
    const from=edges[i-1],to=edges[i];
    const prior=marks.find(m=>m.start<=from&&m.end>=to);
    const run:Mark={...prior,start:from,end:to};
    if(from>=start&&to<=end)run[flag]=!(prior?.[flag]??section[flag]??false);
    if(!flags.some(f=>run[f]!==undefined))continue;
    const last=formatted.at(-1);
    if(last&&last.end===from&&flags.every(f=>last[f]===run[f]))last.end=to;
    else formatted.push(run);
  }
  return {...section,marks:formatted};
}

export async function imageData(file:File){
  if(!["image/png","image/jpeg"].includes(file.type)||file.size>32768||file.size<32)throw Error();
  const url=await new Promise<string>((resolve,reject)=>{
    const reader=new FileReader();
    reader.onerror=()=>reject(Error());
    reader.onload=()=>resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
  const image=new Image();
  image.src=url;
  await image.decode();
  if(image.width>2048||image.height>2048)throw Error();
  return url;
}
