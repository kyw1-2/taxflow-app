import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { expect, it } from "vitest";
import { type DeductCategory, calculatePersonal, createBook, createPersonalBook, personalForms, simpleExpense } from "../index";
import { compareIncome, incomeFile, isBizNo, type IncomeSettings } from "../../../../services/api/src/efile-income";
import { renderForm } from "../../../../services/api/src/forms-pdf";
import type { Workspace } from "../../../../services/api/src/store";

const seed = 0x26_12_31, size = 80, today = "2026-05-10";
const biz = (nine: string) => Array.from({ length: 10 }, (_, d) => nine + d).find(isBizNo)!;

/** 3.3% 수입만 있거나 월급도 있는, 가족과 공제가 제각각인 지어낸 사람 */
function people() {
  let value = seed;
  const random = (limit: number) => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return Math.floor(value / 2 ** 32 * limit);
  };
  return Array.from({ length: size }, (_, i) => {
    const book = createPersonalBook("2025-12-31"), both = i % 2 === 1;
    Object.assign(book.person, { name: "홍 길동", mobile: "010-1234-5678", address: "서울특별시 예시구 가상로 12-3" });
    const spouse = !random(2), older = random(3), younger = random(2), parents = random(2);
    Object.assign(book.answers, { job: both ? "both" : "freelancer", freelanceCode: ["940926", "940909", "940906", "940302"][random(4)], bigFreelance: false, spouse,
      olderChildren: older, youngerChildren: younger, newborn: younger ? random(2) : 0, parents, seniors: parents && random(2), siblings: 0, elder: 0, disabled: 0,
      woman: false, single: false, married: false, smallCompany: both && !random(4) ? "other" : "no", noHouse: true, mortgage: "both", selfFiling: true });
    const pay = (kind: "freelance" | "yearly", gross: number, tax: number, nine: string) => book.pays.push({ id: `p${book.pays.length}`, docIds: [], kind, date: "2025-12-31",
      payer: "가상상사", payerNo: biz(nine), gross, tax, ...(kind === "yearly" ? { settledTax: tax, pension: Math.floor(gross * 9 / 200), health: Math.floor(gross * 7 / 200), employment: Math.floor(gross * 9 / 1000) }
        : { pension: 0, health: 0, employment: 0 }) });
    const free = [40_000_000, 40_000_001, 74_999_999][i] ?? 300_000 + random(74_000_000);
    pay("freelance", free, Math.floor(free * 3 / 1000) * 10, "123456789");
    if (both) { const gross = 3_000_000 + random(90_000_000); pay("yearly", gross, random(Math.floor(gross / 15)), "323456789"); }
    const donees: NonNullable<IncomeSettings["donees"]> = {};
    const kinds: [DeductCategory, number][] = [["political", 500_000], ["hometown", 900_000], ["donation", 9_000_000], ["pensionSavings", 7_000_000], ["retirementPension", 9_000_000],
      ["yellowUmbrella", 5_000_000], ...(both ? [["insurance", 2_000_000], ["medicalSelf", 9_000_000], ["card", 40_000_000], ["educationSelf", 6_000_000]] as [DeductCategory, number][] : [])];
    for (const [category, most] of kinds) if (random(2)) {
      const id = `i${book.items.length}`;
      book.items.push({ id, docIds: [], date: "2025-06-30", category, pay: null, amount: 1 + random(most), source: "manual", name: "예시", reason: "" });
      if (["political", "hometown", "donation"].includes(category)) donees[id] = { name: "가상나눔", no: biz("523456789") };
    }
    const settings: IncomeSettings = { idNo: "9001011234567", hometaxId: "example01", donees, family: {
      "spouse-1": { name: "김가상", idNo: "9102032345678" }, ...Object.fromEntries(Array.from({ length: older + younger }, (_, n) => ["child-" + (n + 1),
        { name: "홍하나", idNo: `${n < older ? `1${n}` : book.answers.newborn ? "25" : "20"}03033456789` }])), "parent-1": { name: "이예시", idNo: `${book.answers.seniors ? 50 : 62}05052345678` } } };
    const state: Workspace = { version: 2, mode: "personal", business: createBook("2025-12-31"), personal: book };
    return { state, settings };
  });
}

async function printed(state: Workspace) {
  const task = getDocument({ data: (await renderForm("income-simple", state, today)).bytes, verbosity: 0 });
  try {
    const doc = await task.promise, pages = [];
    for (const n of [1, 2]) {
      const page = await doc.getPage(n);
      const text = (await page.getTextContent()).items.filter(t => "str" in t).filter(t => t.str.trim());
      const own = text.filter(t => t.fontName === text.at(-1)?.fontName).map(t => ({ right: (t.transform[4] + t.width) * 1.7,
        y: (page.view[3]! - t.transform[5] - t.height * 0.35) * 1.7, value: t.str.replace(/[, ]/g, "") }));
      pages.push((y: number) => Number(own.filter(c => Math.abs(c.y - y) < 4 && Math.abs(c.right - 921) < 6).map(c => c.value).join("").replace(/^[△▲]/, "-")));
    }
    return pages;
  } finally { await task.destroy(); }
}

it("지어낸 사람 80명 · 화면, 신고서 PDF, 홈택스 파일의 소득세를 원 단위로 대조한다", async () => {
  const seen = { political: 0, hometown: 0, donation: 0, refund: 0, pay: 0, reduction: 0, zero: 0 };
  for (const [index, { state, settings }] of people().entries()) {
    const book = state.personal, r = calculatePersonal(book), label = `seed ${seed} case ${index}`;
    for (const key of ["political", "hometown", "donation"] as const) seen[key] += +!!r.credits[key];
    seen.refund += +(r.refund > 0); seen.pay += +(r.refund < 0); seen.reduction += +!!r.reduction; seen.zero += +(r.finalTax === 0);
    const { bytes } = incomeFile(book, settings, today);
    expect(compareIncome(bytes, r), label).toBeNull();
    const main = bytes.toString("latin1").split("\r\n").find(row => row.startsWith("53C110700"))!;
    const file = (from: number, width: number) => Number(main.slice(from, from + width));
    const form = personalForms(book).find(f => f.id === "income-simple")!;
    const line = (no: string) => form.lines.find(l => l.no === no)?.amount ?? 0;
    expect(line("78"), label).toBe(simpleExpense(r.freelance, book.answers.freelanceCode));
    expect(form.result?.amount, label).toBe(Math.abs(r.refund));
    const [one, two] = await printed(state);
    for (const [no, y, from, width] of [["13", 311, 9, 13], ["14", 338, 22, 13], ["31", 752, 35, 15], ["33", 785, 55, 15], ["35", 817, 70, 15], ["36", 833, 85, 15], ["48", 1322, 130, 15]] as const)
      expect([one!(y), file(from, width)], `${label} (${no})`).toEqual([line(no), line(no)]);
    for (const [no, y, from, width] of [["60", 747, 186, 15], ["63", 791, 201, 15]] as const)
      expect([two!(y), file(from, width)], `${label} (${no})`).toEqual([line(no), line(no)]);
  }
  for (const [name, count] of Object.entries(seen)) expect(count, name).toBeGreaterThan(2);
}, 90_000);
