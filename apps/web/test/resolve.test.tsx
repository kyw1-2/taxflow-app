import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { businessFilings, changeAnswers, changeProfile, businessForms, calculateIncome, createBook, createPersonalBook, patchEntry, materialPeriod, type Entry } from "@taxflow/tax-core";
import { FormsPage } from "../src/pages/FormsPage";
import { BusinessHome } from "../src/pages/BusinessHome";
import { SettingsPage } from "../src/pages/SettingsPage";
import { PersonalHome } from "../src/pages/PersonalHome";

const today = "2026-12-30";
const make = () => ({ today, business: createBook(today), personal: createPersonalBook(today), mode: "business" as "business" | "personal" });
let box = make();
beforeEach(() => { box = make(); });
vi.mock("../src/lib/box", () => ({ useBox: () => ({ box }), useUndo: () => {} }));
vi.mock("../src/lib/upload", () => ({ useUpload: () => ({ busy: 0 }) }));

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
