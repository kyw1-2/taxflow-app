import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";

let dir: string, app: FastifyInstance, store: typeof import("../../../../services/api/src/store");
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "taxflow-state-"));
  vi.stubEnv("TAXFLOW_DATA_DIR",dir);
  vi.stubEnv("TAXFLOW_NO_AUTOSTART","1");
  vi.stubEnv("TAXFLOW_SHARED","1");
  vi.stubEnv("LOG_LEVEL","silent");
  store = await import("../../../../services/api/src/store");
  app = await (await import("../../../../services/api/src/server")).buildServer();
});
afterAll(async () => {
  await app?.close();
  if (dir) await rm(dir,{recursive:true,force:true});
  vi.unstubAllEnvs();
});
const cookie = () => "tf_box="+store.newVisitorId();
const mode = (c:string) => app.inject({method:"POST",url:"/api/mode",headers:{cookie:c},payload:{mode:"business"}});
const upload = (c:string) => app.inject({method:"POST",url:"/api/documents",headers:{cookie:c,"content-type":"multipart/form-data; boundary=b"},
  payload:'--b\r\nContent-Disposition: form-data; name="file"; filename="receipt.csv"\r\n\r\n카드이용내역\n이용일,가맹점,이용금액,승인번호\n2025-05-01,합성,11000,123001\r\n--b--\r\n'});

it("저장된 업로드만 되돌리기 번호를 주고, 다른 탭의 나중 변경을 취소하지 않는다", async () => {
  const c=cookie(); await mode(c);
  const first=await upload(c), id=first.headers["x-taxflow-undo"];
  expect(first.json().state.business.docs).toHaveLength(1);
  expect(id).toEqual(expect.any(String));
  const repeated=await upload(c);
  expect(repeated.json().results[0].status).toBe("same");
  expect(repeated.headers["x-taxflow-undo"]).toBeUndefined();
  const second=await app.inject({method:"PATCH",url:"/api/answers",headers:{cookie:c},payload:{vatPrepaid:123}});
  expect(second.headers["x-taxflow-undo"]).not.toBe(id);
  const noop=await app.inject({method:"PATCH",url:"/api/answers",headers:{cookie:c},payload:{vatPrepaid:123}});
  expect(noop.headers["x-taxflow-undo"]).toBeUndefined();
  expect((await app.inject({method:"POST",url:"/api/undo",headers:{cookie:c,"x-taxflow-undo":String(id)}})).statusCode).toBe(409);
  expect((await app.inject({url:"/api/state",headers:{cookie:c}})).json().business.answers.vatPrepaid).toBe(123);
});

it("다른 방문자의 저장은 이 업로드의 읽기 전용 캐시를 무효화하지 않는다", async () => {
  const [a,b]=[store.newVisitorId(),store.newVisitorId()];
  await store.withWorkspace(a,w=>{w.mode="business";});
  const action={id:"A",saved(){}};
  const first=await store.loadWorkspace(a,action);
  await store.withWorkspace(b,w=>{w.mode="personal";});
  expect(await store.loadWorkspace(a,action)).toBe(first);
  await store.withWorkspace(a,w=>{w.business.profile.name="새 상호";});
  expect((await store.loadWorkspace(a,action)).business.profile.name).toBe("새 상호");
});

it("gzip을 거부한 방문자에게는 같은 장부를 압축하지 않는다", async () => {
  const c=cookie(); await app.inject({method:"POST",url:"/api/demo",headers:{cookie:c},payload:{mode:"business"}});
  for(const encoding of ["gzip;q=0, br", "gzip;q=0, *;q=1", "x-gzip-other"]) {
    const plain=await app.inject({url:"/api/state",headers:{cookie:c,"accept-encoding":encoding}});
    expect(plain.statusCode).toBe(200);
    expect(plain.headers["content-encoding"]).toBeUndefined();
    expect(plain.headers.vary).toContain("Accept-Encoding");
  }
  expect((await app.inject({url:"/api/state",headers:{cookie:c,"accept-encoding":"GZIP; q=0.8"}})).headers["content-encoding"]).toBe("gzip");
});

it("같은 사업자라도 다른 탭의 반기에 금액을 쓰지 않는다", async () => {
  const c=cookie(); await mode(c);
  const set=(year:number,half:number)=>app.inject({method:"PATCH",url:"/api/period",headers:{cookie:c},payload:{year,half}});
  expect((await set(2025,1)).statusCode).toBe(200);
  expect((await set(2025,2)).statusCode).toBe(200);
  const put=(period:string)=>app.inject({method:"PATCH",url:"/api/answers",headers:{cookie:c,"x-taxflow-mode":"business","x-taxflow-period":period},payload:{vatPrepaid:777}});
  expect((await put("2025-1")).statusCode).toBe(409);
  expect((await app.inject({url:"/api/backup.zip?book=business&period=2025-1",headers:{cookie:c}})).statusCode).toBe(409);
  expect((await app.inject({url:"/api/state",headers:{cookie:c}})).json().business.answers.vatPrepaid).not.toBe(777);
  expect((await put("2025-2")).statusCode).toBe(200);
});
it("표시한 장부와 다른 지우기 요청은 저장된 쪽을 보존한다", async () => {
  const c=cookie(); await mode(c);
  await app.inject({method:"PATCH",url:"/api/profile",headers:{cookie:c},payload:{name:"남길 상호"}});
  await app.inject({method:"POST",url:"/api/mode",headers:{cookie:c},payload:{mode:"personal"}});
  const res=await app.inject({method:"POST",url:"/api/clear",headers:{cookie:c,"x-taxflow-mode":"business"},payload:{mode:"business"}});
  expect(res.statusCode).toBe(409);
  expect((await app.inject({url:"/api/state",headers:{cookie:c}})).json().business.profile.name).toBe("남길 상호");
});
