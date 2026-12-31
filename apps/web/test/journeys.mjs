// node --import tsx apps/web/test/journeys.mjs [026a8ad|f2c17be] [salary|design|cafe|shop|registration|large ...]
// 실제 로컬 API와 일회용 장부만 사용한다. 비교 시 git show로 화면 소스만 바꾼다.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import path from "node:path";
import { build } from "vite";
import { chromium } from "playwright-core";
import { createBook, createPersonalBook } from "@taxflow/tax-core";

const web = path.resolve(import.meta.dirname, "..");
const root = path.resolve(web, "../..");
const args = process.argv.slice(2);
const rev = ["026a8ad", "f2c17be"].includes(args[0]) ? args.shift() : null;
// 연도가 바뀌어도 가족 공제 질문과 카드 내역의 기간이 같아야 한다.
const today = "2026-12-30";
const parent = realpathSync(path.join(web, "node_modules"));
const dir = mkdtempSync(path.join(parent, ".journeys-"));
const dist = path.join(dir, "web");
Object.assign(process.env, { TAXFLOW_ROOT: root, TAXFLOW_SHARED: "0", TAXFLOW_NO_AUTOSTART: "1",
  TAXFLOW_DATA_DIR: path.join(dir, "books"), TAXFLOW_DOWNLOADS: path.join(dir, "downloads"), TAXFLOW_WEB_DIST: dist });
let api, browser;
try {
  await build({ root: web, configFile: false, envDir: false, logLevel: "error", build: { outDir: dist, target: "es2022" },
    plugins: rev ? [{ name: "historical-ui", enforce: "pre", load(id) {
      if (id.startsWith(`${web}/src/`) && /\.(tsx?|css)$/.test(id)) {
        return execFileSync("git", ["show", `${rev}:${path.relative(root, id)}`], { cwd: root, encoding: "utf8" });
      }
    } }] : [] });
  const { buildServer } = await import("../../../services/api/src/server.ts");
  const { withWorkspace } = await import("../../../services/api/src/store.ts");
  api = await buildServer();
  const base = await api.listen({ host: "127.0.0.1", port: 0 });
  const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(p => p && existsSync(p));
  browser = await chromium.launch({ executablePath });
  for (const name of args.length ? args : ["salary", "design", "cafe", "shop"]) {
    await withWorkspace(null, w => Object.assign(w, { mode: null, business: createBook(today), personal: createPersonalBook(today) }));
    const width = ["salary", "cafe"].includes(name) ? 390 : 1440;
    const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width === 390, locale: "ko-KR", reducedMotion: "reduce" });
    page.setDefaultTimeout(6000);
    await page.route("**/*", r => new URL(r.request().url()).origin === base ? r.continue() : r.abort());
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    try {
      if (name === "large") await (await import("./large.mjs")).large(page, base, withWorkspace, rev);
      else await journey(name, page, base, today);
      assert.deepEqual(errors, []);
    } catch (error) {
      console.error(await page.locator("body").innerText().then(s => s.slice(0, 850)));
      throw error;
    } finally { await page.close(); }
  }
} finally {
  await browser?.close();
  await api?.close();
  assert.equal(realpathSync(dir), dir);
  assert.equal(path.dirname(dir), parent);
  assert.ok(path.basename(dir).startsWith(".journeys-"));
  rmSync(dir, { recursive: true });
}

