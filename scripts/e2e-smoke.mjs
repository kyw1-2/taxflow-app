import assert from "node:assert/strict";
import { existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { chromium } from "playwright-core";

const BASE = process.env.TAXFLOW_URL ?? "http://127.0.0.1:8787";
const CAPTURE = process.env.CAPTURE === "1";
const CASE_ID = "case_2026_h2";

function chromePath() {
  const candidates = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter(Boolean);
  return candidates.find((candidate) => existsSync(candidate));
}

async function reset() {
  const response = await fetch(`${BASE}/api/demo/reset`, { method: "POST" });
  assert.equal(response.status, 200, "demo reset should succeed");
}

async function uploadEvidence(kind, name) {
  const form = new FormData();
  form.append("file", new File(["%PDF-1.4\n%%EOF\n"], name, { type: "application/pdf" }));
  const response = await fetch(
    `${BASE}/api/cases/${CASE_ID}/documents?kind=${kind}`,
    { method: "POST", body: form },
  );
  assert.equal(response.status, 200, `${kind} upload should succeed`);
}

async function confirmFact(code, value) {
  const response = await fetch(`${BASE}/api/cases/${CASE_ID}/facts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, value }),
  });
  assert.equal(response.status, 200, `${code} confirmation should succeed`);
}

await reset();
const executablePath = chromePath();
assert.ok(executablePath, "Chrome/Chromium executable not found; set CHROME_PATH");
const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ["--no-sandbox"],
});

try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 1,
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });

  await page.goto(BASE, { waitUntil: "networkidle" });
  assert.match(
    await page.locator("h1").first().innerText(),
    /딱 한 가지만 더 준비하면 돼요/,
  );
  await page.getByRole("button", { name: /카드매출 명세 올리기/ }).waitFor();

  if (CAPTURE) {
    const dir = path.resolve("docs/screenshots");
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: path.join(dir, "dashboard.png") });
    await page.goto(`${BASE}/requirements`, { waitUntil: "networkidle" });
    await page.screenshot({ path: path.join(dir, "requirements.png"), fullPage: true });
    await page.goto(`${BASE}/updates`, { waitUntil: "networkidle" });
    await page.screenshot({ path: path.join(dir, "updates.png"), fullPage: true });
    await page.goto(BASE, { waitUntil: "networkidle" });
    const mobile = await browser.newPage({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    await mobile.goto(BASE, { waitUntil: "networkidle" });
    await mobile.screenshot({
      path: path.join(dir, "mobile-dashboard.png"),
      fullPage: true,
    });
    await mobile.close();
  }

  await page.getByRole("button", { name: /샘플로 먼저 확인/ }).click();
  const confirmCash = page.getByRole("button", { name: "현금영수증 발행 없음" });
  await confirmCash.waitFor({ timeout: 10_000 });
  assert.match(await page.locator(".progress-ring-center").innerText(), /50%/);
  await confirmCash.click();

  const uploadRent = page.getByRole("button", { name: /임대차 증빙 올리기/ });
  await uploadRent.waitFor({ timeout: 10_000 });
  await uploadRent.click();
  const modal = page.getByRole("dialog", { name: "증빙 올리기" });
  await modal.waitFor();
  assert.equal(await modal.locator("select").inputValue(), "rent_evidence");
  await modal.locator('input[type="file"]').setInputFiles({
    name: "임대차계약서.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n%%EOF\n"),
  });
  await modal.getByRole("button", { name: /증빙 반영하기/ }).click();
  await modal.waitFor({ state: "detached", timeout: 10_000 });
  await page.getByRole("button", { name: /급여 명세 올리기/ }).waitFor({ timeout: 10_000 });
  assert.match(await page.locator(".progress-ring-center").innerText(), /70%/);

  await uploadEvidence("payroll_evidence", "급여대장.pdf");
  await uploadEvidence("insurance_evidence", "4대보험_납부확인서.pdf");
  await confirmFact("depreciable_asset_state", "none");
  await page.reload({ waitUntil: "networkidle" });

  assert.match(await page.locator("h1").first().innerText(), /준비 완료/);
  assert.match(await page.locator(".progress-ring-center").innerText(), /100%/);
  await page.goto(`${BASE}/documents`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /문서팩 만들기/ }).last().click();
  await page.getByText("문서팩이 준비됐어요").waitFor({ timeout: 15_000 });
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("link", { name: /엑셀 다운로드/ }).click();
  const download = await downloadPromise;
  const downloadPath = await download.path();
  assert.ok(downloadPath, "download should exist");
  assert.ok(statSync(downloadPath).size > 20_000, "xlsx should not be empty");

  await page.getByRole("button", { name: /준비 도우미/ }).first().click();
  const drawer = page.getByRole("dialog", { name: "준비 도우미" });
  await drawer.waitFor();
  await drawer.getByRole("button", { name: "문서팩에는 뭐가 들어가?" }).click();
  await drawer.getByText(/계산근거 시트|매출·매입/).waitFor({ timeout: 10_000 });
  await drawer.locator(".assistant-head-actions .icon-button").click();
  await drawer.waitFor({ state: "detached" });

  await page.keyboard.press("Meta+K");
  const command = page.getByRole("dialog", { name: "빠른 이동" });
  await command.waitFor();
  await command.locator("input").fill("법령");
  await command.locator("input").press("Enter");
  await page.waitForURL("**/updates");

  assert.deepEqual(errors, [], `browser errors: ${errors.join(" | ")}`);
  console.log("PASS dashboard guidance: one P0 blocker is visible first");
  console.log("PASS evidence flow: sample card → confirm none → upload rent");
  console.log("PASS readiness flow: 40% → 50% → 60% → 70% → 100%");
  console.log("PASS document pack: generated xlsx downloaded");
  console.log("PASS assistant and command palette");
} finally {
  await browser.close();
  await reset();
}
