import { expect, it } from "vitest";
import { cardDeduction } from "../index";

it("카드 문턱을 뺀 20원의 공제액은 3원", () => {
  const usage = { card: 24, debit: 0, cash: 0, market: 0, transit: 0, culture: 0 };
  expect(cardDeduction(usage, 16, 0).deduction).toBe(3);
  expect(cardDeduction({ ...usage, card: 2065756, debit: 2271179, market: 2977390 }, 4851096, 0).deduction).toBe(2000257);
});

import { calculateIncome, createBook, incomeTaxOn } from "../index";

it("개업일이 미완성인 동안에도 소득세는 유한한 원 단위", () => {
  const book = createBook("2026-12-01");
  book.entries.push({ id: "e", docIds: [], merchant: "합성", date: "2026-10-05", direction: "sale",
    use: "business", account: "sales", evidence: "etc", supply: 40000000, total: 40000000, vat: 0, reason: "" });
  const expected = calculateIncome(book).finalTax;
  book.profile.openDate = "2026-미정";
  expect(calculateIncome(book).finalTax).toBe(expected);
});

it("큰 과세표준도 곱셈 과정에서 1원을 잃지 않는다", () => {
  expect(incomeTaxOn(Number.MAX_SAFE_INTEGER)).toBe(4053239598693445);
});
