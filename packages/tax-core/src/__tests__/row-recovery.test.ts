import {afterAll,beforeAll,expect,it,vi} from "vitest";
import {mkdtemp,rm} from "node:fs/promises";
import path from "node:path";
import {tmpdir} from "node:os";
import type {FastifyInstance} from "fastify";
import JSZip from "jszip";
import {recoveryPositions} from "../../../../services/api/src/row-recovery";
import type {PersonalBook} from "../index";

it("이전 중복 거래의 여러 위치는 삭제 표시를 복원하되 살아 있는 다른 원본의 행은 가져오지 않는다",()=>{
 const rows = new Map([["kept",{id:"kept",docIds:["file","other"]}],["foreign",{id:"foreign",docIds:["other"]}]]);
 const old={id:"file",rowIds:["deleted","deleted","kept"],removed:[0]};
 expect(recoveryPositions(old,rows)).toEqual([0,1]);
 expect(recoveryPositions({...old,removed:[99]},rows)).toBeNull();
 expect(recoveryPositions({...old,rowIds:["deleted","deleted","foreign"]},rows)).toBeNull();
 expect(recoveryPositions({...old,rowIds:["deleted","deleted","missing"]},rows)).toBeNull();
 expect(recoveryPositions({...old,rowIds:["kept","kept","deleted"]},rows)).toBeNull();
 expect(recoveryPositions({id:"file"},rows)).toEqual([]);
 // Old stale (unused) index with no deletions is not used to create rows.
 expect(recoveryPositions({id:"file",rowIds:["missing"]},rows)).toEqual([]);
});

