import { describe, expect, it } from "vitest";
import {
  type Book, type Entry, addEntries, calculateVat, createBook, entriesFromTable, parseTable, selectPeriod,
} from "../index";

function shop(year = 2026) {
  const book = createBook(`${year}-12-31`);
  book.answers.consumerFacing = true;
  return book;
}

function sale(book: Book, date: string, supply = 1_000_000, overrides: Partial<Entry> = {}) {
  const vat = Math.floor(supply / 10);
  const entry: Entry = {
    id: String(book.entries.length), docIds: [], date, merchant: "예시상점", direction: "sale", evidence: "card",
    account: "sales", use: "business", reason: "매출", supply, vat, total: supply + vat, ...overrides,
  };
  book.entries.push(entry);
  return entry;
}

describe("부가가치세법 제46조 발행공제", () => {
  it("소비자 소득공제용 영수증은 판매자가 발행하면 (3)·(20), 매입자는 공제 제외", () => {
    const book = shop();
    book.profile.openDate = "2026-07-01";
    for (const side of ["매출", "매입"]) {
      const table = parseTable([
        ["거래일자", "가맹점명", "공급가액", "부가세", "거래금액", "발급용도"],
        ["2026-07-01", "다이소", 1_000_000, 100_000, 1_100_000, "소득공제"],
      ], `현금영수증 ${side}.csv`)!;
      addEntries(book, entriesFromTable(book, table.rows, side));
    }
    const result = calculateVat(book);
    expect(result.lines["3"]).toEqual({ count: 1, supply: 1_000_000, vat: 100_000 });
    expect(result.lines["4"]!.count).toBe(0);
    expect(result.lines["20"]).toMatchObject({ supply: 1_100_000, vat: 14_300 });
    expect(result).toMatchObject({ inputVat: 0, payable: 80_700, review: [] });
  });

  it("신고서 (3) 과세표준 합계에 10%를 곱해 개별 전표의 끝수 누적을 없앤다", () => {
    const book = shop();
    sale(book, "2026-07-01", 10_005);
    sale(book, "2026-07-02", 10_005);
    expect(calculateVat(book).lines["3"]).toEqual({ count: 2, supply: 20_010, vat: 2_001 });
  });

  it.each([2025, 2026])("%i 별지21 (1)·(4)는 각 줄 합계에 세율을 곱하고 (10)은 기재 세액을 합한다", year => {
    const book = shop(year);
    book.answers.selfFiling = false;
    for (const day of [10, 11]) {
      const date = `${year}-08-${day}`;
      sale(book, date, 10_005, { evidence: "tax_invoice" });
      sale(book, date, 10_005, { evidence: "etc" });
      sale(book, date, 10_005, { evidence: "tax_invoice", direction: "purchase", account: "goods" });
    }
    const r = calculateVat(book);
    expect(r.lines["1"]!.vat).toBe(2_001);
    expect(r.lines["4"]!.vat).toBe(2_001);
    expect(r).toMatchObject({ outputVat: 4_002, inputVat: 2_000, payable: 2_002 });
  });

  it("직전 연도의 면세 계산서는 제외하되 영세율 세금계산서는 과세공급가액에 합산한다", () => {
    const book = shop();
    sale(book, "2025-01-01", 1_000_000_000);
    const other = sale(book, "2025-12-31", 100_000, { evidence: "invoice", vat: 0, total: 100_000 });
    sale(book, "2026-07-01");
    expect(calculateVat(book).lines["20"]!.vat).toBe(14_300);
    other.evidence = "tax_invoice";
    expect(calculateVat(book).lines["20"]!.vat).toBe(0);
  });

  it("과세·면세 혼합 의심 또는 세액 0원인 전표는 전액을 공제 대상으로 단정하지 않는다", () => {
    const book = shop();
    sale(book, "2026-07-01", 2_000_000, { vat: 100_000, total: 2_100_000 });
    sale(book, "2026-07-02", 100_000, { vat: 0, total: 100_000 });
    const result = calculateVat(book);
    expect(result.lines["20"]!.vat).toBe(0);
    expect(result.review.join(" ")).toMatch(/카드 매출 공제를 아직 안 넣었어요.*면세 상품이 섞였는지/);
    expect(result.review.join(" ")).toMatch(/0원인/);
  });

  it("세액 없는 전표 한 장만으로 과세 매출이나 전자신고 환급을 만들지 않는다", () => {
    const book = shop();
    sale(book, "2026-07-02", 100_000, { vat: 0, total: 100_000 });
    const result = calculateVat(book);
    expect(result.lines["3"]!.supply).toBe(0);
    expect(result.lines["19"]!.vat).toBe(0);
    expect(result.payable).toBe(0);
    expect(result.review.join(" ")).toContain("면세");
  });

  it("직전연도 공급가액 경계에 검토 중 매출이 있으면 보류하고 확인 후 재판정한다", () => {
    const book = shop();
    sale(book, "2025-12-30", 999_990_000);
    const prior = sale(book, "2025-12-31", 10_000, { check: "원본 대조" });
    sale(book, "2026-12-31");
    expect(calculateVat(book).lines["20"]!.vat).toBe(0);
    expect(calculateVat(book).review.join(" ")).toContain("2025년 매출");
    delete prior.check;
    expect(calculateVat(book).lines["20"]!.vat).toBe(14_300);
    prior.supply++; prior.total++;
    expect(calculateVat(book).lines["20"]!.vat).toBe(0);
  });

  it("전년도 재고 증여의 시가도 공급가액 판정에 포함하고 미확정이면 보류한다", () => {
    const book = shop(2027);
    sale(book, "2026-01-01", 999_900_000);
    const goods = sale(book, "2026-05-31", 50_000, {
      direction: "purchase", account: "goods", evidence: "tax_invoice",
      gift: { date: "2026-11-30", kind: "private", ownRisk: true, market: 100_001, incomeValue: 100_001, ordinary: true, deducted: true, basis: "동일 상품 가격" },
    });
    sale(book, "2027-07-01");
    expect(calculateVat(book).lines["20"]!.vat).toBe(0);
    goods.gift!.market = 100_000;
    expect(calculateVat(book).lines["20"]!.vat).toBe(14_300);
    goods.gift!.deducted = false;
    expect(calculateVat(book).lines["20"]!.vat).toBe(0);
    expect(calculateVat(book).review.join(" ")).toContain("남에게 준 재고");
  });

  it("1기 미확정 거래로 연간 한도를 과대 추정하지 않으며 2기 계산은 원장을 변경하지 않는다", () => {
    const book = shop();
    const h1 = sale(book, "2026-06-30", 699_000_000, { check: "원본 대조" });
    sale(book, "2026-07-01");
    expect(calculateVat(book).review.join(" ")).toContain("2026년 상반기 거래 중 확인할 것");
    expect(calculateVat(book).lines["20"]!.vat).toBe(0);
    delete h1.check;
    const original = structuredClone(book);
    // 768,900,000 × 1.3% = 9,995,700 → 연간 잔액 4,300
    expect(calculateVat(book).lines["20"]!.vat).toBe(4_300);
    expect(book).toEqual(original);
  });

  it("과거 장부가 없는 기존 사업자는 공제 조건을 알린다", () => {
    const book = shop();
    sale(book, "2026-10-15");
    const result = calculateVat(book);
    expect(result.notes.join(" ")).toMatch(/2025년 매출이 10억원 이하.*2026년 상반기 신고 때/);
    book.answers.consumerFacing = null;
    expect(calculateVat(book).review.join(" ")).toContain("손님이 주로 소비자인지");
    expect(calculateVat(book).lines["20"]!.vat).toBe(0);
  });

  it.each([[2026, 14_300, 10_000_000], [2027, 14_300, 10_000_000], [2028, 11_000, 5_000_000]])(
    "%i년 12월 공급분은 이듬해 신고 여부와 무관하게 발급일의 공제율·한도를 적용한다", (year, amount, cap) => {
      const book = shop(year);
      sale(book, `${year}-12-31`);
      expect(calculateVat(book).lines["20"]!.vat).toBe(amount);
      sale(book, `${year}-12-30`, 800_000_000);
      expect(calculateVat(book).lines["20"]!.vat).toBe(cap);
    },
  );
});

