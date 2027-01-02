import { expect, it } from "vitest";
import { calculatePersonal, createPersonalBook } from "../index";

const day = "2027-12-31";
function donor(amount: number) {
  const book = createPersonalBook(day);
  book.items.push({ id: "gift", docIds: [], date: day, name: "가상재단", category: "donation", amount, source: "manual", pay: null, reason: "" });
  return book;
}

it("기타소득만 합산 신고해도 일반기부금과 비근로자 표준공제를 함께 받는다", () => {
  const b = donor(2_000_000);
  b.pays.push({ id: "fee", docIds: [], kind: "other", date: day, payer: "가상", gross: 50_000_000, cost: 30_000_000,
    tax: 4_000_000, pension: 0, employment: 0, health: 0 });
  const r = calculatePersonal(b);
  expect(r.other.joined).toBe(true);
  expect(r.credits).toMatchObject({ donation: 300_000, standard: 70_000 });
  expect(r.bases.donation).toBe(2_000_000);
  expect(calculatePersonal({ ...b, items: [] }).finalTax - r.finalTax).toBe(300_000);
  b.pays[0]!.kind = "freelance";
  expect(calculatePersonal(b)).toMatchObject({ credits: { donation: 0 }, bases: { donation: 0 } });
});

it("소득 한도와 공제기준산출세액 한도에서 빠진 일반기부금의 이월을 알린다", () => {
  for (const [gross, gift, carry] of [[90_000_000, 40_000_000, true], [20_000_000, 3_000_000, true], [90_000_000, 2_000_000, false]] as const) {
    const b = donor(gift);
    b.answers.gross = gross;
    if (gross === 20_000_000) b.items.push({ ...b.items[0]!, id: "p", category: "pensionSavings", amount: 6_000_000 });
    const r = calculatePersonal(b);
    expect(r.reviewReasons.some(s => /기부금.*10년.*이월/.test(s))).toBe(carry);
  }
});
