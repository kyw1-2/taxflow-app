import assert from "node:assert/strict";

export async function undo({ page, base }) {
  await page.clock.install();
  await page.goto(`${base}/files`);
  const deleted = [];
  const watch = req => { if (req.method() === "DELETE") deleted.push(req.url()); };
  page.on("request", watch);
  const first = page.locator(".rows button").first();
  await first.focus();
  const title = await first.textContent();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "이 거래 지우기" }).press("Enter");
  const back = page.getByRole("button", { name: "되돌리기", exact: true });
  await back.press("Enter");
  await page.clock.runFor(11000);
  assert.equal(await first.textContent(), title);
  assert.deepEqual(deleted, []);
  await page.getByRole("button", { name: /올린 파일 \d/ }).click();
  await first.click();
  await page.getByRole("button", { name: "파일과 읽은 내용 지우기" }).click();
  await back.click();
  await page.clock.runFor(11000);
  assert.deepEqual(deleted, []);
  page.off("request", watch);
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
