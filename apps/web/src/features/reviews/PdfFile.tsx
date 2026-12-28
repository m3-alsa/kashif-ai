import {useEffect,useRef,useState} from "react";
import {Download,Printer,X} from "lucide-react";
import type {Edition,PdfArtifact,Report} from "../../../../../docs/api/contracts";
import {api,Fault} from "../access/api";
import {useText} from "../../locale";
import "./pdf.css";

/** Each explicit action checks the current edition and its bytes with period authorization. */
export function usePdf(path:string,period:string,version_id:string,sha256:string){
  const [busy,wait]=useState(false),[error,fail]=useState(false),[digest,confirm]=useState("");
  const key=useRef(""),active=useRef<AbortController|null>(null);
  useEffect(()=>{
    key.current="";confirm("");fail(false);wait(false);
    return ()=>{active.current?.abort();active.current=null;};
  },[path,period,version_id,sha256]);
  async function verify(){
    if(active.current)return;
    const controller=new AbortController();
    active.current=controller;
    wait(true);fail(false);confirm("");
    try{
      const route=path+"/pdf";
      key.current ||= crypto.randomUUID();
      const info=await api<PdfArtifact>(route,{method:"POST",period,key:key.current,timeoutMs:90000,body:{version_id,sha256}});
      if(controller.signal.aborted)return;
      key.current="";
      if(info.word_sha256!==sha256||!/^[0-9a-f]{64}$/.test(info.sha256)||!Number.isSafeInteger(info.bytes)||info.bytes<5)throw Error();
      const url="/api/v1/"+route+"?"+new URLSearchParams({version_id,sha256:info.sha256});
      const response=await fetch(url,{credentials:"same-origin",cache:"no-store",redirect:"error",
        headers:{"X-Period-ID":period},signal:AbortSignal.any([controller.signal,AbortSignal.timeout(30000)])});
      if(!response.ok||response.headers.get("content-type")?.split(";")[0]!=="application/pdf")throw Error();
      const data=await response.arrayBuffer();
      if(data.byteLength!==info.bytes||new TextDecoder().decode(data.slice(0,5))!=="%PDF-")throw Error();
      const bytes=new Uint8Array(await crypto.subtle.digest("SHA-256",data));
      const result=Array.from(bytes,n=>n.toString(16).padStart(2,"0")).join("");
      if(result!==info.sha256)throw Error();
      if(controller.signal.aborted)return;
      confirm(result);
      return new Blob([data],{type:"application/pdf"});
    }catch(e){
      if(controller.signal.aborted)return;
      if(e instanceof Fault)key.current="";
      fail(true);
    }finally{
      if(!controller.signal.aborted){active.current=null;wait(false);}
    }
  }
  return {verify,busy,error,digest};
}

export function PdfStatus({busy,error}:{busy:boolean;error:boolean}){
  const t=useText();
  if(busy)return <small role="status">{t("Preparing and verifying PDF…")}</small>;
  if(error)return <p role="alert" data-pdf-error="">{t("Cannot verify the PDF. Check access, the current edition and local conversion.")}</p>;
  return null;
}

function Preview({file,close}:{file:Blob;close:()=>void}){
  const t=useText(),dialog=useRef<HTMLDialogElement>(null),frame=useRef<HTMLIFrameElement>(null);
  useEffect(()=>{
    const url=URL.createObjectURL(file);
    const node=dialog.current!;
    frame.current!.src=url;
    node.showModal();
    return ()=>{node.close();URL.revokeObjectURL(url);};
  },[file]);
  return <dialog className="pdfPreview" data-pdf-preview="" aria-labelledby="pdfCaption" ref={dialog}
    onCancel={event=>{event.preventDefault();close();}}>
    <header>
      <div><strong id="pdfCaption">{t("Verified PDF print preview")}</strong>
        <small>{t("Print using the PDF viewer. If it is unavailable, download the verified file.")}</small></div>
      <button type="button" data-close-pdf="" aria-label={t("Close")} onClick={close}><X/></button>
    </header>
    <iframe ref={frame} title={t("Verified PDF print preview")}/>
  </dialog>;
}

export function PdfFile({row,edition,period}:{row:Report;edition:Edition;period:string}){
  const t=useText();
  const pdf=usePdf("reports/"+row.id,period,edition.id,edition.sha256);
  const [file,show]=useState<Blob>();
  async function open(preview:boolean){
    const blob=await pdf.verify();
    if(!blob)return;
    if(preview){show(blob);return;}
    const link=document.createElement("a");
    link.download=row.reference+"-r"+edition.revision+".pdf";
    link.href=URL.createObjectURL(blob);link.click();
    window.setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  }
  return <div className="pdfActions">
    <div>
      <button type="button" data-print-pdf="" disabled={pdf.busy} onClick={()=>open(true)}><Printer/>{t("Preview PDF for printing")}</button>
      <button type="button" data-download-pdf="" disabled={pdf.busy} onClick={()=>open(false)}><Download/>{t("Download PDF")}</button>
    </div>
    <PdfStatus {...pdf}/>
    {pdf.digest&&<code dir="ltr">{t("PDF fingerprint")} · {pdf.digest}</code>}
    {file&&<Preview file={file} close={()=>show(undefined)}/>}
  </div>;
}
