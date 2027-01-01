import { expect, it } from "vitest";
import { addEntries, createBook, entriesFromTable, removeDoc, parseTable, type Book, type TableRow } from "../index";

const day = "2026-09-04";
const base: TableRow = { date:day, direction:"purchase", merchant:"합성문구", evidence:"card", supply:10000, vat:1000, total:11000, hint:"" };
const put = (book: Book, id: string, rows: TableRow[]) => addEntries(book,entriesFromTable(book,structuredClone(rows),id));
const sum = (book: Book, direction = "purchase") => book.entries.reduce((n,r) => n + (r.direction === direction && !r.check ? r.total : 0), 0);

it("번호 없는 같은 금액보다 일치하는 승인번호를 먼저 연결한다", () => {
  const book = createBook(day);
  const a = {...base, approvalNo:"900001"}, b = {...base, approvalNo:"900002"};
  put(book,"both",[base,b]);
  put(book,"second",[b]);
  put(book,"first",[a]);
  expect(sum(book)).toBe(22000);
  expect(book.entries.map(e => e.approvalNo)).toEqual(["900001","900002"]);
  removeDoc(book,"second");
  put(book,"second",[b]);
  expect(sum(book)).toBe(22000);
});

it("같은 금액의 두 결제 중 원승인이 다른 두 취소를 하나로 합치지 않는다", () => {
  const book = createBook(day);
  for (const id of ["900001","900002"]) {
    put(book,"paid"+id,[{...base,approvalNo:id}]);
    put(book,"refund"+id,[{...base,originalApprovalNo:id,total:-11000,supply:-10000,vat:-1000}]);
  }
  expect(sum(book)).toBe(0);
});

it("같은 파일 뒤에 적힌 일치 승인도 번호 없는 줄보다 우선한다", () => {
  const book = createBook(day);
  const a = {...base, approvalNo:"900001"}, b = {...base, approvalNo:"900002"};
  put(book,"cards",[a,b]);
  put(book,"other",[base,a]);
  expect(sum(book)).toBe(22000);
  expect(book.entries.map(e => e.docIds)).toEqual([["cards","other"],["cards","other"]]);
});
