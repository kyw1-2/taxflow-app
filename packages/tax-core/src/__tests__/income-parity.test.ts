import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type Entry, type FormId, businessFilings, businessForms, calculateIncome, createBook, createPersonalBook } from "../index";
import { renderForm } from "../../../../services/api/src/forms-pdf";
import type { Workspace } from "../../../../services/api/src/store";

const seed = 0x26_12_31, size = 60, year = 2026;

/** 장비, 지난 손실, 정치자금·고향사랑기부금과 일반기부금, 면세 재료, 접대비를 섞은 지어낸 장부 */
function books() {
  let value = seed;
  const random = (limit: number) => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return Math.floor(value / 2 ** 32 * limit);
  };
  return Array.from({ length: size }, (_, i): Workspace => {
    const b = createBook("2026-11-03");
    Object.assign(b.profile, { name: "합성가게", owner: "예시", address: "합성시", bizNo: "0000000000", taxpayer: i % 3 === 2 ? "simplified" : "general",
      industryCode: "552101", bizType: "음식점업", bizItem: "한식", openDate: i % 5 === 0 ? "2026-04-10" : "2024-01-01" });
    b.period = { year, half: 2 };
    const add = (direction: Entry["direction"], account: Entry["account"], total: number, patch: Partial<Entry> = {}) => {
      const vat = Math.trunc(total / 11);
      b.entries.push({ id: String(b.entries.length), docIds: ["합성"], date: "2026-05-03", direction, evidence: "tax_invoice", use: "business", account,
        total, vat, supply: total - vat, reason: "", merchant: "합성상점", merchantNo: "0000000000", electronic: true, ...patch });
    };
    add("sale", "sales", 1_000_000 + random(150_000_000));
    add("sale", "sales", 1_000_000 + random(60_000_000), { evidence: "card", date: "2026-09-03" });
    add("purchase", "goods", 1 + random(50_000_000));
    add("purchase", "rent", 1 + random(20_000_000));
    add("purchase", "entertain", 1 + random(i % 4 ? 5_000_000 : 60_000_000));
    add("purchase", "asset", 1 + random(30_000_000), { date: `2026-0${1 + random(9)}-15` });
    add("purchase", "asset", 1 + random(2_000_000));
    if (i % 5) add("purchase", "asset", 1 + random(30_000_000), { date: `202${4 + random(2)}-06-15` });
    const food = 1 + random(20_000_000);
    add("purchase", "goods", food, { evidence: "invoice", supply: food, vat: 0, date: "2026-10-03" });
    for (const donation of ["political", "hometown", undefined] as const) if (random(3)) {
      const gift = 1 + random(donation ? 600_000 : 30_000_000);
      add("purchase", "donation", gift, { evidence: "etc", supply: gift, vat: 0, ...(donation ? { donation } : { merchant: "합성나눔" }) });
    }
    Object.assign(b.answers, { carriedLoss: i % 4 === 1 ? random(90_000_000) : i % 4 === 2 ? random(3_000_000) : null, nationalPension: random(4_000_000),
      healthInsurance: random(3_000_000), yellowUmbrella: random(5_000_000), pensionSavings: random(6_000_000), incomePrepaid: random(2_000_000),
      dependents: random(4), children: random(2), simpleVatPaid: random(900_000) });
    return { version: 2, mode: "business", business: b, personal: createPersonalBook("2026-11-03") };
  });
}

async function cells(id: FormId, state: Workspace) {
  const task = getDocument({ data: (await renderForm(id, state, "2027-05-10")).bytes, verbosity: 0 });
  try {
    const doc = await task.promise, pages = [];
    for (let n = 1; n <= Math.min(2, doc.numPages); n++) {
      const page = await doc.getPage(n), scale = id === "income" && n === 1 ? 1.4 : 1.5;
      const text = (await page.getTextContent()).items.filter(t => "str" in t).filter(t => t.str.trim());
      const own = text.filter(t => t.fontName === text.at(-1)?.fontName).map(t => ({ right: (t.transform[4] + t.width) * scale,
        y: (page.view[3]! - t.transform[5] - t.height * 0.35) * scale, value: t.str.replace(/[, ]/g, "") }));
      pages.push((right: number, y: number) => {
        const found = own.filter(c => Math.abs(c.y - y) < 4 && Math.abs(c.right - right) < 4).map(c => c.value).join("");
        return Number(found.replace(/^[△▲]/, "-"));
      });
    }
    return pages;
  } finally { await task.destroy(); }
}

