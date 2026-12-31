import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { ingestPersonal, calculatePersonal, personalForms, selectPersonalYear, type Pay, businessFilings, changeAnswers, changeProfile, businessForms, calculateIncome, createBook, createPersonalBook, patchEntry, materialPeriod, type Entry } from "@taxflow/tax-core";
import { FormsPage } from "../src/pages/FormsPage";
import { BusinessHome } from "../src/pages/BusinessHome";
import { SettingsPage } from "../src/pages/SettingsPage";
import { PersonalHome } from "../src/pages/PersonalHome";

const today = "2026-12-30";
let report: object | null;
const make = () => ({ today, business: createBook(today), personal: createPersonalBook(today), mode: "business" as "business" | "personal" });
let box = make();
beforeEach(() => { box = make(); report = null; });
vi.mock("../src/lib/box", async original => ({ ...await original<typeof import("../src/lib/box")>(), useBox: () => ({ box }), useUndo: () => {} }));
vi.mock("../src/lib/upload", () => ({ useUpload: () => ({ busy: 0, report }) }));

function screen(path = "/") {
  return renderToStaticMarkup(<MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/" element={box.mode === "personal" ? <PersonalHome/> : <BusinessHome/>}/>
    <Route path="/forms/:id" element={<FormsPage/>}/>
    <Route path="/settings" element={<SettingsPage/>}/>
  </Routes></MemoryRouter>);
}

function sale(patch: Partial<Entry> = {}) {
  const entry: Entry = { id:"sale", date:"2026-02-02", docIds:[], merchant:"합성", account:"sales", use:"business",
    reason:"", direction:"sale", evidence:"etc", supply:50_000_000, vat:5_000_000, total:55_000_000, ...patch };
  box.business.entries.push(entry);
  return entry;
}

it.each([2025, 2026])("%i년 소득세는 다른 반기의 보류 거래도 확인으로 연결한다", year => {
  const b = box.business;
  for (const half of [1, 2] as const) {
    b.period = { year, half };
    b.entries = [];
    const row = sale({date:year + (half === 1 ? "-09-03" : "-02-03"), check:"원본 확인"});
    const pending = (id: string) => businessForms(b).find(f => f.id === id)!.missing.some(m => m.key === "ocr");
    expect(pending("vat")).toBe(false);
    expect(pending("income")).toBe(true);
    expect(pending("ledger")).toBe(true);
    expect(screen("/forms/income")).toContain('href="/files?show=review"');
    patchEntry(b,row.id,{confirm:true, date:row.date, merchant:row.merchant, direction:"sale", supply:row.supply,vat:row.vat});
    expect(pending("income")).toBe(false);
    expect(calculateIncome(b).payable).toBeGreaterThan(0);
  }
});

it.each(["simplified","exempt"] as const)("%s 연간 매출은 다른 반기 확인 중에도 재업로드를 요구하지 않는다", taxpayer => {
  const b = box.business;
  b.period = {year:2026,half:2};
  b.profile.taxpayer = taxpayer;
  sale({check:"원본 대조"});
  b.materialSkips = { [materialPeriod(b)]: ["purchases"] };
  const html = screen("/forms/"+(taxpayer === "exempt" ? "exempt-status":"vat-simple"));
  expect(html).toContain('href="/files?show=review"');
  expect(html).not.toMatch(/매출 자료\(카드 매출, [^)]+\) 올리기/);
});

const firstTax = () => businessFilings(box.business)[0]!.amount;
it.each([
  ["개업일","/settings#openDate"], ["예정신고","/forms/vat-simple#vatPrepaid"],
  ["신고일","/settings#filingDate"], ["업종","/#questions"], ["연중 전환","/settings#taxpayerChanged"],
] as const)("간이 신고 보류 해소 · %s", (reason, target) => {
  const b = box.business;
  b.period = {year:2026,half:1};
  Object.assign(b.profile,{taxpayer:"simplified", bizType:"소매업", openDate:"2024-01-01"});
  sale(reason === "개업일" ? {date:"2026-11-04", total:22_000_000,supply:20_000_000,vat:2_000_000} :
    reason === "예정신고" ? {evidence:"tax_invoice"} : {});
  if (reason === "개업일") b.profile.openDate = "";
  if (reason === "신고일") b.vatFilingDates = {"2026-simplified":"2027-03-01"};
  if (reason === "업종") b.profile.bizType = "";
  if (reason === "연중 전환") b.answers.taxpayerChanged = true;
  expect(firstTax()).toBeNull();
  expect(screen()).toContain('href="'+target+'"');
  const form = screen("/forms/vat-simple");
  if (reason !== "예정신고") expect(form).toContain('href="'+target+'"');
  expect(screen(target)).toContain('id="'+target.split("#")[1]+'"');
  if (reason === "개업일") changeProfile(b,{openDate:"2026-11-01"});
  if (reason === "예정신고") changeAnswers(b,{vatPrepaid:100_000});
  if (reason === "신고일") delete b.vatFilingDates!["2026-simplified"];
  if (reason === "업종") changeAnswers(b,{simpleIndustry:"20"});
  if (reason === "연중 전환") changeAnswers(b,{taxpayerChanged:false});
  expect(firstTax()).toBeGreaterThan(0);
  expect(businessForms(b)[0]!.result?.amount).toBe(firstTax());
  expect(screen()).toContain(firstTax()!.toLocaleString("ko-KR"));
});

