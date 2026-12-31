import { expect, it } from "vitest";
import {
  calculateIncome, calculatePersonal, calculateVat, cardDeduction, childCredit, childCutoff, createBook,
  createPersonalBook, exemptStatus, incomeDue, incomeTaxOn, personalForms, simpleVat, vatDue, wageDeduction, yellowUmbrellaCap,
  type Entry,
} from "../index";

// 독립 산식. 앱의 상수·구간·세액 함수나 거래 생성기를 사용하지 않는다. 원문은 docs/evidence.md 참조.
const floor = Math.floor;
function marginal(amount: number, edges: number[], percentages: number[]) {
  let pennies = 0, start = 0;
  for (const [i, percent] of percentages.entries()) {
    const end = Math.min(edges[i] ?? amount, amount);
    pennies += (end - start) * percent;
    if (end === amount) break;
    start = end;
  }
  return floor(pennies / 100);
}
const brackets = [14, 50, 88, 150, 300, 500, 1000].map(n => n * 1e6);
const progressive = (n: number) => marginal(n, brackets, [6, 15, 24, 35, 38, 40, 42, 45]);
const wageEdges = [5e6, 15e6, 45e6, 100e6];
const payrollCost = (n: number) => Math.min(20e6, marginal(n, wageEdges, [70, 40, 15, 5, 2]));

// 소득세법 제47·50·55·59·59의4조. 940926 단일 업종, 본인만, 급여 외 특별공제 없음.
function personal(gross: number, fees: number, paid: number) {
  const wage = gross - payrollCost(gross);
  const expenses = Number((644n * BigInt(Math.min(fees, 40e6)) + 502n * BigInt(Math.max(0, fees - 40e6))) / 1000n);
  const income = wage + fees - expenses;
  const tax = progressive(Math.max(0, income - 1_500_000));
  const share = income ? Number(BigInt(tax) * BigInt(wage) / BigInt(income)) : 0;
  const cap = gross > 120e6 ? Math.max(200000, 500000 - (gross - 120e6) / 2)
    : gross > 70e6 ? Math.max(500000, 660000 - (gross - 70e6) / 2)
      : Math.min(740000, Math.max(660000, 740000 - (gross - 33e6) / 125));
  const wageCredit = Math.min(floor(cap), marginal(share, [1300000], [55, 30]));
  const finalTax = Math.max(0, tax - wageCredit - (gross ? 130000 : 70000) - (fees ? 10000 : 0));
  return { income, tax, wageTax: share, finalTax, refund: paid - finalTax };
}

// 21호·44호: 일반은 공급가액·기재 매입세액, 간이는 공급대가. 예정고지는 공제 한도 밖.
function vat(year: number, sale: number, buy: number, advance: number, industry?: number) {
  const gross = sale * 11 / 10;
  const output = industry ? floor(gross * industry / 1000) : sale / 10;
  const input = industry ? floor(buy * 11 / 2000) : buy / 10;
  const direct = year === 2025 ? 10000 : 5000;
  const before = output - input - direct;
  const net = before - Math.max(0, Math.min(before, floor(gross * 13 / 1000), 10e6));
  return (industry ? (gross < 48e6 ? 0 : Math.max(0, net)) : net) - advance;
}

// 고정 시드로 재현할 수 있는 합성 입력만 사용한다.
function random(seed: number) {
  return (limit: number) => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return floor(seed * limit / 2 ** 32);
  };
}

it("누진공제·급여 구간의 앞·경계·뒤를 한계세율 합과 대조한다", () => {
  for (const d of [-1, 0, 1, 100]) {
    for (const n of brackets) expect(incomeTaxOn(n + d)).toBe(progressive(n + d));
    for (const n of [...wageEdges, 362_500_000]) expect(wageDeduction(n + d)).toBe(payrollCost(n + d));
  }
});

