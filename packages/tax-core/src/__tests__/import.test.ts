import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { readDocument } from "../../../../services/api/src/read";
import { parseTable } from "../index";

describe("표 날짜", () => {
  it("엑셀 1900·1904 날짜와 표시 형식", async () => {
    for (const date1904 of [false, true]) {
      const book = XLSX.utils.book_new();
      book.Workbook = { WBProps: { date1904 } };
      const sheet = XLSX.utils.aoa_to_sheet([["이용일", "가맹점명", "이용금액"], ...["m/d/yy","mm/dd"].map(z =>
        [{ t: "n", v: 46237.99 - (date1904 ? 1462 : 0), z }, "가게", 11000])]);
      XLSX.utils.book_append_sheet(book, sheet, "내역");
      const read = await readDocument(XLSX.write(book, { type: "buffer" }), "카드이용내역.xlsx");
      if (read.kind !== "table") throw Error();
      expect(parseTable(read.sheets[0]!, "카드이용내역.xlsx")?.rows.map(r => r.date)).toEqual(["2026-08-03","2026-08-03"]);
    }
    expect(parseTable([["이용일","가맹점","이용금액"],["8/3/26","가게",11000]], "이용내역.csv")?.rows.length ?? 0).toBe(0);
  });
});

it("깊은 머리글과 조회기간 연도", () => {
  const rows = [["이용일","가맹점","금액"],["08.02","가게",11000]];
  const read = (title: string) => parseTable([...Array(25).fill(["안내"]), [title], ...rows], "이용내역.csv");
  expect(read("조회기간 2026.01.01~2026.12.31")?.rows[0]?.date).toBe("2026-08-02");
  expect(read("조회기간 2025.12~2026.01")?.issue).toContain("연도");
  expect(read("")?.issue).toContain("연도");
  expect(parseTable([...rows,["2026-07-21","가게",22]],"이용내역.csv")).toMatchObject({ skipped: 1, issue: expect.stringContaining("연도") });
});

it("외화는 원화 환산액만", () => {
  const read = (currency: string, krw?: string) => parseTable([
    ["이용일","가맹점","통화","이용금액", ...(krw ? ["원화환산금액"] : [])],
    ["2026-08-02","가게",currency,"20.00",krw]], "카드이용내역.csv");
  expect(read("USD")?.rows).toEqual([]);
  expect(read("USD")?.issue).toContain("원화");
  expect(read("USD","28,000")?.rows[0]).toMatchObject({ total: 28000, check: undefined });
  expect(read("KRW")?.rows[0]?.total).toBe(20);
  expect(parseTable([["이용일","가맹점","이용금액(USD)"],["2026-08-02","가게",20]], "해외이용내역.csv")?.issue).toContain("원화");
});

it("할부 이용금액 우선과 거래금액 충돌", () => {
  const read = (other: string) => parseTable([["이용일","가맹점",other,"이용금액"],
    ["2026-08-02","가게",11000,33000]], "카드이용내역.csv")!.rows[0]!;
  expect(read("결제금액")).toMatchObject({ total: 33000, check: undefined });
  expect(read("결제금액(이번 달 청구액)").total).toBe(33000);
  expect(read("승인금액").check).toBeTruthy();
});

it("청구 명세서 방향과 원화 단위의 할부 열", () => {
  const result = parseTable([["이용일","가맹점","이용금액","결제금액(원)"],["2026-04-05","가게",33000,11000]], "신용카드 이용대금명세서.xlsx")!;
  expect(result.rows[0]?.total).toBe(33000);
  expect(result.unsure).toBe(false);
  expect(parseTable([["이용일","가맹점","이용금액","승인금액(원)"],["2026-04-05","가게",33000,11000]], "카드사용내역.csv")?.rows[0]?.check).toBeTruthy();
});

it("발급일을 거래연도로 쓰지 않고 조회기간을 우선", () => {
  const read = (title: string) => parseTable([["출력일 2026-01-05"],[title],["이용일","가맹점","금액"],["12.23","가게",33000]],"카드이용내역.csv");
  expect(read("")?.rows.length).toBe(0);
  expect(read("조회기간 2025.12.01~2025.12.31")?.rows[0]?.date).toBe("2025-12-23");
});