it("면세 신고에서 잘못된 세금계산서를 찾아 고치면 수입금액이 나온다", () => {
  const b = box.business;
  b.profile.taxpayer="exempt";
  const e = sale({evidence:"tax_invoice"});
  expect(businessForms(b)[0]!.result).toBeNull();
  expect(screen("/forms/exempt-status")).toContain('href="/files?show=sale"');
  patchEntry(b,e.id,{evidence:"invoice",vat:0});
  expect(businessForms(b)[0]!.result?.amount).toBe(50_000_000);
});
it("일반 발행공제 보류는 해당 설정으로 이동한다", () => {
  const b = box.business;
  b.period = {year:2026,half:1};
  sale({evidence:"card"});
  const before = firstTax()!;
  expect(screen("/forms/vat")).toContain('href="/settings#consumerFacing"');
  changeAnswers(b,{consumerFacing:true});
  expect(firstTax()).toBeLessThan(before);
});

function pay(kind: Pay["kind"], gross: number) {
  box.mode = "personal";
  const b = box.personal;
  const row: Pay = { id: String(b.pays.length), docIds:[], kind, date:b.year+"-03-02", payer:"합성"+b.pays.length,
    gross, tax:Math.trunc(gross*0.03), pension:0, health:0, employment:0 };
  b.pays.push(row);
  return row;
}

it.each([2025,2026])("%i년 총급여 0원 선택 뒤에도 실제 급여로 돌아갈 수 있다", year => {
  box.mode = "personal";
  const b = box.personal;
  selectPersonalYear(b,year);
  Object.assign(b.answers,{job:"employee",gross:0});
  expect(personalForms(b)[0]!.result).toBeNull();
  expect(screen()).toContain('href="/settings#gross"');
  expect(screen("/forms/deduction")).toContain('href="/settings#gross"');
  expect(screen("/settings")).toContain('id="gross"');
  b.answers.gross=40_000_000;
  expect(personalForms(b)[0]!.result!.amount).toBeGreaterThan(0);
});

it("혼인공제 보류에서 중복 연도와 직접 고칠 칸을 찾는다", () => {
  box.mode="personal";
  const b=box.personal;
  b.answers.married=true;
  selectPersonalYear(b,2025);
  Object.assign(b.answers,{gross:60_000_000,married:true});
  const before=calculatePersonal(b);
  expect(before.credits.marriage).toBe(0);
  for(const path of ["/","/forms/deduction"]) {
    expect(screen(path)).toContain('href="/settings#married"');
    expect(screen(path)).toContain("2026년에도");
  }
  expect(screen("/settings")).toContain('id="married"');
  selectPersonalYear(b,2026);
  b.answers.married=false;
  selectPersonalYear(b,2025);
  expect(calculatePersonal(b).refund-before.refund).toBe(500_000);
});

it("이직·겸업의 합산 신고에서 실제 결정세액을 넣으면 추정이 풀린다", () => {
  const b=box.personal;
  const prev=pay("yearly",20_000_000);
  pay("yearly",30_000_000).settledTax=300_000;
  pay("freelance",5_000_000);
  const before=calculatePersonal(b);
  expect(screen("/forms/income-simple")).toContain('href="/files"');
  expect(screen()).toContain('href="/settings#freelanceCode"');
  expect(screen("/settings")).toContain('id="freelanceCode"');
  prev.settledTax=500_000;
  expect(calculatePersonal(b).refund-before.refund).toBe(-100_000);
  expect(calculatePersonal(b).reviewReasons.join()).not.toContain("회사에서 이미 낸");
});

