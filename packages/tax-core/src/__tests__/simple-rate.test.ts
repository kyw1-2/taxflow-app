import { expect, it } from "vitest";
import { type Entry, buildSavings, businessForms, calculateIncome, createBook, simpleRateOffer } from "../index";
import { expenseRate } from "../expense-rates";

/** 한식당. sales는 "연-월": 금액 */
function shop(sales: Record<string, number>, over: Record<string, string> = {}) {
  const book = createBook("2026-12-31");
  Object.assign(book.profile, { name: "가게", bizNo: "1234567891", taxpayer: "general", bizType: "음식점업", bizItem: "한식", industryCode: "552101", openDate: "2020-01-01", address: "서울특별시 중구", ...over });
  book.entries = Object.entries(sales).map(([month, supply]): Entry => ({ id: month, docIds: [], date: `${month}-10`, merchant: "카드", direction: "sale", evidence: "card", supply, vat: supply / 10, total: supply * 1.1, account: "sales", reason: "", use: "business" }));
  return book;
}
const months = (year: number, each: number) => Object.fromEntries([...Array(12)].map((_, i) => [`${year}-${String(i + 1).padStart(2, "0")}`, each]));

it("고시의 단순경비율을 업종코드로 찾는다", () => {
  // 국세청 고시 제2026-14호 제3조
  expect(["525101", "552101", "552303", "930203"].map(expenseRate)).toEqual([[86, 86], [89.7, 89.7], [87.5, 87.5], [82.4, 82.4]]);
  expect([expenseRate("940926"), expenseRate("999999")]).toEqual([[64.4, 50.2], null]);
});

it("직전 연도 매출과 업종으로 대상자를 가린다", () => {
  const ok = (...args: Parameters<typeof shop>) => simpleRateOffer(shop(...args), 2026)?.sure;
  // 시행령 제143조④2 나목 3,600만원 미만
  expect([ok({ ...months(2025, 2_999_999), "2026-03": 50_000_000 }), ok({ ...months(2025, 3_000_000), "2026-03": 50_000_000 })]).toEqual([true, undefined]);
  // 새로 열었어도 올해 매출이 1억5천만원이면 안 된다
  expect([ok({ "2026-08": 149_999_999 }, { openDate: "2026-07-01" }), ok({ "2026-08": 150_000_000 }, { openDate: "2026-07-01" })]).toEqual([true, undefined]);
  // 지난해 자료가 없으면 대상일 수 있다고만 본다
  expect(ok({ "2026-08": 50_000_000 })).toBe(false);
  expect(ok({ "2026-08": 50_000_000 }, { bizType: "보건업", bizItem: "치과의원", industryCode: "851201", openDate: "2026-07-01" })).toBeUndefined();
});

it("영수증이 적은 새 가게는 단순경비율이 더 싸고, 고르면 신고서가 바뀐다", () => {
  const book = shop({ "2026-08": 60_000_000 }, { openDate: "2026-07-01" });
  const before = calculateIncome(book, 2026), offer = buildSavings(book, "2027-01-02").find(item => item.id === "simple-rate")!;
  expect(offer.state).toBe("todo");
  expect(businessForms(book).find(form => form.id === "income")!.notes[0]).toContain("단순경비율로 신고하면");
  book.answers.simpleRate = true;
  const after = calculateIncome(book, 2026);
  // 6,000만원 × 89.7% = 5,382만원
  expect(after).toMatchObject({ expenseTotal: 53_820_000, businessIncome: 6_180_000, penalty: 0 });
  expect(before.payable - after.payable).toBe(offer.amount);
  expect(buildSavings(book, "2027-01-02").find(item => item.id === "simple-rate")).toMatchObject({ state: "done", amount: offer.amount });
  const forms = businessForms(book);
  expect(forms.some(form => form.id === "ledger")).toBe(false);
  expect(forms.find(form => form.id === "income")!.title).toContain("단순경비율");
});

it("장부로만 받는 공제는 빠지고, 지난해 매출이 4,800만원 이상이면 가산세가 붙는다", () => {
  const book = shop({ ...months(2025, 4_500_000), "2026-03": 200_000_000 }, { bizType: "소매업", bizItem: "의류", industryCode: "523234" });
  Object.assign(book.answers, { simpleRate: true, carriedLoss: 5_000_000, faithful: true, medicalSelf: 9_000_000 });
  const r = calculateIncome(book, 2026);
  expect(r.simple).toMatchObject({ penalty: true, sure: true });
  expect([r.carriedLoss, r.credits.care, r.credits.standard]).toEqual([0, 0, 70_000]);
  expect(r.penalty).toBe(Math.floor(r.tax * 0.2));
  expect(r.payable).toBe(r.finalTax + r.penalty);
  book.answers.relief = "small";
  expect(calculateIncome(book, 2026).relief?.amount).toBeGreaterThan(0);
  book.answers.relief = "startup";
  expect(calculateIncome(book, 2026).relief).toBeNull();
});

it("추계 창업감면 배제는 신고일이 아닌 2027년 개시 과세연도부터다", () => {
  const book = shop({ "2026-08": 60_000_000, "2027-08": 60_000_000 }, { openDate: "2026-01-01", address: "대전광역시" });
  Object.assign(book.answers, { simpleRate: true, relief: "startup" });
  expect(calculateIncome(book, 2026).relief).toMatchObject({ kind: "startup", rate: 1, amount: 280_800 });
  book.period = { year: 2027, half: 2 };
  Object.assign(book.entries[0]!, { supply: 30_000_000, vat: 3_000_000, total: 33_000_000 });
  expect(calculateIncome(book, 2027)).toMatchObject({ simple: { code: "552101" }, relief: null });
});

it("업종코드가 없으면 코드를 고르게 하고, 자격을 잃으면 장부로 돌아간다", () => {
  const book = shop({ "2026-08": 60_000_000 }, { openDate: "2026-07-01", industryCode: "" });
  expect(buildSavings(book, "2027-01-02").find(item => item.id === "simple-rate")).toMatchObject({ amount: null, action: { key: "industryCode" } });
  book.answers.simpleRate = true;
  expect(calculateIncome(book, 2026).simple).toBeNull();
});
