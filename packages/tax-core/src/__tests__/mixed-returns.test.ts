import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { businessForms, calculateIncome, calculatePersonal, calculateVat, createBook, createPersonalBook,
  personalForms, simpleVat, type Entry, type FormId, type FormView } from "../index";
import { efileBlock, efileInput } from "../../../../services/api/src/efile";
import { incomeBlock, incomeFile } from "../../../../services/api/src/efile-income";
import { renderForm } from "../../../../services/api/src/forms-pdf";
import type { Workspace } from "../../../../services/api/src/store";

// 독립 검산: 과표 5천만원 이하, 전자신고 공제 없음, 장비는 개업 이후 취득한 비품.
const tax = (base: number) => Math.floor((6 * Math.min(base, 14_000_000) + 15 * Math.max(0, base - 14_000_000)) / 100);
function business(i: number) {
  const sale = 46_000_000 + i * 10_010, rice = 1_090_000 + i * 97, machine = 1_500_000 + i * 1000;
  const month = 7 + i % 6, loss = i * 12_301, political = i * 5_777, home = 250_000 - i * 3_871;
  const child = i % 3, born = child + 1, married = i % 2 === 0;
  const deemed = Math.floor(rice * 9 / 109), vat = sale / 10 - deemed;
  const depreciation = Math.floor(machine * 451 * (13 - month) / 12_000);
  const expense = rice - deemed + depreciation + Math.max(0, political - 100_000) + Math.max(0, home - 100_000);
  const income = sale - expense - loss, base = income - (child + 2) * 1_500_000;
  const credit = (gift: number) => Math.floor(Math.min(gift, 100_000) * 10 / 11);
  const due = tax(base) - 70_000 - credit(political) - credit(home) - (married ? 500_000 : 0)
    - [0, 250_000, 550_000][child]! - [300_000, 500_000, 700_000][child]!;
  return { sale, rice, machine, month, loss, political, home, child, born, married, deemed, vat, expense, income, base, due };
}
function mixed(i: number) {
  const wage = 29_000_000 + i * 30_000, gross = 10_000_000 + i * 12_000;
  const earned = wage - 7_500_000 - (wage - 15_000_000) * 15 / 100;
  const income = earned + gross - Math.floor(gross * 644 / 1000);
  // 이 표본의 근로분은 모두 74만원 공제 한도에 도달한다.
  const final = tax(income - 1_500_000) - 740_000 - 130_000;
  const settled = i * 50_000, paid = settled + gross * 3 / 100;
  return { wage, gross, income, final, settled, paid, due: final - paid };
}

const line = (forms: FormView[], id: FormId, no: string) => forms.find(f => f.id === id)!.lines.find(l => l.no === no)!;
// 기본 실행에서는 연도별 한 세트, 전수 대조 때는 TAXFLOW_FULL_PDF=1로 실제 PDF를 한 장부씩 생성·폐기한다.
async function checkPdf(state: Workspace, id: FormId, cells: [number, number, number][]) {
  const { bytes } = await renderForm(id, state);
  const task = getDocument({ data: bytes, verbosity: 0 });
  try {
    const doc = await task.promise;
    for (const [pageNo, y, value] of cells) {
      const page = await doc.getPage(pageNo);
      const zoom = id === "ledger" ? 1.5 : id === "income" ? pageNo === 1 ? 1.4 : 1.5 : 1.7;
      const items = (await page.getTextContent()).items.filter(t => "str" in t).filter(t => t.str.trim());
      const row = items.filter(t => t.fontName === items.at(-1)?.fontName && Math.abs((page.view[3]! - t.transform[5] - .35 * t.height) * zoom - y) < 3);
      expect(Number(row.at(-1)?.str.replaceAll(",", "")), `${id} ${pageNo}:${y}`).toBe(value);
    }
  } finally { await task.destroy(); }
}

