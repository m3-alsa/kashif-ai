import {useRef,useState} from "react";
import type {Accepted,Integrity,Job} from "../../../../../docs/api/contracts";
import {api,Fault} from "../access/api";
import {pages} from "./data";

type Props={ids:string[];period:string;locked:boolean;lock:(v:boolean)=>void;refresh:()=>void;denied:()=>void};

/** Reuse the single-file job tracker. A lost response can only replay the same request. */
export function PrepareCopies({ids,period,locked,lock,refresh,denied}:Props){
  const [message,say]=useState("");
  const running=useRef(false);
  async function prepare(){
    if(locked||running.current)return;
    running.current=true;
    lock(true);
    let ready=0,queued=0,failed=0;
    try{
      for(const id of ids){
        say("Checking file "+(ready+queued+failed+1)+" of "+ids.length+"…");
        const tracker="copy:"+period+":"+id,request=tracker+":key";
        try{
          const list=await pages<Integrity>("receipts/"+id+"/integrity",period);
          const verified=(kind:string)=>list.some(c=>c.copy_kind===kind&&c.outcome==="verified");
          if(!verified("original")){failed++;continue;}
          if(verified("working")){ready++;sessionStorage.removeItem(request);continue;}
          const pending=sessionStorage.getItem(tracker);
          if(pending){
            const job=await api<Job>("jobs/"+pending,{period});
            if(["queued","leased","waiting"].includes(job.state)){queued++;continue;}
            sessionStorage.removeItem(tracker);
            if(job.state==="done"){queued++;continue;}
          }
          const key=sessionStorage.getItem(request)??crypto.randomUUID();
          sessionStorage.setItem(request,key);
          const reply=await api<Accepted>("receipts/"+id+"/copies",{method:"POST",period,key,
            body:{reason:"Prepare linked original for task review"}});
          sessionStorage.setItem(tracker,reply.job_id);
          sessionStorage.removeItem(request);
          queued++;
        }catch(error){
          if(error instanceof Fault){
            if(["forbidden","not_found","sign_in_required"].includes(error.problem.code))return denied();
            if(!["pending","unavailable","internal_error"].includes(error.problem.code))sessionStorage.removeItem(request);
          }
          failed++;
          if(!(error instanceof Fault)||error.problem.code==="rate_limited")break;
        }
      }
      say(ready+" verified · "+queued+" queued · "+(ids.length-ready-queued)+" need attention. "+
        (failed?"Check individual inputs. ":queued?"Review the saved task when copies finish. ":"Ready for task review."));
    }finally{running.current=false;refresh();lock(false);}
  }
  return <><button type="button" data-prepare-all disabled={locked} onClick={prepare}>Prepare linked copies ({ids.length})</button>
    {message&&<small role="status">{message}</small>}</>;
}
