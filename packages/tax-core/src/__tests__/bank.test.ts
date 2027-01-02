import { expect, it } from "vitest";
import {
  addEntries, bankPages, calculateIncome, createBook, createPersonalBook, entriesFromTable, ingestPersonalTable, PAID_BANK, parseTable, patchEntry,
  type Cell, type TableRow,
} from "../index";

const read = (rows: Cell[][], name = "거래내역조회.xlsx") => parseTable(rows, name)!;
const brief = (rows: TableRow[]) => rows.map(row => [row.merchant, row.total, row.bank]);
const two = ["거래일시", "적요", "기재내용", "찾으신금액", "맡기신금액", "잔액", "거래점"];

it("잔액 없는 입출금 한 칸 통장도 입금은 카드 사용액에 넣지 않는다", () => {
  for (const kind of ["입출금 구분", "거래구분"]) {
    const t = read([["거래일자", "내용", kind, "거래금액"],
      ["25.12.01", "합성손님", "입금", "55,000"], ["25.12.02", "합성문구", "출금", "12,000"]], "사용내역.csv");
    expect(brief(t.rows)).toEqual([["합성문구", 12000, "cost"]]);
    expect(t.deposits).toEqual({count: 1, total: 55000});
  }
});

it("입금 표시와 음수가 충돌하거나 입출금이 동시에 있으면 차액을 비용으로 만들지 않는다", () => {
  const single = read([["거래일", "내용", "입출금", "거래금액", "잔액"],
    ["20251201", "합성상사", "입금", "△5000", 20000], ["20251202", "합성택배", "출금", "(2000)", 18000]]);
  const split = read([["거래일", "내용", "출금", "입금"],
    ["20251201", "합성상사", 8000, 3000], ["20251202", "합성택배", 2000, 0]]);
  for (const table of [single, split]) {
    expect(table.rows.map(r => r.total)).toEqual([2000]);
    expect(table.skipped).toBe(1);
    expect(table.issue).toMatch(/입금.*출금/);
  }
});

it("은행마다 다른 칸에서 나간 돈만 쓰임별로 읽는다", () => {
  const kb = read([["계좌번호 000-00"], two,
    ["2026.07.01 10:00", "체크카드", "합성커피", "5,000", "0", "1", "가"],
    ["2026.07.02", "CMS자동", "현대해상", "55,000", "0", "1", ""],
    ["2026.07.03", "인터넷뱅킹", "홍길동", "300,000", "0", "1", ""],
    ["2026.07.03", "인터넷뱅킹", "월세 김철수", "700,000", "0", "1", ""],
    ["2026.07.04", "대출이자", "", "120,000", "0", "1", ""],
    ["2026.07.04", "대출원리금", "", "520,000", "0", "1", ""],
    ["2026.07.05", "국세", "", "90,000", "0", "1", ""],
    ["2026.07.06", "타행이체", "합성상사", "0", "1,100,000", "1", ""],
    ["합계", "", "", "1,790,000", "1,100,000", "", ""]]);
  expect(brief(kb.rows)).toEqual([["합성커피", 5_000, "card"], ["현대해상", 55_000, "cost"], ["홍길동", 300_000, "person"], ["월세 김철수", 700_000, "cost"],
    ["대출이자", 120_000, "cost"], ["대출원리금", 520_000, "own"], ["국세", 90_000, "tax"]]);
  expect([kb.skipped, kb.deposits]).toEqual([0, { count: 1, total: 1_100_000 }]);
  // 하나은행: 입금 칸이 먼저다.
  expect(brief(read([["No", "거래일시", "적요", "추가메모", "의뢰인/수취인", "입금", "출금", "거래후잔액"],
    [1, "2026-07-04 11:35:43", "사무실 임대료", "", "박영수", "", "820,000", "1"]]).rows)).toEqual([["박영수", 820_000, "cost"]]);
  // 카카오뱅크·토스뱅크: 금액 한 칸에 부호가 붙는다. 예전에는 입금까지 카드 지출로 읽었다.
  const kakao = read([["거래일시", "구분", "거래금액", "거래 후 잔액", "거래구분", "내용", "메모"],
    ["2026.07.01 12:00:11", "출금", "-50,000", "45,000", "일반이체", "도메인호스팅", ""], ["2026.07.02 12:00:11", "입금", "50,000", "95,000", "일반이체", "김손님", ""]]);
  expect([brief(kakao.rows), kakao.deposits!.count]).toEqual([[["도메인호스팅", 50_000, "cost"]], 1]);
  // 부호도 구분도 없으면 잔액이 줄었는지로 정하고, 그래도 모르면 넣지 않는다.
  const plain = read([["거래일자", "내용", "거래금액", "잔액"], ["2026-07-01", "우체국", 1_000, 9_000], ["2026-07-02", "손님", 500, 9_500], ["2026-07-03", "택배", 700, 100]]);
  expect([brief(plain.rows), plain.deposits!.total, plain.skipped]).toEqual([[], 500, 2]);
  // 카드 명세서의 '결제 후 잔액'은 통장이 아니다.
  expect(read([["거래일자", "이용카드", "가맹점명", "금액", "결제후잔액"], ["2026-07-01", "1234", "문구점", 5_000, 0]], "카드이용내역.xlsx").rows[0]).toMatchObject({ evidence: "card" });
});

