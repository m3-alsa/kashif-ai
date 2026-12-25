import type {Option} from "../../../../../docs/api/contracts";

type Text=(key:string)=>string;

// Frozen values are evidence. Translate only the known labels and enum values for display.
const fields=new Map([
  ["finding_id","Finding ID"],["version","Version"],["verdict","Verdict"],["severity","Severity"],
  ["priority","Priority"],["criticality","Asset importance"],["asset_id","Asset ID"],
  ["service_id","Service ID"],["reference","Reference"],["reference_version","Reference version"],
  ["revision_id","Revision ID"],["enrichment_id","Enrichment ID"],["rule","Rule"],
  ["title","title"],["citations","citations"],
]);

export function fieldLabel(key:string,t:Text){
  const label=fields.get(key);
  return label?t(label):key;
}

export function valueLabel({key,value}:Option,t:Text){
  if(key==="severity"||key==="verdict")return t(value.replaceAll("_"," "));
  return value;
}

export function findingLabel(row:{severity:string;verdict:string},t:Text){
  return valueLabel({key:"severity",value:row.severity},t)+" · "+
    valueLabel({key:"verdict",value:row.verdict},t);
}
