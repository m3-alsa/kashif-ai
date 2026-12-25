import type {Account, Assignment, Client, Dictionary, Engagement, Grant, Scope} from "../../../../../docs/api/contracts";
import { api } from "../access/api";

export type Data = {
  clients:Client[]; jobs:Engagement[]; client?:Client; job?:Engagement; scope?:Scope;
  grants:Grant[]; people:Account[]; staff:Assignment[]; edition?:Dictionary;
};

export const actions = {
  createClient:"New client", updateClient:"Edit client", grant:"Record authorization", revoke:"Revoke authorization",
  createEngagement:"New engagement", editEngagement:"Edit draft", addScope:"Set scope", analyst:"Assign analyst",
  reviewer:"Assign reviewer", activate:"Activate engagement", cancelEngagement:"Cancel engagement",
};
export type Intent = {kind:keyof typeof actions; grant?:Grant};

async function pages<T>(path:string) {
  const items:T[]=[];
  let cursor:string|null=null;
  do {
    const result:{items:T[];next_cursor:string|null}=await api(path+"?limit=100"+(cursor?"&cursor="+encodeURIComponent(cursor):""));
    items.push(...result.items);
    cursor=result.next_cursor;
  } while(cursor);
  return items;
}

/** Load only manager directories in the manager view. Pin staff links to their original interval. */
export async function load(manager:boolean, clientId:string|null, id:string|null, period:string|null):Promise<Data> {
  const uuid=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
  if ([id,period,clientId].some(value=>value!==null&&!uuid.test(value))) throw new Error("Invalid link");
  const jobs = await pages<Engagement>("engagements");
  const job = id ? await api<Engagement>("engagements/"+id,{period:manager?undefined:period??undefined}) : undefined;
  const scope = job?.scope_id ? await api<Scope>("engagements/"+id+"/scope",{period:job.period_id}) : undefined;
  if (!manager) return {jobs,job,scope,clients:[],grants:[],staff:[],people:[]};
  const clients = await pages<Client>("clients");
  const current = job?.client_id ?? clientId;
  const client = current ? clients.find(c=>c.id===current) : clients[0];
  const grants = client ? await pages<Grant>("clients/"+client.id+"/authorizations") : [];
  const staff = job ? await pages<Assignment>("engagements/"+id+"/assignments") : [];
  const people = job ? await pages<Account>("accounts") : [];
  const edition = (await pages<Dictionary>("dictionaries")).find(d=>d.state==="published");
  return {jobs,job,client,clients,scope,grants,staff,people,edition};
}

export function status(g:Grant, now:number) {
  if(g.revoked_at) return "revoked";
  if(Date.parse(g.ends_at)<=now) return "expired";
  return Date.parse(g.starts_at)>now ? "upcoming" : "valid";
}

// Keep the contract's Gregorian dates even when the browser defaults to another calendar.
export function date(value:string|null){
  const arabic=document.documentElement.lang==="ar";
  if(!value)return arabic?"غير محدد":"Not set";
  return new Date(value).toLocaleString(arabic?"ar-EG":"en-GB",{
    calendar:"gregory",dateStyle:"medium",timeStyle:"short"
  });
}

export function readiness(d:Data, now:number) {
  const j=d.job;
  const grant=d.grants.find(g=>g.id===d.scope?.authorization_id);
  const assignee=(role:string)=>d.staff.find(a=>a.role===role && !a.ends_at);
  const analyst=assignee("analyst"), reviewer=assignee("reviewer");
  const valid=!!grant && status(grant,now)==="valid" && grant.purpose==="assessment";
  const from=Date.parse(j?.starts_at??""), to=Date.parse(j?.ends_at??"");
  const eligible=(a?:Assignment)=>d.people.some(p=>p.id===a?.account_id && p.role===a.role && p.is_active);
  const checks:[string,boolean][]=[
    ["Active client",!!d.client?.active],
    ["Current assessment authorization and scope",valid],
    ["Current dates within authorization",!!grant && Date.parse(grant.starts_at)<=from && from<=now && now<to && to<=Date.parse(grant.ends_at)],
    ["Published dictionary selected",!!d.edition && j?.dictionary_version_id===d.edition.id],
    ["Active analyst",eligible(analyst)], ["Independent reviewer",eligible(reviewer) && analyst?.account_id!==reviewer?.account_id],
  ];
  return {checks,analyst,reviewer,valid,grant,ready:checks.every(([,ok])=>ok)};
}
