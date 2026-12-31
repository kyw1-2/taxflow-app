import { expect, test } from "vitest";
import { calculateIncome, calculatePersonal, createBook, createPersonalBook, type Book, type PersonalBook } from "../index";

/** 개인 장부와 사업자 장부는 따로 계산한다. 같은 월급과 부업 소득이면 세금이 1원 안에서 같아야 한다. */
test("월급에 부업을 더한 사람의 세금은 어느 장부로 계산해도 같다", () => {
  const wrong: unknown[] = [];
  for (const year of [2025, 2026]) for (const gross of [18e6, 47e6, 85e6]) for (const free of [3e6, 60e6]) for (const kids of [0, 2]) for (const save of [0, 6e6]) for (const umb of [0, 3e6]) for (const card of [0, 30e6]) for (const med of [0, 5e6]) {
    const pension = Math.floor(gross * 0.045), health = Math.floor(gross * 0.04), employment = Math.floor(gross * 0.009);
    const p = createPersonalBook(`${year}-12-31`);
    const w = { payer: "가", payerNo: "1234567891", tax: 0, pension: 0, health: 0, employment: 0, docIds: [], date: `${year}-12-31` };
    p.pays.push(...([{ ...w, id: "w", kind: "yearly", gross, settledTax: 0, pension, health, employment }, { ...w, id: "f", kind: "freelance", gross: free }] as unknown as PersonalBook["pays"]));
    Object.assign(p.answers, { children: kids, olderChildren: kids, parents: 0, spouse: false, freelanceCode: "940909", bigFreelance: false, selfFiling: false });
    const it = (category: string, amount: number, pay: string | null = null) => amount && p.items.push({ id: category, docIds: [], category, pay, date: `${year}-12-31`, merchant: "", amount, source: "hometax" } as unknown as PersonalBook["items"][number]);
    it("pensionSavings", save); it("yellowUmbrella", umb); it("card", card, "card"); it("medical", med);
    const a = calculatePersonal(p);
    const b = createBook(`${year}-12-31`); b.profile.taxpayer = "exempt";
    b.entries.push({ id: "e", docIds: ["d"], date: `${year}-08-01`, merchant: "x", merchantNo: "", direction: "sale", evidence: "invoice", supply: a.freelanceIncome, vat: 0, total: a.freelanceIncome, hint: "", account: "sales", use: "business", reason: "" } as unknown as Book["entries"][number]);
    Object.assign(b.answers, { selfFiling: false, wageGross: gross, wageTax: 0, wagePension: pension, wageHealth: health, wageEmployment: employment, dependents: kids, children: kids, pensionSavings: save || null, yellowUmbrella: umb || null, wageCard: a.card.deduction || null, wageCredits: a.bases.medical ? Math.floor(a.bases.medical * 0.15) : null });
    const gap = a.finalTax - calculateIncome(b).finalTax;
    if (Math.abs(gap) > 1) wrong.push({ year, gross, free, kids, save, umb, card, med, gap });
  }
  expect(wrong).toEqual([]);
});
