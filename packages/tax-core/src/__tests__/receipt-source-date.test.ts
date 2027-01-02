import { describe, expect, it } from "vitest";
import {
  DATE_CONFLICT, RECEIPT_OVERLAP_CHECK, addEntries, calculatePersonal, calculateVat, createBook,
  createPersonalBook, entriesFromTable, ingestPersonal, patchEntry, removeDoc, removePersonalDoc,
  type Book, type DeductItem, type Extraction, type PersonalBook, type TableRow,
} from "../index";

const a="2026-12-31", b="2027-01-01", today="2027-02-05";
const row:TableRow={direction:"purchase",evidence:"card",merchant:"합성문구",hint:"",supply:10000,vat:1000,total:11000,
  approvalNo:"11111111",cardNo:"1234-56**-****-7890",date:a};
const put=(book:Book,date:string,doc:string)=>addEntries(book,entriesFromTable(book,[{...row,date}],doc));
const vat=(book:Book,year:number,half:1|2)=>calculateVat({...book,period:{year,half}}).inputVat;

describe("같은 승인 자료의 귀속일 근거",()=>{
  it.each([[a,b],[b,a]])("회계연도·반기 경계의 등록 순서 독립, 각 원본 삭제 시 날짜 복원 (%s,%s)",(first,second)=>{
    const book=createBook(today);
    put(book,first,"one");expect(put(book,second,"two").duplicates).toBe(1);
    expect(book.entries).toHaveLength(1);
    expect(book.entries[0]).toMatchObject({check:DATE_CONFLICT});
    expect(book.entries[0]?.sources?.map(s=>s.date)).toEqual([first,second]);
    expect(vat(book,2026,2)).toBe(0);expect(vat(book,2027,1)).toBe(0);
    for (const [removed,remain] of [["one",second],["two",first]]) {
      const copy=structuredClone(book);
      removeDoc(copy,removed!);
      expect(copy.entries[0]?.date).toBe(remain);
      expect(copy.entries[0]?.check).toBeUndefined();
      expect(vat(copy,2026,2)).toBe(remain===a?1000:0);
      expect(vat(copy,2027,1)).toBe(remain===b?1000:0);
    }
  });

  it.each([["2026-12-28",a],[a,"2026-12-28"]])("승인일과 매입일이 같은 반기면 묻지 않고 이른 날로 적는다 (%s,%s)",(first,second)=>{
    const book=createBook(today);
    put(book,first,"one");put(book,second,"two");
    expect(book.entries).toHaveLength(1);
    expect(book.entries[0]).toMatchObject({date:"2026-12-28"});
    expect(book.entries[0]?.check).toBeUndefined();
    expect(vat(book,2026,2)).toBe(1000);
  });

  it("반기가 갈린 날짜를 확인하면 삭제 후에도 보존된다",()=>{
    const book=createBook(today);
    put(book,a,"one");put(book,b,"two");
    const entry=book.entries[0]!;
    expect(entry.check).toBe(DATE_CONFLICT);
    expect(patchEntry(book,entry.id,{date:a,confirm:true})?.entry).toMatchObject({date:a,dateEdited:true});
    expect(entry.check).toBeUndefined();
    removeDoc(book,"one");
    expect(book.entries[0]).toMatchObject({date:a,dateEdited:true,sources:[{docId:"two",date:b}]});
    expect(vat(book,2026,2)).toBe(1000);
  });

  it("확인할 것이 남은 사진도 승인번호와 금액이 같으면 전처럼 한 건이다",()=>{
    const book=createBook(today);
    addEntries(book,entriesFromTable(book,[{...row,date:"2026-12-02",check:"상호를 확인해 주세요."}],"photo"));
    put(book,"2026-12-01","table");
    expect(book.entries).toHaveLength(1);
  });

  it("사용자가 단일 원본 날짜를 고치기 전에 원본 날짜를 남기고 다음 파일과 합쳐도 수정값을 보존",()=>{
    const book=createBook(today);put(book,a,"one");
    const entry=book.entries[0]!;patchEntry(book,entry.id,{date:"2026-12-30"});
    expect(entry.sources?.[0]?.date).toBe(a);
    put(book,b,"two");
    expect(book.entries).toHaveLength(1);
    expect(book.entries[0]).toMatchObject({date:"2026-12-30",dateEdited:true});
    removeDoc(book,"one");
    expect(book.entries[0]).toMatchObject({date:"2026-12-30",dateEdited:true,sources:[{docId:"two",date:b}]});
  });

  it("기존 형식의 빠진 원본 날짜를 만들어내지 않고, 남은 날짜가 확인되면 복원",()=>{
    const book=createBook(today);put(book,a,"one");
    const first=book.entries[0]!;
    first.sources=[{docId:"one",supply:10000,vat:1000,evidence:"card"}];
    put(book,b,"two");
    expect(first.sources?.[0]?.date).toBeUndefined();
    expect(first.date).toBe(a);expect(first.check).toBe(DATE_CONFLICT);
    removeDoc(book,"one");
    expect(book.entries[0]).toMatchObject({date:b});
    expect(book.entries[0]?.check).toBeUndefined();
  });

  it("동일 승인에서 날짜 차이 후보가 여러 개면 어느 거래도 덮지 않고 새 원본 보류",()=>{
    const book=createBook(today);put(book,"2026-12-01","a");put(book,"2026-12-13","b");
    put(book,"2026-12-07","c");
    expect(book.entries).toHaveLength(3);
    expect(book.entries.map(e=>e.docIds)).toEqual([["a"],["b"],["c"]]);
    expect(book.entries[2]?.check).toContain("여러 거래일");
  });

  it("거래 날짜 7일 확인을 넘어서는 연쇄 승인 병합을 하지 않는다",()=>{
    const book=createBook(today);put(book,"2026-12-01","a");put(book,"2026-12-07","b");
    put(book,"2026-12-13","c");
    expect(book.entries).toHaveLength(2);
    expect(book.entries[0]?.sources?.map(s=>s.date)).toEqual(["2026-12-01","2026-12-07"]);
  });
});

