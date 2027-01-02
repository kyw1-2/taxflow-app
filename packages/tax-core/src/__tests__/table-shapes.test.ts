import { expect, it } from "vitest";
import { parseTable, parseWon, type Cell } from "../index";

const card = (rows: Cell[][]) => parseTable(rows, "카드이용내역.xlsx")!;
const refund = (amount: string) => card([
  ["이용일", "가맹점", "이용금액", "취소금액", "취소일"],
  ["2026-12-31", "합성문구", "11,000.00", amount, "2027-01-05"],
]).rows;

it("부분취소 금액의 부호가 달라도 원승인과 다음 해 취소액은 같다", () => {
  for (const amount of ["−1,000", "(1,000)", "△1,000", "1,000-", "1,000.00-"]) {
    expect(refund(amount).map(r => [r.date,r.total])).toEqual([["2026-12-31",11000],["2027-01-05",-1000]]);
  }
  for (const value of ["-100-", "+100-", "(100-)", "10-0"]) expect(parseWon(value)).toBeNull();
});

it("읽을 수 없거나 승인을 넘는 취소액을 전액 취소로 확정하지 않는다", () => {
  for (const value of ["1O00","12000"]) expect(refund(value).every(r => r.check)).toBe(true);
});

it("카드의 포인트·천원 단위는 원화로 세지 않는다", () => {
  for (const unit of ["포인트", "천원", "usd"]) {
    const rows = [["이용일","가맹점","이용금액("+unit+")"],["20270105","합성점","20.00"]];
    const read = card(rows);
    expect(read?.rows.filter(r => !r.check) ?? []).toEqual([]);
    expect(card(rows.map((r,i) => [...r,i ? "28000" : "이용금액(원)"])).rows[0]).toMatchObject({total:28000,check:undefined});
  }
});

it("제목 줄에 나란한 통화와 미화금액 열은 표 전체의 단위가 아니다", () => {
  const table = card([["이용일자", "가맹점명", "이용금액", "통화", "미화금액"], ["2026-03-04", "가상상점", 11000, "KRW", ""]]);
  expect(table.rows.map(r => r.total)).toEqual([11000]);
});

it("표 위에 따로 적힌 단위도 통장·카드·매출표 모두 원 단위와 구별한다", () => {
  for (const table of [
    [["거래일자", "출금액", "입금액", "내용"], ["20251201", 11, 0, "합성문구"]],
    [["이용일", "가맹점", "이용금액"], ["20251201", "합성문구", 11]],
    [["매출인식월", "총매출액", "신용카드", "기타"], ["2025-12", 11, 11, 0]],
    [["일자", "실매출", "카드", "현금", "간편결제"], ["20251201", 11, 11, 0, 0]],
  ]) {
    for (const note of [["(단위 : 천 원)"], ["금액 단위", "백만원"], ["통화: USD"]]) {
      expect.soft(card([note, ...table])).toMatchObject({rows: [], issue: expect.stringMatching(/원화|단위/)});
    }
    expect(card([["(단위:원)"], ...table]).rows.map(r => r.total)).toEqual([11]);
  }
});

it("공급가액과 세액의 천원 표기를 설명 괄호로 지우지 않는다", () => {
  const table = parseTable([["작성일자", "상호", "공급가액(천원)", "세액(천원)", "합계(천원)"],
    ["20251201", "합성문구", 10, 1, 11]], "매입세금계산서.csv");
  expect(table).toMatchObject({rows: [], issue: expect.stringMatching(/원화|단위/)});
});

it("원 표시가 당월 청구액에만 있어도 국내 할부 승인금액을 쓴다", () => {
  for (const billed of ["청구금액", "청구금액(원)", "원화청구금액"]) {
    for (const approved of ["승인금액", "승인금액(원)"]) {
      const t = card([["이용일", "가맹점", "할부개월", billed, approved, "사용포인트", "할인쿠폰"],
        ["20251201", "합성문구", 3, 11000, 33000, 20, 1000]]);
      expect.soft(t.rows).toMatchObject([{total: 33000, check: undefined}]);
    }
  }
});

