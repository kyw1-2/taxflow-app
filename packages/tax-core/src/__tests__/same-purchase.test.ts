import { expect, it } from "vitest";
import { addEntries, createBook, entriesFromTable, parseTable, sameCard, settlePeriod } from "../index";

const table = (name: string, rows: (string | number)[][]) => parseTable(rows, name)!.rows;
const HEAD = ["이용일", "가맹점명", "이용금액", "승인번호", "카드번호"];

it("카드번호 표기와 승인번호 앞자리 0만 다른 같은 결제는 한 번만 센다", () => {
  const book = createBook("2026-12-30");
  addEntries(book, entriesFromTable(book, table("카드 이용내역.xlsx", [HEAD, ["2026-08-01", "문구점", "11,000", "00123456", "본인 1234"]]), "d1"));
  const again = addEntries(book, entriesFromTable(book, table("카드 이용내역.xlsx", [HEAD, ["2026-08-01", "문구점", "11,000", "123456", "4567-12**-****-1234"]]), "d2"));
  expect([book.entries.length, again.duplicates]).toEqual([1, 1]);
  const other = addEntries(book, entriesFromTable(book, table("카드 이용내역.xlsx", [HEAD, ["2026-08-01", "문구점", "11,000", "", "4567-12**-****-9999"]]), "d3"));
  expect(other.duplicates).toBe(0);
});

it("보이는 숫자가 어긋날 때만 다른 카드로 본다", () => {
  expect(sameCard("4567-12**-****-1234", "4567 1234 5678 1234")).toBe(true);
  expect(sameCard("4567-12**-****-123*", "본인 1234")).toBe(true);
  expect(sameCard("4567-12**-****-1234", "4567-99**-****-1234")).toBe(false);
  expect(sameCard("본인 1234", "가족 5678")).toBe(false);
});

it("1월 영수증이 신고 중인 지난 하반기를 밀어내지 않는다", () => {
  for (const order of [["2026-10-01", "2027-01-05"], ["2027-01-05", "2026-10-01"]]) {
    const book = createBook("2027-01-10");
    order.forEach((date, i) => {
      addEntries(book, entriesFromTable(book, table("카드 이용내역.xlsx", [HEAD, [date, "가게", "5,000", "", ""]]), `d${i}`));
      settlePeriod(book, "2027-01-10");
    });
    expect(book.period).toEqual({ year: 2026, half: 2 });
  }
});
