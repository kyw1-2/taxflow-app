import { expect, it } from "vitest";
import {
  addEntries, calculateIncome, calculateVat, classify, classifyPersonal, createBook, createPersonalBook, entriesFromTable, extractDocument, ingestPersonalTable,
  isVatExcludedMerchant, merchantKey, needsCheck, PAID_INVOICE, parseDate, parseTable, patchEntry, removeDoc, type Cell, type TableRow,
} from "../index";

const of = (merchant: string, hint = "") => { const { account, use } = classify({ merchant, hint, supply: 10_000, evidence: "card" }); return `${account} ${use}`; };
const card = (rows: Cell[][]) => parseTable(rows, "카드이용내역.xlsx")!;
const row = (over: Partial<TableRow>): TableRow => ({ date: "2026-08-01", merchant: "대한상사", direction: "purchase", evidence: "card", supply: 100_000, vat: 10_000, total: 110_000, hint: "", ...over });

it("상호 끝의 업종을 따르고, 상표는 긴 이름을 먼저 본다", () => {
  for (const [name, want] of [
    ["구청앞식당", "welfare ask"], ["충전소식당", "welfare ask"], ["한진포차", "welfare ask"], ["영화반점", "welfare ask"], ["약국앞카페", "welfare ask"],
    ["코레일유통 편의점", "supplies ask"], ["쿠팡이츠서비스", "welfare ask"], ["노브랜드버거", "welfare ask"], ["LAWSON", "etc ask"], ["한국수자원공사", "etc ask"],
    ["광고기획사 온빛", "ads business"], ["서초구청 세무2과", "tax business"], ["스타벅스 서울대병원점", "welfare ask"], ["헤어지지말자", "etc ask"], ["편의점약국", "etc personal"],
  ]) expect([name, of(name!)]).toEqual([name, want]);
  expect(of("행복상사", "일반한식")).toBe("welfare ask");
  // 영수증 사진의 글 전체에 섞인 결제망·안내 문구는 가게 이름을 이기지 못한다.
  const slip = "신용카드 매출전표 KT 나이스페이먼츠 통신 회선 주차 안내 감사합니다 고객용 단말기 번호 0000 광고 문의 병원 안내";
  expect([of("행복식당", slip), of("행복상사", "행복상사 휘발유 42.1L " + slip)]).toEqual(["welfare ask", "vehicle business"]);
  expect(["영화식당", "코레일유통 편의점", "헤어지지말자"].some(isVatExcludedMerchant)).toBe(false);
  expect(["KTX 서울-대전", "카카오T택시", "라라헤어", "튼튼동물병원"].every(isVatExcludedMerchant)).toBe(true);
  expect([classifyPersonal("구청앞식당", "card").category, classifyPersonal("영화반점", "card").category, classifyPersonal("성북구청", "card").category]).toEqual(["usage", "usage", "none"]);
});

it("같은 상표의 지점은 묶고, 붙여 쓴 다른 가게는 섞지 않는다", () => {
  expect(new Set(["스타벅스 강남대로점", "㈜스타벅스커피 코리아", "STARBUCKS 역삼"].map(merchantKey)).size).toBe(1);
  expect(merchantKey("중국음식점")).not.toBe(merchantKey("중국문구점"));
  expect(merchantKey("네이버페이 가나상회")).not.toBe(merchantKey("네이버페이 다라상회"));
});

it("취소금액·취소일만 덧붙인 카드 내역에서 취소한 돈을 비용으로 세지 않는다", () => {
  const partial = card([["이용일자", "승인번호", "이용가맹점명", "이용금액(원)", "취소금액"], ["2026.07.01", "11112222", "문구나라", "30,000", "0"], ["2026.07.02", "11112223", "문구나라", "50,000", "50,000"], ["2026.07.03", "11112224", "문구나라", "50,000", "20,000"]]);
  expect(partial.rows.reduce((n, r) => n + r.total, 0)).toBe(60_000);
  const dated = card([["승인일자", "승인번호", "가맹점명", "승인금액", "취소일자"], ["2026/07/02", "55555556", "행복상사", "13,000", "2026/07/03"]]);
  expect(dated.rows.map(r => [r.date, r.total])).toEqual([["2026-07-02", 13_000], ["2026-07-03", -13_000]]);
  // 원래 결제와 취소가 따로 적힌 파일은 결제를 한 번 더 만들지 않는다.
  const both = card([["승인일자", "승인번호", "가맹점명", "승인금액", "승인구분", "취소일자"], ["2026/07/02", "55555556", "행복상사", "13,000", "승인", ""], ["2026/07/02", "55555556", "행복상사", "13,000", "취소", "2026/07/03"]]);
  expect(both.rows.map(r => r.total)).toEqual([13_000, -13_000]);
  const book = createBook("2026-12-30");
  addEntries(book, entriesFromTable(book, partial.rows, "a"));
  expect(book.entries.some(needsCheck)).toBe(false);
  expect(card([["거래일자", "가맹점명", "금액", "매입구분", "승인번호"], ["26.07.02", "다이소", "7000", "승인취소", "334"]]).rows[0]!.total).toBe(-7_000);
});

