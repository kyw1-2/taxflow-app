import { expect, it } from "vitest";
import { calculatePersonal, createPersonalBook, personalQuestions, type DeductCategory, type PayMethod } from "../index";
import { check, samples } from "./deduction-oracle";

it("두 법률 본문으로 근로자 1,000명의 공제와 결정세액을 검산한다", () => {
  let zero = 0, missedPremature = 0, missedCarry = 0, capped = 0;
  for (const [i, p] of samples().entries()) {
    const date = `${p.year}-12-31`;
    const b = createPersonalBook(date);
    Object.assign(b.answers, { gross: p.gross, noHouse: p.homeless, parents: Number(p.parent),
      olderChildren: Number(p.older), youngerChildren: Number(p.child && !p.older) });
    const add = (category: DeductCategory, amount: number, pay: PayMethod | null = null, when = date) => {
      if (amount) b.items.push({ id: String(b.items.length), docIds: [], date: when, category, amount, pay, name: "합성", reason: "", source: "manual" });
    };
    add("usage", p.prior, "card", `${p.year - 1}-12-31`);
    add("usage", p.credit, "card"); add("usage", p.debit, "debit"); add("market", p.market, "card");
    add("transit", p.transit, "card"); add("culture", p.culture, "card");
    add("pensionSavings", p.savings); add("retirementPension", p.retirement); add("rent", p.rent);
    add("medicalSelf", p.self + p.premature); add("glasses", p.lenses); add("medicalFamily", p.family);
    add("infertility", p.fertility); add("donation", p.gift);
    const r = calculatePersonal(b);
    const verify = (premature: boolean, carry: boolean) => check({ ...p, self: p.self + (premature ? 0 : p.premature),
      premature: premature ? p.premature : 0, carry: carry ? p.carry : 0 }, r.income, r.tax, r.credits.wage);
    // 개인 장부는 미숙아를 일반 의료비와 구별하지 못하고, 전년도 공제 잔액도 받지 않는다.
    const supported = verify(false, false);
    expect({ basic: r.deductions.basic, card: r.deductions.card, base: r.base, donation: r.credits.donation,
      pension: r.credits.pension, finalTax: r.finalTax }, `case ${i}`).toEqual(supported);
    if (!r.finalTax) zero++;
    if (r.card.deduction >= r.card.limit) capped++;
    if (verify(true, false).finalTax < r.finalTax) missedPremature++;
    if (verify(false, true).finalTax < r.finalTax) missedCarry++;
  }
  console.info({ zero, capped, missedPremature, missedCarry });
  for (const n of [zero, capped, missedPremature, missedCarry]) expect(n).toBeGreaterThan(0);
}, 30000);

it("기본공제 가족 수를 적을 때 소득 기준과 장애인 나이 예외를 함께 안내한다", () => {
  const b = createPersonalBook("2027-12-31");
  const questions = personalQuestions(b);
  for (const key of ["olderChildren", "youngerChildren", "parents", "siblings"]) {
    expect(questions.find(q => q.key === key)?.detail).toMatch(/300만원.*750만원/);
  }
  expect(questions.find(q => q.key === "olderChildren")?.detail).toContain("장애인");
});

it("미숙아 등의 일반 의료비 입력은 별도 세율을 확인하도록 알린다", () => {
  const date = "2027-12-31", b = createPersonalBook(date);
  Object.assign(b.answers, { gross: 60000000, youngerChildren: 1 });
  b.items.push({ id: "x", docIds: [], date, category: "medicalSelf", amount: 4500000, pay: null, source: "manual", name: "합성", reason: "" });
  expect(calculatePersonal(b).reviewReasons.join()).toMatch(/미숙아.*20%/);
});
