import { expect, test } from "vitest";
import { businessMinimumRoom } from "../rates";
import { calculateIncome, calculatePersonal, createBook, createPersonalBook, minimumTax, umbrellaWithinMinimum, type Entry } from "../index";

const sale = (total: number): Entry => ({ id: "s", docIds: [], date: "2026-05-01", merchant: "합성", direction: "sale", evidence: "invoice",
  account: "sales", use: "business", reason: "", supply: total, vat: 0, total });
const shop = (total: number, umbrella: number) => {
  const book = createBook("2027-01-01");
  book.profile.taxpayer = "exempt";
  book.period = { year: 2026, half: 2 };
  book.entries = [sale(total)];
  book.answers.yellowUmbrella = umbrella;
  return book;
};

// 조세특례제한법 제132조 제2항
test("최저한세는 산출세액 3천만원까지 35%, 넘는 부분은 45%다", () => {
  expect(minimumTax(510_000)).toBe(178_500);
  expect(minimumTax(40_000_000)).toBe(15_000_000);
  // 종합소득의 절반만 사업소득이면 3천만원은 사업소득 몫에 맞춘다.
  expect(minimumTax(80_000_000, 0.5)).toBe(30_000_000);
  expect(minimumTax(510_000, 0)).toBe(0);
});

test("사업분 감면 여유는 소득공제 전후와 3천만원 경계를 따로 계산한다", () => {
  expect(businessMinimumRoom(80_000_000, 75_000_000, 1, 2)).toBe(22_500_000);
  expect(businessMinimumRoom(40_000_000, 35_000_000, 1, 1)).toBe(20_000_000);
  expect(businessMinimumRoom(60_000_000, 60_000_000, 1, 2)).toBe(19_500_000);
  expect(businessMinimumRoom(60_000_002, 60_000_002, 1, 2)).toBe(19_500_000);
  expect(businessMinimumRoom(3, 3, 1, 2)).toBe(0); // 정확한 원 미만 감면액은 올리지 않는다.
  expect(businessMinimumRoom(100, 20, 1, 1)).toBe(0);
  expect(businessMinimumRoom(100, 100, 0, 1)).toBe(100);
});

test("소득 1천만원에 노란우산 600만원이면 552만 5천원까지만 뺀다", () => {
  const book = shop(10_000_000, 6_000_000);
  const r = calculateIncome(book);
  // 과세표준 850만원의 세금 51만원 × 35% = 17만 8,500원 → 과세표준 297만 5천원
  expect(r.deductions.yellowUmbrella).toBe(5_525_000);
  expect(r.base).toBe(2_975_000);
  expect(r.tax).toBe(178_500);
  expect(r.credits.efile).toBe(0);
  expect(r.finalTax).toBe(108_500);
  expect(r.review.join()).toContain("노란우산 6,000,000원 중 5,525,000원만 뺐어요");
});

test("최저한세에 걸리지 않으면 넣은 만큼 다 뺀다", () => {
  const r = calculateIncome(shop(40_000_000, 6_000_000));
  expect(r.deductions.yellowUmbrella).toBe(6_000_000);
  expect(r.credits.efile).toBeGreaterThan(0);
  expect(r.review.join()).not.toContain("최저한세");
  expect(calculateIncome(shop(10_000_000, 0)).credits.efile).toBeGreaterThan(0);
  expect(umbrellaWithinMinimum(0, 1_000_000)).toBe(1_000_000);
});

test("프리랜서도 같은 최저한세를 쓴다", () => {
  const book = createPersonalBook("2027-01-01");
  book.year = 2026;
  book.answers.job = "freelancer";
  book.answers.freelanceNet = 0;
  book.pays = [{ id: "p", docIds: [], date: "2026-05-01", payer: "합성", kind: "freelance", gross: 25_000_000, tax: 750_000, localTax: 75_000, insurance: 0 } as never];
  const without = calculatePersonal(book);
  book.items = [{ id: "y", docIds: [], date: "2026-05-01", merchant: "노란우산", amount: 6_000_000, category: "yellowUmbrella", source: "manual" } as never];
  const r = calculatePersonal(book);
  expect(r.tax).toBeGreaterThanOrEqual(minimumTax(without.tax));
  expect(r.deductions.yellowUmbrella).toBeLessThan(6_000_000);
  expect(r.tax - minimumTax(without.tax)).toBeLessThan(2);
});
