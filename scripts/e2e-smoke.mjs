// 실제 화면으로 전체 흐름을 확인한다. TAXFLOW_URL을 주지 않으면 임시 보관함으로 서버를 직접 띄운다.
// CAPTURE=1 이면 README에 쓰는 화면을 docs/screenshots에 남긴다.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const ROOT = path.resolve(import.meta.dirname, "..");
const SHOTS = path.join(ROOT, "docs", "screenshots");
const CAPTURE = process.env.CAPTURE === "1";
const kst = new Date(Date.now() + 9 * 3_600_000);
const year = kst.getUTCFullYear() - (kst.getUTCMonth() < 5 ? 1 : 0);
const step = (text) => console.log(`✓ ${text}`);

let base = process.env.TAXFLOW_URL;
let server;
let dataDir;
if (!base) {
  dataDir = mkdtempSync(path.join(os.tmpdir(), "taxflow-smoke-"));
  base = "http://127.0.0.1:8797";
  server = spawn(path.join(ROOT, "node_modules/.bin/tsx"), ["src/server.ts"], {
    cwd: path.join(ROOT, "services/api"),
    env: { ...process.env, PORT: "8797", TAXFLOW_DATA_DIR: dataDir },
    stdio: ["ignore", "ignore", "inherit"],
  });
  for (let tries = 0; ; tries += 1) {
    if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) break;
    assert.ok(tries < 80, "서버가 켜지지 않았어요");
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((file) => file && existsSync(file));
const browser = await chromium.launch({ executablePath });
const problems = [];

const receipt = (lines) => `<meta charset=utf8><body style="margin:0;background:#fff"><pre style="font:22px 'Apple SD Gothic Neo','Noto Sans CJK KR',sans-serif;width:520px;padding:28px;line-height:1.6;margin:0">${lines}</pre>`;
const COFFEE = receipt(`       신용카드매출전표
스타벅스 강남대로점
사업자번호 201-81-21515
대표 손정현  TEL 1522-3232
서울 강남구 강남대로 390
--------------------------------
거래일시  ${year}-10-14 09:12:33
카드번호  5389-20**-****-1234
승인번호  30219844
--------------------------------
공급가액              12,727
부가세                 1,273
합계                  14,000`);
const INVOICES = ["작성일자,승인번호,공급자사업자등록번호,상호,공급받는자사업자등록번호,상호,합계금액,공급가액,세액,품목명",
  `${year}-09-03,20260903-1,120-81-47521,(주)한빛상사,123-45-67890,모퉁이커피,1100000,1000000,100000,원두`,
  `${year}-10-07,20261007-1,120-81-47521,(주)한빛상사,123-45-67890,모퉁이커피,550000,500000,50000,시럽`].join("\n");
const HOMETAX = `<meta charset=utf8><body style="font:14px 'Apple SD Gothic Neo','Noto Sans CJK KR',sans-serif"><h2>${year}년 귀속 소득·세액공제증명서류 : 기본내역 [보장성보험]</h2>
<p>종류 : 보장성보험</p><table><tr><td>보험료 납입금액 합계</td></tr><tr><td>인별합계금액 1,180,000</td></tr></table></body>`;
const PAYSLIP = `<meta charset=utf8><body style="font:15px 'Apple SD Gothic Neo','Noto Sans CJK KR',sans-serif"><h2>${year}년 11월 급여명세서</h2>
<p>회사명 (주)예시상사</p><table cellspacing=12><tr><td>기본급</td><td>3,500,000</td><td>국민연금</td><td>157,500</td></tr><tr><td>식대</td><td>200,000</td><td>건강보험</td><td>124,070</td></tr>
<tr><td></td><td></td><td>고용보험</td><td>31,500</td></tr><tr><td></td><td></td><td>소득세</td><td>112,340</td></tr><tr><td>지급합계</td><td>3,700,000</td><td>공제합계</td><td>436,644</td></tr></table></body>`;

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: "ko-KR", acceptDownloads: true });
  context.setDefaultTimeout(8_000);
  const page = await context.newPage();
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => message.type() === "error" && !message.text().includes("409") && problems.push(message.text()));

  // 시험용 자료는 브라우저로 그려서 만든다.
  const paper = await context.newPage();
  await paper.setContent(COFFEE);
  const coffee = await paper.locator("pre").screenshot();
  await paper.setContent(HOMETAX);
  const hometax = await paper.pdf();
  await paper.setContent(PAYSLIP);
  const payslip = await paper.pdf();
  await paper.setContent(COFFEE.replace("14,000", "15,000").replace("30219844", "52348976"));
  const mismatch = await paper.locator("pre").screenshot();
  await paper.setContent(receipt(`거주자의 사업소득 원천징수영수증
법인명(상호) 예시미디어
${year} 07 20,000,000 3 600,000 60,000 660,000`));
  const freelance = await paper.pdf();
  await paper.setContent(receipt("신용카드 매출전표\n다이소\n합계 30,000"));
  const undated = await paper.pdf();
  await paper.close();

  const api = (url, init) => page.evaluate(async ([target, options]) => (await fetch(target, options)).json(), [url, init]);
  const post = (url, body) => api(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const shot = async (name, target = page) => {
    if (!CAPTURE) return;
    mkdirSync(SHOTS, { recursive: true });
    await target.waitForTimeout(500);
    await target.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  };
  const upload = async (...files) => {
    if (await page.locator(".report").count()) await page.getByRole("button", { name: "결과 닫기" }).click();
    await page.getByTestId("file-input").setInputFiles(files.map(([name, mimeType, buffer]) => ({ name, mimeType, buffer: Buffer.from(buffer) })));
    await page.locator(".report").waitFor({ timeout: 60_000 });
  };

  await page.goto(base);
  await page.getByRole("button", { name: /사업해요/ }).waitFor();
  step("처음 화면이 누구의 세금인지 묻는다");

  // ── 사업자: 올리면 끝
  await page.getByRole("button", { name: /사업해요/ }).click();
  await page.getByText("영수증을 찍거나 고르세요").waitFor();
  await upload(["커피.png", "image/png", coffee], ["세금계산서.csv", "text/csv", INVOICES]);
  let state = await api("/api/state");
  const cafe = state.business.entries.find((entry) => entry.merchant.replace(/\s/g, "").includes("스타벅스"));
  assert.ok(cafe, "영수증 사진에서 거래를 만들어야 한다");
  assert.deepEqual([cafe.supply, cafe.vat, cafe.total, cafe.date], [12727, 1273, 14000, `${year}-10-14`]);
  assert.equal(state.business.entries.filter((entry) => entry.merchant.includes("한빛상사")).length, 2);
  step("사진과 표를 한 번에 올리면 거래 3건이 생긴다");
  await upload(["커피 복사본.png", "image/png", coffee]);
  await page.getByText("한 번만 셈했어요").waitFor();
  assert.equal((await api("/api/state")).business.entries.length, state.business.entries.length);
  step("같은 파일은 두 번 셈하지 않는다");

  await upload(["금액검토.png", "image/png", mismatch]);
  await page.getByRole("link", { name: "원본 확인하기" }).click();
  const pending = (await api("/api/state")).business.entries.find((e) => e.check);
  assert.equal(pending?.total, 15000);
  await page.locator(".rows button").filter({ hasText: "15,000" }).first().click();
  await page.getByLabel("공급가액 등 (원)").fill("14000");
  await page.getByLabel("부가세 (원)").fill("1000");
  await page.getByRole("button", { name: "원본과 대조했어요" }).click();
  await page.locator("dialog").waitFor({ state: "hidden" });
  const corrected = (await api("/api/state")).business.entries.find((e) => e.id === pending.id);
  assert.deepEqual([corrected.check, corrected.supply, corrected.vat], [undefined, 14000, 1000]);
  step("OCR 합계 불일치를 검토하고 수정한 금액을 저장한다");

  // ── 사업자 예시: 숫자·질문·절세·신고서
  assert.match((await post("/api/demo", { mode: "business" })).message ?? "", /내 자료/, "내 자료를 예시로 덮으면 안 된다");
  await post("/api/clear", { mode: "business" });
  await post("/api/demo", { mode: "business" });
  await page.goto(base);
  await page.locator(".hero h1").waitFor();
  await shot("business");
  await page.getByRole("button", { name: "일반 승용차" }).click();
  await page.waitForFunction(() => !document.querySelector(".question-main h2")?.textContent.includes("어떤 차"));
  step("질문에 한 번 누르면 다음 질문으로 넘어간다");
  await page.goto(`${base}/savings`);
  await page.getByRole("button", { name: "소득세법 제59조의3" }).click();
  await page.locator(".law-text").getByText("연금계좌").first().waitFor();
  await page.keyboard.press("Escape");
  step("절세 방법에서 법 조문 원문이 열린다");
  await page.goto(`${base}/files`);
  await page.getByRole("button", { name: "공제 안 됨", exact: true }).click();
  await page.locator(".rows button").first().click();
  await page.getByText("무엇에 쓴 돈인가요").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "전체", exact: true }).click();

  const checkForms = async (ids) => {
    for (const id of ids) {
      await page.goto(`${base}/forms/${id}`);
      await page.locator(".lines tbody tr").first().waitFor();
      const bytes = await page.evaluate(async (url) => { const r = await fetch(url); return [r.status, [...new Uint8Array(await r.arrayBuffer())].length, r.headers.get("content-type")]; }, `/api/forms/${id}.pdf`);
      assert.equal(bytes[0], 200, `${id} 서식`);
      assert.match(bytes[2], /pdf/);
      assert.ok(bytes[1] > 30_000, `${id} 서식 크기 ${bytes[1]}`);
    }
  };
  await checkForms(["vat", "card-slips", "sales-invoices", "purchase-invoices", "ledger", "income"]);
  step("사업자 공식 서식 6종을 채워서 만든다");
  await page.goto(`${base}/forms/vat`);
  await page.waitForTimeout(CAPTURE ? 2500 : 0);
  await shot("form");
  const [pdf] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "PDF 받기" }).click()]);
  assert.match(pdf.suggestedFilename(), /부가가치세.*\.pdf$/);
  const [excel] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: /엑셀로 받기/ }).click()]);
  assert.equal(readFileSync(await excel.path()).subarray(0, 2).toString(), "PK");
  step(`PDF(${pdf.suggestedFilename()})와 엑셀(${excel.suggestedFilename()})을 받는다`);

  // ── 개인: 따로 된 장부
  await page.goto(base);
  await page.getByRole("group", { name: "누구의 세금인가요" }).getByRole("button", { name: "개인" }).click();
  await page.getByText(/급여명세서|간소화/).first().waitFor();
  state = await api("/api/state");
  assert.equal(state.personal.items.length + state.personal.pays.length, 0, "사업자 자료가 개인으로 넘어오면 안 된다");
  await upload(["급여.pdf", "application/pdf", payslip], ["간소화.pdf", "application/pdf", hometax]);
  state = await api("/api/state");
  assert.equal(state.personal.pays[0]?.gross, 3_700_000);
  assert.deepEqual([state.personal.pays[0]?.date, state.personal.pays[0]?.tax], [`${year}-11-01`, 112340]);
  assert.equal(state.personal.items.find((item) => item.category === "insurance")?.amount, 1_180_000);
  assert.equal(state.business.demo, true, "개인에 올려도 사업자 장부는 그대로다");
  step("개인은 급여명세서와 간소화 PDF만 올리면 된다");
  await upload(["날짜확인.pdf", "application/pdf", undated]);
  await page.getByRole("link", { name: "원본 확인하기" }).click();
  await page.locator(".rows button").filter({ hasText: "30,000" }).click();
  await page.getByLabel("거래일").fill(`${year}-03-15`);
  await page.getByRole("button", { name: "원본과 대조했어요" }).click();
  await page.locator("dialog").waitFor({ state: "hidden" });
  assert.ok((await api("/api/state")).personal.items.some((i) => !i.check && i.date === `${year}-03-15`));
  await upload(["프리랜서.pdf", "application/pdf", freelance]);
  assert.ok((await api("/api/state")).personal.pays.some((p) => p.kind === "freelance" && p.tax === 600_000));
  await checkForms(["income-simple"]);
  step("개인 원본 확인과 근로·사업소득 합산 서식을 점검한다");
  await post("/api/clear", { mode: "personal" });
  await post("/api/demo", { mode: "personal" });
  await page.goto(base);
  await page.locator(".hero h1").waitFor();
  await checkForms(["deduction"]);
  await page.goto(base);
  await page.getByText("소득세 계산 내역").click();
  await page.getByText("결정세액", { exact: true }).waitFor();
  for (const [width, height] of [[320, 640], [430, 920], [768, 1024], [1024, 768]]) {
    await page.setViewportSize({ width, height });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px 계산 내역 넘침`);
  }
  step("개인 소득·세액공제신고서를 채워서 만든다");

  // ── 휴대폰·어두운 화면
  for (const mode of ["personal", "business"]) {
    await post("/api/mode", { mode });
    for (const colorScheme of ["light", "dark"]) {
      const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme, storageState: await context.storageState() });
      phone.setDefaultTimeout(8_000);
      const small = await phone.newPage();
      small.on("pageerror", (error) => problems.push(error.message));
      for (const url of ["/", "/files", "/forms", "/settings", "/law", ...(mode === "business" ? ["/savings"] : [])]) {
        await small.goto(base + url);
        await small.locator("h1").first().waitFor();
        const over = await small.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert.ok(over <= 0, `${mode} ${url} 가로로 ${over}px 넘친다`);
        if (url === "/" && colorScheme === "light" && mode === "personal") await shot("phone-personal", small);
        if (process.env.LOOK) await small.screenshot({ path: path.join(process.env.LOOK, `${mode}-${colorScheme}-${url.slice(1) || "home"}.png`) });
      }
      await phone.close();
    }
  }
  step("휴대폰 폭에서 넘치는 화면이 없다");
  assert.deepEqual(problems, [], "화면 오류");
  console.log("전체 흐름 통과");
} finally {
  await browser.close();
  server?.kill();
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
}
