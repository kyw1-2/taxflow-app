import { expect, it } from "vitest";
import { cardDeduction } from "../index";

it("카드 문턱을 뺀 20원의 공제액은 3원", () => {
  const usage = { card: 24, debit: 0, cash: 0, market: 0, transit: 0, culture: 0 };
  expect(cardDeduction(usage, 16, 0).deduction).toBe(3);
  expect(cardDeduction({ ...usage, card: 2065756, debit: 2271179, market: 2977390 }, 4851096, 0).deduction).toBe(2000257);
});
