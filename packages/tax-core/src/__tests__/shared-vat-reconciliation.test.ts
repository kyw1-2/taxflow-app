import { expect, it } from "vitest";
import { calculateIncome, calculateVat, createBook, vatCredits, vatEntryStatuses, type Entry } from "../index";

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


it("1/3 비율·음수 취소·반기별 다른 비율에서 독립 원 단위 합계와 입력 순서 불변을 재검증한다", () => {
  const taxesA = [500_003, -50_005, 10_001, 75_003, -10_004, 40_002];
  const taxesB = [60_003, 70_005, -40_002, 88_881, -20_001, 12_003];
  const first = mixed(2026, taxesA), second = mixed(2026, taxesB);
  for (const [side, exempt, taxed, half] of [[first, 100_000_000, 200_000_000, 1], [second, 240_000_000, 60_000_000, 2]] as const) {
    for (const entry of side.book.entries) {
      entry.date = half === 1 ? "2026-03-01" : "2026-09-01";
      entry.id = half + ":" + entry.id;
    }
    Object.assign(side.book.entries[0]!, { supply: taxed, vat: taxed / 10, total: taxed * 11 / 10 });
    Object.assign(side.book.entries[1]!, { supply: exempt, total: exempt });
  }
  const book = first.book;
  book.entries = [...first.book.entries, ...second.book.entries];
  const all = [...first.purchases, ...second.purchases];
  const credit = vatCredits(book), reverse = vatCredits({ ...book, entries: [...book.entries].reverse() });
  expect(all.map(credit)).toEqual(all.map(reverse));
  let expense = 0;
  for (const [rows, exempt, total, half] of [[first.purchases, 100_000_000, 300_000_000, 1], [second.purchases, 240_000_000, 300_000_000, 2]] as const) {
    const sum = rows.reduce((n, e) => n + e.vat, 0);
    const expected = Number(BigInt(sum) * BigInt(exempt) / BigInt(total));
    expect(calculateVat(book, { year: 2026, half }).lines["54"]!.vat).toBe(expected);
    expect(rows.reduce((n, e) => n + e.vat - (credit(e) ?? 0), 0)).toBe(expected);
    for (const e of rows) {
      const allocated = e.vat - (credit(e) ?? 0), exact = e.vat * exempt / total;
      expect(allocated >= Math.floor(exact) && allocated <= Math.ceil(exact)).toBe(true);
    }
    expense += sum * 10 + expected;
  }
  expect(calculateIncome(book).expenses.utility).toBe(expense);
});

it("이전 연도 거래 상세의 공제액은 같은 과거 신고서와 동일한 저장 답변을 사용한다", () => {
  const old = mixed(2026, [1_000_001, 1_000_000]);
  old.purchases[1]!.account = "vehicle";
  const book = old.book;
  // 2026년에는 공통사용이고 차량은 일반 승용차. 2027년에는 두 조건이 모두 달라졌다.
  book.pastAnswers = { 2026: { ...book.answers, sharedCosts: true, vehicle: "passenger" } };
  book.period = { year: 2027, half: 2 };
  book.answers = { ...book.answers, sharedCosts: false, vehicle: "deductible" };
  const current = mixed(2027, [1_000_001, 1_000_000]);
  current.purchases[1]!.account = "vehicle";
  for (const e of current.book.entries) e.id = "now:" + e.id;
  book.entries.push(...current.book.entries);
  const before = structuredClone({ answers: book.answers, pastAnswers: book.pastAnswers, period: book.period });
  const oldVat = calculateVat(book, { year: 2026, half: 2 });
  expect(oldVat.lines["54"]!.vat).toBe(500_000);
  expect(oldVat.inputVat).toBe(500_001);
  const credits = vatCredits(book);
  // 아직 연도를 모르는 임시 날짜 자료를 먼저 표시해도 실제 2026년 답변 캐시를 가리지 않는다.
  credits({ ...old.purchases[0]!, id: "unknown", dateMissing: true });
  expect(old.purchases.map(credits)).toEqual([500_001, null]);
  expect(current.purchases.map(credits)).toEqual([1_000_001, 1_000_000]);
  const statuses = vatEntryStatuses(book);
  expect(old.purchases.map(statuses).map(status => status.ok)).toEqual([true, false]);
  expect(current.purchases.map(statuses).map(status => status.ok)).toEqual([true, true]);
  expect(statuses(old.purchases[0]!).serves).toBe("shared");
  expect(statuses(current.purchases[0]!).serves).toBe("taxed");
  expect({ answers: book.answers, pastAnswers: book.pastAnswers, period: book.period }).toEqual(before);
});
