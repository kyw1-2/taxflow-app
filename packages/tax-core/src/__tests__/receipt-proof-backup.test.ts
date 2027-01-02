import {expect,it} from "vitest";
import {createHash} from "node:crypto";
import JSZip from "jszip";
import {createBook,createPersonalBook,type Book,type PersonalBook,type Doc,DATE_CONFLICT} from "../index";
import {readBackup} from "../../../../services/api/src/transfer";
const bytes=Buffer.from("synthetic owner-provided original fixture");
const sha256=createHash("sha256").update(bytes).digest("hex");
const doc=(id:string):Doc=>({id,name:id+".txt",ext:"txt",size:bytes.length,sha256,uploadedAt:"2027-01-01T00:00:00Z",
 type:"card_receipt",status:"done",message:"합성",entryCount:1,duplicateCount:0,fields:[]});
async function archive(book:Book|PersonalBook,mode:"business"|"personal"){
 const zip=new JSZip();zip.file("workspace.json",JSON.stringify({version:2,mode,[mode]:book}));
 for(const d of book.docs)zip.file("originals/"+d.id+" "+d.name,bytes);
 return zip.generateAsync({type:"nodebuffer"});
}
function personal(){
 const book=createPersonalBook("2027-01-01");book.year=2026;
 book.docs.push(doc("receiptA"),doc("receiptB"));
 book.items.push({id:"item1",docIds:["receiptA","receiptB"],source:"receipt",category:"usage",name:"합성",pay:"card",reason:"합성",
   date:"2026-12-31",amount:11000,receiptProofs:[
    {docId:"receiptA",date:"2026-12-31",amount:11000,category:"usage",name:"합성",pay:"card",evidence:"card",cardNo:"123456******7890",approvalNo:"12345678"},
    {docId:"receiptB",date:null,amount:11000,category:"usage",name:"합성",pay:"card",evidence:"card",cardNo:"7890",approvalNo:"12345678"},
   ]});
 return book;
}
it("새 개별 영수증 원본 ID를 동일하게 다시 매기고 미확인 날짜와 마스킹을 보존한다",async()=>{
 const book=personal(),restored=(await readBackup(await archive(book,"personal"),8_000_000)).books.personal!;
 const item=restored.items[0]!, ids=restored.docs.map(d=>d.id);
 expect(ids).not.toEqual(book.docs.map(d=>d.id));
 expect(item.docIds).toEqual(ids);
 expect(item.receiptProofs).toEqual(book.items[0]!.receiptProofs!.map((p,i)=>({...p,docId:ids[i]})));
 // Existing backups with only docIds are deliberately supported.
 delete book.items[0]!.receiptProofs;
 expect((await readBackup(await archive(book,"personal"),8_000_000)).books.personal!.items[0]?.receiptProofs).toBeUndefined();
});
it("원본 참조와 중복·날짜·금액·마스킹이 훼손된 영수증 백업을 복원하지 않는다",async()=>{
 for (const mutate of [
  (book:PersonalBook)=>{book.items[0]!.receiptProofs![0]!.docId="unregistered";},
  (book:PersonalBook)=>{book.items[0]!.receiptProofs![1]!.docId="receiptA";},
  (book:PersonalBook)=>{book.items[0]!.receiptProofs![0]!.date="2026-13-31";},
  (book:PersonalBook)=>{book.items[0]!.receiptProofs![0]!.amount=-100;},
  (book:PersonalBook)=>{book.items[0]!.receiptProofs![0]!.cardNo="0000000000000000";},
  (book:PersonalBook)=>{book.items[0]!.source="hometax";},
 ]) {
  const book=personal();mutate(book);
  await expect(readBackup(await archive(book,"personal"),8_000_000)).rejects.toThrow();
 }
});
it("사업자 날짜 상충의 별도 증빙 날짜와 손으로 확인한 날짜 표시를 백업 왕복으로 보존한다",async()=>{
 const book=createBook("2027-01-01");book.docs.push(doc("a"),doc("b"));
 book.entries.push({id:"entry",docIds:["a","b"],date:"2026-12-31",merchant:"합성",direction:"purchase",evidence:"card",
   supply:10000,vat:1000,total:11000,account:"goods",reason:"합성",use:"business",check:DATE_CONFLICT,
   sources:[{docId:"a",date:"2026-12-31",supply:10000,vat:1000},{docId:"b",date:"2027-01-01",supply:10000,vat:1000}]});
 const restored=(await readBackup(await archive(book,"business"),8_000_000)).books.business!;
 expect(restored.entries[0]?.sources?.map(s=>[s.docId,s.date])).toEqual(restored.docs.map((d,i)=>[d.id,book.entries[0]!.sources![i]!.date]));
 expect(restored.entries[0]?.check).toBe(DATE_CONFLICT);
 book.entries[0]!.sources![0]!.date="2027-02-30";
 await expect(readBackup(await archive(book,"business"),8_000_000)).rejects.toThrow();
});

it("교차 영수증 확인 해시는 원본 proof와 정해진 형태에서만 복원하며 실제 보류 상태는 다시 계산한다",async()=>{
 const book=personal(),item=book.items[0]!;
 const key="sha256:"+"0".repeat(64);
 item.receiptCardCovered=true;item.receiptCardReviewKey=key;item.receiptCardApprovedKey=key;
 const restored=(await readBackup(await archive(book,"personal"),8_000_000)).books.personal!;
 const {refreshTables}=await import("../../../../services/api/src/upload");
 refreshTables({version:2,mode:"personal",business:createBook("2027-01-01"),personal:restored});
 // The stored marker cannot itself suppress this receipt; no matching card table exists.
 expect(restored.items[0]?.receiptCardCovered).toBeUndefined();
 expect(restored.items[0]?.receiptCardReviewKey).toBeUndefined();
 expect(restored.items[0]?.receiptCardApprovedKey).toBeUndefined();
 for(const bad of [(p:PersonalBook)=>{p.items[0]!.receiptCardReviewKey="unsafe";},
  (p:PersonalBook)=>{delete p.items[0]!.receiptProofs;}]) {
  const broken=structuredClone(book);bad(broken);
  await expect(readBackup(await archive(broken,"personal"),8_000_000)).rejects.toThrow();
 }
});
