// node --import tsx apps/web/test/browser.mjs [flow ...] — 임시 장부와 임의 포트에서만 실행한다.
import assert from "node:assert/strict";
import path from "node:path";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { chromium } from "playwright-core";
import { build } from "vite";
import { createDemoBook, createDemoPersonal } from "@taxflow/tax-core";
import * as flows from "./flows.mjs";

const root = path.resolve(import.meta.dirname, "..");
const tests = ["legacyDirection", "sportsDate", "refundRoute", "entryRoutes", "culturePayment", "partialTable", "invoiceType", "payConflict", "receiveUndo", "queueUndo", "queue", "family", "reviews", "lockedFiles", "lockedZip", "materials", "cash", "overlap", "sales", "copyForms", "profile", "home", "transfer", "taxpayer", "deductions", "excel", "downloads", "printValues", "remaining", "hometax", "efile", "incomeFile", "everyday", "smooth", "answerUndo", "exemptFile", "incomeYear"];
const temp = mkdtempSync(path.join(root, ".browser-"));
const downloads = path.join(temp, "downloads");
const outDir = path.join(temp, "dist");
let browser, server;
try {
  Object.assign(process.env, { TAXFLOW_NO_AUTOSTART: "1", TAXFLOW_SHARED: "0", TAXFLOW_ROOT: path.resolve(root, "../.."),
    TAXFLOW_DATA_DIR: path.join(temp, "data"), TAXFLOW_DOWNLOADS: downloads, TAXFLOW_WEB_DIST: outDir });
  await build({ root, configFile: false, envDir: false, logLevel: "error", build: { outDir, target: "es2022" } });
  const { buildServer } = await import("../../../services/api/src/server.ts");
  const { saveWorkspace, saveOriginal, todayKst } = await import("../../../services/api/src/store.ts");
  server = await buildServer();
  const base = await server.listen({ host: "127.0.0.1", port: 0 });
  const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(p => p && existsSync(p));
  browser = await chromium.launch({ executablePath });
  for (const name of process.argv.length > 2 ? process.argv.slice(2) : tests) {
    assert.ok(tests.includes(name), name);
    const today = todayKst();
    const state = { version: 2, mode: "business", business: createDemoBook(today), personal: createDemoPersonal(today) };
    const seed = () => saveWorkspace(null, state);
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: "ko-KR", reducedMotion: "reduce" });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", error => { console.error(error.message); errors.push(error.message); });
    await page.route("**/*", route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    const api = async (url, data) => {
      const response = await page.request.fetch(base + url, { method: data ? "POST" : "GET", data });
      assert.ok(response.ok(), `${url}: ${response.status()}`);
      return response.json();
    };
    const look = async (label, target) => {
      await page.addStyleTag({ content: '* { transition: none !important }' });
      for (const scale of [200, 100]) for (const width of [1280, 320, 390]) for (const colorScheme of ["dark", "light"]) {
        await page.setViewportSize({ width, height: 844 });
        await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
        await page.evaluate(scale => {
          document.documentElement.style.fontSize = `${scale}%`;
          document.querySelector("dialog.sheet :focus")?.scrollIntoView({ block: "nearest" });
        }, scale);
        await page.evaluate(() => document.fonts.ready);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const view = `${label}-${width}-${colorScheme}-${scale}`;
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, view);
        assert.ok(await page.evaluate(() => {
          const sheet = document.querySelector("dialog.sheet[open]");
          if (!sheet) return true;
          const rect = document.activeElement.getBoundingClientRect();
          return sheet.scrollWidth <= sheet.clientWidth && rect.bottom <= innerHeight && rect.top >= 0;
        }), `${view} 대조 창과 초점`);
        assert.deepEqual(await page.evaluate(flows.access), []);
        if (process.env.LOOK) {
          await target?.evaluate(el => el.scrollIntoView({ block: "center" }));
          await page.screenshot({ path: path.join(root, "node_modules/.shots", `${view}.png`) });
        }
      }
    };
    const flow = flows[name] ?? (await import("./resolve.mjs"))[name];
    await flow({ page, base, state, today, seed, saveOriginal, api, look, downloads });
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`✓ ${name}`);
  }
} finally {
  await browser?.close();
  await server?.close();
  if (path.dirname(temp) === root && /^\.browser-\w{6}$/.test(path.basename(temp))) rmSync(temp, { recursive: true, force: true });
}
