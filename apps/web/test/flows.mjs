import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import JSZip from "jszip";

/** 되돌려도 변경 이력은 쌓인다. 나머지 장부만 견준다. */
const books = state => {
  const copy = structuredClone(state);
  for (const book of [copy.business, copy.personal]) {
    if (book?.workflow) delete book.workflow.audit;
    if (book?.workflow && Object.keys(book.workflow).length < 2) delete book.workflow;
  }
  return copy;
};

export async function transfer({ page, base, state, seed, api, look }) {
  state.personal.person.name = "합성인";
  await seed();
  await page.goto(`${base}/settings`);
  const switcher = page.getByRole("group", { name: "누구의 세금인가요" });
  const back = page.getByRole("button", { name: "되돌리기", exact: true });
  const settings = async name => {
    await page.getByRole("heading", { name: `${name} 설정` }).waitFor();
    assert.equal(await switcher.getByRole("button", { pressed: true }).textContent(), name);
    assert.equal(await page.getByRole("link", { name: "절세", exact: true }).isVisible(), name === "사업자");
  };
  await look("transfer");
  for (const [mode, name, other, otherName, label, value] of [
    ["business", "사업자", "personal", "개인", "상호", state.business.profile.name],
    ["personal", "개인", "business", "사업자", "이름", state.personal.person.name],
  ]) {
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "백업 받기" }).click()]);
    assert.match(download.suggestedFilename(), new RegExp(`${name} 장부.*\\.zip$`));
    const buffer = await readFile(await download.path());
    await api("/api/clear", { mode });
    await switcher.getByRole("button", { name: otherName }).click();
    await settings(otherName);
    const before = await api("/api/state");
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "백업 검사하기" }).click()]);
    await chooser.setFiles({ name: "backup.zip", mimeType: "application/zip", buffer });
    await page.getByRole("button", { name: "검사한 백업으로 교체 확인" }).click();
    await settings(name);
    assert.equal(await page.getByLabel(label, { exact: true }).inputValue(), value);
    assert.deepEqual(books(await api("/api/state"))[other], books(before)[other]);
    await back.click();
    await settings(otherName);
    assert.deepEqual(books(await api("/api/state")), books(before));
  }
}

export async function home({ page, base, state, seed, api, look }) {
  await seed();
  await page.goto(base);
  await page.locator(".hero").waitFor();
  await look("business-home");
  const due = page.getByRole("link", { name: /부가세 신고 마감/ });
  const download = page.waitForEvent("download");
  await due.click();
  const file = await download;
  assert.match(file.suggestedFilename(), /\.ics$/);
  const data = await Array.fromAsync(await file.createReadStream());
  const calendar = Buffer.concat(data).toString();
  assert.match(calendar, /BEGIN:VCALENDAR\r\n/);
  assert.ok(calendar.includes(`DTSTART;VALUE=DATE:${file.suggestedFilename().slice(0, 10).replaceAll("-", "")}`));
  assert.match(calendar, /SUMMARY:부가세 신고 마감\r\nBEGIN:VALARM\r\n/);
  assert.deepEqual(calendar.match(/TRIGGER:.*(?=\r\n)/g), ["TRIGGER:-P6DT15H", "TRIGGER:-PT15H"]);
  assert.match(calendar, /END:VALARM\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n$/);
  await api("/api/mode", { mode: "personal" });
  await page.reload();
  await page.getByText("소득세 계산 내역").click();
  await page.getByText("결정세액", { exact: true }).waitFor();
  await look("personal-home");
  const year = state.personal.year - 1;
  await page.getByLabel("소득 연도").selectOption(String(year));
  await page.locator(".hero-wait").waitFor();
  assert.equal((await api("/api/state")).personal.year, year);
  assert.equal(await page.getByLabel("소득 연도").inputValue(), String(year));
}

export async function taxpayer({ page, base, state, seed, api, look }) {
  state.business.answers.vatPrepaid = 54321;
  await seed();
  await page.goto(`${base}/settings`);
  const type = page.getByRole("combobox", { name: "과세유형", exact: true });
  const half = page.getByLabel("부가세 기간");
  const prepaid = page.getByLabel(/미리 낸 부가세/);
  await page.getByText(/제목 바로 아래 괄호/).waitFor();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "사업자등록증 올리기" }).click()]);
  await chooser.setFiles([]);
  for (const [value, title] of [["simplified", "간이과세자 부가세 신고서"], ["exempt", "사업장현황신고서"], ["general", "부가세는 반기별로"]]) {
    await type.selectOption(value);
    await page.getByText(new RegExp(title)).waitFor();
    assert.equal((await api("/api/state")).business.profile.taxpayer, value);
    assert.equal(await half.isVisible(), value === "general");
    assert.equal(await prepaid.isVisible(), value === "general");
    assert.equal(await page.getByText(/아직 없어요/).count(), 0);
    if (value === "exempt") await look("exempt-settings", type);
  }
  assert.equal(await prepaid.inputValue(), "54,321");
  const vehicle = page.getByRole("combobox", { name: "업무에 쓰는 차", exact: true });
  await vehicle.selectOption("deductible");
  await page.locator(".choice-text").filter({ hasText: "9인승 이상" }).waitFor({ state: "attached" });
  await look("vehicle", vehicle);
}

export async function deductions({ page, base, state, seed, look }) {
  const { createDemoBook } = await import("@taxflow/tax-core");
  state.business = createDemoBook("2025-12-31");
  state.business.answers.consumerFacing = null;
  const filter = name => page.getByRole("button", { name, exact: true });
  const rows = page.locator(".month .rows");
  for (const [type, stale] of [["simplified", "deduct"], ["exempt", "blocked"], ["general", "deduct"]]) {
    state.business.profile.taxpayer = type;
    // 업종이 분명하면 묻지 않으므로 도매가 섞인 가게로 본다.
    if (type === "general") Object.assign(state.business.profile, { industryCode: "", bizType: "도매 및 소매업", bizItem: "의류" });
    await seed();
    await page.goto(`${base}/files?show=${stale}`);
    await rows.first().waitFor();
    const general = type === "general";
    assert.equal(await filter("부가세 공제").isVisible(), general);
    assert.equal(await filter("공제 안 됨").isVisible(), general);
    assert.equal(await filter(general ? "부가세 공제" : "전체").getAttribute("aria-pressed"), "true");
    assert.equal(await rows.getByText(/^공제 (안 됨|[\d,]+원)$/).count() > 0, general);
    if (!general) {
      assert.ok(await rows.getByText("카드 매출").count());
      await filter("쓴 돈").click();
      await page.getByRole("button", { name: "쓴 돈", pressed: true }).waitFor();
      assert.equal(await rows.getByText("카드 매출").count(), 0);
    }
    await rows.getByText("가온빌딩").first().click();
    const sheet = page.getByRole("dialog");
    await sheet.getByRole("button", { name: "업무용" }).waitFor();
    assert.equal(await sheet.locator(".vat-line").isVisible(), general);
    await page.keyboard.press("Escape");
    await page.goto(`${base}/savings?open=review`);
    await page.locator("#review .saving-body").waitFor();
    const body = await page.locator("#review .saving-body").innerText();
    assert.match(body, /소득세/);
    assert.equal(/부가세|부가가치세법/.test(body), general);
    if (type === "simplified") await look("simple-savings");
    await filter("남은 질문에 답하기").click();
    await page.locator("#questions").waitFor();
    assert.equal(await page.getByText("카드 매출 공제 대상인가요?").isVisible(), general);
    if (!general) assert.doesNotMatch(await page.locator("#questions").innerText(), /부가세|카드 매출 공제/);
  }
}

export async function remaining({ page, base, state, seed }) {
  const { createPersonalBook, createDemoBook, materialPeriod } = await import("@taxflow/tax-core");
  state.mode = "personal";
  state.personal = createPersonalBook("2026-02-01");
  state.personal.answers.job = "freelancer";
  await seed();
  await page.goto(`${base}/forms`);
  assert.equal(await page.locator(".form-tabs").count(), 0);
  await page.getByRole("link", { name: "남은 질문에 답하기" }).press("Enter");
  await page.locator("#question-title:focus").waitFor();
  state.mode = "business";
  const book = state.business = createDemoBook("2025-12-31");
  book.entries = book.entries.filter(row => row.use !== "ask");
  book.answers.vatPrepaid = 0;
  book.profile.industryCode = "552303";
  book.docs[0].status = "failed";
  await seed();
  await page.goto(`${base}/forms/vat`);
  await page.getByRole("link", { name: "파일 확인 1개" }).press("Enter");
  await page.locator(".docs button:focus").waitFor();
  book.docs[0].status = "done";
  // 도매가 섞인 업종은 카드 매출 공제를 저절로 넣지 않고 확인할 점으로 남긴다.
  book.profile.bizItem = "커피 도매";
  book.answers.consumerFacing = null;
  // 있으면 받는 자료(배달앱, 간소화 PDF, 월급)는 '해당 없음'으로 둔다.
  book.materialSkips = { [materialPeriod(book)]: ["apps", "bundle", "wages"] };
  await seed();
  await page.goto(`${base}/forms/vat`);
  await page.getByRole("button", { name: "계산에서 확인할 점" }).press("Space");
  await page.locator(".form-side .notes:focus").waitFor();
  book.answers.consumerFacing = false;
  await seed();
  await page.reload();
  await page.getByText(/홈택스 금액을 대조/).waitFor();
  assert.equal(await page.locator(".remaining").count(), 0);
  const last = await page.locator(".form-tabs a").last().getAttribute("href");
  await page.goto(base + last);
  await page.waitForFunction(() => {
    const rect = document.querySelector('.form-tabs [aria-current="page"]')?.getBoundingClientRect();
    return rect && rect.left >= 0 && rect.right <= innerWidth;
  });
}

export async function profile({ page, base, state, seed, look }) {
  Object.assign(state.business.profile, { name: "", owner: "", address: "", bizNo: "", industryCode: "552303" });
  await seed();
  const patches = [];
  page.on("request", req => {
    if (req.url() === `${base}/api/profile`) patches.push(req.postDataJSON());
  });
  await page.goto(`${base}/forms/vat`);
  const number = page.getByLabel("사업자등록번호", { exact: true });
  const name = page.getByLabel("상호", { exact: true });
  await page.getByRole("button", { name: "필수 빈칸 4개" }).click();
  assert.ok(await number.evaluate(input => document.activeElement === input));
  await name.fill("합성 가게 ");
  await number.fill("123");
  await page.getByLabel("대표자 이름").fill("합성인");
  await look("profile", name);
  await number.press("Enter");
  await page.getByText(/사업자등록번호가 맞지 않아요/).waitFor();
  assert.equal(await name.inputValue(), "합성 가게 ");
  await number.fill("");
  await page.getByText("적은 칸 저장").click();
  await name.waitFor({ state: "hidden" });
  assert.deepEqual(patches, [{ name: "합성 가게", owner: "합성인", bizNo: "123" }, { name: "합성 가게", owner: "합성인" }]);
  assert.equal(await page.locator(".profile-fields input").count(), 2);
}

export async function excel({ page, base, state, seed }) {
  const { default: ExcelJS } = await import("exceljs");
  const { business, personal } = state;
  const date = `${business.period.year}-01-03`;
  const entry = { ...business.entries[0], date, docIds: [], manual: true, merchant: "직접 적은 합성 거래" };
  business.entries = [entry, { ...entry, id: "file", manual: undefined, docIds: [business.docs[0].id] },
    { ...entry, id: "pending", check: "날짜 확인", dateMissing: true }];
  business.docs[0].name = "=합성자료.csv";
  personal.items.push({ id: "manual", date: `${personal.year}-12-31`, docIds: [], source: "manual", name: "합성 공제",
    category: "glasses", amount: 10000, pay: null, reason: "" });
  for (const mode of ["business", "personal"]) {
    state.mode = mode;
    await seed();
    const file = await page.request.get(`${base}/api/export.xlsx`);
    assert.ok(file.ok());
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await file.body());
    const summary = wb.worksheets[0];
    assert.equal(summary.name, "요약");
    assert.equal(summary.getCell("A2").text, mode === "business" ? "사업자" : "개인");
    assert.ok(summary.getCell("F3").value instanceof Date);
    for (const sheet of wb.worksheets) {
      assert.equal(sheet.views[0].state, "frozen");
      assert.equal(sheet.views[0].ySplit, 1);
      assert.equal(sheet.autoFilter, `A1:${sheet.getCell(sheet.rowCount, sheet.columnCount).address}`);
      assert.equal(sheet.pageSetup.fitToPage, true);
      assert.equal(sheet.pageSetup.fitToWidth, 1);
      assert.equal(sheet.pageSetup.fitToHeight, 0);
      assert.equal(sheet.pageSetup.printTitlesRow, "1:1");
    }
    if (mode === "business") {
      const ledger = wb.getWorksheet("장부");
      assert.equal(ledger.getCell("A2").value.toISOString().slice(0, 10), date);
      assert.equal(ledger.getCell("I2").value, entry.total);
      assert.match(ledger.getCell("L2").text, /직접 입력.*원본 없음/);
      assert.equal(ledger.getCell("L3").value, "=합성자료.csv");
      assert.match(JSON.stringify(summary.getSheetValues()), /원본 확인 전 제외/);
      assert.equal(wb.getWorksheet("원본 확인 전 제외").getCell("A2").text, "날짜 미상");
      assert.equal(wb.getWorksheet("공제 자료"), undefined);
    } else {
      assert.equal(wb.getWorksheet("장부"), undefined);
      assert.ok(wb.getWorksheet("받은 돈").getCell("A2").value instanceof Date);
      const items = wb.getWorksheet("공제 자료");
      assert.match(items.lastRow.getCell(7).text, /직접 입력.*원본 없음/);
      assert.equal(items.lastRow.getCell(4).value, 10000);
    }
  }
}

