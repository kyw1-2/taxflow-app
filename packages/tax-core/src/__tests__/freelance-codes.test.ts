import { expect, it } from "vitest";
import { FREELANCE_CODES, calculatePersonal, createPersonalBook, simpleExpense, standardExpense } from "../index";

it("고시의 인적용역 업종 39개를 모두 고를 수 있다", () => {
  expect(new Set(FREELANCE_CODES.map(item => item.code)).size).toBe(39);
  expect(FREELANCE_CODES[1]).toEqual({ code: "940909", label: "그 밖의 프리랜서", base: 64.1, over: 49.7, standard: 17.4 });
});
it("업종마다 다른 비율로 비용을 뺀다", () => {
  // 간병인: 4,000만 × 80.2% + 1,000만 × 72.3%, 캐디 74.3%, 가수 13.5%
  expect([simpleExpense(50_000_000, "940912"), simpleExpense(20_000_000, "940914"), simpleExpense(20_000_000, "940304")]).toEqual([39_310_000, 14_860_000, 2_700_000]);
});
it("작년 수입이 3,600만원 이상이면 기준경비율로 셈한다", () => {
  // 개발자 5,000만: 5,000 × 20.9% = 1,045만. 단순경비율 소득 1,922만 × 2.8 = 5,381만원보다 적다
  expect(standardExpense(50_000_000, "940926")).toBe(10_450_000);
  // 간병인 5,000만: 단순경비율 소득 1,069만 × 2.8 = 2,993만 2천원이 상한이라 비용은 2,006만 8천원
  expect(standardExpense(50_000_000, "940912")).toBe(20_068_000);
  const book = createPersonalBook("2026-03-01");
  Object.assign(book.answers, { job: "freelancer", freelanceCode: "940926", bigFreelance: true });
  book.pays.push({ id: "p", docIds: [], kind: "freelance", date: `${book.year}-07-01`, payer: "가상회사", gross: 50_000_000, tax: 1_500_000, pension: 0, health: 0, employment: 0 });
  const r = calculatePersonal(book);
  expect([r.simpleOk, r.freelanceIncome]).toEqual([false, 39_550_000]);
  expect(r.reviewReasons.some(text => text.includes("기준경비율"))).toBe(true);
});
