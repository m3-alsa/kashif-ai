import {createContext,useContext,useEffect,useMemo,useState} from "react";
import type {ReactNode} from "react";
import type {Delta,ServerFrame,Subscribe} from "../../../../../docs/api/contracts";
import {api} from "../access/api";
import {cursor} from "./cursor";

type State="Connecting"|"Live"|"Reconnecting"|"Offline";
type Stream={job:string;period:string;after:number;feed?:ReturnType<typeof cursor>;users:number};
export const changed=(topic:"notifications"|"operations"|"revoked")=>window.dispatchEvent(new Event("live-"+topic));

/** Each signed-in tab multiplexes its windows. No mutation ever travels or retries here. */
function channel(set:(status:State)=>void){
  const streams=new Map<string,Stream>();
  let socket:WebSocket|undefined,timer:number,delay=500,closed=false;
  function send(type:Subscribe["type"],s:Stream){
    if(socket?.readyState===WebSocket.OPEN)
      socket.send(JSON.stringify({type,job_id:s.job,period_id:s.period,after:s.after} satisfies Subscribe));
  }
  function detach(s:Stream){
    if(s.feed){s.after=s.feed.position();s.feed.stop();s.feed=undefined;}
  }
  function subscribe(s:Stream){
    detach(s);
    s.feed=cursor(s.job,s.after,
      after=>api<Delta>("jobs/"+s.job+"/events?after="+after,{period:s.period}),
      ()=>changed("operations"),snapshot=>{
        window.dispatchEvent(new CustomEvent("live-gap",{detail:snapshot.id}));
        changed("operations");
      },()=>{s.after=0;s.feed=undefined;changed("operations");socket?.close();});
    send("subscribe",s);
  }
  function disconnect(){
    clearTimeout(timer);
    for(const stream of streams.values())detach(stream);
    const prior=socket;
    socket=undefined;
    prior?.close();
  }
  function connect(){
    disconnect();
    if(closed||document.hidden||!navigator.onLine){set("Offline");return;}
    set(delay===500?"Connecting":"Reconnecting");
    const ws=new WebSocket((location.protocol==="https:"?"wss://":"ws://")+location.host+"/ws/v1/");
    socket=ws;
    ws.onopen=()=>{
      if(ws!==socket)return;
      set("Live");delay=500;
      streams.forEach(subscribe);
    };
    ws.onmessage=({data})=>{
      if(ws!==socket)return;
      let frame:ServerFrame;
      try{frame=JSON.parse(data);}catch{ws.close();return;}
      if(frame.type==="ready")streams.get(frame.job_id)?.feed?.ready(frame.through);
      else if(frame.type==="event")streams.get(frame.event.job_id)?.feed?.push(frame.event);
      else if(frame.type==="invalidate")changed(frame.topic);
      else if(frame.type==="revoked"){
        disconnect();set("Offline");
        if(frame.code==="session_ended"){
          // A stale socket can end while HTTP still has a valid session.
          // The console unmounts on confirmed logout and cancels the timer.
          window.dispatchEvent(new Event("session-ended"));
        }else{
          streams.clear();
          changed("revoked");
        }
        timer=window.setTimeout(connect,1000);
      }
    };
    ws.onclose=()=>{
      if(ws!==socket)return;
      disconnect();set("Reconnecting");
      timer=window.setTimeout(connect,delay);
      delay=Math.min(15000,delay*2);
    };
  }
  return {
    start(){
      closed=false;connect();
      document.addEventListener("visibilitychange",connect);
      window.addEventListener("online",connect);
      window.addEventListener("offline",connect);
      return ()=>{
        closed=true;disconnect();
        document.removeEventListener("visibilitychange",connect);
        window.removeEventListener("online",connect);
        window.removeEventListener("offline",connect);
      };
    },
    watch(job:string,period:string,after:number){
      let stream=streams.get(job);
      if(!stream||stream.period!==period){
        if(stream)detach(stream);
        stream={job,period,after,users:0};
        streams.set(job,stream);
        if(socket?.readyState===WebSocket.OPEN)subscribe(stream);
      }
      const current=stream;
      current.users++;
      return ()=>{
        if(--current.users===0&&streams.get(job)===current){
          detach(current);send("unsubscribe",current);streams.delete(job);
        }
      };
    }
  };
}
const Bus=createContext<ReturnType<typeof channel>|null>(null);
export const Connection=createContext<State>("Connecting");
export function Live({children}:{children:ReactNode}){
  const [state,set]=useState<State>("Connecting");
  const bus=useMemo(()=>channel(set),[]);
  useEffect(()=>bus.start(),[bus]);
  return <Bus.Provider value={bus}><Connection.Provider value={state}>{children}</Connection.Provider></Bus.Provider>;
}

export function useJob(job:string|undefined,period:string,after=0){
  const bus=useContext(Bus);
  const [gap,set]=useState("");
  useEffect(()=>{
    if(!job||!bus)return;
    const release=bus.watch(job,period,after);
    const warn=(e:Event)=>{if((e as CustomEvent).detail===job)set(job);};
    window.addEventListener("live-gap",warn);
    return ()=>{release();window.removeEventListener("live-gap",warn);};
    // The feed owns its cursor after the first snapshot. Do not resubscribe on every update.
  },[bus,job,period]);
  return !!job&&gap===job;
}
