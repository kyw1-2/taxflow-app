import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

export async function transfer({ page, base, state, look }) {
  const original = state.business.profile.name;
  await page.route("**/api/backup.zip", r => r.fulfill({ contentType: "application/zip", body: "synthetic archive" }));
  await page.route("**/api/restore", route => {
    assert.equal(route.request().method(), "POST");
    assert.match(route.request().postDataBuffer().toString(), /name="file"; filename="backup.zip"/);
    state.business.profile.name = "옮긴 가게";
    return route.fulfill({ json: state });
  });
  await page.route("**/api/undo", route => {
    state.business.profile.name = original;
    return route.fulfill({ json: state });
  });
  await page.goto(`${base}/settings`);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "백업 받기" }).click()]);
  assert.equal(download.suggestedFilename(), "backup.zip");
  await look("transfer");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "백업 넣기" }).click()]);
  await chooser.setFiles({ name: "backup.zip", mimeType: "application/zip", buffer: Buffer.from("synthetic archive") });
  const back = page.getByRole("button", { name: "되돌리기", exact: true });
  await back.waitFor();
  const name = page.getByLabel("상호", { exact: true });
  assert.equal(await name.inputValue(), "옮긴 가게");
  await back.click();
  await page.getByText("되돌렸어요").waitFor();
  assert.equal(await name.inputValue(), original);
}

export async function home({ page, base, state, look }) {
  await page.goto(base);
  await page.locator(".hero ~ details.more").waitFor();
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
  assert.match(calendar, /SUMMARY:부가세 신고 마감\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n$/);
  state.mode = "personal";
  await page.route("**/api/personal", r => {
    assert.equal(r.request().method(), "PATCH");
    assert.deepEqual(r.request().postDataJSON(), { year: 2025 });
    state.personal.year = 2025;
    return r.fulfill({ json: state });
  });
  await page.reload();
  await page.getByText("소득세 계산 내역").click();
  await page.getByText("결정세액", { exact: true }).waitFor();
  await look("personal-home");
  await page.getByLabel("소득 연도").selectOption("2025");
  await page.locator(".hero-wait").waitFor();
  assert.equal(await page.getByLabel("소득 연도").inputValue(), "2025");
}

export async function profile({ page, base, state, look }) {
  Object.assign(state.business.profile, { name: "", owner: "", address: "", bizNo: "" });
  const patches = [];
  await page.route("**/api/forms/*.pdf*", r => r.fulfill({ contentType: "text/html", body: "합성 서식" }));
  await page.route("**/api/profile", route => {
    const patch = route.request().postDataJSON();
    patches.push(patch);
    if (patch.bizNo) return route.fulfill({ status: 400, json: { message: "번호 확인" } });
    Object.assign(state.business.profile, patch);
    return route.fulfill({ json: state });
  });
  await page.goto(`${base}/forms/vat`);
  const number = page.getByLabel("사업자등록번호", { exact: true });
  const name = page.getByLabel("상호", { exact: true });
  await name.fill("합성 가게 ");
  await number.fill("123");
  await page.getByLabel("대표자 이름").fill("합성인");
  await look("profile", name);
  await number.press("Enter");
  await page.getByText("번호 확인").waitFor();
  assert.equal(await name.inputValue(), "합성 가게 ");
  await number.fill("");
  await page.getByText("적은 칸 저장").click();
  await name.waitFor({ state: "hidden" });
  assert.deepEqual(patches, [{ name: "합성 가게", owner: "합성인", bizNo: "123" }, { name: "합성 가게", owner: "합성인" }]);
  assert.equal(await page.locator(".profile-fields input").count(), 2);
}

export async function copyForms({ page, base, look }) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async text => { window.copied = text; } } });
  });
  await page.route("**/api/forms/*.pdf*", r => r.fulfill({ contentType: "text/html", body: "합성 서식" }));
  await page.route("**/api/forms.pdf?download=1", r => r.fulfill({ headers: { "Content-Disposition": "attachment; filename=forms.pdf" }, body: "test" }));
  await page.goto(`${base}/forms/vat`);
  const [pdf] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "모두 받기" }).click()]);
  assert.equal(pdf.suggestedFilename(), "forms.pdf");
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