it("통장과 매출표에서 통화 단위가 다른 줄만 뺀다", () => {
  for (const [h,values] of [
    [["거래일자","출금액","입금액","거래내용"], [20,0,"합성문구"]],
    [["일자","실매출","카드","현금","간편결제"], [20,20,0,0]],
    [["매출인식월","총매출액","신용카드","기타"], [20,20,0]]
  ] as const) {
    const date = h[0] === "매출인식월" ? "2026-12" : "20261201";
    const result = parseTable([[...h,"통화"],[date,...values,"USD"],[date,...values,"KRW"]],"내역.xls")!;
    expect.soft(result.rows.map(r => r.total)).toEqual([20]);
    expect.soft(result.issue).toContain("원화");
  }
});

it("날짜가 있는 합계·소계 줄과 안내문은 거래나 통장 부호의 근거가 아니다", () => {
  const day = "20270105";
  expect.soft(card([["이용일","가맹점","이용금액"],[day,"합계상회",11000],[day,"소 계",11000]]).rows.map(r => r.total)).toEqual([11000]);
  const bank = (footer: Cell[]) => parseTable([["거래일","구분","거래금액","잔액"],[day,"출금",11000,500],footer],"통장.xlsx")!;
  expect.soft(bank([day,"합계",11000,500]).rows.map(r => r.total)).toEqual([11000]);
  expect.soft(bank(["합계","",-11000]).rows.map(r => r.total)).toEqual([11000]);
  const toss = parseTable([["구분","결제수단","합계"],["신용·체크카드","카드",11000],["","소계",11000]],"토스페이먼츠 2027-01.xlsx")!;
  expect.soft(toss.rows.map(r => r.total)).toEqual([11000]);
});

it("열 순서와 날짜 표시가 달라도 같은 면세 거래를 읽는다", () => {
  for (const date of [46392,20270105,"27.1.5","2027-01-05 오후 1:03"]) {
    const cells = [["이용일자",date],["가맹점명","합성문구"],["이용금액","1,100.00"],["공급가액",1100],["세액",""],["봉사료",0]];
    for (const columns of [cells,[...cells].reverse()]) {
      const r = card([["조회 안내"],columns.map(c=>c[0]),[],columns.map(c=>c[1]),["조회가 끝났습니다"]]);
      expect(r.rows).toMatchObject([{date:"2027-01-05",total:1100,vat:0}]);
    }
  }
});

it("방향을 알 수 없는 통장 거래가 카드 사용액으로 바뀌지 않는다", () => {
  const r = parseTable([["거래일자","내용","거래금액","잔액"],["20261202","합성문구",10000,50000]], "사용내역.csv");
  expect(r?.rows).toEqual([]);
  expect(r?.issue).toMatch(/입금|출금/);
});

it("부호가 섞인 통장에서 명시한 출금 방향이 입금으로 뒤집히지 않는다", () => {
  const r = parseTable([["거래일자","내용","거래금액","잔액","구분"],
    ["20261202","합성문구",-10000,50000,"출금"],["20261203","합성철물",20000,30000,"출금"]],"통장.xls")!;
  expect(r.rows.map(row => row.total)).toEqual([10000,20000]);
  expect(r.deposits?.total).toBe(0);
});

it("봉사료가 따로 있고 총액이 없으면 공급가와 세액만 결제액으로 확정하지 않는다", () => {
  const read = (tip: Cell) => card([["이용일","가맹점","공급가액","부가세","봉사료"],
    ["20261202","합성문구",10000,1000,tip]]).rows[0]!;
  expect(read(2000).check).toContain("봉사료");
  expect(read(0).check).toBeUndefined();
});

it("적립 포인트 열이 옆에 있어도 원화 결제는 그대로 읽는다", () => {
  for (const points of ["적립예정금액(포인트)","포인트사용금액(P)"]) {
    const r = card([["이용일","가맹점","이용금액",points],["20270105","합성점",28000,280]]);
    expect(r.rows).toMatchObject([{total:28000,check:undefined}]);
    expect(r.issue).toBeUndefined();
  }
});
