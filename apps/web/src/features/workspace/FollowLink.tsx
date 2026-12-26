import {useEffect,useRef} from "react";
import {Link,useNavigationType,type LinkProps} from "react-router";

// Store only the control identity in this history entry. The link remounts
// after access verification, when both the row and its scroll container exist.
export function FollowLink({id,...props}:LinkProps&{id:string}){
  const link=useRef<HTMLAnchorElement>(null);
  const navigation=useNavigationType();
  useEffect(()=>{
    if(navigation==="POP"&&history.state?.followLink===id)link.current?.focus();
  },[id,navigation]);
  return <Link {...props} id={id} ref={link} onClick={e=>{
    if(!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.altKey&&e.button===0){
      history.replaceState({...history.state,followLink:id},"");
    }
  }}/>;
}
