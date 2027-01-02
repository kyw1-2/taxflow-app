import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Workspace } from "../store";
import { viewedPeriod, type Doc } from "@taxflow/tax-core";
import { type TaxPlanningState, type PlanningSnapshot, type Proof, type PlanningSource, type Scenario,
  emptyTaxPlanning, latestPlanning, matchingDoc, proofPresent, snapshotProof, assetViews, payCalendar, lossViews, lossPreview,
  planningTrace, comparePlanning, planningRules } from "../../../../packages/tax-core/src/workflows/tax-planning";

const id=z.string().min(1).max(180);
const label=z.string().trim().min(1).max(120);
const note=z.string().trim().max(500);
const money=z.number().int().min(0).max(1_000_000_000_000);
const year=z.number().int().min(2000).max(2100);
const day=z.iso.date().regex(/^20/);
const month=z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/);
const source=z.object({docId:id,sha256:z.string().regex(/^[a-fA-F0-9]{64}$/)}).strict();
const proof=z.object({source:source.optional(),snapshotId:id.optional()}).strict();
const revision=z.object({id,key:id,requestId:id,at:z.iso.datetime(),replaces:id.optional(),archived:z.boolean().optional()}).strict();
const assetFields=z.object({entryId:id,source:source.optional(),acquiredOn:day,inServiceOn:day.optional(),dispositionOn:day.optional(),
  dispositionKind:z.enum(["none","sold","private","closed","unknown"]),group:z.enum(["equipment","vehicle","property","other","unknown"]),
  method:z.enum(["declining5","other","unknown"]),costBasis:money.optional(),actualVatCredit:money.optional(),basisProof:proof.optional(),methodProof:proof.optional(),note}).strict();
const signed=z.number().int().min(-1_000_000_000_000).max(1_000_000_000_000);
const entryEvidence=z.object({date:day,supply:signed,vat:signed,total:signed}).strict();
const depFields=z.object({assetKey:id,year,amount:money,proof,note}).strict();
const payFields=z.object({label,workerRef:label,employmentClass:z.enum(["regular","daily","business","other","unknown"]),
  attribution:month,paidOn:day.optional(),deemedOn:day.optional(),industryCode:z.string().regex(/^\d{6}$/).optional(),businessKind:z.enum(["ordinary","yearEnd","unknown"]).optional(),gross:money.min(1),nationalTax:money.optional(),localTax:money.optional(),
  actualNet:money.optional(),entryId:id.optional(),source:source.optional(),checkedPayment:z.boolean(),note}).strict();
const taskFields=z.object({taskKey:z.string().min(1).max(80_000),state:z.enum(["userReviewed","evidenceLinked","open"]),proof:proof.optional(),note}).strict();
const lossFields=z.object({originYear:year,incomeClass:z.enum(["business","rental","unknown"]),amount:money.min(1),proof,note}).strict();
const useFields=z.object({lossKey:id,claimYear:year,incomeClass:z.enum(["business","wage","other","rental"]),amount:money,proof,note}).strict();
const maxRows=1200;
const rows=<T extends z.ZodRawShape>(schema:z.ZodObject<T>)=>z.array(schema).max(maxRows);
const baseState=z.object({version:z.literal(1),assets:rows(revision.extend({...assetFields.shape,entryEvidence})),
  depreciation:rows(revision.extend(depFields.shape)),payments:rows(revision.extend(payFields.shape)),taskMarks:rows(revision.extend(taskFields.shape)),
  losses:rows(revision.extend(lossFields.shape)),lossUses:rows(revision.extend(useFields.shape))}).strict();