export async function downloads({ page, base, state, seed, look }) {
  for (const mode of ["business", "personal"]) {
    state.mode = mode;
    await seed();
    await page.goto(`${base}/forms`);
    const group = page.getByRole("group", { name: "지금 장부 내려받기" });
    await group.waitFor();
    const period = mode === "business" ? state.business.period.year+"-"+state.business.period.half : String(state.personal.year);
    assert.deepEqual(await group.locator("a").evaluateAll(links => links.map(a => a.getAttribute("href"))),
      [...(mode === "business" ? [`/api/forms.pdf?download=1&book=business&period=${period}`] : []), `/api/export.xlsx?book=${mode}&period=${period}`, `/api/bundle.zip?book=${mode}&period=${period}`]);
    // 신고서가 하나면 ‘PDF 받기’와 같은 파일이라 두 번 보이지 않는다.
    await page.getByRole("link", { name: "PDF 받기" }).waitFor();
    await look(`downloads-${mode}`, group);
    const [bundle] = await Promise.all([page.waitForEvent("download"), group.getByRole("link", { name: /세무사용 묶음/ }).click()]);
    assert.match(bundle.suggestedFilename(), /\.zip$/);
    const zip = await JSZip.loadAsync(await readFile(await bundle.path()));
    assert.equal(zip.file(/\.xlsx$/).length, 1);
    assert.equal(zip.file(/신고서 모두\.pdf$/).length, 1);
    const [excel] = await Promise.all([page.waitForEvent("download"), group.getByRole("link", { name: /장부·계산 엑셀/ }).click()]);
    assert.match(excel.suggestedFilename(), /\.xlsx$/);
  }
}

export async function printValues({ page, base, state, seed }) {
  const { PDFDocument } = await import("pdf-lib");
  await page.addInitScript(() => { window.print = () => { window.printedTable = true; }; });
  for (const mode of ["business", "personal"]) {
    state.mode = mode;
    await seed();
    await page.emulateMedia({ media: "screen", colorScheme: "dark" });
    await page.goto(`${base}/forms`);
    await page.getByRole("button", { name: "표 인쇄" }).click();
    assert.ok(await page.evaluate(() => window.printedTable));
    const numbers = await page.locator(".lines .copy").allTextContents();
    assert.ok(numbers.length);
    await page.emulateMedia({ media: "print" });
    assert.equal(await page.locator(".top:visible, .form-paper:visible, .missing:visible, a:visible, svg:visible, .copy-guide:visible").count(), 0);
    assert.deepEqual(await page.locator(".lines .copy:visible").allTextContents(), numbers);
    assert.equal(await page.locator(".lines thead").evaluate(el => getComputedStyle(el).display), "table-header-group");
    assert.equal(await page.locator(".lines tbody tr").first().evaluate(el => getComputedStyle(el).breakInside), "avoid");
    await page.locator(".print-period").filter({ hasText: /예시 자료/ }).waitFor();
    const pdf = await PDFDocument.load(await page.pdf({ format: "A4", margin: { top: "12mm", bottom: "12mm", left: "12mm", right: "12mm" } }));
    assert.equal(pdf.getPageCount(), 1);
  }
}

export async function copyForms({ page, base, seed, look }) {
  await seed();
  // 컴퓨터의 클립보드는 읽거나 덮어쓰지 않는다.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async text => { window.copied = text; } } });
  });
  await page.goto(`${base}/forms/vat`);
  const [pdf] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "모두 받기" }).click()]);
  assert.match(pdf.suggestedFilename(), /신고서 모두\.pdf$/);
  assert.equal((await readFile(await pdf.path())).subarray(0, 5).toString(), "%PDF-");
  const buttons = page.locator(".lines .copy");
  const first = buttons.first();
  const value = await first.textContent();
  await first.click();
  await page.locator(".copy:focus[aria-current=step]").waitFor();
  assert.equal(await page.evaluate(() => window.copied), value.replaceAll(",", ""));
  assert.equal(await buttons.nth(1).getAttribute("aria-current"), "step");
  await page.keyboard.press("Enter");
  await page.locator(".lines .lucide-check").nth(1).waitFor();
  await page.reload();
  await page.locator(".lines .lucide-check").nth(1).waitFor();
  assert.ok(await page.locator(".lines i").first().isVisible());
  await look("copy", buttons.nth(2));
  await page.getByText("표시 지우기").click();
  assert.equal(await page.locator(".lines .lucide-check").count(), 0);
}

export async function cash({ page, base, state, today, seed, api, look }) {
  const { createBook, periodRange } = await import("@taxflow/tax-core");
  const sent = [];
  state.business = createBook(today);
  await seed();
  page.on("request", req => {
    if (req.url() === `${base}/api/entries`) sent.push(req.postDataJSON());
  });
  await page.goto(base);
  await page.getByText("거래 직접 적기").click();
  const amount = page.locator("[name=total]:focus");
  await amount.fill("18000");
  await look("cash");
  await amount.press("Enter");
  await page.getByText(/총 1건/).waitFor();
  assert.equal(await amount.inputValue(), "");
  // 신고 기한 전이면 끝난 기간의 마지막 날로 시작한다.
  const { end, due } = periodRange(state.business.period), first = end < today && today <= due ? end : today;
  assert.deepEqual(sent, [{ direction: "sale", date: first, total: 18000, evidence: "etc", merchant: "" }]);
  await amount.fill("26000");
  await page.getByLabel("거래처 (선택)").fill("합성상사");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await page.getByText(/총 2건/).waitFor();
  assert.equal(sent[1].merchant, "합성상사");
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "자료", exact: true }).click();
  await page.locator(".rows").getByText("현금 매출").click();
  const sheet = page.getByRole("dialog");
  assert.equal(await sheet.locator("aside:visible").count(), 0);
  await look("cash-detail");
  await sheet.getByText("직접 적은 값 고치기").click();
  const merchant = sheet.getByLabel("거래처", { exact: true });
  await merchant.fill("합성 매장");
  await merchant.press("Enter");
  await sheet.getByRole("heading", { name: "합성 매장" }).waitFor();
  const edited = (await api("/api/state")).business.entries;
  assert.equal(edited.find(e => e.total === 18000).merchant, "합성 매장");
  await sheet.getByRole("button", { name: "이 거래 지우기" }).click();
  const back = page.getByRole("button", { name: "되돌리기", exact: true });
  await back.waitFor();
  assert.equal((await api("/api/state")).business.entries.length, 1);
  assert.equal(await page.locator(".rows").getByText("합성 매장").count(), 0);
  await back.click();
  await page.locator(".rows").getByText("합성 매장").waitFor();
  assert.deepEqual((await api("/api/state")).business.entries, edited);
  await page.goto(base);
  await page.locator(".hero").waitFor();
  await api("/api/mode", { mode: "personal" });
  await page.goto(`${base}/files`);
  await page.getByText("금액 직접 적기").waitFor();
  assert.equal(await page.getByText("거래 직접 적기").count(), 0);
}

export async function overlap({ page, base, seed, today, api, look }) {
  await seed();
  await api("/api/clear", { mode: "business" });
  await page.goto(`${base}/files`);
  const sales = `카드매출내역\n승인일,가맹점,공급가액,부가세,합계,승인번호\n${today},손님,50000,5000,55000,12345678\n`;
  await page.getByTestId("file-input").setInputFiles({ name: "매출.csv", mimeType: "text/csv", buffer: Buffer.from(sales) });
  await page.locator(".report .good").waitFor();
  await page.getByText("거래 직접 적기").click();
  const sheet = page.getByRole("dialog");
  await sheet.getByLabel("증빙").selectOption("card");
  await sheet.getByLabel("거래처 (선택)").fill("합성 거래");
  await sheet.getByLabel("거래일").fill(today);
  await sheet.locator("[name=total]").fill("110000");
  await sheet.getByRole("button", { name: "저장" }).click();
  await sheet.getByText(/겹칠 수 있는 1건은 계산에서 뺐어요/).waitFor();
  await look("overlap-saved");
  await sheet.getByRole("button", { name: "닫기" }).click();
  const before = (await api("/api/state")).business.entries;
  assert.ok(before.find(e => e.manual).check);
  await page.goto(`${base}/forms/vat`);
  await page.getByRole("link", { name: /아직 계산에 안 넣은 거래 1건/ }).waitFor();
  await page.goto(base);
  await page.getByRole("link", { name: /거래 확인 1건/ }).click();
  const row = page.locator(".rows button").filter({ hasText: "중복 확인" });
  await row.click();
  await sheet.getByText(/카드 매출.*110,000원은 계산에서 뺐어요/).waitFor();
  assert.equal(await sheet.locator("aside:visible").count(), 0);
  await look("overlap");
  await sheet.getByRole("button", { name: /같은 거래예요/ }).click();
  const undo = page.getByRole("button", { name: "되돌리기", exact: true });
  await undo.waitFor();
  assert.deepEqual((await api("/api/state")).business.entries, before.filter(e => !e.manual));
  await undo.click();
  await row.click();
  await sheet.getByRole("button", { name: /따로 판 돈이에요/ }).click();
  await row.waitFor({ state: "hidden" });
  const { business } = await api("/api/state");
  assert.equal(business.entries.find(e => e.manual).check, undefined);
  assert.deepEqual(business.entries.map(e => e.total), [55000, 110000]);
}

