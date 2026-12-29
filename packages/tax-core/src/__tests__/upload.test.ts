import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";

let dir: string;
let app: FastifyInstance;
beforeAll(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".upload-test-"));
  vi.stubEnv("TAXFLOW_DATA_DIR", dir);
  vi.stubEnv("TAXFLOW_NO_AUTOSTART", "1");
  vi.stubEnv("TAXFLOW_SHARED", "0");
  vi.stubEnv("LOG_LEVEL", "silent");
  app = await (await import("../../../../services/api/src/server")).buildServer();
});
afterAll(async () => {
  await app?.close();
  await rm(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});
const mode = (mode: string) => app.inject({ method: "POST", url: "/api/mode", payload: { mode } });
const upload = (...data: (Buffer|string)[]) => app.inject({
  method: "POST", url: "/api/documents", headers: { "content-type": "multipart/form-data; boundary=testboundary" },
  payload: Buffer.concat([...data.flatMap((value,i) => [
    Buffer.from('--testboundary\r\nContent-Disposition: form-data; name="file"; filename="2025-'+i+'.csv"\r\nContent-Type: text/csv\r\n\r\n'),
    Buffer.from(value), Buffer.from("\r\n")]), Buffer.from("--testboundary--\r\n")]),
});
const header = "카드이용내역\n이용일,가맹점,이용금액,승인번호\n";
it("개인 취소만 보류하고 다른 지출과 사업자는 분리", async () => {
  await mode("personal");
  const first = (await upload(header+"2025-05-01,문구점,-11000,123456\n2025-05-02,마트,5000,666666")).json();
  expect(first.state.personal.items).toHaveLength(2);
  expect(first.state.personal.items.find((i: any) => i.amount < 0)?.check).toContain("원승인");
  const second = (await upload(header+"2025-04-30,문구점,11000,123456")).json();
  expect(second.state.personal.items.every((i: any) => !i.check)).toBe(true);
  expect(second.state.business.entries).toEqual([]);
  const removed = (await app.inject({ method: "DELETE", url: "/api/documents/"+second.results[0].docId })).json();
  expect(removed.personal.items.find((i: any) => i.amount < 0)?.check).toContain("원승인");
});

it("같은 파일에서 삭제한 줄만 복구", async () => {
  await mode("business");
  const file = header+"2025-05-01,문구점,11000,123456\n2025-05-02,마트,5000,666666";
  const state = (await upload(file)).json().state;
  const [first,second] = state.business.entries;
  await app.inject({ method: "PATCH", url: "/api/entries/"+second.id, payload: { merchant: "고친 이름", supply: 6300 } });
  await app.inject({ method: "DELETE", url: "/api/entries/"+first.id });
  const again = (await upload(file)).json();
  expect(again.state.business.entries).toHaveLength(2);
  expect(again.state.business.entries.find((e: any) => e.id === second.id)).toMatchObject({ merchant: "고친 이름", total: 6300 });
  expect(again.state.business.docs).toHaveLength(1);
  expect((await upload(file)).json().results[0].status).toBe("same");
});

it("25MB 초과 파일 앞뒤 모두 처리", async () => {
  await mode("business");
  const response = await upload(header+"2025-06-01,앞,11000,001234",Buffer.alloc(25*1024*1024+1),header+"2025-06-02,뒤,22000,005678");
  expect(response.statusCode).toBe(200);
  const { state, results } = response.json();
  expect(results.map((r: any) => r.status)).toEqual(["done","failed","done"]);
  expect(results[1].message).toContain("25MB");
  expect(state.business.entries.map((e: any) => e.merchant)).toEqual(expect.arrayContaining(["앞","뒤"]));
});

it("같은 날 같은 금액 두 건 중 한 건 복구", async () => {
  await mode("business");
  const file = header+"2025-07-08,같은가게,3200,\n2025-07-08,같은가게,3200,";
  const result = (await upload(file)).json();
  const entries = result.state.business.entries.filter((e: any) => e.merchant === "같은가게");
  expect(entries).toHaveLength(2);
  await app.inject({ method: "DELETE", url: "/api/entries/"+entries[0].id });
  const again = (await upload(file)).json();
  expect(again.state.business.entries.filter((e: any) => e.merchant === "같은가게")).toHaveLength(2);
});

it("개인 혼합 통화에서 정상 원화 지출 유지", async () => {
  await mode("personal");
  const file = "이용내역\n이용일,가맹점명,통화,이용금액\n2025-08-01,마트,KRW,12300\n2025-08-02,쇼핑몰,USD,20.00";
  const { results, state } = (await upload(file)).json();
  expect(results[0].status).toBe("check");
  expect(results[0].message).toContain("원화");
  expect(state.personal.items.filter((i: any) => i.docIds.includes(results[0].docId)).map((i: any) => i.amount)).toEqual([12300]);
});

it("뒤늦은 원승인과 삭제에 맞춰 파일 상태도 갱신", async () => {
  await mode("business");
  const first = (await upload(header+"2025-09-01,가상가게,-12300,123789")).json();
  const id = first.results[0].docId;
  const doc = (state: any) => state.business.docs.find((d: any) => d.id === id);
  expect(doc(first.state).status).toBe("check");
  const next = (await upload(header+"2025-08-02,가상가게,12300,123789")).json();
  expect(doc(next.state).status).toBe("done");
  const removed = (await app.inject({method:"DELETE",url:"/api/documents/"+next.results[0].docId})).json();
  expect(doc(removed).status).toBe("check");
  expect(doc(removed).message).toContain("원승인");
});

it("API 개인·사업자 왕복 후 각각의 답변과 세액 유지", async () => {
  const { calculatePersonal, calculateVat, calculateIncome } = await import("../index");
  const patch = async (url: string, payload: object) => {
    const response = await app.inject({method: "PATCH", url, payload});
    expect(response.statusCode).toBe(200);
    return response.json();
  };
  await mode("business");
  await patch("/api/period",{ year: 2025, half: 2 });
  const { business } = await patch("/api/answers",{ incomePrepaid: 72000, vatPrepaid: 43000, selfFiling: false });
  await mode("personal");
  const { personal } = await patch("/api/personal",{ year: 2026, answers: { gross: 48000000, withheld: 2400000, selfFiling: true } });
  const b = (await mode("business")).json().business;
  expect(b.answers).toEqual(business.answers);
  expect(calculateIncome(b).payable).toBe(calculateIncome(business).payable);
  expect(calculateVat(b).payable).toBe(calculateVat(business).payable);
  const p = (await mode("personal")).json().personal;
  expect(p.answers).toEqual(personal.answers);
  expect(calculatePersonal(p).refund).toBe(calculatePersonal(personal).refund);
});
