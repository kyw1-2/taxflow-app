import ExcelJS from "exceljs";
import {
  ACCOUNTS,
  DEDUCT_LABEL,
  EVIDENCE_LABEL,
  type FormView,
  businessForms,
  costOf,
  inPeriod,
  periodRange,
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

function sheet(book: ExcelJS.Workbook, name: string, columns: [string, number, string?][], rows: (string | number)[][]): void {
  const target = book.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
  target.columns = columns.map(([header, width, format]) => ({ header, width, style: format ? { numFmt: format } : {} }));
  target.getRow(1).eachCell((cell) => Object.assign(cell, { style: HEAD }));
  // XLSX에서 문자열은 수식 객체와 구분된다. 작은따옴표는 화면에 그대로 노출된다.
  for (const row of rows) target.addRow(row);
  if (rows.length > 0) target.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
}

export async function renderExcel(workspace: Workspace): Promise<{ name: string; buffer: Buffer }> {
  const book = new ExcelJS.Workbook();
  book.creator = "TaxFlow";
  const { business, personal } = workspace;
  const annual = `${workspace.mode === "personal" ? personal.year : business.period.year}년 연간`;
  const half = `${business.period.year}년 ${business.period.half}기`;
  const formColumns: [string, number, string?][] = [["서식", 34], ["줄 번호", 9], ["항목", 34], ["금액", 20, MONEY], ["세액·공제액", 20, MONEY], ["대상 기간", 18], ["상태", 24]];
  const exportForms = (forms: FormView[]) => {
    sheet(book, "신고서에 적을 값", formColumns, forms.flatMap(form => {
      const period = workspace.mode === "personal" || ["ledger", "income"].includes(form.id) ? annual : half;
      const status = form.estimateOnly ? "예상 계산 전용" : form.missing.some(m => m.key === "ocr") ? "원본 확인 전 제외" : "";
      return form.lines.map(line => [form.title, line.no, line.label, line.amount ?? line.text ?? "", line.tax ?? "", period, status]);
    }));
    sheet(book, "근거와 검토", [["서식", 34], ["확인 사항", 96]], forms.flatMap(form =>
      [...form.notes, ...form.missing.map(m => m.label)].map(note => [form.title, note])));
  };
  const docs = workspace.mode === "personal" ? workspace.personal.docs : workspace.business.docs;
  const names = new Map(docs.map(d => [d.id, d.name]));
  const sources = (ids: string[]) => ids.map(id => names.get(id)).filter(Boolean).join(" · ");
  const pending = (rows: (string | number)[][]) => {
    if (rows.length) sheet(book, "원본 확인 전 제외", [["날짜", 15], ["종류", 12], ["어디서", 28], ["확인할 금액", 20, MONEY], ["이유", 64], ["원본", 32]], rows);
  };
  if (workspace.mode === "personal") {
    const forms = personalForms(personal);
    exportForms(forms);
    const pays = yearPays(personal);
    const yearly = pays.some(p => p.kind === "yearly");
    sheet(book, "공제 자료", [["날짜", 12], ["어디서", 28], ["공제 종류", 26], ["금액", 16, MONEY], ["계산에 넣음", 12], ["이유", 48], ["원본", 32]],
      personal.items.filter(item => !item.check && !item.dateMissing && item.date.startsWith(`${personal.year}-`)).sort((a, b) => a.date.localeCompare(b.date)).map((item) => {
        const status = itemStatus(item, personal);
        return [item.date, item.name, item.category === "none" ? DEDUCT_LABEL.none : itemLabel(item), item.amount, status.ok ? "O" : "X", status.why, sources(item.docIds)];
      }));
    sheet(book, "받은 돈", [["날짜", 12], ["어디서", 28], ["받은 돈", 16, MONEY], ["뗀 소득세", 16, MONEY], ["국민연금", 14, MONEY], ["건강보험", 14, MONEY], ["고용보험", 14, MONEY], ["결정 소득세", 16, MONEY], ["원본", 32], ["급여·수입 반영 기준", 44]],
      pays.map(pay => [pay.date, pay.payer, pay.gross, pay.tax, pay.pension, pay.health, pay.employment, pay.settledTax ?? "", sources(pay.docIds),
        pay.kind === "freelance" ? "프리랜서 수입" : pay.kind === "yearly" ? "연간 급여" : yearly ? "월급 제외 (연간 급여 사용)" : personal.answers.gross != null ? "월급 제외 (직접 입력한 급여 사용)" : "월급을 1년치로 환산"]));
    pending([...personal.items, ...personal.pays].filter(i => i.check && (i.dateMissing || i.date.startsWith(`${personal.year}-`))).map(i =>
      [i.dateMissing ? "날짜 미상" : i.date, "gross" in i ? "받은 돈" : "지출", "gross" in i ? i.payer : i.name, "gross" in i ? i.gross : i.amount, i.check!, sources(i.docIds)]));
    const label = forms[0]?.id === "deduction" ? "연말정산" : "종합소득세";
    return { name: `${personal.year}년 ${label} 자료.xlsx`, buffer: Buffer.from(await book.xlsx.writeBuffer()) };
  }
  const forms = businessForms(business);
  exportForms(forms);
  const vat = forms.some(f => f.id === "vat");
  const year = `${business.period.year}-`;
  sheet(book, "장부", [["날짜", 12], ["매출/비용", 14], ["거래처", 28], ["사업자번호", 15], ["증빙", 20], ["분류", 20], ["공급가액", 20, MONEY], ["부가세", 20, MONEY], ["합계", 20, MONEY], ["부가세 공제", 16], ["이유", 48], ["원본", 32], ["부가세 기간", 18], [`${half} 과세·영세 매출`, 30, MONEY], ["연간 매출", 20, MONEY], ["연간 비용 (한도 적용 전)", 28, MONEY], [`${half} 매입세액 공제`, 30, MONEY]],
    business.entries.filter(entry => !entry.check && !entry.dateMissing && entry.date.startsWith(year)).sort((a, b) => a.date.localeCompare(b.date)).map((entry) => {
      const status = vatStatus(entry, business);
      const sale = entry.direction === "sale";
      const selected = vat && inPeriod(entry, business.period);
      const kind = sale ? "매출" : entry.use === "personal" ? "개인" : entry.use === "ask" ? "확인 필요" : entry.account === "asset" ? "장비" : "비용";
      const taxed = entry.evidence !== "invoice" && (entry.vat !== 0 || !["card", "cash_receipt", "cash_receipt_personal"].includes(entry.evidence));
      return [entry.date, kind, entry.merchant, entry.merchantNo ?? "", EVIDENCE_LABEL[entry.evidence], ACCOUNTS[entry.account].label, entry.supply, entry.vat, entry.total,
        !selected || sale ? "" : status.ok ? "O" : "X", selected ? status.why : "", sources(entry.docIds), !vat ? "해당 없음" : selected ? half : "다른 반기",
        selected && sale && taxed ? entry.supply : "", sale ? (business.profile.taxpayer === "general" ? entry.supply : entry.total) : "",
        kind === "비용" ? costOf(entry, business) : "", selected && status.ok ? entry.vat : ""];
    }));
  pending(business.entries.filter(e => e.check && (e.dateMissing || e.date.startsWith(year))).map(e =>
    [e.dateMissing ? "날짜 미상" : e.date, e.direction === "sale" ? "매출" : "매입", e.merchant, e.total, e.check!, sources(e.docIds)]));
  const { start, end } = periodRange(business.period);
  const gifts = business.entries.filter(e => e.gift?.date.startsWith(year));
  if (gifts.length) sheet(book, "재고 사용·증여", [["발생일", 14], ["원본", 32], ["시가 근거", 36], ["공급가액", 16, MONEY], ["매출세액", 16, MONEY], ["총수입 산입", 16, MONEY], ["판정", 74], ["출처", 62], ["부가세 기간", 18]],
    gifts.map(entry => {
      const decision = giftDecision(business, entry)!;
      return [entry.gift!.date, sources(entry.docIds), entry.gift!.basis, decision.supply, decision.vat, decision.revenue,
        `${decision.why} ${decision.incomeReview}`, entry.gift!.kind === "rental" ? `${GIFT_SOURCE.name} · ${RENTAL_CASE.name}` : GIFT_SOURCE.name,
        !vat ? "해당 없음" : entry.gift!.date >= start && entry.gift!.date <= end ? half : "다른 반기"];
    }));
  return { name: `${vat ? `${half} 부가세와 연간` : annual} 소득세 자료.xlsx`, buffer: Buffer.from(await book.xlsx.writeBuffer()) };
}
