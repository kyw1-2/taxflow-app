import { describe, expect, it } from "vitest";
import {
  addEntries, businessForms, calculateIncome, calculatePersonal, calculateVat, cardDeduction, cardIssueRule,
  childCredit, childCutoff, createBook, createPersonalBook, entriesFromTable, extractDocument, incomeDue,
  ingestExtraction, ingestPersonal, removePersonalDoc, itemStatus, parseTable, patchEntry, personalForms, selectPeriod, selectPersonalYear,
  vatDue, vatStatus, yellowUmbrellaCap, type Book, type PersonalBook, type TableRow,
} from "../index";

const today = "2026-12-29";
const read = (book: PersonalBook, lines: string[], id = "d") =>
  ingestPersonal(book, extractDocument([lines]), id, today);
const sale = (book: Book, date: string, supply: number, vat: number, direction: TableRow["direction"] = "sale") => {
  const row: TableRow = { date, merchant: "다이소", hint: "", direction, evidence: "card", supply, vat, total: supply + vat };
  addEntries(book, entriesFromTable(book, [row], date));
};

describe("귀속연도와 한도", () => {
  it("자녀세액공제와 출생 기준의 경과 규정을 적용한다", () => {
    expect([2023, 2024, 2025, 2026].map((year) => childCredit(3, year))).toEqual([600000, 650000, 950000, 950000]);
    expect([2024, 2025, 2026, 2029, 2030].map(childCutoff)).toEqual([2016, 2017, 2016, 2016, 2017]);
  });
  it("카드공제 자녀 가산은 2026년부터 적용한다", () => {
    const usage = { card: 60_000_000, debit: 0, cash: 0, culture: 0, market: 0, transit: 0 };
    expect(cardDeduction(usage, 70_000_000, 2, 2025).deduction).toBe(3_000_000);
    expect(cardDeduction(usage, 70_000_000, 2, 2026).deduction).toBe(4_000_000);
    expect(cardDeduction(usage, 70_000_001, 1, 2026).deduction).toBe(2_750_000);
  });
  it("노란우산 한도 구간을 반영한다", () => {
    expect(yellowUmbrellaCap(40_000_000, 2024)).toBe(5_000_000);
    expect([40_000_000, 40_000_001, 60_000_001, 100_000_001].map((n) => yellowUmbrellaCap(n, 2026)))
      .toEqual([6_000_000, 5_000_000, 4_000_000, 2_000_000]);
  });
  it("고향사랑기부금의 10만~20만원 구간 및 상한을 구분한다", () => {
    const credit = (year: number, amount: number) => {
      const book = createPersonalBook(`${year}-12-31`);
      book.answers.gross = 100_000_000;
      book.items.push({ id: "x", docIds: [], category: "hometown", pay: null, date: `${year}-11-01`, name: "", amount, source: "manual", reason: "" });
      return calculatePersonal(book).credits.hometown;
    };
    expect(credit(2025, 200_000)).toBe(105_909);
    expect(credit(2026, 200_000)).toBe(130_909);
    expect(credit(2026, 25_000_000)).toBe(3_100_909);
  });
  it("주말과 신고기한 연장을 반영한다", () => {
    expect(incomeDue(2025)).toBe("2026-06-01");
    expect(vatDue({ year: 2026, half: 1 })).toBe("2026-07-27");
    expect(vatDue({ year: 2024, half: 2 })).toBe("2025-01-31");
  });
  it("연도 전환 시 신고 자료, 직접 답한 금액을 섞지 않는다", () => {
    const book = createPersonalBook(today);
    book.answers.gross = 50_000_000;
    read(book, ["2025년 귀속 근로소득 원천징수영수증", "총급여 40,000,000", "결정세액 800,000 80,000", "기납부세액 1,000,000 100,000"]);
    read(book, ["거주자의 사업소득 원천징수영수증", "2025 07 1,000,000 3 30,000 3,000 33,000"], "f");
    expect(calculatePersonal(book)).toMatchObject({ gross: 50_000_000, freelance: 0, withheld: 0 });
    selectPersonalYear(book, 2025);
    expect(calculatePersonal(book)).toMatchObject({ gross: 40_000_000, freelance: 1_000_000, withheld: 830_000 });
    book.pays = book.pays.filter((pay) => pay.kind !== "freelance");
    expect(calculatePersonal(book).withheld).toBe(1_000_000);
    selectPersonalYear(book, 2026);
    expect(book.answers.gross).toBe(50_000_000);
  });
  it("업로드한 계약서만으로 무주택으로 간주하지 않는다", () => {
    const book = createPersonalBook(today);
    read(book, ["임대차계약서", "합계 600,000"]);
    expect(book.answers.noHouse).toBeNull();
  });
  it("간소화 PDF는 같은 연도, 같은 항목만 갱신한다", () => {
    const book = createPersonalBook(today);
    const put = (year: number, name: string, amount: number) => read(book, [`${year}년 귀속 연말정산 간소화 [${name}]`, `인별합계금액 ${amount}`], name);
    put(2026, "보장성보험", 900000);
    put(2026, "신용카드", 300000);
    put(2026, "보장성보험", 400000);
    put(2025, "보장성보험", 600000);
    read(book, ["신용카드", "다비치안경", "2026-11-01", "합계 100,000"]);
    const r = calculatePersonal(book);
    expect(r.sums).toMatchObject({ insurance: 400000, glasses: 100000 });
    expect(r.card.total).toBe(300000);
    selectPersonalYear(book, 2025);
    expect(calculatePersonal(book).sums.insurance).toBe(600000);
  });
});

