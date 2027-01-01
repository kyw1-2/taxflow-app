import { expect, it } from "vitest";
import type { Entry } from "@taxflow/tax-core";
import { entryFinder } from "../src/lib/find-entry";

const entry = (merchant: string, date: string, total: number, more: Partial<Entry> = {}) =>
  ({ id: merchant + date, docIds: [], merchant, date, total, supply: total, vat: 0, direction: "purchase", evidence: "card", account: "supplies", reason: "", use: "business", ...more }) as Entry;
const rows = [
  entry("스타벅스 강남점", "2026-06-03", 15_000), entry("스타벅스 강남점", "2026-11-13", 4_500), entry("GS25 역삼", "2026-01-31", 115_000),
  entry("건물주 김", "2026-06-25", 1_100_000, { evidence: "tax_invoice", account: "rent" }), entry("날짜 없는 집", "2026-06-01", 9_000, { dateMissing: true }),
];
const find = (query: string) => rows.filter(entryFinder(query) ?? (() => true)).map(row => `${row.merchant.slice(0, 4)}${row.date.slice(5)}`);

it("거래를 낱말마다 견줘 찾는다", () => {
  expect(find("  ")).toHaveLength(rows.length);
  expect(find("스타벅스 6월")).toEqual(["스타벅스06-03"]);
  expect(find("스타벅스강남점")).toHaveLength(2);
  expect(find("1월")).toEqual(["GS2501-31"]);
  expect(find("6월 3일")).toEqual(["스타벅스06-03"]);
  expect(find("6/25")).toEqual(["건물주 06-25"]);
  expect(find("2026-06")).toEqual(["스타벅스06-03", "건물주 06-25"]);
  expect(find("세금계산서 6월")).toEqual(["건물주 06-25"]);
  expect(find("15,000원")).toEqual(["스타벅스06-03"]);
  expect(find("15000")).toEqual(["스타벅스06-03", "GS2501-31"]);
  expect(find("1만5천원")).toEqual(["스타벅스06-03"]);
  expect(find("건물주 110만")).toEqual(["건물주 06-25"]);
  expect(find("gs25")).toEqual(["GS2501-31"]);
  expect(find("스타벅스 7월")).toEqual([]);
});
