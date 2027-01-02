import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
let app:FastifyInstance, dir:string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(process.cwd(),".boundaries-"));
  vi.stubEnv("TAXFLOW_DATA_DIR",dir);
  vi.stubEnv("TAXFLOW_SHARED","1");
  vi.stubEnv("TAXFLOW_NO_AUTOSTART","1");
  vi.stubEnv("LOG_LEVEL","silent");
  app = await (await import("../../../../services/api/src/server")).buildServer();
});
afterAll(async () => {
  await app?.close();
  await rm(dir,{recursive:true,force:true});
  vi.unstubAllEnvs();
});

// 공유 서버의 경로별 접근 표. 기본 JSON 1 MiB, documents 25 MiB × 50, restore 160 MiB × 1.
const routes = [
  ["GET",200,"health state law"],
  ["GET",404,"article"],
  ["GET",401,"documents/:id/file bundle.zip backup.zip forms.pdf forms/:id export.xlsx"],
  ["POST",401,"mode set-aside documents documents/:id/flip documents/:id/sure entries items materials/:id/skip undo demo clear restore"],
  ["PATCH",401,"entries/:id answers vat-filing-date filed profile period personal pays/:id items/:id"],
  ["DELETE",401,"documents/:id entries/:id pays/:id items/:id"],
  ["PUT",404,"hometax"],
  ["POST",404,"hometax/receive efile efile-income"],
  ["GET",404,"efile efile/:name efile-income efile-income/:name"],
  ["DELETE",404,"efile efile-income"],
] as const;
it("공유 서버 전체 경로의 세션과 외부 Origin", async () => {
  let n=0;
  for (const [method,status,list] of routes) for (const route of list.split(" ")) {
    const pattern = "/api/"+route;
    expect(app.hasRoute({method,url:pattern}),pattern).toBe(true);
    const url = pattern.replace(":id","vat").replace(":name","file");
    expect((await app.inject({method,url})).statusCode,url).toBe(status);
    if (method!=="GET") expect((await app.inject({method,url,headers:{origin:"https://other.invalid"}})).statusCode,url).toBe(403);
    n++;
  }
  expect(n).toBe(45);
});
const client = (n:number) => (method:"POST"|"GET"|"PATCH"|"DELETE",route:string,payload?:object,headers:Record<string,string>={}) =>
  app.inject({method,url:"/api/"+route,headers:{cookie:"tf_box="+String(n).repeat(48),...headers},payload});
it("다른 방문자와 다른 장부의 원본·수정 경로 분리", async () => {
  const a=client(1), b=client(2);
  await a("POST","mode",{mode:"business"});
  await b("POST","mode",{mode:"business"});
  const store = await import("../../../../services/api/src/store");
  const owner="1".repeat(48);
  await store.withWorkspace(owner,async ws=>{
    ws.business.docs.push({id:"doc",ext:"csv",name:"test.csv",size:9} as typeof ws.business.docs[number]);
    await store.saveOriginal(owner,"doc",Buffer.from("synthetic"));
  });
  expect((await a("GET","documents/doc/file")).body).toBe("synthetic");
  expect((await b("GET","documents/doc/file")).statusCode).toBe(404);
  expect((await b("GET","state")).json().business.docs).toEqual([]);
  await a("POST","mode",{mode:"personal"});
  expect.soft((await a("GET","documents/doc/file")).statusCode).toBe(404);
  expect.soft((await a("PATCH","profile",{name:"합성"})).statusCode).toBe(409);
  await a("DELETE","documents/doc");
  await a("POST","mode",{mode:"business"});
  expect.soft((await a("GET","documents/doc/file")).body).toBe("synthetic");
  expect.soft((await a("DELETE","items/i")).statusCode).toBe(409);
  for (const route of ["backup.zip","bundle.zip","export.xlsx","forms.pdf","forms/vat"]) {
    expect.soft((await a("GET",route,undefined,{"x-taxflow-mode":"personal"})).statusCode,route).toBe(409);
    expect.soft((await a("GET",route+"?book=personal")).statusCode,route).toBe(409);
  }
});
it("비정상 입력과 요청 크기 제한", async () => {
  const c=client(3);
  await c("POST","mode",{mode:"business"});
  expect((await c("PATCH","answers",{vatPrepaid:-1})).statusCode).toBe(400);
  expect((await c("PATCH","profile",{name:"x".repeat(1024*1024)})).statusCode).toBe(413);
  expect((await c("GET","documents/..%2Fworkspace.json/file")).statusCode).toBe(404);
  expect.soft((await c("GET","law?q=test&q=again")).statusCode).toBe(400);
  expect.soft((await c("POST","mode",{mode:"business"},{host:"localhost",origin:"https://localhost"})).statusCode).toBe(403);
});