export const taxPlanningSchema=baseState.superRefine((state,ctx)=>{
  const seenIds=new Set<string>(),requests=new Set<string>();
  for(const [name,records] of Object.entries(state).filter(([k])=>k!=="version") as Array<[string,Array<{id:string;key:string;requestId:string;replaces?:string;archived?:boolean}>]>){
    const previous=new Map<string,string>();
    records.forEach((row,i)=>{
      if(seenIds.has(row.id)||requests.has(row.requestId)||row.replaces!==previous.get(row.key)||(!previous.has(row.key)&&row.archived))
        ctx.addIssue({code:"custom",message:"기록 판본 연결이 잘못됐어요.",path:[name,i]});
      seenIds.add(row.id);requests.add(row.requestId);previous.set(row.key,row.id);
    });
  }
  const assetKeys=new Set(state.assets.map(a=>a.key)),lossKeys=new Set(state.losses.map(l=>l.key));
  if(state.depreciation.some(d=>!assetKeys.has(d.assetKey))||state.lossUses.some(d=>!lossKeys.has(d.lossKey)))
    ctx.addIssue({code:"custom",message:"자산 또는 결손금 이력 연결을 확인해 주세요."});
  const unique=(arr:string[])=>new Set(arr).size===arr.length;
  if(!unique(latestPlanning(state.assets).map(a=>a.entryId))||
    !unique(latestPlanning(state.payments).map(a=>a.label))||
    !unique(latestPlanning(state.depreciation).map(d=>d.assetKey+"/"+d.year))||
    !unique(latestPlanning(state.losses).map(l=>l.originYear+"/"+l.incomeClass))||
    !unique(latestPlanning(state.lossUses).map(l=>l.lossKey+"/"+l.claimYear))||
    !unique(latestPlanning(state.taskMarks).map(t=>t.taskKey)))
    ctx.addIssue({code:"custom",message:"중복된 현재 기록이 있어요."});
  const activeUses=latestPlanning(state.lossUses);
  if(latestPlanning(state.losses,true).some(l=>activeUses.filter(u=>u.lossKey===l.key).reduce((n,u)=>n+u.amount,0)>l.amount))
    ctx.addIssue({code:"custom",message:"결손금 발생액보다 큰 실제 사용 기록이 있어요."});
});
const edit=z.object({requestId:id,key:id.optional(),replaces:id.optional()}).strict();
const action=<K extends string,T extends z.ZodRawShape>(kind:K,fields:T)=>edit.extend({kind:z.literal(kind),...fields});
export const taxPlanningActionSchema=z.discriminatedUnion("kind",[
  action("asset.save",{value:assetFields}),
  action("asset.archive",{reason:label}),
  action("depreciation.save",{value:depFields}),
  action("payment.save",{value:payFields}),
  action("payment.archive",{reason:label}),
  action("task.mark",{value:taskFields}),
  action("loss.save",{value:lossFields}),
  action("loss.archive",{reason:label}),
  action("loss.use",{value:useFields}),
]);
export const taxPlanningScenarioSchema=z.object({year:year.min(2025).max(2027),half:z.union([z.literal(1),z.literal(2)]).optional(),
  taxpayer:z.enum(["general","simplified","exempt"]).optional(),pensionSavings:money.nullable().optional(),retirementPension:money.nullable().optional(),
  carriedLoss:money.nullable().optional(),consumerFacing:z.boolean().optional(),selfFiling:z.boolean().optional(),lossAmount:money.optional()}).strict();
