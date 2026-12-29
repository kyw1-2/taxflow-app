import { expect, it } from "vitest";
import { addEntries, createBook, entriesFromTable, flipDoc, inYear, parseTable, patchEntry, removeDoc } from "../index";

const bookOf = () => createBook("2026-10-01");
const card = (...rows: (number|string)[][]) => parseTable([
  ["이용일","가맹점","이용금액","거래상태","승인번호","원승인번호","카드번호"], ...rows], "카드이용내역.csv")!.rows;
const approval = ["2026-07-30","문구점",11000,"승인","123456"];
const refund = ["2026-08-02","문구점",11000,"승인취소","123456"];

it("단독 취소와 역순 재대조", () => {
  const book = bookOf();
  const rows = card(refund);
  expect(rows[0]?.check).toContain("원승인");
  addEntries(book, entriesFromTable(book, rows, "d2"));
  expect(inYear(book.entries[0]!,2026)).toBe(false);
  addEntries(book, entriesFromTable(book, card(approval), "d1"));
  expect(book.entries.filter(e => inYear(e,2026)).reduce((n,e) => n+e.total,0)).toBe(0);
  expect(book.entries[0]?.check).toBeFalsy();
  removeDoc(book,"d1");
  expect(book.entries[0]?.check).toBeTruthy();
});

it("부분취소 잔액·원승인번호·기존 음수", () => {
  const part = (value: number, id = "123456", original = "") => ["2026-08-01","문구점",value,"부분취소",id,original];
  const rows = card(approval,part(-4000),part(7000,"234567","123456"),part(100));
  expect(rows.map(r => r.total)).toEqual([11000,-4000,-7000,-100]);
  expect(rows.map(r => !!r.check)).toEqual([false,false,false,true]);
  expect(card(approval,part(11000,"234567"))[1]?.check).toBeTruthy();
  expect(card([...approval,"","1111"],[...refund,"","2222"])[1]?.check).toBeTruthy();
  expect(card(refund,approval)[0]?.check).toBeFalsy();
  expect(card(["2026-07-30","문구점",11000],["2026-08-02","문구점",-11000])[1]?.check).toBeFalsy();
  expect(card(["2026-08-02","문구점",-11000])[0]?.check).toBeTruthy();
});
