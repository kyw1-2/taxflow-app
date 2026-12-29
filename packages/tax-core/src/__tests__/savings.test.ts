import { expect, it } from "vitest";
import {
  buildSavings, calculateIncome, calculateVat, createBook, type Book, type Entry,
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
