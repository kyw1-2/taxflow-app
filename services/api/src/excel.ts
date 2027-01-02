import { members } from "./archive";
import { pack } from "./transfer";
import ExcelJS from "exceljs";
import {
  ACCOUNTS,
  DEDUCT_LABEL,
  EVIDENCE_LABEL,
  type FormView,
  businessForms,
  businessMaterials,
  costOf,
  afterClosing,
  inPeriod,
  periodRange,
  giftDecision,
  GIFT_SOURCE,
  RENTAL_CASE,
  itemLabel,
  itemStatus,
  materialPeriod,
  personalForms,
  personalMaterials,
  vatStatus,
  yearPays,
  needsCheck,
} from "@taxflow/tax-core";
import { todayKst, type Workspace } from "./store";

const HEAD: Partial<ExcelJS.Style> = {
  font: { bold: true, size: 12 },
  alignment: { wrapText: true, vertical: "middle" },
  border: { bottom: { style: "thin" } },
};
const MONEY = "#,##0";
const DATE = "yyyy-mm-dd";

function excelDate(value: string) {
  // 날짜를 현지 시각 자정으로 만들면 엑셀 일련번호에서 하루가 밀릴 수 있다.
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : value;
}

type Rows = (string | number)[][];
type Columns = [string, number, string?][];
type Table = { columns: Columns; rows: Rows };
class ExportBook extends ExcelJS.Workbook {
  readonly largeSheets = new Map<string, Table>();
}

// 큰 표는 셀마다 스타일 객체를 만들지 않는다. ExcelJS가 정한 열별 서식과 머리글을 두고
// 두 번째 줄만 같은 서식의 데이터 행으로 바꾼다. 문자열은 항상 수식이 아닌 inlineStr이다.
function expandSheet(xml: string, { rows, columns }: Table) {
  const start = xml.indexOf('<row r="2"'), end = xml.indexOf("</sheetData>", start);
  const styles = [...xml.slice(start, end).matchAll(/<c r="([A-Z]+)2" s="(\d+)">/g)];
  if (start < 0 || end < 0 || styles.length !== columns.length) throw new Error("엑셀 서식을 읽지 못했어요.");
  const head = xml.slice(0,start).replace(/(<dimension ref="A1:[A-Z]+)2"/, (_, prefix) => prefix+(rows.length+1)+'"');
  const chunks = [Buffer.from(head)];
  const parts: string[] = [];
  const dates = new Map<string, number | string>();
  for (const [index, values] of rows.entries()) {
    const n = index+2;
    let row = '<row r="'+n+'">';
    for (const [i, value] of values.entries()) {
      const [, letter, style] = styles[i]!;
      let v = value ?? "";
      if (columns[i]![2] === DATE && typeof v === "string" && v) {
        if (!dates.has(v)) {
          const date = excelDate(v);
          dates.set(v, date instanceof Date ? date.getTime()/86400000+25569 : date);
        }
        v = dates.get(v)!;
      }
      row += '<c r="'+letter+n+'" s="'+style+'"';
      if (typeof v === "number") row += '><v>'+v+'</v></c>';
      else {
        const text = v.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ufffe\uffff]/g,"")
          .replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll("\r","&#13;");
        row += ' t="inlineStr"><is><t xml:space="preserve">'+text+'</t></is></c>';
      }
    }
    parts.push(row+"</row>");
    if (parts.length === 512) {
      chunks.push(Buffer.from(parts.join("")));
      parts.length = 0;
    }
  }
  parts.push(xml.slice(end));
  chunks.push(Buffer.from(parts.join("")));
  return Buffer.concat(chunks);
}

async function workbookBytes(book: ExportBook) {
  const sheets = book.largeSheets;
  const template = Buffer.from(await book.xlsx.writeBuffer());
  if (!sheets.size) return template;
  async function* files() {
    for (const item of members(template, 128*1024*1024)) {
      const data = await item.read(), table = sheets.get(item.name);
      sheets.delete(item.name);
      yield { name:item.name, data:table ? expandSheet(data.toString("utf8"),table) : data };
    }
  }
  const chunks: Buffer[] = [];
  for await (const chunk of pack(files(),true)) chunks.push(chunk);
  if (sheets.size) throw new Error("엑셀 시트를 찾지 못했어요.");
  return Buffer.concat(chunks);
}

