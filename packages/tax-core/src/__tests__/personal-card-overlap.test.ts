import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import {
  CARD_OVERLAP_CHECK, calculatePersonal, createPersonalBook, ingestPersonalTable, reconcilePersonalCards,
  type DeductItem, type PersonalBook, type TableRow,
} from "../index";

const year=2026, today=`${year}-12-31`;
const cardNo="1234-56**-****-7890";
const h="이용일자,가맹점명,이용금액,승인번호,카드번호,원승인번호,승인구분\n";
const oct=`${year}-10-05,합성문구,11000,84529123,${cardNo},,\n`;
const nov=`${year}-11-05,합성문구,22000,84529124,${cardNo},,\n`;
const refund=`${year}-10-06,합성문구,-4000,84529999,${cardNo},84529123,부분취소\n`;
const month=h+oct, annual=h+oct+nov;
let dir:string, app:FastifyInstance;

beforeAll(async () => {
  dir=await mkdtemp(path.join(process.cwd(),".card-overlap-test-"));
  vi.stubEnv("TAXFLOW_DATA_DIR",dir);
  vi.stubEnv("TAXFLOW_NO_AUTOSTART","1");
  vi.stubEnv("TAXFLOW_SHARED","0");
  vi.stubEnv("LOG_LEVEL","silent");
  app=await (await import("../../../../services/api/src/server")).buildServer();
});
afterAll(async () => { await app?.close(); await rm(dir,{recursive:true,force:true}); vi.unstubAllEnvs(); });
const send=(method:"POST"|"GET"|"DELETE"|"PATCH",url:string,payload?:object)=> app.inject({method,url,payload});
function file(data:string|Buffer,url="/api/documents",filename="synthetic.csv") {
  const boundary="taxflowSynthetic";
  return app.inject({method:"POST",url,headers:{"content-type":`multipart/form-data; boundary=${boundary}`},payload:Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
    Buffer.from(data),Buffer.from(`\r\n--${boundary}--\r\n`)
  ])});
}
async function fresh() {
  expect((await send("POST","/api/mode",{mode:"personal"})).statusCode).toBe(200);
  expect((await send("POST","/api/clear",{mode:"personal"})).statusCode).toBe(200);
  await send("PATCH","/api/personal",{year,answers:{gross:20_000_000}});
}
const current=async ():Promise<PersonalBook> => (await send("GET","/api/state")).json().personal;
const sum=(book:PersonalBook) => book.items.filter(i=>!i.check).reduce((n,i)=>n+i.amount,0);
const upload=async(data:string)=> {
  const r=await file(data); expect(r.statusCode).toBe(200);
  const out=r.json(); expect(out.results[0]?.docId).toBeTruthy();
  expect(out.results[0]?.status).not.toBe("failed");
  return out.results[0].docId as string;
};

