import {afterAll,beforeAll,expect,it,vi} from "vitest";
import {mkdtemp,readFile,writeFile,rm,readdir} from "node:fs/promises";
import path from "node:path";
import {tmpdir} from "node:os";
import {randomUUID} from "node:crypto";
import type {FastifyInstance} from "fastify";
import JSZip from "jszip";
let dir:string,app:FastifyInstance,store:typeof import("../../../../services/api/src/store");
beforeAll(async()=>{
 dir=await mkdtemp(path.join(tmpdir(),"taxflow-recovery-export-"));vi.stubEnv("TAXFLOW_DATA_DIR",dir);vi.stubEnv("TAXFLOW_NO_AUTOSTART","1");
 vi.stubEnv("TAXFLOW_SHARED","1");vi.stubEnv("LOG_LEVEL","silent");
 store=await import("../../../../services/api/src/store");
 app=await (await import("../../../../services/api/src/server")).buildServer();
});
afterAll(async()=>{await app?.close();await rm(dir,{recursive:true,force:true});vi.unstubAllEnvs();});
async function visitor(){
 const id=store.newVisitorId(),cookie="tf_box="+id;
 await app.inject({method:"POST",url:"/api/mode",headers:{cookie},payload:{mode:"business"}});
 return {id,cookie,file:path.join(path.dirname(store.uploadsDir(id)),"workspace.json")};
}
const csv="카드이용내역\n이용일,가맹점,이용금액,승인번호\n2026-11-03,합성가게,11000,123001\n";
const upload=(cookie:string)=>app.inject({method:"POST",url:"/api/documents",headers:{cookie,"content-type":"multipart/form-data; boundary=b"},payload:'--b\r\nContent-Disposition: form-data; name="file"; filename="fixture.csv"\r\n\r\n'+csv+'\r\n--b--\r\n'});
async function collect(stream:AsyncIterable<Buffer>){
 const buffers:Buffer[]=[];for await(const b of stream)buffers.push(b);return Buffer.concat(buffers);
}

it("문법상 정상이나 필수 장부 구조나 이전 사본이 깨졌으면 저장을 멈추고 원래 파일을 보존한다",async()=>{
 const {id,cookie,file}=await visitor();
 const valid=JSON.parse(await readFile(file,"utf8"));
 for(const mutate of [
  (v:typeof valid)=>{delete v.business.answers;},
  (v:typeof valid)=>{v.personal.year="2026";},
  (v:typeof valid)=>{v.business.period.half=3;},
  (v:typeof valid)=>{v.personal.items=[null];},
  (v:typeof valid)=>{v.before={business:{docs:[]},personal:{docs:[]}};},
 ]){
  const broken=structuredClone(valid);mutate(broken);
  const raw=JSON.stringify(broken);await writeFile(file,raw);
  const read=await app.inject({url:"/api/state",headers:{cookie}});
  expect(read.statusCode).toBe(409);expect(read.json().unreadable).toBe(true);
  expect((await app.inject({method:"POST",url:"/api/mode",headers:{cookie},payload:{mode:"personal"}})).statusCode).toBe(409);
  expect(await readFile(file,"utf8")).toBe(raw);
 }
 const raw=await readFile(file,"utf8");
 expect((await app.inject({method:"POST",url:"/api/set-aside",headers:{cookie}})).statusCode).toBe(200);
 const saved=(await readdir(path.dirname(file))).filter(name=>name.startsWith("workspace.json.broken-"));
 expect(saved).toHaveLength(1);expect(await readFile(path.join(path.dirname(file),saved[0]!),"utf8")).toBe(raw);
 expect((await store.loadWorkspace(id)).mode).toBeNull();
});

it("원본 바이트가 달라진 자료는 성공한 백업 파일이나 정상 원본으로 반환하지 않는다",async()=>{
 const {id,cookie}=await visitor();
 const loaded=(await upload(cookie)).json().state.business;
 const doc=loaded.docs[0];
 const file=path.join(store.uploadsDir(id),doc.id);
 const data=await readFile(file);
 data[data.length-2]^=1;
 await writeFile(file,data); // same size, different bytes, synthetic fixture only
 const res=await app.inject({url:"/api/documents/"+doc.id+"/file",headers:{cookie}});
 expect(res.statusCode).toBe(409);
 const {backup}=await import("../../../../services/api/src/transfer");
 const ws=await store.loadWorkspace(id);
 await expect(collect(backup(id,ws,"business"))).rejects.toThrow(/원본/);
 expect(await readFile(file)).toEqual(data); // do not silently rewrite/delete it
});

