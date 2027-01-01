// 실제 화면으로 전체 흐름을 확인한다. TAXFLOW_URL을 주지 않으면 임시 보관함으로 서버를 직접 띄운다.
// CAPTURE=1 이면 README에 쓰는 화면을 docs/screenshots에 남긴다.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import ExcelJS from "exceljs";
import { access, changes, connected, keyboard, undo, uploads } from "../apps/web/test/flows.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const SHOTS = path.join(ROOT, "docs", "screenshots");
const CAPTURE = process.env.CAPTURE === "1";
const kst = new Date(Date.now() + 9 * 3_600_000);
const year = kst.getUTCFullYear() - (kst.getUTCMonth() < 5 ? 1 : 0);
const step = (text) => console.log(`✓ ${text}`);

let base = process.env.TAXFLOW_URL;
if (base && process.env.TAXFLOW_DISPOSABLE !== "1") throw new Error("초기화가 포함된 검사입니다. 외부 URL 대신 임시 서버를 사용하세요.");
let server;
let dataDir;
if (!base) {
  dataDir = mkdtempSync(path.join(os.tmpdir(), "taxflow-smoke-"));
  // 고정 포트에 이미 켜져 있는 다른 장부에 시험 요청을 보내지 않는다.
  Object.assign(process.env, { TAXFLOW_NO_AUTOSTART: "1", TAXFLOW_DATA_DIR: dataDir, TAXFLOW_SHARED: "0", TAXFLOW_ROOT: ROOT, TAXFLOW_WEB_DIST: path.join(ROOT, "apps/web/dist") });
  const { register } = await import("tsx/esm/api");
  register();
  const { buildServer } = await import("../services/api/src/server.ts");
  server = await buildServer();
  base = await server.listen({ host: "127.0.0.1", port: 0 });
  const health = await (await fetch(`${base}/api/health`)).json();
  assert.ok(health.ok);
  assert.equal(health.version, JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).version);
  step(`격리 서버 ${health.version} · OCR ${health.ocr}`);
}

const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((file) => file && existsSync(file));
let browser;
const problems = [];

