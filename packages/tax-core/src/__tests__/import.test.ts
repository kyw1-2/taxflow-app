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
