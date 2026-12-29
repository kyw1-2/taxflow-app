import { describe, expect, it } from "vitest";
import {
  calculateIncome, calculatePersonal, calculateVat, createBook, createPersonalBook,
  extractDocument, ingestExtraction, ingestPersonal, parseDate, parseTable, parseWon,
} from "../index";

const today = "2026-12-29";
const receipt = (...lines: string[]) => extractDocument([["신용카드", "다이소", ...lines]]);

describe("원본 대조: 날짜와 금액", () => {
  it("날짜로 보이는 승인번호·출력일을 거래일로 쓰지 않는다", () => {
    const found = receipt("승인번호 20260101", "출력일 2026-01-04", "거래일 2025-02-29", "합계 10,000");
    expect(found.date).toBeNull();
    expect(ingestExtraction(createBook(today), found, "a", today).doc.status).toBe("check");
    expect(receipt("출력일 2026-01-04", "거래일 2025-12-31", "합계 10,000").date).toBe("2025-12-31");
  });

  it("경계가 다른 거래일·승인일은 검토하고, 같은 날의 반복은 허용한다", () => {
    expect(receipt("거래일 2026-06-30", "승인일 2026-07-01").date).toBeNull();
    expect(receipt("거래일 2024-02-29", "승인일 20240229").date).toBe("2024-02-29");
  });

  it("사업자등록증에서 읽지 못한 과세유형과 잘못된 개업일을 덮어쓰지 않는다", () => {
    const found = extractDocument([["사업자등록증", "개업연월일 2025-02-29", "성명 예시 생년월일 1999-02-29"]]);
    expect(found.registration).toBeDefined();
    for (const key of ["taxpayer", "openDate", "birth"]) expect(found.registration).not.toHaveProperty(key);
  });

  it("1원 차이도 매입세액·필요경비에서 제외하고 불명확한 합계는 금액으로 확정하지 않는다", () => {
    const book = createBook(today);
    const doc = receipt("거래일 2026-12-01", "공급가액 10,000", "부가세 1,000", "합계 11,001");
    expect(ingestExtraction(book, doc, "a", today).doc.status).toBe("check");
    expect(calculateVat(book).inputVat).toBe(0);
    expect(calculateIncome(book).expenseTotal).toBe(0);
    for (const amount of ["11OO0", "1,10", "11 000", "(11,000)"]) expect(receipt(`합계 ${amount}`).check).toBeTruthy();
    expect(receipt("합계 12,000", "승인금액 11,000").check).toBeTruthy();
    expect(receipt("합계 11,000", "승인금액 11,000").check).toBeUndefined();
  });

  it("표 셀에서 잘못된 금액·기간·시각과 안전 정수 밖의 수를 거부한다", () => {
    for (const amount of ["1O0", "1,00", "1.000", "12 34", "12.40", 1.5, 2 ** 53, "1만원"]) expect(parseWon(amount)).toBeNull();
    expect(parseWon("￦１２，３４５원")).toBe(12345);
    expect(parseWon("△1,100")).toBe(-1100);
    for (const date of ["2025-12-31~2026-01-01", "20260101-12345678", "2026-06-30 24:00"]) expect(parseDate(date)).toBeNull();
    expect(parseDate("2026-06-30 23:59:59")).toBe("2026-06-30");
  });

  it("중복 열·오염된 셀·합산 차이는 보류하고 복원 불가 행은 센다", () => {
    const table = parseTable([
      ["거래일", "승인일", "합계", "공급가액", "세액"],
      ["2025-12-31", "2026-01-01", 11000, 10000, 1000],
      ["2026-01-02", "", "11,00O", 10000, 1000],
      ["2026-01-03", "", 11001, 10000, 1000],
      ["2026-01-04", "", "미확인", "", ""],
      ["2026-01-05", "2026-01-05", 11000, 10000, 1000],
    ], "카드사용내역.csv")!;
    expect(table.skipped).toBe(1);
    expect(table.rows.map((r) => !!r.check)).toEqual([true, true, true, false]);
  });
});

describe("귀속기간과 소득·공제 자료", () => {
  it("부가세 예정고지의 명시적 과세기간만 채택한다", () => {
    const notice = (period: string) => extractDocument([["부가가치세 예정고지", period, "고지세액 123,400", "납부기한 2026-10-26"]]);
    expect(notice("과세기간 2025년 제1기")).toMatchObject({ taxYear: 2025, taxHalf: 1, amount: 123400 });
    expect(notice("2026년 하반기")).toMatchObject({ taxYear: 2026, taxHalf: 2 });
    for (const text of ["2026년 귀속", "", "2026년 1기 · 2026년 2기", "2025년 귀속 2026년 제2기"]) {
      expect(notice(text).taxHalf).toBeUndefined();
      expect(notice(text).check).toBeTruthy();
    }
  });

  it("뒤섞인 귀속연도와 불일치한 간소화 자료는 기존 정상 합계를 교체하지 않는다", () => {
    const book = createPersonalBook(today);
    const page = (year: string) => [`${year} 연말정산 간소화 [보장성보험]`, "인별합계금액 200,000"];
    const valid = page("2026년 귀속");
    ingestPersonal(book, extractDocument([valid]), "v", today);
    for (const pages of [[valid, page("2025년 귀속")], [page("")], [valid, page("")], [
      ["2026년 귀속 연말정산 간소화 [신용카드]", "일반 100,000", "대중교통 20,000", "인별합계금액 119,999"],
    ]]) {
      const rejected = extractDocument(pages);
      expect(rejected.check).toBeTruthy();
      expect(ingestPersonal(book, rejected, "x", today).doc.status).not.toBe("done");
    }
    expect(book.items).toHaveLength(1);
    expect(book.items[0]).toMatchObject({ amount: 200000, docIds: ["v"] });
  });

  it("월 급여명세서의 총액·실수령액·공제합계와 귀속이 맞지 않으면 연환산하지 않는다", () => {
    const book = createPersonalBook(today);
    for (const detail of ["실지급액 900,001", "2025년 귀속", "국민연금 100,001", "지급일 2026-01-32", "소득세 5O,000"]) {
      const found = extractDocument([["2026년 1월 급여명세서", "지급합계 1,000,000", "공제합계 100,000", detail]]);
      expect(ingestPersonal(book, found, detail, today).doc.status).toBe("check");
    }
    expect(calculatePersonal(book).gross).toBe(0);
  });
});
