import { expect, it } from "vitest";
import { addEntries, calculateIncome, createBook, entriesFromTable, parseTable, type TableRow } from "../index";

const date = "2026-09-18";
it.each([["구름A", "구름B", 20_000], ["구름A", "구름A", 10_000]])("포스 %s와 %s의 동일 금액 매출", (first, second, revenue) => {
  const b = createBook(date);
  for (const [i, store] of [first, second].entries()) {
    const table = parseTable([["매출일자", "StoreID", "실매출", "카드", "현금", "간편결제"], [date, store, 11_000, 11_000, 0, 0]], "포스.xlsx")!;
    addEntries(b, entriesFromTable(b, table.rows, String(i)));
  }
  expect(calculateIncome(b).revenue).toBe(revenue);
});

it("2.9에서 올린 이름 없는 포스 매출과 같은 날의 새 파일을 두 번 세지 않는다", () => {
  const b = createBook(date);
  for (const id of ["old", "new"]) {
    const table = parseTable([["매출일자", "StoreID", "실매출", "카드", "현금", "간편결제"], [date, "구름A", 11_000, 11_000, 0, 0]], "포스.xlsx")!;
    const rows = entriesFromTable(b, table.rows, id);
    if (id === "old") for (const e of rows) delete e.sales!.store;
    addEntries(b, rows);
  }
  expect(calculateIncome(b).revenue).toBe(10_000);
});

// 간편결제는 카드사 자료에 대행사 번호, 홈택스 자료에 가게 번호가 적힐 수 있다.
it.each([[date, "0000000015", 1], ["2026-09-19", "0000000015", 1], ["2026-09-19", "0000000000", 1]])(
  "승인번호와 금액이 같으면 가맹점 번호가 달라도 한 결제다 %s %s", (next, merchantNo, count) => {
    const b = createBook(date);
    const row: TableRow = { direction: "purchase", evidence: "card", merchant: "구름문구", date, merchantNo: "0000000000",
      hint: "", supply: 10_000, vat: 1_000, total: 11_000, approvalNo: "450791" };
    addEntries(b, entriesFromTable(b, [row], "one"));
    addEntries(b, entriesFromTable(b, [{ ...row, merchantNo, date: next }], "two"));
    expect(b.entries).toHaveLength(count);
  });