describe("사업자 신고", () => {
  it("상반기 실제 공제액만 연간 한도에서 뺀다", () => {
    const book = createBook(today);
    book.answers.consumerFacing = true;
    sale(book, "2026-05-01", 800_000_000, 80_000_000);
    sale(book, "2026-05-02", 799_950_000, 79_995_000, "purchase");
    sale(book, "2026-12-01", 10_000_000, 1_000_000);
    expect(calculateVat(book).lines["20"]!.vat).toBe(143000);
    expect(book.period.half).toBe(2);
    expect(cardIssueRule(2027)).toEqual({ rate: 0.013, cap: 10_000_000 });
  });
  it("직전 연도 공급가액이 10억원을 초과하면 카드 공제를 하지 않는다", () => {
    const book = createBook(today);
    book.answers.consumerFacing = true;
    sale(book, "2025-09-01", 1_000_000_001, 100_000_000);
    sale(book, "2026-09-01", 10_000_000, 1_000_000);
    expect(calculateVat(book).lines["20"]!.vat).toBe(0);
  });
  it("전자신고하지 않을 때, 공제 대상이 아닌 매출을 구분한다", () => {
    const book = createBook(today);
    book.answers.selfFiling = false;
    book.answers.consumerFacing = true;
    sale(book, "2026-09-01", 60_000_000, 6_000_000);
    sale(book, "2026-09-02", 10_000_000, 0);
    expect(calculateVat(book).lines["21"]!.vat).toBe(858_000);
    expect(calculateIncome(book).credits.efile).toBe(0);
  });
  it("예정고지는 반기별, 예납 소득세는 연도별로 저장한다", () => {
    const book = createBook(today);
    book.answers.vatPrepaid = 123000;
    book.answers.incomePrepaid = 500000;
    selectPeriod(book, { year: 2026, half: 1 });
    expect(book.answers).toMatchObject({ vatPrepaid: null, incomePrepaid: 500000 });
    selectPeriod(book, { year: 2025, half: 2 });
    expect(book.answers.incomePrepaid).toBeNull();
    selectPeriod(book, { year: 2026, half: 2 });
    expect(book.answers).toMatchObject({ vatPrepaid: 123000, incomePrepaid: 500000 });
  });
});

