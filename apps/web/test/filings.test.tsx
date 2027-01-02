import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { type Filing, businessFilings, businessForms, createDemoBook, createPersonalBook } from "@taxflow/tax-core";
import { BusinessHome } from "../src/pages/BusinessHome";
import { FormsPage } from "../src/pages/FormsPage";
import { SettingsPage } from "../src/pages/SettingsPage";

const today = "2025-12-31";
const business = createDemoBook(today), personal = createPersonalBook(today);
vi.mock("../src/lib/box", async original => ({ ...await original<typeof import("../src/lib/box")>(), useBox: () => ({ box: { business, personal, today, mode: "business" } }), useUndo: () => {} }));
vi.mock("../src/lib/upload", () => ({ useUpload: () => ({ busy: 0 }) }));
vi.mock("@taxflow/tax-core", async importOriginal => {
  const core = await importOriginal<typeof import("@taxflow/tax-core")>();
  return { ...core, businessFilings: vi.fn(core.businessFilings), businessForms: vi.fn(core.businessForms) };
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
  expect(html).toContain('selected="">2025년 하반기</option>');
  expect(html).toContain("쓴 돈에서 공제되는 부가세");
  expect(html.match(/\.ics"/g)).toHaveLength(2);
});

it("설정의 빈 금액 칸은 숫자가 아닌 값을 보여 주지 않는다", () => {
  business.profile.taxpayer = "general";
  delete business.answers.carriedLoss;
  const html = renderToStaticMarkup(<MemoryRouter><SettingsPage /></MemoryRouter>);
  expect(html).toContain("이월결손금");
  expect(html).not.toContain("NaN");
});

it("간이과세자 홈은 첫 신고의 연도·금액·안내와 다음 신고를 순서대로 보여 준다", () => {
  const html = home("simplified", simple, income);
  expect(html).toContain('selected="">2025년</option>');
  expect(html).toContain("간이과세자 부가세");
  // 한 해 전체면 날짜를 따로 적지 않는다.
  expect(html).not.toContain("1월 1일~12월 31일");
  expect(html).toContain("123,456");
  expect(html).toContain("합성 안내");
  expect(html).toContain("확인할 계산 근거 1건");
  expect(html).toContain('href="/forms/vat-simple"');
  expect(html).toContain("환급 8,000원");
  expect(html).not.toContain("쓴 돈에서 공제되는 부가세");
  expect(html).toMatch(/1월 26일까지.*종합소득세.*6월 1일까지/);
});

it("간이과세자에게도 계산을 막는 카드 매출 질문을 홈에서 묻는다", () => {
  const { answers, entries, profile } = structuredClone(business);
  business.answers.consumerFacing = null;
  Object.assign(business.profile, { bizType: "정보통신업", bizItem: "소프트웨어 개발", industryCode: "", openDate: "2020-01-01" });
  business.entries.push({ ...business.entries.find(e => e.direction === "sale")!, id: "simple-card", date: "2025-03-02", evidence: "card", check: undefined });
  expect(home("simplified")).toContain("카드 매출 공제 대상인가요?");
  expect(home("exempt")).not.toContain("카드 매출 공제 대상인가요?");
  Object.assign(business, { answers, entries, profile });
});

it("신고만 하는 경우와 0원, 소득세 자료가 없는 경우를 구별한다", () => {
  const html = home("exempt", exempt, income);
  expect(html).toContain("사업장현황신고");
  expect(html).toContain("부가세 없이 수입만 신고해요");
  expect(home("simplified", { ...simple, amount: null, note: null })).toContain("부가세 계산에 확인이 필요해요");
  expect(html).not.toContain("예상 납부액");
  expect(home("simplified", { ...simple, amount: 0 })).toContain("<b>0</b>원");
  expect(home("simplified", { ...income, amount: null })).toContain("거래 자료를 올려 주세요");
});

function calendar(html: string, filing: Filing, title: string) {
  const name = `${filing.due} ${title}.ics`;
  const links = [...html.matchAll(/href="data:text\/calendar;charset=utf-8,([^"]+)" download="([^"]+)"/g)];
  const files = links.filter(([, , filename]) => filename === name);
  expect(files).toHaveLength(1);
  const text = decodeURIComponent(files[0][1]);
  const date = filing.due.replaceAll("-", "");
  expect(text).toContain(`UID:${filing.id}-${date}@taxflow.local\r\n`);
  expect(text).toContain(`DTSTART;VALUE=DATE:${date}\r\nSUMMARY:${title}\r\n`);
}

it.each([
  ["simplified", simple, "간이과세자 부가세 신고 마감"],
  ["exempt", exempt, "사업장현황신고 마감"],
] as const)("%s 홈과 신고서의 캘린더 이름·날짜가 같고 소득세도 저장할 수 있다", (type, filing, title) => {
  const html = home(type, filing, income);
  calendar(html, filing, title);
  calendar(html, income, "종합소득세 신고 마감");
  const forms = businessForms(business).filter(item => item.id === "ledger" || item.id === "income");
  // 새 서식이 첨부 서식 뒤에 와도 홈과 같은 신고서를 먼저 보여 준다.
  const form = { ...forms[0], id: filing.id, title: `${filing.title} 신고서`, due: filing.due, result: null,
    lines: [{ no: "1", label: "업종", text: "합성 업종" }], missing: [], notes: [] };
  vi.mocked(businessForms).mockReturnValueOnce([...forms, form] as typeof forms);
  vi.mocked(businessFilings).mockReturnValueOnce([filing, income]);
  const detail = renderToStaticMarkup(<MemoryRouter><FormsPage /></MemoryRouter>);
  expect(detail).toContain(`<h1>${form.title}</h1>`);
  expect(detail).toContain(`href="/forms/${filing.id}"`);
  expect(detail).toContain(`href="/api/forms/${filing.id}.pdf?book=business&amp;period=${business.period.year}-${business.period.half}&amp;download=1"`);
  expect(detail).toContain("합성 업종");
  expect(detail).toContain(filing.id === "vat-simple" ? "부가가치세 → 정기신고" : "증명·등록·신청");
  expect(detail).not.toContain("숫자를 누르면 복사");
  calendar(detail, filing, title);
});

it.each([
  ["vat", "매출·매입 확인"], ["card-slips", "매입세액 → 신용카드"], ["sales-invoices", "매출세액 → 매출처별"],
  ["purchase-invoices", "매입세액 → 매입처별"], ["income", "지방소득세 신고"], ["ledger", "소득금액계산서"],
  ["income-simple", "모두채움·단순경비율"], ["deduction", "회사에 제출"],
] as const)("%s 서식은 해당 경로와 국세청 안내만 한 번 보여 준다", (id, expected) => {
  business.profile.taxpayer = "general";
  const form = { ...businessForms(business)[0]!, id, where: "기존 안내" };
  vi.mocked(businessForms).mockReturnValueOnce([form]);
  const html = renderToStaticMarkup(<MemoryRouter><FormsPage /></MemoryRouter>);
  expect(html).toContain(expected);
  expect(html.match(/href="https:\/\/www.nts.go.kr\//g)).toHaveLength(1);
  expect(html).not.toContain("기존 안내");
});
