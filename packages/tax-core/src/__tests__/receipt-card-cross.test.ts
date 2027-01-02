import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { evidenceFingerprint } from "../evidence-fingerprint";
import {
  RECEIPT_CARD_CHECK, RECEIPT_CARD_COVERED, calculatePersonal, createPersonalBook, ingestPersonal,
  ingestPersonalTable, itemStatus, reconcilePersonalCards, reconcileReceiptCards, removePersonalDoc,
  addEntries, createBook, entriesFromTable, extractDocument, ingestExtraction,
  type PersonalBook,type Extraction,type TableRow,
} from "../index";
const today="2026-12-31", date="2026-10-05";
const cardNo="1234-56**-****-7890",approvalNo="84529123";
const receipt:Extraction={type:"card_receipt",merchant:"합성문구",evidence:"card",date,supply:10000,vat:1000,total:11000,hint:"",cardNo,approvalNo};
const row:TableRow={date,direction:"purchase",evidence:"card",merchant:"합성문구",hint:"",supply:10000,vat:1000,total:11000,cardNo,approvalNo};
const newBook=()=>{const book=createPersonalBook(today);book.answers.gross=20_000_000;return book;};
const addReceipt=(book:PersonalBook,doc="receipt",patch:Partial<Extraction>={})=>ingestPersonal(book,{...receipt,...patch},doc,today);
const addTable=(book:PersonalBook,doc="table",rows:TableRow[]=[row])=>ingestPersonalTable(book,{rows,skipped:0,unsure:false,title:"합성표"},doc);
const total=(book:PersonalBook)=>calculatePersonal(book).card.total;
const receiptItem=(book:PersonalBook)=>book.items.find(item=>item.receiptProofs?.length)!;