it.each([2025, 2026])("%i년 장부 120개: 독립식과 화면·표·인쇄본·신고 파일의 원 단위 대조", async year => {
  const inputs: object[] = [], vatTotals: number[][] = [];
  for (let i = 1; i <= 60; i++) {
    const date = `${year}-12-15`, b = createBook(date), p = createPersonalBook(date);
    const state: Workspace = { version: 2, mode: "business", business: b, personal: p };
    const pdf = i === 7 || process.env.TAXFLOW_FULL_PDF === "1";
    const r = business(i);
    b.period = { year, half: 2 };
    Object.assign(b.profile, { name: "합성식당", owner: "합성인", address: "가상시", phone: "020000000", bizNo: "0000000000",
      openDate: "2020-01-01", bizType: "음식점업", bizItem: "한식", industryCode: "552101" });
    Object.assign(b.answers, { selfFiling: false, consumerFacing: false, carriedLoss: r.loss, married: r.married,
      newborn: r.born, children: r.child, dependents: r.child + 1, vatPrepaid: 0 });
    const add = (amount: number, patch: Partial<Entry>) => b.entries.push({ id: String(b.entries.length), docIds: ["test"],
      merchant: "합성논밭", date, direction: "purchase", evidence: "etc", use: "business", account: "donation", reason: "",
      supply: amount, vat: 0, total: amount, ...patch });
    add(r.sale, { direction: "sale", account: "sales", total: r.sale * 11 / 10, vat: r.sale / 10 });
    add(r.rice, { account: "goods", evidence: "invoice", electronic: true, merchantNo: "0000000015" });
    add(r.machine, { account: "asset", date: `${year}-${String(r.month).padStart(2, "0")}-28` });
    add(r.political, { donation: "political" });
    add(r.home, { donation: "hometown" });
    const forms = businessForms(b);
    expect(calculateIncome(b)).toMatchObject({ income: r.income, expenseTotal: r.expense, base: r.base, payable: r.due });
    expect([calculateVat(b).payable, line(forms, "vat", "46").tax, line(forms, "vat", "30").tax, line(forms, "ledger", "41").amount,
      line(forms, "ledger", "22").amount, line(forms, "income", "19").amount, line(forms, "income", "37").amount])
      .toEqual([r.vat, r.deemed, r.vat, r.expense, r.income + r.loss, r.income, r.due]);
    if (pdf) {
      await checkPdf(state, "vat", [[1, 962, r.vat], [2, 425, r.deemed]]);
      await checkPdf(state, "ledger", [[1, 612, r.expense], [1, 851, r.income + r.loss]]);
      await checkPdf(state, "income", [[1, 440, r.income], [1, 766, r.due], [2, 450, r.income + r.loss]]);
    }
    const vatInput = () => efileInput(b, { ownerIdNo: "0001013000000", hometaxId: "synthetic",
      premises: { owned: false, tables: 1, chairs: 1, employees: 0 } }, `${year + 1}-01-12`).input;
    if (year === 2026) {
      inputs.push(vatInput());
      vatTotals.push([101, r.vat, r.deemed]);
    } else expect(efileBlock(b, "2026-01-12")).toContain("2026년");
    b.profile.taxpayer = "simplified";
    b.entries = b.entries.slice(0, 1);
    const simple = Math.floor(r.sale * 11 * 15 / 10_000);
    expect([simpleVat(b).payable, line(businessForms(b), "vat-simple", "29").tax]).toEqual([simple, simple]);
    if (pdf) await checkPdf(state, "vat-simple", [[1, 836, simple]]);
    if (year === 2026) {
      inputs.push(vatInput());
      vatTotals.push([102, simple, 0]);
    } else expect(efileBlock(b, "2026-01-12")).toContain("2026년");

    const m = mixed(i);
    state.mode = "personal";
    Object.assign(p.person, { name: "합성인", address: "가상시", mobile: "01000000000" });
    // 독립식은 전액 3.3% 실공제를 가정한다. 지급일이 없는 순액 역산에도 이 조건을 명시한다.
    Object.assign(p.answers, { job: "both", selfFiling: false, freelanceNet: m.gross * 967 / 1000, freelanceNetRate: "3.3", freelanceCode: "940926",
      bigFreelance: false, spouse: false, olderChildren: 0, youngerChildren: 0, parents: 0, siblings: 0, elder: 0, disabled: 0,
      married: false, woman: false, smallCompany: "no" });
    const pay = { date, docIds: ["test"], pension: 0, health: 0, employment: 0 };
    p.pays.push({ ...pay, id: "w", kind: "yearly", payer: "합성본업", payerNo: "0000000000", gross: m.wage, tax: 500_000, settledTax: m.settled });
    const expected = { freelance: m.gross, income: m.income, finalTax: m.final, withheld: m.paid, refund: -m.due };
    expect(calculatePersonal(p)).toMatchObject({ ...expected, freelanceGuess: true });
    expect(personalForms(p)[0]!.estimateOnly).toBe(true);
    p.pays.push({ ...pay, id: "f", kind: "freelance", payer: "합성부업", payerNo: "0000000015", gross: m.gross, tax: m.gross * 3 / 100 });
    expect(calculatePersonal(p)).toMatchObject({ ...expected, freelanceGuess: false });
    const personal = personalForms(p);
    expect(["13", "48", "60", "63"].map(no => line(personal, "income-simple", no).amount)).toEqual([m.income, m.final, m.paid, m.due]);
    if (pdf) await checkPdf(state, "income-simple", [[1, 1322, m.final], [2, 747, m.paid], [2, 791, m.due]]);
    if (year === 2025) {
      const file = incomeFile(p, { idNo: "0001013000000", hometaxId: "synthetic" }, "2026-05-15");
      const main = file.bytes.toString("latin1").split("\r\n").find(s => s.startsWith("53C110700"))!;
      expect([130, 186, 201].map(start => Number(main.slice(start, start + 15)))).toEqual([m.final, m.paid, m.due]);
    } else expect(incomeBlock(p, "2027-05-15")).toContain("규격");
  }
  if (!inputs.length) return;
  // 디스크·설정 저장 없이 .101/.102 바이트를 일괄 생성한 뒤 다시 읽는다.
  const totals = execFileSync("python3", ["-I", "-B", "-c", `
import sys, json
sys.path.insert(0, sys.argv[1]); import krvat
for data in json.load(sys.stdin):
    built = krvat.build(data)
    rows = {r['record']: r['fields'] for r in krvat.parse(built['bytes'])['records']}
    print(built['filename'][-3:], int(rows['I103200.17']['차감납부할세액'] if 'I103200.17' in rows else rows['I106000.17']['실차감납부할세액']), int(rows.get('I102300.17', {}).get('공제(납부)할세액', 0)))
`, resolve(__dirname, "../../../../vendor/krvat")], { input: JSON.stringify(inputs), encoding: "utf8" });
  expect(totals.trim().split("\n").map(row => row.split(" ").map(Number))).toEqual(vatTotals);
}, process.env.TAXFLOW_FULL_PDF === "1" ? 480_000 : 60_000);