export async function sales({ page, base, state, today, seed, api, look }) {
  const { createBook, calculateIncome, calculateVat } = await import("@taxflow/tax-core");
  const month = `${Number(today.slice(0,4))-1}-09`;
  const csv = (name, text) => ({ name: `${name}.csv`, mimeType: "text/csv", buffer: Buffer.from(text) });
  const files = [
    csv("홈택스 카드", `승인년월,자료구분,매출액계,신용카드 결제,구매전용카드 결제,비과세금액\n${month},신용카드 자료,330000,330000,0,0`),
    csv("현금영수증 매출", `거래년월,거래건수,총금액,공급가액,세액,봉사료\n${month},5,55000,50000,5000,0`),
    csv(`${month} 배민`, "매출구분,공급가액,부가세,합계\n카드매출,100000,10000,110000\n현금매출,20000,2000,22000\n배민만나서결제 카드,10000,1000,11000"),
    csv("쿠팡이츠", `주문번호,Store ID,매출인식시점,카드(판매),현금(판매),기타(판매),카드(환불),현금(환불),기타(환불)\n가,A,${month}-03,33000,11000,4400,0,0,0`),
  ];
  const tab = name => page.getByRole("navigation", { name: "메뉴" }).getByRole("link", { name, exact: true });
  for (const [name,taxpayer] of [["합성분식집","simplified"],["합성카페","general"]]) {
    const general = taxpayer === "general";
    state.business = createBook(`${month}-30`);
    Object.assign(state.business.profile, { name, taxpayer, bizType: "음식점업", bizItem: general ? "카페" : "분식" });
    await seed();
    await page.goto(base);
    await page.getByTestId("file-input").setInputFiles(general ? [...files].reverse() : files);
    const report = page.locator(".report");
    await report.locator(".good").waitFor();
    await report.getByText("파일 4개를 읽었어요").waitFor();
    await report.getByText(/겹칠 수 있는 1건은 확인할 때까지/).waitFor();
    assert.equal((await report.innerText()).match(/겹친 \d+건은 한 번만 셈했어요/g)?.join(), "겹친 2건은 한 번만 셈했어요");
    await report.getByText(/홈택스 현금영수증과 겹친/).waitFor();
    await report.getByRole("link", { name: "원본 확인하기" }).waitFor();
    assert.equal(calculateIncome((await api("/api/state")).business).revenue, general ? 484000 : 532400);
    const done = page.locator(".wanted li.done");
    for (const label of ["카드 매출","현금영수증 매출","앱 결제 매출"]) await done.getByText(label,{exact:true}).waitFor();
    if (!general) await look("sales-home", report);
    await tab("자료").click();
    const included = page.locator(".rows button").filter({ hasText: "홈택스에 이미 포함" });
    await included.first().waitFor();
    assert.equal(await included.count(), 2);
    assert.equal(await included.locator(".plus").count(), 0);
    assert.doesNotMatch(await page.locator(".month .rows").innerText(), /9월 30일/);
    if (!general) await look("sales-rows",included.first());
    const sheet = page.getByRole("dialog");
    await included.first().click();
    await sheet.getByText(/홈택스 현금영수증 합계에 들어 있어/).waitFor();
    await sheet.getByRole("button", { name: "닫기" }).click();
    await page.locator(".rows button").filter({ hasText: "만나서 결제" }).click();
    await sheet.getByText(/가게 단말기/).waitFor();
    if (!general) await look("sales-check");
    await sheet.getByRole("button", { name: general ? /따로 판 돈이에요/ : /같은 거래예요/ }).click();
    await report.getByRole("link", {name:"올린 자료 보기"}).waitFor();
    const { business } = await api("/api/state");
    assert.equal(calculateIncome(business).revenue, general ? 494000 : 532400);
    if (general) assert.equal(calculateVat(business).outputVat,49400);
    await tab("신고서").click();
    assert.equal(await page.locator(".form-detail h1").innerText(), general ? "부가가치세 신고서" : "간이과세자 부가가치세 신고서");
    assert.doesNotMatch(await page.locator(".remaining").innerText(), /확인 전/);
    const total = page.locator("tr").filter({ hasText: general ? "판 돈 합계" : "과세표준과 매출세액" });
    assert.match(await total.innerText(),general ? /494,000/ : /532,400/);
  }
}

export async function materials({ page, base, state, today, seed, api, look }) {
  const { createDemoBook, createPersonalBook } = await import("@taxflow/tax-core");
  const year = Number(today.slice(0, 4)) - 1;
  state.business = createDemoBook(`${year}-12-20`);
  state.business.profile.name = "";
  state.business.entries = state.business.entries.filter(e => !e.date.startsWith(`${year}-09`));
  state.personal = createPersonalBook(today);
  await seed();
  await page.goto(`${base}/forms/vat`);
  await page.getByRole("link", { name: /9월 카드 이용내역/ }).press("Enter");
  await page.locator("#material-card-9[open] summary:focus").waitFor();
  await page.goto(base);
  const list = page.getByRole("region", { name: "신고 자료" });
  assert.equal(await list.locator("summary").first().textContent(), "사업자등록증");
  const gap = list.locator("details").filter({ hasText: "9월 카드 이용내역" });
  await gap.getByText("해당하면").click();
  await gap.getByText(/매입세액 공제금액 조회/).waitFor();
  await look("materials", gap);
  const chooser = page.waitForEvent("filechooser");
  await gap.getByRole("button", { name: "자료 올리기" }).click();
  assert.ok((await chooser).isMultiple());
  await gap.getByRole("button", { name: "해당 없음" }).click();
  await gap.waitFor({ state: "hidden" });
  assert.deepEqual((await api("/api/state")).business.materialSkips[`${year}-2`], ["card-9"]);
  await page.getByRole("button", { name: "되돌리기" }).click();
  await gap.waitFor();
  assert.equal(await page.locator(".backing li").first().isVisible(), false);
  await page.getByText("준비한 자료 3개").click();
  await page.getByText(/✓ 사업용 카드 내역/).waitFor();
  await api("/api/mode", { mode: "personal" });
  await page.reload();
  const employee = page.getByRole("button", { name: "회사에 다녀요" });
  await employee.waitFor();
  assert.equal(await list.locator("details").count(), 0);
  await employee.click();
  await list.getByText(state.personal.year === year ? "근로소득 원천징수영수증" : "급여명세서").waitFor();
  assert.equal(await list.getByText("사업자등록증").count(), 0);
  if (state.personal.year !== year) {
    await page.getByLabel("소득 연도").selectOption(String(year));
    await employee.click();
  }
  const bundle = list.locator("#material-bundle");
  await bundle.locator("summary").click();
  assert.equal(await list.getByText("연말정산 간소화 PDF", { exact: false }).count(), 1);
  await bundle.getByText("해당 없음").click();
  await bundle.waitFor({ state: "hidden" });
  assert.doesNotMatch(await list.innerText(), /간소화 PDF/);

  state.mode = "personal";
  state.personal.answers.job = "freelancer";
  await seed();
  await page.reload();
  await list.locator("#material-freelance").waitFor();
  assert.doesNotMatch(await list.innerText(), /간소화 PDF/);

  state.mode = "business";
  state.business.profile.taxpayer = "exempt";
  state.business.entries = [{ ...state.business.entries[0], date: `${year}-09-03`, direction: "sale", evidence: "invoice", electronic: true, edited: true, use: "business" }];
  await seed();
  await page.reload();
  await list.locator("li.done").getByText("계산서 매출", { exact: true }).waitFor();
  assert.doesNotMatch(await list.innerText(), /세금계산서 매출|카드 매출|현금영수증 매출/);
  for (const taxpayer of ["general", "simplified"]) {
    state.business.profile.taxpayer = taxpayer;
    state.business.entries[0].evidence = "tax_invoice";
    await seed();
    await page.reload();
    await list.locator("li.done").getByText("세금계산서 매출", {exact:true}).waitFor();
    assert.doesNotMatch(await list.innerText(), /카드 매출|현금영수증 매출/);
  }
  state.business.demo = false;
  state.business.docs = [];
  state.business.entries = [];
  await seed();
  await page.reload();
  await list.getByText("배달앱은 따로").waitFor();
  assert.doesNotMatch(await list.innerText(), /세금계산서 매출/);
  const file = `매출구분,공급가액,부가세,합계\n카드매출,10000,1000,11000`;
  await page.getByTestId("file-input").setInputFiles({ name: `${year}-09 배민.csv`, mimeType:"text/csv", buffer:Buffer.from(file) });
  await list.locator("li.done").getByText("앱 결제 매출").waitFor();
  assert.equal(await list.locator("li.done").getByText("카드 매출").count(),0);
  await list.getByText("배달앱은 따로").waitFor();
}

const lockedSheet = () => readFile(new URL("../../../packages/tax-core/src/__tests__/fixtures/locked-900131.xlsx", import.meta.url));

export async function hometax({ page, base, state, today, seed, api, look, downloads }) {
  const { createBook, createPersonalBook } = await import("@taxflow/tax-core");
  const year = Number(today.slice(0, 4)) - 1;
  state.business = createBook(today);
  state.business.period = { year, half: 2 };
  state.business.autoPeriod = false;
  state.personal = createPersonalBook(today);
  state.personal.year = year;
  state.personal.answers.job = "employee";
  await seed();
  const button = name => page.getByRole("button", { name, exact: true });
  const nav = name => page.getByRole("link", { name, exact: true }).click();
  const panel = page.getByRole("region", { name: "홈택스 자료" });
  const report = page.locator(".report");
  const folder = page.getByLabel("브라우저 다운로드 폴더");
  const receive = `${base}/api/hometax/receive`;
  const put = `${base}/api/hometax`;
  const cash = day => `현금영수증 매입내역\n매입일시,가맹점명,공급가액,부가세,매입금액,승인번호\n${year}-08-${day} 10:00:00,합성마트,20000,2000,22000,1002003${day}\n`;
  const { downloadFixture } = await import("../../../packages/tax-core/src/__tests__/download-fixture.mjs");
  const drop = (name, data) => downloadFixture(path.join(downloads, name), data,
    name.startsWith("합성카드") ? "https://www.shinhancard.com/report" : "https://hometax.go.kr/excel");
  const visit = hidden => page.evaluate(hidden => {
    Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
    document.dispatchEvent(new Event("visibilitychange"));
    if (!hidden) window.dispatchEvent(new Event("focus"));
  }, hidden);
  // 새 탭은 실제 국세청에 접속하지 않고 클릭 안에서 열었는지만 확인한다.
  await page.addInitScript(() => {
    window.opened = [];
    window.open = (...args) => { window.opened.push([...args, navigator.userActivation.isActive]); return null; };
  });
  await page.goto(base);
  await panel.waitFor();
  const title = await page.title();
  assert.equal(await folder.count(), 0);
  assert.match(await panel.innerText(), /사업용 신용카드[\s\S]*카드사 이용내역/);
  const got = panel.getByRole("listitem").filter({ has: page.getByRole("img", { name: "받음" }) });
  assert.equal(await got.count(), 0);
  assert.match(await panel.innerText(), new RegExp(`${year}년 7월 1일~12월 31일`));
  await look("hometax-off", panel);
  await button("홈택스에서 받기").click();
  await panel.getByRole("alert").filter({ hasText: /폴더를 찾지 못했어요/ }).waitFor();
  assert.equal(await folder.inputValue(), downloads);
  await look("hometax-folder", panel);
  await mkdir(downloads);
  await drop("현금영수증 매입내역.csv", cash("05"));
  await button("다시 받기").click();
  await panel.getByRole("status").filter({ hasText: /엑셀로 내려받으면/ }).waitFor();
  assert.equal(await folder.count(), 0);
  await visit(true);
  const [reopen] = await Promise.all([page.waitForRequest(put), button("홈택스 다시 열기").click()]);
  assert.deepEqual(reopen.postDataJSON(), { on: true });
  assert.deepEqual(await page.evaluate(() => window.opened), Array(2).fill(["https://hometax.go.kr", "_blank", "noopener,noreferrer", true]));
  await report.locator(".good").waitFor();
  await got.filter({ hasText: "현금영수증 매입" }).waitFor();
  await drop("홈택스 둘.csv", cash("06"));
  await drop("홈택스 셋.csv", cash("07"));
  await report.getByText("3개를 읽어서 넣었어요").waitFor();
  assert.equal(await page.title(), `3개 받음 · ${title}`);
  await visit(false);
  assert.equal(await page.title(), title);
  await look("hometax-on", panel);
  await button("되돌리기").click();
  await page.getByText("되돌렸어요").waitFor();
  const kept = (await api("/api/state")).business.docs.length;
  assert.ok(kept === 1 || kept === 2);
  assert.ok(await report.locator(".good").isVisible());
  await nav("자료");
  await drop("현금영수증 매입내역 (1).csv", cash("05"));
  await report.getByText(/이미 올린 파일 1개/).waitFor();
  assert.equal((await api("/api/state")).business.docs.length, kept);
  await drop("홈택스 잠금.xlsx", await lockedSheet());
  await nav("절세");
  const password = page.getByLabel("파일 암호");
  await password.waitFor();
  await look("hometax-password", report);
  for (const value of ["synthetic-wrong", "900131"]) {
    await password.fill(value);
    const [request] = await Promise.all([page.waitForRequest(r => r.url() === receive && !!r.postData()), password.press("Enter")]);
    assert.deepEqual(request.postDataJSON(), { password: value });
    if (value !== "900131") {
      await report.getByText("암호가 맞지 않아요").waitFor();
      assert.equal(await password.inputValue(), "");
    }
  }
  await password.waitFor({ state: "hidden" });
  await report.getByText(`${kept + 1}개를 읽어서 넣었어요`).waitFor();
  await report.getByText(/이미 올린 파일 1개/).waitFor();
  await nav("설정");
  assert.equal(await folder.inputValue(), downloads);

  // 빈 응답을 잡아 둬도 저장은 먼저 끝나고, 포커스가 여러 번 돌아와도 요청은 하나다.
  const pause = Promise.withResolvers();
  let calls = 0;
  await page.route(receive, async route => {
    calls++;
    await pause.promise;
    await route.abort("failed");
  });
  await Promise.all([page.waitForRequest(receive), visit(false)]);
  await visit(false);
  await page.getByLabel("상호", { exact: true }).fill("합성가게");
  await Promise.all([page.waitForResponse("**/api/profile"), page.getByLabel("상호", { exact: true }).blur()]);
  assert.equal((await api("/api/state")).business.profile.name, "합성가게");
  assert.equal(calls, 1);
  const failed = page.waitForEvent("requestfailed", r => r.url() === receive);
  pause.resolve();
  await failed;
  await page.unroute(receive);
  await page.waitForResponse(receive);
  assert.equal(await page.getByText(/연결이 끊겼어요/).count(), 0);

  // 새 파일이 있는 응답도 저장보다 늦게 도착할 수 있다.
  const resume = Promise.withResolvers();
  const received = Promise.withResolvers();
  await page.route(receive, async route => {
    const response = await route.fetch();
    if ((await response.json()).results.length) {
      received.resolve();
      await resume.promise;
    }
    await route.fulfill({ response });
  });
  await drop("홈택스 넷.csv", cash("08"));
  await Promise.race([received.promise, page.waitForTimeout(10000).then(() => assert.fail("새 파일이 오지 않음"))]);
  // 이름 옆의 ‘저장했어요’는 읽히는 이름에 들어가지 않는다.
  const name = page.getByRole("textbox", { name: "상호", exact: true });
  await name.fill("나중에 저장한 상호");
  await Promise.all([page.waitForResponse("**/api/profile"), name.blur()]);
  resume.resolve();
  await report.getByText(`${kept + 2}개를 읽어서 넣었어요`).waitFor();
  await page.unroute(receive);
  await nav("홈");
  await nav("설정");
  assert.equal(await name.inputValue(), "나중에 저장한 상호");
  await nav("홈");
  // 홈택스에 등록하지 않은 카드는 카드사 파일로 받는다. 업무용인지는 바로 묻는다.
  await drop("합성카드 이용내역.csv", `신용카드 이용내역\n이용일자,이용카드,가맹점명,승인금액,부가세,승인번호\n${year}-08-11,본인1234,합성잡화점,55000,5000,10020041\n`);
  await report.getByText(`${kept + 3}개를 읽어서 넣었어요`).waitFor();
  await got.filter({ hasText: "카드사 이용내역" }).waitFor();
  await page.locator("#questions").getByText(/합성잡화점/).waitFor();
  await look("hometax-card", panel);
  await button("되돌리기").click();
  await page.locator("#questions").getByText(/합성잡화점/).waitFor({ state: "detached" });
  assert.equal((await api("/api/state")).business.docs.length, kept + 2);
  await button("개인").click();
  await panel.getByRole("status").filter({ hasText: /PDF나 카드사·은행 엑셀을 내려받으면/ }).waitFor();
  assert.equal(await report.count(), 0);
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.registerFontkit((await import("@pdf-lib/fontkit")).default);
  const font = await pdf.embedFont(await readFile(new URL("../../../data/fonts/Pretendard-Regular.ttf", import.meta.url)), { subset: true });
  pdf.addPage().drawText(`${year}년 귀속 연말정산 간소화 [보장성보험]\n인별합계금액 900000`, { font, size: 16, x: 50, y: 750 });
  await drop("연말정산 간소화.pdf", await pdf.save());
  await report.getByText(/공제 항목 1개/).waitFor();
  await got.filter({ hasText: "간소화 PDF" }).waitFor();
  const after = await api("/api/state");
  assert.equal(after.personal.items[0].amount, 900000);
  assert.equal(after.business.docs.length, kept + 2);
  await look("hometax-personal", panel);
  await button("끄기").click();
  await button("홈택스에서 받기").waitFor();
  assert.equal((await api("/api/state")).hometax.on, false);
  await nav("설정");
  const other = path.join(downloads, "다른 폴더");
  await mkdir(other);
  await folder.fill(other);
  await Promise.all([page.waitForResponse(put), button("폴더 바꾸기").click()]);
  assert.deepEqual((await api("/api/state")).hometax, { on: false, folder: other });
  await nav("홈");
  await button("홈택스에서 받기").click();
  await panel.getByRole("status").filter({ hasText: /PDF나 카드사·은행 엑셀을 내려받으면/ }).waitFor();
  await page.reload();
  await page.waitForResponse(receive);
  await button("끄기").click();
  await button("홈택스에서 받기").waitFor();
  const off = [];
  page.on("request", r => { if (r.url() === receive) off.push(r.url()); });
  await visit(false);
  await page.route("**/api/state", async route => route.fulfill({ json: { ...after, hometax: null, shared: true } }));
  await page.reload();
  await page.locator(".upload-bar").waitFor();
  assert.equal(await panel.count(), 0);
  await nav("설정");
  assert.equal(await folder.count(), 0);
  await page.unroute("**/api/state");
  await page.addInitScript(() => Object.defineProperty(navigator, "userAgent", { value: "iPhone Mobile" }));
  await page.goto(`${base}/files`);
  await page.locator(".upload-bar").waitFor();
  assert.equal(await panel.count(), 0);
  assert.deepEqual(off, []);
}

