import { expect, it } from "vitest";
import {
  buildSavings, calculateIncome, calculateVat, createBook, createPersonalBook, personalSavings, type Book, type Entry,
} from "../index";

const today = "2026-10-01";
function entry(supply: number, patch: Partial<Entry> = {}): Entry {
  const vat = Math.floor(supply / 10);
  return { id: "e", docIds: [], date: today, merchant: "합성", direction: "purchase", evidence: "card",
    account: "goods", use: "business", reason: "", supply, vat, total: supply + vat, ...patch };
}
function business(sales = 50_000_000) {
  const book = createBook(today);
  book.entries.push(entry(sales, { direction: "sale", account: "sales" }));
  return book;
}
const find = (book: Book, id: string) => buildSavings(book, today).find(s => s.id === id);
const burden = (book: Book) => calculateIncome(book).finalTax + calculateVat(book).payable;

it("전자신고 미선택·과거 신고일·실제 적용액", () => {
  const book = business();
  book.answers.selfFiling = false;
  expect(find(book, "efile")).toBeUndefined();
  book.answers.selfFiling = true;
  book.period.year = 2025;
  book.entries[0]!.date = "2025-12-01";
  expect(find(book, "efile")?.amount).toBe(20000);
  book.answers.selfFiling = false;
  const without = burden(book);
  book.answers.selfFiling = true;
  expect(find(book, "efile")?.amount).toBe(without - burden(book));
});

it("자녀 답변의 기본공제와 IRP 잔액의 끝수", () => {
  const book = business();
  const gain = (patch: Partial<Book["answers"]>) => calculateIncome(book).finalTax
    - calculateIncome({ ...book, answers: { ...book.answers, ...patch } }).finalTax;
  expect(find(book,"children")?.amount).toBe(gain({ children: 1 }));
  book.answers.children = 1;
  expect(find(book,"dependents")?.amount).toBe(gain({ dependents: 2 }));
  book.answers.pensionSavings = 6000000;
  book.answers.retirementPension = 2999999;
  expect(find(book,"pension")?.amount).toBe(gain({ retirementPension: 3000000 }));
  book.answers.retirementPension = 3000000;
  expect(find(book,"pension")).toBeUndefined();
});

it("증빙 전환은 비용 감소와 불공제까지 반영", () => {
  const book = business();
  const buy = entry(10000,{ evidence: "cash_receipt_personal" });
  book.entries.push(buy);
  const before = burden(book);
  const proposed = find(book,"cash-receipt-switch");
  buy.evidence = "cash_receipt";
  expect(proposed?.amount).toBe(before - burden(book));
  buy.evidence = "cash_receipt_personal";
  buy.vatBlocked = "불공제";
  expect(find(book,"cash-receipt-switch")).toBeUndefined();
});

it("업무용 전환은 한도와 실제 공제 여부로 계산", () => {
  const book = business();
  const buy = entry(10000,{ use: "ask", account: "vehicle" });
  book.entries.push(buy);
  const before = burden(book);
  const proposed = find(book,"review");
  buy.use = "business";
  expect(proposed?.amount).toBe(before - burden(book));
  buy.use = "ask";
  buy.account = "asset";
  buy.vatBlocked = "불공제";
  // 100만원 이하 장비는 산 해에 전부 비용이다 (소득세법 시행령 제67조④).
  expect(find(book,"review")?.amount).toBe(1_650);
});

it("미확인 증빙의 부가세는 임의 추산하지 않는다", () => {
  const book = business();
  book.entries.push(entry(11000,{ vatMissing: true, vat: 0, total: 11000 }));
  expect(find(book,"card-vat-missing")?.amount).toBeNull();
  book.entries.push(entry(44000,{ vat: 0, total: 44000, evidence: "simple_receipt" }));
  expect(find(book,"simple-receipt")?.amount).toBeNull();
});

it("결정세액 0원일 때 추가 소비를 권하지 않는다", () => {
  const book = createPersonalBook(today);
  book.answers.gross = 5000000;
  expect(personalSavings(book,today).filter(s => s.state !== "done")).toEqual([]);
});

it("선택한 연도보다 나중인 개업일로 창업감면을 권하지 않는다", () => {
  const book = business();
  book.profile.openDate = "2027-01-01";
  book.profile.address = "대전";
  expect(find(book,"startup")).toBeUndefined();
});
