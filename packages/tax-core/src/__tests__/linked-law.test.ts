import { describe, expect, it } from "vitest";
import {
  type Book, type Doc, type InventoryUse, type TableRow, addEntries, businessForms, calculateIncome, calculateVat,
  changeAnswers, createBook, entriesFromTable, extractDocument, giftDecision, ingestExtraction, patchEntry,
  parseTable, removeDoc, selectPeriod,
} from "../index";

const today = "2026-12-29";
const purchase: TableRow = {
  date: "2026-06-30", merchant: "합성유통", hint: "상품", direction: "purchase", evidence: "tax_invoice",
  supply: 80_000, vat: 8_000, total: 88_000,
};

function inventory(changes: Partial<InventoryUse> = {}) {
  const book = createBook(today);
  const [entry] = entriesFromTable(book, [purchase], "invoice");
  book.entries.push(entry!);
  book.answers.selfFiling = false;
  patchEntry(book, entry!.id, { gift: {
    kind: "rental", date: "2026-07-01", market: 100_000, incomeValue: 95_000, basis: "동일 거래 확인", ordinary: true,
    ownRisk: true, deducted: true, ...changes,
  } });
  return { book, entry: entry! };
}

describe("서면-2024-부가-4931 · 서울행정법원 2024구합53918 사실 구분", () => {
  it("매입공제와 공급을 별도 반기에 두고 현금 매출·발행공제를 만들지 않는다", () => {
    const { book } = inventory();
    const before = structuredClone(book);
    expect(calculateVat(book, { year: 2026, half: 1 })).toMatchObject({ inputVat: 8000, outputVat: 0 });
    expect(calculateVat(book)).toMatchObject({ inputVat: 0, outputVat: 10000, payable: 10000, filingDate: "2027-01-25",
      lines: { "3": { count: 0 }, "4": { supply: 100000, vat: 10000 }, "20": { vat: 0 } } });
    expect(calculateIncome(book)).toMatchObject({ revenue: 95000, expenseTotal: 80000, income: 15000 });
    expect(businessForms(book).find(f => f.id === "vat")!.lines.find(l => l.no === "4")).toMatchObject({ amount: 100000, tax: 10000 });
    expect(book).toEqual(before);
  });
  it("6월 30일 가사 사용은 1기 공급, 확인 범위 밖의 소득세는 보류한다", () => {
    const { book } = inventory({ date: "2026-06-30", kind: "private", ownRisk: false });
    expect(calculateVat(book, { year: 2026, half: 1 })).toMatchObject({ outputVat: 10000, inputVat: 8000 });
    expect(calculateVat(book).outputVat).toBe(0);
    expect(calculateIncome(book).gifts).toMatchObject({ revenue: 0, review: [expect.stringMatching(/제25조/)] });
  });
  it.each([{ ownRisk: false }, { deducted: false }, { ordinary: false }, { basis: " " }, { market: 0 },
    { date: "2026-06-29" }, { date: "2026-11-31" }, { date: "2027-01-01" }])("근거·사실·날짜 불충분: %o", changes => {
    const { book, entry } = inventory(changes);
    expect(giftDecision(book, entry)).toMatchObject({ supply: 0, revenue: 0, incomeReview: expect.any(String) });
    expect(calculateVat(book, { year: 2026, half: 1 }).inputVat).toBe(8000);
    if (!changes.date) expect(calculateVat(book).review.length).toBeGreaterThan(0);
  });
  it("원 거래 수정 후 과거 사실 확인을 그대로 재사용하지 않는다", () => {
    const { book, entry } = inventory();
    patchEntry(book, entry.id, { supply: 90000, vat: 9000 });
    expect(calculateVat(book)).toMatchObject({ outputVat: 0, review: [expect.stringMatching(/공제 사실/)] });
  });
});

