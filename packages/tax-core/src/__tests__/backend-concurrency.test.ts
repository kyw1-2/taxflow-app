import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import JSZip from "jszip";
let dir:string, app:FastifyInstance, store:typeof import("../../../../services/api/src/store");
beforeAll(async()=>{
 dir=await mkdtemp(path.join(tmpdir(),"taxflow-api-race-"));
 vi.stubEnv("TAXFLOW_DATA_DIR",dir); vi.stubEnv("TAXFLOW_NO_AUTOSTART","1");
 vi.stubEnv("TAXFLOW_SHARED","1"); vi.stubEnv("LOG_LEVEL","silent");
 store=await import("../../../../services/api/src/store");
 app=await (await import("../../../../services/api/src/server")).buildServer();
});
afterAll(async()=>{await app?.close(); await rm(dir,{recursive:true,force:true});vi.unstubAllEnvs();});
const cookie=()=> "tf_box="+store.newVisitorId();
const csv="카드이용내역\n이용일,가맹점,이용금액,승인번호\n2025-05-01,합성상점,11000,123001\n";
const mode=(c:string)=>app.inject({method:"POST",url:"/api/mode",headers:{cookie:c},payload:{mode:"business"}});
const period=(c:string,half:number)=>app.inject({method:"PATCH",url:"/api/period",headers:{cookie:c},payload:{year:2025,half}});
const upload=(c:string,expected?:string)=>app.inject({method:"POST",url:"/api/documents",headers:{cookie:c,...(expected?{"x-taxflow-period":expected}:{}),"content-type":"multipart/form-data; boundary=b"},payload:'--b\r\nContent-Disposition: form-data; name="file"; filename="receipt.csv"\r\n\r\n'+csv+'\r\n--b--\r\n'});
function gate(){
 let ready!:()=>void, resume!:()=>void;
 const started=new Promise<void>(resolve=>{ready=resolve;}), waiting=new Promise<void>(resolve=>{resume=resolve;});
 return {started,resume,async pause(){ready();await waiting;}};
}

it("파일을 읽는 중 신고 반기가 바뀌면 옛 화면으로 올린 자료를 새 장부에 저장하지 않는다",async()=>{
 const c=cookie(); await mode(c); await period(c,1);
 const reader=await import("../../../../services/api/src/read");
 const read=reader.readDocument, g=gate();
 const spy=vi.spyOn(reader,"readDocument").mockImplementationOnce(async(...args)=>{await g.pause();return read(...args);});
 try {
  const pending=upload(c,"2025-1");
  await g.started;
  expect((await period(c,2)).statusCode).toBe(200);
  g.resume();
  const result=(await pending).json();
  expect(result.results[0].status).toBe("failed");
  expect(result.state.business.period).toEqual({year:2025,half:2});
  expect(result.state.business.docs).toEqual([]);
 } finally {g.resume();spy.mockRestore();}
});

it("백업이 읽는 원본은 원장을 비워도 유지되고 응답 종료 뒤 회수한다",async()=>{
 const c=cookie(); await mode(c);
 const state=(await upload(c)).json().state;
 const id=state.business.docs[0].id, owner=c.slice("tf_box=".length);
 const name=path.join(store.uploadsDir(owner),id);
 const read=store.readOriginal,g=gate();
 const spy=vi.spyOn(store,"readOriginal").mockImplementationOnce(async(...args)=>{await g.pause();return read(...args);});
 try {
  const pending=app.inject({url:"/api/backup.zip?book=business",headers:{cookie:c}});
  await g.started;
  expect((await app.inject({method:"POST",url:"/api/clear",headers:{cookie:c},payload:{mode:"business"}})).statusCode).toBe(200);
  expect((await app.inject({url:"/api/state",headers:{cookie:c}})).json().business.docs).toEqual([]);
  // No active ledger or undo entry owns the prior file at this point.
  const kept=await stat(name).then(()=>true,()=>false);
  g.resume();
  const response=await pending;
  expect(kept).toBe(true);
  expect(response.statusCode).toBe(200);
  const zip=await JSZip.loadAsync(response.rawPayload);
  const original=Object.keys(zip.files).find(f=>f.startsWith("originals/"+id+" "));
  expect(original).toBeTruthy();
  expect(await zip.file(original!)!.async("string")).toBe(csv);
  await vi.waitFor(async()=>expect(await stat(name).then(()=>true,()=>false)).toBe(false));
 } finally {g.resume();spy.mockRestore();}
},20_000);

