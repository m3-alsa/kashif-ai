/** A signed cursor binds the request limit. Every subrequest for a 250-row page must use the same limit. */
export async function cursorPage<P extends {items:unknown[];total:number;next_cursor:string|null}>(
  size:number,after:string|undefined,load:(limit:number,cursor:string|undefined)=>Promise<P>,active:()=>boolean,
  audit=false
):Promise<P>{
  const limit=size===250?50:size;
  if(!Number.isInteger(limit)||limit<1||limit>100)throw Error("Invalid page size");
  const first=await load(limit,after);
  let total=first.total;
  const seen=new Set([after]);
  let cursor=first.next_cursor;
  const items=[...first.items];
  for(let count=limit;cursor&&count<size;count+=limit){
    if(!active()||seen.has(cursor))throw Error("Invalidated page");
    seen.add(cursor);
    const next=await load(limit,cursor);
    // Reading audit pages appends audit events above the signed keyset. Other lists require a stable total.
    if(next.total!==total&&(!audit||next.total<total))throw Error("Changed total");
    total=next.total;
    items.push(...next.items);
    cursor=next.next_cursor;
  }
  const ids=new Set<unknown>();
  for(const item of items){
    if(!item||typeof item!=="object"||!("id" in item))continue;
    if(ids.has(item.id))throw Error("Repeated record");
    ids.add(item.id);
  }
  return {...first,items,total,next_cursor:cursor};
}
