import {levelKeys,resultKeys,type ProfileInput} from "./library";

type Example=Record<string,string>;
const aliases:Record<string,string[]>={
  address:["address","host","hostname","ip","device ip","العنوان"],
  identifier:["identifier","id","code","rule","المعرف"],
  name:["title","name","finding","الاسم"],severity:["severity","risk","level","الخطورة"],
  port:["port","المنفذ"],description:["description","details","الوصف"],cve:["cve"],
  recommendation:["recommendation","fix","التوصية"],evidence:["evidence","proof","الدليل"]
};

// Scratch data is never part of a request. Other formats can be represented by a
// small table whose headers are literal paths relative to a single record.
export function examples(raw:string):Example[]{
  if(!raw.trim()||raw.length>8192)return [];
  try{
    const lines=raw.trim().split(/\r?\n/);
    if(/^[\[{]/.test(raw.trim())){
      let data:unknown;
      try{data=JSON.parse(raw);}catch{data=lines.map(line=>JSON.parse(line));}
      const rows=Array.isArray(data)?data:[data];
      if(rows.length>5)return [];
      return rows.map(record=>{
        const out:Example=Object.create(null);
        function walk(value:unknown,path:string,depth:number){
          if(depth>8||Object.keys(out).length>64)throw Error();
          if(value===null)return;
          if(Array.isArray(value))value.forEach((v,i)=>walk(v,path+"["+i+"]",depth+1));
          else if(typeof value==="object")for(const [name,v] of Object.entries(value)){
            if(/[.\[\]]/.test(name))throw Error();
            walk(v,path?path+"."+name:name,depth+1);
          }else if(path)out[path]=String(value);
        }
        walk(record,"",0);
        return out;
      });
    }
    const sep=["\t","|",";",","].find(c=>lines[0].includes(c));
    if(!sep||lines.length>6||raw.includes('"'))return [];
    const names=lines.shift()!.split(sep).map(s=>s.trim());
    if(names.some(name=>!name)||names.length>64||new Set(names.map(x=>x.toLowerCase())).size!==names.length)return [];
    return lines.map(line=>{
      const cells=line.split(sep);
      if(cells.length!==names.length)throw Error();
      return Object.fromEntries(names.map((name,i)=>[name,cells[i]]));
    });
  }catch{return [];}
}

export function suggest(value:ProfileInput,row:Example):ProfileInput{
  const defaults=value.defaults.filter(pair=>!Object.hasOwn(aliases,pair.key));
  for(const [key,labels] of Object.entries(aliases)){
    const matches=Object.keys(row).filter(path=>labels.includes(path.split(".").at(-1)!.replace(/^@/,"").toLowerCase()));
    if(matches.length===1)defaults.push({key,value:matches[0]});
  }
  return {...value,defaults};
}

export function preview(row:Example,value:ProfileInput){
  const paths=Object.fromEntries(value.defaults.map(p=>[p.key,p.value]));
  const read=(key:string)=>Object.hasOwn(row,paths[key])?row[paths[key]].trim():"";
  const missing=resultKeys.slice(1,5).filter(k=>!read(k));
  const port=read("port");
  if(port&&(!/^[0-9]{1,5}$/.test(port)||+port<1||+port>65535))missing.push("port");
  const risk=read("severity").toLowerCase();
  const level=risk&&levelKeys.find(k=>k.slice(6)===risk||paths[k]?.toLowerCase()===risk)?.slice(6);
  if(risk&&!level)missing.push("severity");
  return {missing,level:missing.length?undefined:level};
}
