import { expect, it } from "vitest";
import { addEntries, calculateIncome, calculatePersonal, calculateVat, createBook, createPersonalBook, reconcileLedger, type Entry, PAID_BANK, PAID_INVOICE } from "../index";

const date = "2026-10-09";
const bench = process.env.TAXFLOW_BENCH === "1";
const n = bench ? 20_000 : 200;
const time = (label: string, fn: () => void) => {
  const start = performance.now();
  fn();
  const ms = performance.now() - start;
  if (bench) {
    console.log(label, n, ms.toFixed(1), "ms");
    expect.soft(ms, label).toBeLessThan(1500);
  }
};
const row = (i: number): Entry => ({ id: String(i), date, docIds: ["first"], merchant: `합성소모품${i}`, evidence: "card",
  merchantNo: String(i).padStart(10, "0"), approvalNo: String(90000000 + i), account: "supplies", reason: "", use: "business",
  total: 11_000, supply: 10_000, vat: 1000, direction: "purchase" });

it("동일 일자·금액 카드 재입력과 장부 계산", () => {
  const b = createBook(date);
  b.entries = Array.from({ length: n }, (_, i) => row(i));
  time("사업자 소득세+부가세", () => {
    expect(calculateIncome(b).expenseTotal).toBe(10_000 * n);
    expect(calculateVat(b).inputVat).toBe(1000 * n);
  });
  const copy = b.entries.slice(0, n / 2).reverse().map(e => ({ ...e, docIds: ["again"] }));
  b.entries.length = n / 2;
  time("카드 재입력", () => expect(addEntries(b, copy).duplicates).toBe(n / 2));
  expect(b.entries.every(e => e.docIds.length === 2)).toBe(true);
}, 180_000);

it("같은 금액 이체와 증빙을 한 번씩 연결한다", () => {
  const b = createBook(date);
  for (let i = 0; i < n / 2; i++) {
    b.entries.push(row(i), { ...row(i), id: `bank${i}`, bank: true, account: "fee", evidence: "etc", supply: 11_000, vat: 0, approvalNo: undefined });
  }
  time("이체 대조", () => reconcileLedger(b));
  expect(b.entries.filter(e => e.check === PAID_BANK)).toHaveLength(n / 2);
}, 180_000);

it("같은 금액의 계산서와 카드는 가맹점별로 한 번만 넣는다", () => {
  const b = createBook(date);
  for (let i = 0; i < n / 2; i++) {
    b.entries.push(row(i), { ...row(i), id: `bill${i}`, evidence: "tax_invoice", approvalNo: undefined });
  }
  time("계산서 대조", () => reconcileLedger(b));
  expect(b.entries.filter(e => e.check === PAID_INVOICE)).toHaveLength(n / 2);
}, 180_000);

it("같은 금액의 이체 후보가 여럿이면 날짜 차이, 이체 순서, 증빙 순서로 짝짓는다", () => {
  const b = createBook(date);
  const transfer = (i: number, day: string): Entry => ({ ...row(i), date: day, bank: true, evidence: "etc", supply: 11_000, vat: 0 });
  b.entries = [transfer(1, "2026-10-01"), transfer(2, date), transfer(3, date), transfer(4, "2026-09-12"),
    row(5), { ...row(6), evidence: "tax_invoice" }];
  reconcileLedger(b);
  const matches = () => b.entries.filter(e => e.check === PAID_BANK).map(e => e.id);
  expect(matches()).toEqual(["2", "3"]);
  b.entries.splice(1, 1);
  reconcileLedger(b);
  expect(matches()).toEqual(["1", "3"]);
});

it("개인 의료비 영수증과 간소화 내역 대조", () => {
  const p = createPersonalBook(date);
  p.answers.gross = 45_000_000;
  p.items = Array.from({ length: n }, (_, i) => ({ id: String(i), date, name: "합성의원", docIds: ["doc"], amount: 1_000,
    category: "medicalSelf", pay: "card", source: "receipt", reason: "" }));
  time("개인 소득세", () => expect(calculatePersonal(p).sums.medicalSelf).toBe(1000 * n));
  p.items.push({ ...p.items[0]!, id: "bundle", source: "hometax", category: "medicalFamily" });
  expect(calculatePersonal(p).sums.medicalSelf).toBeUndefined();
}, 180_000);