export async function lockedZip({ page, base, seed, api, look }) {
  await seed();
  await api("/api/clear", { mode: "business" });
  const zip = new JSZip()
    .file("카드매출.csv", "카드매출내역\n승인일,가맹점,공급가액,부가세,합계,승인번호\n2025-09-11,손님,50000,5000,55000,12345678\n")
    .file("세금계산서.csv", "작성일자,승인번호,공급자사업자등록번호,상호,공급받는자사업자등록번호,상호,합계금액,공급가액,세액,품목명\n2025-09-03,20250903-1,120-81-47521,합성상사,123-45-67890,합성가게,110000,100000,10000,원두")
    .file("내역/잠금.xlsx", await lockedSheet());
  await page.goto(`${base}/files`);
  await page.getByTestId("file-input").setInputFiles({ name: "자료.zip", mimeType: "application/zip", buffer: await zip.generateAsync({ type: "nodebuffer" }) });
  const report = page.locator(".report");
  await report.getByText("잠금.xlsx").waitFor();
  for (const password of ["111111", "222222", "900131"]) {
    await report.getByLabel("파일 암호").fill(password);
    const response = page.waitForResponse("**/api/documents");
    await report.getByRole("button", { name: "모두 다시 읽기" }).click();
    const { results } = await (await response).json();
    assert.deepEqual(results.slice(0, 2).map(r => r.status), ["same", "same"]);
    await report.getByText(password === "900131" ? "2개를 읽어서 넣었어요" : "암호가 맞지 않아요").waitFor();
    await report.getByText("세금계산서.csv").waitFor();
    assert.equal(await report.getByText(/이미 올린 파일/).count(), 0);
  }
  await look("locked-zip", report);
  await report.getByRole("link", { name: "원본 확인하기" }).click();
  await page.locator(".rows").getByText("합성상사").waitFor();
  const { business } = await api("/api/state");
  assert.equal(business.docs.length, 3);
  assert.equal(business.entries.length, 3);
}