export async function cash({ page, base, state, look }) {
  const sent = [];
  const sample = state.business.entries[0];
  Object.assign(state.business, { entries: [], docs: [], demo: false });
  await page.route("**/api/entries", route => {
    const data = route.request().postDataJSON();
    sent.push(data);
    state.business.entries.push({ ...sample, ...data, id: `sale-${sent.length}`, merchant: data.merchant || "현금 매출", docIds: [] });
    return route.fulfill({ json: state });
  });
  await page.goto(`${base}/files`);
  await page.getByText("거래 직접 적기").click();
  const amount = page.locator("[name=total]:focus");
  await amount.fill("18000");
  await look("cash");
  await amount.press("Enter");
  await page.getByText(/총 1건/).waitFor();
  assert.equal(await amount.inputValue(), "");
  assert.deepEqual(sent, [{ direction: "sale", date: state.today, total: 18000, evidence: "etc", merchant: "" }]);
  await amount.fill("26000");
  await page.getByLabel("거래처 (선택)").fill("합성상사");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await page.getByText(/총 2건/).waitFor();
  assert.equal(sent[1].merchant, "합성상사");
  await page.keyboard.press("Escape");
  await page.getByText("현금 매출").waitFor();
  await page.goto(base);
  await page.locator(".hero").waitFor();
  state.mode = "personal";
  await page.goto(`${base}/files`);
  await page.getByText("금액 직접 적기").waitFor();
  assert.equal(await page.getByText("거래 직접 적기").count(), 0);
}

export async function materials({ page, base, state, look }) {
  // 공통 틀은 빈 배열을 준다. 브라우저에서만 합성 목록으로 바꾼다.
  await page.route(/\/tax-core\/src\/materials\.ts(\?.*)?$/, r => r.fulfill({ contentType: "text/javascript", body: `
    export const businessMaterials = book => book.fixture ?? [];
    export const personalMaterials = book => book.fixture ?? [];
  ` }));
  await page.goto(base);
  await page.locator(".hero").waitFor();
  assert.equal(await page.locator(".materials").count(), 0);
  const rows = ["done", "maybe", "missing"].map((status, i) => ({ id: status, state: status, title: ["등록증", "임대차 계약서", "9월 카드 이용내역"][i],
    skippable: i === 2, why: "9월 내역이 없어요.", how: "카드사 앱 → 이용내역 → 엑셀 받기" }));
  state.business.fixture = rows;
  await page.route("**/api/materials/missing/skip", route => {
    assert.equal(route.request().method(), "POST");
    state.business.fixture = rows.slice(0, 2);
    return route.fulfill({ json: state });
  });
  await page.route("**/api/undo", route => { state.business.fixture = rows; return route.fulfill({ json: state }); });
  await page.reload();
  const first = page.locator(".materials summary").first();
  assert.equal(await first.textContent(), rows[2].title);
  assert.equal(await page.locator(".materials li").isVisible(), false);
  await first.click();
  await page.locator(".materials details[open]").getByText(rows[2].how).waitFor();
  await look("materials", first);
  const chooser = page.waitForEvent("filechooser");
  await page.locator(".materials").getByRole("button", { name: "자료 올리기", exact: true }).click();
  assert.ok((await chooser).isMultiple());
  await page.getByRole("button", { name: "해당 없음", exact: true }).click();
  await page.getByText(rows[2].title, { exact: true }).waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "되돌리기" }).click();
  await page.getByText(rows[2].title, { exact: true }).waitFor();
  state.mode = "personal";
  state.personal.fixture = [rows[0]];
  await page.reload();
  await page.getByText("준비한 자료 1개").click();
  assert.equal(await page.locator(".materials summary").count(), 1);
  assert.ok(await page.locator(".materials li").isVisible());
}

export async function lockedFiles({ page, base, state, look }) {
  const sent = [];
  await page.route("**/api/documents", route => {
    const body = route.request().postDataBuffer().toString();
    const name = body.match(/filename="([^"]+)"/)[1];
    const password = body.indexOf('name="password"');
    assert.ok(password < body.indexOf('name="files"'));
    assert.equal(body.match(/filename=/g).length, 1);
    sent.push([name, password >= 0]);
    const done = name => ({ name, status: "done", message: name });
    const results = name === "all.zip" ? [done("one.csv"), done("two.csv")]
      : !name.endsWith(".pdf") || body.includes("synthetic-ok") ? [done(name)]
      : [{ name, status: "failed", reason: "password", message: password >= 0 ? "암호가 맞지 않아요" : "암호 필요" }];
    return route.fulfill({ json: { results, state } });
  });
  await page.goto(`${base}/files`);
  const input = page.getByTestId("file-input");
  assert.match(await input.getAttribute("accept"), /\.zip/);
  await input.setInputFiles(["a.pdf", "b.pdf", "all.zip"].map(name => ({ name, mimeType: "application/octet-stream", buffer: Buffer.from(name) })));
  await page.getByText("2개를 읽어서 넣었어요").waitFor();
  await look("locked", page.locator(".report"));
  const field = page.getByLabel("파일 암호");
  await field.fill("synthetic-wrong");
  await field.press("Enter");
  await page.getByText("암호가 맞지 않아요").waitFor();
  assert.equal(await field.inputValue(), "");
  await field.fill("synthetic-ok");
  await field.press("Enter");
  await page.getByText("4개를 읽어서 넣었어요").waitFor();
  assert.deepEqual(sent, [["a.pdf", false], ["b.pdf", false], ["all.zip", false], ["a.pdf", true], ["b.pdf", true], ["a.pdf", true], ["b.pdf", true]]);
  assert.equal(await page.evaluate(() => /synthetic-/.test(JSON.stringify([localStorage, sessionStorage]))), false);
  await page.evaluate(() => {
    const file = name => ({ name, isFile: true, file: ok => ok(new File([name], name)) });
    const folder = batches => ({ name: "folder", isDirectory: true, createReader: () => ({ readEntries: ok => ok(batches.shift() ?? []) }) });
    const root = folder([[file("first.csv"), file(".hidden.pdf")], [folder([[file("second.csv")]])]]);
    const event = new Event("drop");
    Object.defineProperty(event, "dataTransfer", { value: { types: ["Files"], items: [{ kind: "file", webkitGetAsEntry: () => root }] } });
    window.dispatchEvent(event);
  });
  await page.getByText("2개를 읽어서 넣었어요").waitFor();
  assert.deepEqual(sent.slice(7), [["first.csv", false], ["second.csv", false]]);
}

