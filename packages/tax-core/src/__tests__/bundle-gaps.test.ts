import { expect, test } from "vitest";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { incomeFile, isBizNo } from "../../../../services/api/src/efile-income";
import { renderForm } from "../../../../services/api/src/forms-pdf";
import { calculatePersonal, createBook, createPersonalBook, extractDocument, growthFundDeduction, ingestPersonal, type FormId, type PersonalBook } from "../index";

const biz = Array.from({ length: 10 }, (_, d) => `123456789${d}`).find(isBizNo)!;
const pages = (year: number, rows: [string, number][]) => rows.map(([title, amount]) =>
  [`${year}년 귀속 소득·세액공제증명서류`, `[${title}]`, `인별합계금액 ${amount.toLocaleString("ko-KR")}`]);
const person = (year: number, gross: number) => {
  const book = createPersonalBook(`${year}-12-31`);
  Object.assign(book.person, { name: "홍길동", mobile: "010-1234-5678", address: "서울특별시 예시구 가상로 1" });
  Object.assign(book.answers, { job: "employee", noHouse: true, spouse: false, olderChildren: 0, youngerChildren: 0, parents: 0, siblings: 0, elder: 0, disabled: 0, woman: false, married: false, smallCompany: "no" });
  book.pays.push({ id: "p", docIds: [], kind: "yearly", date: `${year}-12-31`, payer: "예시상사", payerNo: biz, gross, tax: 9_000_000, settledTax: 9_000_000, pension: 0, health: 0, employment: 0 });
  return book;
};
const put = (book: PersonalBook, year: number, rows: [string, number][]) => ingestPersonal(book, extractDocument(pages(year, rows)), "d1", `${year}-12-31`);

async function written(id: FormId, book: PersonalBook, today: string) {
  const { bytes } = await renderForm(id, { version: 2, mode: "personal", business: createBook(today), personal: book }, today);
  const task = getDocument({ data: bytes, verbosity: 0 });
  try {
    const doc = await task.promise, out: string[] = [];
    for (let n = 1; n <= doc.numPages; n++) out.push((await (await doc.getPage(n)).getTextContent()).items.map(item => "str" in item ? item.str : "").join("|"));
    return out;
  } finally { await task.destroy(); }
}

test("간소화 PDF의 드문 공제도 제 항목으로 읽고 모르는 항목은 이름을 알린다", () => {
  const book = person(2026, 60_000_000);
  const { doc } = put(book, 2026, [["개인연금저축", 2_400_000], ["연금저축", 1_000_000], ["청년형 장기집합투자증권저축", 7_000_000], ["우리사주조합 출연금", 5_000_000],
    ["국민참여형 국민성장집합투자증권저축", 40_000_000], ["장애인 특수교육비", 4_000_000], ["벤처투자조합출자", 3_000_000], ["고용유지중소기업", 0]]);
  expect(Object.fromEntries(book.items.map(item => [item.category, item.amount]))).toEqual({ personalPension: 2_400_000, pensionSavings: 1_000_000, youthFund: 7_000_000,
    employeeStock: 5_000_000, growthFund: 40_000_000, educationSpecial: 4_000_000 });
  expect(doc.message).toContain("벤처투자조합출자 항목은 여기서 계산하지 않으니");
  expect(doc.message).not.toContain("고용유지");
  const { deductions, bases } = calculatePersonal(book);
  // 40%와 72만원 중 적은 금액, 600만 × 40%, 400만 한도, 3,000만 × 40% + 1,000만 × 20%
  expect(deductions).toMatchObject({ personalPension: 720_000, youthFund: 2_400_000, employeeStock: 4_000_000, growthFund: 14_000_000, over: 0 });
  expect(deductions.total).toBe(deductions.basic + deductions.personalPension + deductions.youthFund + deductions.employeeStock + deductions.growthFund);
  expect(bases.education).toBe(4_000_000);
});