export async function lockedFiles({ page, base, seed, api, look }) {
  await seed();
  await api("/api/clear", { mode: "business" });
  const locked = await lockedSheet();
  const table = name => `카드이용내역\n이용일,가맹점,이용금액,공급가액,부가세\n2025-09-10,${name},11000,10000,1000\n`;
  const zip = new JSZip().file("one.csv", table("가게하나")).file("two.csv", table("가게둘"));
  const sent = [];
  page.on("request", req => {
    if (req.url() !== `${base}/api/documents`) return;
    const body = req.postDataBuffer();
    const password = body.indexOf('name="password"');
    const file = body.indexOf('name="files"');
    assert.ok(file > password && file === body.lastIndexOf('name="files"'));
    sent.push([body.subarray(file, file + 120).toString().match(/filename="([^"]+)"/)[1], password >= 0]);
  });
  await page.goto(`${base}/files`);
  const input = page.getByTestId("file-input");
  assert.match(await input.getAttribute("accept"), /\.zip/);
  await input.setInputFiles([{ name: "locked.xlsx", mimeType: "application/octet-stream", buffer: locked },
    { name: "all.zip", mimeType: "application/zip", buffer: await zip.generateAsync({ type: "nodebuffer" }) }]);
  await page.getByText("2개를 읽어서 넣었어요").waitFor();
  await look("locked", page.locator(".report"));
  const field = page.getByLabel("파일 암호");
  for (let attempt = 0; attempt < 2; attempt++) {
    await field.fill("synthetic-wrong");
    const response = page.waitForResponse("**/api/documents");
    await field.press("Enter");
    assert.equal((await (await response).json()).results[0].reason, "password");
    await page.getByText("암호가 맞지 않아요").waitFor();
    assert.equal(await field.inputValue(), "");
  }
  await field.fill("900131");
  await field.press("Enter");
  await page.getByText("3개를 읽어서 넣었어요").waitFor();
  assert.deepEqual(sent, [["locked.xlsx", false], ["all.zip", false], ...Array(3).fill(["locked.xlsx", true])]);
  assert.equal((await api("/api/state")).business.entries.length, 3);
  assert.equal(await page.evaluate(() => /synthetic-|900131/.test(JSON.stringify([localStorage, sessionStorage]))), false);
  await page.evaluate(csv => {
    const file = name => ({ name, isFile: true, file: ok => ok(new File([csv.replace("가게", name)], name)) });
    const folder = batches => ({ name: "folder", isDirectory: true, createReader: () => ({ readEntries: ok => ok(batches.shift() ?? []) }) });
    const root = folder([[file("first.csv"), file(".hidden.pdf")], [folder([[file("second.csv")]])]]);
    const event = new Event("drop");
    Object.defineProperty(event, "dataTransfer", { value: { types: ["Files"], items: [{ kind: "file", webkitGetAsEntry: () => root }] } });
    window.dispatchEvent(event);
  }, table("가게"));
  await page.getByText("2개를 읽어서 넣었어요").waitFor();
  assert.deepEqual(sent.slice(5), [["first.csv", false], ["second.csv", false]]);
}

export async function reviews({ page, base, state, today, seed, saveOriginal, api, look }) {
  const sample = state.business.entries[0];
  state.business.entries = ["금액 확인", "구분 확인"].map((check, i) => ({
    ...sample, check, id: `row${i}`, merchant: `합성 가게 ${i}`, use: "business", date: today,
    supply: 12000, vat: 1200, total: 13200, docIds: ["receipt"],
  }));
  state.business.docs = [{ ...state.business.docs[0], id: "receipt", size: 100, ext: "png", name: "거래.png" }];
  const image = await page.evaluate(date => {
    const paper = document.createElement("canvas"); paper.width = 480; paper.height = 440;
    const c = paper.getContext("2d"); c.fillStyle = "white"; c.fillRect(0, 0, 480, 440);
    c.fillStyle = "black"; c.font = "24px sans-serif";
    ["합성 가게", date, "공급가액  12,000", "부가세   1,200", "합계   13,200"].forEach((s, i) => c.fillText(s, 64, 64 + i * 72));
    return paper.toDataURL().split(",")[1];
  }, today);
  const personal = [state.personal.pays[0], state.personal.items[0]];
  for (const row of personal) Object.assign(row, { check: "거래일 확인", dateMissing: true, date: `${state.personal.year}-01-01` });
  const bytes = Buffer.from(image, "base64");
  Object.assign(state.business.docs[0], { size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
  await saveOriginal(null, "receipt", bytes);
  await seed();
  const saved = [];
  page.on("request", req => {
    if (req.url().startsWith(`${base}/api/entries/`)) saved.push(req.postDataJSON());
  });
  await page.goto(`${base}/files?show=review`);
  await page.locator(".rows button").first().press("Enter");
  const supply = page.locator('[name=supply]:focus');
  assert.equal(await supply.inputValue(), "12,000");
  await page.getByRole("button", { name: /크게 보기/ }).click();
  await page.locator(".zoom[open]").waitFor();
  assert.ok(await page.locator(".zoom img").evaluate(img => img.height > document.querySelector(".original > button img").height));
  await page.keyboard.press("Escape");
  await page.locator('[name=supply]').focus();
  await look("reviews");
  await supply.fill("13000");
  assert.equal(await supply.inputValue(), "13,000");
  await page.keyboard.press("Enter");
  await page.locator("[name=direction]:focus").waitFor();
  await page.getByText("1건 남음").waitFor();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.getByText("확인을 모두 마쳤어요").waitFor();
  assert.deepEqual(saved.map(v => [v.supply, v.vat, v.confirm]), [[13000, 1200, true], [12000, 1200, true]]);
  await api("/api/mode", { mode: "personal" });
  await page.reload();
  await page.locator(".rows button").first().press("Enter");
  for (const row of personal) {
    await page.locator("[name=date]:focus").fill(row.date);
    await page.keyboard.press("Control+Enter");
    await page.locator(row.payer ? "[name=gross]" : "[name=amount]").waitFor({ state: "hidden" });
  }
  await page.getByText("확인을 모두 마쳤어요").waitFor();
}

export async function family({ page, base, state, seed, look }) {
  state.mode = "personal";
  await seed();
  const patches = [];
  page.on("request", req => {
    if (req.url() === `${base}/api/personal`) patches.push(req.postDataJSON().answers);
  });
  await page.goto(base);
  const child = page.getByLabel(/자녀 · .*부터 출생/);
  assert.equal(await child.inputValue(), "1", "예전 답 유지");
  await look("family", page.locator(".family"));
  await page.locator(".family-head").getByRole("button", { name: "해당 없음", exact: true }).click();
  await page.getByRole("button", { name: /가족 공제 · 해당 없음/ }).click();
  assert.deepEqual(patches, [{ spouse: false, olderChildren: 0, youngerChildren: 0, parents: 0, siblings: 0, elder: 0, disabled: 0, single: null, ...(state.personal.year <= 2026 ? { married: false } : {}), newborn: null }]);
  await child.selectOption("2");
  await page.getByRole("button", { name: "소득이 적은 배우자" }).click();
  await page.getByRole("button", { name: "선택 저장" }).click();
  await page.getByRole("button", { name: /배우자.*2명.*바꾸기/ }).waitFor();
  assert.equal(patches.length, 2);
  await page.getByText(`${state.personal.year}년에 태어나거나`).waitFor();
}

// 브라우저의 실제 글자색과 가장 가까운 불투명 배경, 클릭 영역을 검사한다.
export function access() {
  const issues = new Set();
  const luminance = color => {
    const [r, g, b] = color.match(/[\d.]+/g).map(n => {
      const v = Number(n) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  for (const el of document.querySelectorAll("#root *")) {
    if (!el.checkVisibility() || el.matches(".skip,svg *,option")) continue;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    const label = el.className || el.tagName;
    if (el.matches("button,a,input,select,summary")) {
      if (rect.width < 44 || rect.height < 44) issues.add(`${label} ${rect.width}×${rect.height} 44px 미만`);
      if (!el.getAttribute("aria-label") && !el.textContent.trim() && !el.labels?.length && !el.querySelector("img[alt]")) issues.add(`${label} 이름 없음`);
    }
    if (![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && !el.matches("input,select")) continue;
    if (parseFloat(getComputedStyle(el).fontSize) < 16) issues.add(`${label} 12pt 미만`);
    const fg = getComputedStyle(el).color;
    let parent = el;
    while (parent && getComputedStyle(parent).backgroundColor === "rgba(0, 0, 0, 0)") parent = parent.parentElement;
    const bg = parent && getComputedStyle(parent).backgroundColor;
    if (!fg.startsWith("rgb(") || !bg?.startsWith("rgb(")) continue;
    const a = luminance(fg), b = luminance(bg);
    const contrast = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    if (contrast < 4.5) issues.add(`${label} 대비 ${contrast.toFixed(2)} ${fg}/${bg}`);
  }
  return [...issues];
}

// 지우면 바로 사라지고, 되돌리면 거래와 원본이 모두 제자리로 온다.
export async function undo({ page, base }) {
  const state = async () => (await (await page.request.get(`${base}/api/state`)).json()).business;
  await page.goto(`${base}/files`);
  const back = page.getByRole("button", { name: "되돌리기", exact: true });
  const first = page.locator(".rows button").first();
  const title = await first.textContent();
  const before = await state();
  await first.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "이 거래 지우기" }).press("Enter");
  await back.waitFor();
  assert.equal((await state()).entries.length, before.entries.length - 1);
  assert.notEqual(await first.textContent(), title);
  await back.press("Enter");
  await page.getByText("되돌렸어요").waitFor();
  assert.deepEqual((await state()).entries, before.entries);
  assert.equal(await first.textContent(), title);
  await page.getByRole("button", { name: /올린 파일 \d/ }).click();
  await first.click();
  await page.getByRole("button", { name: "파일과 읽은 내용 지우기" }).click();
  await page.getByText("파일과 읽은 내용을 지웠어요").waitFor();
  assert.equal((await state()).docs.length, before.docs.length - 1);
  await back.click();
  await page.waitForFunction((n) => document.querySelector("main")?.textContent.includes(`올린 파일 ${n}`), before.docs.length);
  assert.deepEqual((await state()).docs, before.docs);
}

export async function keyboard({ page, base }) {
  await page.goto(`${base}/files`);
  await page.locator(".rows button").first().waitFor();
  await page.keyboard.press("Tab");
  assert.ok(await page.locator(".skip:focus-visible").count());
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  assert.ok(await page.locator("main .upload-bar:focus-visible").count());
  const first = page.locator(".rows button").first();
  await first.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("dialog").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  assert.ok(await first.evaluate(el => el === document.activeElement), "닫은 창을 열었던 거래로 초점이 돌아와야 한다");
}

// 격리 서버의 사업자 예시로만 실행한다. 지연 시간 대신 응답을 직접 풀어 순서를 고정한다.
export async function changes({ page, base }) {
  await page.goto(`${base}/settings`);
  const field = page.getByLabel("상호", { exact: true });
  const held = Promise.withResolvers();
  const release = Promise.withResolvers();
  await page.route("**/api/profile", async route => {
    const response = await route.fetch();
    held.resolve();
    await release.promise;
    await route.fulfill({ response });
  }, { times: 1 });
  await field.fill("먼저 저장");
  await field.blur();
  await held.promise;
  await field.fill("새로 입력");
  const saved = page.waitForResponse("**/api/profile");
  release.resolve();
  await saved;
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await field.inputValue(), "새로 입력", "늦게 온 저장 응답이 편집 중인 값을 덮으면 안 된다");
  const next = page.waitForResponse("**/api/profile");
  await field.blur();
  await next;
  const year = page.getByRole("combobox", { name: "연도", exact: true });
  const half = page.getByRole("combobox", { name: "부가세 기간", exact: true });
  const target = await year.locator("option:not(:checked)").first().getAttribute("value");
  const other = await half.inputValue() === "1" ? "2" : "1";
  const gate = Promise.withResolvers();
  await page.route("**/api/period", async route => { await gate.promise; await route.continue(); }, { times: 1 });
  await year.selectOption(target);
  await half.selectOption(other);
  gate.resolve();
  await page.waitForFunction(([y, h]) => {
    const [a, b] = document.querySelectorAll("main select");
    return a?.value === y && b?.value === h;
  }, [target, other]);
  assert.deepEqual((await (await page.request.get(`${base}/api/state`)).json()).business.period, { year: Number(target), half: Number(other) });
}

export async function uploads({ page, base }) {
  await page.goto(`${base}/files`);
  const urls = [];
  const gate = Promise.withResolvers();
  const state = await (await page.request.get(`${base}/api/state`)).json();
  const names = ["first.csv", "second.csv", "third.csv"];
  await page.route("**/api/documents", async route => {
    const payload = route.request().postDataBuffer().toString();
    const sent = names.filter(name => payload.includes(name));
    urls.push(...sent);
    if (sent.includes(names[1])) await gate.promise;
    const results = sent.map(name => ({ name, docId: null, message: name, status: name === names[1] && urls.length <= 3 ? "failed" : "done" }));
    await route.fulfill({ json: { state, results } });
  });
  try {
    await page.getByTestId("file-input").setInputFiles(names.map(name => ({ name, mimeType: "text/csv", buffer: Buffer.from(name) })));
    await page.getByRole("status").filter({ hasText: "3개 중 2번째" }).first().waitFor();
    gate.resolve();
    await page.getByRole("button", { name: /실패한 1개 다시 올리기/ }).click();
    await page.locator(".report .good").waitFor();
    assert.deepEqual(urls, [...names, names[1]]);
    await page.evaluate(() => {
      const original = window.fetch;
      window.fetch = (url, init) => {
        if (url !== "/api/documents") return original(url, init);
        window.fetch = original;
        return Promise.reject(new TypeError("offline"));
      };
    });
    await page.getByTestId("file-input").setInputFiles({ name: names[0], mimeType: "text/csv", buffer: Buffer.from("test") });
    await page.locator(".report").filter({ hasText: "저장 여부" }).waitFor();
    await page.getByRole("button", { name: /다시 올리기/ }).click();
    await page.locator(".report .good").waitFor();
    assert.equal(urls.at(-1), names[0]);
  } finally { gate.resolve(); await page.unrouteAll({ behavior: "wait" }); }

  const finish = Promise.withResolvers();
  const sending = Promise.withResolvers();
  await page.route("**/api/documents", async route => {
    sending.resolve();
    await finish.promise;
    await route.fulfill({ json: { state, results: [{ name: names[0], status: "done", message: "사업자 파일" }] } });
  }, { times: 1 });
  try {
    await page.getByTestId("file-input").setInputFiles({ name: names[0], mimeType: "text/csv", buffer: Buffer.from("test") });
    await sending.promise;
    await page.getByRole("link", { name: "설정" }).click();
    const field = page.getByLabel("상호", { exact: true });
    await field.fill("올리면서 편집");
    await field.blur();
    await page.getByRole("group", { name: "누구의 세금인가요" }).getByRole("button", { name: "개인" }).click();
    finish.resolve();
    await page.getByRole("heading", { name: "개인 설정" }).waitFor();
    const final = await (await page.request.get(`${base}/api/state`)).json();
    assert.equal(final.business.profile.name, "올리면서 편집");
    assert.equal(final.mode, "personal");
    await page.getByRole("link", { name: "자료", exact: true }).click();
    assert.equal(await page.locator(".report").count(), 0);
  } finally { finish.resolve(); }
}

/** 가짜 응답 없이 화면과 서버를 이어 확인한다. */
export async function connected({ page, base, api, post, upload, locked, look }) {
  await page.setViewportSize({ width: 390, height: 844 });
  await post("/api/clear", { mode: "business" });
  await post("/api/mode", { mode: "business" });
  await page.goto(`${base}/files`);
  await page.getByText("거래 직접 적기").click();
  const amount = page.locator("[name=total]:focus");
  for (const [n, value] of ["110000", "55000"].entries()) {
    await amount.fill(value);
    await amount.press("Enter");
    await page.getByText(`총 ${n + 1}건`).waitFor();
  }
  await page.keyboard.press("Escape");
  let { business } = await api("/api/state");
  assert.deepEqual(business.entries.map(e => [e.merchant, e.supply, e.vat]), [["현금 매출", 100_000, 10_000], ["현금 매출", 50_000, 5_000]]);
  await look("real-entries");

  await upload(["카드 이용내역.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", locked]);
  await page.getByLabel("파일 암호").fill("111111");
  await page.getByRole("button", { name: "모두 다시 읽기" }).click();
  await page.getByText("암호가 맞지 않아요").waitFor();
  await look("real-locked");
  await page.getByLabel("파일 암호").fill("900131");
  await page.getByRole("button", { name: "모두 다시 읽기" }).click();
  await page.getByLabel("파일 암호").waitFor({ state: "hidden" });
  await page.locator(".report").waitFor();
  ({ business } = await api("/api/state"));
  assert.ok(business.entries.some(e => e.merchant === "한빛문구" && e.total === 33_000));
  assert.ok(!JSON.stringify(business).includes("900131"), "암호를 남기지 않는다");

  await page.goto(base);
  const materials = page.getByRole("region", { name: "신고 자료" });
  await materials.getByText("사업자등록증").click();
  await look("real-home");
  await materials.getByRole("button", { name: "해당 없음" }).first().click();
  await page.getByText("항목을 뺐어요").waitFor();
  assert.equal(await materials.getByText("사업자등록증").count(), 0);
  await page.getByRole("button", { name: "되돌리기", exact: true }).click();
  await materials.getByText("사업자등록증").waitFor();

  await page.goto(`${base}/forms`);
  const [forms] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "모두 받기" }).click()]);
  assert.match(forms.suggestedFilename(), /신고서 모두\.pdf$/);

  await page.goto(`${base}/settings`);
  const [saved] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "백업 받기" }).click()]);
  assert.match(saved.suggestedFilename(), /사업자 장부.*\.zip$/);
  const file = await saved.path();
  await post("/api/clear", { mode: "business" });
  await page.reload();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "백업 검사하기" }).click()]);
  await chooser.setFiles({ name: "backup.zip", mimeType: "application/zip", buffer: await readFile(file) });
  await page.getByRole("button", { name: "검사한 백업으로 교체 확인" }).click();
  await page.getByText("백업한 장부를 넣었어요").waitFor();
  const { business: back } = await api("/api/state");
  assert.deepEqual(back.entries.map(e => [e.id, e.total]), business.entries.map(e => [e.id, e.total]));
  assert.equal(back.docs.length, business.docs.length);

  await post("/api/clear", { mode: "personal" });
  await post("/api/mode", { mode: "personal" });
  await page.goto(base);
  await page.getByRole("button", { name: "회사에 다녀요" }).click();
  await page.getByRole("heading", { name: /총급여|연봉/ }).waitFor();
  await page.locator(".question input").fill("40000000");
  await page.locator(".question input").press("Enter");
  await page.getByRole("heading", { name: /월급에서 뗀 소득세/ }).waitFor();
  await page.locator(".question input").fill("1500000");
  await page.locator(".question input").press("Enter");
  await page.getByRole("heading", { name: "가족 공제" }).waitFor();
  await look("real-family");
  await page.getByRole("button", { name: "해당 없음", exact: true }).first().click();
  await page.getByRole("button", { name: /가족 공제 · 해당 없음/ }).waitFor();
  const { personal } = await api("/api/state");
  assert.deepEqual([personal.answers.spouse, personal.answers.olderChildren, personal.answers.youngerChildren, personal.answers.parents, personal.answers.married], [false, 0, 0, 0, false]);
  await post("/api/clear", { mode: "business" });
  await post("/api/demo", { mode: "business" });
  await page.setViewportSize({ width: 1280, height: 860 });
}

