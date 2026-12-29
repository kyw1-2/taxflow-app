import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { mkdtemp, readdir, rm } from "node:fs/promises";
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

const send = (method: "POST" | "DELETE" | "GET", url: string, payload?: object) => app.inject({ method, url, payload });
const originals = () => readdir(path.join(dir, "originals"));

it("지운 거래와 파일은 바로 사라지고 되돌리면 원본까지 돌아온다", async () => {
  await send("POST", "/api/mode", { mode: "business" });
  const upload = await app.inject({
    method: "POST", url: "/api/documents", headers: { "content-type": "multipart/form-data; boundary=b" },
    payload: '--b\r\nContent-Disposition: form-data; name="files"; filename="a.csv"\r\nContent-Type: text/csv\r\n\r\n카드이용내역\n이용일,가맹점,이용금액\n2025-08-01,문구점,11000\n2025-08-02,문구점,22000\n\r\n--b--\r\n',
  });
  const { docs, entries } = upload.json().state.business;
  expect(entries).toHaveLength(2);

  const gone = (await send("DELETE", `/api/entries/${entries[0].id}`)).json();
  expect(gone.business.entries).toHaveLength(1);
  expect(gone).not.toHaveProperty("before");
  const back = (await send("POST", "/api/undo")).json();
  expect(back.business.entries).toEqual(entries);
  expect((await send("POST", "/api/undo")).statusCode).toBe(409);

  await send("DELETE", `/api/documents/${docs[0].id}`);
  expect(await originals()).toHaveLength(1);
  expect((await send("POST", "/api/undo")).json().business.docs).toHaveLength(1);
  expect((await send("GET", `/api/documents/${docs[0].id}/file`)).statusCode).toBe(200);

  await send("DELETE", `/api/documents/${docs[0].id}`);
  await send("POST", "/api/mode", { mode: "business" });
  expect(await originals()).toHaveLength(0);
  expect((await send("POST", "/api/undo")).statusCode).toBe(409);
});
