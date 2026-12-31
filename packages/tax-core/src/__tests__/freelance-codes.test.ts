import { expect, it } from "vitest";
import { FREELANCE_CODES, simpleExpense } from "../index";

it("고시의 인적용역 업종 39개를 모두 고를 수 있다", () => {
  expect(new Set(FREELANCE_CODES.map(item => item.code)).size).toBe(39);
  expect(FREELANCE_CODES[1]).toEqual({ code: "940909", label: "그 밖의 프리랜서", base: 64.1, over: 49.7 });
});
it("업종마다 다른 비율로 비용을 뺀다", () => {
  // 간병인: 4,000만 × 80.2% + 1,000만 × 72.3%, 캐디 74.3%, 가수 13.5%
  expect([simpleExpense(50_000_000, "940912"), simpleExpense(20_000_000, "940914"), simpleExpense(20_000_000, "940304")]).toEqual([39_310_000, 14_860_000, 2_700_000]);
});
