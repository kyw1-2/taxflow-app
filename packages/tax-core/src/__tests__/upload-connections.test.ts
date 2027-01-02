import {expect,it} from "vitest";
import {calculateIncome,calculatePersonal,createBook,createPersonalBook,patchEntry,removeDoc,PAID_BANK,needsCheck,ingestPersonal} from "../index";
import {stageTableImport} from "../../../../services/api/src/upload";
import type {Workspace} from "../../../../services/api/src/store";

const day="2025-10-05";
const workspace=(mode:"personal"|"business"):Workspace=>({version:2,mode,business:createBook(day),personal:createPersonalBook(day)});
const stage=(ws:Workspace,id:string,rows:(string|number)[][],name="카드이용내역")=>
  stageTableImport(ws,{name:name+".csv",size:1,sha256:id,ext:"csv"},{kind:"table",sheets:[rows],names:[""]},id);
const head=["이용일자","가맹점명","이용금액","승인번호","용도"];

it("카드 명의가 아닌 거래별 용도로 사업 비용과 개인 사용액을 나눈다",()=>{
  const mixed=[head,[day,"합성상점",22000,"84529123","사업용"],[day,"합성문구",11000,"84529124","개인 지출"]];
  const ws=workspace("business");
  stage(ws,"a",mixed,"개인카드 이용내역");
  expect(ws.personal.items).toHaveLength(0);
  expect(ws.business.entries.map(e=>e.use)).toEqual(["business","personal"]);
  expect(calculateIncome(ws.business).expenseTotal).toBe(22000);
  const before=structuredClone(ws.business);
  ws.mode="personal";ws.personal.answers.gross=20000000;
  stage(ws,"b",mixed,"사업용카드 이용내역");
  expect(calculatePersonal(ws.personal).card.total).toBe(11000);
  expect(ws.personal.items.flatMap(i=>i.purchases??[])).toHaveLength(2);
  expect(ws.business).toEqual(before);
  ingestPersonal(ws.personal,{type:"card_receipt",evidence:"card",date:day,merchant:"합성상점",approvalNo:"84529123",
    total:22000,supply:20000,vat:2000,hint:""},"slip",day);
  expect(ws.personal.items.some(needsCheck)).toBe(false);
  expect(calculatePersonal(ws.personal).card.total).toBe(11000);
});

it("같은 해 거래처 답은 다음 카드표에 쓰고 재분류 건수에서 직접 고친 줄은 뺀다",()=>{
  const ws=workspace("business"), b=ws.business;
  const add=(id:string,approval:string)=>stage(ws,id,[head,[day,"합성상점",22000,approval,""]]);
  add("first","84529123");
  patchEntry(b,b.entries[0]!.id,{account:"goods",use:"business"});
  add("second","84529124");add("third","84529125");
  expect(b.entries[1]).toMatchObject({account:"goods",use:"business"});
  expect(patchEntry(b,b.entries[1]!.id,{use:"personal"})?.also).toBe(1);
  expect(b.entries.map(e=>e.use)).toEqual(["business","personal","personal"]);
  add("fourth","84529126");
  expect(b.entries[3]?.use).toBe("personal");
});

it("개인 장부에서 사업자 계산서를 병원 영수증으로 읽지 않고 함께 올린 카드표는 반영한다",()=>{
  const ws=workspace("personal");ws.personal.answers.gross=20000000;
  const invoice=[["작성일자","상호","공급가액","세액"],[day,"합성병원",10000,1000]];
  expect(()=>stage(ws,"invoice",invoice,"매입 세금계산서")).toThrow(/사업자/);
  const doc=stageTableImport(ws,{name:"혼합.xlsx",size:1,sha256:"both",ext:"xlsx"},
    {kind:"table",sheets:[invoice,[head,[day,"합성문구",22000,"84529123",""]]],names:["매입 세금계산서","카드이용내역"]},"both");
  expect(doc.message).toContain("계산서");
  expect(ws.personal.items.map(i=>[i.category,i.amount])).toEqual([["usage",22000]]);
  expect(calculatePersonal(ws.personal).sums.medicalSelf).toBeUndefined();
});

it.each([true,false])("이체와 매입 계산서가 겹치면 묻지 않고 한 번만 세고 원본 삭제 후 이체를 살린다 (%s)",bankFirst=>{
  const ws=workspace("business");
  const bank=()=>stage(ws,"bank",[["거래일시","수취인","적요","출금","입금"],[day,"합성빌딩","사무실 월세",110000,0]],"통장");
  const invoice=()=>stage(ws,"invoice",[["작성일자","상호","공급가액","세액"],[day,"합성빌딩","100000","10000"]],"매입 세금계산서");
  if(bankFirst)bank();invoice();if(!bankFirst)bank();
  const b=ws.business;
  expect(b.entries.find(e=>e.bank)?.check).toBe(PAID_BANK);
  expect(b.entries.some(needsCheck)).toBe(false);
  expect(b.entries.filter(e=>!e.check)).toHaveLength(1);
  removeDoc(b,"invoice");
  expect(b.entries[0]?.check).toBeUndefined();expect(calculateIncome(b).expenseTotal).toBe(110000);
});
