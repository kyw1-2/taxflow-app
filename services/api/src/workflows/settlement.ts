import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {needsCheck,isIncluded,type Book} from "@taxflow/tax-core";
import {todayKst,type Workspace} from "../store";
import type { WorkflowContext } from "./context";
import { hashShape,revisionShape,workflowDate,workflowId,workflowMoney,workflowState,workflowText,sourceHash } from "./state";

const factInput=z.strictObject({id:workflowId,date:workflowDate,direction:z.enum(["in","out"]),amount:workflowMoney.positive(),
  sourceHash:hashShape.optional(),rowLocator:workflowText.optional(),accountSuffix:z.string().regex(/^\d{4}$/).optional(),
  note:z.string().trim().max(100).optional()}).refine(f=>!!f.sourceHash===!!f.rowLocator,"원본과 행을 같이 골라 주세요.");
const linkInput=z.strictObject({id:workflowId,factId:workflowId,entryId:z.string().min(1).max(80),cash:workflowMoney.positive(),
  fee:workflowMoney,feeSourceHash:hashShape.optional()}).refine(l=>(l.fee>0)===!!l.feeSourceHash,"수수료는 확인한 별도 자료가 필요해요.");
const fact=factInput;
const confirmedLink=z.strictObject({
  id:workflowId,factId:workflowId,entryId:z.string().min(1).max(80),cash:workflowMoney.positive(),
  fee:workflowMoney,feeSourceHash:hashShape.optional(),confirmedAt:z.iso.datetime(),
}).refine(l=>(l.fee>0)===!!l.feeSourceHash);
export const settlementSchema=z.strictObject({facts:z.array(fact).max(3000),links:z.array(confirmedLink).max(6000)}).superRefine((v,ctx)=>{
  const ids=new Map(v.facts.map(x=>[x.id,x])),links=new Set<string>(),sourceRows=new Set<string>(),linked=new Map<string,number>();
  if(ids.size!==v.facts.length)ctx.addIssue({code:"custom",message:"중복된 은행 행"});
  for(const f of v.facts)if(f.sourceHash&&f.rowLocator){const key=`${f.sourceHash}:${f.rowLocator}`;if(sourceRows.has(key))ctx.addIssue({code:"custom",message:"중복된 원본 행"});sourceRows.add(key);}
  for(const l of v.links){if(links.has(l.id)||!ids.has(l.factId))ctx.addIssue({code:"custom",message:"정산 연결 번호 불일치"});links.add(l.id);linked.set(l.factId,(linked.get(l.factId)??0)+l.cash);}
  for(const [id,cash] of linked)if(cash>(ids.get(id)?.amount??0))ctx.addIssue({code:"custom",message:"은행 행의 실제 유출입보다 연결액이 많아요."});
});
type Settlement=z.infer<typeof settlementSchema>;
export const settlementData=(book:Book):Settlement=>book.workflow?.settlement===undefined?{facts:[],links:[]}:settlementSchema.parse(book.workflow.settlement);
const action=z.discriminatedUnion("kind",[
  z.strictObject({kind:z.literal("add-facts"),revision:revisionShape,facts:z.array(factInput).min(1).max(500)}),
  z.strictObject({kind:z.literal("link"),revision:revisionShape,link:linkInput}),
  z.strictObject({kind:z.literal("unlink"),revision:revisionShape,id:workflowId,confirm:z.literal(true)}),
  z.strictObject({kind:z.literal("remove-fact"),revision:revisionShape,id:workflowId,confirm:z.literal(true)}),
]);
type Action=z.infer<typeof action>;
export function settlementView(book:Book){
  const data=settlementData(book),entries=new Map(book.entries.map(e=>[e.id,e])),facts=new Map(data.facts.map(f=>[f.id,f]));
  const remainingFacts=new Map(data.facts.map(f=>[f.id,f.amount])),remainingEntries=new Map(book.entries.map(e=>[e.id,e.total]));
  const reviewedFacts=new Map<string,number>(),reviewedEntries=new Map<string,number>(),confirmedFacts=new Map<string,number>();
  const add=(map:Map<string,number>,id:string,value:number)=>map.set(id,(map.get(id)??0)+value);
  const links=data.links.map(l=>{
    const f=facts.get(l.factId)!,e=entries.get(l.entryId);
    const hasProof=(!f.sourceHash||!!sourceHash(book,f.sourceHash))&&(!l.feeSourceHash||!!sourceHash(book,l.feeSourceHash));
    const valid=!!e&&e.use!=="personal"&&!isIncluded(e)&&e.total>0&&e.direction===(f.direction==="in"?"sale":"purchase")&&hasProof&&
      (remainingEntries.get(e.id)??0)>=l.cash+l.fee;
    remainingFacts.set(f.id,(remainingFacts.get(f.id)??0)-l.cash);
    const confirmed=valid&&!needsCheck(e!)&&!e!.dateMissing&&e!.use==="business";
    if(e)remainingEntries.set(e.id,Math.max(0,(remainingEntries.get(e.id)??0)-l.cash-l.fee));
    if(confirmed)add(confirmedFacts,f.id,l.cash);
    else{add(reviewedFacts,f.id,l.cash);if(e)add(reviewedEntries,e.id,l.cash+l.fee);}
    return {...l,entryDate:e?.date??null,entryName:e?.merchant??null,status:confirmed?"linked" as const:"review" as const};
  });
  const month=(date:string)=>/^20\d{2}-\d{2}/.test(date)?date.slice(0,7):"미확인";
  const totals=new Map<string,{month:string,in:number,out:number,sales:number,purchases:number,pending:number}>();
  const total=(m:string)=>{if(!totals.has(m))totals.set(m,{month:m,in:0,out:0,sales:0,purchases:0,pending:0});return totals.get(m)!;};
  for(const f of data.facts)total(month(f.date))[f.direction]+=f.amount;
  for(const e of book.entries)if(e.use!=="personal"&&!isIncluded(e)){if(needsCheck(e)||e.dateMissing)total(month(e.date)).pending+=e.total;else total(month(e.date))[e.direction==="sale"?"sales":"purchases"]+=e.total;}
  return {
    facts:data.facts.map(f=>({...f,remaining:remainingFacts.get(f.id)!,confirmed:confirmedFacts.get(f.id)??0,reviewReserved:reviewedFacts.get(f.id)??0,sourcePresent:f.sourceHash?!!sourceHash(book,f.sourceHash):null})),
    links,months:[...totals.values()].sort((a,b)=>a.month.localeCompare(b.month)),
    entries:book.entries.filter(e=>e.use!=="personal"&&!isIncluded(e)&&e.total>0).map(e=>({id:e.id,date:e.date,merchant:e.merchant,direction:e.direction,total:e.total,remaining:remainingEntries.get(e.id)!,reviewReserved:reviewedEntries.get(e.id)??0})),
    sources:book.docs.filter(d=>typeof d.sha256==="string"&&/^[a-f0-9]{64}$/i.test(d.sha256)).map(d=>({hash:d.sha256.toLowerCase(),name:d.name})),
  };
}
export function applySettlement(book:Book,input:Action,fail:WorkflowContext["fail"]){
  const data=settlementData(book);
  if(input.kind==="add-facts"){
    for(const f of input.facts){
      if(f.date>todayKst())return fail("입출금 확인 날짜는 오늘까지 골라 주세요.");
      if(f.sourceHash&&!sourceHash(book,f.sourceHash))return fail("선택한 원본을 다시 확인해 주세요.",409);
      const same=data.facts.find(old=>old.id===f.id||!!f.sourceHash&&old.sourceHash===f.sourceHash&&old.rowLocator===f.rowLocator);
      if(same){if(JSON.stringify(same)===JSON.stringify(f))continue;return fail("이미 있는 은행 행이에요. 원본·금액을 확인해 주세요.",409);}
      data.facts.push(f);
    }
  }else if(input.kind==="link"){
    const l=input.link, f=data.facts.find(f=>f.id===l.factId),e=book.entries.find(e=>e.id===l.entryId);
    if(!f||!e||e.use==="personal"||isIncluded(e)||e.total<=0||e.direction!==(f.direction==="in"?"sale":"purchase"))return fail("은행 입출금 방향과 원장의 상대 거래를 확인해 주세요.",409);
    if(l.fee&&f.direction!=="in")return fail("수수료가 포함된 순입금만 이 방식으로 연결할 수 있어요.");
    if(l.feeSourceHash&&!sourceHash(book,l.feeSourceHash)||f.sourceHash&&!sourceHash(book,f.sourceHash))return fail("원본이 없어 확인할 수 없어요.",409);
    const existing=data.links.find(a=>a.id===l.id);
    if(existing){const {confirmedAt,...saved}=existing;if(JSON.stringify(saved)===JSON.stringify(l))return;return fail("이미 다른 연결을 사용했어요.",409);}
    const usedFact=data.links.filter(link=>link.factId===f.id).reduce((n,l)=>n+l.cash,0);
    const usedEntry=data.links.filter(link=>link.entryId===e.id).reduce((n,l)=>n+l.cash+l.fee,0);
    if(usedFact+l.cash>f.amount||usedEntry+l.cash+l.fee>e.total)return fail("실제 은행 행 또는 원장 잔액을 넘는 연결이에요.",409);
    data.links.push({...l,confirmedAt:new Date().toISOString()});
  }else if(input.kind==="unlink"){
    if(!data.links.some(l=>l.id===input.id))return fail("연결을 찾지 못했어요.",404);
    data.links=data.links.filter(l=>l.id!==input.id);
  }else{
    if(data.links.some(l=>l.factId===input.id))return fail("이 은행 행과 연결된 정산을 먼저 해제해 주세요.",409);
    if(!data.facts.some(f=>f.id===input.id))return fail("은행 행을 찾지 못했어요.",404);
    data.facts=data.facts.filter(f=>f.id!==input.id);
  }
  const result=settlementSchema.safeParse(data);if(!result.success)return fail("은행 행과 연결 용량 또는 합계를 확인해 주세요.",409);
  workflowState(book).settlement=result.data;
}
export function registerSettlementRoutes(app:FastifyInstance,ctx:WorkflowContext){
  app.get("/api/workflows/settlement",async(req,reply)=>{
    const ws=await ctx.read(req,reply);if(ws.mode!=="business")return ctx.fail("입출금 대조는 사업자 장부에서 제공해요.",409);
    return {revision:ctx.revision(ws),...settlementView(ws.business)};
  });
  app.post("/api/workflows/settlement/action",async(req,reply)=>{
    const parsed=action.safeParse(req.body);if(!parsed.success)return ctx.fail("은행 행과 확인 금액을 다시 확인해 주세요.");
    return ctx.write(req,reply,parsed.data.revision,(ws:Workspace)=>{
      if(ws.mode!=="business")return ctx.fail("사업자 장부를 골라 주세요.",409);
      applySettlement(ws.business,parsed.data,ctx.fail);
    });
  });
}