it("요일, 오전·오후, 마침표가 붙은 날짜와 설명이 붙은 제목을 읽는다", () => {
  for (const text of ["2026-07-01(수)", "2026.7.1.", "20260701120501", "2026-07-01 오후 3:20", "2026년 7월 1일"]) expect([text, parseDate(text)]).toEqual([text, "2026-07-01"]);
  expect(parseDate("20260701999999")).toBeNull();
  const table = card([["이용일자/시간", "가맹점명(이용처)", "이용금액", "해외이용금액($)"], ["2026-07-01 12:30:10", "가게", "11,000", "0"], ["2026-07-02 12:30:10", "해외가게", "0", "20.00"]]);
  expect([table.rows.length, table.rows[0]!.total, table.skipped]).toEqual([1, 11_000, 1]);
});

it("카드 전표의 판매금액·세금·봉사료를 합계와 맞춰 읽는다", () => {
  const read = (...lines: string[]) => extractDocument([lines]);
  expect(read("[매출전표]", "가맹점 행복전자", "거래일시 26/07/01 14:22", "판매금액 100,000", "부가세 10,000", "봉사료 0", "합계 110,000", "승인번호 30012345")).toMatchObject({ supply: 100_000, vat: 10_000, total: 110_000 });
  expect(read("신용카드 매출전표", "2026-07-01", "공급가액 100,000", "세금 11,000", "봉사료 10,000", "합계 121,000")).toMatchObject({ vat: 11_000, total: 121_000 });
  expect(read("신용카드 매출전표", "2026-07-01", "판매금액 100,000", "부가세 10,000", "합계 110,000").check).toBeUndefined();
  expect(read("영 수 증", "가나상사 귀하", "2026. 7. 1", "금 35,000원정", "위 금액을 영수함").merchant).toBe("");
});

it("세금계산서를 받고 카드로 낸 거래는 한 번만 세고, 따로 산 것은 되살린다", () => {
  const book = createBook("2026-12-30");
  book.period = { year: 2026, half: 2 };
  addEntries(book, entriesFromTable(book, [row({ date: "2026-08-10", merchantNo: "1208147521", approvalNo: "12345678" }), row({ date: "2026-08-12", merchantNo: "2208162517" })], "card"));
  addEntries(book, entriesFromTable(book, [row({ date: "2026-08-31", merchantNo: "1208147521", evidence: "tax_invoice", electronic: true })], "invoice"));
  for (const e of book.entries) e.use = "business";
  const paid = book.entries.find(e => e.check)!;
  expect([paid.check, paid.date, needsCheck(paid)]).toEqual([PAID_INVOICE, "2026-08-10", false]);
  expect([calculateVat(book).inputVat, calculateIncome(book).expenseTotal]).toEqual([20_000, 200_000]);
  expect(calculateVat(book).review.join()).toContain("카드 결제 1건은 한 번만");
  const kept = structuredClone(book);
  patchEntry(kept, paid.id, { confirm: true });
  addEntries(kept, []);
  expect(calculateVat(kept).inputVat).toBe(30_000);
  removeDoc(book, "invoice");
  expect(book.entries.some(e => e.check)).toBe(false);
});

it("날짜가 며칠 다른 같은 승인과 한 글자 잘못 읽은 이름은 같은 결제다", () => {
  const book = createBook("2026-12-30");
  const put = (over: Partial<TableRow>, doc: string) => addEntries(book, entriesFromTable(book, [row(over)], doc)).duplicates;
  put({ approvalNo: "12345678" }, "a");
  expect([put({ approvalNo: "12345678", date: "2026-08-03" }, "b"), put({ approvalNo: "12345678", date: "2026-09-03" }, "c")]).toEqual([1, 0]);
  put({ merchant: "행복한문구나라", date: "2026-10-01" }, "d");
  expect([put({ merchant: "행복한문구니라", date: "2026-10-01" }, "e"), put({ merchant: "강남식당", date: "2026-10-02" }, "f"), put({ merchant: "강북식당", date: "2026-10-02" }, "g")]).toEqual([1, 0, 0]);
});

it("원래 결제가 없는 취소 한 줄 때문에 개인 카드 내역 전체를 버리지 않는다", () => {
  const book = createPersonalBook("2026-12-30");
  const table = card([["이용일", "이용가맹점", "이용금액", "승인구분"], ["2026-07-01", "행복상회", "11,000", ""], ["2026-07-02", "다른상회", "3,000", "취소"]]);
  const { doc } = ingestPersonalTable(book, table, "a");
  expect([doc.status, book.items[0]!.amount]).toEqual(["done", 8_000]);
  expect(doc.message).toContain("취소 1건");
});

it("사업자도 출산·혼인 세액공제를 받고, 혼인공제는 한 해만 받는다", () => {
  const book = createBook("2026-12-30");
  addEntries(book, entriesFromTable(book, [row({ direction: "sale", evidence: "tax_invoice", supply: 60_000_000, vat: 6_000_000, total: 66_000_000 })], "s"));
  const before = calculateIncome(book).finalTax;
  Object.assign(book.answers, { newborn: 2, married: true });
  expect(before - calculateIncome(book).finalTax).toBe(1_000_000);
  book.pastAnswers = { 2025: { ...book.answers } };
  expect(calculateIncome(book)).toMatchObject({ credits: { marriage: 0, birth: 500_000 } });
});
