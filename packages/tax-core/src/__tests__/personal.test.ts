import { describe, expect, it } from "vitest";
import {
  calculatePersonal, cardDeduction, classifyPersonal, createDemoPersonal, createPersonalBook, extractDocument, ingestPersonal, ingestPersonalTable, itemStatus, personalForms, personalQuestions,
  personalSavings, removePersonalDoc, simpleExpense, wageCredit, wageDeduction, type PersonalBook,
} from "../index";

const TODAY = "2026-12-10";
const read = (book: PersonalBook, lines: string[], id = "d") => ingestPersonal(book, extractDocument([lines]), id, TODAY);

describe("근로소득 계산식", () => {
  it("근로소득공제 구간", () => {
    expect(wageDeduction(5_000_000)).toBe(3_500_000);
    expect(wageDeduction(15_000_000)).toBe(7_500_000);
    expect(wageDeduction(45_000_000)).toBe(12_000_000);
    expect(wageDeduction(100_000_000)).toBe(14_750_000);
    expect(wageDeduction(1_000_000_000)).toBe(20_000_000);
  });
  it("근로소득세액공제와 한도", () => {
    expect(wageCredit(1_000_000, 30_000_000)).toBe(550_000);
    expect(wageCredit(5_000_000, 30_000_000)).toBe(740_000);
    expect(wageCredit(5_000_000, 50_000_000)).toBe(660_000);
    expect(wageCredit(9_000_000, 80_000_000)).toBe(500_000);
  });
  it("국세청 안내서의 카드공제 예시와 같다", () => {
    // 총급여 6,800만, 신용카드 3,000만+대중교통 200만, 현금 500만+전통시장 300만, 직불 200만+문화체육 100만
    const usage = { card: 30_000_000, debit: 2_000_000, cash: 5_000_000, culture: 1_000_000, market: 3_000_000, transit: 2_000_000 };
    expect(cardDeduction(usage, 68_000_000, 0).deduction).toBe(5_300_000);
    expect(cardDeduction(usage, 68_000_000, 1).deduction).toBe(5_800_000);
    expect(cardDeduction(usage, 68_000_000, 2).deduction).toBe(6_300_000);
  });
  it("25%를 못 넘기면 공제가 없다", () => {
    expect(cardDeduction({ card: 9_000_000, debit: 0, cash: 0, culture: 0, market: 0, transit: 0 }, 40_000_000, 0).deduction).toBe(0);
  });
});

describe("직장인", () => {
  it("급여명세서 몇 장으로 1년을 어림한다", () => {
    const book = createPersonalBook(TODAY);
    for (const month of ["01", "02", "03"]) {
      read(book, [`급여명세서`, "회사명 예시상사", `지급일 2026-${month}-25`, "지급합계 3,000,000", "소득세 74,350", "국민연금 135,000"], month);
    }
    const r = calculatePersonal(book);
    expect(r).toMatchObject({ gross: 36_000_000, payMonths: 3, withheld: 892_200, filing: "year_end" });
    expect(book.answers.job).toBe("employee");
  });
  it("병원·안경·교복은 공제 종류로, 통신비는 공제 제외로", () => {
    expect(classifyPersonal("튼튼치과의원", "card")).toMatchObject({ category: "medicalSelf", pay: "card" });
    expect(classifyPersonal("다비치안경", "card").category).toBe("glasses");
    expect(classifyPersonal("SK텔레콤", "card").category).toBe("none");
    expect(classifyPersonal("동네식당", "card", true)).toMatchObject({ category: "usage", pay: "debit" });
    expect(classifyPersonal("동네식당", "simple_receipt").category).toBe("none");
  });
  it("간소화 자료가 있으면 겹치는 영수증은 빼고 안경만 더한다", () => {
    const book = createDemoPersonal(TODAY);
    read(book, ["신용카드 매출전표", "튼튼치과의원", "거래일시 2026-07-01", "합계 50,000"], "a");
    read(book, ["신용카드 매출전표", "다비치안경", "거래일시 2026-07-02", "합계 300,000"], "b");
    const [dent, glasses] = book.items.slice(-2);
    expect(itemStatus(dent!, book).ok).toBe(false);
    expect(itemStatus(glasses!, book).ok).toBe(true);
  });
  it("표준세액공제가 나으면 자동으로 고른다", () => {
    const book = createPersonalBook(TODAY);
    book.answers.gross = 60_000_000;
    book.answers.withheld = 0;
    expect(calculatePersonal(book).credits.standard).toBe(130_000);
  });
  it("중소기업 청년 감면은 200만원까지", () => {
    const book = createPersonalBook(TODAY);
    book.answers.gross = 60_000_000;
    const before = calculatePersonal(book).finalTax;
    book.answers.smallCompany = "youth";
    const after = calculatePersonal(book);
    expect(after.reduction).toBe(2_000_000);
    expect(after.finalTax).toBeLessThan(before);
  });
  it("추천 금액은 실제로 줄어드는 세금이고, 연말이 지나면 넣을 수 없는 건 권하지 않는다", () => {
    const book = createDemoPersonal(TODAY);
    const list = personalSavings(book, TODAY);
    expect(list.map((item) => item.id)).toEqual(expect.arrayContaining(["pension", "hometown", "small-company", "rent"]));
    const before = calculatePersonal(book).finalTax;
    book.items.push({ id: "x", docIds: [], category: "retirementPension", pay: null, date: "2026-12-20", name: "", amount: 7_800_000, source: "manual", reason: "" });
    expect(before - calculatePersonal(book).finalTax).toBe(list.find((item) => item.id === "pension")!.amount);
    const late = personalSavings(createDemoPersonal("2027-01-20"), "2027-01-20").map((item) => item.id);
    expect(late).not.toContain("pension");
    expect(late).not.toContain("hometown");
  });
  it("체크카드로 바꾸라는 말은 쓸 날이 남았을 때만 한다", () => {
    const ids = (today: string) => personalSavings(createDemoPersonal(today), today).map((item) => item.id);
    expect(ids(TODAY)).toContain("card-switch");
    expect(ids("2026-12-31")).not.toContain("card-switch");
    expect(ids("2026-12-31")).toContain("pension");
  });
});

