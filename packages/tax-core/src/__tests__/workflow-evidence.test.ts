import {afterAll,beforeAll,describe,expect,it,vi} from "vitest";
import {mkdtemp,rm,readdir} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import type {FastifyInstance,FastifyRequest} from "fastify";
import type {Workspace} from "../../../../services/api/src/store";
import type {EvidenceContext} from "../../../../services/api/src/workflows/evidence";
import {createBook,createPersonalBook,ingestPersonal,ingestPersonalTable,RECEIPT_CARD_CHECK,type TableRow,type Extraction,type Doc} from "../index";
const digest=(raw:unknown)=>createHash("sha256").update(JSON.stringify(raw)).digest("hex");
let dir:string,app:FastifyInstance,store:typeof import("../../../../services/api/src/store");
let ctx:EvidenceContext;
let evidence:typeof import("../../../../services/api/src/workflows/evidence"),uploads:typeof import("../../../../services/api/src/upload");
const day="2026-10-05";
const rev=(ws:Workspace)=>digest([ws.mode,ws.mode?ws[ws.mode]:null]);
const bytes=(v:string)=>Buffer.from(v);
const revision=(ws:Workspace)=>rev(ws);
const csv="카드이용내역\n이용일자,가맹점명,이용금액,승인번호\n2026-10-05,합성문구,11000,84529123\n2026-10-06,합성책방,22000,84529124\n";
const custom="원본안내\n거래처,KRW금액,처리일,승인\n합성문구,11000,2026-10-05,84529123\n합성책방,22000,2026-10-06,84529124\n";
const mapping={version:1,kind:"purchase",sheet:0,headerRow:1,date:2,merchant:0,total:1,approval:3,unit:"KRW"} as const;
const fail=(message:string,statusCode=400):never=>{throw Object.assign(new Error(message),{statusCode});};
function visitor(req:FastifyRequest){const id=req.headers["x-fixture-visitor"];return typeof id==="string"?id:null;}
beforeAll(async()=>{
 dir=await mkdtemp(path.join(tmpdir(),"taxflow-workflow-evidence-"));
 vi.stubEnv("TAXFLOW_DATA_DIR",dir);vi.stubEnv("TAXFLOW_SHARED","1");
 store=await import("../../../../services/api/src/store");
 evidence=await import("../../../../services/api/src/workflows/evidence");
 uploads=await import("../../../../services/api/src/upload");
 const {registerImportRoutes}=await import("../../../../services/api/src/workflows/imports");
 const {registerOcrRoutes}=await import("../../../../services/api/src/workflows/ocr");
 const fastify=(await import("fastify")).default;
 const multipart=(await import("@fastify/multipart")).default;
 app=fastify({logger:false});
 await app.register(multipart);
 ctx={visitor,revision,fail,read:(req)=>store.loadWorkspace(visitor(req)),
  write:(req,_reply,expected,work)=>store.withWorkspace(visitor(req),async ws=>{
   if(revision(ws)!==expected)fail("장부가 바뀌었어요.",409);
   const before=revision(ws);await work(ws);
   return {state:ws,changed:before!==revision(ws)};
  },{id:"synthetic-action",saved:()=>{}}),
  pin:(req,_reply,select)=>store.pinWorkspace(visitor(req),select)};
 evidence.registerEvidenceRoutes(app,ctx);registerImportRoutes(app,ctx);registerOcrRoutes(app,ctx);
 await app.ready();
});
afterAll(async()=>{await app?.close();if(dir)await rm(dir,{recursive:true,force:true});vi.unstubAllEnvs();});
async function book(mode:"business"|"personal"="business"){
 const id=store.newVisitorId();await store.withWorkspace(id,ws=>{ws.mode=mode;ws.business.period={year:2026,half:2};ws.personal.year=2026;});return id;
}
function get(id:string,url:string){return app.inject({url,headers:{"x-fixture-visitor":id}});}
function post(id:string,url:string,payload:unknown){return app.inject({method:"POST",url,headers:{"x-fixture-visitor":id},payload:payload as Record<string,unknown>});}
function form(id:string,route:string,name:string,content:string|Buffer,m?:unknown,token?:string){
 const boundary="synthetic-workflow-form";
 const chunks:Buffer[]=[];
 const field=(key:string,v:string)=>chunks.push(bytes("--"+boundary+'\r\nContent-Disposition: form-data; name="'+key+'"\r\n\r\n'+v+"\r\n"));
 if(m!==undefined)field("mapping",JSON.stringify(m));if(token!==undefined)field("token",token);
 chunks.push(bytes("--"+boundary+'\r\nContent-Disposition: form-data; name="file"; filename="'+name+'"\r\nContent-Type: text/csv\r\n\r\n'),Buffer.from(content),bytes("\r\n--"+boundary+"--\r\n"));
 return app.inject({method:"POST",url:"/api/imports/"+route,headers:{"x-fixture-visitor":id,"content-type":"multipart/form-data; boundary="+boundary},payload:Buffer.concat(chunks)});
}
const originalCount=(id:string)=>readdir(store.uploadsDir(id)).then(a=>a.length).catch(()=>0);
function fixtureDoc(id:string,source=csv):Doc{return {id,name:id+".csv",ext:"csv",size:bytes(source).length,sha256:createHash("sha256").update(source).digest("hex"),
 uploadedAt:"2026-12-31T00:00:00Z",type:"card_receipt",status:"done",message:"합성",entryCount:1,duplicateCount:0,fields:[]};}

