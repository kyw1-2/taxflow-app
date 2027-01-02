import { describe, expect, it } from "vitest";
import {
  addEntries, calculatePersonal, calculateVat, createBook, createPersonalBook, entriesFromTable,
  ingestPersonal, isBizNo, markPayEdits, patchEntry, removeDoc, removePersonalDoc, type Extraction, type TableRow,
} from "../index";

const today = "2026-10-05", biz = (nine: string) => Array.from({ length: 10 }, (_, d) => nine + d).find(isBizNo)!;
const idA = biz("123456789"), idB = biz("123456788");
const base = { payer: "합성상사", payerNo: idA, gross: 1_000_000, tax: 10_000, pension: 0, health: 0, employment: 0 };
const statement = (patch: Partial<NonNullable<Extraction["pay"]>>, type: Extraction["type"] = "wage_statement"): Extraction => ({
  type, merchant: "합성상사", evidence: "etc", date: today, supply: 0, vat: 0, total: 0, hint: "", pay: { ...base, ...(type === "freelance_statement" && {paidOn:today}), ...patch },
});

describe("지급자료의 실제 지급자·비용·업종", () => {
  it.each([[idA,idB],[idB,idA]])("같은 이름, 날짜, 금액이라도 다른 사업자 두 곳의 급여를 모두 센다", (a,b) => {
    const book = createPersonalBook(today);
    ingestPersonal(book,statement({payerNo:a}),"one",today);
    const other = ingestPersonal(book,statement({payerNo:b}),"two",today);
    expect(other.doc.duplicateCount).toBe(0);
    expect(book.pays).toHaveLength(2);
    expect(calculatePersonal(book).gross).toBe(2_000_000);
    const unclear = ingestPersonal(book,statement({payerNo:undefined}),"unclear",today);
    expect(unclear.doc.status).toBe("check");
    expect(calculatePersonal(book).gross).toBe(2_000_000);
  });

  it("같은 사업자번호 표기와 회사명 차이를 흡수하고 원본 삭제 시 남은 회사명을 복원한다", () => {
    const book = createPersonalBook(today);
    const formatted = idA.slice(0,3) + "-" + idA.slice(3,5) + "-" + idA.slice(5);
    ingestPersonal(book,statement({payer:"가상A",payerNo:formatted}),"a",today);
    const two = ingestPersonal(book,statement({payer:"가상B",payerNo:idA}),"b",today);
    expect(two.doc.duplicateCount).toBe(1);
    expect(calculatePersonal(book).gross).toBe(1_000_000);
    removePersonalDoc(book,"a");
    expect(book.pays[0]).toMatchObject({payer:"가상B",payerNo:idA});
    expect(book.person).toMatchObject({company:"가상B",companyNo:idA});
  });

  it("번호가 없던 단일 지급처의 보완 정보는 원본 문서 수명만큼만 유지한다", () => {
    const book = createPersonalBook(today);
    ingestPersonal(book,statement({payerNo:undefined}),"a",today);
    ingestPersonal(book,statement({payerNo:idA}),"b",today);
    expect(book.pays[0]?.payerNo).toBe(idA);
    expect(book.person.companyNo).toBe(idA);
    removePersonalDoc(book,"b");
    expect(book.pays[0]?.payerNo).toBeUndefined();
    expect(book.person.companyNo).toBe("");
  });

  it.each([[0,200_000], [200_000,0]])("기타소득 필요경비 0원과 다른 값은 덮지 않고 보류한다", (a,b) => {
    const book = createPersonalBook(today);
    ingestPersonal(book,statement({cost:a},"other_statement"),"a",today);
    const merged = ingestPersonal(book,statement({cost:b},"other_statement"),"b",today);
    expect(merged.doc.status).toBe("check");
    expect(book.pays[0]?.check).toContain("필요경비");
    expect(book.pays[0]?.cost).toBeUndefined();
    removePersonalDoc(book,"a");
    expect(book.pays[0]).toMatchObject({cost:b,docIds:["b"]});
    expect(book.pays[0]?.check).toBeUndefined();
  });

  it("사용자가 고친 비용은 원본을 제거해도 덮어쓰지 않는다", () => {
    const book = createPersonalBook(today);
    ingestPersonal(book,statement({cost:0},"other_statement"),"a",today);
    ingestPersonal(book,statement({cost:100_000},"other_statement"),"b",today);
    const p=book.pays[0]!;
    markPayEdits(p,{cost:21_000}); p.cost=21_000; delete p.check;
    removePersonalDoc(book,"b");
    expect(book.pays[0]?.cost).toBe(21_000);
  });

  it("같은 귀속 표시·같은 지급자의 2회 지급이라도 실제 지급일이 다르면 모두 남긴다", () => {
    const book = createPersonalBook(today);
    for (const [doc,day] of [["a","2026-10-01"],["b","2026-10-02"],["copy","2026-10-01"]]) {
      ingestPersonal(book,statement({industry:"940926",paidOn:day},"freelance_statement"),doc,today);
    }
    expect(book.pays.map(p=>p.docIds)).toEqual([["a","copy"],["b"]]);
    expect(calculatePersonal(book).freelance).toBe(2_000_000);
  });

  it.each([true,false])("실지급일이 없는 사본을 금액만으로 확정하지 않고 원본 삭제 후 보류를 재평가 (%s)", datedFirst => {
    const book=createPersonalBook(today);
    const dated=statement({industry:"940926",paidOn:today},"freelance_statement");
    const undated=statement({industry:"940926",paidOn:undefined},"freelance_statement");
    ingestPersonal(book,datedFirst?dated:undated,"one",today);
    const next=ingestPersonal(book,datedFirst?undated:dated,"two",today);
    expect(next.doc.status).toBe("check");
    expect(book.pays).toHaveLength(2);
    expect(calculatePersonal(book).freelance).toBe(1_000_000);
    removePersonalDoc(book,"one");
    expect(book.pays.map(p=>[p.docIds,p.check,p.paidOn])).toEqual([[["two"],undefined,datedFirst?undefined:today]]);
    expect(calculatePersonal(book).freelance).toBe(1_000_000);
  });

  it("서로 다른 업종의 중복으로 보이는 영수증은 원본 대조 후 사용한다", () => {
    const book = createPersonalBook(today);
    ingestPersonal(book,statement({industry:"940906"},"freelance_statement"),"a",today);
    ingestPersonal(book,statement({industry:"940909"},"freelance_statement"),"b",today);
    expect(book.pays[0]?.industry).toBeUndefined();
    expect(book.pays[0]?.check).toContain("업종");
    removePersonalDoc(book,"a");
    expect(book.pays[0]?.industry).toBe("940909");
    expect(book.pays[0]?.check).toBeUndefined();
  });
});