// The same seeded 60 books and assertions, divided so slow PDF rendering
// cannot time out the entire collection. Keep the original total coverage check.
let scenarios:Workspace[];
const seen = { asset: 0, loss: 0, gifts: 0, over: 0, deemed: 0, refund: 0 };
beforeAll(()=>{scenarios=books();});
afterAll(()=>{for(const [name,count] of Object.entries(seen)) expect(count,name).toBeGreaterThan(3);});
const batch=10;
it.each(Array.from({length:Math.ceil(size/batch)},(_,i)=>({start:i*batch,end:Math.min(size,(i+1)*batch)})))(
  "지어낸 장부 [$start,$end) · 종합소득세 홈, 표, PDF 원 단위 대조",async({start,end})=>{
  for(let index=start;index<end;index++){
    const state=scenarios[index]!;
    const b = state.business, r = calculateIncome(b), forms = businessForms(b), label = `seed ${seed} case ${index}`;
    const [ledger, income] = [forms.find(f => f.id === "ledger")!, forms.find(f => f.id === "income")!];
    const line = (form: typeof ledger, no: string) => form.lines.find(l => l.no === no)?.amount ?? 0;
    seen.asset += +!!r.expenses.asset; seen.loss += +!!r.carriedLoss; seen.gifts += +!!(r.credits.political && r.credits.hometown);
    seen.over += +!!r.donationOver; seen.deemed += +!!forms.find(f => f.id === "vat")?.lines.some(l => l.no === "46"); seen.refund += +(r.payable < 0);

    // 세금은 모두 원 단위 정수이고, 표 안의 덧셈과 뺄셈이 맞는다.
    for (const amount of [...ledger.lines, ...income.lines].flatMap(l => l.amount ?? [])) expect(Number.isSafeInteger(amount), label).toBe(true);
    expect(line(ledger, "13") - line(ledger, "18") + line(ledger, "20"), label).toBe(line(ledger, "22"));
    expect(line(ledger, "41") - line(ledger, "16"), label).toBe(line(ledger, "18"));
    expect(Math.max(0, line(ledger, "22")) - r.carriedLoss, label).toBe(line(income, "19"));
    expect(Math.max(0, line(income, "19") - line(income, "20")), label).toBe(line(income, "21"));
    expect(r.deductions.basic + r.deductions.extra + r.deductions.pension + r.deductions.yellowUmbrella, label).toBe(line(income, "20"));
    expect(line(income, "23") - line(income, "25"), label).toBe(line(income, "31"));
    expect(line(income, "31") - line(income, "32"), label).toBe(line(income, "37"));
    expect([businessFilings(b).find(f => f.id === "income")?.amount, income.result?.amount], label).toEqual([line(income, "37"), Math.abs(line(income, "37"))]);

    const [one, two] = await cells("ledger", state), [main] = await cells("income", state);
    for (const [no, y] of [["13", 495], ["41", 612], ["16", 649], ["18", 720], ["20", 786], ["22", 851]] as const)
      expect(one!(452, y), `${label} 간편장부 (${no})`).toBe(line(ledger, no));
    const rows = [783, 805, 828, 850, 873, 895, 918, 940, 962, 983, 1005, 1027, 1049, 1071, 1093];
    rows.forEach((y, i) => expect(two!(441, y), `${label} 비용명세서 (${25 + i})`).toBe(line(ledger, String(25 + i))));
    expect([two!(441, 547), two!(441, 1151)], label).toEqual([line(ledger, "15"), line(ledger, "41")]);
    for (const [no, y] of [["19", 440], ["20", 462], ["21", 484], ["23", 529], ["25", 573], ["31", 595], ["32", 744], ["37", 766]] as const)
      expect(main!(546, y), `${label} 신고서 (${no})`).toBe(line(income, no));
  }
}, 60_000);
