import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { calculateIncome, calculatePersonal, calculateVat, createBook, createPersonalBook } from "../index";

let dir: string;
let store: typeof import("../../../../services/api/src/store");
beforeAll(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".store-test-"));
  vi.stubEnv("TAXFLOW_DATA_DIR", dir);
  vi.stubEnv("TAXFLOW_SHARED","0");
  store = await import("../../../../services/api/src/store");
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

it.each(["2.0","2.1"])("%s 장부를 값 변경 없이 열고 다시 저장", async version => {
  const business = createBook("2025-11-01");
  const personal = createPersonalBook("2025-11-01");
  business.answers.vatPrepaid = 72000;
  personal.answers.gross = 41000000;
  if (version === "2.0") {
    delete business.answers.selfFiling;
    delete personal.answers.selfFiling;
  } else {
    business.pastVat = { "2025-1": 30000 };
    business.answers.selfFiling = true;
    personal.pastEmployers = { 2024: { company: "합성회사", companyNo: "" } };
  }
  const old = {
    version: 2, mode: "business",
    business: { ...business, entries: [{ id: "e1", docIds: ["d1"], date: "2025-08-01", merchant: "가게", direction: "purchase",
      evidence: "card", supply: 10000, vat: 1000, total: 11000, account: "etc", reason: "시험", use: "business" }] },
    personal: { ...personal, items: [{ id: "i1", docIds: ["d2"], category: "usage", pay: "card", date: "2025-08-02",
      name: "카드", amount: 30000, source: "receipt", reason: "시험" }] },
  };
  const file = path.join(dir,"workspace.json");
  await writeFile(file,JSON.stringify(old));
  const totals = (ws: Awaited<ReturnType<typeof store.loadWorkspace>>) =>
    [calculateVat(ws.business), calculateIncome(ws.business), calculatePersonal(ws.personal)];
  const before = await store.withWorkspace(null, totals);
  expect(JSON.parse(await readFile(file,"utf8"))).toEqual(JSON.parse(JSON.stringify(old)));
  expect(totals(await store.loadWorkspace(null))).toEqual(before);
});

const id = "00000000-0000-4000-8000-000000000001";
it("저장 중 실패와 중단 잔여물 정리", async () => {
  await store.saveWorkspace(null, await store.loadWorkspace(null));
  const file = path.join(dir,"workspace.json");
  const before = await readFile(file,"utf8");
  await expect(store.withWorkspace(null, async ws => {
    await store.saveOriginal(null, id, Buffer.from("합성"));
    ws.business.docs.push({ id } as typeof ws.business.docs[number]);
    throw Error("ENOSPC");
  })).rejects.toThrow("ENOSPC");
  expect(await readFile(file,"utf8")).toBe(before);
  expect(await readdir(store.uploadsDir(null))).not.toContain(id);
  await store.saveOriginal(null,id,Buffer.from("미완료"));
  await writeFile(file+".123.tmp","미완료");
  await store.withWorkspace(null, () => undefined);
  expect(await readdir(store.uploadsDir(null))).not.toContain(id);
  expect(await readdir(dir)).not.toContain("workspace.json.123.tmp");
});
it("장부 확정 뒤에만 기존 원본 제거", async () => {
  await store.withWorkspace(null, async ws => {
    await store.saveOriginal(null,id,Buffer.from("합성"));
    ws.business.docs.push({ id } as typeof ws.business.docs[number]);
  });
  await expect(store.withWorkspace(null, ws => {
    ws.business.docs = [];
    Object.assign(ws,{ invalid: 1n });
  })).rejects.toThrow();
  expect((await store.readOriginal(null,id)).toString()).toBe("합성");
  await store.withWorkspace(null, ws => { ws.business.docs = []; });
  expect(await readdir(store.uploadsDir(null))).not.toContain(id);
});
it("깨진 장부를 빈 장부로 교체하거나 오류에 본문을 남기지 않는다", async () => {
  const file = path.join(dir, "workspace.json");
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    for (const raw of ['{"synthetic":invalid}', '{"version":2,"business":{"docs":[]},"personal":{"docs":[]}}']) {
      await writeFile(file, raw);
      await expect(store.loadWorkspace(null)).rejects.toThrow(/장부/);
      await expect(store.withWorkspace(null, ws => { ws.mode = "personal"; })).rejects.toThrow(/장부/);
      expect(await readFile(file,"utf8")).toBe(raw);
      expect(log).not.toHaveBeenCalled();
    }
    // 사용자가 고르면 읽지 못한 파일을 남긴 채 새 장부로 잇고, 읽히는 장부는 옮기지 않는다.
    const raw = await readFile(file, "utf8");
    await store.setAside(null);
    await store.withWorkspace(null, ws => { ws.mode = "personal"; });
    await store.setAside(null);
    expect((await store.loadWorkspace(null)).mode).toBe("personal");
    const kept = (await readdir(dir)).filter(name => name.startsWith("workspace.json.broken-"));
    expect(kept).toHaveLength(1);
    expect(await readFile(path.join(dir, kept[0]!), "utf8")).toBe(raw);
    await rm(path.join(dir, kept[0]!));
  } finally { log.mockRestore(); }
});

it("업로드 조회는 되돌리기 사본을 붙잡지 않고 저장 원본에는 보존한다", async()=>{
  await store.saveWorkspace(null,{version:2,mode:"business",business:createBook("2026-12-31"),personal:createPersonalBook("2026-12-31")});
  const action={id:"upload",saved(){}};
  await store.loadWorkspace(null,action);
  await store.withWorkspace(null, ws=>{ ws.business.profile.name="첫째"; },action);
  const cached=await store.loadWorkspace(null,action);
  expect(cached.business.profile.name).toBe("첫째");
  expect.soft(cached.before).toBeUndefined();
  const second={...action,id:"another"};
  expect.soft((await store.loadWorkspace(null,second)).before).toBeUndefined();
  expect((await store.loadWorkspace(null)).before?.actionId).toBe("upload");
  await store.withWorkspace(null, ws=>{ ws.business.profile.name="둘째"; },action);
  const saved=await store.loadWorkspace(null);
  expect(saved.business.profile.name).toBe("둘째");
  expect(saved.before?.business.profile.name).toBe("");
  expect((await store.loadWorkspace(null,second)).business.profile.name).toBe("둘째");
});
