import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { businessFilings, businessForms, calculateIncome, calculateVat, cardSlips, createBook,
  exemptStatus, groupInvoices, ledgerLines, simpleVat, type Entry } from "../index";
import { efileInput } from "../../../../services/api/src/efile";

it("같은 번호를 다르게 적어도 그림·표·파일에서 같은 거래처와 카드로 묶는다", () => {
  const b = createBook("2026-12-31");
  for (const merchantNo of ["000-00-00000","0000000000"]) {
    for (const evidence of ["tax_invoice","card"] as const) {
      b.entries.push({id:String(b.entries.length),docIds:[],date:"2026-10-12",direction:"purchase",merchant:"합성",merchantNo,
        cardNo:merchantNo, supply:1000,vat:100,total:1100,account:"goods",use:"business",reason:"",evidence,electronic:true});
    }
  }
  const file = efileInput(b, {}, "2027-01-02");
  expect(file.input.purchases).toMatchObject({tax_invoices:{electronic:{partners:1,count:2,supply:2000,tax:200}}});
  expect(groupInvoices(b,"purchase").electronic).toHaveLength(1);
  expect(cardSlips(b).details).toHaveLength(1);
  expect(businessForms(b).find(f=>f.id==="purchase-invoices")!.lines.at(-1)?.label).toBe("거래처 1곳");
});

it("집계 통합 전 합성 장부 500개의 신고서·신고 파일 입력과 금액이 같다", () => {
  let seed = 216;
  const rand = (n:number) => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) % n;
  const hashes = [0,1,2].map(()=>createHash("sha256"));
  for (let i=0;i<500;i++) {
    const b = createBook("2026-12-31");
    b.period.half = i%2 ? 1 : 2;
    const type = (["general","simplified","exempt"] as const)[i%3]!;
    Object.assign(b.profile,{taxpayer:type,openDate:"2022-01-01",bizType:i%4?"소매업":"음식점업"});
    Object.assign(b.answers,{vatPrepaid:rand(900000),consumerFacing:true,smallPriorSales:true});
    for (let j=0;j<18;j++) {
      const direction = rand(5)<2 ? "sale" : "purchase";
      const evidence = (["card","cash_receipt","invoice",type==="exempt"?"invoice":"tax_invoice","etc"] as const)[rand(5)]!;
      const supply = (rand(12000000)+1)*(rand(11)?1:-1);
      const vat = type==="exempt" || evidence==="invoice" ? 0 : Math.trunc(supply/10);
      const entry:Entry = {id:String(j),docIds:[], date:"2026-"+String(1+rand(12)).padStart(2,"0")+"-12",
        direction,merchant:"합성"+rand(3),evidence,supply,vat,total:supply+vat,account:direction==="sale"?"sales":
          (["asset","goods","rent","supplies"] as const)[rand(4)]!, use:"business",reason:"",
        electronic:rand(3)>0, registered:rand(3)>0, ...(rand(13)===0?{check:"확인"}:{})};
      b.entries.push(entry);
    }
    const report = type==="general" ? calculateVat(b).lines : type==="simplified" ? simpleVat(b) : exemptStatus(b);
    const file = type==="exempt" ? null : efileInput(b, {}, "2027-01-02");
    const forms = businessForms(b).map(f=>[f.id,f.lines.map(l=>[l.no,l.amount,l.tax]),f.result?.amount]);
    hashes[i%3]!.update(JSON.stringify([report,calculateIncome(b).payable,ledgerLines(b),businessFilings(b).map(f=>f.amount),forms,file]));
  }
  expect(hashes.map(h=>h.digest("hex"))).toEqual([
    "3a5d3676773a02dbc467eac1cc40f1662010fabf61a39204c43f3cb46e851639",
    "09d76b5306825a7761d49f6b13b36ca16c1566bda1f95997d7cc577f9cbeaa31",
    "725b45104018fceb4c2615aa254fd00c0a1c4324889470493ce07540f470dc39",
  ]);
}, 60000);
