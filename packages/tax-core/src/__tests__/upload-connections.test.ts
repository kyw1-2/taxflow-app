import {expect,it} from "vitest";
import {calculateIncome,calculatePersonal,createBook,createPersonalBook,patchEntry,removeDoc,PAID_BANK,needsCheck,ingestPersonal,parseTable} from "../index";
import * as XLSX from "xlsx";
import {readDocument} from "../../../../services/api/src/read";
import {stageTableImport} from "../../../../services/api/src/upload";
import type {Workspace} from "../../../../services/api/src/store";

const day="2025-10-05";
const workspace=(mode:"personal"|"business"):Workspace=>({version:2,mode,business:createBook(day),personal:createPersonalBook(day)});
const stage=(ws:Workspace,id:string,rows:(string|number)[][],name="카드이용내역")=>
  stageTableImport(ws,{name:name+".csv",size:1,sha256:id,ext:"csv"},{kind:"table",sheets:[rows],names:[""]},id);
const head=["이용일자","가맹점명","이용금액","승인번호","용도"];

it("병합된 승인과 취소의 하위 열을 각각 읽고 소계·총계는 제외한다",async()=>{
  const wb=XLSX.utils.book_new();
  const sheet=XLSX.utils.aoa_to_sheet([["가맹점명","승인","","","취소",""],
    ["","일자","번호","금액","일자","금액"],
    ["합성문구",day,"00043210","33,000","25.10.06","△11,000"],
    ["소계",day,"",33000,"",11000],["총계",day,"",33000,"",11000]]);
  sheet["!merges"]=["A1:A2","B1:D1","E1:F1"].map(s=>XLSX.utils.decode_range(s));
  XLSX.utils.book_append_sheet(wb,sheet,"카드이용내역");
  const read=await readDocument(XLSX.write(wb,{type:"buffer"}),"카드이용내역.xlsx");
  if(read.kind!=="table")throw Error();
  const ws=workspace("business");
  stageTableImport(ws,{name:"카드이용내역.xlsx",size:1,sha256:"merged",ext:"xlsx"},read,"merged");
  expect(ws.business.entries.map(e=>[e.date,e.approvalNo,e.total,e.check])).toEqual([
    [day,"00043210",33000,undefined],["2025-10-06","00043210",-11000,undefined]]);
});

it("빈 줄 뒤 입출금 순서가 뒤집힌 표도 미리보기와 장부에서 같은 방향으로 읽는다",()=>{
  const rows=[["거래일","내용","출금","입금"],[day,"합성문구",3000,0],[],
    ["거래일","내용","입금","출금"],[day,"합성고객",90000,0],[day,"합성철물",0,22000]];
  expect.soft(parseTable(rows,"통장.csv")?.deposits).toEqual({count:1,total:90000});
  const ws=workspace("business");
  stage(ws,"bank",rows,"통장");
  expect(ws.business.entries.map(e=>[e.merchant,e.total])).toEqual([["합성문구",3000],["합성철물",22000]]);
});

it("표 중간 빈 줄은 유지하고 다음 머리글에서만 금액 열을 다시 찾는다",()=>{
  const rows=[["이용일자","가맹점명","이용금액","승인번호"],[day,"합성문구",3000,"820001"],[],
    [day,"합성문구",3000,"820002"],[],["이용일자","가맹점명","승인번호","이용금액"],[day,"합성철물","820003",22000]];
  for(const mode of ["business","personal"] as const){
    const ws=workspace(mode);
    stage(ws,"two",rows);
    const result=mode==="business"?ws.business.entries:ws.personal.items.flatMap(i=>i.purchases??[]);
    expect.soft(result.map(e=>e.total)).toEqual([3000,3000,22000]);
  }
});

it("UTF-16으로 저장한 표도 읽는다",async()=>{
  const text="이용일\t가맹점\t이용금액\r\n2025-10-05\t합성문구\t11,000\r\n";
  const le=Buffer.concat([Buffer.from([0xff,0xfe]),Buffer.from(text,"utf16le")]);
  for(const bytes of [le,Buffer.from(le).swap16()]){
    const read=await readDocument(bytes,"카드이용내역.csv");
    if(read.kind!=="table")throw Error();
    expect(parseTable(read.sheets[0]!,"카드이용내역.csv")?.rows.map(r=>[r.merchant,r.total])).toEqual([["합성문구",11000]]);
  }
});

it("숨긴 시트는 보이는 표가 있으면 말하고 빼고, 숨긴 표뿐이면 그대로 읽는다",async()=>{
  const sheet=(merchant:string)=>XLSX.utils.aoa_to_sheet([["이용일","가맹점","이용금액"],[day,merchant,22000]]);
  const load=async(shown:boolean)=>{
    const wb=XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb,shown?sheet("합성문구"):XLSX.utils.aoa_to_sheet([["안내"]]),"내역");
    XLSX.utils.book_append_sheet(wb,sheet("옛사본"),"작업용");
    wb.Workbook={Sheets:[{Hidden:0},{Hidden:1}]};
    const read=await readDocument(XLSX.write(wb,{type:"buffer",bookType:"xlsx"}),"카드이용내역.xlsx");
    if(read.kind!=="table")throw Error();
    const ws=workspace("business");
    return [stageTableImport(ws,{name:"카드이용내역.xlsx",size:1,sha256:"h"+shown,ext:"xlsx"},read,"h"),ws.business.entries.map(e=>e.merchant)] as const;
  };
  const [doc,names]=await load(true);
  expect(names).toEqual(["합성문구"]);
  expect(doc.issue).toContain("작업용 시트는 숨겨져 있어");
  expect((await load(false))[1]).toEqual(["옛사본"]);
});

it("열이 다른 둘째 표는 거래처가 있을 때만 잇고 요약표와 다시 적힌 거래는 더하지 않는다",()=>{
  const main=[["이용일자","가맹점명","이용금액"],[day,"합성문구",3000],[]];
  const abroad=parseTable([...main,["할부 이용내역"],["이용일자","할부","가맹점명","수수료","이용금액"],[day,3,"합성철물",100,22000],[day,1,"합성문구",0,3000]],"카드이용내역.csv")!;
  expect(abroad.rows.map(r=>[r.merchant,r.total])).toEqual([["합성문구",3000],["합성철물",22000]]);
  expect(abroad.issue).toContain("1건은 한 번만");
  const summary=parseTable([...main,["이용일","이용건수","이용금액"],[day,1,3000]],"카드이용내역.csv")!;
  expect(summary.rows.map(r=>r.total)).toEqual([3000]);
  expect(summary.issue).toContain("모양이 다른 표");
});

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