test("국민성장펀드는 납입증명서 계산식대로, 소득 기준을 넘은 장기펀드는 빼지 않는다", () => {
  expect([0, 30_000_000, 50_000_000, 70_000_000, 200_000_000].map(growthFundDeduction)).toEqual([0, 12_000_000, 16_000_000, 18_000_000, 18_000_000]);
  const over = person(2025, 80_000_001), edge = person(2025, 80_000_000);
  for (const book of [over, edge]) put(book, 2025, [["청년형 장기집합투자증권저축", 1_000_000], ["국민성장펀드", 1_000_000]]);
  expect(calculatePersonal(over).deductions.youthFund).toBe(0);
  expect(calculatePersonal(edge).deductions).toMatchObject({ youthFund: 400_000, growthFund: 0 });
});

test("서식과 신고 파일에도 같은 금액이 들어간다", async () => {
  const book = person(2025, 60_000_000);
  put(book, 2025, [["개인연금저축", 1_000_000], ["청년형 장기집합투자증권저축", 2_000_000], ["우리사주조합 출연금", 3_000_000]]);
  const deduction = await written("deduction", book, "2025-12-31");
  for (const value of ["400,000", "800,000", "3,000,000"]) expect(deduction[1]).toContain(value);
  Object.assign(book.answers, { lateFiling: true, freelanceCode: "940926", bigFreelance: false });
  book.pays.push({ id: "f", docIds: [], kind: "freelance", date: "2025-12-31", payer: "예시미디어", payerNo: biz, gross: 3_000_000, tax: 90_000, pension: 0, health: 0, employment: 0 });
  const { bytes } = incomeFile(book, { idNo: "9001011234567", hometaxId: "example01", bank: "004", account: "12345678901234" }, "2026-12-31");
  const rows = bytes.toString("latin1").split("\r\n");
  const reliefs = rows.filter(row => row.startsWith("53C110707")).map(row => [row.slice(15, 18), Number(row.slice(20, 35))]);
  expect(reliefs).toEqual([["105", 400_000], ["114", 3_000_000], ["129", 800_000]]);
  const capped = rows.filter(row => row.startsWith("55C110707")).map(row => [row.slice(9, 12), Number(row.slice(12, 27))]);
  expect(capped).toEqual([["114", 3_000_000], ["197", 3_000_000]]);
  const income = await written("income-simple", book, "2026-12-31");
  for (const value of ["400,000", "800,000", "3,000,000"]) expect(income[0]).toContain(value);
});

test("한 쪽에 섞인 교육비, 기부금, 보험료는 줄 합계가 맞을 때만 종류별로 나눈다", () => {
  const read = (title: string, rows: string[], total: number) => Object.fromEntries((extractDocument([["2026년 귀속 소득·세액공제증명서류: 기본(지출처별)내역", `[${title}]`,
    ...rows, `인별합계금액 ${total.toLocaleString("ko-KR")}`]]).bundle ?? []).map(row => [row.category, row.amount]));
  expect(read("교육비", ["대학교 가상대학교 123-45-67890 8,000,000", "고등학교 가상대학교사범대학부설고등학교 1,200,000", "학자금대출상환 한국예시재단 900,000"], 10_100_000))
    .toEqual({ educationUniv: 8_000_000, education: 1_200_000, educationSelf: 900_000 });
  expect(read("기부금", ["정치자금기부금 가상당 100,000", "고향사랑기부금 가상군 300,000", "종교단체기부금 가상교회 1,000,000"], 1_400_000))
    .toEqual({ political: 100_000, hometown: 300_000, donation: 1_000_000 });
  expect(read("보장성 보험, 장애인전용보장성보험", ["보장성보험 가상손해보험 123-45-67890 900,000", "장애인전용보장성보험 가상생명 600,000"], 1_500_000))
    .toEqual({ insurance: 900_000, insuranceDisabled: 600_000 });
  expect(read("보장성 보험, 장애인전용보장성보험", ["장애인전용보장성보험 가상생명 600,000"], 1_500_000)).toEqual({ insurance: 1_500_000 });
  // 안내 문구에 종류가 나오거나 한 줄을 놓치면 나누지 않는다.
  expect(read("기부금", ["정치자금기부금은 본인만 공제", "종교단체기부금 가상교회 1,000,000"], 1_500_000)).toEqual({ donation: 1_500_000 });
  expect(read("교육비", ["대학교 가상대학교 8,000,000"], 9_000_000)).toEqual({ education: 9_000_000 });
});
