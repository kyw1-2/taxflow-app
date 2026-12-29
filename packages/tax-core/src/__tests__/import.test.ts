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
