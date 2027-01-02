import { describe, expect, test } from "vitest";
import { createBook, createPersonalBook, calculateVat, businessForms, type Doc, type Entry } from "@taxflow/tax-core";
import type { Workspace } from "../store";
import { applyTaxPlanningAction, compareTaxPlanning, taxPlanningSchema, taxPlanningView } from "./tax-planning";
import { emptyTaxPlanning, latestPlanning, type TaxPlanningState, type PlanningSnapshot, type AssetFields, type PayFields } from "../../../../packages/tax-core/src/workflows/tax-planning";

const doc=(id:string,letter:string):Doc=>({id,name:"합성 "+id,ext:"pdf",size:120,sha256:letter.repeat(64),uploadedAt:"2026-01-01",type:"unknown",status:"done",message:"",fields:[],entryCount:0,duplicateCount:0});
const src=(d:Doc)=>({docId:d.id,sha256:d.sha256});
const entry=(patch:Partial<Entry> & Pick<Entry,"id">):Entry=>({docIds:["asset-doc"],date:"2026-01-05",merchant:"합성 장비",direction:"purchase",evidence:"tax_invoice",electronic:false,account:"asset",use:"business",reason:"",supply:10_000_000,vat:1_000_000,total:11_000_000,...patch});
const fresh=():Workspace=>{
  const b=createBook("2026-06-30");b.profile.openDate="2025-01-01";b.answers.selfFiling=false;
  b.docs=[doc("asset-doc","a"),doc("proof","b"),doc("pay-doc","c"),doc("receipt","d")];
  b.entries=[entry({id:"asset"})];
  return{version:2,mode:"business",business:b,personal:createPersonalBook("2026-06-30")};
};
const refs:PlanningSnapshot[]=[
  {id:"loss-2021",period:"2021-income",taxKind:"income",status:"userReported",formId:"income"},
  {id:"loss-2022",period:"2022-income",taxKind:"income",status:"receiptAttached",formId:"income"},
  {id:"income-2025",period:"2025-income",taxKind:"income",status:"receiptAttached",formId:"income"},
  {id:"income-2026",period:"2026-income",taxKind:"income",status:"userReported",formId:"income"},
  {id:"draft",period:"2025-income",taxKind:"income",status:"draft",formId:"income"},
];
let count=0;
function save(ws:Workspace,state:TaxPlanningState,kind:string,value:unknown,old?:{key:string;id:string},requestId="req-"+(++count)){
  return applyTaxPlanningAction(ws,state,{kind,requestId,value,...(old?{key:old.key,replaces:old.id}:{})},refs);
}
const baseAsset=(ws:Workspace,patch:Partial<AssetFields>={}):AssetFields=>({entryId:"asset",source:src(ws.business.docs[0]!),acquiredOn:"2026-01-05",inServiceOn:"2026-01-05",dispositionKind:"none",group:"equipment",method:"declining5",costBasis:10_000_000,actualVatCredit:1_000_000,basisProof:{source:src(ws.business.docs[1]!)},methodProof:{source:src(ws.business.docs[1]!)},note:"합성 확인",...patch});
const basePay=(ws:Workspace,patch:Partial<PayFields>={}):PayFields=>({label:"pay-1",workerRef:"익명코드 A",employmentClass:"regular",attribution:"2026-10",paidOn:"2026-10-10",gross:2_000_000,nationalTax:20_000,localTax:2_000,source:src(ws.business.docs[2]!),checkedPayment:true,note:"",...patch});
const view=(ws:Workspace,s:TaxPlanningState)=>taxPlanningView(ws,s,refs,"2027-01-02");

