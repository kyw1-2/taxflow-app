import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

// 크롬 대신 같은 관으로 말하는 작은 프로그램. 화면 읽기를 정한 만큼 실패시킨다.
const dir = mkdtempSync(join(tmpdir(), "hometax-misses-")), fake = join(dir, "chrome.mjs"), fails = join(dir, "fails"), file = join(dir, "test.101");
const home = "http://127.0.0.1:9";
let bridge: typeof import("../../../../services/api/src/hometax-bridge");
beforeAll(async () => {
  writeFileSync(file, "synthetic");
  writeFileSync(fake, `#!${process.execPath}
import { createReadStream, createWriteStream, readFileSync, writeFileSync } from "node:fs";
const out = createWriteStream(null, { fd: 4 }), said = value => out.write(JSON.stringify(value) + "\\0");
let rest = "";
createReadStream(null, { fd: 3 }).on("data", chunk => {
  const parts = (rest + chunk).split("\\0"); rest = parts.pop();
  for (const part of parts) {
    const { id, method } = JSON.parse(part);
    if (method === "Browser.close") process.exit(0);
    if (method === "Target.getTargets") { said({ id, result: { targetInfos: [{ targetId: "1", type: "page", url: "${home}/" }] } }); continue; }
    if (method === "Target.attachToTarget") {
      const left = Number(readFileSync(${JSON.stringify(fails)}, "utf8"));
      writeFileSync(${JSON.stringify(fails)}, String(Math.max(0, left - 1)));
      if (left > 100) { said({ id, error: { code: -32000, message: "File /sample/합성가게/fixture-987654.101: sample-password" } }); continue; }
      if (left > 0) { said({ id, error: { message: "No target with given id found" } }); continue; }
      said({ id, result: { sessionId: "s" } }); continue;
    }
    if (method === "Page.getFrameTree") { said({ id, result: { frameTree: { frame: { id: "f", url: "${home}/" } } } }); continue; }
    if (method === "Page.createIsolatedWorld") { said({ id, result: { executionContextId: 1 } }); continue; }
    if (method === "Runtime.evaluate") { said({ id, result: { result: { value: { signedIn: false } } } }); continue; }
    said({ id, result: {} });
  }
});
`);
  chmodSync(fake, 0o755);
  vi.stubEnv("TAXFLOW_DATA_DIR", dir);
  vi.stubEnv("TAXFLOW_CHROME_PATH", fake);
  bridge = await import("../../../../services/api/src/hometax-bridge");
});
afterAll(async () => { await bridge.closeHometax(); vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); });

it("한두 번 못 읽은 것은 알리지 않고, 잇달아 다섯 번이나 20초가 넘으면 막힌 것으로 본다", () => {
  let now = 0;
  const misses = bridge.watchMisses(() => now);
  for (let i = 0; i < 4; i++) expect(misses.miss()).toBe(false);
  expect(misses.stuck()).toBe(false);
  expect(misses.miss()).toBe(true); // 기록은 막힌 순간 한 번만
  expect([misses.stuck(), misses.miss()]).toEqual([true, false]);
  misses.read();
  expect(misses.stuck()).toBe(false);
  // 답이 늦어 오래 걸리는 실패는 횟수가 적어도 알린다.
  misses.miss(); now = 19_999; misses.miss();
  expect(misses.stuck()).toBe(false);
  now = 20_000;
  expect(misses.stuck()).toBe(true);
  // 한 번만 실패했으면 오래 지나도 막힌 것이 아니다.
  misses.read(); misses.miss(); now = 60_000;
  expect(misses.stuck()).toBe(false);
});

it.skipIf(process.platform === "win32")("홈택스 화면을 잇달아 못 읽으면 까닭을 기록하고 알리며, 다시 읽히면 풀린다", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const until = async (done: () => boolean) => { for (let i = 0; i < 200 && !done(); i++) await sleep(20); };
  try {
    writeFileSync(fails, "3");
    await bridge.uploadToHometax(file, { home, filing: home + "/vat", host: "127.0.0.1" }, 30);
    await until(() => readFileSync(fails, "utf8") === "0");
    await sleep(100);
    expect([bridge.uploadStep(), bridge.uploadStuck(), warn.mock.calls.length]).toEqual(["login", false, 0]);
    writeFileSync(fails, "40");
    await until(() => bridge.uploadStuck());
    expect([bridge.uploadStep(), bridge.uploadStuck(), warn.mock.calls.length]).toEqual(["login", true, 1]);
    expect(String(warn.mock.calls[0]![0])).toContain("Target.attachToTarget: No target with given id found");
    await until(() => !bridge.uploadStuck());
    expect([bridge.uploadStep(), bridge.uploadStuck(), warn.mock.calls.length]).toEqual(["login", false, 1]);
    writeFileSync(fails, "1000");
    await until(() => bridge.uploadStuck());
    const last = String(warn.mock.calls.at(-1)?.[0]);
    expect.soft(last).not.toMatch(/합성가게|987654|sample-password|\/sample\//);
    expect.soft(last).toContain("Target.attachToTarget");
    expect.soft(last).toContain("-32000");
    await bridge.closeHometax();
    expect([bridge.uploadStep(), bridge.uploadStuck()]).toEqual(["idle", false]);
  } finally { warn.mockRestore(); }
}, 20_000);
