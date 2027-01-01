import { expect, it } from "vitest";
import { extractDocument, ingestExtraction, createBook } from "../index";

const slip = (...lines: string[]) => extractDocument([["신용카드 매출전표","합성문구","거래일 2026-11-20",...lines]]);

it("다음 줄 합계와 봉사료의 끊긴 숫자를 확정하지 않는다", () => {
  for (const lines of [["합계","1O,000"],["합계","11000O"],["합계","11000","승인금액 22000"],
    ["합계 11,000-"],["공급가액 10000","부가세 1000","봉사료 50O0"],["공급가액 10000","부가세 1000","면세금액 5O0"]]) {
    const book = createBook("2026-12-31");
    const result = ingestExtraction(book, slip(...lines),"receipt","2026-12-31");
    expect.soft(result.doc.status, lines.join("/")).not.toBe("done");
  }
});

it("합계 옆의 전화·카드·승인번호와 점으로 찍힌 천 단위는 금액을 바꾸지 않는다", () => {
  for (const lines of [["합계","11. 000원"],["합계 11,000 전화 02-0000-0000"],
    ["합계 11,000 카드번호 0000-00**-****-0000"],["합계 11,000 승인번호 99999999"]]) {
    const r = slip(...lines);
    expect([r.total,r.check]).toEqual([11000,undefined]);
  }
});

it("계산서에서 두 금액 끝의 O가 같이 잘려 비율이 맞아도 보류한다", () => {
  const invoice = (money: string) => extractDocument([["전자세금계산서","공급자 합성문구","작성일자 공급가액 세액","2026-11-20 "+money]]);
  expect(invoice("10000O 1000O").check).toBeTruthy();
  expect(invoice("100000 10000").total).toBe(110000);
  expect(invoice("100000 10000").check).toBeUndefined();
});

it("합계가 또렷해도 외화 금액은 원으로 넣지 않는다", () => {
  for (const lines of [["합계 $20"],["TOTAL 20 USD"],["결제금액","EUR 20"],["합계 20 JPY"]]) {
    const r = slip(...lines);
    expect.soft(r.check, lines.join("/")).toContain("원화");
    expect.soft(r.total).toBe(0);
  }
  expect(slip("현지 통화 USD 20","결제금액 28,000원").total).toBe(28000);
});

it("계산서 줄의 품목 이름과 세로줄은 깨진 금액으로 보지 않는다", () => {
  for (const line of ["2026-11-20 생수10l 100000 10000","2026-11-20|100000|10000"]) {
    const r = extractDocument([["전자세금계산서","공급자 합성문구","작성일자 공급가액 세액",line]]);
    expect.soft([r.total,r.check], line).toEqual([110000,undefined]);
  }
});
