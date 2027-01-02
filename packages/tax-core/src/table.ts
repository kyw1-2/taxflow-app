import { cardUse, isSalesReport, salesTable, settlementWarning, type SalesInfo } from "./sales";
import { bankColumn, bankTable, type BankFlow, type BankUse } from "./bank";
import type { Direction, Evidence } from "./model";
import { currencyHeader, nonWon, bareDate, formatBizNo, isBizNo, parseDate, parseWon, monthDay, tableDateReader, yearWarning } from "./parse";

export type Cell = string | number | Date | boolean | null | undefined;

export interface TableRow {
  sales?: SalesInfo;
  date: string;
  merchant: string;
  merchantNo?: string;
  direction: Direction;
  evidence: Evidence;
  supply: number;
  vat: number;
  total: number;
  approvalNo?: string;
  originalApprovalNo?: string;
  partialRefund?: boolean;
  cardNo?: string;
  /** 카드 명의나 홈택스 등록 여부와 별개로, 해당 결제에 명시한 용도 */
  cardPurpose?: "business" | "personal";
  hint: string;
  electronic?: boolean;
  sentOn?: string;
  issuedOn?: string;
  registered?: boolean;
  check?: string;
  grossConfirmed?: boolean;
  vatMissing?: boolean;
  vatBlocked?: string;
  debit?: boolean;
  /** 통장에서 나간 돈의 쓰임 */
  bank?: BankUse;
}

export interface TableResult {
  title: string;
  rows: TableRow[];
  skipped: number;
  issue?: string;
  explained?: number;
  /** 매출인지 매입인지 파일만으로 알 수 없었던 경우 */
  unsure: boolean;
  /** 통장에 들어온 돈. 판 돈인지 알 수 없어 장부에 넣지 않는다. */
  deposits?: BankFlow;
  /** 결제와 취소가 한 줄에 있어 아예 넣지 않은 결제 */
  voided?: number;
}

type Column =
  | "date"
  | "merchant"
  | "bizNo"
  | "supply"
  | "tip"
  | "vat"
  | "currency"
  | "foreign"
  | "won"
  | "total"
  | "original"
  | "approval"
  | "card"
  | "deduct"
  | "status"
  | "voidAmount"
  | "voidDate"
  | "item"
  | "sentOn"
  | "issuedOn"
  | "invoiceKind"
  | "supplierNo"
  | "buyerNo"
  | "purpose";

const COLUMNS: [Column, RegExp][] = [
  ["sentOn", /^전송일자?$/],
  ["issuedOn", /^발급일자?$/],
  ["invoiceKind", /^전자(세금)?계산서종류$/],
  ["supplierNo", /^공급자(사업자)?(등록)?번호$/],
  ["buyerNo", /^공급받는자(사업자)?(등록)?번호$/],
  ["date", /^(작성일자|작성일|작성연월일|공급연월일|공급일자|공급일|승인일시|승인일자|승인일|거래일시|거래일자|거래일|이용일시|이용일자|이용일|사용일시|사용일자|사용일|매출일자|매출일시|매입일시|매입일자|결제일시|결제일자|일자|날짜)$/],
  ["bizNo", /^(가맹점사업자|(가맹점|거래처)?(사업자등록번호|사업자번호|등록번호))$/],
  ["merchant", /^(가맹점명?|가맹점이름|가맹점상호|상호1?|공급사업자|이용가맹점\(매출표보기\)|상호명|상호\(법인명\)|이용하신곳|이용가맹점(명)?|사용처명?|거래처명?|업체명|이용처|내용|판매처)$/],
  ["supply", /^(공급가액|공급가|공급금액|과세금액)$/],
  ["tip", /^봉사료$/],
  ["vat", /^(세액|세금\(VAT\)|부가세|부가가치세|부가세액)$/],
  ["currency", currencyHeader],
  ["won", /^(원화(환산|이용|결제|청구|승인)?(금액|액)?|((이용|승인|결제|청구|거래|사용)?금액|원화환산금액)\((원화?|KRW|₩)\)|KRW)$/i],
  ["foreign", /^((외화|현지|해외|미화)(이용|승인)?(금액|액)|.*금액\(((?:US)?[$€¥]|[A-Z]{3}|외화|현지통화|달러|포인트|천원|만원|백만원|P)\))$/i],
  ["total", /^(합계금액|합계|총금액|총액|승인금액|이용금액|거래금액|사용금액|매출금액|결제금액|금액|이용액|사용액|결제액|승인액|이용금액\(원\)|승인금액\(원\)|매입금액|국내이용금액.*)$/],
  ["original", /^(원|당초)승인번호$/],
  ["approval", /^승인(번호|No\.?)$/i],
  ["card", /^(카드번호|이용카드|카드No\.?|카드)$/i],
  ["deduct", /^(공제여부결정|공제여부|공제구분|공제)$/],
  ["status", /^(승인구분|거래구분|거래종류|거래상태|구분|상태|취소여부|매출구분|거래유형|승인상태|승인여부|매입구분|매입상태|전표상태|결제상태|처리상태|취소상태|취소구분|상태구분|승인취소구분|거래상태구분)$/],
  ["voidAmount", /^(승인|부분|매출)?취소(금액|액)(\(원\))?$/],
  ["voidDate", /^(승인|매출)?취소(일자|일시|일)$/],
  ["purpose", /^(용도|발행용도|발급용도|거래용도|사용용도|용도구분)$/],
  ["item", /^(품목명?|업종|업종명|가맹점유형|비고|적요|메모)$/],
];

