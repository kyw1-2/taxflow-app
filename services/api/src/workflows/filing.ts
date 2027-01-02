import type { FastifyInstance } from "fastify";
import { appliedOf,businessForms,calculateVat,cardSlips,exemptInvoices,exemptStatus,formLineSources,
  groupInvoices,personalForms,selectPeriod,simpleVat,type Doc,type Entry,type FormView,type FormId,type InvoiceParty } from "@taxflow/tax-core";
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
function formPeriod(book:WorkflowBook,form:FormId){
  if(!("period" in book))return String(book.year);
  const annual=["income","ledger","vat-simple","exempt-status","exempt-sales","exempt-purchases"].includes(form)||
    book.profile.taxpayer!=="general";
  return annual?String(book.period.year):bookPeriod(book);
}
const partyForms=new Set<FormId>(["exempt-sales","exempt-purchases","sales-invoices","purchase-invoices"]);
/** Official numbered fixed cells stay comparable even when their display
 * labels change. Unnumbered/dynamic detail rows use semantic labels, never
 * the position of the preceding optional row. */
function numericCells(form:FormView){
  const numberCounts=new Map<string,number>(),occurrences=new Map<string,number>();
  for(const line of form.lines)numberCounts.set(line.no,(numberCounts.get(line.no)??0)+1);
  return form.lines.flatMap(line=>{
    if(line.amount===undefined&&line.tax===undefined)return [];
    const fixed=!!line.no&&line.no!=="참고"&&!(form.id==="income-simple"&&line.no==="88")&&
      !(partyForms.has(form.id)&&line.no!=="계")&&numberCounts.get(line.no)===1;
    const base=fixed?`fixed:${line.no}`:`label:${line.no}:${line.label}`;
    const count=(occurrences.get(base)??0)+1;occurrences.set(base,count);
    return [{key:`${base}#${count}`,no:line.no,label:line.label,
      ...(line.amount!==undefined?{amount:line.amount}:{}),...(line.tax!==undefined?{tax:line.tax}:{})}];
  });
}
type FormResult=NonNullable<FormView["result"]>;
function signedMetric(form:FormId,value:FormResult):{kind:string;amount:number}|null{
  if(form==="vat"||form==="vat-simple"){
    if(value.label==="낼 부가세"||value.label==="돌려받을 부가세")return {kind:"납부(+)·환급(-)",amount:value.label.startsWith("돌려")?-value.amount:value.amount};
  }else if(form==="income"||form==="income-simple"){
    if(/^(낼|더 낼|돌려받을) 소득세$/.test(value.label))return {kind:"납부(+)·환급(-)",amount:value.label.startsWith("돌려")?-value.amount:value.amount};
  }else if(form==="ledger"){
    if(value.label==="사업 손실"||value.label==="사업으로 번 돈")return {kind:"이익(+)·손실(-)",amount:value.label==="사업 손실"?-value.amount:value.amount};
  }
  return {kind:value.label,amount:value.amount};
}
export function compareResult(form:FormId,saved:FormView["result"],current:FormView["result"]){
  if(!saved||!current)return {resultDelta:null,resultDeltaMeaning:null};
  const a=signedMetric(form,saved),b=signedMetric(form,current);
  return a&&b&&a.kind===b.kind?{resultDelta:b.amount-a.amount,resultDeltaMeaning:a.kind}:{resultDelta:null,resultDeltaMeaning:null};
}
function filingDocs(book:WorkflowBook,form:FormId,period:string,receiptHash?:string){
  const [year,half]=period.split("-").map(Number);
  const ids=new Set<string>();
  const add=(rows:{docIds:string[]}[])=>{for(const row of rows)for(const id of row.docIds)ids.add(id);};
  if("entries" in book){
    // 다른 기간을 열어 둔 동안에도 판본의 기간으로 원본을 찾는다.
    const b={...book,answers:{...book.answers},pastAnswers:{...book.pastAnswers},pastVat:{...book.pastVat}};
    selectPeriod(b,{year,half:half===1?1:2});
    const trace=new Map<string,Entry[]>();
    if(form==="vat"){
      calculateVat(b,b.period,trace);
      exemptInvoices(b,trace);
    }else if(form==="vat-simple")simpleVat(b,trace);
    else if(form==="exempt-status")exemptStatus(b,trace);
    else if(form==="card-slips")cardSlips(b,trace);
    else if(partyForms.has(form)){
      const parties=new Map<InvoiceParty,Entry[]>();
      groupInvoices(b,form.endsWith("sales")||form==="sales-invoices"?"sale":"purchase",
        form.startsWith("exempt")?"invoice":"tax_invoice",parties);
      for(const rows of parties.values())add(rows);
    }else if(form==="ledger"||form==="income"){
      const lines=businessForms(b).find(f=>f.id===form)?.lines??[];
      for(const [index,line] of lines.entries()){
        const {rows,applied}=formLineSources(b,form,line,index);
        add(rows);
        for(const d of applied)ids.add(d.id);
      }
    }
    for(const rows of trace.values())add(rows);
    if(form==="vat"||form==="vat-simple"){
      for(const d of b.docs)if(appliedOf(d).some(a=>a.key==="vatPrepaid"&&a.year===year&&
        a.half===half&&a.amount===b.answers.vatPrepaid))ids.add(d.id);
    }
  }else{
    add([...book.pays,...book.items].filter(row=>row.date.startsWith(period+"-")));
  }
  return book.docs.filter(d=>ids.has(d.id)||!!receiptHash&&d.sha256?.toLowerCase()===receiptHash);
}
// 판본에 칸을 더하면 2.17이 장부를 열지 못한다. 만든 버전으로 가린다.
const wholeLibrary=(made:string)=>{const [major=0,minor=0]=made.split(".").map(Number);return major<2||major===2&&minor<18;};
function sourceRefs(docs:Doc[]){
  return docs.filter(d=>typeof d.sha256==="string"&&/^[a-f0-9]{64}$/i.test(d.sha256)).map(d=>({sha256:d.sha256.toLowerCase(),name:d.name,size:d.size}));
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
  const docs=filingDocs(book,form.id,formPeriod(book,form.id),input.receiptHash);
  const payload={
    id:input.id,mode:ws.mode,taxKind:form.id,period:formPeriod(book,form.id),workspaceRevision:input.revision,
    engineVersion:version,ruleVersion:`embedded-${version}`,formId:form.id,title:form.title,
    formCells:numericCells(form),sourceRefs:sourceRefs(docs),
    heldReasonIDs:[...(form.estimateOnly?["estimateOnly"]:[]),...form.missing.map(m=>`${m.kind}:${m.key}`),
      ...(docs.some(d=>typeof d.sha256!=="string"||!(/^[a-f0-9]{64}$/i.test(d.sha256)))?["unverified-source-digest"]:[])],
    status:input.status,createdAt:new Date().toISOString(),...(input.receiptHash?{receiptHash:input.receiptHash}:{}),result:form.result,
  };
  const snapshot=snapshotShape.parse({...payload,digest:digest(payload)});
  workflowState(book).filing={snapshots:[...state.snapshots,snapshot]};
}
export function snapshotDiff(ws:Workspace,id:string,fail:WorkflowContext["fail"]){
  const book=activeBook(ws);if(!book)return fail("장부를 골라 주세요.",409);
  const saved=filingData(book).snapshots.find(s=>s.id===id);
  if(!saved)return fail("신고 판본을 찾지 못했어요.",404);
  const sources=sourceRefs(filingDocs(book,saved.formId,saved.period,saved.receiptHash)),before=new Set(saved.sourceRefs.map(s=>s.sha256));
  // 2.17까지의 판본에는 보관함 전체가 들어 있다. 다른 서식에 남아 있는 파일을 삭제로 보지 않는다.
  const retained=new Set((wholeLibrary(saved.engineVersion)?sourceRefs(book.docs):sources).map(s=>s.sha256));
  const sourceChanges={removed:saved.sourceRefs.filter(s=>!retained.has(s.sha256)),added:sources.filter(s=>!before.has(s.sha256))};
  const comparable=saved.mode===ws.mode&&saved.period===formPeriod(book,saved.formId);
  const current=comparable?forms(ws).find(f=>f.id===saved.formId):undefined;
  if(!current)return {saved,sourceChanges,comparable:false,reason:"같은 장부·신고기간·서식을 먼저 열어 주세요."};
  const old=new Map(saved.formCells.map(c=>[c.key,c])),now=new Map(numericCells(current).map(c=>[c.key,c]));
  const semanticCount=(cells:Iterable<string>)=>{const counts=new Map<string,number>();for(const key of cells){const base=key.slice(0,key.lastIndexOf("#"));counts.set(base,(counts.get(base)??0)+1);}return counts;};
  const oldCount=semanticCount(old.keys()),newCount=semanticCount(now.keys());
  const cells=[...new Set([...old.keys(),...now.keys()])].flatMap(key=>{
    const a=old.get(key),b=now.get(key);
    if(a&&b&&a.label===b.label&&a.amount===b.amount&&a.tax===b.tax)return [];
    // Missing/ambiguous display rows are not confirmed zero or the same
    // counterparty. Invoice summaries have no stable identity in a form cell.
    const base=key.slice(0,key.lastIndexOf("#"));
    const matched=!!a&&!!b&&oldCount.get(base)===1&&newCount.get(base)===1&&
      (!partyForms.has(saved.formId)||a.no==="계");
    return [{key,no:(b??a)!.no,label:(b??a)!.label,before:a??null,after:b??null,
      amountDelta:matched&&a?.amount!==undefined&&b?.amount!==undefined?b.amount-a.amount:null,
      taxDelta:matched&&a?.tax!==undefined&&b?.tax!==undefined?b.tax-a.tax:null}];
  });
  return {saved,sourceChanges,comparable:true,cells,currentResult:current.result,
    ...compareResult(saved.formId,saved.result,current.result),
    estimateOnly:!!current.estimateOnly,heldReasons:current.missing.map(m=>m.label)};
}
export function registerFilingRoutes(app:FastifyInstance,ctx:WorkflowContext){
  app.get("/api/filing-snapshots",async(req,reply)=>{
    const ws=await ctx.read(req,reply),book=activeBook(ws);if(!book)return ctx.fail("장부를 골라 주세요.",409);
    return {revision:ctx.revision(ws),snapshots:filingData(book).snapshots,period:bookPeriod(book),
      forms:forms(ws).map(f=>({id:f.id,title:f.title,result:f.result,estimateOnly:!!f.estimateOnly,held:f.missing.length})),
      sources:sourceRefs(book.docs)};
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
