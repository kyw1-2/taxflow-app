import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  type Entry, type Pay, type DeductItem, type Doc,
  RECEIPT_CARD_CHECK, RECEIPT_OVERLAP_CHECK, reconcileReceiptCards, reconcileReceiptReviews, receiptCardIdentity,
  itemStatus, yearPays, viewedPeriod, merchantKey, approvalKey, sameCard, isIncluded, needsCheck,
} from "@taxflow/tax-core";
import type { Workspace, Mode } from "../store";

export interface EvidenceContext {
  read(request:FastifyRequest,reply:FastifyReply):Promise<Workspace>;
  write(request:FastifyRequest,reply:FastifyReply,revision:string,work:(ws:Workspace)=>Promise<void>|void):Promise<unknown>;
  visitor(request:FastifyRequest,reply:FastifyReply):string|null;
  revision(ws:Workspace):string;
  pin(request:FastifyRequest,reply:FastifyReply,select:(ws:Workspace)=>Iterable<string>):Promise<{workspace:Workspace;release:()=>Promise<void>}>;
  fail(message:string,status?:number):never;
}
const hex=z.string().regex(/^[a-f0-9]{64}$/);
const docKey=z.string().regex(/^[\w-]{1,80}$/);
const decisionSchema=z.object({
  groupKey:hex,rowId:docKey,period:z.string().max(32),
  decision:z.enum(["reviewed","separate"]),kind:z.enum(["note","receiptCard","receiptDuplicate"]),
  at:z.iso.datetime(),revision:z.string().max(200),
  sourceRefs:z.array(z.object({docId:docKey.nullable(),sha256:z.string().max(200)})).max(200),
});
export const evidenceStateSchema=z.object({decisions:z.array(decisionSchema).max(2000)});
export type EvidenceDecision=z.infer<typeof decisionSchema>;
export type EvidenceState=z.infer<typeof evidenceStateSchema>;
type WithWorkflow={workflow?:{version:1;evidence?:unknown}};
const current=(ws:Workspace)=>ws.mode ? ws[ws.mode] : undefined;
const digest=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
function evidenceState(ws:Workspace):EvidenceState {
  const b=current(ws) as WithWorkflow|undefined;
  if(!b)return {decisions:[]};
  const raw=b.workflow?.evidence;
  if(raw===undefined)return {decisions:[]};
  // Broken stored history must not be silently erased by a new decision.
  return evidenceStateSchema.parse(raw);
}
function storeEvidence(ws:Workspace,state:EvidenceState) {
  const b=current(ws) as WithWorkflow|undefined;if(!b)throw new Error("장부가 없어요.");
  const flow=b.workflow??={version:1};
  flow.evidence=evidenceStateSchema.parse(state);
}
export function remapEvidenceState(state:unknown,remap:(old:string)=>string|undefined):EvidenceState {
  const safe=evidenceStateSchema.parse(state);
  return {...safe,decisions:safe.decisions.map(d=>({...d,sourceRefs:d.sourceRefs.map(r=>({...r,docId:r.docId ? remap(r.docId)??null : null}))}))};
}

type Row=Entry|Pay|DeductItem;
const isEntry=(row:Row):row is Entry=>"direction" in row;
const isPay=(row:Row):row is Pay=>"kind" in row;
type SourceView={docId:string;name:string|null;sha256:string|null;date:string|null;paidOn?:string|null;amount:number|null;unit:"KRW"|null;locator:string|null;approval?:string;card?:string;role:string};
type Group={key:string;rowId:string;kind:"entry"|"pay"|"item";title:string;date:string;amount:number;included:boolean;check:string|null;
  sourceRefs:SourceView[];documentRefs:Array<{docId:string|null;sha256:string}>;occurrences:number;rawOccurrenceTotal:number|null;rawTotalMeaning:string;
  covered:boolean;pending:boolean;canSeparate:boolean;canReview:boolean;sourceTruncated:boolean;reviewState:"pending"|"covered"|"linked"|"reviewed"|"stale";decision?:EvidenceDecision};
