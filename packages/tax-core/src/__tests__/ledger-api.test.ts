import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { createBook, createPersonalBook, type Doc, type Entry } from "../index";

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