it("프리랜서가 급여도 있으면 직업 답을 다시 선택할 수 있다", () => {
  box.mode="personal";
  box.personal.answers.job="freelancer";
  expect(screen()).toContain('href="/settings#job"');
  expect(screen("/settings")).toContain('id="job"');
  box.personal.answers.job="both";
  expect(screen()).toContain("세전 연봉");
});

it.each(["general","simplified"] as const)("%s 고지서 거절 문구에서 납부액을 적을 수 있다", taxpayer=>{
  const b=box.business;
  b.profile.taxpayer=taxpayer;
  b.profile.bizType="소매업";
  sale({date:"2026-09-10"});
  const doc={id:"d",name:"합성",type:"vat_notice",status:"failed",message:"귀속연도나 과세기간을 대조하지 못했어요. 원본 확인 후 해당 기간 설정에 직접 적어 주세요.",
    fields:[], entryCount:0, duplicateCount:0, uploadedAt:"",sha256:"",size:100,ext:"pdf"} as const;
  b.docs.push({...doc, fields:[]});
  report = {results:[{docId:doc.id, name:doc.name, status:doc.status, message:doc.message}], retry:[], locked:[]};
  expect(screen()).toContain('href="/settings#vatPrepaid"');
  expect(screen("/settings")).toContain('id="vatPrepaid"');
  const before=firstTax()!;
  changeAnswers(b,{vatPrepaid:120_000});
  expect(firstTax()).toBe(before-120_000);
});

it.each(["wage_statement","freelance_statement"] as const)("%s 읽지 못한 금액은 실제 가능한 방법으로 안내한다",type=>{
  box.mode="personal";
  const {doc} = ingestPersonal(box.personal,{type, merchant:"합성", evidence:"etc", date:today,supply:0,vat:0,total:0,hint:"",
    pay:{payer:"합성",gross:0,tax:0,health:0,pension:0,employment:0}},"d",today);
  expect(doc.status).toBe("failed");
  expect(doc.message).not.toContain("아래에서 직접");
  box.personal.docs.push({...doc,id:"d",name:"합성",uploadedAt:"",sha256:"",size:100,ext:"pdf"});
  report={results:[{...doc,docId:"d",name:"합성"}],retry:[],locked:[]};
  expect(screen()).toContain(type==="wage_statement" ? 'href="/settings#gross"' : "사업소득 원천징수영수증을 올려");
});

it("아직 거래가 없는 간이 신고서에서도 업종 질문으로 이동한다", () => {
  const b=box.business;
  b.profile.taxpayer="simplified";
  expect(screen("/forms/vat-simple")).toContain('href="/#questions"');
  expect(screen("/#questions")).toContain('id="questions"');
  changeAnswers(b,{simpleIndustry:"15"});
  expect(firstTax()).toBe(0);
});

it("개업 전 연도에는 없는 서식으로 보내지 않는다", () => {
  const b=box.business;
  b.profile.taxpayer="exempt";
  b.profile.openDate="2026-03-01";
  b.period={year:2025,half:2};
  sale({date:"2026-04-01",vat:0,total:50_000_000});
  expect(screen()).not.toContain('href="/forms/exempt-status"');
  expect(screen()).toContain('href="/settings#period"');
  b.period={year:2026,half:1};
  expect(businessForms(b)[0]!.result?.amount).toBe(50_000_000);
});

it("이미 확인한 급여·기납부액을 다시 확인하라고 하지 않는다",()=>{
  pay("payslip",3_000_000);
  pay("freelance",5_000_000);
  const b=box.personal;
  expect(calculatePersonal(b).reviewReasons.join()).toContain("어림했어요");
  b.answers.gross=40_000_000;
  b.answers.withheld=1_000_000;
  const after=calculatePersonal(b);
  expect(after.withheld).toBe(1_150_000);
  expect(after.reviewReasons.join()).not.toMatch(/어림했어요|회사에서 이미 낸/);
});

it("올해 수입만으로 경비율이 제외되면 직전 연도 답을 다시 요구하지 않는다",()=>{
  pay("freelance",75_000_000);
  expect(screen("/forms/income-simple")).not.toContain('href="/settings#bigFreelance"');
  expect(screen("/forms/income-simple")).toContain('href="/files"');
});
