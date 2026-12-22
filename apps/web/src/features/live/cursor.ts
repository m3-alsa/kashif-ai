import type {Delta,Event as Frame,Job} from "../../../../../docs/api/contracts";

/** Per-job ordered merge. At most one REST read, even if a missing frame arrives live. */
export function cursor(job:string,initial:number,read:(after:number)=>Promise<Delta>,
  apply:(e:Frame)=>void,snapshot:(job:Job)=>void,reset:()=>void){
  let after=initial,target=initial,reading=false,stopped=false;
  const pending=new Map<number,Frame>(),seen=new Map<number,string>();
  function stop(){stopped=true;pending.clear();}
  function fail(){if(!stopped){stop();reset();}}
  function insert(e:Frame){
    if(e.job_id!==job||e.contract_version!==1||!Number.isSafeInteger(e.sequence)||e.sequence<1||!e.event_id)return fail();
    const prior=seen.get(e.sequence)??pending.get(e.sequence)?.event_id;
    if(prior&&prior!==e.event_id)return fail();
    if(e.sequence<=after)return;
    pending.set(e.sequence,e);
    target=Math.max(target,e.sequence);
    if(pending.size>1024)fail();
  }
  function drain(){
    while(!stopped&&pending.has(after+1)){
      const e=pending.get(++after)!;
      pending.delete(after);
      seen.set(after,e.event_id);
      if(seen.size>512)seen.delete(seen.keys().next().value!);
      apply(e);
    }
  }
  async function recover(){
    if(stopped||reading)return;
    drain();
    if(after>=target)return;
    reading=true;
    try{
      while(!stopped&&after<target){
        const delta=await read(after);
        if(stopped)return;
        if(delta.through<=after)return fail();
        if(delta.mode==="snapshot"){
          const s=delta.snapshot;
          if(!s||s.id!==job||s.last_seq!==delta.through)return fail();
          after=s.last_seq;
          for(const n of pending.keys())if(n<=after)pending.delete(n);
          snapshot(s);
        }else{
          let next=after;
          for(const event of delta.events){
            if(event.sequence!==++next)return fail();
            insert(event);
          }
          if(next!==delta.through)return fail();
        }
        drain();
      }
    }catch{fail();}
    finally{reading=false;}
  }
  return {stop,position:()=>after,
    push(e:Frame){if(!stopped){insert(e);void recover();}},
    ready(n:number){
      if(!Number.isSafeInteger(n)||n<after)return fail();
      target=Math.max(target,n);void recover();
    }};
}
