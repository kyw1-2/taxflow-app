import { expect, it } from "vitest";
import {
  businessFilings, calculatePersonal, calculateVat, cardDeduction, createBook, createPersonalBook, personalForms,
  exemptStatus, settlePeriod, simpleVat, type Entry, type PersonalBook, type DeductItem,
} from "../index";

const sale = (date: string, total: number): Entry => ({ id: date, docIds: [], date, direction: "sale", merchant: "합성매출",
  total, supply: total - Math.floor(total / 11), vat: Math.floor(total / 11), evidence: "card", account: "sales", use: "business", reason: "" });
function spend(b: PersonalBook, category: DeductItem["category"], amount: number, pay: DeductItem["pay"] = "card") {
  b.items.push({ id: String(b.items.length), docIds: [], date: `${b.year}-12-31`, source: "manual", name: "합성", reason: "", category, amount, pay });
}

it.each(["2027-01-01", "2027-01-25"])("%s: 새해 매출이 있어도 2026년 2기와 연간 신고를 분리한다", today => {
  const b = createBook(today);
  Object.assign(b.profile, { openDate: "2026-01-01", bizType: "소매업" });
  b.answers.consumerFacing = true;
  b.entries = [sale("2026-06-30", 768_900_000), sale("2026-12-31", 1_100_000), sale("2027-01-01", 2_200_000)];
  settlePeriod(b, today);
  expect(businessFilings(b)[0]).toMatchObject({ id: "vat", start: "2026-07-01", end: "2026-12-31", due: "2027-01-25", amount: 90_700 });
  expect(calculateVat(b)).toMatchObject({ lines: { 19: { vat: 5000 }, 63: { vat: 5000 }, 20: { vat: 4300 } } });

  const s = createBook(today);
  Object.assign(s.profile, { taxpayer: "simplified", openDate: "2026-01-01", bizType: "소매업" });
  s.entries = [sale("2026-01-01", 22_000_000), sale("2026-12-31", 33_000_000), sale("2027-01-01", 1_100_000)];
  settlePeriod(s, today);
  expect(businessFilings(s)[0]).toMatchObject({ id: "vat-simple", start: "2026-01-01", end: "2026-12-31", due: "2027-01-25", amount: 105_000 });
  expect(simpleVat(s)).toMatchObject({ total: 55_000_000, filingCredit: 5000, issueCredit: 715_000 });
});

it.each(["2027-01-01", "2027-02-10"])("%s: 면세 현황은 2026년 수입, 정산은 2026년 공제 한도로 계산한다", today => {
  const b = createBook(today);
  b.profile.taxpayer = "exempt";
  b.entries = [sale("2026-01-01", 100_000), sale("2026-12-31", 200_000), sale("2027-01-01", 400_000)]
    .map(e => ({ ...e, vat: 0, supply: e.total }));
  settlePeriod(b, today);
  expect(businessFilings(b)[0]).toMatchObject({ id: "exempt-status", start: "2026-01-01", end: "2026-12-31", due: "2027-02-10", amount: null });
  expect(exemptStatus(b).total).toBe(300_000);
  const p = createPersonalBook(today);
  Object.assign(p.answers, { gross: 70_000_000, olderChildren: 1, youngerChildren: 1, newborn: 2 });
  spend(p, "usage", 60_000_000);
  spend(p, "transit", 10_000_000);
  expect(calculatePersonal(p)).toMatchObject({ year: 2026, filing: "year_end", card: { limit: 4_000_000, deduction: 7_000_000 },
    credits: { birth: 500_000, child: 250_000 } });
});

it("2027년 귀속: 교통은 결제수단별, 문화체육은 급여 7천만원 초과도 30%", () => {
  const p = createPersonalBook("2027-12-31");
  p.answers.gross = 80_000_000;
  spend(p, "usage", 20_000_000);
  spend(p, "transit", 100_000);
  expect(calculatePersonal(p).card.deduction).toBe(15_000);
  spend(p, "transit", 200_000, "debit");
  expect(calculatePersonal(p).card.deduction).toBe(75_000);
  spend(p, "culture", 300_000);
  expect(calculatePersonal(p).card.deduction).toBe(15_000 + 60_000 + 90_000);
  spend(p, "transit", 100_000, null);
  expect(calculatePersonal(p).reviewReasons.join()).toContain("대중교통");
});

it("2027년 교통 영수증은 같은 결제수단의 간소화 일반분과 중복하지 않는다", () => {
  const p = createPersonalBook("2027-12-31");
  p.answers.gross = 40_000_000;
  spend(p, "usage", 10_100_000);
  p.items[0]!.source = "hometax";
  spend(p, "transit", 100_000);
  p.items[1]!.source = "receipt";
  expect(calculatePersonal(p).card.deduction).toBe(15_000);
});

it("2027년 귀속: 시장·문화체육 추가한도는 200만/100만원, 교통은 별도 우대 없음", () => {
  const usage = { card: 60_000_000, debit: 0, cash: 0, market: 10_000_000, culture: 0, transit: 0 };
  expect(cardDeduction(usage, 70_000_000, 0, 2027).deduction).toBe(5_000_000);
  expect(cardDeduction(usage, 70_000_001, 0, 2027).deduction).toBe(3_500_000);
  expect(cardDeduction({ ...usage, market: 0, transit: 10_000_000 }, 70_000_000, 0, 2027).deduction).toBe(3_000_000);
});

it("2027년 귀속 미검증 공제와 인적용역 경비율의 추정 연도를 알린다", () => {
  const b = createPersonalBook("2027-12-31");
  Object.assign(b.answers, { freelanceCode: "940926", bigFreelance: false });
  b.pays.push({ id: "p", docIds: [], kind: "freelance", date: "2027-01-01", payer: "합성", gross: 1_000_000, tax: 20_000, pension: 0, health: 0, employment: 0 });
  const notes = calculatePersonal(b).reviewReasons.join();
  expect(notes).toContain("시행령이 정하는 기준은 아직");
  expect(personalForms(b, "2028-05-10")[0]!.notes.join()).toContain("2025년 비율로 어림");
});
