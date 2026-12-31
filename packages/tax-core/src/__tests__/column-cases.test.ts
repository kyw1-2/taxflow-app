import { expect, it } from "vitest";
import { extractDocument, parseTable } from "../index";

const date = "2026-06-30", later = "2026-07-03";
it("승인일과 승인금액을 할부 청구일·금액과 구별한다", () => {
  const row = parseTable([["결제일자", "승인일자", "가맹점", "결제금액(원)", "승인금액"],
    [later, date, "잎맥공구", 11_000, 110_000]], "카드이용내역.xlsx")!.rows[0]!;
  expect([row.date, row.total, row.check]).toEqual([date, 110_000, undefined]);
});

it("원승인 1건과 부분 취소 3건을 전액 취소 표시로 오인하지 않는다", () => {
  const rows = parseTable([["이용일", "가맹점", "이용금액", "거래상태", "승인번호", "원승인번호"],
    [date, "잔물결문구", 110_000, "승인", "951752"],
    ...[10_000, 20_000, 30_000].map((n, i) => [later, "잔물결문구", n, "부분취소", `83651${i}`, "951752"])], "카드이용내역.xlsx")!.rows;
  expect(rows.filter(r => !r.check).reduce((s, r) => s + r.total, 0)).toBe(50_000);
});

it("부분취소 전표의 양수 승인금액은 새 매입이 아니다", () => {
  const receipt = extractDocument([["신용카드 매출전표", "거래구분 부분취소", "가맹점명 새벽섬문구", `승인일시 ${date}`, "승인금액 11,000원", "부가세 1,000원"]]);
  expect(receipt.total).toBe(0);
});

it("인쇄 날짜보다 승인일을 우선한다", () => {
  const receipt = extractDocument([["신용카드 매출전표", `출력일 ${later}`, "가맹점명 새벽섬문구", `승인일시 ${date}`, "승인금액 11,000원", "부가세 1,000원"]]);
  expect([receipt.date, receipt.total]).toEqual([date, 11_000]);
});