describe("TF-F07 source-backed asset lifecycle",()=>{
  test("closed equipment uses actual source basis and limited usage without changing ledger",()=>{
    const ws=fresh();ws.business.profile.closeDate="2026-04-04";const before=structuredClone(ws);
    const s=save(ws,emptyTaxPlanning(),"asset.save",baseAsset(ws));
    const a=view(ws,s).assets[0]!;
    expect(a).toMatchObject({linked:true,currentVat:1_000_000,expectedBasis:10_000_000,candidate:1_127_500,remaining:10_000_000});
    expect(a.costBasis).toBe(10_000_000);expect(ws).toEqual(before);
    expect(()=>save(ws,s,"asset.save",baseAsset(ws))).toThrow(/이미/);
  });
  test("depreciation history is actual recorded amount, not an auto-applied estimate; preserves revision and original",()=>{
    const ws=fresh();let s=save(ws,emptyTaxPlanning(),"asset.save",baseAsset(ws));const key=s.assets[0]!.key;
    s=save(ws,s,"depreciation.save",{assetKey:key,year:2026,amount:3_000_000,proof:{snapshotId:"income-2026"},note:"실제 신고 자료"});
    expect(view(ws,s).assets[0]).toMatchObject({remaining:7_000_000,thisYear:{amount:3_000_000}});
    const first=s.depreciation[0]!;
    s=save(ws,s,"depreciation.save",{assetKey:key,year:2026,amount:2_900_000,proof:{snapshotId:"income-2026"},note:"정정"},first);
    expect(s.depreciation.map(d=>d.amount)).toEqual([3_000_000,2_900_000]);
    expect(view(ws,s).assets[0]).toMatchObject({remaining:7_100_000});
    expect(view(ws,s).revisions.items.filter(r=>r.kind==="상각").map(r=>r.summary)).toEqual(expect.arrayContaining([expect.stringContaining("3000000"),expect.stringContaining("2900000")]));
    expect(()=>save(ws,s,"depreciation.save",{assetKey:key,year:2026,amount:3,proof:{snapshotId:"income-2026"},note:"중복"})).toThrow(/이미/);
    ws.business.period={year:2027,half:1};
    expect(view(ws,s).assets[0]).toMatchObject({candidate:null,remaining:7_100_000});
  });
  test("missing proof or prior years never silently create authority or estimate, hash remap preserves evidence",()=>{
    const ws=fresh();let s=save(ws,emptyTaxPlanning(),"asset.save",baseAsset(ws));
    ws.business.docs[0]!.id="restored-doc";ws.business.entries[0]!.docIds=["restored-doc"];
    expect(view(ws,s).assets[0]?.linked).toBe(true);
    ws.business.docs=ws.business.docs.filter(d=>d.id!=="proof");
    expect(view(ws,s).assets[0]).toMatchObject({candidate:null,remaining:null});
    ws.business.period={year:2027,half:1};expect(view(ws,s).assets[0]?.reasons.join(" ")).toContain("과거 연도별 실제");
    expect(taxPlanningSchema.parse(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
  test("source transaction mismatch, unsupported and disposed dates stay under review",()=>{
    const ws=fresh();const s=save(ws,emptyTaxPlanning(),"asset.save",baseAsset(ws,{group:"vehicle",dispositionKind:"private",dispositionOn:"2026-04-01"}));
    expect(view(ws,s).assets[0]?.candidate).toBeNull();expect(view(ws,s).assets[0]?.reasons.join(" ")).toContain("처분");
    ws.business.entries[0]!.total++;
    expect(view(ws,s).assets[0]?.linked).toBe(false);
    expect(()=>save(fresh(),emptyTaxPlanning(),"asset.save",baseAsset(fresh(),{inServiceOn:"2025-12-31"}))).toThrow(/순서/);
  });
});
describe("TF-F08 calculation provenance and scenarios",()=>{
  test("form data and precise supported VAT input contributions match existing engine",()=>{
    const ws=fresh(),base=businessForms(ws.business),v=view(ws,emptyTaxPlanning());
    const f=v.trace.forms.find(f=>f.id==="vat")!;
    expect(f.lines.map(({key,...line})=>line)).toEqual(base.find(f=>f.id==="vat")!.lines);
    expect(f.lineEvidence.find(e=>e.line==="12")).toMatchObject({kind:"exact-amount-and-vat",count:1,amount:10_000_000,vat:1_000_000,rows:[{id:"asset"}]});
    expect(f.lineEvidence.find(e=>e.line==="12")!.vat).toBe(calculateVat(ws.business).lines["12"]!.vat);
    ws.business.entries.push(entry({id:"later",date:"2026-07-10"}));expect(view(ws,emptyTaxPlanning()).trace.forms.find(f=>f.id==="vat")?.sourceScope.count).toBe(1);
  });
  test("scenarios are read-only even across historical year, taxpayer and changed settings",()=>{
    const ws=fresh(),state=emptyTaxPlanning(),before=structuredClone(ws);
    const result=compareTaxPlanning(ws,{year:2027,half:2,taxpayer:"exempt",carriedLoss:100_000,selfFiling:true},state,refs,"2027-01-02");
    expect(result.before.year).toBe(2026);expect(result.after.year).toBe(2027);
    expect(result.assumption).toContain("실제 답변을 변경하지");expect(ws).toEqual(before);expect(state).toEqual(emptyTaxPlanning());
    expect(result.changes.length).toBeGreaterThan(0);
    ws.mode="personal";
    expect(()=>compareTaxPlanning(ws,{year:2027,carriedLoss:1},state,refs)).toThrow(/혼합/);
    const old=structuredClone(ws),personal=compareTaxPlanning(ws,{year:2027,selfFiling:false},state,refs);
    expect(personal.after.mode).toBe("personal");expect(ws).toEqual(old);
  });
});
describe("TF-F09 payment deadlines and statement evidence",()=>{
  test("2026 closure Oct 15 special dates and December closure holidays; payments are independent of ledger",()=>{
    const ws=fresh();ws.business.profile.closeDate="2026-10-15";let state=save(ws,emptyTaxPlanning(),"payment.save",basePay(ws));
    expect(view(ws,state).calendar.tasks.map(t=>[t.kind,t.due])).toEqual([["withholding","2026-11-10"],["regularSimple","2026-11-30"],["regularAnnual","2026-12-31"]]);
    expect(ws.business.entries).toHaveLength(1);
    const ws2=fresh();ws2.business.profile.closeDate="2026-12-15";
    state=save(ws2,emptyTaxPlanning(),"payment.save",basePay(ws2,{paidOn:"2026-12-10",attribution:"2026-12"}));
    expect(view(ws2,state).calendar.tasks.find(t=>t.kind==="regularSimple")?.due).toBe("2027-02-01");
    expect(view(ws2,state).calendar.tasks.find(t=>t.kind==="regularAnnual")?.due).toBe("2027-03-02");
  });
  test("2027 regular monthly due differs from grace, unknown attribution/deemed and unknown industry held",()=>{
    const ws=fresh();let s=save(ws,emptyTaxPlanning(),"payment.save",basePay(ws,{attribution:"2027-01",paidOn:"2027-01-10"}));
    const simple=view(ws,s).calendar.tasks.find(t=>t.kind==="regularSimple");
    expect(simple).toMatchObject({period:"2027-01",due:"2027-03-02"});expect(simple?.grace).toContain("특례는 별개");
    s=save(ws,s,"payment.save",basePay(ws,{label:"noDate",paidOn:undefined,checkedPayment:false}));
    s=save(ws,s,"payment.save",basePay(ws,{label:"deemed",paidOn:"2027-01-10",attribution:"2026-12",deemedOn:"2026-12-31"}));
    s=save(ws,s,"payment.save",basePay(ws,{label:"unknownBusiness",employmentClass:"business",attribution:"2026-12",paidOn:"2027-01-10"}));
    expect(view(ws,s).calendar.pending).toHaveLength(3);
    expect(view(ws,s).calendar.tasks.every(t=>!t.paymentKeys.includes(s.payments[1]!.key))).toBe(true);
  });
  test("2026 attribution/2027 payment for documented ordinary business, same attribution multiple distinct events",()=>{
    const ws=fresh();let s=save(ws,emptyTaxPlanning(),"payment.save",basePay(ws,{label:"b1",employmentClass:"business",businessKind:"ordinary",industryCode:"940909",attribution:"2026-12",paidOn:"2027-01-01"}));
    s=save(ws,s,"payment.save",basePay(ws,{label:"b2",employmentClass:"business",businessKind:"ordinary",industryCode:"940909",attribution:"2026-12",paidOn:"2027-01-02",nationalTax:undefined}));
    const t=view(ws,s).calendar.tasks.find(t=>t.kind==="businessSimple")!;
    expect(t).toMatchObject({period:"2027-01",gross:4_000_000,nationalTax:null,due:"2027-03-02"});expect(t.paymentKeys).toHaveLength(2);
    expect(view(ws,s).calendar.tasks.find(t=>t.kind==="businessAnnual")?.grace).toContain("면제");
    expect(()=>save(ws,s,"payment.save",basePay(ws,{label:"b1"}))).toThrow(/이미/);
  });
  test("actual receipt evidence remains a user link; payment correction invalidates old task and does not erase it",()=>{
    const ws=fresh();let s=save(ws,emptyTaxPlanning(),"payment.save",basePay(ws));
    const task=view(ws,s).calendar.tasks.find(t=>t.kind==="regularSimple")!;
    s=save(ws,s,"task.mark",{taskKey:task.key,state:"evidenceLinked",proof:{source:src(ws.business.docs[3]!)},note:"사용자 대조"});
    const marked=view(ws,s).calendar.tasks.find(t=>t.key===task.key)!;
    expect(marked).toMatchObject({evidencePresent:true,mark:{state:"evidenceLinked"}});
    const old=s.payments[0]!;
    s=save(ws,s,"payment.save",basePay(ws,{gross:1_900_000}),old);
    expect(view(ws,s).calendar.tasks.find(t=>t.kind==="regularSimple")?.mark).toBeNull();
    expect(view(ws,s).calendar.historicalMarks).toBe(1);
    expect(s.taskMarks).toHaveLength(1);
  });
  test("partial payments cannot exceed one linked payroll entry; mode state isolated",()=>{
    const ws=fresh();ws.business.entries.push(entry({id:"payrow",account:"payroll",total:2_000_000,supply:2_000_000,vat:0}));
    let s=save(ws,emptyTaxPlanning(),"payment.save",basePay(ws,{entryId:"payrow",gross:900_000,nationalTax:0,localTax:0}));
    s=save(ws,s,"payment.save",basePay(ws,{label:"p2",entryId:"payrow",gross:1_100_000,nationalTax:0,localTax:0}));
    expect(()=>save(ws,s,"payment.save",basePay(ws,{label:"p3",entryId:"payrow",gross:1,nationalTax:0,localTax:0}))).toThrow(/장부 급여/);
    ws.mode="personal";expect(()=>save(ws,s,"payment.save",basePay(ws))).toThrow(/사업자/);
    expect(view(ws,emptyTaxPlanning()).calendar.tasks).toEqual([]);
  });
});
describe("TF-F10 carryforward ledger record and read-only allocations",()=>{
  test("oldest first, actual source-backed historical partial use, no double use",()=>{
    const ws=fresh();let s=save(ws,emptyTaxPlanning(),"loss.save",{originYear:2021,incomeClass:"business",amount:3_000_000,proof:{snapshotId:"loss-2021"},note:""});
    s=save(ws,s,"loss.save",{originYear:2022,incomeClass:"business",amount:2_000_000,proof:{snapshotId:"loss-2022"},note:""});
    const key=s.losses[0]!.key;
    s=save(ws,s,"loss.use",{lossKey:key,claimYear:2025,incomeClass:"business",amount:1_000_000,proof:{snapshotId:"income-2025"},note:""});
    const old=structuredClone(s);
    const p=compareTaxPlanning(ws,{year:2026,lossAmount:2_500_000},s,refs).loss!;
    expect(p.rows.map(r=>[r.originYear,r.amount])).toEqual([[2021,2_000_000],[2022,500_000]]);expect(p.unallocated).toBe(0);
    expect(s).toEqual(old);expect(view(ws,s).losses[0]?.generalEnd).toBe(2036);
    expect(()=>save(ws,s,"loss.use",{lossKey:key,claimYear:2025,incomeClass:"business",amount:1,proof:{snapshotId:"income-2025"},note:""})).toThrow(/이미/);
    expect(()=>save(ws,s,"loss.use",{lossKey:key,claimYear:2026,incomeClass:"business",amount:2_000_001,proof:{snapshotId:"income-2026"},note:""})).toThrow(/발생액/);
  });
  test("missing prior evidence, historical rule and wrong draft snapshot are held; rectification preserves old usage",()=>{
    const ws=fresh();let s=save(ws,emptyTaxPlanning(),"loss.save",{originYear:2019,incomeClass:"unknown",amount:500000,proof:{},note:""});
    expect(view(ws,s).losses[0]).toMatchObject({generalEnd:null,reasons:expect.arrayContaining([expect.stringContaining("근거 자료")])});
    expect(compareTaxPlanning(ws,{year:2026,lossAmount:1000},s,refs).loss).toMatchObject({rows:[],unallocated:1000});
    expect(()=>save(ws,s,"loss.save",{originYear:2025,incomeClass:"business",amount:10,proof:{snapshotId:"draft"},note:""})).toThrow(/판본/);
    s=save(ws,s,"loss.save",{originYear:2022,incomeClass:"business",amount:2_000_000,proof:{snapshotId:"loss-2022"},note:""});
    const key=s.losses[1]!.key;
    s=save(ws,s,"loss.use",{lossKey:key,claimYear:2025,incomeClass:"business",amount:1_000_000,proof:{snapshotId:"income-2025"},note:""});
    const first=s.lossUses[0]!;
    s=save(ws,s,"loss.use",{lossKey:key,claimYear:2025,incomeClass:"business",amount:800_000,proof:{snapshotId:"income-2025"},note:"경정 확인"},first);
    expect(s.lossUses.map(u=>u.amount)).toEqual([1_000_000,800_000]);
    expect(view(ws,s).losses[1]).toMatchObject({remaining:1_200_000,recorded:800_000});
    expect(taxPlanningSchema.parse(JSON.parse(JSON.stringify(s)))).toEqual(s);
    const forged=structuredClone(s);forged.lossUses[1]!.replaces="unknown";
    expect(taxPlanningSchema.safeParse(forged).success).toBe(false);
  });
});
