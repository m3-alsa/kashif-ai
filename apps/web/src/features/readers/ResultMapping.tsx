import {useText} from "../../locale";
import {hasRecords,label,levelKeys,resultKeys,validResult,tableSelector,tableChoices,usesHeaders,type ProfileInput,type Source} from "./library";

type Props={source:Source;value:ProfileInput;set:(value:ProfileInput)=>void;disabled:boolean};

export function ResultMapping({source,value,set,disabled}:Props){
  const t=useText();
  const selector=tableSelector(source);
  function change(key:string,text:string){
    const next=value.defaults.filter(item=>item.key!==key);
    if(text)next.push({key,value:text});
    set({...value,defaults:next});
  }
  function field(key:string){
    const required=key==="tool"||(key==="records"&&source==="mapped_xml")||value.input_spec.required_fields.includes(key);
    const name=key.startsWith("level_")?label(key.slice(6)):label(key);
    return <label key={key}>{t(name)}{required?" *":""}
      <input dir="auto" data-map-field={key} required={required} maxLength={key==="tool"||usesHeaders(source)?80:96}
        value={value.defaults.find(item=>item.key===key)?.value??""}
        onChange={e=>change(key,e.target.value)}/>
    </label>;
  }
  return <fieldset className="inventoryColumns" data-result-map disabled={disabled}>
    <legend>{t("Field mapping")}</legend>
    <small>{t("Use the same tool name across formats. It forms part of the finding identity.")}</small>
    <div>{field("tool")}{hasRecords(source)&&field("records")}
      {selector&&<label>{t(label(selector))} *
        <select data-map-field={selector} required value={value.defaults.find(item=>item.key===selector)?.value}
          onChange={e=>change(selector,e.target.value)}>
          {tableChoices(selector).map(choice=><option key={choice} value={choice}>
            {selector==="separator"?t(label(choice)):choice}</option>)}
        </select></label>}
    </div>
    {selector&&<small>{t("The first row contains headers. Sheets and tables are numbered from 1. Only static data is supported.")}</small>}
    {source==="mapped_xml"&&<small>{t("Include the root in report.item. Use @id for attributes and #text for text with attributes.")}</small>}
    {source==="mapped_yaml"&&<small>{t("One block YAML document. Indent lists and fields with spaces. Tags, aliases and inline collections are rejected.")}</small>}
    <small>{source==="mapped_installed"?t("Enter literal keys from each record. Delimiters are fixed by the installed version."):
      usesHeaders(source)?t("Enter column headers. Only mapped values are retained."):
      t("Use paths such as device.host or addresses[0]. Leave optional fields blank to skip them.")}</small>
    <div>{resultKeys.slice(1).map(field)}</div>
    <strong>{t("Severity aliases")}</strong>
    <small>{t("Optionally enter one source label per severity. Unknown labels stop the reading.")}</small>
    <div>{levelKeys.map(field)}</div>
    {!validResult(source,value.defaults)&&<small role="alert">{t("Check required fields, paths and duplicate labels.")}</small>}
  </fieldset>;
}
