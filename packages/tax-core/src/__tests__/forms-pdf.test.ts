import { expect, it, vi } from "vitest";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { PDFFont } from "pdf-lib";
import { renderForm } from "../../../../services/api/src/forms-pdf";
import type { Workspace } from "../../../../services/api/src/store";
import { businessForms, createBook, createPersonalBook, type Entry, type FormId } from "../index";

const date = "2026-09-21";
const fresh = (): Workspace => ({ version: 2, mode: "business", business: createBook(date), personal: createPersonalBook(date) });
function entry(i: number, patch: Partial<Entry> = {}): Entry {
  const vat = 10_000 - i;
  return { id: String(i), docIds: [], date, direction: "purchase", merchant: `합성${i}`, merchantNo: `000-00-${String(i).padStart(5, "0")}`,
    evidence: "tax_invoice", electronic: false, account: "goods", use: "business", reason: "", supply: vat * 10, vat, total: vat * 11, ...patch };
}

// 저장된 PDF의 마지막 글꼴(서식 위에 쓴 값)만 읽고 원본 그림의 좌표로 환산한다.
async function read(id: FormId, state: Workspace) {
  const { bytes } = await renderForm(id, state, "2027-01-20");
  const task = getDocument({ data: bytes, verbosity: 0 });
  try {
    const doc = await task.promise;
    const pages = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const scale = id === "income" ? (n === 1 ? 1.4 : 1.5) : id === "ledger" ? 1.5 : 1.7;
      const text = (await page.getTextContent()).items.filter(t => "str" in t).filter(t => t.str.trim());
      const cells = text.filter(t => t.fontName === text.at(-1)?.fontName).map(t => ({
        value: t.str.replace(/[ ,]/g, ""), left: t.transform[4] * scale, right: (t.transform[4] + t.width) * scale,
        y: (page.view[3]! - t.transform[5] - t.height * 0.35) * scale, size: t.height,
      }));
      const at = (y: number, left = 0, right = 1000) => cells.filter(c => Math.abs(c.y - y) < 4 && c.left >= left && c.right <= right).map(c => c.value).join("");
      pages.push({ cells, at });
    }
    return pages;
  } finally { await task.destroy(); }
}

it("개업일과 12자리 부가세 금액, 긴 이름을 원본 칸 안에 찍는다", async () => {
  const state = fresh();
  Object.assign(state.business.profile, { name: "아주긴합성상호".repeat(4) + "🌼끝", owner: "Example Long English Family Name", openDate: "2026-08-19", industryCode: "123456" });
  state.business.entries.push(entry(1, { direction: "sale", supply: 888_888_888_888, vat: 88_888_888_888 }));
  const [vat] = await read("vat", state);
  expect.soft(vat!.at(181)).toBe("202628191231");
  expect.soft(vat!.at(1227, 372, 449)).toBe("888888888888");
  expect.soft(vat!.cells.every(c => c.size >= 5.99 && c.right < 915)).toBe(true);
  expect(vat!.cells.filter(c => c.left >= 235 && c.right <= 393 && Math.abs(c.y - 206) < 10).map(c => c.value).join("")).toMatch(/^아주긴.*끝$/);
});

it.each([1, 5, 6, 15, 16, 21, 42])("%i건의 매입처·카드 명세와 표지 합계, 연속 번호가 화면과 같다", async count => {
  const state = fresh();
  for (let i = 1; i <= count; i++) state.business.entries.push(entry(i), entry(i, { evidence: "card" }));
  const forms = businessForms(state.business);
  const spy = vi.spyOn(PDFFont.prototype, "getCharacterSet");
  try {
    for (const id of ["purchase-invoices", "card-slips"] as const) {
      const card = id === "card-slips";
      const pages = await read(id, state);
      const [first, rest] = card ? [15, 26] : [5, 15];
      expect(pages).toHaveLength(1 + Math.ceil(Math.max(0, count - first) / rest));
      const lines = forms.find(f => f.id === id)!.lines;
      const total = lines.at(-1)!;
      const cover = pages[0]!.at;
      expect(cover(card ? 493 : 584, card ? 513 : 418, card ? 694 : 668)).toBe(String(total.amount));
      expect(cover(card ? 493 : 584, card ? 694 : 668)).toBe(String(total.tax));
      let sum = 0, tax = 0;
      for (let i = 0; i < count; i++) {
        const back = i >= first;
        const page = pages[back ? 1 + Math.floor((i - first) / rest) : 0]!;
        const y = back ? (card ? 458 : 404) + (i - first) % rest * (card ? 29.95 : 45.4) : (card ? 805 : 1068) + i * (card ? 34.8 : 34.75);
        if (back) expect(page.at(y, 98, 143)).toBe(String(i + 1));
        const middle = card ? (back ? 790 : 783) : (back ? 616 : 626);
        const amount = Number(page.at(y, card ? 610 : 407, middle));
        const vat = Number(page.at(y, middle, card ? 915 : 835));
        expect([amount, vat]).toEqual([entry(i + 1).supply, entry(i + 1).vat]);
        if (!card) expect.soft(lines[i]).toMatchObject({ no: String(i + 1), amount, tax: vat });
        sum += amount;
        tax += vat;
      }
      expect([sum, tax]).toEqual([total.amount, total.tax]);
    }
    expect(spy).toHaveBeenCalledTimes(2);
  } finally { spy.mockRestore(); }
}, 15000);
