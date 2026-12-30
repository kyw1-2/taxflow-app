// node --import tsx apps/web/test/browser.mjs [flow ...] — 실제 API를 전혀 쓰지 않는 합성 장부 시험
import assert from "node:assert/strict";
import path from "node:path";
import { existsSync } from "node:fs";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { createDemoBook, createDemoPersonal } from "@taxflow/tax-core";
import * as flows from "./flows.mjs";

const root = path.resolve(import.meta.dirname, "..");
const today = "2026-10-14";
const tests = ["family", "reviews", "lockedFiles", "materials", "cash", "copyForms", "profile", "home", "transfer"];
const server = await createServer({ root, configFile: false, envDir: false, server: { host: "127.0.0.1", port: 0, hmr: false } });
let browser;
try {
  await server.listen();
  const base = new URL(server.resolvedUrls.local[0]).origin;
  const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(p => p && existsSync(p));
  browser = await chromium.launch({ executablePath });
  for (const name of process.argv.length > 2 ? process.argv.slice(2) : tests) {
    assert.ok(tests.includes(name), name);
    const state = { today, mode: "business", business: createDemoBook(today), personal: createDemoPersonal(today), shared: false, appVersion: "test" };
    const page = await browser.newPage({ viewport: { width: 1280, height: 844 }, locale: "ko-KR", reducedMotion: "reduce" });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", error => { console.error(error.message); errors.push(error.message); });
    await page.route("**/*", route => {
      const { origin, pathname } = new URL(route.request().url());
      if (origin !== base) return route.abort();
      if (pathname === "/api/state") return route.fulfill({ json: state });
      if (pathname.startsWith("/api/")) { errors.push(pathname); return route.abort(); }
      return route.continue();
    });
    const look = async (label, target) => {
      await page.addStyleTag({ content: '* { transition: none !important }' });
      for (const [width, colorScheme] of [[390, "light"], [1280, "dark"], [390, "dark"], [1280, "light"]]) {
        await page.setViewportSize({ width, height: 844 });
        await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
        await page.evaluate(() => document.fonts.ready);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, label);
        assert.ok(await page.evaluate(() => {
          const sheet = document.querySelector("dialog.sheet[open]");
          if (!sheet) return true;
          const rect = document.activeElement.getBoundingClientRect();
          return sheet.scrollWidth <= sheet.clientWidth && rect.bottom <= innerHeight && rect.top >= 0;
        }), `${label} ${width}px 대조 창과 초점`);
        assert.deepEqual(await page.evaluate(flows.access), []);
        if (process.env.LOOK) {
          await target?.evaluate(el => el.scrollIntoView({ block: "center" }));
          await page.screenshot({ path: path.join(root, "node_modules/.shots", `${label}-${width}-${colorScheme}.png`) });
        }
      }
    };
    await flows[name]({ page, base, state, look });
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`✓ ${name}`);
  }
} finally {
  await browser?.close();
  await server.close();
}