describe("증빙과 적용 기간의 분리", () => {
  it("다른 사업장의 세금계산서와 매출·매입 표시가 충돌하는 행은 자동 반영하지 않는다", () => {
    const book = createBook(today);
    const table = parseTable([
      ["작성일자", "공급자사업자등록번호", "공급받는자사업자등록번호", "공급가액", "세액"],
      ["2026-11-01", "1234567890", "9876543210", 10000, 1000],
      ["2026-11-02", "0000000000", "9876543210", 20000, 2000],
      ["2026-11-03", "1234567890", "0000000000", 30000, 3000],
    ], "매입세금계산서.csv", "0000000000")!;
    book.entries = entriesFromTable(book, table.rows, "d");
    expect(book.entries.map(e => !!e.check)).toEqual([true, true, false]);
    expect(calculateVat(book)).toMatchObject({ inputVat: 3000, outputVat: 0 });
  });

  it("제61조③ 사업자: 산출세액 12만원에서 표준 7만원, 전자신고 1만원을 뺀 4만원만 연금 공제", () => {
    const book = createBook(today);
    book.entries = entriesFromTable(book, [{ ...purchase, direction: "sale", supply: 3_500_000, vat: 350_000, total: 3_850_000 }], "d");
    book.answers.pensionSavings = 1_000_000;
    expect(calculateIncome(book)).toMatchObject({ tax: 120_000, finalTax: 0,
      credits: { standard: 70_000, efile: 10_000, pensionAccount: 40_000 } });
  });

  const upload = (book: Book, period: string, id: string) => {
    const found = extractDocument([["부가가치세 예정고지", period, "고지세액 123,400"]]);
    const result = ingestExtraction(book, found, id, today);
    const doc: Doc = { ...result.doc, id, name: "합성", size: 0, uploadedAt: today, sha256: "", ext: "png" };
    book.docs.push(doc);
    return doc;
  };
  it("예정고지는 명시된 귀속연도와 기수가 맞고 빈칸일 때만 반영한다", () => {
    const book = createBook(today);
    for (const date of ["2026년 제1기", "2025년 2기", "2026년 귀속"]) expect(upload(book, date, date).status).toBe("failed");
    expect(book.answers.vatPrepaid).toBeNull();
    expect(upload(book, "2026년 제2기", "notice").applied).toMatchObject({ year: 2026, half: 2, amount: 123400 });
    expect(upload(book, "2026년 제2기", "second").status).toBe("failed");
    selectPeriod(book, { year: 2025, half: 2 });
    book.answers.vatPrepaid = 999;
    removeDoc(book, "notice");
    expect(book.answers.vatPrepaid).toBe(999);
    selectPeriod(book, { year: 2026, half: 2 });
    expect(book.answers.vatPrepaid).toBeNull();
  });
  it("원본과 같은 금액이라도 나중에 직접 입력한 답은 보존한다", () => {
    const book = createBook(today);
    upload(book, "2026년 제2기", "notice");
    changeAnswers(book, { vatPrepaid: 123400 });
    removeDoc(book, "notice");
    expect(book.answers.vatPrepaid).toBe(123400);
  });
  it("가맹점 선택이 과거 거래와 나중에 올린 타 연도 증빙에 전파되지 않는다", () => {
    const book = createBook(today);
    const meal = { ...purchase, merchant: "예시식당", evidence: "card" as const };
    book.entries.push(...entriesFromTable(book, [meal, { ...meal, date: "2025-12-31" }], "a"));
    patchEntry(book, book.entries[0]!.id, { account: "entertain", use: "business" });
    book.entries.push(...entriesFromTable(book, [{ ...meal, date: "2025-12-01" }], "b"));
    expect(book.entries.map(e => e.use)).toEqual(["business", "ask", "ask"]);
    expect(calculateIncome(book, 2025).expenseTotal).toBe(0);
  });
  it("합계가 같은 두 원본의 세액 충돌을 1건으로 연결하고 보류한다", () => {
    const book = createBook(today);
    addEntries(book, entriesFromTable(book, [purchase], "a"));
    addEntries(book, entriesFromTable(book, [{ ...purchase, supply: 85000, vat: 3000 }], "b"));
    expect(book.entries).toMatchObject([{ docIds: ["a", "b"], check: expect.stringMatching(/원본마다/) }]);
    expect(calculateVat(book, { year: 2026, half: 1 }).inputVat).toBe(0);
    expect(calculateIncome(book).expenseTotal).toBe(0);
    const forms = businessForms(book);
    expect(forms.find(f => f.id === "vat")!.missing.some(m => m.key === "ocr")).toBe(false);
    expect(forms.find(f => f.id === "income")!.missing.some(m => m.key === "ocr")).toBe(true);
  });
});