it.each([2025, 2026])("%i 개인 300건: 근로만·3.3%%만·합산 및 기납부", year => {
  const rand = random(year);
  for (let i = 0; i < 300; i++) {
    const gross = i % 3 === 0 ? 0 : rand(180_000_000);
    const fees = i % 3 === 1 ? 0 : (1 + rand(74999)) * 1000;
    const paid = gross ? rand(8_000_000) : 0;
    const p = createPersonalBook(`${year}-12-31`);
    Object.assign(p.answers, { gross, withheld: paid, freelanceCode: "940926", bigFreelance: false });
    if (fees) p.pays.push({ id: "x", date: `${year}-11-01`, docIds: [], payer: "합성", kind: "freelance",
      gross: fees, tax: fees * 3 / 100, health: 0, pension: 0, employment: 0 });
    const r = calculatePersonal(p);
    expect(r, `${year}:${i}`).toMatchObject(personal(gross, fees, paid + fees * 3 / 100));
    if (fees && year === 2026) expect(personalForms(p, "2027-05-10")[0]!.notes.join()).toContain("2025년 비율");
  }
});

it.each([2025, 2026])("%i 일반·간이·면세·간편장부 각 200건과 서식 합계", year => {
  const rand = random(2 * year);
  const sectors = ["15", "20", "25", "30", "40"] as const;
  for (let i = 0; i < 200; i++) {
    const sale = (1 + rand(9_000_000)) * 10, buy = rand(13_000_000) * 10, advance = i % 2 ? 500000 : 0;
    const b = createBook(`${year}-12-31`);
    b.profile.openDate = `${year}-01-01`;
    b.answers.consumerFacing = true;
    b.answers.vatPrepaid = advance;
    const row = (supply: number, side: Entry["direction"]): Entry => ({ id: side, docIds: [], date: `${year}-07-01`,
      merchant: "합성", account: side === "sale" ? "sales" : "goods", direction: side, use: "business", reason: "",
      evidence: side === "sale" ? "card" : "tax_invoice", electronic: false, supply, vat: supply / 10, total: supply * 11 / 10 });
    b.entries = [row(sale, "sale"), row(buy, "purchase")];
    const v = calculateVat(b);
    expect(v.payable, `${year}:${i}`).toBe(vat(year, sale, buy, advance));
    const line = (n: number) => v.lines[n]!.vat;
    expect(line(19)).toBe(line(63));
    expect(line(30)).toBe(line(9) - line(18) - line(19) - line(20) - line(24));
    const profit = Math.max(0, sale - buy);
    expect(calculateIncome(b).finalTax).toBe(Math.max(0, progressive(Math.max(0, profit - 1500000)) - 80000));
    b.profile.taxpayer = "simplified";
    b.answers.simpleIndustry = sectors[i % 5]!;
    expect(simpleVat(b).payable, `${year}:${i}`).toBe(vat(year, sale, buy, advance, Number(b.answers.simpleIndustry)));
    b.profile.taxpayer = "exempt";
    b.entries[0] = { ...row(sale, "sale"), vat: 0, total: sale };
    expect(exemptStatus(b)).toMatchObject({ card: sale, total: sale, other: 0, proof: buy * 11 / 10 });
  }
});

it.each([2025, 2026])("%i 자녀·카드·노란우산·정기기한 경계", year => {
  expect(childCutoff(year)).toBe(year === 2025 ? 2017 : 2016);
  expect([1, 2, 3].map(n => childCredit(n, year))).toEqual([250000, 550000, 950000]);
  const usage = { card: 60e6, debit: 0, cash: 0, market: 0, transit: 0, culture: 0 };
  expect(cardDeduction(usage, 70e6, 2, year).deduction).toBe(year === 2025 ? 3e6 : 4e6);
  expect(cardDeduction(usage, 70e6 + 1, 2, year).deduction).toBe(year === 2025 ? 2.5e6 : 3e6);
  expect([40e6, 40e6 + 1, 60e6, 60e6 + 1, 100e6, 100e6 + 1].map(n => yellowUmbrellaCap(n, year)))
    .toEqual([6e6, 5e6, 5e6, 4e6, 4e6, 2e6]);
  expect([vatDue({ year, half: 1 }), vatDue({ year, half: 2 }), incomeDue(year)]).toEqual(year === 2025
    ? ["2025-07-25", "2026-01-26", "2026-06-01"] : ["2026-07-27", "2027-01-25", "2027-05-31"]);
});
