import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import {expectUndoWithHistory} from "./workflow-assertions";

const fault = vi.hoisted(() => ({ full: false, originals: 0, reads: 0 }));
vi.mock("node:fs/promises", async importOriginal => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return { ...fs, readFile: (...args: Parameters<typeof fs.readFile>) => {
    if (String(args[0]).endsWith("workspace.json")) fault.reads++;
    return fs.readFile(...args);
  }, writeFile: async (...args: Parameters<typeof fs.writeFile>) => {
    const file = String(args[0]);
    if ((fault.full && file.endsWith(".tmp")) ||
        (file.includes(path.sep+"originals"+path.sep) && fault.originals && --fault.originals === 0)) {
      await fs.writeFile(file,"partial");
      throw Object.assign(new Error("full"), { code: "ENOSPC" });
    }
    return fs.writeFile(...args);
  }};
});

let dir: string, app: FastifyInstance;
beforeAll(async () => {
  dir = await mkdtemp(path.join(process.cwd(),".durability-"));
  vi.stubEnv("TAXFLOW_DATA_DIR",dir);
  vi.stubEnv("TAXFLOW_NO_AUTOSTART","1");
  vi.stubEnv("TAXFLOW_SHARED","0");
  vi.stubEnv("LOG_LEVEL","silent");
  app = await (await import("../../../../services/api/src/server")).buildServer();
});
afterAll(async () => {
  await app?.close();
  await rm(dir,{recursive:true,force:true});
  vi.unstubAllEnvs();
});
const post = (route:string,payload?:object) => app.inject({method:"POST",url:"/api/"+route,payload});
function upload(route:string,name:string,data:Buffer|string) {
  return app.inject({method:"POST",url:"/api/"+route,headers:{"content-type":"multipart/form-data; boundary=b"},
    payload:Buffer.concat([Buffer.from('--b\r\nContent-Disposition: form-data; name="file"; filename="'+name+'"\r\n\r\n'),Buffer.from(data),Buffer.from("\r\n--b--\r\n")])});
}
const snapshot = async () => [await readFile(path.join(dir,"workspace.json"),"utf8"),(await readdir(path.join(dir,"originals"))).sort()];
const csv = (n:number) => "카드이용내역\n이용일,가맹점,이용금액,승인번호\n2025-05-01,합성,11000,"+n;

it("동시 업로드와 두 번째 원본 복원 실패, 저장 공간 부족 뒤 되돌리기 재시도", async () => {
  await post("mode",{mode:"business"});
  await Promise.all([111111,222222].map(n=>upload("documents",n+".csv",csv(n))));
  expect((await app.inject("/api/state")).json().business.docs).toHaveLength(2);
  const zip = (await app.inject("/api/backup.zip")).rawPayload;
  await post("clear",{mode:"business"});
  await upload("documents","single.csv",csv(333333));
  const before = await snapshot();
  fault.originals = 2;
  expect((await upload("restore","ledger.zip",zip)).statusCode).toBeGreaterThanOrEqual(500);
  expect(await snapshot()).toEqual(before);
  const restored = await upload("restore","ledger.zip",zip);
  expect(restored.json().business.docs).toHaveLength(2);
  const saved = await snapshot();
  fault.full = true;
  try { expect((await post("undo")).statusCode).toBeGreaterThanOrEqual(500); }
  finally { fault.full = false; }
  expect(await snapshot()).toEqual(saved);
  expect((await post("undo")).json().business.docs[0].name).toBe("single.csv");
  expect((await snapshot())[1]).toEqual(before[1]);
});

it("파일 없이 직접 입력한 상호와 개인 답변을 예시로 덮지 않는다", async () => {
  for (const mode of ["business","personal"]) {
    await post("mode",{mode});
    await post("clear",{mode});
    const business = mode==="business";
    const saved = await app.inject({method:"PATCH",url:business?"/api/profile":"/api/personal",
      payload:business?{name:"합성가게"}:{answers:{job:"freelancer"}}});
    expect(saved.statusCode).toBe(200);
    expect.soft((await post("demo",{mode})).statusCode).toBe(409);
    expect.soft((await app.inject("/api/state")).json()[mode].demo).toBe(false);
  }
});

it("읽는 중 비운 장부에 이전 업로드가 되살아나지 않는다", async () => {
  await post("mode",{mode:"business"});
  await post("clear",{mode:"business"});
  const reader = await import("../../../../services/api/src/read");
  const read = reader.readDocument;
  let entered!: () => void, resume!: () => void;
  const started = new Promise<void>(resolve=>{entered=resolve;});
  const wait = new Promise<void>(resolve=>{resume=resolve;});
  const spy = vi.spyOn(reader,"readDocument").mockImplementationOnce(async (...args) => {
    entered();
    await wait;
    return read(...args);
  });
  try {
    const pending = upload("documents","late.csv",csv(444444)).then(r=>r.json());
    await started;
    expect((await post("clear",{mode:"business"})).statusCode).toBe(200);
    resume();
    const result = await pending;
    expect(result.results[0].status).toBe("failed");
    expect(result.state.business.docs).toEqual([]);
  } finally { resume(); spy.mockRestore(); }
});

