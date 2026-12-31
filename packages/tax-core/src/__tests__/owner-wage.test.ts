import { expect, test } from "vitest";
import { buildSavings, businessForms, calculateIncome, createBook, incomeTaxOn, ingestExtraction, removeDoc, wageCredit, type Book, type Extraction } from "../index";

const row = (direction: "sale" | "purchase", total: number) => ({ date: "2026-08-01", merchant: direction === "sale" ? "거래처" : "자재상", merchantNo: "", direction, evidence: "invoice", supply: total, vat: 0, total, hint: "" });
const owner = (sales: number, costs: number, answers: Partial<Book["answers"]> = {}): Book => {
  const book = createBook("2026-12-31");
  book.profile.taxpayer = "exempt";
  Object.assign(book.answers, { selfFiling: false }, answers);
  for (const [i, line] of [row("sale", sales), row("purchase", costs)].entries()) if (line.total) book.entries.push({
    ...line, id: `e${i}`, docIds: ["d"], account: line.direction === "sale" ? "sales" : "goods", use: "business", reason: "",
  } as unknown as Book["entries"][number]);
  return book;
};
const wages = { wageGross: 40_000_000, wageTax: 1_500_000, wagePension: 1_800_000, wageHealth: 1_500_000, wageEmployment: 360_000 };
const statement = (over: Partial<Extraction["pay"] & object> = {}): Extraction => ({
  type: "wage_statement", taxYear: 2026, evidence: "etc", merchant: "", date: "2026-12-31", supply: 0, vat: 0, total: 0, hint: "",
  pay: { payer: "가상회사", gross: 40_000_000, tax: 1_800_000, settledTax: 1_500_000, pension: 1_800_000, health: 1_500_000, employment: 360_000, ...over },
});

test("월급과 사업소득을 합쳐 누진세율로 계산하고 직장에서 낸 세금을 뺀다", () => {
  const r = calculateIncome(owner(30_000_000, 10_000_000, wages));
  // 근로소득금액 4,000만 − 1,125만 = 2,875만, 사업 2,000만 → 4,875만. 공제 150만 + 186만 + 180만 = 516만.
  expect(r.income).toBe(48_750_000);
  expect(r.deductions).toMatchObject({ insurance: 1_860_000, pension: 1_800_000, total: 5_160_000 });
  expect(r.base).toBe(43_590_000);
  const tax = 43_590_000 * 0.15 - 1_260_000, share = Math.floor(tax * 28_750_000 / 48_750_000);
  expect(r.tax).toBe(incomeTaxOn(43_590_000));
  expect(r.tax).toBe(tax);
  expect(r.credits).toMatchObject({ wage: wageCredit(share, 40_000_000), standard: 0 });
  expect(r.payable).toBe(r.finalTax - 1_500_000);
});

test("사업 손실은 월급에서 빼고, 부동산임대 손실은 빼지 않는다", () => {
  const book = owner(5_000_000, 15_000_000, wages), r = calculateIncome(book);
  expect(r).toMatchObject({ income: 18_750_000, loss: 0, wage: { offset: 10_000_000 } });
  expect(r.payable).toBeLessThan(0);
  book.profile.industryCode = "701201";
  expect(calculateIncome(book)).toMatchObject({ income: 28_750_000, loss: 10_000_000, wage: { offset: 0 } });
  expect(calculateIncome(owner(5_000_000, 5_000_000, { ...wages, carriedLoss: 3_000_000 }))).toMatchObject({ income: 25_750_000, carriedLoss: 3_000_000 });
});

