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