const receipt:Extraction={type:"card_receipt",merchant:"합성문구",evidence:"card",date:"2026-12-01",
  supply:10000,vat:1000,total:11000,hint:"",cardNo:"1234-56**-****-7890",approvalNo:"11111111"};
const personal=()=>{const book=createPersonalBook("2026-12-31");book.answers.gross=20_000_000;return book;};
const add=(book:PersonalBook,id:string,patch:Partial<Extraction>={})=>ingestPersonal(book,{...receipt,...patch},id,"2026-12-31");
const sum=(book:PersonalBook)=>calculatePersonal(book).card.total;

describe("개인 개별 결제 영수증 원본",()=>{
  it.each([
    {approvalNo:"22222222"},
    {cardNo:"1234-56**-****-8888"},
    {evidence:"cash_receipt",approvalNo:"22222222"},
  ] as Partial<Extraction>[])("같은 상호·날짜·금액이어도 다른 식별자가 있는 실제 두 건을 셈한다 (%j)",patch=>{
    const book=personal();add(book,"one");const two=add(book,"two",patch);
    expect(two.doc.duplicateCount).toBe(0);
    expect(book.items).toHaveLength(2);
    expect(sum(book)).toBe(22000);
    removePersonalDoc(book,"one");
    expect(sum(book)).toBe(11000);
    expect(book.items[0]?.receiptProofs?.[0]?.docId).toBe("two");
  });

  it("일치한 승인 원본은 한 번, 파일별 근거와 수동 수정한 금액은 유지한다",()=>{
    const book=personal();add(book,"one");const entry=book.items[0]!;
    entry.amount=10_500;entry.amountEdited=true;
    expect(add(book,"two",{approvalNo:"011111111"}).doc.duplicateCount).toBe(1);
    expect(book.items).toHaveLength(1);
    expect(sum(book)).toBe(10_500);
    expect(entry.receiptProofs?.map(p=>[p.docId,p.amount])).toEqual([["one",11000],["two",11000]]);
    removePersonalDoc(book,"one");
    expect(book.items[0]?.receiptProofs?.map(p=>p.docId)).toEqual(["two"]);
    expect(sum(book)).toBe(10_500);
  });

  it.each([true,false])("승인번호가 안 보이는 사본은 전처럼 한 건으로 센다 (%s)",knownFirst=>{
    const book=personal();
    add(book,"one",knownFirst?{}:{approvalNo:undefined});
    expect(add(book,"two",knownFirst?{approvalNo:undefined}:{}).doc.duplicateCount).toBe(1);
    expect(book.items).toHaveLength(1);
    expect(sum(book)).toBe(11000);
    removePersonalDoc(book,"one");
    expect(sum(book)).toBe(11000);
  });

  it("번호 없는 사본이 서로 다른 결제 두 건에 맞으면 묻고, 하나를 지우면 풀린다",()=>{
    const book=personal();
    add(book,"one");add(book,"two",{approvalNo:"22222222"});
    expect(add(book,"three",{approvalNo:undefined}).doc.status).toBe("check");
    expect(book.items[2]?.check).toBe(RECEIPT_OVERLAP_CHECK);
    expect(sum(book)).toBe(22000);
    expect(calculatePersonal(book)).toMatchObject({ready:true});
    expect(calculatePersonal(book).reviewReasons).toContain(RECEIPT_OVERLAP_CHECK);
    removePersonalDoc(book,"one");removePersonalDoc(book,"two");
    expect(book.items[0]?.check).toBeUndefined();
    expect(sum(book)).toBe(11000);
  });

  it("식별 정보를 적지 않던 예전 영수증과 같은 새 원본은 전처럼 원본만 연결한다",()=>{
    const book=personal();
    const legacy:DeductItem={id:"legacy",docIds:["one"],date:receipt.date!,name:receipt.merchant,category:"usage",pay:"card",source:"receipt",amount:11000,reason:"legacy"};
    book.items.push(legacy);
    expect(add(book,"two").doc.duplicateCount).toBe(1);
    expect(book.items).toHaveLength(1);
    removePersonalDoc(book,"one");
    expect(book.items[0]?.receiptProofs?.map(p=>p.docId)).toEqual(["two"]);
    expect(sum(book)).toBe(11000);
  });

  it("대조용 근거에 완전한 카드번호를 복제하지 않고 보이는 숫자만 보존",()=>{
    const book=personal();
    const raw="1234567890127890";
    add(book,"one",{cardNo:raw});
    expect(book.items[0]?.receiptProofs?.[0]?.cardNo).toBe("123456******7890");
    expect(JSON.stringify(book)).not.toContain(raw);
    expect(add(book,"copy",{cardNo:"1234-56**-****-7890"}).doc.duplicateCount).toBe(1);
  });

  it("확인되지 않은 날짜·안전하지 않은 금액은 원본 식별값을 만들어내지 않는다",()=>{
    const book=personal();add(book,"missing",{date:null});
    expect(book.items[0]?.receiptProofs?.[0]?.date).toBeNull();
    expect(book.items[0]?.check).toBeTruthy();
    add(book,"invalid-date",{date:"2026-02-30"});
    expect(book.items[1]?.receiptProofs?.[0]?.date).toBeNull();
    expect(book.items[1]?.check).toBeTruthy();
    add(book,"future",{date:"2027-01-01"});
    expect(book.items[2]?.receiptProofs?.[0]?.date).toBe("2027-01-01");
    expect(book.items[2]?.check).toContain("앞날");
    for(const total of [NaN,Infinity,0,1.5,Number.MAX_SAFE_INTEGER+1]) {
      expect(add(book,"bad"+total,{total}).doc.status).toBe("failed");
    }
    expect(book.items).toHaveLength(3);
  });
});