it("백업을 검증하는 동안 새 입력을 저장하면 나중에 끝난 복원이 이를 덮어쓰지 않는다", async()=>{
 const c=cookie(); await mode(c); await period(c,1);
 await upload(c);
 const backupResponse=await app.inject({url:"/api/backup.zip",headers:{cookie:c}});
 expect(backupResponse.statusCode).toBe(200);
 const transfer=await import("../../../../services/api/src/transfer");
 const importArchive=transfer.readBackup,g=gate();
 const spy=vi.spyOn(transfer,"readBackup").mockImplementationOnce(async(...args)=>{await g.pause();return importArchive(...args);});
 try {
  const restoring=app.inject({method:"POST",url:"/api/restore",headers:{cookie:c,"content-type":"multipart/form-data; boundary=r"},payload:Buffer.concat([Buffer.from('--r\r\nContent-Disposition: form-data; name="file"; filename="ledger.zip"\r\n\r\n'),backupResponse.rawPayload,Buffer.from('\r\n--r--\r\n')])});
  await g.started;
  expect((await app.inject({method:"PATCH",url:"/api/profile",headers:{cookie:c},payload:{name:"복원 중 새 입력"}})).statusCode).toBe(200);
  g.resume();
  expect((await restoring).statusCode).toBe(409);
  expect((await app.inject({url:"/api/state",headers:{cookie:c}})).json().business.profile.name).toBe("복원 중 새 입력");
 } finally {g.resume();spy.mockRestore();}
});

it("만료된 되돌리기 작업은 삭제된 보관함을 다시 만들지 않고 새 작업도 바꾸지 않는다",async()=>{
 const c=cookie(), owner=c.slice("tf_box=".length);
 await mode(c);
 const uploaded=await upload(c), undoId=String(uploaded.headers["x-taxflow-undo"]);
 const next=await app.inject({method:"PATCH",url:"/api/answers",headers:{cookie:c},payload:{vatPrepaid:42}});
 const nextId=next.headers["x-taxflow-undo"];
 await store.expireUndo(owner,undoId);
 const fresh=await store.loadWorkspace(owner);
 expect(fresh.before?.actionId).toBe(nextId);
 expect(fresh.business.answers.vatPrepaid).toBe(42);
 await store.sweepVisitors(Date.now()+25*60*60*1000);
 await store.expireUndo(owner,undoId);
 expect(await stat(path.dirname(store.uploadsDir(owner))).then(()=>true,()=>false)).toBe(false);
});

it("두 읽기 스냅샷 중 하나를 끝내도 다른 스냅샷의 원본은 유지하고 마지막 종료 후 회수한다",async()=>{
 const c=cookie(),owner=c.slice("tf_box=".length);await mode(c);
 const state=(await upload(c)).json().state;
 const id=state.business.docs[0].id;
 const a=await store.pinWorkspace(owner,()=>[id]);
 const b=await store.pinWorkspace(owner,()=>[id]);
 try{
  await app.inject({method:"POST",url:"/api/clear",headers:{cookie:c},payload:{mode:"business"}});
  const alive=()=>stat(path.join(store.uploadsDir(owner),id)).then(()=>true,()=>false);
  await a.release();await a.release();
  expect(await alive()).toBe(true);
  // A synthetic clock advancing by a day must not expire an active read snapshot.
  await store.sweepVisitors(Date.now()+25*60*60*1000);
  expect(await alive()).toBe(true);
  await b.release();
  expect(await alive()).toBe(false);
 }finally{await a.release();await b.release();}
});
