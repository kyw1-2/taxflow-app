import { describe, expect, it } from "vitest";
import { type DeductItem, asksPay, calculatePersonal, createDemoPersonal, DEDUCT_CATEGORIES } from "../index";

describe("무엇으로 냈는지 묻는 공제", () => {
  it("묻지 않는 영수증은 결제수단을 바꿔도 세금이 같다", () => {
    for (const category of DEDUCT_CATEGORIES) {
      // 카드 합계가 없는 장부라야 결제수단의 차이가 드러난다.
      const book = createDemoPersonal("2026-12-31");
      book.items = book.items.filter(item => item.category !== "usage");
      const base = { ...book.items[0]!, id: "t", category, source: "receipt" as const, amount: 20_000_000, keep: true };
      const tax = (pay: DeductItem["pay"]) => calculatePersonal({ ...book, items: [...book.items, { ...base, pay }] }).card.deduction;
      const kinds = new Set([tax(null), tax("card"), tax("debit"), tax("cash")]).size;
      if (!asksPay({ ...base, pay: null })) expect(kinds, category).toBe(1);
      if (category === "glasses") expect(kinds).toBeGreaterThan(1);
    }
  });

  it("간소화 의료비는 합계라 묻지 않고, 카드 사용액과 문화비는 묻는다", () => {
    const item = createDemoPersonal("2026-12-31").items.find(row => row.category === "medicalFamily")!;
    expect(asksPay({ ...item, pay: null })).toBe(false);
    expect(asksPay({ ...item, pay: null, source: "receipt" })).toBe(true);
    expect(asksPay({ ...item, category: "usage" })).toBe(true);
    expect(asksPay({ ...item, category: "culture" })).toBe(true);
  });
});