describe("개인 카드표 API의 파일 간 겹침",()=>{
  it.each([true,false])("월별/연간 순서 (%s) 및 각 원본 삭제·다시 넣기", async monthlyFirst=>{
    await fresh();
    const a=await upload(monthlyFirst?month:annual), b=await upload(monthlyFirst?annual:month);
    let book=await current();
    expect(sum(book)).toBe(33_000);
    expect(calculatePersonal(book).card.total).toBe(33_000);
    expect(book.items.flatMap(i=>i.purchases??[])).toHaveLength(3);
    expect(book.docs.reduce((n,d)=>n+d.duplicateCount,0)).toBe(1);
    expect((await send("DELETE","/api/documents/"+a)).statusCode).toBe(200);
    expect(sum(await current())).toBe(monthlyFirst?33_000:11_000);
    const restored=await upload(monthlyFirst?month:annual);
    expect(sum(await current())).toBe(33_000);
    expect((await send("DELETE","/api/documents/"+b)).statusCode).toBe(200);
    expect(sum(await current())).toBe(monthlyFirst?11_000:33_000);
    expect((await send("POST","/api/undo")).statusCode).toBe(200);
    expect(sum(await current())).toBe(33_000);
    expect((await send("DELETE","/api/documents/"+restored)).statusCode).toBe(200);
    expect(sum(await current())).toBe(monthlyFirst?33_000:11_000);
  });

  it("같은 표 안 같은 승인·금액 두 행은 남기고, 다른 표의 겹치는 1회만 제외",async()=>{
    await fresh();
    await upload(h+oct+oct);
    await upload(h+oct+nov);
    const book=await current();
    expect(sum(book)).toBe(44_000);
    expect(book.items.flatMap(i=>i.purchases??[])).toHaveLength(4);
    expect(book.docs.reduce((n,d)=>n+d.duplicateCount,0)).toBe(1);
  });

  it("같은 승인번호라도 카드나 금액·날짜·원승인이 다르면 함부로 합치지 않는다",async()=>{
    await fresh();
    await upload(month);
    await upload(h+oct.replace(cardNo,"1234-56**-****-8888")+
      oct.replace("11000","17000")+oct.replace("10-05","10-08"));
    const book=await current();
    expect(sum(book)).toBe(50_000);
    expect(book.items.every(i=>!i.check)).toBe(true);
  });

  it.each([true,false])("부분취소 중복 및 원본 제거로 회복 (%s)",async flip=>{
    await fresh();
    const purchaseRefund=h+oct+refund, annualRefund=h+oct+refund+nov;
    const a=await upload(flip?purchaseRefund:annualRefund);
    const b=await upload(flip?annualRefund:purchaseRefund);
    expect(sum(await current())).toBe(29_000);
    expect((await send("DELETE","/api/documents/"+a)).statusCode).toBe(200);
    expect(sum(await current())).toBe(flip?29_000:7_000);
    expect((await send("POST","/api/undo")).statusCode).toBe(200);
    expect(sum(await current())).toBe(29_000);
    expect((await send("DELETE","/api/documents/"+b)).statusCode).toBe(200);
    expect(sum(await current())).toBe(flip?7_000:29_000);
  });

  it("부분취소 단독 파일과 구매파일을 따로 올려도 환불 한 번만 차감",async()=>{
    await fresh();
    const one=await upload(h+refund);
    await upload(h+oct+refund+nov);
    expect(sum(await current())).toBe(29_000);
    expect((await send("DELETE","/api/documents/"+one)).statusCode).toBe(200);
    expect(sum(await current())).toBe(29_000);
  });

  it("카드 미확인 자료는 확인 전 보류하고, 원본을 삭제하거나 실제 반영액을 확인할 수 있다",async()=>{
    await fresh();
    const known=await upload(month);
    await upload(h+oct.replace(cardNo,""));
    let book=await current();
    const held=book.items.find(i=>i.check===CARD_OVERLAP_CHECK)!;
    expect(held).toBeTruthy();
    expect(sum(book)).toBe(11_000);
    expect([...calculatePersonal(book).reviewReasons].join()).toContain("겹쳐요");
    expect(calculatePersonal(book).reviewReasons).toContain(CARD_OVERLAP_CHECK);
    expect((await send("PATCH","/api/items/"+held.id,{amount:0})).statusCode).toBe(200);
    expect((await current()).items.find(i=>i.id===held.id)?.check).toBe(CARD_OVERLAP_CHECK);
    expect((await send("PATCH","/api/items/"+held.id,{confirm:true,date:held.date,amount:0})).statusCode).toBe(200);
    book=await current();
    expect(sum(book)).toBe(11_000);
    expect(book.items.every(i=>!i.check)).toBe(true);
    expect((await send("DELETE","/api/documents/"+known)).statusCode).toBe(200);
    // 사용자 명시적 확인값을 재산정으로 덮어쓰지 않는다.
    const changed=(await current()).items.find(i=>i.id===held.id)!;
    expect(changed.amount).toBe(0);
    expect(changed.check).toBe(CARD_OVERLAP_CHECK);
    expect((await send("PATCH","/api/items/"+held.id,{confirm:true,date:changed.date,amount:11000})).statusCode).toBe(200);
    expect(sum(await current())).toBe(11000);
  });

  it("모호한 원본만 남았을 때 보류 풀림·원래 금액 회복",async()=>{
    await fresh();
    const known=await upload(month);
    await upload(h+oct.replace(cardNo,""));
    expect((await current()).items.some(i=>i.check)).toBe(true);
    await send("DELETE","/api/documents/"+known);
    const book=await current();
    expect(book.items.some(i=>i.check)).toBe(false);
    expect(sum(book)).toBe(11_000);
  });

  it("환불 원본이 겹쳐 보일 때 실제 차감액을 음수로 확인할 수 있다",async()=>{
    await fresh();
    await upload(h+oct+refund);
    await upload(h+refund.replace(cardNo,""));
    const held=(await current()).items.find(i=>i.check===CARD_OVERLAP_CHECK && i.amount<0)!;
    expect(held).toBeTruthy();
    const changed=await send("PATCH","/api/items/"+held.id,{confirm:true,date:held.date,amount:-1000});
    expect(changed.statusCode).toBe(200);
    expect((await current()).items.find(i=>i.id===held.id)).toMatchObject({amount:-1000,cardReviewed:true});
  });

  it("수동 고친 카드표 금액과 원본 그룹 삭제→다시 올리기·백업→복원",async()=>{
    await fresh();
    const m=await upload(month);
    const a=await upload(annual);
    let book=await current();
    const first=book.items.find(i=>i.docIds.includes(m))!, second=book.items.find(i=>i.docIds.includes(a))!;
    expect(first.amount).toBe(11000);
    expect(second.amount).toBe(22000);
    expect((await send("PATCH","/api/items/"+first.id,{amount:10500})).statusCode).toBe(200);
    expect(sum(await current())).toBe(32500);
    await send("DELETE","/api/items/"+second.id);
    expect(sum(await current())).toBe(10500);
    expect(await upload(annual)).toBe(a);
    expect(sum(await current())).toBe(32500);
    expect((await current()).items.find(i=>i.id===first.id)?.amount).toBe(10500);
    const backup=await send("GET","/api/backup.zip");expect(backup.statusCode).toBe(200);
    await send("POST","/api/clear",{mode:"personal"});
    const r=await file(backup.rawPayload,"/api/restore","backup.zip"); expect(r.statusCode).toBe(200);
    book=await current();
    expect(sum(book)).toBe(32500);
    const edited=book.items.find(i=>i.amountEdited);
    expect(edited).toMatchObject({amount:10500,cardBaseAmount:11000});
    expect(book.items.flatMap(i=>i.purchases??[])).toHaveLength(3);
  });

  it("나중 원본의 실제 추가 사용액을 수정해도 먼저 올린 지출이 빠지지 않는다",async()=>{
    await fresh();
    const m=await upload(month), a=await upload(annual);
    const before=await current();
    const first=before.items.find(i=>i.docIds.includes(m))!, second=before.items.find(i=>i.docIds.includes(a))!;
    expect(second.amount).toBe(22000);
    expect((await send("PATCH","/api/items/"+second.id,{amount:21000})).statusCode).toBe(200);
    const after=await current();
    expect(after.items.find(i=>i.id===first.id)?.amount).toBe(11000);
    expect(after.items.find(i=>i.id===second.id)?.amount).toBe(21000);
    expect(sum(after)).toBe(32000);
    await send("DELETE","/api/documents/"+m);
    const survivor=(await current()).items.find(i=>i.id===second.id)!;
    expect(survivor.amount).toBe(21000);
    expect(survivor.cardComputedAmount).toBe(33000);
    expect(survivor.check).toBe(CARD_OVERLAP_CHECK);
    expect((await send("PATCH","/api/items/"+survivor.id,{confirm:true,date:survivor.date,amount:32000})).statusCode).toBe(200);
    expect(sum(await current())).toBe(32000);
  });

  it("같은 카드번호의 마스킹 형상이 바뀌면 실제 같은지 보류; 승인번호만으로 자동 합치지 않는다",async()=>{
    await fresh();
    await upload(month);
    await upload(h+oct.replace(cardNo,"1234-****-****-7890"));
    expect((await current()).items.some(i=>i.check===CARD_OVERLAP_CHECK)).toBe(true);
  });
});