describe("F03 원본 미리보기와 확정",()=>{
 it("미리보기 쓰기 없음, 같은 입력만 확정, 원본까지 보존, 멱등 재전송",async()=>{
  const id=await book(),before=await store.loadWorkspace(id);
  const result=await form(id,"preview","fixture.csv",csv);
  expect(result.statusCode,result.body).toBe(200);const view=result.json();expect(view.canApply,view.error).toBe(true);
  expect(view.projection.result.entries).toBe(2);
  expect(await store.loadWorkspace(id)).toEqual(before);expect(await originalCount(id)).toBe(0);
  expect((await form(id,"apply","fixture.csv",csv+"\n",undefined,view.token)).statusCode).toBe(409);
  const applied=await form(id,"apply","fixture.csv",csv,undefined,view.token);expect(applied.statusCode,applied.body).toBe(200);
  const state=await store.loadWorkspace(id);expect(state.business.entries.map(x=>x.total).sort()).toEqual([11000,22000]);expect(state.business.docs).toHaveLength(1);
  const doc=state.business.docs[0]!;expect(await store.readOriginal(id,doc.id)).toEqual(bytes(csv));
  expect((await form(id,"apply","fixture.csv",csv,undefined,view.token)).statusCode).toBe(200);
  expect((await store.loadWorkspace(id)).business.entries).toHaveLength(2);expect(await originalCount(id)).toBe(1);
  const other=await book();expect((await form(other,"apply","fixture.csv",csv,undefined,view.token)).statusCode).toBe(409);
 });
 it("수동 매핑으로 순서가 다른 원본 해석, 실제 삭제 행 재등록",async()=>{
  const id=await book(),p=(await form(id,"preview","foreign-layout.csv",custom,mapping)).json();
  expect(p.canApply,p.error).toBe(true);expect(p.projection.rawTotals.sums[0]).toEqual({column:1,total:33000,invalid:0,empty:0});
  expect((await form(id,"apply","foreign-layout.csv",custom,{...mapping,date:0,merchant:2},p.token)).statusCode).toBe(409);
  const done=await form(id,"apply","foreign-layout.csv",custom,mapping,p.token);expect(done.statusCode,done.body).toBe(200);
  const b=(await store.loadWorkspace(id)).business;expect(b.entries.map(x=>x.total).sort()).toEqual([11000,22000]);
  expect(b.docs[0]).toMatchObject({importMapping:mapping,importMappingHash:p.mappingHash,importFormatFingerprint:p.projection.formatFingerprint});
  const next=custom.replace("합성문구","합성가게").replace("11000","15000");
  const match=(await form(id,"preview","next.csv",next)).json();
  expect(match.previousMappings[0]).toMatchObject({mapping,fingerprint:p.projection.formatFingerprint});
  const different=(await form(id,"preview","different.csv",next.replace("KRW금액","다른 금액열"))).json();
  expect(different.previousMappings).toEqual([]);
  const deleted=b.entries[0]!;
  await store.withWorkspace(id,ws=>{
   const doc=ws.business.docs[0] as Doc&{rowIds?:string[];removed?:number[]};
   // Emulate existing delete route's source occurrence tracking.
   doc.rowIds??=ws.business.entries.map(row=>row.id);
   doc.removed=[doc.rowIds.indexOf(deleted.id)];ws.business.entries=ws.business.entries.filter(row=>row.id!==deleted.id);
  });
  const result=await uploads.ingestUpload(id,{name:"foreign-layout.csv",buffer:bytes(custom)},"business",{id:"recover-fixture",saved:()=>{}});
  expect(result[0].message).toContain("삭제한 1건");expect((await store.loadWorkspace(id)).business.entries.map(x=>x.total).sort()).toEqual([11000,22000]);
  expect(await originalCount(id)).toBe(1);
 });
 it("장부 변경 뒤 승인 불가; 외화와 배수 단위·잘못된 열 차단",async()=>{
  const id=await book(),p=(await form(id,"preview","fixture.csv",csv)).json();expect(p.canApply).toBe(true);
  await store.withWorkspace(id,ws=>{ws.business.period.half=1;});
  expect((await form(id,"apply","fixture.csv",csv,undefined,p.token)).statusCode).toBe(409);
  expect(await originalCount(id)).toBe(0);
  const scaled=custom.replace("KRW금액","금액(천원)");
  expect((await form(id,"preview","test.csv",scaled,mapping)).json().canApply).toBe(false);
  expect((await form(id,"preview","test.csv",custom,{...mapping,date:1})).statusCode).toBe(400);
  const curr=custom.replace("처리일,승인","처리일,승인,통화").replaceAll("84529123","84529123,USD").replaceAll("84529124","84529124,USD");
  expect((await form(id,"preview","test.csv",curr,mapping)).json().canApply).toBe(false);
 });
});
describe("F01 증빙 대조",()=>{
 it("애매한 카드 대조에서 기록만으로 확정되지 않고, 별도 결제 확인·취소를 추적",async()=>{
  const id=await book("personal");
  const receipt:Extraction={type:"card_receipt",merchant:"합성문구",evidence:"card",date:day,supply:10000,vat:1000,total:11000,hint:"",cardNo:"1234-56**-****-7890",approvalNo:"84529123"};
  const row:TableRow={date:day,direction:"purchase",evidence:"card",merchant:"합성문구",hint:"",supply:10000,vat:1000,total:11000,cardNo:receipt.cardNo};
  await store.withWorkspace(id,ws=>{ws.personal.docs.push(fixtureDoc("receipt"),fixtureDoc("receipt2","합성 둘째 영수증"),fixtureDoc("table","합성 식별번호 없는 표"));
   ingestPersonal(ws.personal,receipt,"receipt",day);
   // 번호 없는 표 한 줄에 영수증 둘이 맞을 때만 묻는다. 하나뿐이면 같은 결제로 본다.
   ingestPersonal(ws.personal,{...receipt,approvalNo:"84529124"},"receipt2",day);
   ingestPersonalTable(ws.personal,{rows:[row],skipped:0,unsure:false,title:"합성표"},"table");
  });
  let view=(await get(id,"/api/reconcile")).json();let g=view.groups.find((x:{check:string;sourceRefs:{docId:string}[]})=>x.check===RECEIPT_CARD_CHECK&&x.sourceRefs[0]?.docId==="receipt");
  expect(g).toBeDefined();expect(g.canSeparate).toBe(true);
  expect(g.sourceRefs.map((r:{docId:string})=>r.docId).sort()).toEqual(["receipt","table"]);
  const decision=(choice:string)=>post(id,"/api/reconcile/confirm",{revision:view.revision,key:g.key,rowId:g.rowId,choice});
  const noted=await decision("reviewed");expect(noted.statusCode,noted.body).toBe(200);
  expect((await store.loadWorkspace(id)).personal.items.find(x=>x.id===g.rowId)?.check).toBe(RECEIPT_CARD_CHECK);
  expect((await decision("separate")).statusCode).toBe(409);
  view=(await get(id,"/api/reconcile")).json();g=view.groups.find((x:{rowId:string})=>x.rowId===g.rowId);
  expect((await decision("separate")).statusCode).toBe(200);
  const separate=await store.loadWorkspace(id);expect(separate.personal.items.find(x=>x.id===g.rowId)?.check).toBeUndefined();
  view=(await get(id,"/api/reconcile")).json();g=view.groups.find((x:{rowId:string})=>x.rowId===g.rowId);
  expect(g.decision?.decision).toBe("separate");
  expect((await decision("undo")).statusCode).toBe(200);
  expect((await store.loadWorkspace(id)).personal.items.find(x=>x.id===g.rowId)?.check).toBe(RECEIPT_CARD_CHECK);
 });
});
describe("F06 실측 OCR/셀 연결",()=>{
 it("인식 엔진에서 실제 경계를 낸 줄만 좌표로 표시하고 추출/현재 값과 근거 후보를 구분",async()=>{
  const {locatedLines}=await import("../../../../services/api/src/read"),{locateEvidence}=await import("../../../../services/api/src/workflows/ocr");
  const lines=locatedLines([{text:"합계",x:10,y:20,w:20,h:10},{text:"11,000원",x:40,y:20,w:60,h:10},{text:"미확인",x:0,y:80,h:12}],"pixels");
  expect(lines[0]?.location.bounds).toEqual({space:"pixels",x:10,y:20,width:90,height:10});expect(lines[1]?.location.bounds).toBeUndefined();
  const found=locateEvidence({kind:"pages",pages:[lines.map(l=>l.text),["금액 11,000원"]],lineLocations:[lines.map(l=>l.location)]},[{label:"합계",value:"11000",candidateCurrent:"12000"},{label:"날짜",value:"2026-10-05"}]);
  expect(found[0]).toMatchObject({original:"11000",candidateCurrent:"12000",status:"ambiguous",matchCount:2});
  expect(found[0]?.locations[0]?.bounds?.space).toBe("pixels");expect(found[0]?.locations[1]?.bounds).toBeUndefined();expect(found[1]?.status).toBe("unknown");
  const table=locateEvidence({kind:"table",names:["합성"],sheets:[[[11000,"합성"]]],sheetOrigins:[{row:4,column:2}]},[{label:"금액",value:"11000"}]);
  expect(table[0]?.locations[0]).toMatchObject({sheet:"합성",cell:"C5",row:1,column:1});
 });
 it("원본 해시 확인 후 실제 표 셀을 제안하고 다른 장부 자료를 노출하지 않음",async()=>{
  const id=await book(),doc=fixtureDoc("fixture");
  doc.fields=[{label:"합계",value:"11000"}];await store.withWorkspace(id,async ws=>{ws.business.docs.push(doc);await store.saveOriginal(id,doc.id,bytes(csv));});
  const found=await get(id,"/api/ocr/fixture");expect(found.statusCode,found.body).toBe(200);
  expect(found.json().fields[0]).toMatchObject({original:"11000",status:"candidate",matchCount:1});
  expect(found.json().fields[0].locations[0].cell).toBe("C3");
  const other=await book();expect((await get(other,"/api/ocr/fixture")).statusCode).toBe(404);
  expect((await get(id,"/api/ocr/glossary")).json().terms).toContain("부가가치세");
 });
});

