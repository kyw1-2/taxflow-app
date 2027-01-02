import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, readdir, rm, stat, truncate, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import type { FastifyInstance } from "fastify";
let app: FastifyInstance;
let store: typeof import("../../../../services/api/src/store");
let dir: string;
let visitors: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(process.cwd(),".shared-test-"));
  visitors = path.join(dir,"visitors");
  vi.stubEnv("TAXFLOW_DATA_DIR",dir);
  vi.stubEnv("TAXFLOW_SHARED","1");
  vi.stubEnv("TAXFLOW_NO_AUTOSTART","1");
  vi.stubEnv("LOG_LEVEL","silent");
  store = await import("../../../../services/api/src/store");
  app = await (await import("../../../../services/api/src/server")).buildServer();
});
afterAll(async () => {
  await app?.close();
  await rm(dir,{recursive:true,force:true});
  vi.unstubAllEnvs();
});
const mode = (cookie = "") => app.inject({ method:"POST",url:"/api/mode",headers:{ cookie },payload:{mode:"business"} });
it("무쿠키 요청은 디스크 미사용", async () => {
  await mode();
  await app.inject("/api/state");
  expect(await readdir(visitors).catch(() => [])).toHaveLength(0);
});
it("활동 시 양쪽 만료 갱신과 만료 후 분리", async () => {
  const first = await app.inject("/api/state");
  const cookie = String(first.headers["set-cookie"]).split(";")[0]!;
  const id = cookie.split("=")[1]!;
  expect((await mode(cookie)).statusCode).toBe(200);
  const box = path.join(visitors,id);
  const past = new Date(Date.now()-23*3600000);
  await utimes(box,past,past);
  const get = () => app.inject({url:"/api/state",headers:{cookie}});
  const next = await get();
  expect(String(next.headers["set-cookie"]).includes("Max-Age=86400")).toBe(true);
  expect((await stat(box)).mtimeMs).toBeGreaterThan(past.getTime());
  const expired = new Date(Date.now()-25*3600000);
  await utimes(box,expired,expired);
  expect((await get()).json().mode).toBeNull();
});
it("장부는 압축해서 보내고, 받지 못하는 곳에는 그대로 보낸다", async () => {
  const cookie = `tf_box=${store.newVisitorId()}`;
  await app.inject({ method: "POST", url: "/api/demo", headers: { cookie }, payload: { mode: "business" } });
  const get = (encoding?: string) => app.inject({ url: "/api/state", headers: { cookie, ...(encoding && { "accept-encoding": encoding }) } });
  const [plain, packed] = [await get(), await get("gzip, br")];
  expect([plain.headers["content-encoding"], packed.headers["content-encoding"]]).toEqual([undefined, "gzip"]);
  expect(gunzipSync(packed.rawPayload).toString()).toBe(plain.body);
  expect(packed.rawPayload.length * 4).toBeLessThan(plain.rawPayload.length);
});
it("보관함 용량과 동시 개설 상한", async () => {
  const id = store.newVisitorId();
  await store.withWorkspace(id,ws => { ws.mode = "personal"; });
  const originals = store.uploadsDir(id);
  await mkdir(originals,{recursive:true});
  await writeFile(path.join(originals,"large"),"");
  await truncate(path.join(originals,"large"),128*1024*1024);
  await expect(store.saveOriginal(id,"next",Buffer.from("test"))).rejects.toThrow(/용량/);
  const manual = store.newVisitorId();
  await store.withWorkspace(manual, ws => { ws.business.answers.vatPrepaid = 123; });
  const count = (await readdir(visitors)).length;
  for (let i=count;i<499;i++) await mkdir(path.join(visitors,store.newVisitorId()));
  const result = await Promise.allSettled([1,2].map(() => store.withWorkspace(store.newVisitorId(),ws => { ws.mode = "business"; })));
  expect(result.filter(r => r.status === "fulfilled")).toHaveLength(1);
  // 자료 없이 버려진 보관함은 새 방문자에게 자리를 내준다. 자료가 있는 보관함은 남는다.
  const idle = new Date(Date.now()-2*3600000);
  const names = await readdir(visitors);
  await Promise.all(names.map(name => utimes(path.join(visitors,name),idle,idle)));
  await store.withWorkspace(store.newVisitorId(),ws => { ws.mode = "business"; });
  expect(await readdir(visitors)).toContain(id);
  expect((await store.loadWorkspace(manual)).business.answers.vatPrepaid).toBe(123);
  expect((await readdir(visitors)).length).toBeLessThan(10);
});

it("만료되어 지운 장부를 진행 중이던 요청의 조회 사본에서 다시 보여 주지 않는다", async () => {
  const owner = store.newVisitorId();
  await store.withWorkspace(owner, ws => { ws.mode = "business"; ws.business.profile.name = "지난 가게"; });
  const request = { id: "in-flight", saved() {} };
  expect((await store.loadWorkspace(owner, request)).mode).toBe("business");
  const old = new Date(Date.now() - 25 * 3600000);
  await utimes(path.join(visitors, owner), old, old);
  await store.sweepVisitors();
  expect((await store.loadWorkspace(owner)).mode).toBeNull();
  expect((await store.loadWorkspace(owner, request)).business.profile.name).toBe("");
});