export type TaxPlanningAction=z.infer<typeof taxPlanningActionSchema>;
export class TaxPlanningError extends Error {constructor(message:string,readonly status=400){super(message);}}
const fail=(message:string,status=400):never=>{throw new TaxPlanningError(message,status);};
const currentBook=(ws:Workspace)=>{if(!ws.mode)fail("먼저 장부 유형을 선택하세요.");return ws[ws.mode!];};
function requireSource(docs:Doc[],value?:PlanningSource):void {
  if(value&&!matchingDoc(docs,value))fail("원본 자료가 바뀌었거나 삭제됐어요. 목록을 다시 확인해 주세요.",409);
}
function verifyProof(docs:Doc[],refs:PlanningSnapshot[],p?:Proof,year?:number,required=false) {
  requireSource(docs,p?.source);
  if(p?.snapshotId&&!snapshotProof(refs,p.snapshotId,year))fail("신고 판본의 연도·유형 또는 사용자 확인 상태가 맞지 않아요.");
  if(required&&!proofPresent(docs,refs,p,year))fail("실제 자료 또는 사용자 확인 신고 판본을 연결해 주세요.");
}
const checked=<T>(schema:z.ZodType<T>,value:unknown,message:string):T=>{
  const parsed=schema.safeParse(value); if(!parsed.success)return fail(message);
  return parsed.data;
};
const readState=(state:unknown):TaxPlanningState=>state===undefined?emptyTaxPlanning():checked(taxPlanningSchema,state,"세무 업무대장 기록을 읽을 수 없어요. 백업을 확인해 주세요.");
function recentHistory(state:TaxPlanningState,docs:Doc[]) {
  const ref=(p?:PlanningSource)=>p?matchingDoc(docs,p)?.name??"원본 재확인 필요":"근거 미연결";
  const evidence=(p?:Proof)=>[p?.source?ref(p.source):"",p?.snapshotId?"연결 판본: "+p.snapshotId:""].filter(Boolean).join(" · ")||"근거 미연결";
  const rows=[
    ...state.assets.map(r=>({...r,kind:"자산",summary:r.acquiredOn+" · "+r.entryId+" · 가액 "+(r.costBasis??"미확인")+" · 공제세액 "+(r.actualVatCredit??"미확인"),evidence:[ref(r.source),evidence(r.basisProof),evidence(r.methodProof)].join(" / ")})),
    ...state.depreciation.map(r=>({...r,kind:"상각",summary:r.year+" · 실제 기록 "+r.amount,evidence:evidence(r.proof)})),
    ...state.payments.map(r=>({...r,kind:"지급",summary:r.label+" · 귀속 "+r.attribution+" · 지급 "+(r.paidOn??"미확인")+" · "+r.gross,evidence:ref(r.source)})),
    ...state.taskMarks.map(r=>({...r,kind:"기한 대조",summary:r.taskKey.split("/").slice(0,3).join(" · ")+" · "+r.state,evidence:evidence(r.proof)})),
    ...state.losses.map(r=>({...r,kind:"결손금",summary:r.originYear+" · "+r.incomeClass+" · 발생 "+r.amount,evidence:evidence(r.proof)})),
    ...state.lossUses.map(r=>({...r,kind:"결손금 사용",summary:r.claimYear+" · "+r.incomeClass+" · 사용 "+r.amount,evidence:evidence(r.proof)})),
  ];
  return {count:rows.length,items:rows.sort((a,b)=>b.at.localeCompare(a.at)).slice(0,40).map(r=>({id:r.id,key:r.key,at:r.at,kind:r.kind,summary:r.summary,evidence:r.evidence,archived:!!r.archived,replaces:r.replaces??null}))};
}
export function taxPlanningView(ws:Workspace,raw:unknown,refs:PlanningSnapshot[]=[],today?:string) {
  const book=currentBook(ws),state=readState(raw);
  const documents=book.docs.map(d=>({id:d.id,label:d.name,sha256:d.sha256,status:d.status}));
  if(ws.mode==="business") {
    const b=ws.business,linked=new Set(latestPlanning(state.assets).map(a=>a.entryId));
    return {mode:"business" as const,period:viewedPeriod(ws),year:b.period.year,documents,snapshots:refs,
      assetCandidates:b.entries.filter(e=>e.account==="asset"&&e.direction==="purchase"&&e.use==="business"&&!e.check&&!e.dateMissing&&e.total>0).map(e=>({id:e.id,date:e.date,label:e.merchant,total:e.total,vat:e.vat,docIds:e.docIds,linked:linked.has(e.id)})),
      payrollCandidates:b.entries.filter(e=>e.account==="payroll"&&e.direction==="purchase"&&e.use==="business"&&!e.check&&!e.dateMissing&&e.total>0).map(e=>({id:e.id,date:e.date,label:e.merchant,total:e.total,docIds:e.docIds})),
      assets:assetViews(b,state,refs),calendar:payCalendar(b,state),losses:lossViews(b,state,refs),received:[],
      trace:planningTrace(b,today),rules:planningRules,revisions:recentHistory(state,b.docs),
      history:{assets:state.assets.length,depreciation:state.depreciation.length,payments:state.payments.length,tasks:state.taskMarks.length,losses:state.losses.length,lossUses:state.lossUses.length}};
  }
  return {mode:"personal" as const,period:viewedPeriod(ws),year:ws.personal.year,documents,snapshots:refs,assetCandidates:[],payrollCandidates:[],
    assets:[],calendar:{payments:[],tasks:[],pending:[],historicalMarks:0},losses:[],
    received:ws.personal.pays.map(p=>({id:p.id,kind:p.kind,date:p.date,paidOn:p.paidOn??null,amount:p.gross,tax:p.tax,industry:p.industry??null,
      review:p.check??p.withholdingNote??(!p.paidOn?"실제 지급일 원본 확인 필요":null),docIds:p.docIds})),
    trace:planningTrace(ws.personal,today),rules:planningRules,revisions:{count:0,items:[]},
    history:{assets:0,depreciation:0,payments:0,tasks:0,losses:0,lossUses:0}};
}
export function compareTaxPlanning(ws:Workspace,rawScenario:unknown,rawState?:unknown,refs:PlanningSnapshot[]=[],today?:string) {
  const scenario=checked(taxPlanningScenarioSchema,rawScenario,"비교할 연도·가정 입력값을 확인해 주세요.");
  const book=currentBook(ws);const state=readState(rawState);
  if(ws.mode==="personal"&&["half","taxpayer","pensionSavings","retirementPension","carriedLoss","consumerFacing","lossAmount"].some(k=>Object.hasOwn(scenario,k)))
    fail("사업자 장부의 가정은 개인 장부에 혼합할 수 없어요.");
  const {lossAmount,...rest}=scenario;
  return {...comparePlanning(book,rest as Scenario,today),loss:lossAmount!==undefined&&ws.mode==="business"?lossPreview(ws.business,state,refs,scenario.year,lossAmount):null};
}
type Edit={requestId:string;key?:string;replaces?:string};
interface Row {id:string;key:string;requestId:string;at:string;replaces?:string;archived?:boolean}
function previous<T extends Row>(rows:T[],action:Edit):T|undefined{
  if(!action.key&&!action.replaces)return undefined;
  const last=latestPlanning(rows,true).find(r=>r.key===action.key);
  if(!last||last.id!==action.replaces||last.archived)fail("기록이 다른 곳에서 바뀌었어요. 새로 확인해 주세요.",409);
  return last;
}
function stamp(action:Edit,old?:Row):Row {
  return {id:randomUUID(),key:old?.key??randomUUID(),requestId:action.requestId,at:new Date().toISOString(),...(old?{replaces:old.id}:{})};
}
function noOther<T extends Row>(rows:T[],old:T|undefined,condition:(row:T)=>boolean){
  if(latestPlanning(rows).some(r=>r.key!==old?.key&&condition(r)))fail("동일 대상의 현재 기록이 이미 있어요. 그 기록을 정정해 주세요.",409);
}
/** Pure update: no write to existing state or ledger. Central route guards active revision and commits atomically. */
export function applyTaxPlanningAction(ws:Workspace,raw:unknown,rawAction:unknown,refs:PlanningSnapshot[]=[]):TaxPlanningState {
  if(ws.mode!=="business")fail("사업자 업무 기록을 바꾸려면 사업자 장부를 열어 주세요.",409);
  const a=checked(taxPlanningActionSchema,rawAction,"입력한 세무 업무 기록이 올바르지 않아요.");
  const current=readState(raw),state=structuredClone(current),b=ws.business;
  if([state.assets,state.depreciation,state.payments,state.taskMarks,state.losses,state.lossUses].some(rows=>rows.some(r=>r.requestId===a.requestId)))
    return fail("이미 처리한 요청이에요. 기록을 새로 불러와 주세요.",409);
  switch(a.kind){
    case "asset.save":{
      const value=a.value as z.infer<typeof assetFields>,old=previous(state.assets,a);
      const entry=b.entries.find(e=>e.id===value.entryId&&e.account==="asset"&&e.direction==="purchase"&&e.use==="business"&&!e.check&&!e.dateMissing&&e.total>0);
      if(!entry)return fail("현재 확인 가능한 사업용 자산 매입 거래를 선택하세요.");
      requireSource(b.docs,value.source); verifyProof(b.docs,refs,value.basisProof);verifyProof(b.docs,refs,value.methodProof);
      if(value.source&&!b.docs.some(d=>entry.docIds.includes(d.id)&&d.sha256===value.source!.sha256)) fail("취득 거래와 연결된 원본을 선택하세요.");
      if(value.inServiceOn&&value.inServiceOn<value.acquiredOn||value.dispositionOn&&value.dispositionOn<(value.inServiceOn??value.acquiredOn))fail("취득·사용·처분 날짜의 순서를 확인하세요.");
      if(value.dispositionKind==="none"&&value.dispositionOn)fail("처분일과 처분 유형을 함께 확인하세요.");
      if(value.actualVatCredit!==undefined&&value.actualVatCredit>Math.max(0,entry.vat))fail("실제 공제 부가세가 연결된 매입세액보다 큽니다. 별도 거래라면 분리해 주세요.");
      if(old&&old.entryId!==value.entryId)fail("취득 거래를 바꾸려면 이전 기록을 보관하고 새 자산 기록을 만드세요.");
      noOther(state.assets,old,x=>x.entryId===value.entryId);
      state.assets.push({...value,...stamp(a,old),entryEvidence:{date:entry.date,supply:entry.supply,vat:entry.vat,total:entry.total}});break;
    }
    case "asset.archive":{
      const old=previous(state.assets,a);if(!old)return fail("보관할 자산 기록을 골라 주세요.");
      state.assets.push({...old,...stamp(a,old),archived:true,note:String(a.reason)});break;
    }
    case "depreciation.save":{
      const value=a.value as z.infer<typeof depFields>,old=previous(state.depreciation,a);
      const asset=latestPlanning(state.assets).find(r=>r.key===value.assetKey);if(!asset)return fail("현재 자산 기록을 선택하세요.");
      if(value.year<Number(asset.acquiredOn.slice(0,4)))fail("취득 이전 연도 상각 기록인지 확인하세요.");
      if(old&&(old.assetKey!==value.assetKey||old.year!==value.year))fail("기존 연도의 기록만 정정할 수 있어요.");
      verifyProof(b.docs,refs,value.proof,value.year,true);noOther(state.depreciation,old,x=>x.assetKey===value.assetKey&&x.year===value.year);
      state.depreciation.push({...value,...stamp(a,old)});break;
    }
    case "payment.save":{
      const value=a.value as z.infer<typeof payFields>,old=previous(state.payments,a);
      requireSource(b.docs,value.source);
      if(value.checkedPayment&&(!value.source||(!value.paidOn&&!value.deemedOn)))fail("지급일과 원본을 연결해야 기록의 대조 표시를 할 수 있어요.");
      if((value.nationalTax??0)+(value.localTax??0)>value.gross||(value.actualNet??0)>value.gross)fail("세액·실수령액이 총 지급액을 넘습니다.");
      if(value.entryId){
        const entry=b.entries.find(e=>e.id===value.entryId&&e.account==="payroll"&&e.direction==="purchase"&&e.use==="business"&&!e.check&&!e.dateMissing);
        if(!entry)return fail("급여 거래가 현재 없거나 확인 대기입니다.");
        const used=latestPlanning(state.payments).filter(p=>p.key!==old?.key&&p.entryId===value.entryId).reduce((n,p)=>n+p.gross,0);
        if(used+value.gross>entry.total)fail("연결한 지급 기록 합계가 장부 급여 금액을 넘어요. 실제 지급과 거래를 대조하세요.");
      }
      noOther(state.payments,old,x=>x.label===value.label);
      state.payments.push({...value,...stamp(a,old)});break;
    }
    case "payment.archive":{
      const old=previous(state.payments,a);if(!old)return fail("보관할 지급 기록을 선택하세요.");
      state.payments.push({...old,...stamp(a,old),archived:true,note:String(a.reason)});break;
    }
    case "task.mark":{
      const value=a.value as z.infer<typeof taskFields>,old=previous(state.taskMarks,a);
      if(!payCalendar(b,state).tasks.some(t=>t.key===value.taskKey))fail("현재 지급 기록이 바뀌었어요. 기한을 다시 확인해 주세요.",409);
      if(old&&old.taskKey!==value.taskKey)fail("해당 기한의 기록만 정정할 수 있어요.");
      if(value.state==="evidenceLinked"&&!value.proof?.source)fail("접수증 또는 납부 자료를 선택하세요.");
      verifyProof(b.docs,refs,value.proof);noOther(state.taskMarks,old,x=>x.taskKey===value.taskKey);
      state.taskMarks.push({...value,...stamp(a,old)});break;
    }
    case "loss.save":{
      const value=a.value as z.infer<typeof lossFields>,old=previous(state.losses,a);
      verifyProof(b.docs,refs,value.proof,value.originYear);
      if(old&&(old.originYear!==value.originYear||old.incomeClass!==value.incomeClass))fail("발생연도·소득유형 변경은 별도 원래 기록을 확인한 뒤 진행하세요.");
      if(old&&latestPlanning(state.lossUses).filter(u=>u.lossKey===old.key).reduce((n,u)=>n+u.amount,0)>value.amount)
        fail("이미 기록한 사용액보다 작게 정정할 수 없어요. 사용 기록의 정정 근거부터 확인하세요.");
      noOther(state.losses,old,x=>x.originYear===value.originYear&&x.incomeClass===value.incomeClass);
      state.losses.push({...value,...stamp(a,old)});break;
    }
    case "loss.archive":{
      const old=previous(state.losses,a);if(!old)return fail("보관할 결손금 기록을 선택하세요.");
      if(latestPlanning(state.lossUses).some(u=>u.lossKey===old.key&&u.amount>0))fail("실제 사용 기록이 있어 보관 처리할 수 없어요. 사용 자료부터 정정하세요.");
      state.losses.push({...old,...stamp(a,old),archived:true,note:String(a.reason)});break;
    }
    case "loss.use":{
      const value=a.value as z.infer<typeof useFields>,old=previous(state.lossUses,a);
      const lot=latestPlanning(state.losses).find(l=>l.key===value.lossKey);if(!lot)return fail("발생 결손금 기록을 선택하세요.");
      if(value.claimYear<=lot.originYear)fail("발생연도 이후의 실제 사용연도를 선택하세요.");
      verifyProof(b.docs,refs,lot.proof,lot.originYear,true);verifyProof(b.docs,refs,value.proof,value.claimYear,true);
      if(old&&(old.lossKey!==value.lossKey||old.claimYear!==value.claimYear))fail("동일 사용연도 기록만 정정할 수 있어요.");
      noOther(state.lossUses,old,x=>x.lossKey===value.lossKey&&x.claimYear===value.claimYear);
      const used=latestPlanning(state.lossUses).filter(u=>u.key!==old?.key&&u.lossKey===value.lossKey).reduce((n,u)=>n+u.amount,0);
      if(used+value.amount>lot.amount)fail("발생액을 넘겨 같은 결손금을 다시 사용할 수 없어요.");
      if(lot.incomeClass==="rental"&&value.incomeClass!=="rental")fail("임대사업 결손금의 적용 대상은 별도 검토가 필요해요.");
      state.lossUses.push({...value,...stamp(a,old)});break;
    }
    default: fail("지원하는 업무대장 작업이 아니에요.");
  }
  return checked(taxPlanningSchema,state,"세무 업무대장의 기록 연결 또는 용량을 확인해 주세요.");
}