it("파일 한 건은 최초 조회와 저장 직전만 장부를 읽고 최신 응답을 준다", async () => {
  await post("mode",{mode:"business"});
  await post("clear",{mode:"business"});
  fault.reads=0;
  const response = (await upload("documents","one.csv",csv(555555))).json();
  expect(response.state.business.docs[0].name).toBe("one.csv");
  expect(fault.reads).toBe(2);
  expect(response.state).toEqual((await app.inject("/api/state")).json());
});

it("신고 파일 만드는 중 장부가 바뀌면 예전 파일을 완료로 알리지 않는다", async () => {
  await post("mode",{mode:"business"});
  const api = await import("../../../../services/api/src/efile");
  const build = vi.spyOn(api,"buildEfile").mockImplementationOnce(async ()=>{
    await app.inject({method:"PATCH",url:"/api/answers",payload:{vatPrepaid:120}});
    return {filename:"synthetic.101",path:"unused",payable:0,notes:[]};
  });
  try {
    expect((await post("efile",{send:false})).statusCode).toBe(409);
  } finally { build.mockRestore(); }
});

it("홈택스에서 자동으로 받은 거래도 이전 신고 파일 선택을 중단한다", async () => {
  await post("mode",{mode:"business"});
  const receive = vi.spyOn(await import("../../../../services/api/src/hometax"),"receive")
    .mockImplementationOnce(async function* () {
      yield {id:"fixture",name:"sample.csv",buffer:Buffer.from(csv(666666)),source:"hometax" as const};
    });
  const cancel = vi.spyOn(await import("../../../../services/api/src/hometax-bridge"),"cancelPendingEfile");
  try {
    const reply = await post("hometax/receive");
    expect(reply.json().results[0].status).toBe("done");
    expect(cancel).toHaveBeenCalledOnce();
  } finally { receive.mockRestore(); cancel.mockRestore(); }
});

it("방향 표시가 없는 통장도 첫 거래만 빼고 개인 장부에 넣는다", async () => {
  await post("mode",{mode:"personal"});
  const res = await upload("documents","통장.csv","거래일,내용,거래금액,잔액\n2025-06-01,물솔인쇄,45000,995000\n2025-06-02,은파의원,20000,975000\n2025-06-03,달빛손님,7000,982000");
  const doc = (await app.inject("/api/state")).json().personal.docs.at(-1);
  expect([res.statusCode,doc.status,doc.entryCount]).toEqual([200,"check",1]);
  expect(doc.message).toContain("2025-06-01 첫 거래");
  await post("mode",{mode:"business"});
});

it("업로드 직전 장부가 같으면 되돌리기용 전체 복제를 반복하지 않는다",async()=>{
  await post("mode",{mode:"business"});
  await post("clear",{mode:"business"});
  await upload("documents","first.csv",csv(700001));
  const before=(await app.inject("/api/state")).json();
  const original=await readFile(path.join(dir,"originals",before.business.docs[0].id));
  const originalsBefore=(await readdir(path.join(dir,"originals"))).sort();
  const clone=vi.spyOn(globalThis,"structuredClone");
  try {
    const r=await upload("documents","next.csv",csv(700002));
    expect(r.json().state.business.entries).toHaveLength(2);
    expect(clone.mock.calls.filter(([x])=>x && typeof x==="object" && "business" in x && "personal" in x)).toHaveLength(0);
  } finally {clone.mockRestore();}
  const undone=(await post("undo")).json().business;
  expectUndoWithHistory(before.business,undone);
  expect(await readFile(path.join(dir,"originals",before.business.docs[0].id))).toEqual(original);
  expect((await readdir(path.join(dir,"originals"))).sort()).toEqual(originalsBefore);
});

it("업로드 조회 뒤 디스크의 장부가 바뀌면 최신 장부로 되돌린다",async()=>{
  const store=await import("../../../../services/api/src/store");
  const action={id:"synthetic",saved(){}};
  const file=path.join(dir,"workspace.json");
  await post("mode",{mode:"business"});
  const earlier=await store.loadWorkspace(null,action);
  const current=JSON.parse(await readFile(file,"utf8"));
  current.business.profile.name="외부에서 저장한 상호";
  await (await import("node:fs/promises")).writeFile(file,JSON.stringify(current));
  expect(earlier.business.profile.name).not.toBe(current.business.profile.name);
  await store.withWorkspace(null,w=>{w.business.profile.name="다음 상호";},action);
  expect((await store.loadWorkspace(null)).before?.business.profile.name).toBe("외부에서 저장한 상호");
});
