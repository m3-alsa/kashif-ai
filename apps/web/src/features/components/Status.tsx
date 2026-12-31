import {useText} from "../../locale";
import type {Component} from "../../../../../docs/api/contracts";
import {label} from "../readers/library";

export const nameOf=(r:Component)=>r.reader_name??({"assistant.local":"Local report assistant","foundation.broker":"Message broker","foundation.samples":"Sample worker"}[r.code]??r.code);
// Reader self-tests still run while selection is disabled. Model probes do not.
export const state=(r:Component)=>r.kind==="local_model"&&!r.active?"disabled":r.stale?"unknown":r.readiness;

export function Status({row}:{row:Component}){
  const t=useText();
  return <span className="cpTag" data-health={state(row)}>{t(label(state(row)))}</span>;
}
