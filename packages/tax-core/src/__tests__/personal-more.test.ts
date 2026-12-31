import { describe, expect, it } from "vitest";
import { calculatePersonal, createPersonalBook, extractDocument, ingestPersonal, personalForms, personalQuestions, settlePersonalYear, type DeductCategory, type PersonalBook } from "../index";

function employee(gross: number, year = 2025) {
  const book = createPersonalBook(`${year}-12-31`);
  Object.assign(book.answers, { gross, withheld: 0, noHouse: true });
  return book;
}
const spend = (book: PersonalBook, category: DeductCategory, amount: number, source: "manual" | "hometax" = "manual") =>
  book.items.push({ id: String(book.items.length), docIds: [], date: `${book.year}-12-31`, category, pay: null, amount, source, name: "예시", reason: "" });

it("한부모와 부녀자는 겹치면 한부모만, 부녀자는 종합소득금액 3천만원까지 공제한다", () => {
  const b = employee(30_000_000);
  Object.assign(b.answers, { woman: true, spouse: false });
  // 3천만원 - 근로소득공제 975만원 = 2,025만원
  expect(calculatePersonal(b).deductions.extra).toBe(500_000);
  Object.assign(b.answers, { olderChildren: 1, single: true });
  expect(calculatePersonal(b)).toMatchObject({ extras: { single: true, woman: false }, deductions: { extra: 1_000_000 } });
  b.answers.spouse = true;
  expect(calculatePersonal(b).extras).toMatchObject({ single: false, woman: true });
  b.answers.gross = 45_000_000;
  expect(calculatePersonal(b).extras.woman).toBe(false);
});

it("형제자매도 기본공제 한 사람으로 세고, 장애인 공제는 가족 수를 넘지 않는다", () => {
  const b = employee(30_000_000);
  Object.assign(b.answers, { siblings: 1, disabled: 5 });
  expect(calculatePersonal(b)).toMatchObject({ people: 2, deductions: { basic: 3_000_000, extra: 4_000_000 } });
});

it("전세대출은 청약저축과 합쳐 400만원, 주택담보대출 이자는 조건별 한도까지다", () => {
  const b = employee(60_000_000);
  spend(b, "housingSavings", 3_000_000);
  spend(b, "leaseLoan", 5_000_000);
  expect(calculatePersonal(b)).toMatchObject({ loans: { lease: 2_000_000, mortgage: 0 }, deductions: { housing: 1_200_000, loan: 2_000_000 } });
  b.items[1]!.amount = 20_000_000;
  expect(calculatePersonal(b).loans.lease).toBe(2_800_000);
  spend(b, "mortgage", 25_000_000);
  expect(personalQuestions(b).map(q => q.key)).toContain("mortgage");
  for (const [kind, cap] of [["both", 20_000_000], ["either", 18_000_000], ["plain", 8_000_000], ["short", 6_000_000], ["no", 4_000_000]] as const) {
    b.answers.mortgage = kind;
    const { deductions } = calculatePersonal(b);
    expect(deductions.housing + deductions.loan, kind).toBe(cap);
  }
  b.answers.noHouse = false;
  b.answers.mortgage = "both";
  // 집이 있으면 청약·전세대출은 빠지고 담보대출 이자만 남는다.
  expect(calculatePersonal(b)).toMatchObject({ loans: { lease: 0, mortgage: 20_000_000 }, deductions: { housing: 0 } });
});

it("장애인전용 보험은 따로 15%, 난임시술비는 30%로 계산하고 간소화 의료비와 두 번 세지 않는다", () => {
  const b = employee(60_000_000);
  b.answers.disabled = 1;
  spend(b, "insurance", 1_500_000);
  spend(b, "insuranceDisabled", 1_500_000);
  expect(calculatePersonal(b).credits).toMatchObject({ insurance: 120_000, insuranceDisabled: 150_000 });
  spend(b, "infertility", 3_000_000);
  // 문턱 180만원을 뺀 120만원의 30%
  expect(calculatePersonal(b)).toMatchObject({ credits: { medical: 360_000 }, bases: { medical: 1_200_000 } });
  spend(b, "medicalSelf", 5_000_000, "hometax");
  // 일반 200만원 - 문턱 180만원 = 20만원의 15%, 난임 300만원의 30%
  expect(calculatePersonal(b)).toMatchObject({ credits: { medical: 930_000 }, bases: { medical: 3_200_000 }, sums: { medicalSelf: 2_000_000, infertility: 3_000_000 } });
  // 배우자가 받은 시술은 간소화의 가족 의료비에 들어 있다.
  b.items = b.items.filter(item => item.category !== "medicalSelf");
  spend(b, "medicalFamily", 5_000_000, "hometax");
  expect(calculatePersonal(b)).toMatchObject({ credits: { medical: 930_000 }, sums: { medicalFamily: 2_000_000 } });
});