describe("개인 개별 영수증과 카드 사용표의 교차 대조",()=>{
  it("전표의 긴 주문번호와 승인 다음 줄의 상품코드를 카드 식별값으로 쓰지 않는다",()=>{
    const lines=["신용카드 매출전표","합성문구","거래일시 "+date,"주문번호 20261005000123",
      "카드번호 "+cardNo,"승인번호 "+approvalNo,"000123 복사용지","합계 11,000"];
    const found=extractDocument([lines]);
    expect(found).toMatchObject({cardNo,approvalNo,merchant:row.merchant,total:row.total,date});
    expect(extractDocument([lines.filter(line=>!line.startsWith("카드번호"))]).cardNo).toBeUndefined();
    const personal=newBook();ingestPersonal(personal,found,"photo",today);addTable(personal);
    expect(total(personal)).toBe(row.total);
    const business=createBook(today);ingestExtraction(business,found,"photo",today);
    addEntries(business,entriesFromTable(business,[row],"statement"));
    expect(business.entries.map(e=>e.docIds)).toEqual([["photo","statement"]]);
  });

  it.each([true,false])("입력 순서와 무관하게 같은 결제 한 번, 각각 원본 삭제 시 남은 금액 회복 (%s)",receiptFirst=>{
    const book=newBook();
    if (receiptFirst) {addReceipt(book);addTable(book);}
    else {addTable(book);addReceipt(book);}
    expect(book.items).toHaveLength(2);
    expect(receiptItem(book)).toMatchObject({amount:11000,receiptCardCovered:true,docIds:["receipt"]});
    expect(receiptItem(book).receiptCardReviewKey).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(receiptItem(book).check).toBeUndefined();
    expect(itemStatus(receiptItem(book),book)).toMatchObject({ok:false,why:RECEIPT_CARD_COVERED});
    expect(total(book)).toBe(11000);
    for (const doc of ["table","receipt"]) {
      const copy=structuredClone(book);
      removePersonalDoc(copy,doc);
      expect(copy.items).toHaveLength(1);
      expect(total(copy)).toBe(11000);
      expect(copy.items[0]?.receiptCardCovered).toBeUndefined();
    }
  });

  it.each([{approvalNo:"99999123"},{cardNo:"1234-56**-****-1111"}])("서로 다른 실제 거래는 동일 상호·금액이어도 합산 (%j)",patch=>{
    const book=newBook();addReceipt(book);addTable(book,"table",[{...row,...patch}]);
    expect(total(book)).toBe(22000);
    expect(receiptItem(book).receiptCardCovered).toBeUndefined();
    expect(receiptItem(book).check).toBeUndefined();
  });

  it.each([{approvalNo:undefined},{cardNo:undefined},{cardNo:"1234-****-****-7890"}])("번호가 덜 적혀도 어긋나는 것이 없으면 묻지 않고 한 번만 센다 (%j)",patch=>{
    const book=newBook();addReceipt(book);addTable(book,"table",[{...row,...patch}]);
    expect(receiptItem(book)).toMatchObject({receiptCardCovered:true});
    expect(receiptItem(book).check).toBeUndefined();
    expect(total(book)).toBe(11000);
    removePersonalDoc(book,"table");
    expect(receiptItem(book).receiptCardCovered).toBeUndefined();
    expect(total(book)).toBe(11000);
  });

  it("승인번호가 같은데 사업자번호가 다르면 확인을 받는다",()=>{
    const book=newBook();addReceipt(book,"receipt",{merchantNo:"1234567891"});addTable(book,"table",[{...row,merchantNo:"9876543210"}]);
    expect(receiptItem(book).check).toBe(RECEIPT_CARD_CHECK);
    expect(calculatePersonal(book).reviewReasons).toContain(RECEIPT_CARD_CHECK);
    removePersonalDoc(book,"table");
    expect(receiptItem(book).check).toBeUndefined();
  });

  it.each([true,false])("같은 날·가게·승인의 금액만 다르면 영수증만 보류하고 확인을 유지한다 (%s)",receiptFirst=>{
    const book=newBook();
    if(receiptFirst)addReceipt(book);
    addTable(book,"table",[{...row,approvalNo:"00"+approvalNo,total:22000,supply:20000,vat:2000}]);
    if(!receiptFirst)addReceipt(book);
    const item=receiptItem(book);
    expect(item.check).toBe(RECEIPT_CARD_CHECK);
    expect(total(book)).toBe(22000);
    expect(item.receiptCardReviewKey).toBeTruthy();
    item.receiptCardApprovedKey=item.receiptCardReviewKey;
    reconcileReceiptCards(book.items);
    expect(item.check).toBeUndefined();expect(total(book)).toBe(33000);
    removePersonalDoc(book,"table");
    expect(receiptItem(book).receiptCardApprovedKey).toBeUndefined();expect(total(book)).toBe(11000);
  });

  it.each([{approvalNo:undefined},{approvalNo:"123"},{cardNo:"1111"},{date:"2026-10-06"}])("금액이 다르고 승인 근거가 약하거나 다른 거래는 묻지 않는다 (%j)",patch=>{
    const book=newBook();addReceipt(book);
    addTable(book,"table",[{...row,...patch,total:22000,supply:20000,vat:2000}]);
    expect(receiptItem(book).check).toBeUndefined();expect(total(book)).toBe(33000);
  });

  it("카드로 낸 의료비는 의료비로 공제하고 카드 사용액은 표의 것 하나만 센다",()=>{
    const book=newBook();addReceipt(book,"receipt",{type:"medical_receipt"});
    expect(receiptItem(book).category).toBe("medicalSelf");
    expect(total(book)).toBe(11000);
    addTable(book);
    expect(receiptItem(book)).toMatchObject({receiptCardPaid:true});
    expect(receiptItem(book).check).toBeUndefined();
    expect(itemStatus(receiptItem(book),book).ok).toBe(true);
    expect(calculatePersonal(book).sums.medicalSelf).toBe(11000);
    expect(total(book)).toBe(11000);
    removePersonalDoc(book,"table");
    expect(receiptItem(book).receiptCardPaid).toBeUndefined();
    expect(total(book)).toBe(11000);
  });

  it("기부금처럼 카드 사용액에 더하지 않는 영수증은 카드표와 겹쳐도 그대로 둔다",()=>{
    const book=newBook();addReceipt(book);addTable(book);
    const item=receiptItem(book);item.category="donation";reconcileReceiptCards(book.items);
    expect(item.check).toBeUndefined();expect(item.receiptCardCovered).toBeUndefined();
    expect(calculatePersonal(book).sums.donation).toBe(11000);expect(total(book)).toBe(11000);
  });

  it("같은 월·연간 카드표와 부분취소도 원래 근거 보존·한 번만 합산",()=>{
    const book=newBook();addReceipt(book);
    const refund:TableRow={...row,date:"2026-10-06",approvalNo:"84529999",originalApprovalNo:approvalNo,partialRefund:true,total:-4000,supply:-4000,vat:0};
    addTable(book,"monthly",[row,refund]);
    addTable(book,"annual",[row,refund,{...row,date:"2026-11-01",approvalNo:"12345678",total:22000,supply:20000,vat:2000}]);
    expect(receiptItem(book).receiptCardCovered).toBe(true);
    expect(total(book)).toBe(29000);
    removePersonalDoc(book,"monthly");
    expect(receiptItem(book).receiptCardCovered).toBe(true);
    expect(total(book)).toBe(29000);
    removePersonalDoc(book,"annual");
    expect(receiptItem(book).receiptCardCovered).toBeUndefined();
    expect(total(book)).toBe(11000);
  });

  it("수동 수정된 카드표의 포함 여부를 추정하지 않는다",()=>{
    const book=newBook();addReceipt(book);addTable(book);
    const card=book.items.find(i=>i.cardBaseAmount!==undefined)!;
    card.amount=5500;card.amountEdited=true;card.cardReviewed=true;card.cardApprovedBase=11000;
    reconcilePersonalCards(book.items);reconcileReceiptCards(book.items);
    expect(receiptItem(book).check).toBe(RECEIPT_CARD_CHECK);
    expect(receiptItem(book).receiptCardCovered).toBeUndefined();
    expect(card.amount).toBe(5500);
  });

  it("이미 별도로 확인된 두 영수증 후보를 한 카드표 행에 모두 붙이지 않는다",()=>{
    const book=newBook();addReceipt(book);
    const copy=structuredClone(receiptItem(book));copy.id="synthetic-copy";copy.docIds=["second"];
    copy.receiptProofs![0]!.docId="second";book.items.push(copy);
    addTable(book);
    expect(book.items.filter(i=>i.receiptProofs?.length).map(i=>i.check)).toEqual([RECEIPT_CARD_CHECK,RECEIPT_CARD_CHECK]);
  });

  it("승인이 같은 원본 범위는 재매긴 파일 ID와 무관하고 신규 근거 추가 시 재검토",()=>{
    const book=newBook();addReceipt(book);addTable(book);
    const item=receiptItem(book),key=item.receiptCardReviewKey!;
    item.receiptCardApprovedKey=key;reconcileReceiptCards(book.items);
    expect(item.receiptCardCovered).toBeUndefined();expect(total(book)).toBe(22000);
    // 백업에서 새 파일 ID를 매겨도 같은 실제 근거를 확인한 기록은 유지된다.
    item.docIds=["new-receipt"];item.receiptProofs![0]!.docId="new-receipt";
    book.items.find(i=>i.cardBaseAmount!==undefined)!.docIds=["new-table"];
    reconcileReceiptCards(book.items);expect(item.receiptCardApprovedKey).toBe(key);
    addTable(book,"third",[row]);expect(item.receiptCardApprovedKey).toBeUndefined();
    expect(item.receiptCardCovered).toBe(true);expect(total(book)).toBe(11000);
  });

  it("SHA-256 동기 근거 키는 Node 표준 구현과 빈값·유니코드·여러 블록에서 일치",()=>{
    for (const value of ["","abc","가상 자료", "x".repeat(128), "한글".repeat(300)]) expect(evidenceFingerprint(value)).toBe("sha256:"+createHash("sha256").update(value).digest("hex"));
  });

  it("대조 후보가 과다하면 추측하지 않고 보류하며 원본 행과 집계 보존",()=>{
    const book=newBook();addReceipt(book);
    addTable(book,"table",Array.from({length:150},()=>({...row})));
    expect(receiptItem(book).check).toBe(RECEIPT_CARD_CHECK);
    expect(receiptItem(book).receiptCardReviewKey).toBeUndefined();
    expect(book.items.find(i=>i.cardBaseAmount!==undefined)?.purchases).toHaveLength(150);
    expect(total(book)).toBe(150*11000);
  });
});

