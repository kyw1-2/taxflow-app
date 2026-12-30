import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { type Filing, businessFilings, createDemoBook } from "@taxflow/tax-core";
import { BusinessHome } from "../src/pages/BusinessHome";

const today = "2025-12-31";
const business = createDemoBook(today);
vi.mock("../src/lib/box", () => ({ useBox: () => ({ box: { business, today, mode: "business" } }), useUndo: () => {} }));
vi.mock("../src/lib/upload", () => ({ useUpload: () => ({ busy: 0 }) }));
vi.mock("@taxflow/tax-core", async importOriginal => {
  const core = await importOriginal<typeof import("@taxflow/tax-core")>();
  return { ...core, businessFilings: vi.fn(core.businessFilings) };
});

const simple: Filing = {
  id: "vat-simple", title: "간이과세자 부가세", start: "2025-01-01", end: "2025-12-31", due: "2026-01-26",
  amount: 123456, form: "vat-simple", note: "합성 안내", review: ["증빙 확인"],
};
const exempt: Filing = { ...simple, id: "exempt-status", form: "exempt-status", title: "사업장현황신고", due: "2026-02-10", amount: null };
const income: Filing = { ...simple, id: "income", form: "income", title: "종합소득세", due: "2026-06-01", amount: -8000, note: null };

function home(taxpayer: typeof business.profile.taxpayer, ...list: Filing[]) {
  business.profile.taxpayer = taxpayer;
  if (list.length) vi.mocked(businessFilings).mockReturnValueOnce(list);
  return renderToStaticMarkup(<MemoryRouter><BusinessHome /></MemoryRouter>);
}

it("일반과세자 홈은 반기 내역과 두 신고일을 유지한다", () => {
  const html = home("general");
  expect(html).toContain("반기 부가세");
  expect(html).toContain("쓴 돈에서 공제되는 부가세");
  expect(html.match(/\.ics"/g)).toHaveLength(2);
});

it("간이과세자 홈은 첫 신고의 기간·금액·안내와 다음 신고를 순서대로 보여 준다", () => {
  const html = home("simplified", simple, income);
  expect(html).toContain("2025년 간이과세자 부가세");
  expect(html).toContain("1월 1일~12월 31일");
  expect(html).toContain("123,456");
  expect(html).toContain("합성 안내");
  expect(html).toContain("확인할 계산 근거 1건");
  expect(html).toContain('href="/forms/vat-simple"');
  expect(html).toContain("환급 8,000원");
  expect(html).not.toContain("쓴 돈에서 공제되는 부가세");
  expect(html).toMatch(/1월 26일까지.*종합소득세.*6월 1일까지/);
});

it("신고만 하는 경우와 0원, 소득세 자료가 없는 경우를 구별한다", () => {
  const html = home("exempt", exempt, income);
  expect(html).toContain("사업장현황신고");
  expect(html).toContain("낼 세금 없음 · 신고만 해요");
  expect(html).not.toContain("예상 납부액");
  expect(home("simplified", { ...simple, amount: 0 })).toContain("<b>0</b>원");
  expect(home("simplified", { ...income, amount: null })).toContain("거래 자료를 올려 주세요");
});