it("거래액과 잔액만 있는 통장에서 다음 날 입금으로 첫날 출금을 만들지 않는다", () => {
  const table = read([["거래일", "내용", "거래금액", "잔액"], ["2026-06-30", "물솔인쇄", 45_000, 50_000], ["2026-07-03", "달빛손님", 45_000, 95_000]]);
  expect([table.rows.length, table.deposits?.total, table.skipped]).toEqual([0, 45_000, 1]);
});

it("역순 통장 PDF에서 같은 금액의 출금 두 건이 입금으로 뒤집히지 않는다", () => {
  const rows = bankPages([["입출금 거래내역 잔액", "2026-07-03 출금 은파택배 -7,000 16,000", "2026-06-30 출금 은파택배 -7,000 23,000"]])!;
  expect(read(rows).rows.map(r => r.total)).toEqual([7000, 7000]);
});

it("PDF 거래내역은 잔액이 앞뒤로 맞는 줄만 믿는다", () => {
  const asc = bankPages([["합성뱅크 거래내역", "거래일시 구분 거래금액 거래 후 잔액 내용", "2026.07.01 12:00:11 출금 -5,000 95,000 체크카드결제 합성커피",
    "2026.07.02 12:00:11 출금 -50,000 45,000 일반이체 도메인호스팅", "2026.07.03 12:00:11 입금 50,000 95,000 일반이체 김손님"]])!;
  expect(brief(read(asc).rows)).toEqual([["합성커피", 5_000, "card"], ["도메인호스팅", 50_000, "cost"]]);
  const desc = bankPages([["예금거래내역서 조회기간 2026.07.01 ~ 2026.07.31", "거래일자 적요 출금액 입금액 잔액",
    "2026.07.09 자동이체 현대해상 44,000 0 1,056,000", "2026.07.05 이체 최손님 0 1,000,000 1,100,000", "2026.07.02 이체 월세 700,000 0 100,000"]])!;
  const table = read(desc);
  expect([brief(table.rows), table.deposits!.total]).toEqual([[["현대해상", 44_000, "cost"], ["월세", 700_000, "cost"]], 1_000_000]);
  expect(bankPages([["통장 거래내역 잔액", "2026.07.01 가 1,000 5,000", "2026.07.02 나 2,000 9,000", "2026.07.03 다 3,000 1,000"]])).toBeNull();
  expect(bankPages([["영수증", "2026.07.01 커피 5,000 5,000"]])).toBeNull();
});

it("증빙이 있는 지출은 통장에서 또 셈하지 않고, 같은 통장을 겹쳐 올려도 한 번만 넣는다", () => {
  const book = createBook("2026-12-31");
  const put = (id: string, rows: TableRow[]) => addEntries(book, entriesFromTable(book, rows, id));
  const statement = read([two, ["2026.07.03", "이체", "월세 김철수", "770,000", "0", "1", ""], ["2026.08.03", "이체", "월세 김철수", "770,000", "0", "1", ""],
    ["2026.07.25", "급여", "이영희", "2,000,000", "0", "1", ""], ["2026.07.26", "이체", "(주)합성유통", "330,000", "0", "1", ""]]).rows;
  put("bank", statement);
  expect(put("again", statement)).toMatchObject({ added: [], duplicates: 4 });
  expect(calculateIncome(book)).toMatchObject({ expenseTotal: 3_540_000, expenses: { rent: 1_540_000, payroll: 2_000_000 } });
  const paper = { direction: "purchase" as const, hint: "" };
  put("invoice", [{ ...paper, date: "2026-07-01", merchant: "합성빌딩 임대료", evidence: "tax_invoice", supply: 700_000, vat: 70_000, total: 770_000 }]);
  const included = () => book.entries.filter(entry => entry.check === PAID_BANK).map(entry => entry.date);
  expect(included()).toEqual(["2026-07-03"]);
  expect(calculateIncome(book).expenses.rent).toBe(1_470_000);
  // 따로 낸 돈이라고 알려 주면 다시 셈한다.
  patchEntry(book, book.entries.find(entry => entry.check === PAID_BANK)!.id, { confirm: true });
  expect([included(), calculateIncome(book).expenses.rent]).toEqual([[], 2_240_000]);
});