describe("프리랜서", () => {
  it("단순경비율: 4천만원 넘는 부분은 초과율", () => {
    expect(simpleExpense(20_000_000, "940926")).toBe(12_880_000);
    expect(simpleExpense(50_000_000, "940909")).toBe(25_640_000 + 4_970_000);
  });
  it("3.3% 영수증을 올리면 환급액이 나온다", () => {
    const book = createPersonalBook(TODAY);
    read(book, ["거주자의 사업소득 원천징수영수증", "법인명(상호) 예시미디어", "2026 07 20,000,000 3 600,000 60,000 660,000"]);
    book.answers.freelanceCode = "940926";
    book.answers.bigFreelance = false;
    const r = calculatePersonal(book);
    // 소득 712만 - 기본공제 150만 = 562만 × 6% = 337,200 - 표준 7만 - 전자신고 1만
    expect(r).toMatchObject({ filing: "income_tax", freelanceIncome: 7_120_000, tax: 337_200, finalTax: 257_200, refund: 342_800 });
    expect(personalForms(book)[0]!.id).toBe("income-simple");
  });
  it("작년 수입이 크면 단순경비율을 쓰지 않는다고 알린다", () => {
    const book = createPersonalBook(TODAY);
    read(book, ["거주자의 사업소득 원천징수영수증", "법인명(상호) 예시미디어", "2026 07 20,000,000 3 600,000 60,000 660,000"]);
    book.answers.bigFreelance = true;
    // 그 밖의 프리랜서 기준경비율 17.4%
    expect(calculatePersonal(book).freelanceExpense).toBe(3_480_000);
    expect(personalForms(book)[0]!.notes[0]).toContain("단순경비율을 쓸 수 없는");
  });
});

describe("흐름", () => {
  it("처음에는 한 가지만 묻고, 답에 따라 질문이 줄어든다", () => {
    const book = createPersonalBook(TODAY);
    expect(personalQuestions(book)[0]!.key).toBe("job");
    book.answers.job = "employee";
    expect(personalQuestions(book)[0]!.key).toBe("gross");
    expect(personalQuestions(book).some((q) => q.key === "freelanceCode")).toBe(false);
  });
  it("사업자 서류는 섞지 않는다", () => {
    const book = createPersonalBook(TODAY);
    expect(read(book, ["사업자등록증", "(일반과세자)", "개업연월일 2025년 3월 2일"]).doc.message).toContain("사업자");
    expect(book.items).toHaveLength(0);
  });
  it("카드 파일은 종류별 합계로 묶고, 자료를 지우면 함께 지운다", () => {
    const book = createPersonalBook(TODAY);
    const rows = [["식당", 10_000], ["마트", 20_000], ["튼튼약국", 5_000]].map(([merchant, total]) => ({ date: "2026-05-01", merchant: merchant as string, total: total as number, supply: total as number, vat: 0, direction: "purchase" as const, evidence: "card" as const, hint: "" }));
    ingestPersonalTable(book, { title: "", rows, skipped: 0, unsure: false }, "t");
    expect(book.items.map((item) => [item.category, item.amount])).toEqual([["usage", 30_000], ["medicalSelf", 5_000]]);
    removePersonalDoc(book, "t");
    expect(book.items).toHaveLength(0);
  });
});