function sheet(book: ExportBook, name: string, columns: Columns, rows: Rows): void {
  const target = book.addWorksheet(name, {
    views: [{ state: "frozen", ySplit: 1 }],
    pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: "1:1" },
  });
  target.columns = columns.map(([header, width, numFmt]) => ({
    header, width, style: { font: { size: 12 }, alignment: { vertical: "middle", wrapText: !numFmt }, ...(numFmt && { numFmt }) },
  }));
  target.getRow(1).height = 38;
  target.getRow(1).eachCell((cell) => Object.assign(cell, { style: HEAD }));
  // XLSX에서 문자열은 수식 객체와 구분된다. 작은따옴표는 화면에 그대로 노출된다.
  if (rows.length >= 1000) {
    book.largeSheets.set(`xl/worksheets/sheet${target.id}.xml`, { rows, columns });
    target.addRow(columns.map(() => 0));
  } else for (const row of rows) target.addRow(row.map((value, i) =>
    columns[i]?.[2] === DATE && typeof value === "string" && value ? excelDate(value) : value));
  target.autoFilter = { from: { row: 1, column: 1 }, to: { row: rows.length + 1, column: columns.length } };
}

export async function renderExcel(workspace: Workspace): Promise<{ name: string; buffer: Buffer }> {
  const book = new ExportBook();
  book.creator = "TaxFlow";
  const { business, personal } = workspace;
  const annual = `${workspace.mode === "personal" ? personal.year : business.period.year}년 연간`;
  // 간이·면세는 첨부 서식과 빠진 자료도 한 해 단위다.
  const half = business.profile.taxpayer === "general" ? `${business.period.year}년 ${business.period.half}기` : annual;
  const periodOf = (form: FormView) => ["vat", "sales-invoices", "purchase-invoices", "card-slips"].includes(form.id) ? half : annual;
  const current = workspace.mode === "personal" ? personal : business;
  const today = todayKst();
  const materials = workspace.mode === "personal" ? personalMaterials(personal, today) : businessMaterials(business, today);
  const skipped = current.materialSkips?.[materialPeriod(current)] ?? [];
  const coveredUpload = (key: string) => {
    if (workspace.mode === "personal") {
      const income = (id: string) => id === "wages" || id === "freelance" || id === "other";
      return key === "income" && (materials.some(m => income(m.id)) || skipped.some(income) ||
        personal.pays.some(p => p.check && (p.dateMissing || p.date.startsWith(`${personal.year}-`))));
    }
    const { start, end } = periodRange(business.period);
    return key === "sales" && (materials.some(m => m.id === key) || skipped.includes(key) ||
      business.entries.some(e => e.direction === "sale" && needsCheck(e) && (e.dateMissing || (e.date >= start && e.date <= end))));
  };
  const formColumns: [string, number, string?][] = [["서식", 34], ["줄 번호", 9], ["항목", 34], ["금액", 20, MONEY], ["세액·공제액", 20, MONEY], ["대상 기간", 18], ["상태", 24]];
  const exportForms = (forms: FormView[]) => {
    const checks = new Map<string, string[]>();
    const add = (kind: string, label: string, period = "", title = "") => {
      checks.set(`${kind}:${period}:${label}`, [kind, period, title, label]);
    };
    for (const form of forms) {
      for (const item of form.missing) {
        if (item.kind === "upload") {
          // 자료 목록에서 ‘해당 없음’과 보류 중인 매출·급여를 이미 구분한다.
          if (coveredUpload(item.key)) continue;
          add("빠진 자료", item.label, periodOf(form));
        } else if (item.kind === "review") {
          add("확인 필요", item.label, periodOf(form), item.key === "ocr" ? "원본 확인 전 제외" : form.title);
        } else {
          add(item.optional ? "선택 항목" : "필수 빈칸", item.label);
        }
      }
      for (const note of form.notes) if (note.startsWith("검토 필요:")) add("계산 검토", note.replace(/^검토 필요:\s*/, ""), periodOf(form));
    }
    for (const m of materials) if (m.state !== "done") {
      add(m.state === "maybe" ? "해당하면 확인" : "빠진 자료", m.title, workspace.mode === "personal" ? annual : half);
    }
    for (const doc of current.docs) if (doc.status === "failed" || doc.unsure) {
      add(doc.status === "failed" ? "읽기 실패" : "매출·매입 확인", doc.name);
    }
    sheet(book, "요약", [["구분", 20], ["대상 기간", 18], ["서식·시트", 34], ["내역", 48], ["금액(원)", 20, MONEY], ["기한", 16, DATE]], [
      [workspace.mode === "personal" ? "개인" : "사업자", annual, current.demo ? "예시 자료" : "", workspace.mode === "personal" ? personal.person.name : business.profile.name],
      ...forms.map(f => [f.estimateOnly ? "예상 계산 전용" : f.missing.some(m => m.key === "ocr") ? "확인 전 제외" : "신고 요약",
        periodOf(f), f.title, f.result?.label ?? "", f.result?.amount ?? "", f.due]),
      ...checks.values(),
      ...(checks.size ? [] : [["확인 필요", "", "", "남은 항목 없음"]]),
    ]);
    sheet(book, "신고서에 적을 값", formColumns, forms.flatMap(form => {
      const period = periodOf(form);
      const status = form.estimateOnly ? "예상 계산 전용" : form.missing.some(m => m.key === "ocr") ? "원본 확인 전 제외" : "";
      return form.lines.map(line => [form.title, line.no, line.label, line.amount ?? line.text ?? "", line.tax ?? "", period, status]);
    }));
    sheet(book, "근거와 검토", [["서식", 34], ["확인 사항", 96]], forms.flatMap(form =>
      // 빈칸은 서식마다 되풀이하지 않고 요약에 한 번만 적는다.
      [...form.notes, ...form.missing.filter(m => m.kind === "review" || (m.kind === "upload" && !coveredUpload(m.key))).map(m => m.label)].map(note => [form.title, note])));
  };
  const names = new Map(current.docs.map(d => [d.id, d.name]));
  const sources = (row: { docIds: string[]; manual?: true; source?: string }) => {
    if (row.manual || row.source === "manual") return "직접 입력 · 원본 없음";
    return row.docIds.map(id => names.get(id) ?? "원본 미확인").join(" · ") || "원본 없음";
  };
  const pending = (rows: (string | number)[][], title = "원본 확인 전 제외") => {
    if (rows.length) sheet(book, title, [["날짜", 16, DATE], ["종류", 12], ["어디서", 28], ["확인할 금액", 20, MONEY], ["이유", 64], ["원본 파일 이름", 32]], rows);
  };
  if (workspace.mode === "personal") {
    const forms = personalForms(personal, today);
    exportForms(forms);
    const pays = yearPays(personal);
    const yearly = pays.some(p => p.kind === "yearly");
    sheet(book, "공제 자료", [["날짜", 16, DATE], ["어디서", 28], ["공제 종류", 26], ["금액", 16, MONEY], ["계산에 넣음", 12], ["이유", 48], ["원본 파일 이름", 32]],
      personal.items.filter(item => !item.check && !item.dateMissing && item.date.startsWith(`${personal.year}-`)).sort((a, b) => a.date.localeCompare(b.date)).map((item) => {
        const status = itemStatus(item, personal);
        return [item.date, item.name, item.category === "none" ? DEDUCT_LABEL.none : itemLabel(item), item.amount, status.ok ? "O" : "X", status.why, sources(item)];
      }));
    sheet(book, "받은 돈", [["날짜", 16, DATE], ["어디서", 28], ["받은 돈", 16, MONEY], ["뗀 소득세", 16, MONEY], ["국민연금", 14, MONEY], ["건강보험", 14, MONEY], ["고용보험", 14, MONEY], ["결정 소득세", 16, MONEY], ["원본 파일 이름", 32], ["급여·수입 반영 기준", 44]],
      pays.map(pay => [pay.dateMissing ? "날짜 미상" : pay.date, pay.payer, pay.gross, pay.tax, pay.pension, pay.health, pay.employment, pay.settledTax ?? "", sources(pay),
        pay.kind === "freelance" ? "프리랜서 수입" : pay.kind === "other" ? "강연료·원고료" : pay.kind === "yearly" ? "연간 급여" : yearly ? "월급 제외 (연간 급여 사용)" : personal.answers.gross != null ? "월급 제외 (직접 입력한 급여 사용)" : "월급을 1년치로 환산"]));
    pending([...personal.items, ...personal.pays].filter(i => i.check && (i.dateMissing || i.date.startsWith(`${personal.year}-`))).map(i =>
      [i.dateMissing ? "날짜 미상" : i.date, "gross" in i ? "받은 돈" : "지출", "gross" in i ? i.payer : i.name, "gross" in i ? i.gross : i.amount, i.check!, sources(i)]));
    const label = forms[0]?.id === "deduction" ? "연말정산" : "종합소득세";
    return { name: `${personal.year}년 ${label} 자료.xlsx`, buffer: await workbookBytes(book) };
  }
  const forms = businessForms(business);
  exportForms(forms);
  const vat = forms.some(f => f.id === "vat");
  const year = `${business.period.year}-`;
  sheet(book, "장부", [["날짜", 16, DATE], ["매출/비용", 14], ["거래처", 28], ["사업자번호", 15], ["증빙", 20], ["분류", 20], ["공급가액", 20, MONEY], ["부가세", 20, MONEY], ["합계", 20, MONEY],
    // 매입세액 공제와 반기 구분은 일반과세자 신고에만 쓴다.
    ...(vat ? [["부가세 공제", 16], ["이유", 48]] as [string, number][] : []), ["원본 파일 이름", 32],
    ...(vat ? [["부가세 기간", 18], [`${half} 과세·영세 매출`, 30, MONEY]] as [string, number, string?][] : []), ["연간 매출", 20, MONEY], ["연간 비용 (한도 적용 전)", 28, MONEY],
    ...(vat ? [[`${half} 매입세액 공제`, 30, MONEY]] as [string, number, string][] : [])],
    business.entries.filter(entry => !entry.check && !entry.dateMissing && entry.date.startsWith(year)).sort((a, b) => a.date.localeCompare(b.date)).map((entry) => {
      const status = vatStatus(entry, business);
      const sale = entry.direction === "sale";
      const selected = vat && inPeriod(entry, business.period) && !afterClosing(entry, business);
      const kind = sale ? "매출" : entry.use === "personal" ? "개인" : entry.use === "ask" ? "확인 필요" : entry.account === "asset" ? "장비" : "비용";
      const taxed = entry.evidence !== "invoice" && (entry.vat !== 0 || !["card", "cash_receipt", "cash_receipt_personal"].includes(entry.evidence));
      return [entry.date, kind, entry.merchant, entry.merchantNo ?? "", EVIDENCE_LABEL[entry.evidence], ACCOUNTS[entry.account].label, entry.supply, entry.vat, entry.total,
        ...(vat ? [!selected || sale ? "" : status.ok ? "O" : "X", selected ? status.why : ""] : []), sources(entry),
        ...(vat ? [selected ? half : "다른 반기", selected && sale && taxed ? entry.supply : ""] : []), sale ? (business.profile.taxpayer === "general" ? entry.supply : entry.total) : "",
        kind === "비용" ? costOf(entry, business) : "", ...(vat ? [selected && status.ok ? entry.vat : ""] : [])];
    }));
  const excluded = business.entries.filter(e => e.check && (e.dateMissing || e.date.startsWith(year)));
  const line = (e: typeof excluded[number]) => [e.dateMissing ? "날짜 미상" : e.date, e.direction === "sale" ? "매출" : "매입", e.merchant, e.total, e.check!, sources(e)];
  pending(excluded.filter(needsCheck).map(line));
  pending(excluded.filter(e => !needsCheck(e)).map(line), "겹쳐서 한 번만 센 거래");
  const { start, end } = periodRange(business.period);
  const gifts = business.entries.filter(e => e.gift?.date.startsWith(year));
  if (gifts.length) sheet(book, "재고 사용·증여", [["발생일", 16, DATE], ["원본 파일 이름", 32], ["시가 근거", 36], ["공급가액", 16, MONEY], ["매출세액", 16, MONEY], ["총수입 산입", 16, MONEY], ["판정", 74], ["출처", 62], ...(vat ? [["부가세 기간", 18]] as [string, number][] : [])],
    gifts.map(entry => {
      const decision = giftDecision(business, entry)!;
      return [entry.gift!.date, sources(entry), entry.gift!.basis, decision.supply, decision.vat, decision.revenue,
        `${decision.why} ${decision.incomeReview}`, entry.gift!.kind === "rental" ? `${GIFT_SOURCE.name} · ${RENTAL_CASE.name}` : GIFT_SOURCE.name,
        ...(vat ? [entry.gift!.date >= start && entry.gift!.date <= end ? half : "다른 반기"] : [])];
    }));
  const kind = { general: `${half} 부가세와 연간`, simplified: `${annual} 간이과세 부가세와`, exempt: `${annual} 사업장현황과` }[business.profile.taxpayer];
  return { name: `${kind} 소득세 자료.xlsx`, buffer: await workbookBytes(book) };
}
