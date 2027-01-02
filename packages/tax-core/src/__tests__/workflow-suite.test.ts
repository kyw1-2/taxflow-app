import { afterAll,beforeAll,expect,it,vi } from "vitest";
import { mkdtemp,readFile,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import JSZip from "jszip";

let dir:string,app:FastifyInstance,store:typeof import("../../../../services/api/src/store");
beforeAll(async()=>{
 dir=await mkdtemp(path.join(tmpdir(),"taxflow-workflow-suite-"));
 vi.stubEnv("TAXFLOW_DATA_DIR",dir);vi.stubEnv("TAXFLOW_NO_AUTOSTART","1");vi.stubEnv("TAXFLOW_SHARED","1");vi.stubEnv("LOG_LEVEL","silent");
 store=await import("../../../../services/api/src/store");
 app=await (await import("../../../../services/api/src/server")).buildServer();
});
afterAll(async()=>{await app?.close();await rm(dir,{recursive:true,force:true});vi.unstubAllEnvs();});
const req=(cookie:string,method:"GET"|"POST"|"PATCH"|"DELETE",url:string,payload?:unknown)=>app.inject({method,url,headers:{cookie},...(payload!==undefined?{payload:payload as object}:{})});
async function book(mode:"business"|"personal"="business"){
 const id=store.newVisitorId(),cookie="tf_box="+id;
 expect((await req(cookie,"POST","/api/mode",{mode})).statusCode).toBe(200);
 if(mode==="business")expect((await req(cookie,"PATCH","/api/period",{year:2026,half:2})).statusCode).toBe(200);
 else expect((await req(cookie,"PATCH","/api/personal",{year:2026})).statusCode).toBe(200);
 return {cookie,id,file:path.join(path.dirname(store.uploadsDir(id)),"workspace.json")};
}
async function sale(cookie:string,total:number){
 const response=await req(cookie,"POST","/api/entries",{direction:"sale",date:"2026-10-01",merchant:"합성 매출",total,evidence:"card"});
 expect(response.statusCode).toBe(200);
 return response.json().business.entries.at(-1);
}
async function get(cookie:string,url:string){
 const res=await req(cookie,"GET",url);expect(res.statusCode).toBe(200);return res.json();
}
const upload=(cookie:string)=>app.inject({method:"POST",url:"/api/documents",headers:{cookie,"content-type":"multipart/form-data; boundary=b"},payload:'--b\r\nContent-Disposition: form-data; name="file"; filename="fixture.csv"\r\n\r\n카드이용내역\n이용일,가맹점,이용금액,승인번호\n2026-11-03,합성가게,11000,123001\n\r\n--b--\r\n'});
function archiveRequest(cookie:string,url:string,archive:Buffer,plan?:string){
 return app.inject({method:"POST",url,headers:{cookie,"content-type":"multipart/form-data; boundary=restore"},payload:Buffer.concat([
  Buffer.from("--restore\r\nContent-Disposition: form-data; name=\"file\"; filename=\"synthetic.zip\"\r\n\r\n"),archive,
  Buffer.from(plan?`\r\n--restore\r\nContent-Disposition: form-data; name="plan"\r\n\r\n${plan}\r\n--restore--\r\n`:"\r\n--restore--\r\n")
 ])});
}
const filing="/api/filing-snapshots",settle="/api/workflows/settlement",history="/api/workflows/history";
async function snapshot(cookie:string,status="draft",receiptHash?:string){
 const view=await get(cookie,filing);
 const id=randomUUID();
 const res=await req(cookie,"POST",filing,{id,revision:view.revision,formId:"vat",status,...(receiptHash?{receiptHash}:{})});
 expect(res.statusCode).toBe(200);
 return {id,revision:view.revision,record:(await get(cookie,filing)).snapshots.find((s:any)=>s.id===id)};
}
async function action(cookie:string,value:object,rev?:string){
 return req(cookie,"POST",settle+"/action",{revision:rev??(await get(cookie,settle)).revision,...value});
}
it("불변 신고 서식 판본과 수정 후 숫자 차이, 이전 자료 해시 및 다른 기간 비교 차단",async()=>{
 const {cookie}=await book();
 const e=await sale(cookie,330000),u=await upload(cookie);expect(u.statusCode).toBe(200);
 const doc=u.json().state.business.docs[0];
 const {id,revision,record}=await snapshot(cookie,"receiptAttached",doc.sha256);
 expect(record.status).toBe("receiptAttached");expect(record.result).not.toBeNull();
 const stale=await req(cookie,"POST",filing,{id:randomUUID(),revision,formId:"vat",status:"draft"});
 expect(stale.statusCode).toBe(409);
 const change=await req(cookie,"PATCH","/api/entries/"+e.id,{supply:350000,vat:35000});
 expect(change.statusCode).toBe(200);
 const diff=await get(cookie,filing+"/"+id+"/diff");
 expect(diff.comparable).toBe(true);expect(diff.resultDelta).toBe(5000);
 expect(diff.cells.some((c:any)=>c.taxDelta===5000)).toBe(true);
 expect(diff.saved).toEqual(record);
 expect((await req(cookie,"DELETE","/api/documents/"+doc.id)).statusCode).toBe(200);
 expect((await get(cookie,filing+"/"+id+"/diff")).sourceChanges.removed.some((r:any)=>r.sha256===doc.sha256)).toBe(true);
 expect((await req(cookie,"PATCH","/api/period",{year:2026,half:1})).statusCode).toBe(200);
 expect((await get(cookie,filing+"/"+id+"/diff")).comparable).toBe(false);
 expect((await get(cookie,filing)).snapshots[0]).toEqual(record);
});
it("타 보관함 판본을 조회하거나 다른 장부의 접수 자료로 저장할 수 없다",async()=>{
 const a=await book(),b=await book();await sale(a.cookie,11000);
 const made=await snapshot(a.cookie);
 expect((await req(b.cookie,"GET",filing+"/"+made.id+"/diff")).statusCode).toBe(404);
 const {revision}=await get(b.cookie,filing);
 expect((await req(b.cookie,"POST",filing,{id:randomUUID(),revision,formId:"vat",status:"receiptAttached",receiptHash:"0".repeat(64)})).statusCode).toBe(409);
});
it("두 건 부분 입금으로 원장의 한 매출 대조; 정산 금액 추가 계상 금지",async()=>{
 const {cookie}=await book();
 const e=await sale(cookie,11000);
 const rows=[{id:randomUUID(),date:"2026-10-05",direction:"in",amount:5000},{id:randomUUID(),date:"2026-10-07",direction:"in",amount:6000}];
 expect((await action(cookie,{kind:"add-facts",facts:rows})).statusCode).toBe(200);
 for(const row of rows)expect((await action(cookie,{kind:"link",link:{id:randomUUID(),factId:row.id,entryId:e.id,cash:row.amount,fee:0}})).statusCode).toBe(200);
 const v=await get(cookie,settle);
 expect(v.facts.map((f:any)=>f.remaining)).toEqual([0,0]);expect(v.entries.find((a:any)=>a.id===e.id).remaining).toBe(0);
 expect(v.months.find((m:any)=>m.month==="2026-10")).toMatchObject({in:11000,sales:11000});
 const state=await get(cookie,"/api/state");expect(state.business.entries).toHaveLength(1);expect(state.business.entries[0].total).toBe(11000);
 expect((await action(cookie,{kind:"link",link:{id:randomUUID(),factId:rows[0]!.id,entryId:e.id,cash:1,fee:0}})).statusCode).toBe(409);
 expect((await action(cookie,{kind:"remove-fact",id:rows[0]!.id,confirm:true})).statusCode).toBe(409);
 const l=v.links[0];expect((await action(cookie,{kind:"unlink",id:l.id,confirm:true})).statusCode).toBe(200);
 expect((await get(cookie,settle)).entries.find((a:any)=>a.id===e.id).remaining).toBe(5000);
});
it("원본 은행행 중복·다른 방향·확인 없는 수수료·stale revision 방어",async()=>{
 const {cookie}=await book();const e=await sale(cookie,11000);
 const u=await upload(cookie),doc=u.json().state.business.docs[0];
 const v=await get(cookie,settle);
 const f={id:randomUUID(),date:"2026-10-05",direction:"out",amount:10000,sourceHash:doc.sha256,rowLocator:"1시트 2행"};
 expect((await action(cookie,{kind:"add-facts",facts:[f]},v.revision)).statusCode).toBe(200);
 expect((await action(cookie,{kind:"add-facts",facts:[{...f,id:randomUUID()}]},v.revision)).statusCode).toBe(409);
 expect((await action(cookie,{kind:"add-facts",facts:[{...f,id:randomUUID()}]})).statusCode).toBe(409);
 expect((await action(cookie,{kind:"link",link:{id:randomUUID(),factId:f.id,entryId:e.id,cash:10000,fee:0}})).statusCode).toBe(409);
 expect((await action(cookie,{kind:"link",link:{id:randomUUID(),factId:f.id,entryId:e.id,cash:10000,fee:1000}})).statusCode).toBe(400);
 expect((await get(cookie,settle)).facts).toHaveLength(1);
});
it("복원 미리보기는 장부 bytes 불변, verified manifest, 오래된/다른 파일 승인 거절 및 정상 roundtrip",async()=>{
 const a=await book(),b=await book();
 await sale(a.cookie,11000);await upload(a.cookie);
 const {record}=await snapshot(a.cookie);
 const zipRes=await req(a.cookie,"GET","/api/backup.zip");expect(zipRes.statusCode).toBe(200);
 const zip=await JSZip.loadAsync(zipRes.rawPayload);
 expect(zip.file("manifest.json")).not.toBeNull();
 const original=await readFile(b.file,"utf8");
 const p=await archiveRequest(b.cookie,"/api/workflows/restore-preview",zipRes.rawPayload);
 expect(p.statusCode).toBe(200);expect(p.json().verification.required).toBe(1);
 expect(await readFile(b.file,"utf8")).toEqual(original);
 expect((await archiveRequest(a.cookie,"/api/restore",zipRes.rawPayload,p.json().token)).statusCode).toBe(409);
 await sale(b.cookie,22000);
 expect((await archiveRequest(b.cookie,"/api/restore",zipRes.rawPayload,p.json().token)).statusCode).toBe(409);
 const fresh=await archiveRequest(b.cookie,"/api/workflows/restore-preview",zipRes.rawPayload);expect(fresh.statusCode).toBe(200);
 const restored=await archiveRequest(b.cookie,"/api/restore",zipRes.rawPayload,fresh.json().token);expect(restored.statusCode).toBe(200);
 expect((await get(b.cookie,filing)).snapshots[0]).toEqual(record);
 expect((await get(b.cookie,history)).events.at(-1).kind).toBe("restore");
});
it("미리보기에서 같은 길이 원본 변조 및 변경 판본 검증 실패, 쓰지 않음",async()=>{
 const a=await book(),b=await book();await sale(a.cookie,33000);await upload(a.cookie);await snapshot(a.cookie);
 const data=(await req(a.cookie,"GET","/api/backup.zip")).rawPayload;
 const zip=await JSZip.loadAsync(data);
 const original=Object.keys(zip.files).find(f=>f.startsWith("originals/"))!;
 const bytes=await zip.file(original)!.async("nodebuffer");bytes[bytes.length-2]^=1;zip.file(original,bytes);
 const broken=await zip.generateAsync({type:"nodebuffer"}),before=await readFile(b.file,"utf8");
 expect((await archiveRequest(b.cookie,"/api/workflows/restore-preview",broken)).statusCode).toBe(400);
 const state=await JSZip.loadAsync(data),parsed=JSON.parse(await state.file("workspace.json")!.async("string"));
 parsed.business.workflow.filing.snapshots[0].formCells[0].amount=777;
 state.file("workspace.json",JSON.stringify(parsed));
 expect((await archiveRequest(b.cookie,"/api/workflows/restore-preview",await state.generateAsync({type:"nodebuffer"}))).statusCode).toBe(400);
 expect(await readFile(b.file,"utf8")).toBe(before);
});
it("변경 이력에 원문/성명 없이 digest·행수; 되돌리기와 지우기 보존 정책",async()=>{
 const {cookie}=await book();
 const created=await req(cookie,"POST","/api/entries",{direction:"sale",date:"2026-10-01",merchant:"원문비공개합성",total:11000,evidence:"card"});
 const events=(await get(cookie,history)).events;expect(events.at(-1).after.rows).toBe(1);
 expect(events.at(-1).beforeDigest).not.toBe(events.at(-1).afterDigest);
 expect(JSON.stringify(events)).not.toContain("원문비공개합성");
 const undo=await app.inject({method:"POST",url:"/api/undo",headers:{cookie,"x-taxflow-undo":created.headers["x-taxflow-undo"] as string}});
 expect(undo.statusCode).toBe(200);
 expect((await get(cookie,history)).events.at(-1).kind).toBe("undo");
 expect((await get(cookie,"/api/state")).business.entries).toHaveLength(0);
 expect((await req(cookie,"POST","/api/clear",{mode:"business"})).statusCode).toBe(200);
 expect((await get(cookie,history)).events).toEqual([]);
});
it("통합 세무대장 route: 원본 연결 자산·지급 기록, 조건부 비교는 읽기 전용, workflow 백업 복원",async()=>{
 const {cookie,file}=await book();
 const uploaded=await upload(cookie);expect(uploaded.statusCode).toBe(200);
 const doc=uploaded.json().state.business.docs[0],entry=uploaded.json().state.business.entries[0];
 expect((await req(cookie,"PATCH","/api/entries/"+entry.id,{account:"asset",use:"business",confirm:true})).statusCode).toBe(200);
 const planning="/api/workflows/tax-planning";
 let v=await get(cookie,planning);
 const source={docId:doc.id,sha256:doc.sha256};
 const asset={kind:"asset.save",requestId:"asset-1",value:{entryId:entry.id,source,acquiredOn:entry.date,inServiceOn:entry.date,dispositionKind:"none",group:"equipment",method:"unknown",note:"합성 검토"}};
 const saved=await req(cookie,"POST",planning+"/action",{revision:v.revision,action:asset});
 expect(saved.statusCode).toBe(200);
 expect((await req(cookie,"POST",planning+"/action",{revision:v.revision,action:asset})).statusCode).toBe(409);
 v=await get(cookie,planning);expect(v.assets).toHaveLength(1);
 const pay={kind:"payment.save",requestId:"pay-1",value:{label:"지급-1",workerRef:"코드 A",employmentClass:"regular",attribution:"2026-10",paidOn:"2026-10-10",gross:2000000,nationalTax:20000,localTax:2000,source,checkedPayment:true,note:"합성 지급"}};
 expect((await req(cookie,"POST",planning+"/action",{revision:v.revision,action:pay})).statusCode).toBe(200);
 v=await get(cookie,planning);
 expect(v.calendar.payments).toHaveLength(1);
 expect(v.calendar.tasks.length).toBeGreaterThan(0);
 const raw=await readFile(file,"utf8");
 const compare=await req(cookie,"POST",planning+"/scenario",{revision:v.revision,scenario:{year:2027,half:2,taxpayer:"exempt",selfFiling:true}});
 expect(compare.statusCode).toBe(200);expect(compare.json().after.year).toBe(2027);
 expect(await readFile(file,"utf8")).toBe(raw);
 const data=(await req(cookie,"GET","/api/backup.zip")).rawPayload;
 const second=await book(),preview=await archiveRequest(second.cookie,"/api/workflows/restore-preview",data);
 expect(preview.statusCode).toBe(200);
 expect((await archiveRequest(second.cookie,"/api/restore",data,preview.json().token)).statusCode).toBe(200);
 const copy=await get(second.cookie,planning);
 expect(copy.assets[0].linked).toBe(true);expect(copy.calendar.payments).toHaveLength(1);
});
it("실제 증빙·가져오기·OCR routes: 미리보기 비저장, 확정 시 원본 보존, 매핑 복원·교차 방문자 방어",async()=>{
 const a=await book(),b=await book(),name="custom-synthetic.csv";
 const content=Buffer.from("원본안내\n거래처,KRW금액,처리일,승인\n합성문구,11000,2026-10-05,84529123\n합성책방,22000,2026-10-06,84529124\n");
 const mapping={version:1,kind:"purchase",sheet:0,headerRow:1,date:2,merchant:0,total:1,approval:3,unit:"KRW"};
 const form=(cookie:string,kind:string,token?:string,bytes=content)=>app.inject({method:"POST",url:"/api/imports/"+kind,
  headers:{cookie,"content-type":"multipart/form-data; boundary=import"},payload:Buffer.concat([
  Buffer.from('--import\r\nContent-Disposition: form-data; name="mapping"\r\n\r\n'+JSON.stringify(mapping)+'\r\n'),
  ...(token?[Buffer.from('--import\r\nContent-Disposition: form-data; name="token"\r\n\r\n'+token+'\r\n')]:[]),
  Buffer.from('--import\r\nContent-Disposition: form-data; name="file"; filename="'+name+'"\r\nContent-Type: text/csv\r\n\r\n'),
  bytes,Buffer.from("\r\n--import--\r\n")
 ])});
 const before=await readFile(a.file,"utf8");
 const preview=await form(a.cookie,"preview");
 expect(preview.statusCode).toBe(200);expect(preview.json().canApply).toBe(true);
 expect(await readFile(a.file,"utf8")).toBe(before);
 expect((await form(b.cookie,"apply",preview.json().token)).statusCode).toBe(409);
 expect((await form(a.cookie,"apply",preview.json().token,Buffer.concat([content,Buffer.from("x")]))).statusCode).toBe(409);
 const imported=await form(a.cookie,"apply",preview.json().token);expect(imported.statusCode).toBe(200);
 const doc=imported.json().business.docs[0];
 expect(doc.importMapping).toEqual(mapping);
 expect(await store.readOriginal(a.id,doc.id)).toEqual(content);
 expect((await form(a.cookie,"apply",preview.json().token)).statusCode).toBe(200);
 expect((await get(a.cookie,"/api/state")).business.entries).toHaveLength(2);
 expect((await get(a.cookie,"/api/reconcile")).scope).toBe("business");
 expect((await get(a.cookie,"/api/ocr/"+doc.id)).coverage.sheets.length).toBe(1);
 expect((await req(b.cookie,"GET","/api/ocr/"+doc.id)).statusCode).toBe(404);
 const archive=(await req(a.cookie,"GET","/api/backup.zip")).rawPayload;
 const inspect=await archiveRequest(b.cookie,"/api/workflows/restore-preview",archive);expect(inspect.statusCode).toBe(200);
 expect((await archiveRequest(b.cookie,"/api/restore",archive,inspect.json().token)).statusCode).toBe(200);
 const copied=(await get(b.cookie,"/api/state")).business.docs[0];
 expect(copied.id).not.toBe(doc.id);expect(copied.importMapping).toEqual(mapping);expect(copied.importMappingHash).toBe(doc.importMappingHash);
 const broken=await JSZip.loadAsync(archive),ws=JSON.parse(await broken.file("workspace.json")!.async("string"));
 ws.business.docs[0].importMapping.date=0;
 broken.file("workspace.json",JSON.stringify(ws));
 expect((await archiveRequest(b.cookie,"/api/workflows/restore-preview",await broken.generateAsync({type:"nodebuffer"}))).statusCode).toBe(400);
});
it("이미 다른 자료에 포함된 거래를 보류나 현금 대조 가능 중복으로 표시하지 않는다",async()=>{
 const {cookie,id}=await book();const first=await sale(cookie,11000);
 const {SALES_INCLUDED}=await import("../index");
 await store.withWorkspace(id,ws=>{
   ws.business.entries.push({...first,id:"synthetic-covered",check:SALES_INCLUDED});
 });
 const evidence=(await import("../../../../services/api/src/workflows/evidence")).buildEvidenceWorkbench(await store.loadWorkspace(id),"0".repeat(64));
 expect(evidence.groups.find(g=>g.rowId==="synthetic-covered")).toMatchObject({covered:true,pending:false,included:false,reviewState:"covered"});
 const v=await get(cookie,settle);
 expect(v.entries.map((e:any)=>e.id)).not.toContain("synthetic-covered");
 expect(v.months.find((m:any)=>m.month==="2026-10").sales).toBe(11000);
});
it("신고 판본 납부↔환급 부호 전환, 연간 종소세 반기 이동, 선택 항목 변경 시 잘못된 행 짝짓기 방지",async()=>{
 const {cookie}=await book();await sale(cookie,330000);
 const {id}=await snapshot(cookie);
 expect((await req(cookie,"PATCH","/api/answers",{vatPrepaid:60000})).statusCode).toBe(200);
 const flipped=await get(cookie,filing+"/"+id+"/diff");
 expect(flipped.saved.result.label).toBe("낼 부가세");
 expect(flipped.currentResult.label).toBe("돌려받을 부가세");
 expect(flipped.resultDelta).toBe(-60000);
 expect((await req(cookie,"PATCH","/api/answers",{wageGross:50000000,carriedLoss:10000})).statusCode).toBe(200);
 const v=await get(cookie,filing),annual=randomUUID();
 expect((await req(cookie,"POST",filing,{id:annual,revision:v.revision,formId:"income",status:"draft"})).statusCode).toBe(200);
 expect((await req(cookie,"PATCH","/api/answers",{wageGross:null,carriedLoss:20000})).statusCode).toBe(200);
 expect((await req(cookie,"PATCH","/api/period",{year:2026,half:1})).statusCode).toBe(200);
 const diff=await get(cookie,filing+"/"+annual+"/diff");
 expect(diff.comparable).toBe(true);expect(diff.saved.period).toBe("2026");
 expect(diff.cells.filter((c:any)=>c.no===""&&c.before&&c.after).every((c:any)=>c.before.label===c.after.label)).toBe(true);
});
it("삭제된 정산 상대의 금액은 확인 연결이 아니라 재검토 예약으로 보여 주고 명시적 해제 전 재연결하지 않는다",async()=>{
 const {cookie}=await book();const e=await sale(cookie,11000);
 const f={id:randomUUID(),date:"2026-10-05",direction:"in",amount:11000};
 expect((await action(cookie,{kind:"add-facts",facts:[f]})).statusCode).toBe(200);
 expect((await action(cookie,{kind:"link",link:{id:randomUUID(),factId:f.id,entryId:e.id,cash:11000,fee:0}})).statusCode).toBe(200);
 expect((await req(cookie,"DELETE","/api/entries/"+e.id)).statusCode).toBe(200);
 const state=await get(cookie,settle);
 expect(state.facts[0]).toMatchObject({remaining:0,confirmed:0,reviewReserved:11000});expect(state.links[0].status).toBe("review");
});
