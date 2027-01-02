import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, symlink, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import JSZip from "jszip";
import { PDFDocument } from "pdf-lib";
import { createHash } from "node:crypto";
import { createBook, createPersonalBook, calculateIncome, calculateVat, type Book, type Entry } from "../index";

let dir: string;
let app: FastifyInstance;
let inheritLedger: typeof import("../../../../services/api/src/transfer").inheritLedger;
beforeAll(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".transfer-test-"));
  vi.stubEnv("TAXFLOW_DATA_DIR", path.join(dir, "data"));
  vi.stubEnv("TAXFLOW_NO_AUTOSTART", "1");
  vi.stubEnv("TAXFLOW_SHARED", "0");
  vi.stubEnv("LOG_LEVEL", "silent");
  app = await (await import("../../../../services/api/src/server")).buildServer();
  ({ inheritLedger } = await import("../../../../services/api/src/transfer"));
});
afterAll(async () => {
  await app?.close();
  await rm(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

const send = (method: "POST" | "DELETE" | "GET" | "PATCH", url: string, payload?: object) => app.inject({ method, url, payload });
function sendFile(url: string, name: string, data: Buffer | string) {
  const payload = Buffer.concat([Buffer.from(`--b\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\n\r\n`), Buffer.from(data), Buffer.from("\r\n--b--\r\n")]);
  return app.inject({ method: "POST", url, payload, headers: { "content-type": "multipart/form-data; boundary=b" } });
}
const business = async () => (await send("GET", "/api/state")).json().business as Book;
const write = async (body: object) => {
  const reply = await send("POST", "/api/entries", { direction: "sale", date: "2025-09-10", merchant: "", total: 110_000, evidence: "etc", ...body });
  return reply.json().business.entries.at(-1) as Entry;
};
const table = (rows: string) => `카드매출내역\n승인일,가맹점,공급가액,부가세,합계,승인번호\n${rows}\n`;

it("직접 적은 현금 매출은 부가세 신고서 (4)와 총수입에 한 번만 들어간다", async () => {
  await send("POST", "/api/mode", { mode: "business" });
  await send("PATCH", "/api/period", { year: 2025, half: 2 });
  expect(await write({})).toMatchObject({ merchant: "현금 매출", supply: 100_000, vat: 10_000, manual: true, docIds: [] });
  await write({});
  let book = await business();
  expect(book.entries).toHaveLength(2);
  expect(calculateVat(book).lines["4"]).toMatchObject({ supply: 200_000, vat: 20_000 });
  expect(calculateIncome(book).revenue).toBe(200_000);
  await send("PATCH", "/api/profile", { taxpayer: "exempt" });
  expect((await business()).entries[0]).toMatchObject({ supply: 110_000, vat: 0 });
  await send("PATCH", "/api/profile", { taxpayer: "general" });

  // 증빙 없는 지출은 장부에 남고, 카드 지출은 부가세를 짐작하지 않는다.
  await write({ direction: "purchase", merchant: "문구점", total: 22_000 });
  expect(await write({ direction: "purchase", merchant: "문구점", total: 33_000, evidence: "card" })).toMatchObject({ vat: 0, vatMissing: true });
  book = await business();
  expect(calculateVat(book).inputVat).toBe(0);
  expect((await send("POST", "/api/entries", { direction: "sale", date: "2999-01-01", total: 1, evidence: "etc" })).statusCode).toBe(400);

  // 올린 카드 매출이 있는 달에 카드 매출을 또 적으면 확인 전까지 빼 둔다.
  const before = calculateVat(book).outputVat;
  const manual = await write({ evidence: "card" });
  expect(manual.check).toBeUndefined();
  const { state, results } = (await sendFile("/api/documents", "카드매출.csv", table("2025-09-11,손님,50000,5000,55000,12345678"))).json();
  expect(results[0].status).not.toBe("failed");
  const held = (state.business.entries as Entry[]).find(e => e.id === manual.id)!;
  expect(held.check).toMatch("이미 들어 있을 수 있어요");
  expect(calculateVat(state.business).outputVat).toBe(before + 5_000);
  await send("PATCH", `/api/entries/${manual.id}`, { confirm: true, date: held.date, direction: "sale", merchant: held.merchant, supply: held.supply, vat: held.vat });
  expect((await business()).entries.find(e => e.id === manual.id)!.check).toBeUndefined();
  // 다른 자료를 지워도 직접 적은 거래는 남는다.
  await send("DELETE", `/api/documents/${state.business.docs[0].id}`);
  expect((await business()).entries.filter(e => e.manual)).toHaveLength(5);
});

it("직접 적은 지출과 같은 영수증을 올리면 하나로 합치고, 지우면 적은 값으로 돌아온다", async () => {
  await send("POST", "/api/mode", { mode: "business" });
  await send("POST", "/api/clear", { mode: "business" });
  const manual = await write({ direction: "purchase", date: "2025-10-02", merchant: "한빛문구", total: 33_000 });
  const { state } = (await sendFile("/api/documents", "카드이용내역.csv", "카드이용내역\n이용일,가맹점,이용금액,공급가액,부가세\n2025-10-02,한빛문구,33000,30000,3000\n")).json();
  expect(state.business.entries).toHaveLength(1);
  expect(state.business.entries[0]).toMatchObject({ id: manual.id, vat: 3_000, evidence: "card" });
  await send("DELETE", `/api/documents/${state.business.docs[0].id}`);
  expect((await business()).entries).toMatchObject([{ id: manual.id, supply: 33_000, vat: 0, evidence: "etc", docIds: [] }]);
});

it("신고서를 순서대로 이은 PDF 하나로 준다", async () => {
  const reply = await send("GET", "/api/forms.pdf?download=1");
  expect(reply.headers["content-disposition"]).toContain("attachment");
  const one = await PDFDocument.load((await send("GET", "/api/forms/vat.pdf")).rawPayload);
  expect((await PDFDocument.load(reply.rawPayload)).getPageCount()).toBeGreaterThan(one.getPageCount());
});

it("백업한 장부와 원본을 넣고 되돌린다", async () => {
  await send("POST","/api/mode",{mode:"business"});
  const { state } = (await sendFile("/api/documents", "10월 카드.csv", "카드이용내역\n이용일,가맹점,이용금액\n2025-10-05,문구점,11000\n")).json();
  const doc = state.business.docs[0];
  const original = (await send("GET", `/api/documents/${doc.id}/file`)).rawPayload;
  const saved = await business();
  const file = await send("GET", "/api/backup.zip");
  expect(decodeURIComponent(String(file.headers["content-disposition"]))).toContain("사업자 장부");
  const inside = await JSZip.loadAsync(file.rawPayload);
  expect(Object.keys(inside.files)).toEqual(["workspace.json", "manifest.json", `originals/${doc.id} 10월 카드.csv`]);
  expect(Object.keys(JSON.parse(await inside.file("workspace.json")!.async("string")))).not.toContain("personal");

  await send("POST", "/api/clear", { mode: "business" });
  await send("PATCH", "/api/profile", { name: "새 가게" });
  await send("POST", "/api/mode", { mode: "personal" });
  const back = (await sendFile("/api/restore", "backup.zip", file.rawPayload)).json();
  expect(back.mode).toBe("business");
  expect(calculateVat(back.business)).toEqual(calculateVat(saved));
  const [next] = back.business.docs;
  expect(next.id).not.toBe(doc.id);
  expect(back.business.entries.at(-1).docIds).toEqual([next.id]);
  expect((await send("GET", `/api/documents/${next.id}/file`)).rawPayload).toEqual(original);
  const undone = (await send("POST", "/api/undo")).json();
  expect(undone).toMatchObject({ mode: "personal", business: { docs: [], profile: { name: "새 가게" } } });
});

it("이상한 백업은 지금 장부를 건드리지 않고 거절한다", async () => {
  const before = (await send("GET", "/api/state")).json();
  const pack = async (state: unknown, more: Record<string, string> = {}) => {
    const zip = new JSZip();
    zip.file("workspace.json", JSON.stringify(state));
    for (const [name, data] of Object.entries(more)) zip.file(name, data);
    return zip.generateAsync({ type: "nodebuffer" });
  };
  const book = { ...before.business, docs: [{ id: "../../../etc/passwd", name: "a", ext: "pdf", size: 1, sha256: "", type: "table", status: "done", message: "", fields: [], entryCount: 0, duplicateCount: 0 }] };
  const bad = [Buffer.from("zip이 아님"), await pack({ version: 1 }), await pack({ version: 2, mode: "business" }), await pack({ version: 2, mode: "business", business: book }),
    await pack({ version: 2, mode: "business", business: { ...before.business, entries: [{ id: "x" }] } })];
  for (const data of bad) {
    const reply = await sendFile("/api/restore", "backup.zip", data);
    expect(reply.statusCode).toBe(400);
    expect(reply.json().message).toBeTruthy();
  }
  expect((await send("GET", "/api/state")).json()).toEqual(before);
});

it("새 버전 폴더를 처음 켜면 가장 최근 장부를 복사하고 예전 폴더는 그대로 둔다", async () => {
  const make = async (version: string, name: string) => {
    const data = path.join(dir, `taxflow-${version}`, ".data");
    await mkdir(path.join(data, "originals"), { recursive: true });
    const business = createBook("2026-02-01");
    business.docs.push({id:"one",name,ext:"txt",size:Buffer.byteLength(name),sha256:createHash("sha256").update(name).digest("hex"),
      uploadedAt:"2026-02-01",status:"done",type:"table",fields:[],message:"",entryCount:0,duplicateCount:0});
    await writeFile(path.join(data, "workspace.json"), JSON.stringify({version:2,mode:"business",business,personal:createPersonalBook("2026-02-01")}));
    await writeFile(path.join(data, "originals", "one"), name);
    return data;
  };
  await make("2.3.0", "예전");
  await new Promise(resolve => setTimeout(resolve, 20));
  const old = await make("2.2.0", "최근에 쓴 것");
  const root = path.join(dir, "taxflow-2.4.0");
  const data = path.join(root, ".data");
  // 앞서 복사하다 멈춘 흔적
  await mkdir(`${data}.part`, { recursive: true });
  await writeFile(path.join(`${data}.part`, "workspace.json"), "{");
  expect(await inheritLedger(root, data)).toBe("taxflow-2.2.0");
  expect(await readFile(path.join(data, "originals", "one"), "utf8")).toBe("최근에 쓴 것");
  expect((await readdir(root)).sort()).toEqual([".data"]);
  expect((await readdir(old)).sort()).toEqual(["originals", "workspace.json"]);
  expect(await inheritLedger(root, data)).toBeNull();
  expect(await inheritLedger(path.join(dir, "내 폴더"), path.join(dir, "내 폴더", ".data"))).toBeNull();
});

it.each(["카드","현금영수증"])("%s 매출과 직접 적은 월 합계는 순서와 무관하게 한 번만 계산", async kind => {
  await send("POST","/api/mode",{mode:"business"});
  for (const first of [true,false]) {
    await send("POST","/api/clear",{mode:"business"});
    const add = () => write({date:"2025-09-30"});
    if (first) await add();
    const {state} = (await sendFile("/api/documents",kind+"매출.csv",
      table("2025-09-10,거래처,50000,5000,55000,12345678\n2025-09-12,거래처,50000,5000,55000,12345679").replace("카드",kind))).json();
    if (!first) await add();
    const manual = (await business()).entries.find(e=>e.manual)!;
    expect(manual.check).toContain("이미 들어");
    await send("PATCH","/api/entries/"+manual.id,{merchant:"월 합계"});
    const b = await business();
    expect(calculateIncome(b).revenue).toBe(100000);
    expect(calculateVat(b).lines["3"]?.vat).toBe(10000);
    expect(calculateVat(b).lines["4"]?.vat).toBe(0);
    await send("DELETE","/api/documents/"+state.business.docs[0].id);
    expect(calculateVat(await business()).lines["4"]?.vat).toBe(10000);
  }
});
it("증빙 없는 지출은 비용에서 제외", async () => {
  await send("POST","/api/mode",{mode:"business"});
  await send("POST","/api/clear",{mode:"business"});
  const cost = await write({direction:"purchase",merchant:"문구점"});
  await send("PATCH","/api/entries/"+cost.id,{use:"business",account:"supplies"});
  expect(calculateIncome(await business()).expenseTotal).toBe(0);
  expect((await business()).entries[0]?.id).toBe(cost.id);
});
it("직접 적은 거래는 예시로 덮이지 않는다", async () => {
  await send("POST","/api/mode",{mode:"business"});
  await send("POST","/api/clear",{mode:"business"});
  const cost = await write({direction:"purchase",merchant:"문구점"});
  expect((await send("POST","/api/demo",{mode:"business"})).statusCode).toBe(409);
  expect((await business()).entries[0]?.id).toBe(cost.id);
});

it("원본이 없거나 바뀐 백업, 경로·보관함이 섞인 백업은 원상태로 거절", async () => {
  await send("POST","/api/mode",{mode:"business"});
  await send("POST","/api/clear",{mode:"business"});
  await sendFile("/api/documents","매출.csv",table("2025-09-11,손님,50000,5000,55000,12345678"));
  const before = await business();
  const saved = (await send("GET","/api/backup.zip")).rawPayload;
  for (const flaw of ["누락","변조","이름","방문자","금액","날짜","중복","유형","행 중복","없는 원본 참조","다른 장부 원본 참조","다른 묶음 원본 참조"]) {
    const zip = await JSZip.loadAsync(saved);
    const file = Object.keys(zip.files).find(f=>f.startsWith("originals/"))!;
    const state = JSON.parse(await zip.file("workspace.json")!.async("string"));
    if (flaw==="누락") zip.remove(file);
    if (flaw==="변조") zip.file(file,Buffer.alloc(before.docs[0]!.size));
    if (flaw==="이름") state.business.docs[0].name="../../other";
    if (flaw==="방문자") zip.file("visitors/other/workspace.json",JSON.stringify(state));
    if (flaw==="날짜") state.business.entries[0].date="2025-02-29";
    if (flaw==="금액") state.business.entries[0].total++;
    if (flaw==="중복") state.business.docs.push(state.business.docs[0]);
    if (flaw==="유형") state.business.profile.birth=123;
    if (flaw==="행 중복") state.business.entries.push(state.business.entries[0]);
    if (flaw==="없는 원본 참조") state.business.entries[0].docIds=["missing-original"];
    if (flaw==="다른 장부 원본 참조") {
      const p=createPersonalBook("2025-12-31");
      p.demo=true;
      p.docs=[{...state.business.docs[0],id:"other-book-doc",size:0}];
      state.personal=p;
      state.business.entries[0].docIds=["other-book-doc"];
    }
    if (flaw==="다른 묶음 원본 참조") {
      state.business.docs.push({...state.business.docs[0],id:"other-row-doc"});
      zip.file("originals/other-row-doc",await zip.file(file)!.async("nodebuffer"));
      state.business.entries[0].sources=[{docId:"other-row-doc"}];
    }
    zip.file("workspace.json",JSON.stringify(state));
    expect.soft((await sendFile("/api/restore","backup.zip",await zip.generateAsync({type:"nodebuffer"}))).statusCode,flaw).toBe(400);
  }
  expect(await business()).toEqual(before);
});
it("복원 시 문서 번호와 같은 상호는 바꾸지 않는다", async () => {
  await send("POST","/api/mode",{mode:"business"});
  await send("POST","/api/clear",{mode:"business"});
  await sendFile("/api/documents","매출.csv",table("2025-09-11,손님,50000,5000,55000,12345678"));
  const name = (await business()).docs[0]!.id;
  await send("PATCH","/api/profile",{name});
  const file = (await send("GET","/api/backup.zip")).rawPayload;
  const response = await sendFile("/api/restore","backup.zip",file);
  expect(response.json().business.profile.name).toBe(name);
});

it("이어받을 원본이 빠졌거나 링크이면 새 장부를 만들지 않고 다음 실행에서 재시도", async () => {
  const parent = await mkdtemp(path.join(dir,"versions-"));
  const old = path.join(parent,"taxflow-2.3.0",".data");
  const root = path.join(parent,"taxflow-2.4.0");
  const data = path.join(root,".data");
  await mkdir(path.join(old,"originals"),{recursive:true});
  await mkdir(root);
  await send("POST","/api/mode",{mode:"business"});
  await send("POST","/api/clear",{mode:"business"});
  const raw = table("2025-09-11,손님,50000,5000,55000,12345678");
  await sendFile("/api/documents","매출.csv",raw);
  const snapshot = (await send("GET","/api/state")).json();
  await writeFile(path.join(old,"workspace.json"),JSON.stringify(snapshot));
  const file = path.join(old,"originals",snapshot.business.docs[0].id);
  await expect(inheritLedger(root,data)).rejects.toThrow();
  await writeFile(path.join(parent,"outside"),raw);
  await symlink(path.join(parent,"outside"),file);
  await expect(inheritLedger(root,data)).rejects.toThrow();
  expect(await readdir(root)).not.toContain(".data");
  await rm(file);
  await writeFile(file,raw);
  const results = await Promise.all([inheritLedger(root,data),inheritLedger(root,data)]);
  expect(results.filter(Boolean)).toEqual(["taxflow-2.3.0"]);
  expect(await readFile(path.join(data,"originals",path.basename(file)),"utf8")).toBe(raw);
  expect(await readFile(file,"utf8")).toBe(raw);
});

it.each(["2.0","2.1","2.2","2.3"])("%s 폴더 백업에서 다른 장부의 직접 입력한 답도 복원", async version => {
  await send("POST","/api/clear",{mode:"personal"});
  const b = createBook("2025-11-01");
  const p = createPersonalBook("2025-11-01");
  p.answers.gross = 42000000;
  p.answers.spouse = false;
  if (version !== "2.0") b.answers.selfFiling = true;
  if (version >= "2.2") p.pastAnswers = {2024:{...p.answers,gross:20000000}};
  if (version === "2.3") b.vatFilingDates = {"2025-1":"2025-07-22"};
  const zip = new JSZip();
  zip.file("old/workspace.json",JSON.stringify({version:2,mode:"business",personal:p,business:b}));
  const reply = await sendFile("/api/restore","old.zip",await zip.generateAsync({type:"nodebuffer"}));
  expect(reply.json()).toMatchObject({mode:"business",business:b,personal:p});
});

it("문자 금액이나 범위 밖 과세 유형을 복원하지 않는다", async () => {
  const before = await business();
  for (const b of [{...before,profile:{...before.profile,taxpayer:"other"}},{...before,answers:{...before.answers,vatPrepaid:"123원"}}]) {
    const zip = new JSZip();
    zip.file("workspace.json",JSON.stringify({version:2,mode:"business",business:b}));
    expect((await sendFile("/api/restore","test.zip",await zip.generateAsync({type:"nodebuffer"}))).statusCode).toBe(400);
  }
  expect(await business()).toEqual(before);
});

it("보관함끼리 같은 원본 번호도 분리하고 원본 폴더 밖은 읽지 않는다", async () => {
  const store = await import("../../../../services/api/src/store");
  const {readBackup} = await import("../../../../services/api/src/transfer");
  const a = store.newVisitorId(), b = store.newVisitorId();
  const id = "00000000-0000-4000-8000-000000000001";
  await store.saveOriginal(b,id,Buffer.from("다른 합성 자료"));
  const data = Buffer.from("첫 합성 자료");
  const book = createBook("2026-03-10");
  book.docs.push({id,name:"합성.csv",ext:"csv",size:data.length,sha256:createHash("sha256").update(data).digest("hex"),
    uploadedAt:"2026-03-10",status:"done",type:"table",fields:[],message:"",entryCount:0,duplicateCount:0});
  const zip = new JSZip();
  zip.file("workspace.json",JSON.stringify({version:2,mode:"business",business:book}));
  zip.file("originals/"+id,data);
  const restored = await readBackup(await zip.generateAsync({type:"nodebuffer"}),1024*1024);
  await restored.save(a);
  const newId = restored.books.business!.docs[0]!.id;
  expect(newId).not.toBe(id);
  expect(await store.readOriginal(a,newId)).toEqual(data);
  expect(String(await store.readOriginal(b,id))).toBe("다른 합성 자료");
  await expect(store.readOriginal(a,id)).rejects.toThrow();
  await expect(store.readOriginal(a,"../../"+b+"/originals/"+id)).rejects.toThrow();
});

it("세무사 묶음은 현재 장부 엑셀·신고서·거래월별 원본만 담는다", async () => {
  await send("POST", "/api/mode", { mode: "business" });
  await send("POST", "/api/clear", { mode: "business" });
  await send("PATCH", "/api/period", { year: 2026, half: 1 });
  await send("PATCH", "/api/profile", { taxpayer: "simplified", openDate: "2025-01-01" });
  const state = await send("PATCH", "/api/answers", { simpleIndustry: "15" });
  expect(state.json().business.answers.simpleIndustry).toBe("15");
  const csv = table("2026-02-01,합성,50000000,5000000,55000000,12345678");
  await sendFile("/api/documents", "매출.csv", csv);
  expect((await send("GET", "/api/forms/vat-simple.pdf")).statusCode).toBe(200);
  for (const mode of ["business", "personal"]) {
    await send("POST", "/api/mode", { mode });
    const reply = await send("GET", "/api/bundle.zip");
    expect(reply.statusCode).toBe(200);
    const zip = await JSZip.loadAsync(reply.rawPayload);
    const names = Object.keys(zip.files);
    expect(names.some(n => n.endsWith(".xlsx"))).toBe(true);
    expect(names.some(n => n.includes("workspace.json"))).toBe(false);
    const file = names.find(n => n.startsWith("2026-02/") && n.endsWith(".csv"));
    if (mode === "business") {
      expect(file).toBe("2026-02/2026-02-01 합성 55,000,000원.csv");
      expect(await zip.file(file!)!.async("string")).toBe(csv);
      const pdf = await zip.file(names.find(n => n.endsWith(".pdf"))!)!.async("uint8array");
      expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThan(2);
    } else expect(file).toBeUndefined();
  }
}, 15000);

it("세무사 원본 이름은 거래일·가게·금액을 쓰고 여러 거래와 동명 파일을 보존한다", async () => {
  const { bundle } = await import("../../../../services/api/src/transfer");
  const { saveOriginal } = await import("../../../../services/api/src/store");
  const { randomUUID } = await import("node:crypto");
  const book = createBook("2026-09-03");
  for (const [i, name] of ["a.jpg", "b.jpg", "목록.csv", "목록.csv", "CON.csv"].entries()) {
    const id = randomUUID();
    await saveOriginal(null, id, Buffer.from(String(i)));
    book.docs.push({id, name, ext: name.split(".")[1]!, size: 1, sha256: "", uploadedAt: "", type: i < 2 ? "card_receipt" : "table",
      status: "done", message: "", fields: [], entryCount: i < 2 ? 1 : 2, duplicateCount: 0});
    for (let j = 0; j < (i < 2 ? 1 : 2); j++) book.entries.push({id: id + j, date: "2026-09-03", merchant: "한빛문구:?*/", account: "goods",
      docIds: [id], direction: "purchase", evidence: "card", total: 33000, supply: 30000, vat: 3000, reason: "", use: "business"});
  }
  const parts: Buffer[] = [];
  for await (const part of bundle(null, book, [])) parts.push(part);
  const zip = await JSZip.loadAsync(Buffer.concat(parts));
  expect(Object.keys(zip.files)).toEqual(["2026-09/2026-09-03 한빛문구 33,000원.jpg", "2026-09/2026-09-03 한빛문구 33,000원 (2).jpg",
    "2026-09/목록.csv", "2026-09/목록 (2).csv", "2026-09/_CON.csv"]);
  expect(await zip.file("2026-09/목록 (2).csv")!.async("string")).toBe("3");
});

it("세무사 묶음에서 한 공제 항목에 모인 여러 달 개인 카드 내역을 구분한다", async () => {
  await send("POST", "/api/mode", { mode: "personal" });
  await send("POST", "/api/clear", { mode: "personal" });
  const csv = "카드이용내역\n이용일,가맹점,이용금액\n2025-10-02,합성문구,33000\n2025-11-02,합성문구,11000\n";
  await sendFile("/api/documents", "이용내역.csv", csv);
  const zip = await JSZip.loadAsync((await send("GET", "/api/bundle.zip")).rawPayload);
  expect(await zip.file("여러 달/이용내역.csv")?.async("string")).toBe(csv);
});

it("세입자 목록을 저장하고 백업에서 되살린다", async () => {
  await send("POST", "/api/mode", { mode: "business" });
  const row = { name: "합성상사", no: "1208147521", floor: "B1", unit: "", area: "85.5", deposit: 30_000_000, rent: 1_000_000, to: "2026-08-31" };
  const listed = async () => (await send("GET", "/api/state")).json().business.tenants;
  // 여러 칸을 거의 동시에 저장해도 서로 지우지 않는다.
  const replies = await Promise.all(Object.entries(row).map(([key, value]) => send("PATCH", "/api/tenants/t1", { [key]: value })));
  expect(replies.map(reply => reply.statusCode)).toEqual(replies.map(() => 200));
  expect(await listed()).toEqual([{ id: "t1", ...row }]);
  expect((await send("PATCH", "/api/tenants/t1", { floor: "2층" })).statusCode).toBe(400);
  expect((await send("PATCH", "/api/tenants/t1", { from: "2026-09-01" })).statusCode).toBe(400);
  const saved = (await send("GET", "/api/backup.zip")).rawPayload;
  expect((await send("PATCH", "/api/tenants/t1", { to: null })).statusCode).toBe(200);
  expect((await listed())[0]).not.toHaveProperty("to");
  expect((await send("DELETE", "/api/tenants/t1")).statusCode).toBe(200);
  expect(await listed()).toEqual([]);
  expect((await sendFile("/api/restore", "backup.zip", saved)).statusCode).toBe(200);
  expect(await listed()).toEqual([{ id: "t1", ...row }]);
});

it("카드 지출 원본의 보존 합계와 행이 어긋난 백업은 기존 장부를 변경하지 않는다",async()=>{
 await send("POST","/api/mode",{mode:"personal"});
 await send("POST","/api/clear",{mode:"personal"});
 const csv="카드이용내역\n이용일,가맹점,이용금액,승인번호,카드번호\n2025-10-02,합성문구,33000,84011234,1234-56**-****-7890\n";
 const loaded=(await sendFile("/api/documents","card.csv",csv)).json().state.personal;
 expect(loaded.items.some((item:{cardBaseAmount?:number})=>item.cardBaseAmount===33000)).toBe(true);
 const reply=await send("GET","/api/backup.zip");
 expect(reply.statusCode).toBe(200);
 const zip=await JSZip.loadAsync(reply.rawPayload);
 const state=JSON.parse(await zip.file("workspace.json")!.async("string"));
 const source=state.personal.items.find((item:{cardBaseAmount?:number})=>item.cardBaseAmount===33000);
 expect(source.purchases[0].total).toBe(33000);
 const changed=(await send("PATCH","/api/personal",{person:{name:"합성 최신 사용자"}})).json().personal;
 for (const mutate of [(item:typeof source)=>{item.cardBaseAmount=33001;},
  (item:typeof source)=>{item.purchases[0].total="33000";},
  (item:typeof source)=>{item.docIds=[];},
  (item:typeof source)=>{item.cardReviewed="true";}]) {
  const broken=structuredClone(state);
  mutate(broken.personal.items.find((item:{id:string})=>item.id===source.id));
  zip.file("workspace.json",JSON.stringify(broken));
  expect((await sendFile("/api/restore","broken-card.zip",await zip.generateAsync({type:"nodebuffer"}))).statusCode).toBe(400);
  expect((await send("GET","/api/state")).json().personal).toEqual(changed);
 }
 zip.file("workspace.json",JSON.stringify(state));
 expect((await sendFile("/api/restore","valid-card.zip",await zip.generateAsync({type:"nodebuffer"}))).statusCode).toBe(200);
 const restored=(await send("GET","/api/state")).json().personal;
 expect(restored.items.find((item:{id:string})=>item.id===source.id)).toMatchObject({cardBaseAmount:33000,amount:33000});
 expect(restored.items.find((item:{id:string})=>item.id===source.id).docIds).toEqual([restored.docs[0].id]);
});
