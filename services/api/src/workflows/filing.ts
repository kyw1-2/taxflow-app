import type { FastifyInstance } from "fastify";
import { businessForms,personalForms,type FormView,type FormId } from "@taxflow/tax-core";
import { version } from "../../package.json";
import { z } from "zod";
import type { Workspace } from "../store";
import { todayKst } from "../store";
import type { WorkflowContext } from "./context";
import { activeBook,bookPeriod,digest,hashShape,revisionShape,workflowId,workflowState,sourceHash,type WorkflowBook } from "./state";

const formIds=["vat","vat-simple","exempt-status","exempt-sales","exempt-purchases","card-slips","sales-invoices","purchase-invoices","ledger","income","deduction","income-simple"] as const;
const snapshotStatus=z.enum(["draft","userReported","receiptAttached"]);
const cell=z.strictObject({key:z.string().max(300),no:z.string().max(100),label:z.string().max(200),amount:z.number().safe().optional(),tax:z.number().safe().optional()});
const ref=z.strictObject({sha256:hashShape,name:z.string().max(400),size:z.number().int().nonnegative()});
const snapshotShape=z.strictObject({
  id:workflowId,mode:z.enum(["personal","business"]),taxKind:z.enum(formIds),period:z.string().regex(/^20\d{2}(-[12])?$/),
  workspaceRevision:hashShape,engineVersion:z.string().max(50),ruleVersion:z.string().max(100),formId:z.enum(formIds),title:z.string().max(160),
  formCells:z.array(cell).max(5000),sourceRefs:z.array(ref).max(5000),heldReasonIDs:z.array(z.string().max(250)).max(1000),
  status:snapshotStatus,createdAt:z.iso.datetime(),receiptHash:hashShape.optional(),result:z.object({label:z.string().max(200),amount:z.number().safe()}).nullable(),
  digest:hashShape,
});
export const filingSchema=z.strictObject({snapshots:z.array(snapshotShape).max(50)}).superRefine((value,ctx)=>{
  const seen=new Set<string>();
  for(const s of value.snapshots){
    const {digest:checksum,...payload}=s;
    if(seen.has(s.id)||digest(payload)!==checksum||s.taxKind!==s.formId||
      (s.status==="receiptAttached")!==!!s.receiptHash||s.receiptHash&&!s.sourceRefs.some(r=>r.sha256===s.receiptHash))
      ctx.addIssue({code:"custom",message:"신고 판본의 증거/번호/해시가 일치하지 않아요."});
    seen.add(s.id);
  }
});
export type FilingSnapshot=z.infer<typeof snapshotShape>;
export const filingData=(book:WorkflowBook)=>book.workflow?.filing===undefined?{snapshots:[]}:filingSchema.parse(book.workflow.filing);
const makeInput=z.strictObject({revision:revisionShape,id:workflowId,formId:z.enum(formIds),status:snapshotStatus,receiptHash:hashShape.optional()});
const removeInput=z.strictObject({revision:revisionShape,confirm:z.literal(true)});
const forms=(ws:Workspace)=>ws.mode==="business"?businessForms(ws.business):personalForms(ws.personal,todayKst());
function numericCells(form:FormView){
  const occurrences=new Map<string,number>();
  return form.lines.flatMap(line=>{
    const count=(occurrences.get(line.no)??0)+1;occurrences.set(line.no,count);
    if(line.amount===undefined&&line.tax===undefined)return [];
    return [{key:`${line.no}#${count}`,no:line.no,label:line.label,
      ...(line.amount!==undefined?{amount:line.amount}:{}),...(line.tax!==undefined?{tax:line.tax}:{})}];
  });
}
function sourceRefs(book:WorkflowBook){
  return book.docs.filter(d=>typeof d.sha256==="string"&&/^[a-f0-9]{64}$/i.test(d.sha256)).map(d=>({sha256:d.sha256.toLowerCase(),name:d.name,size:d.size}));
}
export function createSnapshot(ws:Workspace,input:z.infer<typeof makeInput>,fail:WorkflowContext["fail"]){
  const book=activeBook(ws);if(!book||!ws.mode)return fail("먼저 장부를 골라 주세요.",409);
  const state=filingData(book);
  if(state.snapshots.some(s=>s.id===input.id))return fail("이미 저장한 판본 번호예요.",409);
  if(state.snapshots.length>=50)return fail("판본이 50개예요. 필요한 판본은 백업한 뒤 명시적으로 정리해 주세요.",409);
  const form=forms(ws).find(f=>f.id===input.formId);
  if(!form)return fail("현재 신고 기간에 해당 서식이 없어요.",409);
  if(input.status==="receiptAttached"&&(!input.receiptHash||!sourceHash(book,input.receiptHash)))
    return fail("현재 보관함의 접수 확인 자료를 골라 주세요.",409);
  if(input.status!=="receiptAttached"&&input.receiptHash)return fail("접수 자료 상태를 확인해 주세요.");
  const payload={
    id:input.id,mode:ws.mode,taxKind:form.id,period:bookPeriod(book),workspaceRevision:input.revision,
    engineVersion:version,ruleVersion:`embedded-${version}`,formId:form.id,title:form.title,
    formCells:numericCells(form),sourceRefs:sourceRefs(book),
    heldReasonIDs:[...(form.estimateOnly?["estimateOnly"]:[]),...form.missing.map(m=>`${m.kind}:${m.key}`),
      ...(book.docs.some(d=>typeof d.sha256!=="string"||!(/^[a-f0-9]{64}$/i.test(d.sha256)))?["unverified-source-digest"]:[])],
    status:input.status,createdAt:new Date().toISOString(),...(input.receiptHash?{receiptHash:input.receiptHash}:{}),result:form.result,
  };
  const snapshot=snapshotShape.parse({...payload,digest:digest(payload)});
  workflowState(book).filing={snapshots:[...state.snapshots,snapshot]};
}
export function snapshotDiff(ws:Workspace,id:string,fail:WorkflowContext["fail"]){
  const book=activeBook(ws);if(!book)return fail("장부를 골라 주세요.",409);
  const saved=filingData(book).snapshots.find(s=>s.id===id);
  if(!saved)return fail("신고 판본을 찾지 못했어요.",404);
  const sources=sourceRefs(book),before=new Set(saved.sourceRefs.map(s=>s.sha256)),after=new Set(sources.map(s=>s.sha256));
  const sourceChanges={removed:saved.sourceRefs.filter(s=>!after.has(s.sha256)),added:sources.filter(s=>!before.has(s.sha256))};
  const comparable=saved.mode===ws.mode&&saved.period===bookPeriod(book);
  const current=comparable?forms(ws).find(f=>f.id===saved.formId):undefined;
  if(!current)return {saved,sourceChanges,comparable:false,reason:"같은 장부·신고기간·서식을 먼저 열어 주세요."};
  const old=new Map(saved.formCells.map(c=>[c.key,c])),now=new Map(numericCells(current).map(c=>[c.key,c]));
  const cells=[...new Set([...old.keys(),...now.keys()])].flatMap(key=>{
    const a=old.get(key),b=now.get(key);
    if(a&&b&&a.label===b.label&&a.amount===b.amount&&a.tax===b.tax)return [];
    // A missing cell is not a confirmed zero. Keep presence distinct.
    return [{key,no:(b??a)!.no,label:(b??a)!.label,before:a??null,after:b??null,
      amountDelta:a?.amount!==undefined&&b?.amount!==undefined?b.amount-a.amount:null,
      taxDelta:a?.tax!==undefined&&b?.tax!==undefined?b.tax-a.tax:null}];
  });
  return {saved,sourceChanges,comparable:true,cells,currentResult:current.result,
    resultDelta:saved.result&&current.result?current.result.amount-saved.result.amount:null,
    estimateOnly:!!current.estimateOnly,heldReasons:current.missing.map(m=>m.label)};
}
export function registerFilingRoutes(app:FastifyInstance,ctx:WorkflowContext){
  app.get("/api/filing-snapshots",async(req,reply)=>{
    const ws=await ctx.read(req,reply),book=activeBook(ws);if(!book)return ctx.fail("장부를 골라 주세요.",409);
    return {revision:ctx.revision(ws),snapshots:filingData(book).snapshots,period:bookPeriod(book),
      forms:forms(ws).map(f=>({id:f.id,title:f.title,result:f.result,estimateOnly:!!f.estimateOnly,held:f.missing.length})),
      sources:sourceRefs(book)};
  });
  app.post("/api/filing-snapshots",async(req,reply)=>{
    const input=makeInput.safeParse(req.body);if(!input.success)return ctx.fail("판본과 확인 상태를 확인해 주세요.");
    return ctx.write(req,reply,input.data.revision,ws=>createSnapshot(ws,input.data,ctx.fail));
  });
  app.get("/api/filing-snapshots/:id/diff",async(req,reply)=>{
    const ws=await ctx.read(req,reply);return snapshotDiff(ws,(req.params as {id:string}).id,ctx.fail);
  });
  app.delete("/api/filing-snapshots/:id",async(req,reply)=>{
    const input=removeInput.safeParse(req.body);if(!input.success)return ctx.fail("삭제할 판본의 확인을 요청해 주세요.");
    return ctx.write(req,reply,input.data.revision,ws=>{
      const book=activeBook(ws)!;
      const data=filingData(book), id=(req.params as {id:string}).id;
      if(!data.snapshots.some(s=>s.id===id))return ctx.fail("판본이 없어요.",404);
      const planning=book.workflow?.planning;
      // Planning links are validated by its own feature; do not remove a linked filing.
      if(planning&&JSON.stringify(planning).includes(JSON.stringify(id)))return ctx.fail("이 판본에 연결된 세무 기록을 먼저 확인해 주세요.",409);
      workflowState(book).filing={snapshots:data.snapshots.filter(s=>s.id!==id)};
    });
  });
}