export async function queue({page, base, seed, api}) {
  await seed();
  await api("/api/clear", {mode:"business"});
  const backup = await (await page.request.get(base+"/api/backup.zip")).body();
  const input = page.getByTestId("file-input");
  const button = name => page.getByRole("button", { name, exact:true });
  const pw = page.getByLabel("파일 암호");
  const locked = { name:"잠금.xlsx", mimeType:"application/octet-stream", buffer:await lockedSheet() };
  const csv = { name:"이용내역.csv", mimeType:"text/csv", buffer:Buffer.from("카드이용내역\n이용일,가맹점,이용금액\n2025-09-07,합성문구,11000") };
  await page.goto(base+"/files");
  await input.setInputFiles(locked);
  await pw.waitFor();
  await button("개인").click();
  await page.getByText("금액 직접 적기").waitFor();
  assert.equal(await pw.count(),0);
  await button("사업자").click();
  await button("거래 직접 적기").waitFor();
  assert.equal(await pw.count(),1,"장부를 오가도 원래 장부의 잠금 파일을 유지");
  await input.setInputFiles(csv);
  await page.locator(".report .good").waitFor();
  assert.equal(await pw.count(),1,"다음 파일을 올려도 암호 대기를 유지");
  const held = Promise.withResolvers(), release = Promise.withResolvers();
  await page.route("**/api/documents",async route => {
    held.resolve();
    await release.promise;
    await route.continue();
  },{times:1});
  await pw.fill("900131");
  await pw.press("Enter");
  await held.promise;
  await page.getByRole("link",{name:"설정",exact:true}).click();
  await button("개인").click();
  release.resolve();
  await page.getByRole("heading",{name:"개인 설정"}).waitFor();
  const before = await api("/api/state");
  assert.equal(before.business.docs.length,2);
  await page.getByLabel("장부 백업 파일").setInputFiles({name:"backup.zip",mimeType:"application/zip",buffer:backup});
  await page.getByRole("button", { name: "검사한 백업으로 교체 확인" }).click();
  await button("되돌리기").click();
  await page.getByRole("heading",{name:"개인 설정"}).waitFor();
  assert.deepEqual(books(await api("/api/state")),books(before));
}

export async function queueUndo({page, base, seed, api}) {
  await seed();
  await api("/api/clear",{mode:"business"});
  await page.goto(base+"/settings");
  const backup = await (await page.request.get(base+"/api/backup.zip")).body();
  await api("/api/entries",{direction:"sale",date:"2025-01-01",total:11000,evidence:"etc"});
  await page.getByLabel("장부 백업 파일").setInputFiles({name:"backup.zip",mimeType:"application/zip",buffer:backup});
  await page.getByRole("button", { name: "검사한 백업으로 교체 확인" }).click();
  const undo = page.getByRole("button",{name:"되돌리기",exact:true});
  await undo.waitFor();
  const held = Promise.withResolvers(), release = Promise.withResolvers();
  let wrong=0;
  page.on("request",r=>{ if(r.url().endsWith("/api/undo"))wrong++; });
  await page.route("**/api/documents",async route=>{
    const response=await route.fetch();
    held.resolve();
    await release.promise;
    await route.fulfill({response});
  },{times:1});
  await page.getByTestId("file-input").setInputFiles({name:"카드.csv",mimeType:"text/csv",
    buffer:Buffer.from("카드이용내역\n이용일,가맹점,이용금액\n2025-09-07,합성문구,11000")});
  await held.promise;
  await undo.click();
  release.resolve();
  await page.getByText(/되돌렸어요|그 뒤에 바뀐 내용/).first().waitFor();
  assert.equal(wrong,0,"이전 되돌리기가 새 업로드를 취소하면 안 된다");
  assert.equal((await api("/api/state")).business.docs.length,1);
}

export async function receiveUndo({page, base, seed, api, downloads}) {
  const { downloadFixture } = await import("../../../packages/tax-core/src/__tests__/download-fixture.mjs");
  const dir = downloads + "-retry";
  await mkdir(dir);
  await seed();
  await api("/api/clear",{mode:"business"});
  const zip = new JSZip().file("먼저.csv","카드이용내역\n이용일,가맹점,이용금액\n2025-09-07,합성문구,11000")
    .file("잠금.xlsx",await lockedSheet());
  await downloadFixture(path.join(dir,"자동.zip"), await zip.generateAsync({type:"nodebuffer"}), "https://hometax.go.kr/");
  const configure = data=>page.request.put(base+"/api/hometax",{data});
  await configure({on:true,folder:dir});
  try {
    await page.goto(base+"/files");
    const field=page.getByLabel("파일 암호");
    await field.waitFor();
    await page.getByRole("button",{name:"되돌리기",exact:true}).click();
    await page.getByText("되돌렸어요").waitFor();
    assert.equal(await field.count(),1,"먼저 저장한 항목만 되돌리고 남은 암호 대기는 유지");
    await field.fill("900131");
    await field.press("Enter");
    await field.waitFor({state:"hidden"});
    assert.deepEqual((await api("/api/state")).business.docs.map(d=>d.name),["잠금.xlsx"]);
  } finally {await configure({on:false,folder:downloads});}
}

/** 홈에서 신고 기간을 바꾸고, 신고서 이름과 세법 찾기를 한눈에 쓴다. */
export async function everyday({ page, base, state, seed, look }) {
  const { createDemoBook } = await import("@taxflow/tax-core");
  state.mode = "business";
  state.business = createDemoBook("2026-12-20");
  await seed();
  await page.goto(base);
  const period = page.getByLabel("신고할 기간");
  assert.equal(await period.inputValue(), "2026-2");
  const today = new Date(Date.now() + 9 * 3600_000).toISOString(), later = `${today.slice(0, 4)}-2`;
  assert.equal(await period.locator(`option[value="${later}"]`).count(), today.slice(5, 7) > "06" || later === "2026-2" ? 1 : 0, "시작하지 않은 반기");
  await period.selectOption("2026-1");
  await page.locator(".hero").getByText("1월 1일~6월 30일").waitFor();
  await period.selectOption("2026-2");
  await page.locator(".hero").getByText("7월 1일~12월 31일").waitFor();
  await look("everyday-home");
  await page.goto(`${base}/files`);
  await page.getByRole("button", { name: /^확인할 것 ?\d+$/ }).waitFor();
  await page.locator(".month header").first().getByText(/판 돈 [\d,]+원/).waitFor();
  await page.goto(`${base}/forms`);
  await page.locator(".form-tabs a").nth(3).waitFor();
  assert.ok(await page.locator(".form-tabs a").evaluateAll(tabs => tabs.length > 3 && tabs.every(tab => {
    const { left, right } = tab.getBoundingClientRect();
    return left >= 0 && right <= innerWidth;
  })));
  assert.equal(await page.getByRole("link", { name: "홈택스 열기" }).getAttribute("href"), "https://hometax.go.kr");
  await page.goto(`${base}/law`);
  await page.getByRole("button", { name: "접대비" }).click();
  await page.getByText("법에 적힌 말로 바꿔 찾았어요: 기업업무추진비").waitFor();
  await page.getByText(/소득세법 제35조/).waitFor();
  await page.getByRole("searchbox").fill("없는말없는말");
  await page.keyboard.press("Enter");
  await page.getByText(/맞는 내용이 없어요/).waitFor();
  await page.getByRole("button", { name: "노란우산" }).waitFor();
  await look("everyday-law");
}

