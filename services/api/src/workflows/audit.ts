import { randomUUID } from "node:crypto";
import { z } from "zod";
import { digest,hashShape,workflowRows,type WorkflowBook } from "./state";

const summarySchema=z.strictObject({docs:z.number().int().nonnegative(),rows:z.number().int().nonnegative()});
const event=z.strictObject({
  id:z.string().uuid(),at:z.iso.datetime(),scope:z.enum(["business","personal"]),kind:z.enum(["edit","upload","restore","undo","workflow"]),
  beforeDigest:hashShape,afterDigest:hashShape,before:summarySchema,after:summarySchema,
  targetIds:z.array(z.string().max(80)).max(60),moreTargets:z.number().int().nonnegative(),
  evidenceRefs:z.array(hashShape).max(60),actorKind:z.literal("local-user"),
});
export const auditSchema=z.strictObject({events:z.array(event).max(150),discarded:z.number().int().nonnegative()}).refine(v=>new Set(v.events.map(e=>e.id)).size===v.events.length,"중복된 변경 기록");
export type ChangeEvent=z.infer<typeof event>;
export const auditData=(book:WorkflowBook)=>book.workflow?.audit===undefined?{events:[],discarded:0}:auditSchema.parse(book.workflow.audit);
export type AuditFrame={
  digest:string;summary:{docs:number,rows:number};rows:Map<string,string>;docs:Map<string,string>;audit:ReturnType<typeof auditData>;
};
function ledgerDigest(book:WorkflowBook){
  const {workflow,...base}=book;
  const {audit,...sections}=workflow??{version:1};
  // Version-only envelopes have no substantive changes.
  return digest(Object.keys(sections).length>1?{...base,workflow:sections}:base);
}
export function auditFrame(book:WorkflowBook):AuditFrame {
  const rows=workflowRows(book);
  return {digest:ledgerDigest(book),summary:{docs:book.docs.length,rows:rows.length},
    rows:new Map(rows.map(r=>[r.id,digest(r)])),
    docs:new Map(book.docs.map(d=>[d.id,typeof d.sha256==="string"?d.sha256.toLowerCase():""])),
    audit:auditData(book)};
}
/** Bounded evidence-only history: no raw values, names, account numbers or
 * full state copies. Clear/demo deliberately start a fresh history. */
export function appendAudit(book:WorkflowBook,before:AuditFrame,scope:ChangeEvent["scope"],kind:ChangeEvent["kind"]){
  const next=auditFrame(book);
  if(next.digest===before.digest)return false;
  const changed=[...new Set([...before.rows.keys(),...next.rows.keys()])].filter(id=>before.rows.get(id)!==next.rows.get(id));
  const hashes=[...new Set([...before.docs.keys(),...next.docs.keys()])].filter(id=>before.docs.get(id)!==next.docs.get(id))
    .flatMap(id=>[before.docs.get(id),next.docs.get(id)]).filter((h):h is string=>typeof h==="string"&&/^[a-f0-9]{64}$/.test(h));
  // An explicit restore retains the incoming history; undo keeps prior
  // chronological history even when data returns to the before-image.
  const history=kind==="restore"?next.audit:before.audit;
  const newEvent:ChangeEvent={id:randomUUID(),at:new Date().toISOString(),scope,kind,beforeDigest:before.digest,afterDigest:next.digest,
    before:before.summary,after:next.summary,targetIds:changed.slice(0,60).map(id=>id.slice(0,80)),moreTargets:Math.max(changed.length-60,0),
    evidenceRefs:[...new Set(hashes)].slice(0,60),actorKind:"local-user"};
  const events=[...history.events,newEvent];
  const discarded=history.discarded+Math.max(0,events.length-150);
  book.workflow??={version:1};book.workflow.audit={events:events.slice(-150),discarded};
  return true;
}