describe("조세특례제한법 시행령 제36127호 부칙 제25조", () => {
  it("같은 과세기간의 개별 연장 확정신고도 2026-02-27 전후를 구분한다", () => {
    const book = shop(2025);
    sale(book, "2025-12-31");
    expect(calculateVat(book).lines["19"]!.vat).toBe(10_000);
    book.vatFilingDates = { "2025-2": "2026-02-26" };
    expect(calculateVat(book).payable).toBe(75_700);
    book.vatFilingDates["2025-2"] = "2026-02-27";
    expect(calculateVat(book)).toMatchObject({ payable: 80_700, filingDate: "2026-02-27" });
    expect(calculateVat(book).review.join(" ")).toContain("기한을 연장받았을 때만");
    selectPeriod(book, { year: 2025, half: 1 });
    expect(calculateVat(book).filingDate).toBe("2025-07-25");
    expect(calculateVat(book).lines["19"]!.vat).toBe(0);
    selectPeriod(book, { year: 2025, half: 2 });
    expect(calculateVat(book).lines["19"]!.vat).toBe(5_000);
    book.answers.selfFiling = false;
    expect(calculateVat(book).lines["19"]!.vat).toBe(0);
  });

  it.each(["2025-12-31", "2026-02-29", "2026-3-1"])("유효하지 않은 신고일 %s에는 전자신고 공제를 보류한다", date => {
    const book = shop(2025);
    sale(book, "2025-12-31");
    book.vatFilingDates = { "2025-2": date };
    expect(calculateVat(book).lines["19"]!.vat).toBe(0);
    expect(calculateVat(book).review.join(" ")).toContain("신고일을 과세기간이 끝난 뒤로");
  });
});
