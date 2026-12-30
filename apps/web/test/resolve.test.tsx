import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { businessForms, calculateIncome, createBook, createPersonalBook, patchEntry, materialPeriod, type Entry } from "@taxflow/tax-core";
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