async function journey(name, page, base, today) {
  const personal = ["salary", "design"].includes(name);
  const { period } = createBook(today);
  const year = personal ? createPersonalBook(today).year : period.year;
  const month = i => String(i + (period.half - 1) * 6).padStart(2, "0");
  const files = [];
  const pdf = async (name, text) => {
    await page.setContent(`<pre style="font:18px sans-serif;line-height:1.8">${text}</pre>`);
    files.push({ name, mimeType: "application/pdf", buffer: await page.pdf() });
  };
  const csv = (name, text) => files.push({ name, mimeType: "text/csv", buffer: Buffer.from(text) });
  if (name === "salary") await pdf("급여.pdf", `${year}년 귀속 근로소득 원천징수영수증\n총급여 40,000,000\n결정세액 800,000 80,000\n기납부세액 1,000,000 100,000`);
  if (name === "design") await pdf("디자인.pdf", `거주자의 사업소득 원천징수영수증\n법인명(상호) 합성미디어\n${year} 07 20,000,000 3 600,000 60,000 660,000`);
  if (!personal) csv("매출세금계산서.csv", `작성일자,상호,공급가액,세액,합계금액,품목명\n${year}-${month(1)}-02,합성유통,5000000,500000,5500000,상품`);
  if (name === "shop" || name === "registration") csv("매입세금계산서.csv", `작성일자,상호,공급가액,세액,합계금액,품목명\n${year}-${month(1)}-03,합성포장,100000,10000,110000,상품`);
  let registration;
  if (name === "registration") {
    await pdf("사업자등록증.pdf", "사업자등록증 (일반과세자)\n등록번호 123-45-67891\n상호: 합성상점\n성명: 합성인\n사업장소재지: 합성시 예시로 1\n업태: 소매\n종목: 온라인 판매");
    registration = files.pop();
  }
  if (name === "cafe") {
    for (let i = 1; i <= 6; i++) csv(`카드${i}.csv`, `카드이용내역\n이용일,가맹점,이용금액,승인번호\n${year}-${month(i)}-01,합성문구점,11000,1000000${i}\n${year}-${month(i)}-02,합성사무용품,22000,2000000${i}`);
    for (let i = 1; i <= 3; i++) await pdf(`영수증${i}.pdf`, `신용카드 매출전표\n합성문구점\n승인번호 9000000${i}\n합계 ${i}0,000`);
  }
  let presses = 0, fields = 0;
  const click = async loc => { await loc.click(); presses++; };
  const fill = async (loc, value) => { await loc.fill(value); fields++; };
  const button = name => page.getByRole("button", { name, exact: true });
  const state = async () => (await page.request.get(`${base}/api/state`)).json();
  await page.goto(base);
  await click(page.locator(".start-card").nth(personal ? 0 : 1));
  const chooser = page.waitForEvent("filechooser");
  await click(page.locator(".upload-hero"));
  await (await chooser).setFiles(files);
  await page.locator(".report").waitFor({ timeout: 30000 });
  const book = (await state())[personal ? "personal" : "business"];
  assert.equal(book.docs.length, files.length);
  assert.equal(book.docs.filter(d => d.status === "failed").length, 0);
  if (personal) {
    assert.equal(book.pays[0].gross, name === "salary" ? 40000000 : 20000000);
    if (name === "design") { await click(button("화가·일러스트")); await click(button("아니요")); }
    if (rev === "026a8ad") {
      for (let i = 0; i < 4; i++) await click(button("없어요"));
      await click(button("아니요"));
    } else await click(page.locator("#questions").getByText("해당 없음", { exact: true }));
    if (name === "salary") { await click(button("아니요")); await click(button("아니요")); }
    await page.locator("#questions").waitFor({ state: "hidden" });
  } else {
    assert.equal(book.entries.length, name === "cafe" ? 16 : 2);
    if (name === "cafe") {
      assert.equal(book.entries.filter(e => e.dateMissing).length, 3);
      await click(page.getByRole("link", { name: "원본 확인하기" }));
      for (let i = 1; i <= 3; i++) {
        if (i === 1 || rev === "026a8ad") await click(page.locator(".rows button").filter({ hasText: "합성문구점" }).first());
        const date = page.locator("dialog [name=date]");
        await fill(date, `${year}-${month(1)}-1${i}`);
        await click(button("원본과 대조했어요"));
        await page.waitForFunction(() => !document.querySelector('dialog [name=date]')?.value);
      }
      await page.locator("dialog.sheet").waitFor({ state: "hidden" });
    }
  }
  await click(page.locator('.tabs a[href="/forms"]'));
  const values = personal ? { 이름: "합성인" } : { 사업자등록번호: "1234567891", 상호: name === "shop" ? "합성상점" : "합성카페", "대표자 이름": "합성인", "사업장 주소": "합성시 예시로 1", 업태: "소매", 종목: name === "shop" ? "온라인 판매" : "커피" };
  if (registration) {
    const choose = page.waitForEvent("filechooser");
    await click(button("사업자등록증으로 채우기"));
    await (await choose).setFiles(registration);
    await page.locator(".profile-fields").waitFor({ state: "hidden" });
    assert.equal((await state()).business.profile.name, "합성상점");
  } else for (const [key, value] of Object.entries(values)) {
    const input = page.getByLabel(key, { exact: true });
    await fill(input, value);
    if (personal || rev) {
      await click(input.locator("..").getByText("저장", { exact: true }));
      await input.waitFor({ state: "hidden" });
    }
  }
  if (!personal && !rev && !registration) {
    await click(button("적은 칸 저장"));
    await page.locator(".profile-fields").waitFor({ state: "hidden" });
  }
  if (!personal) await click(button("없어요"));
  await page.locator(".missing").waitFor({ state: "hidden" });
  const final = await state();
  const form = personal ? (name === "salary" ? "deduction" : "income-simple") : "vat";
  assert.equal(await page.getByRole("link", { name: "PDF 받기", exact: true }).getAttribute("href"), `/api/forms/${form}.pdf?book=${final.mode}&download=1`);
  if (personal) {
    assert.equal(final.personal.person.name, values.이름);
    assert.equal(final.business.entries.length, 0);
  } else {
    assert.equal(final.business.entries.filter(e => e.check).length, 0);
    assert.equal(final.personal.pays.length, 0);
    assert.equal(final.business.answers.vatPrepaid, 0);
  }
  const download = page.waitForEvent("download");
  await click(page.getByRole("link", { name: "PDF 받기", exact: true }));
  const bytes = Buffer.concat(await Array.fromAsync(await (await download).createReadStream()));
  assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
  if (!rev) assert.deepEqual([presses, fields], personal ? [8, 1] : name === "cafe" ? [11, 9] : [6, registration ? 0 : 6]);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  console.log(rev ?? "work", name, await page.locator("h1").innerText(), { presses, fields, bytes: bytes.length });
}
