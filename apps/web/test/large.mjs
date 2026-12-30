import assert from "node:assert/strict";
import { createDemoBook, createDemoPersonal } from "@taxflow/tax-core";

// journeys.mjs가 만든 격리 장부에서만 실행. 네트워크 시간과 브라우저에서 멈춘 시간을 구분한다.
export async function large(page, base, withWorkspace, rev) {
  const sample = createDemoBook("2026-12-30").entries.find(e => e.direction === "purchase" && e.use === "business");
  await withWorkspace(null, w => {
    w.mode = "business";
    w.business.entries = Array.from({ length: 1000 }, (_, i) => ({
      ...sample, id: `entry${i}`, merchant: `합성문구점${i}`, docIds: [], date: `2026-${String(7 + i % 6).padStart(2, "0")}-01`,
    }));
  });
  await page.goto(base);
  await page.locator(".hero").waitFor();
  const metrics = await page.evaluate(async () => {
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const one = selector => document.querySelector(selector);
    const rows = () => document.querySelectorAll(".rows button").length;
    const results = {};
    const measure = async (label, act, done) => {
      await frame(); await frame();
      const start = performance.now();
      act();
      await Promise.resolve();
      while (!done()) {
        if (performance.now() - start > 5000) throw new Error(`${label}: ${rows()}`);
        await frame();
      }
      document.body.getBoundingClientRect();
      (results[label] ??= []).push(Math.round(performance.now() - start));
    };
    await measure("first100", () => one('.tabs a[href="/files"]').click(), () => rows() === 100);
    for (let n = 200; n <= 1000; n += 100) {
      await measure("more", () => one("main .button.wide").click(), () => rows() === n);
    }
    for (let i = 0; i < 5; i++) {
      await measure("sheet", () => one(".rows button").click(), () => one("dialog[open]"));
      await measure("close", () => one(".sheet-head button").click(), () => !one("dialog[open]"));
    }
    const times = [await frame()];
    const transfer = new DataTransfer();
    for (let i = 1; i <= 6; i++) transfer.items.add(new File([`카드이용내역\n이용일,가맹점,이용금액,승인번호\n2026-07-05,추가문구점${i},11000,3456789${i}`], `카드${i}.csv`, { type: "text/csv" }));
    const input = one('input[type="file"]');
    input.files = transfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    do {
      times.push(await frame());
      if (times.at(-1) - times[0] > 30000) throw new Error("upload");
    } while (!one(".report"));
    times.push(await frame());
    results.upload = Math.round(times.at(-1) - times[0]);
    const gaps = times.slice(1).map((t, i) => t - times[i]);
    results.maxFrame = Math.round(Math.max(...gaps));
    results.over50 = gaps.filter(t => t > 50).length;
    const search = one('input[type="search"]');
    for (const word of ["합성", "합성문구점999", "", "합성문구점888", ""]) {
      await measure("search", () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(search, word);
        search.dispatchEvent(new Event("input", { bubbles: true }));
      }, () => word === "합성" ? !one("main").textContent.includes("추가문구점") : word ? rows() === 1 : rows() >= 100);
      if (word && !one(".rows button").textContent.includes(word)) throw new Error(`찾기: ${word}`);
    }
    return results;
  });
  assert.equal((await (await page.request.get(`${base}/api/state`)).json()).business.entries.length, 1006);
  console.log("1000건 · ms", JSON.stringify(metrics));
  if (!rev) {
    const buttons = page.locator(".rows button");
    assert.equal(await buttons.count(), 100);
    for (let n = 100; n <= 1000; n += 100) {
      await buttons.nth(n - 1).scrollIntoViewIfNeeded();
      await buttons.nth(Math.min(n + 100, 1006) - 1).waitFor({ state: "attached" });
    }
    assert.equal(await buttons.count(), 1006);
    const search = page.getByLabel("거래 찾기");
    await search.fill("합성문구점999");
    const single = page.locator(".rows button");
    await single.click();
    await page.locator("dialog.sheet").getByText("합성문구점999").waitFor();
    await page.keyboard.press("Escape");
    assert.ok(await single.evaluate(el => el === document.activeElement));
  }
  const item = createDemoPersonal("2026-12-30").items[0];
  await withWorkspace(null, w => {
    w.mode = "personal";
    w.personal.items = Array.from({ length: 1000 }, (_, i) => ({
      ...item, id: `item${i}`, name: `합성영수증${i}`, source: "receipt", docIds: [], amount: 10000 + i,
      date: `${w.personal.year}-01-01`,
    }));
  });
  await page.goto(`${base}/files`);
  await page.locator(".rows button").first().waitFor();
  console.log("개인 1000건 시트 · ms", await page.evaluate(async () => {
    const times = [];
    for (let i = 0; i < 5; i++) {
      await new Promise(requestAnimationFrame);
      const start = performance.now();
      document.querySelector(".rows button").click();
      await Promise.resolve();
      document.querySelector(".sheet-head").getBoundingClientRect();
      times.push(Math.round(performance.now() - start));
      document.querySelector(".sheet-head button").click();
    }
    return times;
  }));
}
