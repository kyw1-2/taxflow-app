import { expect, it } from "vitest";
import { calculateIncome, calculateVat, createBook, vatCredits, type Entry } from "../index";

function mixed(year: number, taxes: number[]) {
  const book = createBook(`${year}-12-31`);
  Object.assign(book.profile, { taxpayer: "general", bizType: "소매업", bizItem: "의류", openDate: "2020-01-01" });
  Object.assign(book.answers, { selfFiling: false, consumerFacing: false, sharedCosts: true });
  book.period = { year, half: 2 };
  const date = `${year}-08-01`;
  const base = { date, merchant: "합성", docIds: ["test"], reason: "", use: "business" as const };
  const purchases = taxes.map((vat, i): Entry => ({ ...base, id: "p" + i, direction: "purchase", account: "utility", evidence: "tax_invoice", supply: vat * 10, vat, total: vat * 11 }));
  book.entries = [
    { ...base, id: "s", direction: "sale", account: "sales", evidence: "tax_invoice", supply: 100_000_000, vat: 10_000_000, total: 110_000_000 },
    { ...base, id: "e", direction: "sale", account: "sales", evidence: "invoice", supply: 100_000_000, vat: 0, total: 100_000_000 },
    ...purchases,
  ];
  return { book, purchases };
}

it.each([2025, 2026, 2027])("%i년 공통매입 1001건: 부가세 합계·거래별 공제·종소세 필요경비가 일치한다", year => {
  const taxes = Array.from({ length: 1001 }, () => 50_001);
  const { book, purchases } = mixed(year, taxes);
  const totalVat = taxes.reduce((n, v) => n + v, 0), supply = totalVat * 10;
  // 법정 합계 안분: 이 합성 표본은 면세/과세 각각 1억원이므로 정확히 1/2.
  const cut = Math.floor(totalVat / 2), credit = vatCredits(book);
  expect(calculateVat(book).lines["54"]!.vat).toBe(cut);
  expect(purchases.reduce((n, entry) => n + (credit(entry) ?? 0), 0)).toBe(totalVat - cut);
  expect(calculateIncome(book, year).expenses.utility).toBe(supply + cut);
});

it("취소 포함 원 단위 배분은 입력 순서를 뒤집어도 동일하며 합계가 보존된다", () => {
  const { book, purchases } = mixed(2026, [50_001, 50_001, -1]);
  const credit = (entries: Entry[]) => {
    const at = vatCredits({ ...book, entries });
    return purchases.map(entry => at(entry));
  };
  const before = credit(book.entries), after = credit([...book.entries].reverse());
  expect(before).toEqual(after);
  const total = purchases.reduce((n, e) => n + e.vat, 0);
  expect(before.reduce<number>((n, v) => n + (v ?? 0), 0)).toBe(total - Math.floor(total / 2));
  expect(calculateIncome(book).expenses.utility).toBe(total * 10 + Math.floor(total / 2));
});


it.each([
  { exempt: 4_999_999, vat: 4_999_999, expected: 0 }, // 면세 5% 미만, 공통매입세액 500만원 미만
  { exempt: 5_000_000, vat: 50_000, expected: 2_500 }, // 양쪽 정확한 경계는 안분
  { exempt: 5_000_000, vat: 49_999, expected: 0 }, // 공통매입세액 5만원 미만
  { exempt: 4_999_999, vat: 5_000_000, expected: 249_999 }, // 면세 5% 미만이어도 500만원 이상
])("공통매입 안분 예외 경계 $exempt / $vat: $expected 원", ({ exempt, vat, expected }) => {
  const { book, purchases } = mixed(2026, [vat]);
  const taxable = 100_000_000 - exempt;
  Object.assign(book.entries[0]!, { supply: taxable, vat: Math.floor(taxable / 10), total: taxable + Math.floor(taxable / 10) });
  Object.assign(book.entries[1]!, { supply: exempt, vat: 0, total: exempt });
  expect(calculateVat(book).lines["54"]!.vat).toBe(expected);
  expect(vatCredits(book)(purchases[0]!)).toBe(vat - expected);
  expect(calculateIncome(book).expenses.utility).toBe(vat * 10 + expected);
});

it("실지 과세·면세 귀속은 공통 안분에 얹지 않는다", () => {
  const { book, purchases } = mixed(2026, [50_001, 50_001, 50_001]);
  const shared = purchases[0]!, taxed = purchases[1]!, exempt = purchases[2]!;
  taxed.serves = "taxed";
  exempt.serves = "exempt";
  const at = vatCredits(book);
  expect(calculateVat(book).lines["54"]!.vat).toBe(25_000);
  expect([at(shared), at(taxed), at(exempt)]).toEqual([25_001, 50_001, null]);
  expect(calculateIncome(book).expenses.utility).toBe(500_010 * 3 + 25_000 + 50_001);
});


it("같은 해 취득한 공통 사용 비품은 같은 불공제 배분액을 취득가액에 더한다", () => {
  const { book, purchases } = mixed(2026, [50_001, 200_001]);
  purchases[1]!.account = "asset";
  const credit = vatCredits(book);
  // 나머지가 같으면 먼저 오는 ID에 잔여 1원이 배정된다.
  expect(purchases.map(e => e.vat - (credit(e) ?? 0))).toEqual([25_001, 100_000]);
  const expectedDepreciation = Math.floor(Math.floor((2_000_010 + 100_000) * 451 / 1000) * 5 / 12);
  const income = calculateIncome(book);
  expect(income.expenses.utility).toBe(500_010 + 25_001);
  expect(income.expenses.asset).toBe(expectedDepreciation);
});
