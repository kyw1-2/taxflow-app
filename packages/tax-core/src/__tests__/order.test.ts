import { expect, it } from "vitest";
import {
  calculatePersonal, createPersonalBook, ingestPersonal, removePersonalDoc, type Extraction,
} from "../index";

const today = "2026-10-05";
const stub: Extraction = { type: "wage_statement", merchant: "합성", evidence: "etc", date: today, supply: 0, vat: 0, total: 0, hint: "" };
const wage = { payer: "예시회사", gross: 40000000, tax: 2000000, pension: 0, health: 0, employment: 0 };
function payroll(ids: string[]) {
  const book = createPersonalBook(today);
  const docs: Record<string, Extraction> = {
    a: { ...stub, pay: wage },
    b: { ...stub, pay: { ...wage, settledTax: 0, pension: 1000000 } },
    c: { ...stub, pay: { ...wage, settledTax: 150000, pension: 1000000 } },
    f: { ...stub, type: "freelance_statement", pay: { ...wage, gross: 1000000, tax: 30000 } },
  };
  for (const id of ids) ingestPersonal(book,docs[id]!,id,today);
  return book;
}

it("중복 급여의 결정세액 0원과 국민연금은 순서와 무관", () => {
  const book = payroll(["a","b","f"]);
  expect(calculatePersonal(book)).toMatchObject({ withheld: 30000, deductions: { pension: 1000000 } });
  expect(calculatePersonal(book)).toEqual(calculatePersonal(payroll(["f","b","a"])));
  removePersonalDoc(book,"b");
  expect(calculatePersonal(book)).toEqual(calculatePersonal(payroll(["a","f"])));
});

it("서로 다른 근로 결정세액은 원본 대조 후 사용", () => {
  const book = payroll(["b","c","f"]);
  expect(book.pays[0]?.check).toBeTruthy();
  expect(calculatePersonal(book)).toEqual(calculatePersonal(payroll(["c","b","f"])));
  removePersonalDoc(book,"c");
  expect(calculatePersonal(book)).toEqual(calculatePersonal(payroll(["b","f"])));
});

import { addEntries, calculateVat, createBook, entriesFromTable, type TableRow } from "../index";
function cards(order: Partial<TableRow>[]) {
  const book = createBook(today);
  const row: TableRow = { date: today, merchant: "합성문구", evidence: "card", direction: "purchase",
    supply: 10000, vat: 1000, total: 11000, hint: "" };
  order.forEach((p,i) => addEntries(book,entriesFromTable(book,[{ ...row, ...p }],"d"+i)));
  return book;
}
it("길이가 다른 승인번호도 순서에 무관하게 구별", () => {
  for (const ids of [["1234","123456"],["123456","1234"]]) {
    const book = cards(ids.map(approvalNo => ({ approvalNo })));
    expect(book.entries).toHaveLength(2);
    expect(calculateVat(book).inputVat).toBe(2000);
  }
});
it("세 원본 중 세액 충돌 한 건이면 순서에 관계없이 한 번만 보류", () => {
  const other = { supply: 10500, vat: 500 };
  for (const order of [[{},other,{}],[{},{},other],[other,{},{}]]) {
    const book = cards(order);
    expect(book.entries).toHaveLength(1);
    expect(calculateVat(book).inputVat).toBe(0);
  }
});

it("카드 총액을 공급가로 본 자산 분류는 세액이 밝혀지면 해제", () => {
  const estimated = { merchant: "기계장비", supply: 1100000, vat: 0, total: 1100000, vatMissing: true };
  const exact = { merchant: "기계장비", supply: 1000000, vat: 100000, total: 1100000 };
  for (const order of [[estimated, exact], [exact, estimated]]) {
    const book = cards(order);
    expect(book.entries[0]?.account).not.toBe("asset");
    expect(calculateVat(book).lines["45"]?.vat).toBe(0);
  }
});

it("간소화 같은 금액은 한 번, 다른 금액은 해당 항목만 보류", () => {
  const bundle = (amount: number): Extraction => ({ ...stub, type: "year_end_bundle", taxYear: 2026,
    bundle: [{ category: "pensionSavings", amount }, { category: "publicPension", amount: 400000 }] });
  for (const amounts of [[1000000,2000000],[2000000,1000000]]) {
    const book = createPersonalBook(today);
    book.answers.gross = 50000000;
    amounts.forEach((amount,i) => ingestPersonal(book,bundle(amount),String(i),today));
    expect(calculatePersonal(book).credits.pension).toBe(0);
    expect(calculatePersonal(book).deductions.pension).toBe(400000);
    expect(book.items.find(i => i.category === "pensionSavings")?.check).toBeTruthy();
    removePersonalDoc(book,"1");
    expect(calculatePersonal(book).credits.pension).toBe(amounts[0]! * 15 / 100);
    expect(calculatePersonal(book).deductions.pension).toBe(400000);
  }
});

import { calculateIncome, ingestPersonalTable, removeDoc } from "../index";

it("두 줄의 합계가 안전 정수를 넘으면 큰 금액을 추측하지 않는다", () => {
  const rows: TableRow[] = [Number.MAX_SAFE_INTEGER, 1].map(total => ({
    date: today, merchant: "합성문구", direction: "sale", evidence: "invoice", total, supply: total, vat: 0, hint: "",
  }));
  const book = createBook(today);
  rows.forEach((row,i) => addEntries(book,entriesFromTable(book,[row],String(i))));
  expect(book.entries.every(e => e.check?.includes("합계"))).toBe(true);
  expect(Number.isSafeInteger(calculateIncome(book).revenue)).toBe(true);
  removeDoc(book,"1");
  expect(calculateIncome(book).revenue).toBe(Number.MAX_SAFE_INTEGER);
  const person = createPersonalBook(today);
  const outcome = ingestPersonalTable(person,{ title: "", skipped: 0, unsure: false,
    rows: rows.map(row => ({ ...row, direction: "purchase", evidence: "card" })) }, "x");
  expect(outcome.doc.status).toBe("failed");
  expect(person.items).toHaveLength(0);
});

import { selectPeriod, settlePeriod } from "../index";

it("다년 자료의 자동 선택은 최신 거래 기준, 직접 선택한 반기는 유지", () => {
  for (const years of [[2025,2026],[2026,2025]]) {
    const book = createBook(today);
    for (const year of years) {
      const supply = year === 2025 ? 10000 : 20000;
      addEntries(book,entriesFromTable(book,[{ merchant: "합성", date: year+"-10-01", supply, vat: supply/10,
        total: supply+supply/10, direction: "sale", evidence: "tax_invoice", hint: "" }],String(year)));
      settlePeriod(book);
    }
    expect(book.period).toEqual({year:2026,half:2});
    expect(calculateVat(book).outputVat).toBe(2000);
    selectPeriod(book,{year:2025,half:2});
    expect(settlePeriod(book)).toBe(false);
    expect(calculateVat(book).outputVat).toBe(1000);
  }
});
