import { expect, it } from "vitest";
import { addEntries, calculateVat, createBook, entriesFromTable, parseTable, type Cell } from "../index";

// 열 이름의 출처: data/forms/SALES.md. 금액은 합성했다.
const read = (table: Cell[][], name: string) => parseTable(table, name);
const lines = (table: Cell[][], name: string) => read(table, name)!.rows.map(r => `${r.date.slice(0, 7)} ${r.evidence}:${r.total}${r.sales?.agency ? "/앱" : ""}${r.check ? "?" : ""}`);
const yogiyo = ["기준년월", "온라인 카드", "온라인 현금영수증", "온라인 기타", "현장 카드", "현장 현금", "합계"];
const coupang = ["매출인식월", "신용/체크카드 발행 매출", "현금영수증 발행 매출", "기타", "합계", "상세 다운로드"];
const eleven = [["부가세 신고기간", "과세매출금액", "신용카드 결제금액", "현금 결제금액", "", "휴대폰 결제금액", "기타 결제금액", "부가수수료", "면세매출금액", "영세매출금액"],
  ["", "", "", "현금영수증", "지출증빙", "", "", "", "", ""]];
const gmarket = ["년/월", "총매출액", "신용카드 결제", "현금 결제", "휴대폰 결제", "기타 결제", "선불전자 결제", "G마켓쿠폰", "상세내역 다운"];

it("요기요: 앱 결제와 만나서 결제를 나누고 현장 현금만 확인한다", () => {
  expect(lines([yogiyo, ["2026-11", 110000, 22000, 3300, 44000, 5500, 184800], ["합계", 110000, 22000, 3300, 44000, 5500, 184800]], "부가세신고자료.xlsx"))
    .toEqual(["2026-11 card:110000/앱", "2026-11 cash_receipt:22000", "2026-11 etc:3300/앱", "2026-11 card:44000", "2026-11 etc:5500?"]);
  const buys = read([["기준년월", "승인번호", "품목", "공급가액", "세액", "합계"], ["2026-11", "20261130-1", "중개이용료", 10000, 1000, 11000]], "요기요 매입.xlsx")!;
  expect(buys.rows).toEqual([]);
  expect(buys.issue).toContain("이미 들어 있어서");
});

it("쿠팡 윙: 마켓플레이스와 로켓그로스를 다른 매출로 더한다", () => {
  const book = createBook("2026-12-31");
  book.period = { year: 2026, half: 2 };
  book.profile.taxpayer = "general";
  const row = ["2026-10", 88000, 11000, 1100, 100100, "다운로드"];
  for (const name of ["부가세신고내역.xlsx", "로켓그로스 부가세신고내역.xlsx"]) addEntries(book, entriesFromTable(book, read([coupang, row], name)!.rows, name));
  expect(book.entries.filter(e => e.check)).toEqual([]);
  expect(calculateVat(book).lines["9"]).toMatchObject({ supply: 182000, vat: 18200 });
  // 같은 파일을 한 번 더 올려도 늘지 않는다.
  addEntries(book, entriesFromTable(book, read([coupang, row], "부가세신고내역.xlsx")!.rows, "again"));
  expect(calculateVat(book).lines["9"]!.supply).toBe(182000);
});

it("11번가: 두 줄 제목의 현금영수증을 더하고 부가수수료는 매출로 읽지 않는다", () => {
  expect(lines([...eleven, ["2026년 09월", "77,000", "55,000", "5,500", "5,500", "3,300", "7,700", "9,900", 0, 0]], "부가세신고내역.xls"))
    .toEqual(["2026-09 card:55000/앱", "2026-09 cash_receipt:11000", "2026-09 etc:11000/앱"]);
  expect(lines([...eleven, ["2026년 09월", 55000, 55000, 0, 0, 0, 0, 0, 0, 11000]], "부가세신고내역.xls")).toEqual(["2026-09 card:55000/앱?"]);
});

it("G마켓과 옥션: 쿠폰과 선불전자 결제까지 더해 총매출과 견준다", () => {
  expect(lines([gmarket, ["2026-08", 100000, 60000, 20000, 5000, 1000, 10000, 4000, "-"]], "부가가치세 신고내역.xlsx"))
    .toEqual(["2026-08 card:60000/앱", "2026-08 cash_receipt:20000", "2026-08 etc:20000/앱"]);
  expect(lines([gmarket, ["2026-08", 96000, 60000, 20000, 5000, 1000, 10000, 4000, "-"]], "부가가치세 신고내역.xlsx").every(s => s.endsWith("?"))).toBe(true);
  const auction = ["년/월", "기간", "총 매출금액", "신용카드전표 발행금액", "현금영수증", "휴대폰 결제금액", "기타 결제금액"];
  const parsed = read([auction, ["2026년 7월", "2026-07-01~2026-07-31", "12,100원", "5,500원", "3,300원", "0원", "3,300원"]], "옥션 부가세.xlsx")!;
  expect(parsed.rows.map(r => [r.sales!.source, r.evidence, r.total])).toEqual([["옥션", "card", 5500], ["옥션", "cash_receipt", 3300], ["옥션", "etc", 3300]]);
});

it("월을 모르거나 숫자가 깨진 줄은 넣지 않고 다시 받게 한다", () => {
  for (const row of [["2026년 4분기", 88000, 11000, 1100, 100100, ""], ["2026-10", "8B000", 11000, 1100, 100100, ""]]) {
    const parsed = read([coupang, row], "부가세신고내역.xlsx")!;
    expect(parsed.rows).toEqual([]);
    expect(parsed.issue).toContain("쿠팡에서");
  }
});