const row:TableRow={date:today,merchant:"합성문구",direction:"purchase",evidence:"card",total:11000,supply:10000,vat:1000,hint:"",approvalNo:"84529123",cardNo};
const table=(rows:TableRow[])=>({title:"합성 카드표",rows,skipped:0,unsure:false});
describe("개인 카드 근거 보존 단위",()=>{
  it("직접 호출과 대량 동일 occurrence 그룹도 원본별 행 개수를 보존",()=>{
    const b=createPersonalBook(today);
    const n=10000;
    ingestPersonalTable(b,table(Array.from({length:n},()=>({...row}))),"docA");
    ingestPersonalTable(b,table(Array.from({length:n/2},()=>({...row}))),"docB");
    expect(sum(b)).toBe(n*row.total);
    expect(b.items.flatMap(i=>i.purchases??[])).toHaveLength(n*1.5);
    expect(b.items.reduce((s,i)=>s+(i.cardDuplicates??0),0)).toBe(n/2);
  });
  it("원래 합계를 알 수 없는 옛 카드 자료는 자동 수정하지 않는다",()=>{
    const b=createPersonalBook(today);
    const legacy:DeductItem={id:"legacy",docIds:["old"],date:today,category:"usage",pay:"card",source:"receipt",reason:"합성",name:"카드 내역 1건",amount:12000,purchases:[row]};
    b.items.push(legacy);
    ingestPersonalTable(b,table([row]),"new");
    expect(b.items[0]).toEqual(legacy);
    expect(b.items[0]?.amount).toBe(12000);
    expect(b.items[1]?.check).toBe(CARD_OVERLAP_CHECK);
  });
  it("한 파일의 학원·일반 카드 그룹마다 실제 출처만 들어간다",()=>{
    const b=createPersonalBook(today);
    ingestPersonalTable(b,table([{...row,merchant:"합성학원"},{...row,merchant:"합성문구",total:22000}]),"source");
    expect(b.items).toHaveLength(2);
    expect(b.items.map(i=>[i.cardBaseAmount,i.purchases?.map(r=>r.merchant)])).toEqual([[11000,["합성학원"]],[22000,["합성문구"]]]);
  });
});
