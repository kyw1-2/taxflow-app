import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

// 큰 파일은 실제로 만들지 않고 용량 조회 결과만 바꾼다.
const sizes = vi.hoisted(() => new Map<string, number>());
vi.mock("node:fs/promises", async importOriginal => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return { ...fs, stat: async (file: string) => {
    const size = sizes.get(file);
    if (size === -1) throw Object.assign(new Error("stat"), { code: "EIO" });
    return size === undefined ? fs.stat(file) : { size };
  }};
});

let dir: string;
let store: typeof import("../../../../services/api/src/store");
beforeEach(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".quota-"));
  vi.stubEnv("TAXFLOW_DATA_DIR", dir);
  vi.stubEnv("TAXFLOW_SHARED", "1");
  vi.resetModules();
  store = await import("../../../../services/api/src/store");
});
afterEach(async () => {
  sizes.clear();
  await rm(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

async function seed(id: string, size: number) {
  const folder = store.uploadsDir(id);
  await mkdir(folder, { recursive: true });
  const file = path.join(folder, "existing");
  await writeFile(file, "");
  sizes.set(file, size);
}

it.each(["방문자", "서버 전체"])("%s 원본 용량이 한 바이트 남으면 동시에 하나만 저장한다", async scope => {
  const a = store.newVisitorId(), b = scope === "방문자" ? a : store.newVisitorId();
  if (a === b) await seed(a, 128 * 1024 ** 2 - 1);
  else {
    await seed(store.newVisitorId(), 16 * 1024 ** 3 - 1);
    await Promise.all([seed(a, 0), seed(b, 0)]);
  }
  const results = await Promise.allSettled([a, b].map((owner, i) => {
    const save = () => store.saveOriginal(owner, "new-" + i, Buffer.from("x"));
    return a === b ? save() : store.withWorkspace(owner, save);
  }));
  const files = await Promise.all([...new Set([a,b])].map(owner => readdir(store.uploadsDir(owner))));
  expect(files.flat().filter(file => file.startsWith("new-"))).toHaveLength(1);
  expect(results.filter(r => r.status === "rejected").map(r => r.reason)).toEqual([expect.any(store.CapacityError)]);
});

it("원본 크기 조회 실패를 빈 공간으로 세지 않고 다음 저장을 허용한다", async () => {
  const owner = store.newVisitorId();
  await seed(owner, -1);
  const save = () => store.saveOriginal(owner, "new", Buffer.from("x"));
  await expect(save()).rejects.toMatchObject({ code: "EIO" });
  sizes.clear();
  await save();
  expect(String(await store.readOriginal(owner, "new"))).toBe("x");
});