const key = (cell: Cell) => String(cell ?? "").replace(/[\s\r\n]+/g, "").replace(/^[①-⑳]/, "");

// 열 매핑과 같이 단위가 원이 아닌 표를 임의로 확대하거나 환산하지 않는다.
function unitProblem(rows: Cell[][]): TableResult | null {
  const warning = (unit: string): TableResult => ({
    title: "금액 단위 확인", rows: [], skipped: 0, unsure: false,
    issue: `금액 단위가 ${unit}으로 표시되어 있어요. 원화 금액을 원 단위로 표시한 내역을 올려 주세요.`,
  });
  for (const row of rows) {
    const labels = row.map(key);
    // 제목 줄에 나란한 "통화"와 "미화금액" 열은 단위 표시가 아니다.
    if (!labels.some(l => /(?:일시|일자|일|날짜|년월|월|매출구분|결제수단|신고기간)$/.test(l))) {
      const notice = labels.join("").match(/(?:단위|통화)[:：]?(백만원|만원|천원|포인트|외화|달러|미화|유로|엔화|USD|EUR|JPY|CNY|GBP|HKD|TWD|CAD|AUD|[$€¥])/i);
      if (notice) return warning(notice[1]!);
      continue;
    }
    for (const label of labels) {
      const scaled = label.match(/^(?:공급가액|공급가|부가세액?|세액|합계|총액|이용액|승인액|출금액?|입금액?|취소금액)\((백만원|만원|천원|포인트|P)\)$/i);
      if (scaled) return warning(scaled[1]!);
    }
    if (labels.some(l => /금액|출금|입금|공급가|매출|합계/.test(l))) break;
  }
  return null;
}

/** "이용일자/시간", "가맹점명(이용처)"처럼 덧붙인 설명을 뗀 제목. 괄호 안이 다른 나라 돈이면 떼지 않는다. */
const plainTitle = (text: string) => text.replace(/\/(?:시간|시각)$/, "").replace(/\((?!(?:US)?[$€¥]|[A-Z]{3}\)|외화|현지|달러)[^)]*\)$/, "");
const columnOf = (text: string) => COLUMNS.find(([, pattern]) => pattern.test(text)) ??
  (plainTitle(text) === text ? undefined : COLUMNS.find(([, pattern]) => pattern.test(plainTitle(text))));

interface Header {
  index: number;
  columns: Map<Column, number[]>;
}