const receipt = (lines) => `<meta charset=utf8><body style="margin:0;background:#fff"><pre style="font:22px 'Apple SD Gothic Neo','Noto Sans CJK KR',sans-serif;width:520px;padding:28px;line-height:1.6;margin:0">${lines}</pre>`;
const COFFEE = receipt(`       신용카드매출전표
스타벅스 강남대로점
사업자번호 201-81-21515
대표 손정현  TEL 1522-3232
서울 강남구 강남대로 390
--------------------------------
거래일시  2026-10-14 09:12:33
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
  browser = await chromium.launch({ executablePath });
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
  const patch = (url, body) => api(url, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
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
  await page.getByText("사진·파일 고르기").waitFor();
  await upload(["커피.png", "image/png", coffee], ["세금계산서.csv", "text/csv", INVOICES]);
  let state = await api("/api/state");
  const cafe = state.business.entries.find((entry) => entry.merchant.replace(/\s/g, "").includes("스타벅스"));
  assert.ok(cafe, "영수증 사진에서 거래를 만들어야 한다");
  assert.deepEqual([cafe.supply, cafe.vat, cafe.total, cafe.date], [12727, 1273, 14000, "2026-10-14"]);
  assert.equal(state.business.entries.filter((entry) => entry.merchant.includes("한빛상사")).length, 2);
  assert.ok(state.business.entries.filter(e => e.merchant.includes("한빛상사")).every(e => e.check), "미확인 방향의 매입세액은 보류한다");
  step("사진과 표를 한 번에 올리면 거래 3건이 생긴다");
  await upload(["커피 복사본.png", "image/png", coffee]);
  await page.getByText("다시 넣지 않았어요").waitFor();
  assert.equal((await api("/api/state")).business.entries.length, state.business.entries.length);
  step("같은 파일은 두 번 셈하지 않는다");

  await upload(["금액검토.png", "image/png", mismatch]);
  await page.getByRole("link", { name: "원본 확인하기" }).click();
  const pending = (await api("/api/state")).business.entries.find((e) => e.check && e.total === 15000);
  assert.equal(pending?.total, 15000);
  await page.locator(".rows button").filter({ hasText: "15,000" }).first().click();
  await page.getByLabel("부가세 뺀 금액").fill("14000");
  await page.getByLabel("부가세 (원)").fill("1000");
  await page.getByRole("button", { name: "원본과 대조했어요" }).click();
  await page.locator("dialog.sheet").getByRole("heading", { name: /한빛상사/ }).waitFor();
  const remaining = (await api("/api/state")).business.entries.filter(e => e.check || e.use === "ask");
  await page.getByText(`${remaining.length}건 남음`, { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.locator("dialog.sheet").waitFor({ state: "hidden" });
  const corrected = (await api("/api/state")).business.entries.find((e) => e.id === pending.id);
  assert.deepEqual([corrected.check, corrected.supply, corrected.vat], [undefined, 14000, 1000]);
  step("OCR 합계 불일치를 검토하고 수정한 금액을 저장한다");

  if (server) {
    const doc = "작성일자,상호,공급가액,세액,합계금액,품목명\n2026-06-30,합성유통,80000,8000,88000,상품";
    await upload(["매입세금계산서.csv", "text/csv", doc]);
    await patch("/api/period", { year: 2026, half: 2 });
    await page.goto(`${base}/files`);
    await page.locator(".rows button").filter({ hasText: "합성유통" }).click();
    await page.getByText("매입한 재고를 가사 사용·무상 증여했나요?").click();
    await page.getByLabel("사용 유형").selectOption("rental");
    await page.getByLabel("실제 사용·증여일").fill("2026-07-01");
    await page.getByLabel("시가 · 부가세 제외").fill("100000");
    await page.getByLabel("소득세용 소비").fill("95000");
    await page.getByLabel("시가·가액 근거").fill("합성 비교거래");
    await page.getByLabel(/과세사업용으로 취득/).check();
    await page.getByLabel(/일반 과세 재고/).check();
    await page.getByRole("button", { name: "사용·증여 기록 저장" }).click();
    await page.locator("dialog [role=status]").filter({ hasText: "검토 필요" }).waitFor();
    await page.getByLabel(/렌탈 모집인인 경우/).check();
    await page.getByRole("button", { name: "사용·증여 기록 저장" }).click();
    await page.locator("dialog [role=status]").filter({ hasText: "매출세액 10,000원" }).waitFor();
    await page.goto(`${base}/forms/vat`);
    await page.locator("tr").filter({ hasText: "재고 사용·증여 포함" }).filter({ hasText: "10,000" }).waitFor();
    await page.goto(`${base}/forms/income`);
    await page.getByText(/남에게 준 95,000원도 매출에 넣었어요/).waitFor();
    const exported = new ExcelJS.Workbook();
    await exported.xlsx.load(await (await context.request.get(`${base}/api/export.xlsx`)).body());
    const row = exported.getWorksheet("재고 사용·증여").getRow(2);
    assert.deepEqual([row.getCell(1).value.toISOString().slice(0, 10), ...row.values.slice(2, 7)], ["2026-07-01", "매입세금계산서.csv", "합성 비교거래", 100000, 10000, 95000]);
    assert.match(row.getCell(8).text, /2024구합53918/);
    await patch("/api/period", { year: 2025, half: 2 });
    await page.goto(`${base}/settings`);
    await page.getByLabel("부가세 확정 전자신고일").fill("2026-02-27");
    await page.getByLabel("부가세 확정 전자신고일").blur();
    await page.getByText("정기 기한 기준으로 되돌리기").waitFor();
    assert.equal((await api("/api/state")).business.vatFilingDates["2025-2"], "2026-02-27");
    step("렌탈 사은품 계약 조건·별도 귀속일·신고일 설정과 두 세목의 서식 반영을 확인한다");
  }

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
  // 맨 위의 방법은 철에 따라 다르다(연금은 12월 31일까지). 그 방법의 조문을 연다.
  const law = page.getByRole("button", { name: /^소득세법 제\d+조/ }).first(), cited = (await law.innerText()).trim();
  const words = { "소득세법 제59조의3": "연금계좌", "소득세법 제27조": "필요경비" };
  assert.ok(words[cited], `처음 보는 근거 조문: ${cited}`);
  await law.click();
  await page.getByRole("dialog").getByRole("heading", { name: cited }).waitFor();
  await page.locator(".law-text").getByText(words[cited]).first().waitFor();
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
  await page.locator(".hero h1").filter({ hasText: "확인 전 자료 제외" }).waitFor();
  const held = (await api("/api/state")).personal.items.find(i => i.check);
  assert.ok(held);
  const rejected = await context.request.patch(`${base}/api/items/${held.id}`, { data: { confirm: true } });
  assert.equal(rejected.status(), 400);
  assert.match((await rejected.json()).message, /원본에서 확인/);
  assert.ok((await api("/api/state")).personal.items.find(i => i.id === held.id).check);
  await page.getByRole("link", { name: "원본 확인하기" }).click();
  await page.locator(".rows button").filter({ hasText: "30,000" }).click();
  assert.equal(await page.getByLabel("거래일").inputValue(), "");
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
      // 별도 세션은 공유 모드에서 빈 장부를 열게 된다. 같은 장부에서 화면 조건만 바꾼다.
      const small = await context.newPage();
      await small.setViewportSize({ width: 390, height: 844 });
      await small.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      small.on("pageerror", (error) => problems.push(error.message));
      for (const url of ["/", "/files", "/forms", "/settings", "/law", ...(mode === "business" ? ["/savings"] : [])]) {
        await small.goto(base + url);
        await small.locator("h1").first().waitFor();
        if (url === "/files") await small.locator(".rows button").first().waitFor();
        await small.evaluate(() => document.fonts.ready);
        // 1280px에서 200% 확대했을 때와 같은 640 CSS px도 확인한다.
        for (const width of [1280, 768, 640, 390]) {
          await small.setViewportSize({ width, height: 844 });
          const over = await small.evaluate(() => document.documentElement.scrollWidth - innerWidth);
          assert.ok(over <= 0, `${mode} ${url} ${width}px 가로로 ${over}px 넘친다`);
          assert.deepEqual(await small.evaluate(access), [], `${mode} ${url} ${colorScheme} ${width}px 접근성`);
        }
        if (url === "/" && colorScheme === "light" && mode === "personal") await shot("phone-personal", small);
        if (process.env.LOOK) await small.screenshot({ path: path.join(process.env.LOOK, `${mode}-${colorScheme}-${url.slice(1) || "home"}.png`) });
      }
      await small.close();
    }
  }
  step("휴대폰 폭에서 넘치는 화면이 없다");
  await connected({ page, base, api, post, upload, locked: readFileSync(path.join(ROOT, "packages/tax-core/src/__tests__/fixtures/locked-900131.xlsx")), look: async name => {
    if (process.env.LOOK) await page.screenshot({ path: path.join(process.env.LOOK, `${name}.png`), fullPage: true });
  } });
  step("현금 매출, 잠긴 엑셀, 빠진 자료, 신고서 모두 받기, 장부 옮기기, 가족 질문을 실제 서버로 확인한다");
  if (server) {
    await keyboard({ page, base });
    await undo({ page, base });
    step("거래와 원본 삭제를 되돌린다");
    await changes({ page, base });
    await uploads({ page, base });
    step("연속 저장, 파일별 진행과 실패·연결 끊김 후 재시도를 확인한다");
  }
  assert.deepEqual(problems, [], "화면 오류");
  console.log("전체 흐름 통과");
} finally {
  await browser?.close();
  await server?.close();
  if (dataDir && path.dirname(dataDir) === path.resolve(os.tmpdir()) && /^taxflow-smoke-\w{6}$/.test(path.basename(dataDir))) rmSync(dataDir, { recursive: true, force: true });
}
