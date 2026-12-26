import {useMemo} from "react";
import type {FrozenItem,SnapshotView,Submission} from "../../../../../docs/api/contracts";
import {useText} from "../../locale";
import {fieldLabel} from "./findingLabels";

/** Fail closed if the index and detail came from different review revisions. */
export function verifySubmission(expected:Submission,actual:Submission){
  if(expected.id!==actual.id||expected.snapshot_id!==actual.snapshot_id||
     expected.sha256!==actual.sha256||expected.number!==actual.number||expected.state!==actual.state)
    throw Error("Submission changed");
}

export function useFrozenSources(meta:SnapshotView){
  // Resolve citations only against the submitted snapshot, even after a reassignment.
  return useMemo(()=>({
    receipts:new Map(meta.overview.receipts.map(x=>[x.id,x])),
    attempts:new Map(meta.overview.attempts.map(x=>[x.id,x])),
    operations:new Map(meta.overview.operations.map(x=>[x.id,x])),
    tasks:new Map(meta.overview.tasks.map(x=>[x.id,x])),
  }),[meta.overview]);
}

type Props={item:FrozenItem;index:ReturnType<typeof useFrozenSources>};
export function FrozenSources({item,index}:Props){
  const t=useText();
  const {receipts,attempts,operations,tasks}=index;
  return <>
    {item.evidence.map((s,i)=>{
      const receipt=receipts.get(s.receipt_id);
      const attempt=s.attempt_id?attempts.get(s.attempt_id):undefined;
      const operation=attempt&&operations.get(attempt.operation_id);
      const task=operation&&tasks.get(operation.task_id);
      const linked=task&&operation&&attempt&&attempt.number===s.attempt_number;
      return <article key={i} data-citation={s.observation_id}>
        <strong>{fieldLabel(s.field,t)} · <bdi>{s.locator}</bdi></strong>
        <p>{receipt?<>EV-{String(receipt.number).padStart(3,"0")} · <bdi>{receipt.original_name}</bdi></>:t("Receipt link unavailable")}</p>
        <small>{linked
          ?<>{t("Task #")}{task.number} {t("· Operation")} {operation.position} {t("· Attempt")} {attempt.number}</>
          :s.attempt_id==null&&s.attempt_number==null?t("No linked attempt"):t("Attempt link unavailable")}</small>
        <details><summary>{t("Source details")}</summary>
          <dl>{Object.entries({"SHA-256":receipt?.sha256,Receipt:s.receipt_id,Reading:s.reading_id,
            Observation:s.observation_id,Batch:s.batch_id,Input:s.input_id,Job:s.job_id,
            Attempt:linked?attempt.id:null}).map(([label,value])=>value&&
            <div key={label}><dt>{t(label)}</dt><dd><code>{value}</code></dd></div>)}</dl>
        </details>
      </article>;
    })}
  </>;
}