function findHeader(rows: Cell[][]): Header | null {
  let best: Header | null = null;
  let bestScore = 2;
  rows.forEach((row, index) => {
    if (best && index >= 20) return;
    const columns = new Map<Column, number[]>();
    row.forEach((cell, column) => {
      const text = key(cell);
      const hit = columnOf(text);
      if (hit) columns.set(hit[0], [...(columns.get(hit[0]) ?? []), column]);
    });
    const dates = columns.get("date");
    if (dates?.some(i => /^(이용|승인|거래|사용)일/.test(key(row[i])))) {
      columns.set("date", dates.filter(i => !/^결제일/.test(key(row[i]))));
    }
    // 할부 명세서의 결제·청구금액은 당월 청구분이다. 다른 거래금액끼리의 충돌은 계속 검사한다.
    for (const kind of ["total", "won"] as const) {
      const indices = columns.get(kind);
      if (indices?.some(i => /^(이용|승인)금액(?:\(|$)/.test(key(row[i])))) {
        columns.set(kind, indices.filter(i => !/^(결제|청구|원화청구)금액/.test(key(row[i]))));
      }
    }
    // 적립 포인트나 천원 단위 열은 원화 금액 열이 따로 있으면 참고일 뿐이다.
    const points = columns.get("foreign");
    if (points && (columns.has("won") || columns.has("total"))) {
      const rest = points.filter(i => !/\((포인트|천원|만원|백만원|P)\)$/i.test(key(row[i])));
      if (rest.length) columns.set("foreign", rest);
      else columns.delete("foreign");
    }
    const money = columns.has("foreign") || columns.has("won") || columns.has("total") || columns.has("supply");
    if (!columns.has("date") || !money) return;
    if (columns.size > bestScore) {
      bestScore = columns.size;
      best = { index, columns };
    }
  });
  return best;
}

const DATE_TITLE = /^(작성|공급|승인|거래|이용|사용|매입|결제|취급|기재|기장|처리)?(일시|일자|일|날짜|연월일)$/;
const MONEY_TITLE = /(금액|액)$|^(출금|입금|합계|공급가)$/;
const title = (cell: Cell) => key(cell).replace(/\((원|원화|KRW|₩)\)$/i, "");
const worded = (row: Cell[]) => row.every(cell => !/^[-+−△▲(₩]*\d/.test(key(cell)) && !parseDate(cell));
const isHeading = (row: Cell[]) => row.filter(cell => key(cell)).length > 2 && worded(row) &&
  row.some(cell => DATE_TITLE.test(title(cell))) && row.some(cell => MONEY_TITLE.test(title(cell)));

/** "승인" 아래에 "일자·번호·금액"을 둔 두 줄 제목을 한 줄로 잇는다. 이었을 때 알아보는 열이 늘어날 때만 쓴다. */
function joinHeading(rows: Cell[][]): Cell[][] {
  const size = (labels: string[]) => {
    const card = new Set(labels.flatMap(text => columnOf(text)?.[0] ?? []));
    const bank = new Set(labels.flatMap(text => bankColumn(text) ?? []));
    return Math.max(card.has("date") && (["foreign", "won", "total", "supply"] as const).some(c => card.has(c)) ? card.size : 0,
      bank.has("date") && (bank.has("out") && bank.has("in") || bank.has("amount") && bank.has("balance")) ? bank.size : 0);
  };
  for (let i = 0; i < Math.min(rows.length - 1, 20); i++) {
    const [upper, lower] = [rows[i]!.map(key), rows[i + 1]!.map(key)];
    if (upper.filter(Boolean).length < 2 || lower.filter(Boolean).length < 2 || !worded(rows[i]!) || !worded(rows[i + 1]!)) continue;
    let group = "";
    const both = Array.from({ length: Math.max(upper.length, lower.length) }, (_, at) => {
      const [top, low] = [upper[at] ?? "", lower[at] ?? ""];
      if (top) group = top;
      return low ? [group + low, low, top].find(text => columnOf(text) || bankColumn(text)) ?? low : top;
    });
    if (size(both) > Math.max(2, size(upper), size(lower))) return [...rows.slice(0, i), both, ...rows.slice(i + 2)];
  }
  return rows;
}

/** 홈택스·카드사에서 내려받은 표를 알아서 해석한다. 파일 종류를 고를 필요가 없다. */
export function parseTable(rows: Cell[][], fileName: string, ownBizNo = ""): TableResult | null {
  const units = unitProblem(rows);
  if (units) return units;
  const joined = joinHeading(rows);
  if (joined !== rows && !salesTable(rows, fileName)) rows = joined;
  const headings = rows.flatMap((row, index) => isHeading(row) ? [index] : []);
  return (headings.length > 1 ? severalTables(rows, headings, fileName, ownBizNo) : undefined) ?? oneTable(rows, fileName, ownBizNo);
}

/** 한 시트에 표가 이어지면 제목이 나올 때마다 열을 다시 찾는다. 매출 신고표는 기존 방식대로 읽는다. */
function severalTables(rows: Cell[][], headings: number[], fileName: string, ownBizNo: string): TableResult | undefined {
  const bank = bankTable(rows, fileName);
  if (!bank && salesTable(rows, fileName)) return;
  const first = bank ? headings.find(at => bankTable(rows.slice(at), fileName)) : findHeader(rows)?.index;
  const from = headings.indexOf(first ?? -1);
  if (from < 0 || from === headings.length - 1) return;
  const names = (at: number) => rows[at]!.map(title).filter(Boolean).sort().join("\n");
  // 제목 바로 위에 붙은 글은 그 표의 것이다.
  const starts = headings.slice(from).map((at, i) => {
    let start = at;
    while (i && start - 1 > headings[from + i - 1]! && rows[start - 1]!.some(cell => key(cell)) && worded(rows[start - 1]!) &&
      !rows[start - 1]!.some(cell => /^(소계|합계|총계|총합계)$/.test(key(cell)))) start--;
    return { at, start };
  });
  const before = rows.slice(0, first);
  const parts: TableResult[] = [];
  let other = false, repeated = 0;
  for (const [i, { at, start }] of starts.entries()) {
    const body = rows.slice(at, starts[i + 1]?.start);
    const own = i ? rows.slice(start, at) : [];
    const context = own.length ? [...before.filter(row => /기간|20\d\d년/.test(row.map(key).join(""))), ...own] : before;
    const part = oneTable([...context, ...body], fileName, ownBizNo);
    if (!part) { other ||= body.slice(1).some(row => row.some(cell => parseDate(cell))); continue; }
    if (i && names(at) !== names(first!)) {
      // 열이 다른 표는 거래처가 있고 같은 종류일 때만 잇는다. 기간별 요약을 거래로 더하지 않는다.
      const main = parts[0];
      const alike = !!main && !!main.deposits === !!part.deposits && part.rows.every(row => row.evidence === main.rows[0]?.evidence &&
        row.direction === main.rows[0]?.direction && row.merchant !== "이름 없음");
      if (!alike) { other ||= part.rows.length > 0 || !!part.deposits?.count; continue; }
      const known = new Set(parts.flatMap(table => table.rows).map(rowKey));
      const fresh = part.rows.filter(row => !known.has(rowKey(row)));
      repeated += part.rows.length - fresh.length;
      part.rows = fresh;
    }
    parts.push(part);
  }
  if (!parts.length) return;
  const all = parts.flatMap(table => table.rows);
  if (!bank) reconcileCards(all);
  const add = (pick: (table: TableResult) => number | undefined) => parts.reduce((sum, table) => sum + (pick(table) ?? 0), 0);
  const issue = [...new Set([...parts.map(table => table.issue),
    other && "한 시트에 모양이 다른 표가 함께 있어 그 표는 넣지 않았어요. 따로 저장해 올려 주세요.",
    repeated && `한 시트의 다른 표에도 있는 ${repeated}건은 한 번만 넣었어요. 따로 쓴 돈이면 직접 적어 주세요.`].filter(Boolean))].join(" ");
  return {
    ...parts[0]!, title: parts[0]!.title.replace(/\d+(?=건$)/, String(all.length)), rows: all,
    skipped: add(table => table.skipped), explained: add(table => table.explained), voided: add(table => table.voided) || undefined,
    issue: issue || undefined, unsure: parts.some(table => table.unsure),
    ...(bank && { deposits: { count: add(table => table.deposits?.count), total: add(table => table.deposits?.total) } }),
  };
}
const rowKey = (row: TableRow) => JSON.stringify([row.date, row.merchant, row.total, row.approvalNo]);

function oneTable(rows: Cell[][], fileName: string, ownBizNo: string): TableResult | null {
  // 카카오뱅크처럼 "거래금액" 한 칸만 있는 통장 내역을 카드 내역으로 읽지 않게 먼저 본다.
  const bank = bankTable(rows, fileName);
  if (bank) return bank;
  const report = salesTable(rows, fileName);
  if (report) return report;
  const header = findHeader(rows);
  if (!header) return null;
  const { columns } = header;
  const at = (row: Cell[], column: Column, nth = 0): Cell => {
    const index = columns.get(column)?.[nth];
    return index === undefined ? undefined : row[index];
  };
  const heading = rows.slice(0, header.index).flat().map(key).join(" ");
  const label = `${fileName.normalize("NFC")} ${heading}`;
  const headerText = (rows[header.index] ?? []).map(key).join(" ");
  const isInvoice = columns.has("supplierNo") || columns.has("buyerNo") || /세금계산서|계산서목록/.test(label);
  const warning = !isInvoice && settlementWarning(label, headerText);
  if (warning) return warning;
  const isFreeInvoice = isInvoice && /(?<!세금)계산서/.test(label) && !/세금계산서/.test(label);
  const cashSales = ["발행구분", "매출일시", "총금액", "승인번호", "발급수단", "거래구분"].every(s => headerText.split(" ").includes(s));
  const isCash = cashSales || /현금영수증/.test(label);
  const merchantSales = ["승인번호", "카드구분", "카드종류", "승인금액", "거래일자", "거래시간", "할부기간"].every(s => headerText.split(" ").includes(s))
    || /여신금융협회|cardsales\.or\.kr/i.test(label);
  const isDebit = /체크|직불/.test(label);
  const own = ownBizNo.replace(/\D/g, "");
  const body = rows.slice(header.index + 1);

  let fileDirection: Direction | null = null;
  if (/매출|판매내역/.test(label) || /매출일자|매출금액/.test(headerText)) fileDirection = "sale";
  if (/매입|사용내역|이용내역|지출|이용대금명세서|카드청구명세서|카드이용명세서/.test(key(label))) fileDirection = "purchase";

  if (fileDirection === null && cardUse(headerText)) fileDirection = "purchase";
  // 공제 여부는 산 쪽에만 붙는다. 홈택스 사업용 카드 파일은 이름을 바꿔 올려도 산 돈으로 읽는다.
  if (fileDirection === null && !isInvoice && columns.has("deduct")) fileDirection = "purchase";
  if (cashSales || merchantSales) fileDirection = "sale";
  const result: TableRow[] = [];
  const headingLines = rows.slice(0, header.index).map(row => row.map(key).join(" "));
  const dateOf = tableDateReader(headingLines, fileName);
  const issues = new Set<string>();
  let explained = 0;
  let skipped = 0;
  const flipped = new Set<TableRow>();
  const voids: { row: TableRow; amount: number; date: string; cancelled: boolean }[] = [];
  for (const row of body) {
    if (!row || row.every((cell) => key(cell) === "")) continue;
    if (!key(at(row, "approval")) && (["merchant", "status"] as const).some(c =>
      columns.get(c)?.some(i => /^(소계|합계|총계|총합계)$/.test(key(row[i]))))) continue;
    const date = dateOf(at(row, "date"));
    if (!date) {
      if (!/합계|소계|총계/.test(row.map(key).join(""))) {
        skipped++;
        if (monthDay.test(bareDate(at(row, "date")))) { issues.add(yearWarning); explained++; }
      }
      continue;
    }
    const currency = key(at(row, "currency")).toUpperCase();
    const foreign = currency ? nonWon(currency)
      : !/^[-0.,]*$/.test(key(at(row, "foreign"))) || /해외(이용|사용|승인|거래)|외화내역/.test(label);
    const headerRow = rows[header.index]!;
    const billedWon = (columns.get("won") ?? []).every(i => /^(결제|청구|원화청구)금액/.test(key(headerRow[i])));
    const purchaseTotal = (columns.get("total") ?? []).some(i => /^(이용|승인)금액$/.test(key(headerRow[i])));
    const useWon = !!key(at(row, "won")) && (foreign || !billedWon || !purchaseTotal);
    if (foreign && (!useWon || parseWon(at(row, "won")) === null)) {
      explained++;
      issues.add("원화 환산금액이 없는 거래는 제외했어요. 원화 금액이 있는 내역을 올려 주세요.");
      skipped++;
      continue;
    }
    const amount = useWon ? "won" : "total";
    let supply = parseWon(at(row, "supply"));
    let vat = parseWon(at(row, "vat"));
    let total = parseWon(at(row, amount));
    const grossConfirmed = total !== null;
    const malformed = (supply === null && !!key(at(row, "supply"))) ||
      (vat === null && !!key(at(row, "vat"))) || (total === null && !!key(at(row, amount)));
    const mixedConflict = useWon && !foreign && (columns.get("total") ?? []).some(i => {
      const title = key(headerRow[i]);
      if (title === "결제금액" && (columns.get("won") ?? []).some(j => /^(이용|승인)금액/.test(key(headerRow[j])))) return false;
      return !!key(row[i]) && parseWon(row[i]) !== total && !/^원화/.test(key(headerRow[columns.get("won")![0]!]));
    });
    const competing = mixedConflict || (["date", "supply", "vat", amount] as const).some((column) =>
      columns.get(column)?.slice(1).some((index) => key(row[index]) && (column === "date"
        ? dateOf(row[index]) !== date
        : parseWon(row[index]) === null || parseWon(row[index]) !== parseWon(at(row, column)))));
    if (total === null && supply !== null) total = supply + (vat ?? 0);
    if (total === null || total === 0 || !Number.isSafeInteger(total)) {
      skipped += 1;
      continue;
    }
    const vatMissing = vat === null;
    vat ??= 0;
    supply ??= total - vat;

    const status = (columns.get("status") ?? []).map(i => {
      const value = key(row[i]);
      if (key(rows[header.index]?.[i]) === "취소여부" && /^(Y|예|1)$/i.test(value)) return "취소";
      return /^(미취소|취소아님|취소불가)$/.test(value) ? "" : value;
    }).join(" ");
    if (/거절|실패|한도초과/.test(status)) continue;
    // 원래 결제 줄에 취소금액이나 취소일만 덧붙이는 카드사가 있다. 결제와 취소를 두 줄로 나눠 적는다.
    const voidDate = dateOf(at(row, "voidDate"));
    const badVoidDate = !/^-?$/.test(key(at(row, "voidDate"))) && (!voidDate || voidDate < date);
    const refund = parseWon(at(row, "voidAmount"));
    const badRefund = total > 0 && (refund === null ? !/^-?$/.test(key(at(row, "voidAmount"))) : Math.abs(refund) > total);
    const voided = total > 0 && !badRefund && !badVoidDate ? Math.abs(refund ?? 0) || (voidDate ? total : 0) : 0;
    const cancelled = /취소|반품|환불/.test(status);
    if (cancelled && total > 0 && !voided && !badRefund && !badVoidDate) {
      supply = -supply;
      vat = -vat;
      total = -total;
    }

    const supplierNo = String(at(row, "supplierNo") ?? "").replace(/\D/g, "");
    const buyerNo = String(at(row, "buyerNo") ?? "").replace(/\D/g, "");
    let direction = fileDirection;
    if (own && supplierNo === own) direction = "sale";
    else if (own && buyerNo === own) direction = "purchase";
    // 파일명이나 한쪽 번호가 반복된다는 사실만으로 제3자 거래를 본인 장부에 넣지 않는다.
    const unmatched = isInvoice && !!own && ((supplierNo === own) === (buyerNo === own) ||
      (fileDirection !== null && direction !== fileDirection));
    const resolved: Direction = direction ?? "purchase";

    // 전자세금계산서 목록은 상호 열이 공급자·공급받는자 순서로 두 번 나온다.
    const twoNames = (columns.get("merchant")?.length ?? 0) > 1;
    const merchant = String(at(row, "merchant", twoNames && resolved === "sale" ? 1 : 0) ?? "").trim();
    const rawNo = isInvoice && (supplierNo || buyerNo)
      ? resolved === "sale" ? buyerNo : supplierNo
      : String(at(row, "bizNo") ?? "").replace(/\D/g, "");
    const deduct = key(at(row, "deduct"));
    const purpose = key(at(row, "purpose"));
    const personal = /소득공제/.test(purpose);
    const cardPurpose = isCash || isInvoice || resolved !== "purchase" ? undefined :
      /^(사업|업무)(용|지출|비용)$/.test(purpose) ? "business" : /^(개인용|개인지출|가계지출)$/.test(purpose) ? "personal" : undefined;
    result.push({
      date,
      ...(cardPurpose && {cardPurpose}),
      merchant: merchant || (cashSales ? "홈택스 현금영수증" : merchantSales ? "여신금융협회" : "이름 없음"),
      ...(resolved === "sale" && !isInvoice ? {sales: {source: merchantSales ? "여신금융협회" as const :
        cashSales || /홈택스/.test(label) ? "홈택스" as const : "매출표" as const}} : {}),
      merchantNo: isBizNo(rawNo) ? formatBizNo(rawNo) : undefined,
      direction: resolved,
      evidence: isInvoice
        ? isFreeInvoice ? "invoice" : "tax_invoice"
        : isCash ? (personal ? "cash_receipt_personal" : "cash_receipt") : "card",
      supply,
      vat,
      total,
      approvalNo: String(at(row, "approval") ?? "").trim() || undefined,
      originalApprovalNo: key(at(row, "original")) || undefined,
      partialRefund: /부분취소/.test(status) || undefined,
      cardNo: String(at(row, "card") ?? "").trim() || undefined,
      hint: (columns.get("item") ?? []).map((index) => String(row[index] ?? "")).join(" ").trim(),
      electronic: isInvoice ? !/종이/.test(label) : undefined,
      sentOn: isInvoice ? parseDate(at(row, "sentOn")) ?? undefined : undefined,
      // 수정세금계산서는 발급기한이 사유마다 달라 늦었는지 이 날짜로 정하지 않는다.
      issuedOn: isInvoice && !/수정/.test(key(at(row, "invoiceKind"))) ? parseDate(at(row, "issuedOn")) ?? undefined : undefined,
      registered: !isInvoice && !isCash && columns.has("deduct") ? true : undefined,
      check: unmatched ? "내 사업자번호가 보이지 않아 판 것인지 산 것인지 모르겠어요. 원본을 봐 주세요."
        : competing ? "같은 종류의 날짜·금액 열이 서로 달라요. 원본에서 거래일과 금액을 확인해 주세요."
        : !grossConfirmed && columns.get("tip")?.some(i => !/^-?$/.test(key(row[i])) && parseWon(row[i]) !== 0)
        ? "봉사료가 따로 있고 결제 총액이 없어요. 원본에서 금액을 확인해 주세요."
        : badVoidDate ? "취소일을 읽지 못했거나 승인일보다 빨라요. 원본에서 확인해 주세요."
        : badRefund ? "취소금액을 읽지 못했거나 승인금액보다 커요. 원본에서 확인해 주세요."
        : malformed ? "금액 칸에 읽을 수 없는 값이 있어요. 원본에서 확인해 주세요."
        : total !== supply + vat || (vat !== 0 && (Math.sign(vat) !== Math.sign(total) || Math.abs(vat) > Math.abs(total) / 11 + 1))
        ? "공급가액·부가세와 합계를 원본에서 확인해 주세요."
        : isInvoice && !isFreeInvoice && vatMissing ? "세금계산서의 세액이 비어 있어요. 원본에서 확인해 주세요."
        : resolved === "sale" && vatMissing && !isFreeInvoice ? "매출 세액이 비어 있어요. 과세 여부와 부가세를 확인해 주세요." : undefined,
      grossConfirmed: vatMissing && grossConfirmed && !isInvoice ? true : undefined,
      vatMissing: vatMissing && !isFreeInvoice ? true : undefined,
      vatBlocked: /불공제|선택불가|공제불가/.test(deduct) ? "홈택스에서 공제 대상이 아니라고 표시된 거래예요." : undefined,
      debit: isDebit || undefined,
    });
    if (cancelled && !voided && total < 0 && (parseWon(at(row, amount)) ?? 1) > 0) flipped.add(result[result.length - 1]!);
    if (voided) voids.push({ row: result[result.length - 1]!, amount: voided, date: voidDate && voidDate >= date ? voidDate : date, cancelled });
  }
  for (const { row, amount, date, cancelled } of voids) {
    const vat = amount === row.total ? row.vat : Math.round(row.vat * amount / row.total);
    const refund: TableRow = { ...row, date, supply: vat - amount, vat: vat && -vat, total: -amount, originalApprovalNo: row.approvalNo, partialRefund: amount < row.total || undefined };
    // 취소 줄이 따로 있는 파일이면 원래 결제가 이미 한 줄 있다. 그때는 취소만 남긴다.
    const paid = cancelled && result.some(other => other !== row && other.total === row.total && !!row.approvalNo &&
      [row.approvalNo, row.originalApprovalNo].includes(other.approvalNo));
    if (paid) Object.assign(row, refund);
    else result.splice(result.indexOf(row) + 1, 0, refund);
  }
  const voided = settleFlags(result, flipped, (columns.get("status") ?? []).some(i => key(rows[header.index]?.[i]) === "취소여부"));
  if (!result.length && !issues.size && !voided) return null;
  reconcileCards(result);
  const direction = result[0]?.direction === "sale" ? "매출" : "매입";
  const kind = isInvoice ? (isFreeInvoice ? "계산서" : "세금계산서") : isCash ? "현금영수증" : "카드";
  return {
    title: `${kind} ${direction} ${result.length}건`,
    rows: result,
    skipped,
    explained,
    voided: voided || undefined,
    issue: [...issues].join(" ") || undefined,
    unsure: fileDirection === null && !(own && isInvoice),
  };
}

/**
 * 취소 표시가 붙은 양수 금액은 카드사마다 뜻이 다르다. 결제 줄에 표시만 덧붙인 것인지, 취소 줄이 따로 있는 것인지 파일 전체를 보고 정한다.
 * 결제와 취소가 한 줄인 파일이면 쓴 돈이 없으므로 줄을 빼고, 뺀 건수를 돌려준다.
 */
function settleFlags(rows: TableRow[], flipped: Set<TableRow>, flag: boolean): number {
  const same = (a: TableRow, b: TableRow) => a.total === -b.total && sameCard(a.cardNo, b.cardNo) &&
    (!!a.approvalNo && !!b.approvalNo && [a.approvalNo, a.originalApprovalNo].some(no => !!no && approvalKey(no) === approvalKey(b.approvalNo!)) || a.merchant === b.merchant);
  const marked = [...flipped].filter(row => row.direction === "purchase" && row.evidence === "card" && !row.partialRefund);
  if (!marked.length) return 0;
  const others = rows.filter(row => !flipped.has(row));
  const lone: TableRow[] = [];
  let paired = 0;
  for (const row of marked) {
    // 원래 결제와 취소 줄에 모두 표시가 있으면 양수 줄은 원래 결제다.
    if (others.some(other => other.total === row.total && same({ ...row, total: -row.total }, other))) {
      [row.supply, row.vat, row.total] = [-row.supply, -row.vat, -row.total];
      paired += 1;
    } else if (others.some(other => other.date <= row.date && same(row, other))) paired += 1;
    else lone.push(row);
  }
  if (paired || !flag && lone.length < 3) return 0;
  const drop = new Set(lone);
  rows.splice(0, rows.length, ...rows.filter(row => !drop.has(row)));
  return lone.length;
}

export const REFUND_CHECK = "짝이 되는 원승인을 확인할 수 없어요. 승인 내역도 올려 주세요.";
export type CardRecord = Pick<TableRow, "date" | "direction" | "evidence" | "total" | "merchant" |
  "sales" | "merchantNo" | "approvalNo" | "originalApprovalNo" | "partialRefund" | "cardNo" | "check">;

/** 같은 카드도 "4567-12**-****-1234", "본인 1234"처럼 자료마다 다르게 적힌다. 보이는 숫자가 어긋날 때만 다른 카드다. */
export function sameCard(a?: string, b?: string): boolean {
  if (!a || !b) return true;
  const [x, y] = [a, b].map((text) => text.replace(/[^\d*xX●•＊]/g, "").replace(/\D/g, "*"));
  if (x!.length === y!.length) return [...x!].every((char, i) => char === "*" || y![i] === "*" || char === y![i]);
  const [p, q] = [x!, y!].map((text) => text.match(/\d{4}$/)?.[0]);
  return !p || !q || p === q;
}
/** 엑셀은 승인번호 앞의 0을 떼기도 한다. */
export const approvalKey = (id: string) => id.replace(/[\s-]/g, "").toUpperCase().replace(/^0+(?=.)/, "");

/** 원승인이 늦게 들어오거나 삭제될 수 있어 날짜순으로 잔액을 다시 계산한다. */
export function reconcileCards(rows: CardRecord[], reversed?: Set<CardRecord>) {
  const remaining = new Map<CardRecord, number>();
  const approvals = new Map<string, CardRecord[]>();
  const name = (r: CardRecord) => r.merchant.replace(/\s/g, "").toLowerCase();
  function storeKeys(row: CardRecord, partial: boolean, unnumbered: boolean) {
    const prefix = [row.direction, partial ? "*" : Math.abs(row.total), unnumbered ? "no" : "all"].join("/");
    const merchant = name(row);
    const keys: string[] = [];
    if (merchant && merchant !== "이름없음") keys.push(prefix + "/m/" + merchant);
    if (row.merchantNo) keys.push(prefix + "/b/" + row.merchantNo);
    return keys;
  }
  const needsPartial = rows.some(row => row.partialRefund);
  const needsFallback = rows.some(row => row.total < 0 && !row.originalApprovalNo && !row.approvalNo);
  const refunds: CardRecord[] = [];
  for (const row of rows) {
    if (row.check === REFUND_CHECK) delete row.check;
    if (row.check || row.evidence !== "card" || row.sales && isSalesReport(row.sales)) continue;
    if (row.total < 0) { refunds.push(row); continue; }
    remaining.set(row, row.total);
    const keys = row.approvalNo ? ["a/" + approvalKey(row.approvalNo)] : [];
    for (const missing of [true, false]) {
      if (missing ? row.approvalNo : !needsFallback) continue;
      keys.push(...storeKeys(row, false, missing));
      if (needsPartial) keys.push(...storeKeys(row, true, missing));
    }
    for (const key of keys) {
      if (!approvals.has(key)) approvals.set(key, []);
      approvals.get(key)!.push(row);
    }
  }
  for (const r of refunds.sort((a,b) => a.date.localeCompare(b.date))) {
    const ref = r.originalApprovalNo || r.approvalNo;
    const amount = -r.total;
    function match(keys: string[]) {
      let found: CardRecord | undefined;
      for (const key of keys) {
        for (const a of approvals.get(key) ?? []) {
          if (a === found || a.date > r.date || a.direction !== r.direction || remaining.get(a)! < amount) continue;
          if (a.sales && r.sales && a.sales.source !== r.sales.source) continue;
          if (!sameCard(a.cardNo, r.cardNo)) continue;
          if (a.merchantNo && r.merchantNo ? a.merchantNo !== r.merchantNo : name(a) !== name(r)) continue;
          if (found) return null; // 후보가 두 개면 더 찾지 않고 보류한다.
          found = a;
        }
      }
      return found;
    }
    let original = ref ? match(["a/" + approvalKey(ref)]) : undefined;
    if (original === undefined && !r.originalApprovalNo) original = match(storeKeys(r, !!r.partialRefund, !!ref));
    if (original) {
      remaining.set(original, remaining.get(original)! - amount);
      if (original.total === amount) {
        reversed?.add(original);
        reversed?.add(r);
      }
    } else r.check = REFUND_CHECK;
  }
}