test("원천징수영수증을 올리면 채우고, 지우면 함께 지운다", () => {
  const book = owner(30_000_000, 10_000_000), before = calculateIncome(book).payable;
  const { doc } = ingestExtraction(book, statement(), "w1", "2027-05-02");
  expect(doc).toMatchObject({ status: "done", message: "2026년 월급을 사업소득과 합쳐 계산했어요." });
  book.docs.push({ ...doc, id: "w1", name: "원천.pdf", ext: "pdf", size: 1, sha256: "w1", uploadedAt: "" });
  expect(book.answers).toMatchObject(wages);
  expect(businessForms(book).find(f => f.id === "income")!.lines).toEqual(expect.arrayContaining([
    expect.objectContaining({ label: "사업소득금액", amount: 20_000_000 }), expect.objectContaining({ label: "근로소득금액(근로소득공제를 뺀 월급)", amount: 28_750_000 }),
  ]));
  expect(ingestExtraction(book, statement(), "w2", "2027-05-02").doc.status).toBe("failed");
  removeDoc(book, "w1");
  expect(book.answers.wageGross).toBeNull();
  expect(calculateIncome(book).payable).toBe(before);
});

test("간소화 자료의 직장 건강보험은 사업 비용으로 다시 빼지 않는다", () => {
  const book = owner(30_000_000, 10_000_000, { ...wages, healthInsurance: 1_500_000, nationalPension: 1_800_000 });
  expect(calculateIncome(book).expenseTotal).toBe(11_500_000);
  book.docs.push({ type: "year_end_bundle", applied: [{ key: "healthInsurance", year: 2026, amount: 1_500_000 }, { key: "nationalPension", year: 2026, amount: 1_800_000 }] } as Book["docs"][number]);
  expect(calculateIncome(book)).toMatchObject({ expenseTotal: 10_000_000, deductions: { pension: 1_800_000 } });
});

test("연말정산에서 받은 공제를 월급 몫까지만 이어 받고, 표준세액공제와 비교한다", () => {
  const plain = calculateIncome(owner(30_000_000, 10_000_000, wages));
  const kept = calculateIncome(owner(30_000_000, 10_000_000, { ...wages, wageCard: 2_000_000, wageHousing: 1_000_000, wageCredits: 400_000 }));
  // 과세표준 4,359만 − 200만 − 100만 = 4,059만, 세금 40,590,000 × 15% − 1,260,000 = 4,828,500.
  expect(kept).toMatchObject({ base: 40_590_000, tax: 4_828_500, deductions: { card: 2_000_000, housing: 1_000_000, total: 8_160_000 }, credits: { work: 400_000, standard: 0 } });
  expect(kept.finalTax).toBeLessThan(plain.finalTax);
  expect(plain.review.join()).toContain("설정의 '직장 월급'");
  expect(kept.review.join()).toContain("4,500만원");
  // 카드 공제만 있고 보험료가 없으면 표준세액공제 13만원을 함께 받는다.
  const cardOnly = calculateIncome(owner(30_000_000, 10_000_000, { ...wages, wageHealth: 0, wageEmployment: 0, wageCard: 2_000_000 }));
  expect(cardOnly).toMatchObject({ deductions: { card: 2_000_000, insurance: 0 }, credits: { standard: 130_000, work: 0 } });
  // 월급 몫의 세금보다 많이 적어도 그만큼만 뺀다.
  const over = calculateIncome(owner(30_000_000, 10_000_000, { ...wages, wageCredits: 90_000_000 }));
  expect(over.credits.work).toBeLessThanOrEqual(Math.floor(over.tax * 28_750_000 / 48_750_000));
  expect(calculateIncome(owner(30_000_000, 10_000_000, { wageCard: 2_000_000, wageCredits: 400_000 })).finalTax).toBe(calculateIncome(owner(30_000_000, 10_000_000)).finalTax);
});

test("창업 감면과 기장세액공제는 사업소득 몫의 세금에서만 셈한다", () => {
  const book = owner(30_000_000, 10_000_000, wages);
  Object.assign(book.profile, { openDate: "2025-03-02", birth: "1994-05-12", bizType: "음식점업", address: "대전광역시 유성구 예시로 12" });
  const r = calculateIncome(book), tip = (id: string) => buildSavings(book, "2027-05-02").find(s => s.id === id)?.amount;
  expect(r.ownTax).toBe(r.tax - Math.floor(r.tax * 28_750_000 / 48_750_000));
  expect(tip("startup")).toBe(r.ownTax);
  expect(tip("bookkeeping")).toBe(Math.floor(r.ownTax * 0.2));
});
