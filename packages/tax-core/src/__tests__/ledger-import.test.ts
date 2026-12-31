import { expect, it } from "vitest";
import { addEntries, createBook, entriesFromTable, flipDoc, inYear, parseTable, patchEntry, reconcileCards, removeDoc } from "../index";

const bookOf = () => createBook("2026-10-01");
const card = (...rows: (number|string)[][]) => parseTable([
  ["이용일","가맹점","이용금액","거래상태","승인번호","원승인번호","카드번호"], ...rows], "카드이용내역.csv")!.rows;
const approval = ["2026-07-30","문구점",11000,"승인","123456"];
const refund = ["2026-08-02","문구점",11000,"승인취소","123456"];

it("산 돈의 단독 취소는 그대로 빼고, 원승인이 오면 0원이 된다", () => {
  const book = bookOf();
  const rows = card(refund);
  expect(rows[0]?.check).toContain("원승인");
  addEntries(book, entriesFromTable(book, rows, "d2"));
  expect(inYear(book.entries[0]!,2026)).toBe(true);
  addEntries(book, entriesFromTable(book, card(approval), "d1"));
  expect(book.entries.filter(e => inYear(e,2026)).reduce((n,e) => n+e.total,0)).toBe(0);
  expect(book.entries[0]?.check).toBeFalsy();
  removeDoc(book,"d1");
  expect(book.entries[0]).toMatchObject({ total: -11000 });
  expect(book.entries[0]?.check).toBeFalsy();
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

function merged() {
  const book = bookOf();
  const row = card(approval)[0]!;
  addEntries(book, entriesFromTable(book,[{ ...row, approvalNo: undefined }],"d1"));
  addEntries(book, entriesFromTable(book,[{ ...row, supply: 10000, vat: 1000, vatMissing: undefined,
    vatBlocked: "불공제", registered: true, cardNo: "1111", merchantNo: "가상번호" }],"d2"));
  expect(book.entries).toHaveLength(1);
  expect(book.entries[0]?.vat).toBe(1000);
  return JSON.parse(JSON.stringify(book)) as typeof book;
}
it("삭제한 원본의 세액과 식별값만 회수", () => {
  const book = merged();
  patchEntry(book, book.entries[0]!.id, { use: "personal" });
  removeDoc(book, "d2");
  const e = book.entries[0]!;
  expect(e).toMatchObject({ supply: 11000, vat: 0, vatMissing: true, use: "personal" });
  expect([e.vatBlocked, e.approvalNo, e.cardNo, e.merchantNo, e.registered].filter(Boolean)).toEqual([]);
  const reverse = merged();
  removeDoc(reverse, "d1");
  expect(reverse.entries[0]).toMatchObject({ vat: 1000, approvalNo: "123456" });
});
it("직접 쓴 금액 보존과 원본 충돌 해소", () => {
  const book = merged();
  patchEntry(book,book.entries[0]!.id,{ supply: 10500, vat: 500 });
  removeDoc(book, "d2");
  expect(book.entries[0]).toMatchObject({ supply: 10500, vat: 500 });
  const conflict = merged();
  addEntries(conflict,entriesFromTable(conflict,[{ ...card(approval)[0]!, vatMissing: undefined, supply: 10500, vat: 500 }],"d3"));
  expect(conflict.entries[0]?.check).toBeTruthy();
  removeDoc(conflict,"d2");
  expect(conflict.entries[0]?.check).toBeFalsy();
  expect(conflict.entries[0]?.vat).toBe(500);
});

it("방향 변경은 단일 미수정 거래만", () => {
  const book = merged();
  const extra = entriesFromTable(book,card(["2026-08-01","가게",222],["2026-08-02","가게",333]),"d1");
  addEntries(book, extra);
  patchEntry(book,extra[0]!.id,{ merchant: "수정" });
  expect(flipDoc(book,"d1")).toBe(1);
  expect(book.entries.map(e => e.direction)).toEqual(["purchase","purchase","sale"]);
  expect(extra[1]?.check).toBeTruthy();
  flipDoc(book,"d1");
  expect(extra[1]?.check).toBeFalsy();
});

it("반복 가맹점은 승인번호로 바로 대조", () => {
  let reads = 0;
  const rows = Array.from({ length: 200 }, (_,i) => [11000,-11000].map(total => ({
    date: "2025-02-01", merchant: "가게", total, direction: "purchase" as const, evidence: "card" as const,
    get approvalNo() { reads++; return String(100000+i); }, check: undefined,
  }))).flat();
  reconcileCards(rows);
  expect(rows.some(row => row.check)).toBe(false);
  expect(reads).toBeLessThan(rows.length * 20);
});
