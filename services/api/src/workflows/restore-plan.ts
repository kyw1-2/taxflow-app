import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Book,PersonalBook } from "@taxflow/tax-core";
import type { Workspace } from "../store";
import { bookPeriod,hashBytes,workspaceRevision,workflowRows,type WorkflowBook } from "./state";

const key=randomBytes(32);
const lifetime=5*60*1000;
const sign=(visitor:string|null,workspace:string,archive:string,expiresAt:number)=>
  createHmac("sha256",key).update(JSON.stringify([visitor,workspace,archive,expiresAt])).digest("hex");
export function restorePlanToken(visitor:string|null,ws:Workspace,data:Buffer,now=Date.now()){
  const expiresAt=now+lifetime,rev=workspaceRevision(ws),archive=hashBytes(data);
  return {token:`${expiresAt}.${rev}.${archive}.${sign(visitor,rev,archive,expiresAt)}`,expiresAt};
}
export function validRestorePlan(token:string,visitor:string|null,ws:Workspace,data:Buffer,now=Date.now()){
  const [at,rev,archive,signature,...rest]=token.split("."),expires=Number(at);
  if(rest.length||!Number.isSafeInteger(expires)||expires<now||expires>now+lifetime||
    ![rev,archive,signature].every(s=>typeof s==="string"&&/^[a-f0-9]{64}$/.test(s)))return false;
  if(rev!==workspaceRevision(ws)||archive!==hashBytes(data))return false;
  return timingSafeEqual(Buffer.from(signature!,"hex"),Buffer.from(sign(visitor,rev!,archive!,expires),"hex"));
}
export function backupManifest(book:WorkflowBook,generatedAt:string){
  return {schemaVersion:2,mode:"entries" in book?"business":"personal",period:bookPeriod(book),
    generatedAt,counts:{documents:book.docs.length,rows:workflowRows(book).length},
    docHashes:book.docs.map(doc=>({sha256:doc.sha256,size:doc.size,previewSha256:doc.previewSha256??null})).sort((a,b)=>a.sha256.localeCompare(b.sha256))};
}
function describe(book:Book|PersonalBook){
  const manifest=backupManifest(book,"");
  return {...manifest.counts,period:manifest.period,
    ...( "entries" in book ? {sales:book.entries.filter(e=>e.direction==="sale"&&e.use!=="personal").reduce((s,e)=>s+e.total,0),purchases:book.entries.filter(e=>e.direction==="purchase"&&e.use!=="personal").reduce((s,e)=>s+e.total,0)}
      :{income:book.pays.reduce((s,p)=>s+p.gross,0),deductionInputs:book.items.reduce((s,i)=>s+i.amount,0)}),
    snapshotCount:((book.workflow?.filing as {snapshots?:unknown[]}|undefined)?.snapshots??[]).length};
}
export function restoreImpact(ws:Workspace,next:Partial<Pick<Workspace,"business"|"personal">>){
  return (["business","personal"] as const).map(mode=>{
    const current=ws[mode],incoming=next[mode];
    if(!incoming)return {mode,replace:false,current:describe(current)};
    const old=new Set(current.docs.map(d=>d.sha256)),updated=new Set(incoming.docs.map(d=>d.sha256));
    return {mode,replace:true,current:describe(current),incoming:describe(incoming),
      retained:incoming.docs.filter(d=>old.has(d.sha256)).length,added:incoming.docs.filter(d=>!old.has(d.sha256)).length,
      removed:current.docs.filter(d=>!updated.has(d.sha256)).length};
  });
}