let dir:string,app:FastifyInstance;
beforeAll(async()=>{
  dir=await mkdtemp(path.join(process.cwd(),".receipt-card-cross-"));
  vi.stubEnv("TAXFLOW_DATA_DIR",dir);vi.stubEnv("TAXFLOW_NO_AUTOSTART","1");
  vi.stubEnv("TAXFLOW_SHARED","0");vi.stubEnv("LOG_LEVEL","silent");
  app=await (await import("../../../../services/api/src/server")).buildServer();
});
afterAll(async()=>{await app?.close();await rm(dir,{recursive:true,force:true});vi.unstubAllEnvs();});
it("합성 API의 실제 별도 결제 확인은 수정한 금액과 현재 원본에 결합되어 지속",async()=>{
  const book=newBook();addReceipt(book);addTable(book);
  const store=await import("../../../../services/api/src/store");
  await store.withWorkspace(null,workspace=>{workspace.mode="personal";workspace.personal=book;});
  const id=receiptItem(book).id;
  const confirm=await app.inject({method:"PATCH",url:"/api/items/"+id,payload:{confirm:true,date,amount:10500}});
  expect(confirm.statusCode).toBe(200);
  const state=(await app.inject({method:"GET",url:"/api/state"})).json().personal as PersonalBook;
  expect(receiptItem(state)).toMatchObject({amount:10500,receiptCardApprovedKey:receiptItem(state).receiptCardReviewKey});
  expect(receiptItem(state).check).toBeUndefined();
  expect(receiptItem(state).receiptCardCovered).toBeUndefined();
  expect(total(state)).toBe(21500);
});