it("선택적 미리보기가 없어도 원본은 열리고 백업은 복원 가능한 원본을 유지한다",async()=>{
 const {id,cookie}=await visitor();
 const doc=(await upload(cookie)).json().state.business.docs[0];
 const previewId=randomUUID();
 await store.withWorkspace(id,ws=>{ws.business.docs[0]!.previewId=previewId;});
 const reply=await app.inject({url:"/api/documents/"+doc.id+"/file",headers:{cookie}});
 expect(reply.statusCode).toBe(200);
 expect(reply.body).toBe(csv);
 const response=await app.inject({url:"/api/backup.zip",headers:{cookie}});
 expect(response.statusCode).toBe(200);
 const zip=await JSZip.loadAsync(response.rawPayload);
 expect(await zip.file("originals/"+doc.id+" fixture.csv")!.async("string")).toBe(csv);
 const {readBackup}=await import("../../../../services/api/src/transfer");
 const recovered=await readBackup(response.rawPayload,8_000_000);
 const separate=store.newVisitorId();
 await recovered.save(separate);
 expect(recovered.books.business!.docs[0]?.previewId).toBeUndefined();
});

it("새 파생 미리보기의 내용이 변하면 원본을 열고 정상 백업에서 변조된 미리보기만 빼낸다",async()=>{
 const {id,cookie}=await visitor();
 const doc=(await upload(cookie)).json().state.business.docs[0];
 const {createHash}=await import("node:crypto");
 const previewId=randomUUID(), preview=Buffer.from("derived preview fixture");
 await store.withWorkspace(id,async ws=>{
  await store.saveOriginal(id,previewId,preview);Object.assign(ws.business.docs[0]!,{
   previewId,previewSize:preview.length,previewSha256:createHash("sha256").update(preview).digest("hex"),
  });
 });
 const shown=await app.inject({url:"/api/documents/"+doc.id+"/file",headers:{cookie}});
 expect(shown.rawPayload).toEqual(preview);expect(shown.headers["x-taxflow-document-view"]).toBe("preview");
 const raw=await app.inject({url:"/api/documents/"+doc.id+"/file?original=1",headers:{cookie}});
 expect(raw.body).toBe(csv);expect(raw.headers["x-taxflow-document-view"]).toBe("original");
 // A valid derivative must not disguise a changed original.
 const actual=path.join(store.uploadsDir(id),doc.id), good=await readFile(actual);
 const changed=Buffer.from(good);changed[0]^=1;await writeFile(actual,changed);
 expect((await app.inject({url:"/api/documents/"+doc.id+"/file",headers:{cookie}})).statusCode).toBe(409);
 expect((await app.inject({url:"/api/documents/"+doc.id+"/file?original=1",headers:{cookie}})).statusCode).toBe(409);
 await writeFile(actual,good);
 const damaged=Buffer.from(preview);damaged[0]^=1;await writeFile(path.join(store.uploadsDir(id),previewId),damaged);
 expect((await app.inject({url:"/api/documents/"+doc.id+"/file",headers:{cookie}})).body).toBe(csv);
 const packed=await app.inject({url:"/api/backup.zip",headers:{cookie}});
 expect(packed.statusCode).toBe(200);
 const zip=await JSZip.loadAsync(packed.rawPayload);
 expect(zip.file("originals/"+previewId)).toBeNull();
 // Even externally altered preview content in a backup cannot replace that original.
 zip.file("originals/"+previewId,damaged);
 const {readBackup}=await import("../../../../services/api/src/transfer");
 const found=await readBackup(await zip.generateAsync({type:"nodebuffer"}),8_000_000);
 await found.save(store.newVisitorId());
 expect(found.books.business!.docs[0]).not.toHaveProperty("previewId");
 expect(found.books.business!.docs[0]).not.toHaveProperty("previewSha256");
});

it("기존의 선택 전 mode 및 비어 있는 되돌리기 사본은 정상 레거시 장부로 읽는다",async()=>{
 const {file,cookie}=await visitor();
 const old=JSON.parse(await readFile(file,"utf8"));delete old.mode;old.before=null;
 await writeFile(file,JSON.stringify(old));
 const reply=await app.inject({url:"/api/state",headers:{cookie}});
 expect(reply.statusCode).toBe(200);expect(reply.json().mode).toBeNull();
 expect((await app.inject({method:"POST",url:"/api/mode",headers:{cookie},payload:{mode:"business"}})).statusCode).toBe(200);
});

it("필수 원본의 누락이나 크기 변화는 ZIP 응답 시작 전에 409로 알린다",async()=>{
 const {id,cookie}=await visitor();const doc=(await upload(cookie)).json().state.business.docs[0];
 const file=path.join(store.uploadsDir(id),doc.id);
 await writeFile(file,"short fixture");
 const failed=await app.inject({url:"/api/backup.zip",headers:{cookie}});
 expect(failed.statusCode).toBe(409);expect(failed.json().message).toContain("원본");
 await rm(file);
 expect((await app.inject({url:"/api/backup.zip",headers:{cookie}})).statusCode).toBe(409);
 expect((await app.inject({url:"/api/state",headers:{cookie}})).json().business.docs).toHaveLength(1);
});
