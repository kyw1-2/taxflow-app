import { describe, expect, it } from "vitest";
import {
  calculatePersonal, createPersonalBook, extractDocument, ingestPersonal, ingestPersonalTable, itemStatus, selectPersonalYear,
  type DeductCategory, type PayMethod, type PersonalBook, type TableRow,
} from "../index";

function employee(gross: number, year = 2025) {
  const book = createPersonalBook(`${year}-12-31`);
  Object.assign(book.answers, { gross, withheld: 0, noHouse: true });
  return book;
}

function mixed(gross = 15_000_000) {
  const book = employee(gross);
  Object.assign(book.answers, { freelanceCode: "940926", bigFreelance: false });
  book.pays.push({ id: "p", docIds: [], kind: "freelance", date: "2025-07-20", payer: "예시", gross: 25_000_000,
    tax: 750_000, pension: 0, health: 0, employment: 0 });
  return book;
}

function spend(book: PersonalBook, category: DeductCategory, amount: number, pay: PayMethod | null = null) {
  book.items.push({ id: String(book.items.length), docIds: [], date: `${book.year}-12-31`, category, pay, amount,
    source: "manual", name: "예시", reason: "" });
}

describe("소득세법 제61조: 근로소득분 한도와 총세액 한도", () => {
  it("근로·인적용역 합산 시 네 공제의 합계만 안분세액으로 제한한다", () => {
    const book = mixed();
    spend(book, "insurance", 1_000_000);
    spend(book, "medicalSelf", 1_450_000);
    spend(book, "educationSelf", 2_000_000);
    spend(book, "rent", 1_000_000);
    // 975,000 × 75 / 164 = 445,884.14… ; 근로소득세액공제는 이 공동한도 밖이다.
    expect(calculatePersonal(book)).toMatchObject({
      wageIncome: 7_500_000, freelanceIncome: 8_900_000, income: 16_400_000, base: 14_900_000,
      tax: 975_000, wageTax: 445_884, credits: { wage: 245_236, insurance: 120_000, medical: 150_000,
        education: 175_884, rent: 0, standard: 0, efile: 10_000 },
      bases: { medical: 1_000_000, education: 2_000_000, rent: 1_000_000 }, finalTax: 273_880, refund: 476_120,
    });
  });

  it("월세만 있어도 근로소득분 상한이 있고 표준세액공제와 다시 비교한다", () => {
    const book = mixed();
    spend(book, "rent", 10_000_000);
    expect(calculatePersonal(book).credits.rent).toBe(445_884);
    book.answers.gross = 1_000_000;
    expect(calculatePersonal(book).credits).toMatchObject({ rent: 0, standard: 130_000 });
  });

  it("청년 감면 90% 후 근로소득세액공제 10%에서 1원이 사라지지 않는다", () => {
    const book = employee(30_000_000);
    book.answers.smallCompany = "youth";
    expect(calculatePersonal(book)).toMatchObject({ tax: 1_552_500, reduction: 1_397_250, finalTax: 0,
      credits: { wage: 74_000, standard: 81_250 } });
  });

  it("청약·카드로 사업소득까지 깎지 않는다", () => {
    const book = mixed(5_000_000);
    spend(book, "housingSavings", 3_000_000);
    spend(book, "usage", 20_000_000, "debit");
    expect(calculatePersonal(book)).toMatchObject({ wageIncome: 1_500_000,
      deductions: { housing: 1_200_000, card: 300_000, total: 3_000_000 }, base: 7_400_000 });
  });

  it("전체 한도가 부족하면 보험료·의료비가 아니라 연금계좌 미공제로 배분한다", () => {
    const book = employee(25_000_000);
    spend(book, "insurance", 1_000_000);
    spend(book, "medicalSelf", 1_750_000);
    spend(book, "pensionSavings", 6_000_000);
    // 1,450만원 × 15% - 126만원 = 915,000원. 근로 503,250, 보험 120,000, 의료 150,000.
    expect(calculatePersonal(book)).toMatchObject({ tax: 915_000, finalTax: 0,
      credits: { wage: 503_250, insurance: 120_000, medical: 150_000, pension: 141_750 } });
  });

  it("기부금 이월 검토에 앞서 제61조 제2항의 별도 한도를 적용한다", () => {
    const book = employee(25_000_000);
    spend(book, "donation", 1_000_000);
    spend(book, "pensionSavings", 6_000_000);
    expect(calculatePersonal(book).credits).toMatchObject({ donation: 15_000, pension: 396_750 });
  });
});

