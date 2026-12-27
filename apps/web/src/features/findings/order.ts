import type {Finding} from "../../../../../docs/api/contracts";
import {levels} from "./data";

export const titles={title:"Finding",severity:"Severity",asset_name:"Asset",source:"Source",verdict:"Status",last_seen:"Last seen"};
export type Column=keyof typeof titles;
export const columns=Object.keys(titles) as Column[];
type Rule={key:Column;desc:boolean};

/** Existing sort and dir links remain valid. Unsupported fields never reach the query. */
export function ordering(query:URLSearchParams){
  const first=columns.find(key=>key===query.get("sort"));
  const rules:Rule[]=first?[{key:first,desc:query.get("dir")==="desc"}]:[];
  if(first)for(const raw of (query.get("then")??"").split(",").slice(0,2)){
    const key=columns.find(k=>k===raw.replace(/^-/,""));
    if(key&&!rules.some(r=>r.key===key))rules.push({key,desc:raw.startsWith("-")});
  }
  return rules;
}

export const encodeOrder=(rules:Rule[])=>rules.map(r=>(r.desc?"-":"")+r.key).join(",");

export function toggleOrder(rules:Rule[],key:Column,append:boolean){
  const current=rules.find(r=>r.key===key);
  const rule={key,desc:current?!current.desc:key==="last_seen"};
  const next=!append?[rule]:current?rules.map(r=>r.key===key?rule:r):[...rules.slice(0,2),rule];
  return {sort:next[0].key,dir:next[0].desc?"desc":"asc",then:encodeOrder(next.slice(1))};
}

/** Only training items are local. Live results arrive in the server's order. */
export function compareTraining(a:Finding,b:Finding,rules:Rule[]){
  for(const {key,desc} of rules){
    const left=a[key],right=b[key];
    if(!left&&!right)continue;
    if(!left||!right)return !left?1:-1;
    const delta=key==="severity"?levels.indexOf(a.severity)-levels.indexOf(b.severity):
      key==="last_seen"?Date.parse(left)-Date.parse(right):left.localeCompare(right);
    if(delta)return desc?-delta:delta;
  }
  return a.id.localeCompare(b.id);
}
