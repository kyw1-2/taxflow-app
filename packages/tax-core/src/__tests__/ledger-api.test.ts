import { createHash } from "node:crypto";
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
async function seed(visitor:string, entries:Entry[], docs:Doc[], prepaid?:number) {
  const business = createBook("2026-12-31");
  business.autoPeriod = false;
  if (prepaid) {
    business.answers.vatPrepaid=prepaid;
    business.pastVat={"2026-simplified":prepaid};
  }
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

const planning = "workflows/tax-planning";
async function source(c:ReturnType<typeof client>, form:string, no:string, index=0) {
  const view = (await c("GET",planning)).json();
  const line = view.trace.forms.find((f:{id:string})=>f.id===form)?.lines.filter((l:{no:string})=>l.no===no)[index];
  expect(line,form+"/"+no).toBeDefined();
  return planning+"?lineKey="+encodeURIComponent(line.key)+"&revision="+view.revision;
}
it("신고서 칸에서 미확인·다른 반기를 빼고 100건 너머의 줄과 원본까지 찾는다",async()=>{
  const visitor="5".repeat(48), data=Buffer.from("test");
  const manual = Array.from({length:101},(_,i)=>({...sale,id:"manual"+i,docIds:[]}));
  const c=await seed(visitor,[...manual,sale,{...sale,id:"pending",check:"확인"},{...sale,id:"past",date:"2026-04-01"}],
    [{...doc("a"),sha256:createHash("sha256").update(data).digest("hex")}]);
  await store.saveOriginal(visitor,"a",data);
  const url=await source(c,"vat","3");
  const trace=(await c("GET",url)).json();
  expect(trace.rows).toHaveLength(102);
  expect(trace.line.amount).toBe(1020000);
  expect(trace.rows.at(-1)).toMatchObject({id:"sale",docIds:["a"]});
  expect(trace.rows[0].docIds).toEqual([]);
  expect((await app.inject({url:trace.documents[0].original,headers:{cookie:"tf_box="+visitor}})).body).toEqual("test");
  await c("PATCH","entries/sale",{supply:20000,vat:2000});
  expect((await c("GET",url)).statusCode).toBe(409);
  expect((await c("GET",await source(c,"vat","3"))).json().line.amount).toBe(1030000);
  await c("POST","undo");
  expect((await c("GET",await source(c,"vat","3"))).json().line.amount).toBe(1020000);
  await c("POST","mode",{mode:"personal"});
  expect((await c("GET",url.split("&")[0]!)).statusCode).toBe(409);
});
it("같은 이름과 금액의 전자계산서는 줄 키로 구별하고 장부 경비와 소득세는 계산 근거를 준다",async()=>{
  const purchases:Entry[]=["a","b"].map(id=>({...sale,id,merchantNo:id,docIds:[id],direction:"purchase",account:"goods",evidence:"tax_invoice",electronic:true}));
  const c=await seed("6".repeat(48),[...purchases,{...sale,docIds:[]}],[doc("a"),doc("b")]);
  const ids=async(form:string,no:string,index=0)=>(await c("GET",await source(c,form,no,index))).json().rows.map((e:Entry)=>e.id).sort();
  expect(await ids("purchase-invoices","전자",1)).toEqual(["b"]);
  expect(await ids("purchase-invoices","계")).toEqual(["a","b"]);
  expect(await ids("ledger","15")).toEqual(["a","b"]);
  expect(await ids("income","37")).toEqual(["a","b","sale"]);
  expect(await ids("vat","10")).toEqual(["a","b"]);
});

it("같은 금액의 반기·연간 고지서 중 적용한 원본만 찾고 유형에 따라 서식과 근거를 바꾼다",async()=>{
  const notices = [1,2,undefined].map((half,i)=>({...doc("notice"+i),type:"vat_notice" as const,
    applied:{year:2026,half:half as 1|2|undefined,key:"vatPrepaid" as const,amount:1234}}));
  const c=await seed("7".repeat(48),[{...sale,supply:50000000,vat:5000000,total:55000000}],[doc("a"),...notices],1234);
  const read=async(form:string,no:string)=>(await c("GET",await source(c,form,no))).json();
  expect((await read("vat","24")).documents.map((d:Doc)=>d.id)).toEqual(["notice1"]);
  await c("PATCH","profile",{taxpayer:"simplified",bizType:"소매업",openDate:"2020-01-01"});
  await c("PATCH","answers",{consumerFacing:true});
  expect((await read("vat-simple","13")).rows[0].id).toBe("sale");
  expect((await read("vat-simple","26")).documents.map((d:Doc)=>d.id)).toEqual(["notice2"]);
  await c("PATCH","profile",{taxpayer:"exempt"});
  expect((await read("exempt-status","②")).rows[0].id).toBe("sale");
});