function rowSources(row:Row,docs:Map<string,Doc>):SourceView[] {
  const common=(docId:string):Pick<SourceView,"docId"|"name"|"sha256"|"locator">=>({docId,name:docs.get(docId)?.name??null,sha256:docs.get(docId)?.sha256??null,locator:null});
  const out:SourceView[]=[];
  if(isEntry(row)&&row.sources?.length) for(const source of row.sources) {
    const amount=Number.isSafeInteger(source.supply)&&Number.isSafeInteger(source.vat)?source.supply+source.vat:null;
    out.push({...common(source.docId),date:source.date??null,amount,unit:amount===null?null:"KRW",
      role:source.evidence??"증빙 종류 미확인",approval:source.approvalNo,card:receiptCardIdentity(source.cardNo)});
  }
  else if(!isEntry(row)&&!isPay(row)&&row.receiptProofs?.length) for(const p of row.receiptProofs) {
    out.push({...common(p.docId),date:p.date,amount:p.amount,unit:"KRW",role:p.evidence,approval:p.approvalNo,card:receiptCardIdentity(p.cardNo)});
  }
  else if(!isEntry(row)&&!isPay(row)&&row.purchases?.length) {
    // A grouped statement can contain more than one transaction; don't call the group sum a single receipt.
    const docId=row.docIds[0]??"";
    for(const p of row.purchases)out.push({...common(docId),date:p.date,amount:p.total,unit:"KRW",role:p.total<0?"카드 취소":"카드표 거래",
      approval:p.approvalNo,card:receiptCardIdentity(p.cardNo)});
  }
  else if(!isEntry(row)&&!isPay(row)&&row.bundleAmounts?.length)for(const p of row.bundleAmounts)out.push({...common(p.docId),date:null,amount:p.amount,unit:"KRW",role:"간소화 합계"});
  else if(isPay(row)&&row.details?.length)for(const p of row.details)out.push({...common(p.docId),date:null,paidOn:p.paidOn??null,amount:null,unit:null,role:"지급자료 상세 근거"});
  for(const id of row.docIds)if(!out.some(o=>o.docId===id))out.push({...common(id),date:null,amount:null,unit:null,role:"원본별 금액/위치 미확인"});
  return out;
}
function groups(ws:Workspace):Group[] {
  if(!ws.mode)return [];
  const book=ws[ws.mode],year=ws.mode==="business"?String(ws.business.period.year):String(ws.personal.year);
  const state=evidenceState(ws), byId=new Map(state.decisions.map(d=>[d.rowId,d]));
  const docs=new Map(book.docs.map(d=>[d.id,d as Doc]));
  const rows:Row[]=ws.mode==="business"?ws.business.entries:[...ws.personal.pays,...ws.personal.items];
  const payable=new Set(ws.mode==="personal"?yearPays(ws.personal).map(row=>row.id):[]);
  type Candidate={source:SourceView;rowId:string;category?:string;merchantNo?:string};
  const cardIndex=new Map<string,Candidate[]>(),receiptIndex=new Map<string,Candidate[]>();
  const keyList=(date:string|null,amount:number,name:string,merchantNo?:string)=>{
    if(!date)return [];
    const no=(merchantNo??"").replace(/\D/g,""),normalized=merchantKey(name);
    return [normalized&&!/^(이름없음|상호없음|미확인|알수없음)$/.test(normalized)?JSON.stringify([date,amount,"name",normalized]):"",
      no.length===10?JSON.stringify([date,amount,"number",no]):""].filter(Boolean);
  };
  const index=(db:Map<string,Candidate[]>,keys:string[],candidate:Candidate)=>{
    for(const key of keys){const bucket=db.get(key)??[];if(bucket.length<=128)bucket.push(candidate);db.set(key,bucket);}
  };
  if(ws.mode==="personal")for(const item of ws.personal.items) {
    for(const p of item.purchases??[]) {
      const id=item.docIds[0];if(!id)continue;
      const source:SourceView={docId:id,name:docs.get(id)?.name??null,sha256:docs.get(id)?.sha256??null,date:p.date,amount:p.total,
        unit:"KRW",locator:null,role:"카드표 대조 후보",approval:p.approvalNo,card:receiptCardIdentity(p.cardNo)};
      index(cardIndex,keyList(p.date,p.total,p.merchant,p.merchantNo),{source,rowId:item.id,category:item.category,merchantNo:p.merchantNo});
    }
    for(const p of item.receiptProofs??[]) {
      const source:SourceView={docId:p.docId,name:docs.get(p.docId)?.name??null,sha256:docs.get(p.docId)?.sha256??null,
        date:p.date,amount:p.amount,unit:"KRW",locator:null,role:"다른 영수증 대조 후보",approval:p.approvalNo,card:receiptCardIdentity(p.cardNo)};
      index(receiptIndex,keyList(p.date,p.amount,p.name,p.merchantNo),{source,rowId:item.id,category:p.category,merchantNo:p.merchantNo});
    }
  }
  return rows.filter(row=>row.date.startsWith(year)||row.dateMissing||byId.has(row.id)).flatMap(row=>{
    const entry=isEntry(row),pay=isPay(row),item=!entry&&!pay?row as DeductItem:undefined;
    const linked=row.docIds.length>1 || !!item?.receiptCardCovered || !!item?.cardDuplicates;
    const prior=byId.get(row.id);
    // Include actual held/linked records; normal single-source items still live in the Files view.
    if(!row.check&&!linked&&!prior)return [];
    const sources=rowSources(row,docs);
    let sourceTruncated=false;
    const candidates=new Set<Candidate>();
    function findCandidates(db:Map<string,Candidate[]>,proof:{date:string|null;amount:number;name:string;merchantNo?:string;approvalNo?:string;cardNo?:string},category?:string) {
      for(const key of keyList(proof.date,proof.amount,proof.name,proof.merchantNo)) {
        const bucket=db.get(key)??[];
        if(bucket.length>128)sourceTruncated=true;
        for(const candidate of bucket.slice(0,128)){
          if(candidate.rowId===row.id||(category&&category!==candidate.category))continue;
          if(proof.approvalNo&&candidate.source.approval&&approvalKey(proof.approvalNo)!==approvalKey(candidate.source.approval))continue;
          if(!sameCard(proof.cardNo,candidate.source.card))continue;
          if(candidates.size>=128&&!candidates.has(candidate)){sourceTruncated=true;break;}
          candidates.add(candidate);
        }
      }
    }
    if(item?.receiptCardReviewKey||item?.check===RECEIPT_CARD_CHECK||item?.receiptCardCovered) {
      for(const proof of item?.receiptProofs??[])if(proof.evidence==="card")findCandidates(cardIndex,proof);
    }
    if(item?.check===RECEIPT_OVERLAP_CHECK||prior?.kind==="receiptDuplicate") {
      for(const proof of item?.receiptProofs??[])findCandidates(receiptIndex,proof,item?.category);
    }
    if(item?.cardDuplicates||item?.cardUncertain){
      for(const p of item.purchases??[])findCandidates(cardIndex,{date:p.date,amount:p.total,name:p.merchant,merchantNo:p.merchantNo,approvalNo:p.approvalNo,cardNo:p.cardNo});
    }
    sources.push(...[...candidates].map(c=>c.source));
    const sourceDocIds=[...new Set([...row.docIds,...sources.map(s=>s.docId).filter(Boolean)])];
    const documentRefs=sourceDocIds.flatMap(id=>{const sha256=docs.get(id)?.sha256;return sha256?[{docId:id,sha256}]:[];});
    const docFacts=sourceDocIds.map(id=>{const doc=docs.get(id);return [doc?.sha256??null,doc?.size??null];}).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
    const amount=entry?(row as Entry).total:pay?(row as Pay).gross:(row as DeductItem).amount;
    const title=entry?(row as Entry).merchant:pay?(row as Pay).payer:(row as DeductItem).name;
    const inPeriod=entry ? row.date.startsWith(year)&& (Number(row.date.slice(5,7))<=6?1:2)===ws.business.period.half : row.date.startsWith(year);
    const included=entry?!row.check&&(row as Entry).use==="business"&&inPeriod:pay?payable.has(row.id):itemStatus(item!,ws.personal).ok;
    // Date/amount/approval masked facts and source hashes, not paths or remappable IDs.
    const key=digest([row.id,row.date,amount,entry?(row as Entry).direction:pay?(row as Pay).kind:item?.category,
      entry?(row as Entry).use:pay?null:item?.pay,docFacts,item?.receiptCardReviewKey??null,
      sources.map(s=>[s.sha256,s.date,s.paidOn,s.amount,s.role,s.approval,s.card]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))]);
    const decision=prior?.groupKey===key?prior:undefined;
    const canReview=!sourceTruncated&&documentRefs.length<=200;
    // Other receipt/business conflicts still need the existing date/amount confirmation screen.
    // Only the core receipt-vs-card review stores a fingerprint that automatically invalidates changed evidence.
    const canSeparate=canReview&&!!item&&!item.dateMissing&&item.amount>0&&!!item.receiptCardReviewKey&&
      (item.check===RECEIPT_CARD_CHECK||!!item.receiptCardCovered);
    const covered=entry&&isIncluded(row)||!!item?.receiptCardCovered||!!item?.cardDuplicates;
    const pending=entry?needsCheck(row):!!row.check;
    const raw=sources.length && sources.every(s=>s.amount!==null)?sources.reduce((sum,s)=>sum+(s.amount??0),0):null;
    return [{key,rowId:row.id,kind:entry?"entry":pay?"pay":"item",title,date:row.date,amount,included,check:row.check??null,
      sourceRefs:sources.slice(0,100),documentRefs,occurrences:sources.length,rawOccurrenceTotal:!sourceTruncated&&Number.isSafeInteger(raw)?raw:null,
      rawTotalMeaning:"원본별 금액 합계(겹치는 원본도 포함). 신고 합계가 아닙니다.",covered,pending,canSeparate,canReview,sourceTruncated,
      reviewState:prior&&!decision?"stale":pending?"pending":decision?"reviewed":covered?"covered":"linked",decision} as Group];
  });
}
export function buildEvidenceWorkbench(ws:Workspace,revision:string,offset=0,kind="all") {
  const all=groups(ws).filter(g=>kind==="all"||g.reviewState===kind);
  const subset=all.slice(Math.max(0,offset),Math.max(0,offset)+40);
  return {revision,scope:ws.mode,period:viewedPeriod(ws),count:all.length,offset,next:offset+subset.length<all.length?offset+subset.length:null,
    totals:{pending:all.filter(g=>g.pending).length,includedRows:all.filter(g=>g.included).length,covered:all.filter(g=>g.covered).length},
    groups:subset};
}
const requestSchema=z.object({revision:z.string().min(1).max(200),key:hex,rowId:docKey,choice:z.enum(["reviewed","separate","undo"])});
export function confirmEvidenceGroup(ws:Workspace, input:z.infer<typeof requestSchema>,ctx:EvidenceContext) {
  const current=groups(ws).find(g=>g.rowId===input.rowId);
  if(!current||current.key!==input.key)ctx.fail("자료 또는 대조 근거가 바뀌었어요. 다시 확인해 주세요.",409);
  const mode=ws.mode;
  if(!mode)ctx.fail("장부를 선택해 주세요.",409);
  const state=evidenceState(ws),prior=state.decisions.find(d=>d.rowId===current.rowId);
  const item=mode==="personal"?ws.personal.items.find(i=>i.id===current.rowId):undefined;
  let kind:EvidenceDecision["kind"]="note";
  if(!current.canReview&&input.choice!=="undo")ctx.fail("겹치는 원본이 너무 많아 해당 자료의 확인 화면에서 범위를 좁혀 주세요.",409);
  if(input.choice==="separate") {
    if(!item||!current.canSeparate)ctx.fail("이 자료는 별도 거래로 자동 확정할 수 없어요. 원래 확인 화면에서 원본을 비교해 주세요.",409);
    if(item.receiptCardReviewKey&&(item.check===RECEIPT_CARD_CHECK||item.receiptCardCovered)) {
      item.receiptCardApprovedKey=item.receiptCardReviewKey;
      if(item.check===RECEIPT_CARD_CHECK)delete item.check;
      reconcileReceiptCards(ws.personal.items);kind="receiptCard";
    }else ctx.fail("현재 확인할 결제 여부가 달라졌어요.",409);
  } else if(input.choice==="undo") {
    if(!prior || prior.groupKey!==current.key)ctx.fail("이전 확인 범위가 바뀌어서 그대로 취소할 수 없어요.",409);
    if(item&&prior.kind==="receiptCard"){delete item.receiptCardApprovedKey;reconcileReceiptCards(ws.personal.items);}
    if(item&&prior.kind==="receiptDuplicate"){item.check=RECEIPT_OVERLAP_CHECK;reconcileReceiptReviews(ws.personal.items);reconcileReceiptCards(ws.personal.items);}
    storeEvidence(ws,{decisions:state.decisions.filter(d=>d.rowId!==current.rowId)});return;
  }
  const unique=current.documentRefs;
  const decision:EvidenceDecision={groupKey:current.key,rowId:current.rowId,period:viewedPeriod(ws)??"",decision:input.choice,kind,at:new Date().toISOString(),revision:input.revision,sourceRefs:unique};
  const decisions=[...state.decisions.filter(d=>d.rowId!==current.rowId),decision];
  if(decisions.length>2000)ctx.fail("확인 기록 한도에 도달했어요. 필요한 기록을 먼저 정리해 주세요.",409);
  storeEvidence(ws,{decisions});
}
export function registerEvidenceRoutes(app:FastifyInstance,ctx:EvidenceContext) {
  app.get("/api/reconcile", async(request,reply)=>{
    reply.header("Cache-Control","no-store");
    const query=z.object({offset:z.coerce.number().int().min(0).max(200000).default(0),kind:z.enum(["all","pending","covered","linked","reviewed","stale"]).default("all")}).safeParse(request.query);
    if(!query.success)ctx.fail("대조 범위를 확인해 주세요.");
    const ws=await ctx.read(request,reply);
    return buildEvidenceWorkbench(ws,ctx.revision(ws),query.data.offset,query.data.kind);
  });
  app.post("/api/reconcile/confirm", (request,reply)=>{
    const parsed=requestSchema.safeParse(request.body);if(!parsed.success)ctx.fail("검토할 거래와 판본을 확인해 주세요.");
    return ctx.write(request,reply,parsed.data.revision,ws=>confirmEvidenceGroup(ws,parsed.data,ctx));
  });
}
