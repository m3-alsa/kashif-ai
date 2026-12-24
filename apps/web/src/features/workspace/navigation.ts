import type {Reading} from "../../../../../docs/api/contracts";
import type {Board,Item} from "./data";

export function readingLink(board:Pick<Board,"id"|"period_id">,row:Item,attempt?:string){
  const a=row.attempts.find(x=>x.id===attempt);
  if(row.sample||!a?.reading_id||!row.file)return;
  return "/files?"+new URLSearchParams({case:board.id,period:board.period_id,batch:row.file.batch_id,
    receipt:row.file.id,reading:a.reading_id,attempt:a.id});
}

export function selectReading(history:Reading[],params:URLSearchParams){
  const id=params.get("reading");
  // Never substitute the newest reading for an invalid attempt link.
  const attempt=params.get("attempt");
  if(id===null&&attempt===null)return history[0];
  return history.find(item=>item.id===id&&
    (attempt===null||(item.attempt_id===attempt&&item.receipt_id===params.get("receipt"))));
}
