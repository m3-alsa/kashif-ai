import {useState} from "react";
import {useText} from "../../locale";
import {columnKeys,isColumn,label,validColumns,type ProfileInput} from "./library";

// Only a short, unquoted example. The isolated Python reader remains authoritative.
function addressFamily(value:string){
  if(value.includes(":")&&/^[a-f\d:.]+$/i.test(value)){
    try { return new URL("http://["+value+"]/").hostname ? "IPv6" : ""; }
    catch { return ""; }
  }
  const octets=value.split(".");
  return octets.length===4&&octets.every(n=>/^(0|[1-9]\d{0,2})$/.test(n)&&Number(n)<=255)?"IPv4":"";
}

type Props={value:ProfileInput;set:(data:ProfileInput)=>void;disabled:boolean};

export function InventoryColumns({value,set,disabled}:Props){
  const t=useText();
  // Example text is never part of the profile, a request, or browser storage.
  const [sample,change]=useState("");
  const custom=value.defaults.some(pair=>isColumn(pair.key));
  const fields=value.defaults.filter(pair=>!isColumn(pair.key));
  const option=(key:string)=>value.defaults.find(pair=>pair.key===key)?.value??"";
  const update=(key:string,name:string)=>set({...value,defaults:value.defaults.map(pair=>
    pair.key===key?{...pair,value:name}:pair)});
  const [header,...rows]=sample.trimEnd().split(/\r?\n/);
  const delimiter=option("delimiter")==="auto"?(header.includes(";")?";":","):option("delimiter");
  const names=header.split(delimiter).map(name=>name.trim());
  const keys=names.map(name=>name.toLowerCase());
  const simple=!sample.includes('"')&&rows.length<=5&&names.length>=2&&names.length<=64&&
    keys.every(Boolean)&&new Set(keys).size===keys.length;
  const [address,status]=columnKeys.map(key=>keys.indexOf(option(key).toLowerCase()));
  const ready=address>=0&&status>=0&&validColumns(value.defaults);
  return <fieldset className="inventoryColumns" disabled={disabled}>
    <legend>{t("CSV column mapping")}</legend>
    <label className="activeField"><input type="checkbox" data-custom-columns checked={custom}
      onChange={e=>{
        change("");
        set({...value,defaults:e.target.checked?[...fields,
          {key:"address_column",value:"address"},{key:"status_column",value:"status"}]:fields});
      }}/>{t("Use custom column names")}</label>
    {custom&&<>
      <small>{t("Enter two different headers from the source file. Other columns are ignored.")}</small>
      <label>{t("Optional local example · paste the header and up to five unquoted rows")}
        <textarea data-csv-example dir="ltr" rows={3} maxLength={4096} autoComplete="off" spellCheck={false}
          placeholder={t("Owner;State;Device IP\nOffice;up;192.0.2.1")}
          value={sample} onChange={e=>change(e.target.value)}/>
      </label>
      {sample&&<section className="rLine">
        <small>{t("Only the selected headers are saved. Example rows stay in this tab.")}</small>
        <button type="button" data-clear-example onClick={()=>change("")}>{t("Clear sample")}</button>
      </section>}
      <div>{columnKeys.map(key=><label key={key}>{t(label(key))}
        {sample&&simple?<select data-pick-column={key} required
          value={names[keys.indexOf(option(key).toLowerCase())]??""} onChange={e=>update(key,e.target.value)}>
          <option value="" disabled>{t("Choose a column")}</option>
          {names.map(name=><option key={name} value={name}>{name}</option>)}
        </select>:<input name={key} dir="auto" required maxLength={80} value={option(key)}
          onChange={e=>update(key,e.target.value)}/>}
      </label>)}</div>
      {!validColumns(value.defaults)&&<small role="alert">{t("Use distinct names with letters, numbers, spaces, dots, underscores or hyphens. Remove outer spaces.")}</small>}
      {sample&&<section data-csv-results aria-live="polite">
        {!simple?<small>{t("Use 2–64 unique headers, no quotes and up to five rows. Check the delimiter.")}</small>:
          !ready?<small>{t("Match both fields to headers in the example.")}</small>:
          <><strong>{t("Local preview · values masked")}</strong>
            {rows.map((row,index)=>{
              if(!row)return null;
              const cells=row.split(delimiter).map(cell=>cell.trim());
              const family=addressFamily(cells[address]??"");
              const state=cells[status]?.toLowerCase();
              const issue=cells.length!==names.length?t("Column count differs"):!family?t("Invalid IP address"):
                !["up","down","unknown"].includes(state)?t("Invalid status"):"";
              return <p key={index} data-example-row={issue?"invalid":"valid"}>
                {t("Row")} {index+2} · {issue||<bdi>{family} · {state}</bdi>}
              </p>;
            })}
          </>}
      </section>}
    </>}
  </fieldset>;
}
