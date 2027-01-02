import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { businessFilings, createBook, createPersonalBook, type Doc, type Entry } from "../index";

let app: FastifyInstance, dir: string;
let store: typeof import("../../../../services/api/src/store");
beforeAll(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".ledger-api-"));
  vi.stubEnv("TAXFLOW_DATA_DIR", dir);
  vi.stubEnv("TAXFLOW_SHARED", "1");
  vi.stubEnv("TAXFLOW_NO_AUTOSTART", "1");
  store = await import("../../../../services/api/src/store");
  app = await (await import("../../../../services/api/src/server")).buildServer();
});
afterAll(async () => {
  await app?.close();
  await rm(dir, {recursive:true,force:true});
  vi.unstubAllEnvs();
});
const client = (visitor:string) => (method:"GET"|"POST"|"PATCH"|"DELETE", route:string, payload?:object) =>
  app.inject({method,url:"/api/"+route,headers:{cookie:"tf_box="+visitor},payload});
const doc = (id:string): Doc => ({id, type:"card_receipt", name:"합성.txt", size:4, ext:"txt", sha256:"",
  status:"done", fields:[], message:"옛 금액", uploadedAt:"2026-12-31T00:00:00Z", duplicateCount:0, entryCount:1});
const sale:Entry = { id:"sale", docIds:["a"], merchant:"합성", direction:"sale", date:"2026-09-01",
  evidence:"card", account:"sales", use:"business", supply:10000, vat:1000, total:11000, reason:"" };
async function seed(visitor:string, entries:Entry[], docs:Doc[]) {
  const business = createBook("2026-12-31");
  business.autoPeriod = false;
  await store.saveWorkspace(visitor, {version:2, mode:"business", business:{...business,entries,docs}, personal:createPersonalBook("2026-12-31")});
  return client(visitor);
}

it("요약 없는 단건 원본도 열기·확인·삭제·되돌리기에서 연결된 줄을 따른다", async () => {
  const c = await seed("1".repeat(48), [{...sale,docIds:["a","b"],check:"원본 확인 필요"}],
    [doc("a"),{...doc("b"),duplicateCount:1,entryCount:0},{...doc("c"),status:"failed"}]);
  const statuses = (data:{business:{docs:Doc[]}}) => data.business.docs.map(d=>d.status);
  expect(statuses((await c("GET","state")).json())).toEqual(["check","check","failed"]);
  const confirmed = (await c("PATCH","entries/sale",{...sale,confirm:true})).json();
  expect(statuses(confirmed)).toEqual(["done","done","failed"]);
  expect(confirmed.business.docs[0].message).not.toContain("원본 확인 필요");
  expect(statuses((await c("POST","undo")).json())).toEqual(["check","check","failed"]);
  const removed = (await c("DELETE","entries/sale")).json();
  expect(statuses(removed)).toEqual(["done","done","failed"]);
  expect(removed.business.docs[1].message).toContain("삭제");
  expect(statuses((await c("POST","undo")).json())).toEqual(["check","check","failed"]);
});

const changes = (r: {json():any}) => businessFilings(r.json().business).flatMap(f=>f.review).filter(s=>s.includes("신고한 뒤"));
it("신고한 반기에서 거래처만 바뀌어도 알리고 다시 신고하거나 되돌리면 지운다", async () => {
  const c = await seed("2".repeat(48), [sale], [doc("a")]);
  const done = () => c("PATCH","filed",{id:"vat",done:true});
  const filed = (await done()).json().business.filed;
  expect(changes(await c("POST","entries",{...sale,date:"2026-02-01"}))).toEqual([]);
  const edit = await c("PATCH","entries/sale",{merchant:"다른 합성"});
  expect(edit.json().business.filed).toEqual(filed);
  expect(changes(edit)).toEqual([expect.stringContaining("2026년 하반기")]);
  expect(changes(await c("GET","state"))).toEqual(changes(edit));
  expect(changes(await c("POST","undo"))).toEqual([]);
  expect(changes(await c("DELETE","entries/sale"))).toHaveLength(1);
  expect(changes(await done())).toEqual([]);
  expect(changes(await c("POST","entries",sale))).toHaveLength(1);
  expect(changes(await c("PATCH","filed",{id:"vat",done:false}))).toEqual([]);
});

it("상반기 신고 뒤 하반기로 넘어가도 이전 기간의 변경을 놓치지 않는다", async () => {
  const c = await seed("3".repeat(48), [{...sale,date:"2026-03-03"}], [doc("a")]);
  await c("PATCH","period",{year:2026,half:1});
  const result = await c("PATCH","filed",{id:"vat",done:true});
  expect(result.json().business.period.half).toBe(2);
  expect(changes(await c("PATCH","entries/sale",{date:sale.date}))).toEqual([expect.stringContaining("상반기")]);
});

it("사업자 유형을 바꾸기 전의 신고 요청을 거절하고 세액 없는 현황신고의 변경도 알린다", async () => {
  const c = await seed("4".repeat(48), [sale], [doc("a")]);
  await c("PATCH","profile",{taxpayer:"exempt"});
  expect((await c("PATCH","filed",{id:"vat",done:true})).statusCode).toBe(409);
  expect((await c("PATCH","filed",{id:"exempt-status",done:true})).json().business.filed["2026-exempt"]).toBeNull();
  expect(changes(await c("DELETE","entries/sale"))).toEqual([expect.stringContaining("사업장현황")]);
});