it("이전 버전 장부를 열면 새 교차 대조가 메모리에 적용되지만 저장 파일은 읽기 전용으로 보존된다",async()=>{
 const book=newBook();const added=addReceipt(book);addTable(book);
 const item=receiptItem(book);
 delete item.receiptCardCovered;delete item.receiptCardReviewKey;delete item.receiptCardApprovedKey;
 book.docs.push({id:"receipt",name:"합성원본",ext:"jpg",size:0,sha256:"",uploadedAt:today,...added.doc});
 const store=await import("../../../../services/api/src/store");
 const {readFile}=await import("node:fs/promises");
 await store.withWorkspace(null,ws=>{ws.mode="personal";ws.personal=book;});
 const file=path.join(dir,"workspace.json");
 const before=await readFile(file);
 expect(total(book)).toBe(22000);
 const response=await app.inject({url:"/api/state"});
 expect(response.statusCode).toBe(200);
 const current=response.json().personal as PersonalBook;
 expect(total(current)).toBe(11000);expect(receiptItem(current).receiptCardCovered).toBe(true);
 expect(current.docs[0]?.message).toContain(RECEIPT_CARD_COVERED);
 expect(await readFile(file)).toEqual(before);
});

it("후보 범위를 확정하지 못한 과다 교차 증빙은 직접 확인 API로도 보류를 해제하지 않는다",async()=>{
 const book=newBook();addReceipt(book);addTable(book,"table",Array.from({length:150},()=>({...row})));
 const item=receiptItem(book);expect(item.receiptCardReviewKey).toBeUndefined();
 const store=await import("../../../../services/api/src/store");
 await store.withWorkspace(null,ws=>{ws.mode="personal";ws.personal=book;});
 const confirm=await app.inject({method:"PATCH",url:"/api/items/"+item.id,payload:{confirm:true,date,amount:11000}});
 expect(confirm.statusCode).toBe(409);
 expect(receiptItem((await app.inject({url:"/api/state"})).json().personal).check).toBe(RECEIPT_CARD_CHECK);
});