/** 부가세 신고 파일. 진짜 홈택스 대신 이 컴퓨터에 띄운 합성 화면에 넣는다. */
export async function efile({ page, base, state, seed, look }) {
  const { createServer } = await import("node:http");
  const { closeHometax, uploadStep, uploadToHometax } = await import("../../../services/api/src/hometax-bridge.ts");
  const book = state.business, now = Date.now;
  // 2기 신고 기간의 하루로 옮긴다.
  Date.now = () => Date.UTC(book.period.year + 1, 0, 20, 3);
  const env = { TAXFLOW_CHROME_PATH: process.env.TAXFLOW_CHROME_PATH, TAXFLOW_CHROME_HEADLESS: process.env.TAXFLOW_CHROME_HEADLESS };
  process.env.TAXFLOW_CHROME_PATH = "/없는/크롬";
  Object.assign(book.period, { half: 2 });
  Object.assign(book.profile, { bizNo: "120-81-47521", industryCode: "552101", phone: "042-000-0000" });
  Object.assign(book.answers, { consumerFacing: true, vatPrepaid: 0 });
  for (const entry of book.entries) {
    if (entry.use === "ask") entry.use = "business";
    if (entry.evidence === "card" && entry.direction === "purchase") entry.registered = true;
  }
  await seed();
  let fake;
  try {
    assert.equal((await page.request.get(`${base}/api/forms/constructor.pdf`)).status(), 404);
    // 상태를 한 번 못 받아도 올리는 칸이 사라지지 않고, 그 자리에서 다시 불러온다.
    await page.route("**/api/efile", route => route.abort());
    await page.goto(`${base}/forms/vat`);
    const card = page.getByRole("region", { name: "홈택스에 올리기", exact: true }), send = card.getByRole("button", { name: "홈택스에 올리기" });
    await card.getByRole("alert").waitFor();
    await look("efile-lost", card);
    await page.unroute("**/api/efile");
    await card.getByRole("button", { name: "다시 불러오기" }).click();
    await card.getByLabel("대표자 주민등록번호").fill("900101-1234567");
    assert.match(await card.innerText(), /로그인과 검증, 제출은 직접/);
    assert.match(await card.innerText(), /검증.*제출/);
    assert.match(await card.innerText(), /월세/);
    await look("efile-first", card);
    assert.ok(await send.isDisabled());
    await card.getByLabel("홈택스 아이디").fill("demo1234");
    for (const [label, value] of [["탁자 수", "8"], ["의자 수", "24"], ["종업원 수", "1"]]) await card.getByLabel(label).fill(value);
    const [download] = await Promise.all([page.waitForEvent("download"), card.getByRole("button", { name: "파일만 받기" }).click()]);
    assert.match(download.suggestedFilename(), /^\d{18}\.101$/);
    const file = await download.path();
    assert.ok((await readFile(file)).length > 1000);
    // 다음부터는 묻지 않고, 크롬이 없어도 만든 파일은 받을 수 있다.
    await card.getByLabel("홈택스 아이디").waitFor({ state: "hidden" });
    await send.click();
    await card.getByText("크롬이나 엣지를 찾지 못했어요").waitFor();
    await card.getByRole("link", { name: "파일 받기" }).waitFor();
    await look("efile-ready", card);

    // 홈 → 로그인 → 신고 화면 → 파일변환신고. 제출은 누르지 않아야 한다.
    const seen = { signedIn: false, name: "", decoy: false, submitted: false };
    const html = body => `<!doctype html><meta charset="utf-8"><body>${body}`;
    fake = createServer((request, response) => {
      const url = new URL(request.url, "http://localhost");
      if (url.pathname === "/got") seen.name = url.searchParams.get("name");
      if (url.pathname === "/decoy") seen.decoy = true;
      if (url.pathname === "/submit") seen.submitted = true;
      response.setHeader("Content-Type", "text/html; charset=utf-8");
      response.end(html(url.pathname === "/frame" ? `<h1>부가가치세 파일변환신고</h1><input type="file" hidden onchange="fetch('/got?name=' + this.files[0].name)"><button>형식검증하기</button><button onclick="fetch('/submit')">신고서 제출</button>`
        : url.pathname === "/vat" ? `로그아웃 <a href="#" onclick="document.getElementById('box').innerHTML='<iframe src=/frame></iframe>'">파일 변환신고(회계프로그램)</a><div id="box"></div>`
        : `${seen.signedIn ? "로그아웃" : "로그인"}<input type="file" onchange="fetch('/decoy')"><button onclick="fetch('/submit')">제출</button><script>setTimeout(() => location.reload(), 400)</script>`));
    });
    await new Promise(resolve => fake.listen(0, "127.0.0.1", resolve));
    const home = `http://127.0.0.1:${fake.address().port}`;
    process.env.TAXFLOW_CHROME_PATH = process.env.CHROME_PATH ?? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(existsSync) ?? "";
    process.env.TAXFLOW_CHROME_HEADLESS = "1";
    const until = async done => { for (let i = 0; i < 100 && !done(); i++) await new Promise(resolve => setTimeout(resolve, 100)); assert.ok(done(), `${uploadStep()} ${JSON.stringify(seen)}`); };
    await uploadToHometax(file, { home, filing: `${home}/vat`, host: "127.0.0.1" }, 200);
    await new Promise(resolve => setTimeout(resolve, 1000));
    assert.equal(uploadStep(), "login");
    const retry = await page.request.post(`${base}/api/efile`, { data: { send: false } });
    assert.equal(retry.status(), 409, "로그인을 기다리는 원본은 덮어쓰지 않는다");
    seen.signedIn = true;
    await until(() => seen.name);
    assert.equal(seen.name, path.basename(file));
    await until(() => uploadStep() === "attached");
    assert.deepEqual([seen.decoy, seen.submitted], [false, false]);
    await page.reload();
    await closeHometax();
    assert.equal(uploadStep(), "idle");

    // 기다리는 중 다른 탭에서 개인으로 바꾸면 그 뒤 로그인해도 이전 파일을 선택하지 않는다.
    seen.signedIn = false;
    seen.name = "";
    await uploadToHometax(file, { home, filing: `${home}/vat`, host: "127.0.0.1" }, 100);
    const changeMode = mode => page.request.post(`${base}/api/mode`, { data: { mode } });
    assert.ok((await changeMode("personal")).ok());
    assert.equal(uploadStep(), "idle");
    assert.ok((await changeMode("business")).ok());

    await card.getByRole("button", { name: "저장한 주민등록번호와 파일 지우기" }).click();
    await card.getByLabel("대표자 주민등록번호").waitFor();
    Date.now = () => Date.UTC(book.period.year, 11, 15, 3);
    await page.reload();
    await card.getByText(`1월 1일부터 만들 수 있어요`).waitFor();
    await look("efile-early", card);
  } finally {
    Date.now = now;
    for (const [key, value] of Object.entries(env)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    await closeHometax();
    fake?.closeAllConnections();
    fake?.close();
  }
}

/** 개인 종합소득세 신고 파일. 지난해 환급을 기한 뒤에 신고하는 사람의 길을 처음부터 끝까지 간다. */
export async function incomeFile({ page, base, state, seed, look }) {
  const { createPersonalBook } = await import("@taxflow/tax-core");
  const chromePath = process.env.TAXFLOW_CHROME_PATH, now = Date.now;
  process.env.TAXFLOW_CHROME_PATH = "/없는/크롬";
  // 2025년 귀속 기한(2026-06-01)이 지난 날
  Date.now = () => Date.UTC(2026, 11, 31, 3);
  const book = createPersonalBook("2025-12-31");
  book.pays.push({ id: "f1", docIds: [], kind: "freelance", date: "2025-12-31", payer: "가상개발", gross: 20_000_000, tax: 600_000, pension: 0, health: 0, employment: 0 });
  Object.assign(book.answers, { job: "freelancer", freelanceCode: "940926", bigFreelance: false, spouse: false, olderChildren: 0, youngerChildren: 0, parents: 1, seniors: 1,
    siblings: null, elder: 0, disabled: 0, woman: false, married: false });
  Object.assign(state, { mode: "personal", personal: book });
  await seed();
  try {
    await page.goto(`${base}/forms/income-simple`);
    const card = page.getByRole("region", { name: "홈택스에 올리기", exact: true });
    await card.getByText(/남은 질문 1개/).waitFor();
    book.answers.siblings = 0;
    await seed();
    await page.reload();
    await card.getByText(/무신고가산세도 없어요/).waitFor();
    await look("income-file-late", card);
    await card.getByRole("button", { name: "아직 신고하지 않았어요" }).click();
    const save = card.getByRole("button", { name: "파일만 받기" });
    const fill = async (label, value, nth = 0) => card.getByLabel(label, { exact: true }).nth(nth).fill(value);
    await fill("이름", "홍길동");
    await fill("주민등록번호", "900101-1234567");
    await fill("홈택스 아이디", "demo1234");
    await fill("휴대전화", "010-1234-5678");
    await fill("주소", "서울특별시 예시구 가상로 12");
    await fill("사업자등록번호", "120-81-47521");
    assert.ok(await save.isDisabled(), "가족의 번호가 빠지면 만들 수 없다");
    await fill("이름", "이예시", 1);
    // 60세가 안 된 부모님: 저장하고 고칠 곳을 말한 뒤 그 칸만 다시 적는다.
    await fill("주민등록번호", "800505-2345678", 1);
    await look("income-file-first", card);
    await save.click();
    await card.getByRole("alert").getByText(/60세가 안 되어/).waitFor();
    assert.equal(await card.getByLabel("이름", { exact: true }).inputValue(), "이예시");
    assert.equal(await card.getByLabel("사업자등록번호").count(), 0, "한 번 적은 번호는 다시 묻지 않는다");
    await fill("주민등록번호", "500505-2345678", 1);
    const [download] = await Promise.all([page.waitForEvent("download"), save.click()]);
    assert.equal(download.suggestedFilename(), "20261231.C110700.04");
    const bytes = await readFile(await download.path());
    assert.equal(bytes.toString("latin1", 0, 9), "51C110700");
    assert.equal(bytes.toString("latin1", 26, 28), "03");
    await card.getByText(/지방소득세도 신고해야/).waitFor();
    assert.equal(await card.getByLabel("홈택스 아이디").count(), 0);
    await look("income-file-ready", card);
    // 주민등록번호는 화면과 장부 응답 어디에도 돌아오지 않는다.
    for (const url of ["/api/efile-income", "/api/state"]) assert.doesNotMatch(await (await page.request.get(base + url)).text(), /9001011234567|900101-1234567|5005052345678/);
    await card.getByRole("button", { name: "홈택스에 올리기" }).click();
    await card.getByText("크롬이나 엣지를 찾지 못했어요").waitFor();
    await card.getByRole("button", { name: "저장한 주민등록번호와 파일 지우기" }).click();
    await card.getByLabel("홈택스 아이디").waitFor();
    assert.equal((await page.request.get(`${base}/api/efile-income/20261231.C110700.04`)).status(), 404);
  } finally {
    Date.now = now;
    if (chromePath === undefined) delete process.env.TAXFLOW_CHROME_PATH; else process.env.TAXFLOW_CHROME_PATH = chromePath;
  }
}

/** 연도·업종·날짜처럼 앱이 알 수 있는 것은 사용자가 다시 고르지 않는다. */
export async function smooth({ page, base, state, seed, today, api, look }) {
  const { createPersonalBook } = await import("@taxflow/tax-core");
  const now = Number(today.slice(0, 4)), before = now - 3;
  state.mode = "personal";
  state.personal = createPersonalBook(today);
  await seed();
  await page.goto(base);
  const year = page.getByLabel("소득 연도");
  assert.notEqual(await year.inputValue(), String(before));
  const card = `카드이용내역\n이용일,가맹점,이용금액,승인번호\n${before}-05-02,마트,5000,666666\n`;
  await page.getByTestId("file-input").setInputFiles({ name: "카드.csv", mimeType: "text/csv", buffer: Buffer.from(card) });
  await page.getByText(`소득 연도를 ${before}년으로 맞췄어요`).waitFor();
  assert.equal(await year.inputValue(), String(before));
  // 직접 고른 연도는 다시 옮기지 않는다.
  await year.selectOption(String(now));
  await page.waitForFunction(value => document.querySelector("select.year")?.value === value, String(now));
  await page.getByTestId("file-input").setInputFiles({ name: "카드2.csv", mimeType: "text/csv", buffer: Buffer.from(card.replace("666666", "777777")) });
  await page.locator(".report .good").waitFor();
  assert.equal((await api("/api/state")).personal.year, now);

  state.personal = createPersonalBook(today);
  state.personal.year = 2025;
  state.personal.pays.push({ id: "f", docIds: [], kind: "freelance", date: "2025-07-01", payer: "합성미디어", gross: 20_000_000, tax: 600_000, pension: 0, health: 0, employment: 0 });
  await seed();
  await page.goto(base);
  await page.getByRole("heading", { name: "어떤 일을 하세요?" }).waitFor();
  await page.getByRole("button", { name: "33개 더 보기" }).click();
  await look("jobs");
  await page.getByRole("button", { name: "보험설계사" }).click();
  await page.getByText(/3,600만원 이상/).waitFor();
  Object.assign(state.personal.answers, { job: "freelancer", freelanceCode: "940906", bigFreelance: false, spouse: false, olderChildren: 0,
    youngerChildren: 0, parents: 0, siblings: 0, elder: 0, disabled: 0, woman: false, married: false });
  await seed();
  await page.goto(base);
  const next = page.getByRole("link", { name: "신고 파일 만들기" });
  assert.doesNotMatch(await next.getAttribute("class"), /weak/);
  await look("personal-next");
  await next.click();
  await page.getByRole("heading", { name: "알아 두세요" }).waitFor();
  await look("personal-notes");

  state.mode = "business";
  const rows = state.business.entries.filter(e => e.direction === "purchase" && !e.check && !e.gift).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 2);
  for (const row of rows) Object.assign(row, { merchant: "합성 문구", merchantNo: "", edited: false, account: "supplies", use: "business" });
  await seed();
  await page.goto(`${base}/files`);
  const months = page.getByLabel("볼 달");
  const pick = await months.locator("option").nth(1).textContent();
  await months.selectOption({ label: pick });
  assert.deepEqual(await page.locator(".month h2").allTextContents(), [pick]);
  await look("months");
  await months.selectOption("");
  await page.locator(".rows").getByText("합성 문구").first().click();
  await page.getByRole("dialog").getByRole("button", { name: "개인용" }).click();
  await page.getByText("같은 거래처 1건도 똑같이 바꿨어요").waitFor();
  await page.keyboard.press("Escape");

  await page.getByText("거래 직접 적기").click();
  const date = page.locator("dialog [name=date]");
  await date.fill(today);
  await page.getByRole("button", { name: "다음 날" }).click();
  assert.equal(await date.inputValue(), today);
  await page.getByRole("button", { name: "하루 전" }).click();
  await page.locator("[name=total]:focus").fill("31000");
  await look("day-step");
  await page.keyboard.press("Enter");
  await page.getByText(/총 1건/).waitFor();
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  assert.equal(await date.inputValue(), yesterday);
  assert.ok((await api("/api/state")).business.entries.some(e => e.manual && e.total === 31_000 && e.date === yesterday));

  // 세금계산서를 받고 카드로 낸 거래는 한 번만 세고, 따로 산 것이면 바로 되살린다.
  const { PAID_INVOICE } = await import("@taxflow/tax-core");
  const source = state.business.entries.find(e => e.direction === "purchase" && !e.check);
  state.business.entries.push({ ...source, id: "paid", date: yesterday, merchant: "합성 전자", merchantNo: "", sources: undefined, evidence: "card", check: PAID_INVOICE });
  await seed();
  await page.goto(`${base}/files`);
  await page.getByRole("button", { name: /합성 전자/ }).filter({ hasText: "이미 포함" }).click();
  await look("paid-invoice");
  await page.getByRole("button", { name: "따로 산 거래예요" }).click();
  await page.getByRole("button", { name: "따로 산 거래예요" }).waitFor({ state: "detached" });
  assert.equal((await api("/api/state")).business.entries.find(e => e.id === "paid").check, undefined);

  await page.goto(`${base}/settings#newborn`);
  await page.getByLabel(/태어나거나 입양한 아이/).selectOption({ label: "첫째" }).catch(() => page.getByRole("button", { name: "첫째" }).click());
  await look("settings-money");

  // 성실사업자라고 답한 뒤에만 월세·의료비·교육비 칸이 나온다.
  assert.equal(await page.getByLabel("사는 집 월세 (무주택)").count(), 0);
  await page.locator("#faithful select").selectOption("true");
  await page.getByLabel("사는 집 월세 (무주택)").fill("6000000");
  await page.keyboard.press("Tab");
  await page.waitForFunction(async () => (await (await fetch("/api/state")).json()).business.answers.rentPaid === 6_000_000);
  await page.locator("#faithful").scrollIntoViewIfNeeded();
  await look("settings-faithful", page.locator("#faithful"));
}