describe("문자 인식과 검토", () => {
  it("자릿수 구분 기호, 전각 숫자와 한 줄에 붙은 필드를 읽는다", () => {
    const r = extractDocument([["신용카드", "공급가액 １０，０００ 부 가 세 １，０００ 합계 １１，０００ 승인번호 87654321"]]);
    expect(r).toMatchObject({ total: 11000, supply: 10000, vat: 1000 });
    expect(r.check).toBeUndefined();
  });
  it("승인번호와 날짜만 있는 영수증은 금액이 0이다", () => {
    expect(extractDocument([["카드매출전표", "20261101", "승인번호 87654320"]]).total).toBe(0);
  });
  it("취소영수증은 매입으로 잡지 않는다", () => {
    const r = extractDocument([["카드매출전표", "승인 취소", "승인금액 30,000"]]);
    expect(ingestExtraction(createBook(today), r, "d", today).doc.status).toBe("failed");
  });
  it("급여명세서 제목의 연월을 사용하고 월별 급여를 병합하지 않는다", () => {
    const book = createPersonalBook(today);
    for (const month of [2, 3]) read(book, [`2026년 ${month}월 급여명세서`, "지급합계 3,000,000"], String(month));
    expect(calculatePersonal(book).payMonths).toBe(2);
  });
  it("날짜 없는 개인 지출은 확인 전까지 제외한다", () => {
    const book = createPersonalBook(today);
    read(book, ["신용카드", "튼튼치과", "합계 100,000"]);
    expect(itemStatus(book.items[0]!, book).ok).toBe(false);
    expect(personalForms(book)[0]!.missing.some((m) => m.key === "ocr")).toBe(true);
  });
  it("금액이 불일치한 거래를 분류만 해도 검토 대기 상태를 유지한다", () => {
    const book = createBook(today);
    const doc = extractDocument([["신용카드", "다이소", "2026-12-10", "공급가액 10,000", "부가세 1,000", "합계 12,000"]]);
    const first = ingestExtraction(book, doc, "d", today);
    expect(first.doc.status).toBe("check");
    const entry = first.entries[0]!;
    patchEntry(book, entry.id, { use: "business" });
    expect(vatStatus(entry, book).ok).toBe(false);
    expect(calculateIncome(book).expenseTotal).toBe(0);
    expect(calculateVat(book).inputVat).toBe(0);
    expect(businessForms(book)[0]!.missing.some((m) => m.key === "ocr")).toBe(true);
    patchEntry(book, entry.id, { confirm: true, supply: 10000, vat: 1000 });
    expect(calculateIncome(book).expenseTotal).toBe(10000);
    expect(calculateVat(book).inputVat).toBe(1000);
  });
  it("합계가 불일치하는 표와 매출세액이 없는 표는 검토를 요구한다", () => {
    const table = parseTable([["이용일자","공급가액","세액","합계"],["2026-11-01","1000","100","1200"],["2026-11-02","1000","","1000"]], "매출.csv")!;
    expect(table.rows.every((row) => row.check)).toBe(true);
  });
});

it("이직한 해에는 올린 순서와 상관없이 나중까지 다닌 회사를 공제신고서에 적는다", () => {
  const slip = (company: string, from: string, to: string, gross: string) => ["2026년 귀속 근로소득 원천징수영수증", `법인명(상호) ${company}`,
    `근무기간 ${from} ~ ${to}`, `총급여 ${gross}`, "결정세액 100,000 10,000", "기납부세액 200,000 20,000"];
  const past = slip("합성첫회사", "2026.01.01", "2026.06.30", "24,000,000"), now = slip("합성둘회사", "2026.07.01", "2026.12.31", "16,000,000");
  for (const files of [[past, now], [now, past]]) {
    const book = createPersonalBook("2026-12-30");
    book.year = 2026;
    files.forEach((lines, i) => read(book, lines, `f${i}`));
    expect(book.pays).toHaveLength(2);
    expect(book.person.company).toBe("합성둘회사");
  }
  const typed = createPersonalBook("2026-12-30");
  typed.year = 2026;
  typed.person.company = "직접 적은 회사";
  read(typed, past, "a"); read(typed, now, "b");
  expect(typed.person.company).toBe("직접 적은 회사");
  const edited = createPersonalBook(today);
  read(edited, past, "옛것");
  edited.person.companyNo = "직접 고친 번호";
  read(edited, now, "새것");
  expect.soft(edited.person.companyNo).toBe("직접 고친 번호");
  const deleted = createPersonalBook(today);
  read(deleted, past, "옛것");
  read(deleted, now, "새것");
  selectPersonalYear(deleted, 2025);
  removePersonalDoc(deleted, "새것");
  selectPersonalYear(deleted, 2026);
  expect.soft(deleted.person.company).toBe("합성첫회사");
  removePersonalDoc(deleted, "옛것");
  expect(deleted.person.company).toBe("");
});
