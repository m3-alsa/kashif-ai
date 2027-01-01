import registry from "../../../../../packages/reader-contracts.json";
import type {Profile,Reader,ProfileInput,Session} from "../../../../../docs/api/contracts";
import {api} from "../access/api";

export type Source = keyof typeof registry;
const mappedInfo={name:"Mapped findings",title:"Field mapping",description:"Read saved findings using the original tool name, field paths and severity labels."};
export const isMapped=(source?:string)=>source?.startsWith("mapped_")===true;
export const resultKeys=["tool","address","identifier","name","severity","port","description","recommendation","cve","evidence"];
export const levelKeys=["critical","high","medium","low","info","unknown"].map(level=>"level_"+level);
export const tableSelector=(source:Source)=>source==="mapped_xlsx"?"sheet":source==="mapped_html"?"table":source==="mapped_txt"?"separator":undefined;
export const tableChoices=(key:string)=>key==="separator"?["pipe","tab","semicolon","comma"]:Array.from({length:16},(_,i)=>String(i+1));
export const usesHeaders=(source:Source)=>source==="mapped_csv"||!!tableSelector(source);
export function validResult(source:Source,defaults:ProfileInput["defaults"]){
  const entries=Object.fromEntries(defaults.map(({key,value})=>[key,value]));
  const allowed=[...resultKeys,...levelKeys,"index_rejected",...(hasRecords(source)?["records"]:[])];
  if(source==="mapped_installed"){
    if(!/^[a-z][a-z0-9-]{1,47}$/.test(entries.adapter??"")||!/^[a-f0-9]{64}$/.test(entries.stamp??""))return false;
    allowed.push("adapter","stamp");
  }
  const selector=tableSelector(source);
  if(selector){
    if(!tableChoices(selector).includes(entries[selector]))return false;
    allowed.push(selector);
  }
  if(source==="mapped_xml"&&!entries.records)return false;
  const literal=/^[\p{L}\p{N}_ .-]{1,80}$/u;
  const segment=/^[\p{L}\p{N}_ -]{1,80}(?:\[[0-9]{1,4}\])?$/u;
  if(Object.keys(entries).length!==defaults.length||!["tool","address","identifier","name","severity"].every(key=>entries[key]))return false;
  for(const {key,value} of defaults){
    if(!allowed.includes(key)||typeof value!=="string"||!value||value.trim()!==value||value.length>96)return false;
    if(source==="mapped_installed"&&key!=="tool"&&value.includes("."))return false;
    if(key==="tool"||key==="index_rejected"||usesHeaders(source)||levelKeys.includes(key)||source==="mapped_installed"){
      if(!literal.test(value))return false;
    }else{
      const parts=value.split(".");
      if(parts.length>8||parts.some((part,i)=>{
        if(source==="mapped_xml"){
          if(key==="records")return !/^[\p{L}\p{N}_-]{1,80}$/u.test(part);
          if(i===parts.length-1&&/^(?:@[\p{L}\p{N}_-]{1,79}|#text)$/u.test(part))return false;
        }
        return part.trim()!==part||!segment.test(part);
      }))return false;
    }
  }
  for(const group of [resultKeys.slice(1),levelKeys]){
    const values=group.map(k=>entries[k]?.toLowerCase()).filter(Boolean);
    if(new Set(values).size!==values.length)return false;
  }
  return levelKeys.every(key=>!entries[key]||(!entries[key].includes(".")&&
    !levelKeys.some(other=>other!==key&&other.slice(6)===entries[key].toLowerCase())));
}
export type {Profile,Reader,ProfileInput,Session};
export const hasRecords=(source:Source)=>["mapped_json","mapped_yaml","mapped_xml"].includes(source);
export const sources = {
  mapped_installed:{...mappedInfo,name:"Installed extensions",extension:".txt",media:"text/plain",format:"TXT",
    description:"Review a locally approved grammar for prefixed key-value records and pin its version."},
  mapped_html:{...mappedInfo,extension:".html",media:"text/html",format:"HTML"},
  mapped_txt:{...mappedInfo,extension:".txt",media:"text/plain",format:"TXT"},
  mapped_xlsx:{...mappedInfo,extension:".xlsx",media:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",format:"XLSX"},
  mapped_xml:{...mappedInfo,extension:".xml",media:"application/xml",format:"XML"},
  mapped_yaml:{...mappedInfo,extension:".yaml",media:"application/yaml",format:"YAML"},
  mapped_csv:{...mappedInfo,extension:".csv",media:"text/csv",format:"CSV"},
  mapped_json:{...mappedInfo,extension:".json",media:"application/json",format:"JSON"},
  mapped_jsonl:{...mappedInfo,extension:".jsonl",media:"application/x-ndjson",format:"JSONL"},
  csv:{extension:".csv",media:"text/csv",name:"Inventory",title:"Reading profiles",format:"CSV",description:"Read IP addresses and status from CSV. Commas and semicolons are detected automatically."},
  nmap:{extension:".xml",media:"application/xml",name:"Nmap",title:"Reading profiles",format:"XML",description:"Choose host and service sections and how to handle incomplete records."},
  nuclei:{extension:".jsonl",media:"application/x-ndjson",name:"Nuclei",title:"Reading profiles",format:"JSONL",description:"Define the treatment of rejected lines and the metadata retained for review."}
} as const;
// One allowlist drives navigation, upload restrictions and receipt resolution.
export const nativeSources=["nmap","nuclei"] as const satisfies readonly Source[];
export type NativeFile={file:File;source:typeof nativeSources[number]};
export const readerSources=Object.keys(registry) as Source[];
export const isSource=(key?:string):key is Source=>!!key&&Object.hasOwn(registry,key);
export const readerFor=(media:string)=>readerSources.find(key=>sources[key].media===media);
export const sourceForRelease=(media:string,release:string)=>readerSources.find(key=>
  sources[key].media===media&&registry[key].reader_release===release)??readerFor(media);
export const packages = registry as Record<Source,ProfileInput>;
export const columnKeys=["address_column","status_column"] as const;
export const isColumn=(key:string)=>columnKeys.some(k=>k===key);
export function validColumns(defaults:ProfileInput["defaults"]) {
  const pairs=defaults.filter(item=>isColumn(item.key));
  if(!pairs.length)return true;
  const names=columnKeys.map(key=>pairs.find(item=>item.key===key)?.value);
  return pairs.length===2 && names.every(name=>typeof name==="string" && name.trim()===name &&
    /^[\p{L}\p{N}_ .-]{1,80}$/u.test(name)) && names[0]?.toLowerCase()!==names[1]?.toLowerCase();
}
const captions:Record<string,string>={auto:"Automatic",delimiter:"Delimiter",hosts_services:"Hosts and services",true:"Yes",false:"No",flag:"Flag for review",reject:"Reject file"};
export const label=(key:string)=>captions[key]??key.replaceAll("_"," ").replace(/^./,c=>c.toUpperCase());
export const time=(stamp:string|null)=>stamp&&Number.isFinite(Date.parse(stamp))?new Date(stamp).toLocaleString(document.documentElement.lang==="ar"?"ar-EG":"en-GB"):"No measurement";
export const base=(source:Source)=>"/integrations/"+source;
export function link(source:Source,reader:string,revision?:string,view?:string){
  const query=new URLSearchParams({reader});
  if(revision)query.set("revision",revision);
  if(view)query.set("view",view);
  return base(source)+"?"+query;
}

export async function pages<T>(path:string) {
  const items:T[]=[];
  let cursor:string|null=null;
  do {
    const result:{items:T[];next_cursor:string|null}=await api(path+"?limit=100"+(cursor?"&cursor="+encodeURIComponent(cursor):""));
    items.push(...result.items);
    cursor=result.next_cursor;
  } while(cursor);
  return items;
}

export type Library={readers:Reader[];reader?:Reader;versions:Profile[];selected?:Profile};

export async function load(source:Source|undefined,readerId:string|null,revision:string|null):Promise<Library> {
  const readers=await pages<Reader>("readers");
  if(!source)return {readers,versions:[]};
  const matches=readers.filter(r=>r.source===source);
  let reader=readerId?matches.find(r=>r.id===readerId):matches.find(r=>r.active)??matches[0];
  let versions:Profile[]|undefined;
  // An unfinished registration must not hide an existing publication.
  if(!readerId&&!revision){
    for(const candidate of matches.filter(r=>r.active)){
      const list=await pages<Profile>("readers/"+candidate.id+"/versions");
      if(candidate===reader)versions=list;
      if(list.some(p=>p.state==="published")){
        reader=candidate;versions=list;break;
      }
    }
  }
  if((readerId||revision)&&!reader)throw new Error("Reader unavailable");
  if(!reader)return {readers,versions:[]};
  versions??=await pages<Profile>("readers/"+reader.id+"/versions");
  versions.sort((a,b)=>b.revision-a.revision);
  const id=revision??(!readerId?versions.find(v=>v.state==="published")?.id:undefined)??versions[0]?.id;
  // Redirecting a historical link to the latest publication would change its meaning.
  if(id&&!versions.some(v=>v.id===id)) throw new Error("Revision unavailable");
  const selected=id?await api<Profile>("profiles/"+id):undefined;
  if(selected&&(selected.profile_id!==reader.id||selected.version!==versions.find(v=>v.id===id)?.version))
    throw new Error("Revision changed");
  return {readers,reader,versions,selected};
}

/** Verify the static catalog at the UI boundary too. The server repeats all checks. */
export function compatible(source:Source,p:ProfileInput|Profile) {
  const pkg=packages[source], spec=p.input_spec;
  return (!isMapped(source)||validResult(source,p.defaults)) && (source!=="csv"||validColumns(p.defaults)) &&
    pkg.reader_release===p.reader_release && pkg.contract_version===p.contract_version &&
    pkg.format===p.format && Number.isSafeInteger(spec.max_bytes) && spec.max_bytes>0 &&
    spec.max_bytes<=pkg.input_spec.max_bytes &&
    pkg.input_spec.options.every(rule=>{
      const value=p.defaults.find(v=>v.key===rule.key)?.value;
      return value!==undefined && (rule.kind==="boolean"?["true","false"].includes(value):rule.choices.includes(value)) &&
        (rule.editable || (value==="true"&&!p.allowed_changes.includes(rule.key)));
    });
}