const row = (date: string): TableRow => ({ merchant: "예시수영장", date, hint: "", evidence: "card", direction: "purchase",
  supply: 100_000, vat: 10_000, total: 110_000 });

describe("조특법 제20617호 부칙과 증빙 검토", () => {
  it("회사명과 번호는 함께 연도별로 보존하고, 다른 회사 번호를 섞지 않는다", () => {
    const book = employee(60_000_000);
    Object.assign(book.person, { name: "예시", company: "가상회사", companyNo: "" });
    const found = extractDocument([["2025년 11월 급여명세서", "지급합계 3,000,000"]]);
    ingestPersonal(book, { ...found, pay: { ...found.pay!, payer: "다른 회사", payerNo: "000-00-00000" } }, "d", "2025-12-31");
    selectPersonalYear(book, 2026);
    expect(book.person).toMatchObject({ name: "예시", company: "", companyNo: "" });
    book.person.company = "새 회사";
    selectPersonalYear(book, 2025);
    expect(book.person).toMatchObject({ company: "가상회사", companyNo: "" });
  });

  it("여러 해에 혼인공제를 선택하면 보류하고 정정한 후에만 반영한다", () => {
    const book = employee(60_000_000);
    book.answers.married = true;
    selectPersonalYear(book, 2026);
    Object.assign(book.answers, { gross: 60_000_000, married: true });
    expect(calculatePersonal(book).credits.marriage).toBe(0);
    expect(calculatePersonal(book).reviewReasons.join()).toContain("혼인공제 보류");
    book.answers.married = false;
    selectPersonalYear(book, 2025);
    expect(calculatePersonal(book).credits.marriage).toBe(500_000);
  });

  it.each([[2023, 0], [2024, 500_000], [2026, 500_000], [2027, 0]])("혼인신고 귀속 %i년", (year, amount) => {
    const book = employee(60_000_000, year);
    book.answers.married = true;
    const result = calculatePersonal(book);
    expect(result.credits.marriage).toBe(amount);
    expect(result.reviewReasons.some((r) => r.includes("생애 1회"))).toBe(amount !== 0);
  });

  it("체육시설은 상호로 우대하지 않고, 7월 1일 전·후를 합치지 않는다", () => {
    const book = employee(40_000_000);
    spend(book, "usage", 10_000_000, "card");
    ingestPersonalTable(book, { title: "", rows: [row("2025-06-30"), row("2025-07-01")], skipped: 0, unsure: false }, "table");
    const [, before, after] = book.items;
    expect(calculatePersonal(book).card.deduction).toBe(33_000);
    expect(calculatePersonal(book).reviewReasons.join()).toContain("지정 수영장");
    before!.category = "culture";
    expect(itemStatus(before!, book).ok).toBe(false);
    before!.category = "usage";
    after!.category = "culture";
    expect(calculatePersonal(book).card.deduction).toBe(49_500);
  });

  it("고소득 근로자의 문화체육 체크카드는 일반 직불 공제율로 유지한다", () => {
    const book = employee(80_000_000);
    spend(book, "usage", 20_000_000, "card");
    spend(book, "culture", 1_000_000, "debit");
    expect(calculatePersonal(book).card.deduction).toBe(300_000);
  });

  it("오인식 행이 섞인 표는 일부 합계도 장부에 반영하지 않는다", () => {
    const book = employee(40_000_000);
    const rows = [row("2025-06-30"), { ...row("2025-07-01"), check: "합계 오류" }];
    const result = ingestPersonalTable(book, { title: "", rows, skipped: 0, unsure: false }, "t");
    expect(result.doc.status).toBe("failed");
    expect(result.doc.message).toContain("합계 오류");
    expect(book.items).toHaveLength(0);
  });

  it("귀속 불명·검토 대기 간소화 자료가 같은 항목의 기존 합계를 대체하지 못한다", () => {
    const book = employee(40_000_000);
    const doc = extractDocument([["2025년 귀속 연말정산 간소화 [보장성보험]", "인별합계금액 900000"]]);
    const ingest = (found: typeof doc) => ingestPersonal(book, found, "d", "2025-12-31").doc.status;
    expect(ingest(doc)).toBe("done");
    expect(ingest({ ...doc, taxYear: undefined })).toBe("failed");
    expect(ingest({ ...doc, check: "원본 확인 필요" })).toBe("failed");
    expect(book.items).toHaveLength(1);
    expect(book.items[0]!.amount).toBe(900_000);
  });
});
