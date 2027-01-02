import { useEffect,useState } from "react";
import { viewedPeriod } from "@taxflow/tax-core";
import { call,useBox } from "../../lib/box";

export function useWorkflowQuery<T>(url:string){
  const {box}=useBox();
  const [data,setData]=useState<T|null>(null),[error,setError]=useState(""),[retry,setRetry]=useState(0);
  useEffect(()=>{
    let alive=true;setData(null);setError("");
    call<T>("GET",url,undefined,box.mode,undefined,viewedPeriod(box)).then(v=>{if(alive)setData(v);},(e:Error)=>{if(alive)setError(e.message);});
    return()=>{alive=false;};
  },[box,url,retry]);
  return {data,error,reload:()=>setRetry(n=>n+1)};
}
