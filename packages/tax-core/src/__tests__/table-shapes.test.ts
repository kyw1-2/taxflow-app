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