it("기한후신고는 전자신고 공제를 받지 않고, 서식에 새 공제가 모두 나온다", () => {
  const b = employee(40_000_000);
  b.pays.push({ id: "f", docIds: [], kind: "freelance", date: "2025-07-20", payer: "예시", gross: 10_000_000, tax: 300_000, pension: 0, health: 0, employment: 0 });
  Object.assign(b.answers, { freelanceCode: "940926", bigFreelance: false });
  expect(calculatePersonal(b).credits.efile).toBe(10_000);
  b.answers.lateFiling = true;
  expect(calculatePersonal(b).credits.efile).toBe(0);
  const year = employee(60_000_000);
  spend(year, "leaseLoan", 1_000_000);
  spend(year, "insuranceDisabled", 500_000);
  const lines = personalForms(year).flatMap(form => form.lines);
  expect(lines.find(line => line.label.startsWith("전세"))).toMatchObject({ amount: 1_000_000, tax: 400_000 });
  expect(lines.find(line => line.label.startsWith("장애인전용"))).toMatchObject({ amount: 500_000, tax: 75_000 });
});

it("간소화 자료의 주택대출과 장애인전용 보험료를 일반 항목과 섞지 않는다", () => {
  const read = (title: string) => JSON.stringify(extractDocument([["2025년 귀속 소득·세액공제증명서류: 기본(지출처별)내역", `[${title}]`, "합계 1,234,000"]]).bundle);
  expect(read("주택임차차입금 원리금상환액")).toContain("leaseLoan");
  expect(read("장기주택저당차입금 이자상환액")).toContain('"mortgage"');
  expect(read("장애인전용보장성보험")).toContain("insuranceDisabled");
  expect(read("보장성보험")).not.toContain("insuranceDisabled");
});

describe("올린 자료로 연도와 업종을 채운다", () => {
  const today = "2026-12-31";
  const put = (book: ReturnType<typeof createPersonalBook>, lines: string[], id: string) =>
    ingestPersonal(book, extractDocument([lines]), id, today);
  const slip = (year: number, code: string, pay = "20,000,000 3 600,000 60,000 660,000") =>
    ["거주자의 사업소득 원천징수영수증", `업종구분 ${code}`, "법인명(상호) 예시미디어", `${year} 07 ${pay}`];
  it("빈 장부에 지난해 소득 자료만 있으면 그 해로 옮긴다", () => {
    const book = createPersonalBook(today);
    expect(book.year).toBe(2026);
    put(book, slip(2025, "940926"), "a");
    expect(settlePersonalYear(book, today)).toBe(true);
    expect(book).toMatchObject({ year: 2025, answers: { job: "freelancer", freelanceCode: "940926" } });
    expect(personalQuestions(book).some(q => q.key === "job" || q.key === "freelanceCode")).toBe(false);
  });
  it("직접 고른 연도, 자료나 답이 있는 연도는 옮기지 않는다", () => {
    const chosen = { ...createPersonalBook(today), autoYear: false };
    const answered = createPersonalBook(today);
    answered.answers.spouse = false;
    const filled = createPersonalBook(today);
    put(filled, slip(2026, "940926"), "a");
    for (const book of [chosen, answered, filled]) {
      put(book, slip(2025, "940926"), "b");
      expect(settlePersonalYear(book, today)).toBe(false);
      expect(book.year).toBe(2026);
    }
  });
  it("업종이 서로 다른 영수증이 섞이면 다시 묻고, 생일이나 금액은 업종으로 읽지 않는다", () => {
    const book = createPersonalBook(today);
    put(book, slip(2026, "940926"), "a");
    expect(book.answers.freelanceCode).toBe("940926");
    put(book, slip(2026, "940903", "10,000,000 3 300,000 30,000 330,000"), "b");
    expect(book.answers.freelanceCode).toBeNull();
    for (const text of ["업종구분 940909-1234567", "주민등록번호 940909-*******", "업종구분 940,909"]) {
      expect(extractDocument([["거주자의 사업소득 원천징수영수증", text, "2026 07 1,000,000 3 30,000 3,000 33,000"]]).pay?.industry).toBeUndefined();
    }
  });
});
