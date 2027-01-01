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

it("다른 승인 한 건이 취소돼도 남은 결제와 계산서는 한 번만 센다", () => {
  const b = createBook(day);
  put(b,"card",[{...base,approvalNo:"900001"},{...base,approvalNo:"900002"}]);
  put(b,"cancel",[{...base,date:"2026-09-05",approvalNo:"900001",total:-11000,supply:-10000,vat:-1000}]);
  put(b,"invoice",[{...base,date:"2026-09-06",evidence:"tax_invoice",approvalNo:"TEST900003"}]);
  expect(sum(b)).toBe(11000);
});

it("합성 장부 240개에서 카드·계산서·통장·매출표 순서와 삭제 후 복원이 합계를 바꾸지 않는다", () => {
  let seed = 20270105;
  const random = (n: number) => (seed = (Math.imul(seed,1664525) + 1013904223) >>> 0) % n;
  for (let i=0; i<240; i++) {
    const b = createBook(day);
    const vat = 100 + random(10000), total = vat * 11;
    const row = {...base,total,vat,supply:total-vat};
    const docs: Record<string,TableRow[]> = {
      card: [{...row,approvalNo:"900001"},{...row,approvalNo:"900002"}],
      invoice: [{...row,evidence:"tax_invoice",approvalNo:"TEST900003",date:"2026-09-06"}],
      bank: parseTable([["거래일","거래내용","출금액","입금액"],[day,row.merchant,total,0]],"통장.xls")!.rows,
      cancel: [{...row,date:"2026-09-05",approvalNo:"900001",total:-total,supply:-row.supply,vat:-vat}],
      pos: parseTable([["일자","실매출","카드","현금","간편결제"],[day,total,total,0,0]],"포스.xls")!.rows,
      home: parseTable([["승인년월","자료구분","매출액계","신용카드결제","구매전용카드결제","비과세금액"],["202609","신용카드자료",total,total,0,0]],"매출.xls")!.rows,
    };
    const keys = Object.keys(docs);
    while (keys.length) {
      const key = keys.splice(random(keys.length),1)[0]!;
      put(b,key,docs[key]!);
    }
    expect([sum(b),sum(b,"sale")]).toEqual([total,total]);
    const key = Object.keys(docs)[random(6)]!;
    removeDoc(b,key);
    put(b,key,docs[key]!);
    expect([sum(b),sum(b,"sale")]).toEqual([total,total]);
  }
});