let dir:string,app:FastifyInstance,store:typeof import("../../../../services/api/src/store");
beforeAll(async()=>{
 dir=await mkdtemp(path.join(tmpdir(),"taxflow-recovery-"));vi.stubEnv("TAXFLOW_DATA_DIR",dir);vi.stubEnv("TAXFLOW_NO_AUTOSTART","1");
 vi.stubEnv("TAXFLOW_SHARED","1");vi.stubEnv("LOG_LEVEL","silent");
 store=await import("../../../../services/api/src/store");app=await (await import("../../../../services/api/src/server")).buildServer();
});
afterAll(async()=>{await app?.close();await rm(dir,{recursive:true,force:true});vi.unstubAllEnvs();});
const csv="카드이용내역\n이용일,가맹점,이용금액,승인번호\n2026-10-01,합성 A,11000,123001\n2026-10-02,합성 B,22000,123002\n";
const up=(c:string,route:string,name:string,data:Buffer|string)=> app.inject({method:"POST",url:"/api/"+route,headers:{cookie:c,"content-type":"multipart/form-data; boundary=r"},payload:Buffer.concat([Buffer.from('--r\r\nContent-Disposition: form-data; name="file"; filename="'+name+'"\r\n\r\n'),Buffer.from(data),Buffer.from('\r\n--r--\r\n')])});
it("세액 충돌이 풀리면 남은 사업 영수증도 다시 확인하라고 하지 않는다",async()=>{
 const cookie="tf_box="+store.newVisitorId(),headers={cookie};
 await app.inject({method:"POST",url:"/api/mode",headers,payload:{mode:"business"}});
 const table="카드이용내역\n이용일,가맹점,이용금액,승인번호,부가세\n2025-10-05,합성문구,11000,84529123,500";
 const id=(await up(cookie,"documents","table.csv",table)).json().results[0].docId;
 const read=vi.spyOn(await import("../../../../services/api/src/read"),"readDocument").mockResolvedValue({kind:"pages",
   pages:[["신용카드 매출전표","합성문구","거래일시 2025-10-05","승인번호 84529123","공급가액 10,000","부가세 1,000","합계 11,000"]]});
 try {
   const before=(await up(cookie,"documents","receipt.jpg","synthetic receipt")).json().state.business;
   expect(before.entries).toHaveLength(1);expect(before.docs.map((d:{status:string})=>d.status)).toEqual(["check","check"]);
   const after=(await app.inject({method:"DELETE",url:"/api/documents/"+id,headers})).json().business;
   expect(after.entries[0].check).toBeUndefined();
   expect(after.docs[0].status).toBe("done");expect(after.docs[0].message).not.toContain("달라요");
 } finally {read.mockRestore();}
});
it("간소화 항목에 한 번 답하면 양쪽 원본의 금액 확인 안내가 함께 풀린다",async()=>{
 const cookie="tf_box="+store.newVisitorId(),headers={cookie};
 await app.inject({method:"POST",url:"/api/mode",headers,payload:{mode:"personal"}});
 const page=(sum:string)=>["2025년 귀속 소득·세액공제증명서류","[보장성 보험, 장애인전용보장성보험]","인별합계금액 "+sum];
 const read=vi.spyOn(await import("../../../../services/api/src/read"),"readDocument")
   .mockResolvedValueOnce({kind:"pages",pages:[page("110,000")]}).mockResolvedValue({kind:"pages",pages:[page("120,000")]});
 try {
   await up(cookie,"documents","one.pdf","synthetic one");
   const b=(await up(cookie,"documents","two.pdf","synthetic two")).json().state.personal as PersonalBook;
   expect(b.items).toHaveLength(1);expect(b.items[0]!.check).toBeTruthy();
   expect.soft(b.docs.map(d=>d.status)).toEqual(["check","check"]);
   const saved=await app.inject({method:"PATCH",url:"/api/items/"+b.items[0]!.id,headers,payload:{confirm:true,date:b.items[0]!.date,amount:120000}});
   const after=saved.json().personal as PersonalBook;
   expect(after.items[0]!.check).toBeUndefined();expect(after.docs.map(d=>d.status)).toEqual(["done","done"]);
 } finally {read.mockRestore();}
});
it("합쳐진 영수증 줄을 삭제한 뒤 두 원본을 다시 올려도 한 줄로 복원한다",async()=>{
 const cookie="tf_box="+store.newVisitorId(),headers={cookie};
 await app.inject({method:"POST",url:"/api/mode",headers,payload:{mode:"personal"}});
 const read=vi.spyOn(await import("../../../../services/api/src/read"),"readDocument").mockResolvedValue({kind:"pages",
   pages:[["신용카드 매출전표","합성문구","거래일시 2025-10-05","승인번호 84529123","합계 11,000"]]});
 try {
   const upload=async(id:string)=>(await up(cookie,"documents",id+".jpg","synthetic-"+id)).json().state.personal as PersonalBook;
   await upload("a"); const first=await upload("b");
   expect(first.items).toHaveLength(1);expect(first.items[0]!.docIds).toHaveLength(2);
   await app.inject({method:"DELETE",url:"/api/items/"+first.items[0]!.id,headers});
   const one=await upload("b");
   await app.inject({method:"PATCH",url:"/api/items/"+one.items[0]!.id,headers,payload:{amount:10500}});
   const restored=await upload("a");
   expect(restored.items).toHaveLength(1);expect(restored.items[0]!.amount).toBe(10500);
   expect(restored.items[0]!.receiptProofs?.map(p=>p.docId).sort()).toEqual(restored.docs.map(d=>d.id).sort());
 } finally {read.mockRestore();}
});
it("간소화의 일부 항목이 선행 원본과 합쳐져도 백업 이동 후 지운 항목만 되살린다",async()=>{
 const cookie="tf_box="+store.newVisitorId(),headers={cookie};
 await app.inject({method:"POST",url:"/api/mode",headers,payload:{mode:"personal"}});
 const title="2025년 귀속 소득·세액공제증명서류",insurance=[title,"[보장성 보험, 장애인전용보장성보험]","인별합계금액 110,000"];
 const pages=[[title,"[신용카드]","일반 220,000","인별합계금액 220,000"],insurance];
 const read=vi.spyOn(await import("../../../../services/api/src/read"),"readDocument")
   .mockResolvedValueOnce({kind:"pages",pages:[insurance]}).mockResolvedValue({kind:"pages",pages});
 try {
   await up(cookie,"documents","first.pdf","synthetic insurance");
   const upload=async(c:string)=>(await up(c,"documents","second.pdf","synthetic bundle")).json().state.personal as PersonalBook;
   const b=await upload(cookie);
   expect(b.items.map(i=>i.category)).toEqual(["insurance","usage"]);
   await app.inject({method:"PATCH",url:"/api/items/"+b.items[0]!.id,headers,payload:{amount:99000}});
   await app.inject({method:"DELETE",url:"/api/items/"+b.items[1]!.id,headers});
   const backup=await app.inject({url:"/api/backup.zip",headers});
   const other="tf_box="+store.newVisitorId();
   expect((await up(other,"restore","backup.zip",backup.rawPayload)).statusCode).toBe(200);
   const restored=await upload(other);
   expect(restored.items.map(i=>[i.category,i.amount,i.docIds.length])).toEqual([["insurance",99000,2],["usage",220000,1]]);
 } finally {read.mockRestore();}
});
it("삭제한 줄의 백업 위치가 훼손돼도 장부는 복원하고 줄은 되살리지 않는다. 정상 백업은 삭제 줄만 복구한다",async()=>{
 const c="tf_box="+store.newVisitorId();
 await app.inject({method:"POST",url:"/api/mode",headers:{cookie:c},payload:{mode:"business"}});
 const first=(await up(c,"documents","card.csv",csv)).json().state.business;
 expect(first.entries).toHaveLength(2);
 const deleted=first.entries.find((r:{total:number})=>r.total===11000);
 await app.inject({method:"DELETE",url:"/api/entries/"+deleted.id,headers:{cookie:c}});
 const backup=(await app.inject({url:"/api/backup.zip",headers:{cookie:c}})).rawPayload;
 const z=await JSZip.loadAsync(backup), state=JSON.parse(await z.file("workspace.json")!.async("string"));
 const mapping=state.business.docs[0];
 expect(mapping.rowIds).toHaveLength(2);
 expect(mapping.removed).toHaveLength(1);
 const activeIndex=mapping.removed[0]===0?1:0;
 for(const mutate of [(d:typeof mapping)=>{d.removed=[999];},(d:typeof mapping)=>{d.rowIds[activeIndex]="unknown";},
   (d:typeof mapping)=>{d.removed=[activeIndex];}]){
  const changed=structuredClone(state);mutate(changed.business.docs[0]);
  z.file("workspace.json",JSON.stringify(changed));
  const restored=await up(c,"restore","broken.zip",await z.generateAsync({type:"nodebuffer"}));
  expect(restored.statusCode).toBe(200);
  expect(restored.json().business.entries.map((r:{total:number})=>r.total)).toEqual([22000]);
  const again=(await up(c,"documents","card.csv",csv)).json();
  expect(again.results[0].status).toBe("same");
  expect(again.state.business.entries).toHaveLength(1);
 }
 expect((await up(c,"restore","valid.zip",backup)).statusCode).toBe(200);
 const recovered=(await up(c,"documents","card.csv",csv)).json();
 expect(recovered.results[0].message).toContain("삭제한 1건");
 expect(recovered.state.business.entries.map((r:{total:number})=>r.total).sort((a:number,b:number)=>a-b)).toEqual([11000,22000]);
});
