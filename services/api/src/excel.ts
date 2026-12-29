import ExcelJS from "exceljs";
import {
  ACCOUNTS,
  DEDUCT_LABEL,
  EVIDENCE_LABEL,
  type FormView,
  businessForms,
  giftDecision,
  GIFT_SOURCE,
  RENTAL_CASE,
  itemLabel,
  itemStatus,
  personalForms,
  vatStatus,
  yearPays,
} from "@taxflow/tax-core";
import type { Workspace } from "./store";

const HEAD: Partial<ExcelJS.Style> = {
  font: { bold: true, color: { argb: "FF1B2430" } },
  fill: { type: "pattern", pattern: "solid", fgColor: { argb: "FFEAF0FF" } },
};
const MONEY = "#,##0";

/** 수식으로 읽힐 수 있는 글자로 시작하는 가게 이름은 그대로 글자로 둔다. */
const plain = (value: string) => (/^[=+\-@\t\r]/.test(value) ? `'${value}` : value);

function sheet(book: ExcelJS.Workbook, name: string, columns: [string, number, string?][], rows: (string | number)[][]): void {
  const target = book.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
  target.columns = columns.map(([header, width, format]) => ({ header, width, style: format ? { numFmt: format } : {} }));
  target.getRow(1).eachCell((cell) => Object.assign(cell, { style: HEAD }));
  for (const row of rows) target.addRow(row.map((value) => (typeof value === "string" ? plain(value) : value)));
  if (rows.length > 0) target.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
}

const formRows = (forms: FormView[]) =>
  forms.flatMap((form) => form.lines.map((line) => [form.title, line.no, line.label, line.amount ?? (line.text ? line.text : ""), line.tax ?? ""]));

export async function renderExcel(workspace: Workspace): Promise<{ name: string; buffer: Buffer }> {
  const book = new ExcelJS.Workbook();
  book.creator = "TaxFlow";
  const formColumns: [string, number, string?][] = [["서식", 34], ["줄 번호", 9], ["항목", 34], ["금액", 18, MONEY], ["세액·공제액", 18, MONEY]];
  const exportForms = (forms: FormView[]) => {
    sheet(book, "신고서에 적을 값", formColumns, formRows(forms));
    sheet(book, "근거와 검토", [["서식", 34], ["확인 사항", 96]], forms.flatMap(form =>
      [...form.notes, ...form.missing.map(m => m.label)].map(note => [form.title, note])));
  };
  const docs = workspace.mode === "personal" ? workspace.personal.docs : workspace.business.docs;
  const names = new Map(docs.map(d => [d.id, d.name]));
  const sources = (ids: string[]) => ids.map(id => names.get(id)).filter(Boolean).join(" · ");
  if (workspace.mode === "personal") {
    const { personal } = workspace;
    exportForms(personalForms(personal));
    sheet(book, "공제 자료", [["날짜", 12], ["어디서", 28], ["공제 종류", 26], ["금액", 16, MONEY], ["계산에 넣음", 12], ["이유", 48], ["원본", 32]],
      personal.items.filter(item => !item.dateMissing && item.date.startsWith(`${personal.year}-`)).sort((a, b) => a.date.localeCompare(b.date)).map((item) => {
        const status = itemStatus(item, personal);
        return [item.date, item.name, item.category === "none" ? DEDUCT_LABEL.none : itemLabel(item), item.amount, status.ok ? "O" : "X", status.why, sources(item.docIds)];
      }));
    sheet(book, "받은 돈", [["날짜", 12], ["어디서", 28], ["받은 돈", 16, MONEY], ["뗀 소득세", 16, MONEY], ["국민연금", 14, MONEY], ["건강보험", 14, MONEY], ["고용보험", 14, MONEY], ["결정 소득세", 16, MONEY], ["원본", 32]],
      yearPays(personal).map((pay) => [pay.date, pay.payer, pay.gross, pay.tax, pay.pension, pay.health, pay.employment, pay.settledTax ?? "", sources(pay.docIds)]));
    return { name: `${personal.year}년 연말정산 자료.xlsx`, buffer: Buffer.from(await book.xlsx.writeBuffer()) };
  }
  const { business } = workspace;
  exportForms(businessForms(business));
  const year = `${business.period.year}-`;
  sheet(book, "장부", [["날짜", 12], ["매출/비용", 10], ["거래처", 28], ["사업자번호", 15], ["증빙", 20], ["분류", 20], ["공급가액", 15, MONEY], ["부가세", 13, MONEY], ["합계", 15, MONEY], ["부가세 공제", 12], ["이유", 48], ["원본", 32]],
    business.entries.filter(entry => !entry.dateMissing && entry.date.startsWith(year)).sort((a, b) => a.date.localeCompare(b.date)).map((entry) => {
      const status = vatStatus(entry, business);
      const kind = entry.check ? "확인 전 제외" : entry.direction === "sale" ? "매출" : entry.use === "personal" ? "개인" : entry.use === "ask" ? "확인 필요" : "비용";
      return [entry.date, kind, entry.merchant, entry.merchantNo ?? "", EVIDENCE_LABEL[entry.evidence], ACCOUNTS[entry.account].label, entry.supply, entry.vat, entry.total,
        entry.direction === "sale" ? "" : status.ok ? "O" : "X", entry.check ?? status.why, sources(entry.docIds)];
    }));
  const gifts = business.entries.filter(e => e.gift?.date.startsWith(year));
  if (gifts.length) sheet(book, "재고 사용·증여", [["발생일", 14], ["원본", 32], ["시가 근거", 36], ["공급가액", 16, MONEY], ["매출세액", 16, MONEY], ["총수입 산입", 16, MONEY], ["판정", 74], ["출처", 62]],
    gifts.map(entry => {
      const decision = giftDecision(business, entry)!;
      return [entry.gift!.date, sources(entry.docIds), entry.gift!.basis, decision.supply, decision.vat, decision.revenue,
        `${decision.why} ${decision.incomeReview}`, entry.gift!.kind === "rental" ? `${GIFT_SOURCE.name} · ${RENTAL_CASE.name}` : GIFT_SOURCE.name];
    }));
  return { name: `${business.period.year}년 ${business.period.half}기 신고 자료.xlsx`, buffer: Buffer.from(await book.xlsx.writeBuffer()) };
}