/** 잘못 누른 답은 알림의 되돌리기 한 번으로 원래 질문으로 돌아간다. */
export async function answerUndo({ page, base, seed, api }) {
  await seed();
  await page.goto(base);
  const title = await page.locator("#question-title").textContent();
  const before = (await api("/api/state")).business.answers;
  await page.locator(".question .choice").first().click();
  await page.getByText(/로 답했어요/).waitFor();
  await page.waitForFunction(old => document.querySelector("#question-title")?.textContent !== old, title);
  await page.getByRole("button", { name: "되돌리기" }).click();
  await page.waitForFunction(old => document.querySelector("#question-title")?.textContent === old, title);
  assert.deepEqual((await api("/api/state")).business.answers, before);
  // 확인할 거래는 맨 위 단추로 이어서 답하고, 찾는 말에 맞는 거래가 없으면 한 번에 전체로 돌아간다.
  await page.goto(`${base}/files?show=review`);
  await page.getByRole("button", { name: /이어서 확인하기/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "개인용" }).click();
  await page.getByText(/개인용으로 뺐어요/).waitFor();
  await page.goto(`${base}/files`);
  await page.getByRole("searchbox", { name: "거래 찾기" }).fill("없는가게");
  await page.getByRole("button", { name: "모든 거래 보기" }).click();
  await page.locator(".month").first().waitFor();
}

/** 면세사업자: 신고 파일과 계산서 합계표를 한 번에 받고, 1인 미디어는 채널 칸만 더 적는다. */
export async function exemptFile({ page, base, state, seed, today, look }) {
  const book = state.business;
  const row = (id, direction, evidence, total, more) => ({ id, docIds: [], date: "2026-05-10", direction, merchant: "가상" + id, total, supply: total, vat: 0,
    evidence, account: direction === "sale" ? "sales" : "goods", use: "business", reason: "", ...more });
  book.period = { year: 2026, half: 2 };
  Object.assign(book, { docs: [], pastVat: {}, pastAnswers: {} });
  Object.assign(book.answers, { taxpayerChanged: false });
  Object.assign(book.profile, { name: "가상서점", owner: "김가상", bizNo: "0009000001", openDate: "2024-01-01", birth: "1985-01-01", phone: "0212345678", taxOffice: "",
    address: "가상로 1", bizType: "소매업", bizItem: "서적", industryCode: "523111", taxpayer: "exempt" });
  book.entries = [row("책방", "sale", "invoice", 1_200_000, { electronic: true, merchantNo: "0009100008" }), row("손님", "sale", "card", 3_300_000),
    row("출판", "purchase", "invoice", 700_000, { electronic: true, merchantNo: "0009200005" }), row("출판", "purchase", "invoice", 90_000, { id: "종이", electronic: false, merchantNo: "0009200005" })];
  const got = [];
  page.on("download", file => got.push(file.suggestedFilename()));
  const open = async () => {
    await seed();
    await page.goto(`${base}/forms/exempt-status`);
    await page.getByText("신고 파일로 받기").click();
  };
  await open();
  const panel = page.locator("details.efile");
  if (today < "2027-01-01" || today > "2027-02-10") return void await panel.locator(".note").first().waitFor();
  await page.getByLabel("대표자 주민등록번호").fill("8501011000000");
  await page.getByLabel("홈택스 아이디").fill("sample1");
  await page.getByLabel(/^계산서 합계표/).selectOption("02");
  await page.getByLabel("사업장 우편번호").fill("12345");
  await page.getByLabel("관할 세무서").selectOption({ label: "북대전세무서" });
  await page.getByLabel(/^전자계산서 전송/).selectOption("late");
  await page.getByRole("button", { name: /05\.10 가상출판/ }).click();
  await look("exempt-file", panel);
  await page.getByRole("button", { name: "파일 받기" }).click();
  await page.getByText("신고 파일과 계산서 합계표를 받았어요").waitFor();
  assert.deepEqual(got.map(name => name.replace(/^\d{8}/, "")).sort(), ["C102400.01", "H0009000.001"]);

  Object.assign(book.profile, { bizType: "서비스", bizItem: "1인 미디어", industryCode: "940306" });
  book.entries = [row("플랫폼", "sale", "none", 1_200_000)];
  got.length = 0;
  await open();
  await page.getByLabel("대표자 주민등록번호").fill("8501011000000");
  await page.getByLabel("홈택스 아이디").fill("sample1");
  await page.getByLabel("채널 이름").fill("모의채널");
  await page.getByLabel("채널 주소").fill("https://example.invalid/a");
  await page.getByLabel("플랫폼").selectOption({ label: "유튜브" });
  await page.getByLabel("채널을 만든 날").fill("2024-03-15");
  await page.getByLabel(/^뗀 세금/).fill("0");
  await look("exempt-channel", panel);
  await page.getByRole("button", { name: "파일 받기" }).click();
  await page.getByText("신고 파일을 받았어요").waitFor();
  assert.equal(got.length, 1);
}

/** 2.12의 종합소득세 화면: 개인 장부의 월급 옮기기, 신고 뒤 지방소득세, 어림한 환급, 기한 후 신고, 인쇄가 안 되는 브라우저 */
export async function incomeYear({ page, base, state, seed, api, look }) {
  const { calculateIncome, createBook, markFiled } = await import("@taxflow/tax-core");
  const book = state.business, pay = state.personal.pays[0], year = book.period.year;
  assert.equal(state.personal.year, year);
  pay.settledTax = 700_000;
  await seed();
  await page.goto(`${base}/settings`);
  const open = page.getByRole("button", { name: "개인 장부에서 가져오기" }), sheet = page.getByRole("dialog", { name: `개인 장부의 ${year}년 월급` });
  const answers = async () => (await api("/api/state")).business.answers;
  await open.click();
  const gross = sheet.getByRole("button", { name: /^총급여/ });
  assert.deepEqual([await gross.textContent(), await gross.getAttribute("aria-pressed")], ["총급여46,000,000원", "true"]);
  await look("wage-import");
  await sheet.getByRole("button", { name: "가져오기", exact: true }).click();
  await page.getByText("월급을 가져왔어요").waitFor();
  const moved = await answers();
  assert.deepEqual([moved.wageGross, moved.wageTax, moved.wagePension, moved.wageHealth, moved.wageEmployment], [46_000_000, 700_000, 2_070_000, 1_840_000, 414_000]);
  assert.equal(await open.count(), 0, "옮길 것이 없으면 버튼도 없다");
  await page.getByRole("button", { name: "되돌리기", exact: true }).click();
  await open.waitFor();
  assert.ok((await answers()).wageGross == null);
  // 적어 둔 금액은 지금 값을 보이고, 고르지 않으면 바꾸지 않는다.
  book.answers.wageGross = 45_000_000;
  await seed();
  await page.reload();
  await open.click();
  assert.deepEqual([await gross.textContent(), await gross.getAttribute("aria-pressed")], ["총급여46,000,000원 · 지금 45,000,000원", "false"]);
  await sheet.getByRole("button", { name: "가져오기", exact: true }).click();
  await sheet.waitFor({ state: "detached" });
  assert.deepEqual([(await answers()).wageGross, (await answers()).wageTax], [45_000_000, 700_000]);

  // 부가세를 마치면 소득세가 앞에 오고, 어림한 금액 아래에 신고서의 금액이 있다.
  book.answers.wageGross = null;
  markFiled(book, "vat", true, 0);
  await seed();
  await page.goto(base);
  const owed = Math.abs(calculateIncome(book).payable);
  await page.getByText(`신고서에는 ${owed.toLocaleString("ko-KR")}원으로 적혀요.`).waitFor();
  assert.equal(await page.getByRole("link", { name: "위택스 열기" }).count(), 0);
  await look("income-home");
  markFiled(book, "income", true, owed);
  await seed();
  await page.reload();
  await page.getByText(/위택스에서 따로 신고해야 끝나요/).waitFor();
  assert.equal(await page.getByRole("link", { name: "위택스 열기" }).getAttribute("href"), "https://www.wetax.go.kr");
  await look("income-filed");

  // 인쇄를 막는 브라우저에서는 새 탭으로 연다.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${base}/forms/vat`);
  const print = page.getByRole("button", { name: "서식 인쇄" });
  await print.waitFor();
  await page.evaluate(() => Object.defineProperty(document.querySelector("iframe"), "contentWindow", { value: { focus() {}, print() { throw new Error("막힘"); } } }));
  const [tab] = await Promise.all([page.waitForEvent("popup"), print.click()]);
  await tab.close();
  await page.getByText(/새 탭에 연 서식에서 인쇄해 주세요/).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });

  // 월급과 프리랜서 수입을 합치는데 결정세액을 모른다.
  delete pay.settledTax;
  state.mode = "personal";
  state.personal.pays.push({ ...pay, id: "free", kind: "freelance", payer: "가상개발", gross: 5_000_000, tax: 150_000, pension: 0, health: 0, employment: 0 });
  state.personal.answers.job = "both";
  await seed();
  await page.goto(base);
  await page.getByText(/결정세액 확인 전/).waitFor();
  await page.getByRole("link", { name: "결정세액 적기" }).waitFor();
  await look("income-guess");

  // 지난해 수입이 많은 프리랜서는 영수증이 있는 임차료·인건비를 적어 비용으로 뺀다.
  state.personal.pays = [{ ...state.personal.pays.at(-1), gross: 50_000_000, tax: 1_500_000 }, { ...state.personal.pays.at(-1), id: "last", date: `${year - 1}-07-01`, gross: 50_000_000, tax: 1_500_000 }];
  Object.assign(state.personal.answers, { job: "freelancer", freelanceCode: "940926", bigFreelance: null });
  await seed();
  await page.goto(base);
  await page.getByRole("link", { name: "임차료·인건비 적기" }).click();
  const costs = page.getByLabel(/^일에 쓴 임차료·인건비·재료비/);
  await costs.fill("10000000");
  await costs.press("Tab");
  await page.waitForFunction(async () => (await (await fetch("/api/state")).json()).personal.answers.freelanceCosts === 10_000_000);
  await look("freelance-costs", page.locator("section.card").filter({ has: costs }));
  await page.goto(base);
  await page.getByRole("link", { name: "임차료·인건비 고치기" }).waitFor();

  // 기한이 지난 해의 돌려받는 신고
  const late = createBook("2025-12-31");
  Object.assign(late.profile, { ...book.profile, taxpayer: "general", bizNo: "123-45-67891", bizType: "제조업", bizItem: "목공예", industryCode: "202200", openDate: "2020-03-02", closeDate: "" });
  Object.assign(late.answers, { dependents: 0, children: 0, incomePrepaid: 3_000_000, pensionSavings: 0, retirementPension: 0, yellowUmbrella: 0, nationalPension: 0, healthInsurance: 0, vatPrepaid: 0, vehicle: "deductible" });
  late.entries = [["sale", "sales", 40_000_000], ["purchase", "goods", 15_000_000]].map(([direction, account, supply], i) => ({ id: `e${i}`, docIds: [], date: "2025-09-10", merchant: "가상거래처", direction,
    evidence: "tax_invoice", electronic: true, supply, vat: supply / 10, total: supply * 1.1, account, use: "business", reason: "" }));
  Object.assign(state, { mode: "business", business: late });
  await seed();
  await page.goto(`${base}/forms/income`);
  const card = page.getByRole("region", { name: "홈택스에 올리기", exact: true });
  const confirm = card.getByRole("button", { name: "아직 신고하지 않았어요" });
  await confirm.waitFor();
  await look("owner-late", card);
  await confirm.click();
  await card.getByText(/^기한 후 신고 숫자와/).waitFor();
  const save = card.getByRole("button", { name: "파일만 받기" });
  await card.getByLabel("주민등록번호", { exact: true }).fill("900101-1234567");
  await card.getByLabel("홈택스 아이디").fill("demo1234");
  if (await card.getByLabel("휴대전화").count()) await card.getByLabel("휴대전화").fill("010-1234-5678");
  await card.getByLabel("집 주소").fill("강원특별자치도 예시군 가상로 1");
  const [download] = await Promise.all([page.waitForEvent("download"), save.click()]);
  assert.match(download.suggestedFilename(), /^\d{8}\.C110700\.04$/);
  assert.equal((await readFile(await download.path())).toString("latin1", 26, 28), "03");
}
