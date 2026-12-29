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

import { calculatePersonal, createPersonalBook } from "../index";

it("합산소득에서 1원 역전은 근로분 안분과 세액공제로 설명된다", () => {
  // 소득세법 제59조·제61조, 시행령 제119조의3. 총 산출세액은 그대로이고 근로분만 1원 커지는 경우.
  const book = createPersonalBook("2026-10-01");
  book.answers.bigFreelance = true;
  book.pays.push({ id: "p", docIds: [], date: "2026-10-01", kind: "freelance", payer: "합성",
    gross: 20000000, tax: 0, pension: 0, health: 0, employment: 0 });
  book.answers.gross = 10000020;
  const before = calculatePersonal(book);
  book.answers.gross++;
  const after = calculatePersonal(book);
  expect(after.tax).toBe(before.tax);
  expect([before.wageTax, after.wageTax]).toEqual([402245,402246]);
  expect(after.credits.wage - before.credits.wage).toBe(1);
  expect(after.finalTax - before.finalTax).toBe(-1);
});