it("개인은 통장에서 월세와 병원비만 쓴다", () => {
  const book = createPersonalBook("2026-12-31");
  const table = read([two, ["2026.07.03", "이체", "월세 김철수", "500,000", "0", "1", ""], ["2026.07.04", "이체", "합성치과", "80,000", "0", "1", ""]]);
  const { doc } = ingestPersonalTable(book, table, "bank");
  expect([doc.status, ...book.items.map(item => [item.category, item.amount, item.name])]).toEqual(["done", ["rent", 500_000, "통장 이체 1건"], ["medicalSelf", 80_000, "통장 이체 1건"]]);
});

it("취소 표시가 결제 줄에 붙은 파일은 줄을 빼고, 취소 줄이 따로 있으면 서로 지운다", () => {
  const card = (...rows: Cell[][]) => parseTable([["이용일", "가맹점", "이용금액", "취소여부", "승인번호"], ...rows], "카드이용내역.xlsx")!;
  const totals = (...rows: Cell[][]) => { const table = card(...rows); return [table.rows.map(row => row.total), table.voided]; };
  expect(totals(["2026-07-01", "가상가게", 5_000, "N", "111111"], ["2026-07-02", "가상문구", 7_000, "Y", "222222"])).toEqual([[5_000], 1]);
  expect(totals(["2026-07-01", "가상가게", 7_000, "N", "111111"], ["2026-07-02", "가상가게", 7_000, "Y", "111111"])).toEqual([[7_000, -7_000], undefined]);
  expect(totals(["2026-07-01", "가상가게", 7_000, "Y", "111111"], ["2026-07-02", "가상가게", -7_000, "Y", "111111"])).toEqual([[7_000, -7_000], undefined]);
  expect(totals(["2026-07-02", "가상문구", 7_000, "Y", "222222"])).toEqual([[], 1]);
});

it("같은 날 거래도 앞 거래의 잔액으로만 방향을 정한다", () => {
  const rows = [["거래일", "내용", "거래금액", "잔액"], ["2026-06-30", "물솔인쇄", 45_000, 50_000], ["2026-06-30", "달빛손님", 45_000, 95_000], ["2026-06-30", "은파택배", 5_000, 90_000]];
  for (const table of [read(rows), read([rows[0]!, ...rows.slice(1).reverse()])]) expect([table.rows.map(r => r.total), table.deposits?.total, table.skipped]).toEqual([[5_000], 45_000, 1]);
});

it("방향을 알 수 없는 첫 거래는 까닭을 말하고, 중간에 못 읽은 줄과 구분한다", () => {
  const rows = [["거래일", "내용", "거래금액", "잔액"], ["2026-06-29", "물솔인쇄", 45_000, 95_000], ["2026-06-30", "은파택배", 5_000, 90_000], ["2026-07-01", "달빛손님", 7_000, 97_000]];
  for (const body of [rows, [rows[0]!, ...rows.slice(1).reverse(), ["합계", "", 57_000, ""]]]) {
    const table = read(body);
    expect([table.rows.length, table.skipped, table.explained]).toEqual([1, 1, 1]);
    expect(table.issue).toContain("2026-06-29 첫 거래");
  }
  const gap = read([...rows, ["2026-07-02", "모름", 3_000, 50_000]]);
  expect([gap.skipped, gap.explained]).toEqual([2, 1]);
  const line = (day: string, text: string, amount: string, left: string) => `2026-07-${day} ${text} ${amount} ${left}`;
  const pdf = read(bankPages([["입출금 거래내역 잔액", line("01", "물솔인쇄", "30,000", "130,000"), line("02", "은파택배", "7,000", "123,000"),
    line("03", "달빛손님", "20,000", "143,000"), line("04", "물솔인쇄", "3,000", "140,000")]])!);
  expect([pdf.rows.map(r => r.total), pdf.skipped, pdf.explained]).toEqual([[7_000, 3_000], 1, 1]);
});

it("PDF에서 카드결제대금이 들어온 줄을 출금으로 읽지 않는다", () => {
  const line = (day: string, text: string, out: string, into: string, left: string) => `2026-07-${day} ${text} ${out} ${into} ${left}`;
  const rows = bankPages([["입출금 거래내역 잔액", line("01", "카드결제대금", "0", "30,000", "130,000"), line("02", "은파택배", "7,000", "0", "123,000"),
    line("03", "카드결제대금", "0", "20,000", "143,000"), line("04", "물솔인쇄", "3,000", "0", "140,000")]])!;
  expect(read(rows).rows.map(r => r.total)).toEqual([7_000, 3_000]);
});