export async function reviews({ page, base, state, look }) {
  const sample = state.business.entries[0];
  const rows = state.business.entries = ["금액 확인", "구분 확인"].map((check, i) => ({
    ...sample, check, id: `row${i}`, merchant: `합성 가게 ${i}`, use: "business", date: state.today,
    supply: 12000, vat: 1200, total: 13200, docIds: ["receipt"],
  }));
  state.business.docs = [{ ...state.business.docs[0], id: "receipt", size: 100, ext: "png", name: "거래.png" }];
  const image = await page.evaluate(() => {
    const paper = document.createElement("canvas"); paper.width = 480; paper.height = 440;
    const c = paper.getContext("2d"); c.fillStyle = "white"; c.fillRect(0, 0, 480, 440);
    c.fillStyle = "black"; c.font = "24px sans-serif";
    ["합성 가게", "2026-10-14", "공급가액  12,000", "부가세   1,200", "합계   13,200"].forEach((s, i) => c.fillText(s, 64, 64 + i * 72));
    return paper.toDataURL().split(",")[1];
  });
  await page.route("**/api/documents/receipt/file", r => r.fulfill({ contentType: "image/png", body: Buffer.from(image, "base64") }));
  const saved = [];
  await page.route("**/api/entries/*", route => {
    const row = rows.find(row => route.request().url().endsWith(row.id));
    saved.push(route.request().postDataJSON()); delete row.check;
    return route.fulfill({ json: state });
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
  state.mode = "personal";
  const personal = [state.personal.pays[0], state.personal.items[0]];
  for (const row of personal) Object.assign(row, { check: "거래일 확인", dateMissing: true });
  await page.route(/\/api\/(pays|items)\//, r => {
    delete personal.find(row => r.request().url().endsWith(row.id)).check;
    return r.fulfill({ json: state });
  });
  await page.reload();
  await page.locator(".rows button").first().press("Enter");
  for (const row of personal) {
    await page.locator("[name=date]:focus").fill(row.date);
    await page.keyboard.press("Control+Enter");
    await page.locator(row.payer ? "[name=gross]" : "[name=amount]").waitFor({ state: "hidden" });
  }
  await page.getByText("확인을 모두 마쳤어요").waitFor();
}

export async function family({ page, base, state, look }) {
  state.mode = "personal";
  const patches = [];
  await page.route("**/api/personal", route => {
    const { answers } = route.request().postDataJSON();
    patches.push(answers);
    Object.assign(state.personal.answers, answers);
    return route.fulfill({ json: state });
  });
  await page.goto(base);
  const child = page.getByLabel(/자녀 · .*부터 출생/);
  assert.equal(await child.inputValue(), "1", "예전 답 유지");
  await look("family", page.locator(".family"));
  await page.getByRole("button", { name: "해당 없음", exact: true }).click();
  await page.getByRole("button", { name: /가족 공제 · 해당 없음/ }).click();
  assert.deepEqual(patches, [{ spouse: false, olderChildren: 0, youngerChildren: 0, parents: 0, married: false, newborn: null }]);
  await child.selectOption("2");
  await page.getByRole("button", { name: "소득이 적은 배우자" }).click();
  await page.getByRole("button", { name: "선택 저장" }).click();
  await page.getByRole("button", { name: /배우자.*2명.*바꾸기/ }).waitFor();
  assert.equal(patches.length, 2);
  await page.getByText(/올해 태어나거나/).waitFor();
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
      if (rect.width < 44 || rect.height < 44) issues.add(`${label} 44px 미만`);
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
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "백업 넣기" }).click()]);
  await chooser.setFiles({ name: "backup.zip", mimeType: "application/zip", buffer: await readFile(file) });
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