it("실제 PDF 페이지 및 엑셀 원본 셀의 경로를 보존하고 추출값 후보 240개를 정확히 구분",async()=>{
 const {readDocument}=await import("../../../../services/api/src/read"),{locateEvidence}=await import("../../../../services/api/src/workflows/ocr");
 const {PDFDocument}=await import("pdf-lib"),XLSX=await import("xlsx");
 const pdf=await PDFDocument.create();
 pdf.addPage().drawText("TOTAL 11000");
 pdf.addPage().drawText("TOTAL 22000");
 const read=await readDocument(Buffer.from(await pdf.save()),"fixture.pdf");
 const location=locateEvidence(read,[{label:"합계",value:"22000"}])[0]!;
 expect(location.locations[0]).toMatchObject({page:2,line:1});
 expect(location.locations[0]?.bounds).toBeUndefined();
 const xls=XLSX.utils.book_new(),sheet=XLSX.utils.aoa_to_sheet([]);XLSX.utils.sheet_add_aoa(sheet,[[11000]],{origin:"D7"});sheet["!ref"]="D7";
 XLSX.utils.book_append_sheet(xls,sheet,"테스트");
 const table=await readDocument(XLSX.write(xls,{type:"buffer"}) as Buffer,"fixture.xlsx");
 expect(locateEvidence(table,[{label:"합계",value:"11000"}])[0]?.locations[0]?.cell).toBe("D7");
 for(let i=0;i<240;i++){
   const value=String(11_000+i),other="9"+value,mode=i%3;
   const r=locateEvidence({kind:"pages",pages:[[other,mode===0?"TOTAL "+value:other],[mode===2?other:"TOTAL "+value]]},[{label:"금액",value}])[0]!;
   expect(r.matchCount).toBe(mode===0?2:mode===1?1:0);
   expect(r.status).toBe(mode===0?"ambiguous":mode===1?"candidate":"unknown");
 }
},30000);
