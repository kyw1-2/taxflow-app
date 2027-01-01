import { expect, it } from "vitest";
import { calculateIncome, createBook, type Entry } from "../index";
import { simpleCost, standardCost, type SimpleRate } from "../bookkeeping";
import { simpleExpense } from "../personal";

/** 국세청 종합소득세 신고서 작성사례의 금액만 옮겨 적고 신고서 값과 견준다. 세율표와 공제액은 2024년 귀속과 2026년 귀속이 같다. */
const rate = (base: number, over: number, standard: number): SimpleRate => ({ name: "기준경비율", code: "", base, over, standard, sure: true, limit: "", penalty: false });

it("간편장부 학원(2024년 귀속): 부녀자공제와 정치자금 공제까지 낼 세금이 같다", () => {
  const book = createBook("2026-12-31");
  Object.assign(book.profile, { taxpayer: "exempt", bizType: "교육서비스업", bizItem: "예체능학원", industryCode: "809012", openDate: "2020-01-01" });
  Object.assign(book.answers, { woman: true, selfFiling: false, incomePrepaid: 500_000 });
  const row = (id: string, over: Partial<Entry>): Entry => ({ id, docIds: ["d"], date: "2026-05-10", merchant: "합성", direction: "purchase", evidence: "invoice", electronic: true, account: "supplies", use: "business", reason: "", supply: 0, vat: 0, total: 0, ...over });
  const money = (total: number) => ({ supply: total, total });
  book.entries = [row("s", { direction: "sale", account: "sales", ...money(60_000_000) }), row("p", { account: "payroll", ...money(15_000_000) }), row("r", { account: "rent", ...money(10_000_000) }),
    row("w", { account: "supplies", ...money(5_000_000) }), row("a", { account: "ads", ...money(5_000_000) }), row("g", { account: "donation", donation: "political", merchant: "선거관리위원회", ...money(100_000) })];
  const r = calculateIncome(book, 2026);
  expect([r.income, r.deductions.basic + r.deductions.extra, r.base, r.tax]).toEqual([25_000_000, 2_000_000, 23_000_000, 2_190_000]);
  expect([r.credits.standard, r.credits.political, r.finalTax, r.payable]).toEqual([70_000, 90_909, 2_029_091, 1_529_091]);
});

it("기준경비율 노래방·골프장 캐디·온라인몰: 소득금액이 같다", () => {
  const income = (r: SimpleRate, revenue: number, major: number) => revenue - standardCost(r, revenue, major, 2026);
  expect(income(rate(84.6, 84.6, 14.7), 80_000_000, 27_000_000)).toBe(34_496_000); // 비교소득금액(2.8배)이 더 적다
  expect(income(rate(67.3, 54.2, 15.6), 80_000_000, 200_000)).toBe(67_320_000);
  expect(income(rate(86, 86, 11.4), 70_000_000, 45_000_000)).toBe(17_020_000);
});

it("단순경비율 슈퍼마켓·방문판매원: 소득금액이 같다", () => {
  expect(200_000_000 - simpleCost(rate(96, 96, 0), 200_000_000)).toBe(8_000_000);
  expect(45_000_000 - simpleCost(rate(75, 65, 0), 45_000_000)).toBe(11_750_000);
  expect(45_000_000 - simpleExpense(45_000_000, "940908")).toBe(11_750_000);
});