const receipts: Record<"simple" | "invoice", TableRow> = {
  simple: {date:today,direction:"purchase",merchant:"합성문구",hint:"문구",evidence:"simple_receipt",
    total:11_000,supply:11_000,vat:0,vatMissing:true},
  invoice: {date:today,direction:"purchase",merchant:"합성문구",hint:"문구",evidence:"tax_invoice",
    total:11_000,supply:10_000,vat:1_000,electronic:true},
};
const buy = (order: readonly (keyof typeof receipts)[]) => {
  const book = createBook(today);
  book.period={year:2026,half:2};
  for (const key of order) addEntries(book,entriesFromTable(book,[receipts[key]],key));
  return book;
};
describe("거래 증빙을 원본별로 복원한다", () => {
  it.each([["simple","invoice"],["invoice","simple"]] as const)("원본 순서 %s,%s일 때 같은 부가세; 어느 한쪽을 지워도 남은 증빙과 일치", (a,b) => {
    const book=buy([a,b]);
    expect(book.entries).toHaveLength(1);
    expect(book.entries[0]?.evidence).toBe("tax_invoice");
    expect(calculateVat(book).inputVat).toBe(1_000);
    for (const keep of ["simple","invoice"] as const) {
      const clone=structuredClone(book);
      removeDoc(clone,keep==="simple"?"invoice":"simple");
      expect(clone.entries[0]).toMatchObject({evidence:receipts[keep].evidence,docIds:[keep]});
      expect(calculateVat(clone).inputVat).toBe(calculateVat(buy([keep])).inputVat);
    }
  });

  it("사용자가 명시적으로 바꾼 증빙은 새 자료를 붙이거나 지워도 유지", () => {
    const book=buy(["invoice","simple"]);
    patchEntry(book,book.entries[0]!.id,{evidence:"etc"});
    removeDoc(book,"simple");
    expect(book.entries[0]?.evidence).toBe("etc");
    expect(calculateVat(book).inputVat).toBe(0);
  });

  it("동일 금액의 과세·면세 계산서 원본이 서로 충돌하면 종류를 추정하지 않는다", () => {
    const book=buy(["invoice"]);
    addEntries(book,entriesFromTable(book,[{...receipts.invoice,evidence:"invoice"}],"exempt"));
    expect(book.entries[0]?.check).toBeTruthy();
    expect(calculateVat(book).inputVat).toBe(0);
    removeDoc(book,"exempt");
    expect(book.entries[0]?.check).toBeUndefined();
    expect(calculateVat(book).inputVat).toBe(1_000);
  });
});
