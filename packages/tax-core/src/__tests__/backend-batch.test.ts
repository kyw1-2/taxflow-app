import {afterAll,beforeAll,expect,it,vi} from "vitest";
import {mkdtemp,rm,readdir} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import type {FastifyInstance} from "fastify";
import {expectUndoWithHistory} from "./workflow-assertions";
let dir:string,app:FastifyInstance,store:typeof import("../../../../services/api/src/store");
beforeAll(async()=>{
 dir=await mkdtemp(path.join(tmpdir(),"taxflow-batch-"));vi.stubEnv("TAXFLOW_DATA_DIR",dir);vi.stubEnv("TAXFLOW_NO_AUTOSTART","1");
 vi.stubEnv("TAXFLOW_SHARED","1");vi.stubEnv("LOG_LEVEL","silent");
 store=await import("../../../../services/api/src/store");app=await (await import("../../../../services/api/src/server")).buildServer();
});
afterAll(async()=>{await app?.close();await rm(dir,{recursive:true,force:true});vi.unstubAllEnvs();});
async function book(){
 const owner=store.newVisitorId(),cookie="tf_box="+owner;
 await app.inject({method:"POST",url:"/api/mode",headers:{cookie},payload:{mode:"business"}});
 await app.inject({method:"PATCH",url:"/api/period",headers:{cookie},payload:{year:2026,half:2}});
 return {owner,cookie};
}
const data=(i:number)=>"카드이용내역\n이용일,가맹점,이용금액,승인번호\n2026-10-01,합성상점"+i+",11000,12300"+i+"\n";
const batch=(cookie:string,numbers:number[])=>app.inject({method:"POST",url:"/api/documents",headers:{cookie,"content-type":"multipart/form-data; boundary=b"},
 payload:numbers.map(i=>'--b\r\nContent-Disposition: form-data; name="file"; filename="item'+i+'.csv"\r\n\r\n'+data(i)+"\r\n").join("")+"--b--\r\n"});
const state=(cookie:string)=>app.inject({url:"/api/state",headers:{cookie}});
const edit=(cookie:string)=>app.inject({method:"PATCH",url:"/api/answers",headers:{cookie},payload:{vatPrepaid:777}});

it("파일 묶음 사이 다른 탭의 저장이 끼면 부분 취소를 묶음 전체 취소로 안내하지 않는다",async()=>{
 const {cookie,owner}=await book();
 const readModule=await import("../../../../services/api/src/read");const read=readModule.readDocument;
 let started!:()=>void,resume!:()=>void;
 const entered=new Promise<void>(r=>{started=r;}),waiting=new Promise<void>(r=>{resume=r;});
 let count=0;
 const spy=vi.spyOn(readModule,"readDocument").mockImplementation(async(...args)=>{
  if(++count===2){started();await waiting;}return read(...args);
 });
 try{
  const uploading=batch(cookie,[1,2]);
  await entered;
  expect((await state(cookie)).json().business.docs).toHaveLength(1);
  const other=await edit(cookie);
  expect(other.statusCode).toBe(200);
  resume();
  const result=await uploading;
  expect(result.json().results.map((r:{status:string})=>r.status)).toEqual(["done","done"]);
  expect(result.json().state.business.docs).toHaveLength(2);
  expect(result.json().state.business.answers.vatPrepaid).toBe(777);
  expect(result.headers["x-taxflow-undo"]).toBeUndefined();
  expect((await store.loadWorkspace(owner)).before).toBeUndefined();
 }finally{resume();spy.mockRestore();}
},30_000);

it("중간 저장이 없는 원본 묶음은 입력 전 값과 전체 원본을 함께 복구한다",async()=>{
 const {cookie,owner}=await book();
 const prior=(await state(cookie)).json().business;
 const response=await batch(cookie,[1,2,2]);
 expect(response.json().state.business.docs).toHaveLength(2);
 const undo=response.headers["x-taxflow-undo"];
 expect(typeof undo).toBe("string");
 const result=await app.inject({method:"POST",url:"/api/undo",headers:{cookie,"x-taxflow-undo":String(undo)}});
 expect(result.statusCode).toBe(200);expectUndoWithHistory(prior,result.json().business);
 expect(await readdir(store.uploadsDir(owner))).toEqual([]);
});

it("장부 변경 응답과 오류 응답은 중간 브라우저·프록시 캐시에 저장하지 않는다",async()=>{
 const {cookie}=await book();
 expect((await edit(cookie)).headers["cache-control"]).toContain("no-store");
 expect((await state(cookie)).headers["cache-control"]).toContain("no-store");
 expect((await app.inject({method:"PATCH",url:"/api/answers",headers:{cookie},payload:{vatPrepaid:-1}})).headers["cache-control"]).toContain("no-store");
});

it("묶음의 변경 없는 후속 작업은 다른 탭의 되돌리기를 지우거나 새 저장을 발급하지 않는다",async()=>{
 const {owner}=await book();
 const saves=vi.fn(),a={id:"batch",saved:saves},b={id:"other",saved:vi.fn()};
 await store.withWorkspace(owner,ws=>{ws.business.profile.name="첫 변경";},a);
 await store.withWorkspace(owner,ws=>{ws.business.answers.vatPrepaid=123;},b);
 const before=await store.loadWorkspace(owner);
 await store.withWorkspace(owner,()=>{},a);
 expect(await store.loadWorkspace(owner)).toEqual(before);
 expect(saves).toHaveBeenCalledTimes(1);
 expect((await store.loadWorkspace(owner)).before?.actionId).toBe("other");
 await store.withWorkspace(owner,ws=>{ws.business.profile.name="후속 변경";},a);
 expect(saves.mock.calls.map(([available])=>available)).toEqual([true,false]);
 expect((await store.loadWorkspace(owner)).before).toBeUndefined();
});