it("백업 하나를 받는 동안 다른 방문자도 복원을 시작할 수 있다", async () => {
  const transfer = await import("../../../../services/api/src/transfer");
  const read = transfer.readBackup;
  let entered!:()=>void, done!:()=>void;
  const started = new Promise<void>(resolve=>{entered=resolve;});
  const wait = new Promise<void>(resolve=>{done=resolve;});
  const pending = vi.spyOn(transfer,"readBackup").mockImplementationOnce(async (...args)=>{
    entered();
    await wait;
    return read(...args);
  });
  const restore = (owner:string)=>app.inject({method:"POST",url:"/api/restore",
    headers:{cookie:"tf_box="+owner.repeat(48),"content-type":"multipart/form-data; boundary=b"},
    payload:'--b\r\nContent-Disposition: form-data; name="file"; filename="incomplete.zip"\r\n\r\ntest\r\n--b--\r\n'});
  try {
    const first=restore("4").then(r=>r.statusCode);
    await started;
    expect((await restore("4")).statusCode).toBe(503);
    expect.soft((await restore("5")).statusCode).toBe(400);
    done();
    expect(await first).toBe(400);
    expect(app.server.requestTimeout).toBeGreaterThan(0);
  } finally { done(); pending.mockRestore(); }
});

it("처리 오류에 포함된 합성 계좌번호는 응답과 로그에서 빠진다", async () => {
  const test = await (await import("../../../../services/api/src/server")).buildServer();
  const logs:string[]=[];
  const account = "000-0000-0000-000";
  test.get("/fault", async request => {
    request.log.error = (...args:unknown[]) => { logs.push(args.map(String).join(" ")); };
    throw new Error("statement "+account);
  });
  try {
    const reply=await test.inject("/fault");
    expect(reply.statusCode).toBe(500);
    expect(reply.body+logs.join("")).not.toContain(account);
  } finally { await test.close(); }
});

it("받기 링크가 실패하면 까닭과 돌아갈 길이 있는 쪽을 보여 준다", async () => {
  const a = client(3);
  await a("POST", "mode", { mode: "business" });
  const opened = await a("GET", "export.xlsx?book=personal", undefined, { "sec-fetch-dest": "document" });
  expect(opened.statusCode).toBe(409);
  expect(opened.headers["content-type"]).toMatch(/^text\/html/);
  expect(opened.body).toContain("다른 탭에서 장부가 바뀌었어요");
  expect(opened.body).toContain('href="/"');
  // 화면이 부르는 요청은 전처럼 JSON으로 받는다.
  expect((await a("GET", "export.xlsx?book=personal")).json().message).toContain("다른 탭에서");
  expect((await a("GET", "export.xlsx?book=business", undefined, { "sec-fetch-dest": "document" })).headers["content-type"]).toContain("spreadsheet");
});

it("폐업일이 개업일보다 빠르면 받지 않고, 지우면 원래 기간으로 돌아간다", async () => {
  const send=client(7);
  await send("POST","mode",{mode:"business"});
  expect((await send("PATCH","profile",{openDate:"2026-05-01"})).statusCode).toBe(200);
  const early=await send("PATCH","profile",{closeDate:"2026-04-30"});
  expect(early.statusCode).toBe(400);
  expect(early.json().message).toContain("폐업일이 개업일보다");
  expect((await send("PATCH","profile",{closeDate:"2026-08-31"})).json().business.profile.closeDate).toBe("2026-08-31");
  expect((await send("PATCH","profile",{closeDate:""})).json().business.profile.closeDate).toBe("");
});

it("신고했다는 표시는 열린 장부에만 적히고 되돌릴 수 있다", async () => {
  const send=client(8);
  await send("POST","mode",{mode:"personal"});
  expect((await send("PATCH","filed",{id:"vat",done:true})).statusCode).toBe(409);
  const year=(await send("GET","state")).json().personal.year;
  const marked=await send("PATCH","filed",{id:"personal",done:true});
  expect(Object.keys(marked.json().personal.filed)).toEqual([String(year)]);
  expect((await send("PATCH","filed",{id:"personal",done:false})).json().personal.filed).toEqual({});
  await send("POST","mode",{mode:"business"});
  expect((await send("PATCH","filed",{id:"personal",done:true})).statusCode).toBe(409);
  expect((await send("PATCH","filed",{id:"other",done:true})).statusCode).toBe(400);
});
