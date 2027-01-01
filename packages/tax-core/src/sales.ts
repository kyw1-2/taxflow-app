import { currencyHeader, nonWon, unitWarning, parseDate, parseWon } from "./parse";
import type { Entry } from "./model";
import type { Cell, TableResult, TableRow } from "./table";

/** 결제수단별 월 매출표를 주는 판매처. 열 이름의 근거는 data/forms/SALES.md. */
const malls = ["요기요", "쿠팡", "11번가", "G마켓", "옥션", "온라인몰"] as const;
type Mall = typeof malls[number];

export interface SalesInfo {
  source: "배달의민족" | "쿠팡이츠" | "스마트스토어" | "토스페이먼츠" | Mall | "포스" | "홈택스" | "여신금융협회" | "매출표";
  month?: boolean;
  sheet?: number;
  order?: string;
  store?: string;
  /** 짝이 없는 카드 취소를 원본과 대조해 확인했다. */
  refundConfirmed?: true;
  tax?: "taxable" | "exempt";
  /** 과세 매출이 한 줄도 없는 스마트스토어 자료. 세금계산서를 발급하지 않는 간이과세자는 상품과 상관없이 모두 면세로 적혀 나온다. */
  allExempt?: true;
  /** 배달앱·오픈마켓·결제대행사 이름으로 결제된 돈. 홈택스의 신용카드 자료에는 들어 있지 않다. */
  agency?: boolean;
}
const clean = (x: Cell) => String(x ?? "").normalize("NFC").replace(/\s+/g, "");
const guide = "정산액 대신 매출 날짜와 결제수단별 금액이 있는 부가세 신고 자료를 올려 주세요.";
function result(source: string, rows: TableRow[], issue?: string): TableResult {
  return { title: source + " 매출 " + rows.length + "건", rows, issue, skipped: 0, unsure: false };
}

// 월의 마지막 날은 정렬·신고기간을 위한 값이다. 거래일로 표시하지 않도록 월 합계 표시도 저장한다.
export function salesDate(cell: Cell) {
  const s = clean(cell);
  const m = s.match(/^(20\d\d)(?:년|[./-])?(0?[1-9]|1[012])월?$/);
  if (m) return { date: new Date(Date.UTC(+m[1]!, +m[2]!, 0)).toISOString().slice(0, 10), month: true };
  const date = parseDate(cell);
  return date ? { date, month: false } : null;
}
type Period = NonNullable<ReturnType<typeof salesDate>>;
const methods = ["card", "cash_receipt", "etc"] as const;
const agencies = new Set<SalesInfo["source"]>(["배달의민족", "쿠팡이츠", "스마트스토어", "토스페이먼츠", ...malls]);

function split(rows: TableRow[], period: Period, sales: SalesInfo, amounts: number[], check?: string) {
  for (const [i, total] of amounts.entries()) {
    if (!total) continue;
    const known = sales.tax === "taxable";
    // 부가가치세법 제29조⑦. 과세라고 명시된 공급대가만 기존 직접 입력과 같은 방식으로 나눈다.
    const vat = known ? Math.round(total / 11) : 0;
    rows.push({date: period.date, merchant: sales.source, direction: "sale", evidence: methods[i]!, supply: total - vat, vat, total,
      grossConfirmed: true, vatMissing: !sales.tax || undefined, check, hint: "",
      sales: { ...sales, month: period.month, agency: sales.agency ?? (agencies.has(sales.source) && methods[i] !== "cash_receipt") ? true : undefined }});
  }
}

function periodOfReport(rows: Cell[][], index: number, name: string) {
  const before = rows.slice(0, index).map(r => r.map(clean).join(" ")).filter(s => s.includes("조회기간"));
  const periodText = (before.length ? before.join(" ") : name).normalize("NFC");
  const range = periodText.match(/^조회기간\s*:?\s*(20\d\d[./-]\d{1,2}[./-]\d{1,2})\s*[~〜]\s*(20\d\d[./-]\d{1,2}[./-]\d{1,2})$/);
  if (range) {
    const from = parseDate(range[1]), to = parseDate(range[2]);
    return from && to && from <= to && from.slice(0, 7) === to.slice(0, 7) ? salesDate(from.slice(0, 7)) : null;
  }
  const months = new Set(Array.from(periodText.matchAll(/(?<!\d)(20\d\d)\s*(?:년|[./-])?\s*(0?[1-9]|1[012])월?(?!\d)/g),
    m => m[1] + "-" + m[2]!.padStart(2, "0")));
  return months.size === 1 && !/반기|분기|[~〜]|20\d{6}|20\d\d[./-]\d{1,2}[./-]\d/.test(periodText) ? salesDate([...months][0]) : null;
}

// 배민 셀프서비스의 결제수단별 매출 합계는 사장님 부담 할인이 이미 빠진 금액이다.
function repeated(header: string[], fields: string[]) {
  return fields.some(key => header.indexOf(key) !== header.lastIndexOf(key));
}
function baemin(rows: Cell[][], index: number, h: string[], name: string) {
  const source = "배달의민족";
  if (repeated(h, baeminFields) || h.filter(c => dates.test(c)).length > 1) return result(source, [], guide);
  const month = periodOfReport(rows, index, name);
  const day = h.findIndex(c => dates.test(c));
  const data: TableRow[] = [];
  const types = ["기타매출", "카드매출", "현금매출", "배민만나서결제카드", "배민만나서결제현금"];
  let issue: string | undefined;
  for (const r of rows.slice(index + 1)) {
    const type = clean(r[h.indexOf("매출구분")]);
    if (!type || /계$/.test(type)) continue;
    const value = (title: string) => parseWon(r[h.indexOf(title)]);
    const supply = value("공급가액"), vat = value("부가세"), total = value("합계");
    const p = day < 0 ? month : salesDate(r[day]);
    if (!p || !types.includes(type) || supply === null || vat === null || total === null) {
      if (total !== null || types.includes(type)) issue = "배민 부가세 신고내역을 한 달씩 받아 연도와 월이 보이게 올려 주세요.";
      continue;
    }
    if (!total && !supply && !vat) continue;
    const check = supply + vat !== total ? "공급가액·부가세와 합계를 확인해 주세요." :
      type === "배민만나서결제현금" ? "만나서 결제한 현금의 현금영수증 발행 여부를 확인해 주세요." : undefined;
    data.push({date: p.date, merchant: source, direction: "sale", hint: "", check, supply, vat, total,
      evidence: type.endsWith("카드") || type === "카드매출" ? "card" : type === "현금매출" ? "cash_receipt" : "etc",
      sales: { source, month: p.month, agency: type === "카드매출" || type === "기타매출" || undefined }});
  }
  return result(source, data, issue ?? (data.length ? undefined : guide));
}

function toss(rows: Cell[][], index: number, h: string[], name: string) {
  const source = "토스페이먼츠";
  if (repeated(h, ["구분", "결제수단", "합계"])) return result(source, [], guide);
  const period = periodOfReport(rows, index, name);
  const cols = h.flatMap((s, i) => {
    const p = salesDate(s);
    return p?.month ? [{ i, p }] : [];
  });
  if (new Set(cols.map(c => c.p.date)).size !== cols.length) return result(source, [], guide);
  if (!cols.length && period) cols.push({ i: h.indexOf("합계"), p: period });
  if (!cols.length) return result(source, [], "토스페이먼츠 부가세 신고 자료를 한 달씩 조회해 연도와 월이 보이게 올려 주세요.");
  const data: TableRow[] = [];
  const kind = h.indexOf("구분"), method = h.indexOf("결제수단");
  for (const { i, p } of cols) {
    let group = -1;
    const sums = [0, 0, 0], subtotals: (number | undefined)[] = [], seen = new Set<number>();
    for (let j = index + 1; j < rows.length; j++) {
      const r = rows[j]!, title = clean(r[kind]), sub = clean(r[method]);
      if (title) group = ["신용·체크카드", "현금영수증발행분", "기타(정규영수증외매출분)"].indexOf(title);
      if (!sub || group < 0 || !clean(r[i])) continue;
      const value = parseWon(r[i]);
      if (value === null) return result(source, [], guide);
      if (/(합계|소계|총계)$/.test(sub)) {
        if (subtotals[group] !== undefined) return result(source, [], guide);
        subtotals[group] = value;
      } else {
        seen.add(group);
        sums[group] = sums[group]! + value;
      }
    }
    const mismatch = subtotals.some((v, k) => seen.has(k) && v !== sums[k]);
    split(data, p, { source }, sums.map((v, k) => subtotals[k] ?? v), mismatch ? "결제수단별 합계가 상세내역과 달라요." : undefined);
  }
  return result(source, data, data.length ? undefined : guide);
}

const baeminFields = ["매출구분", "공급가액", "부가세", "합계"];
const eats = ["신용카드(판매)", "현금(판매)", "기타(판매)", "신용카드(환불)", "현금(환불)", "기타(환불)"];
const smart = ["과세매출금액", "면세매출금액", "신용카드매출전표", "현금영수증", "기타"];
const pos = ["실매출", "카드", "현금", "간편결제"];
const normalizeCard = (s: string) => s.replace(/^카드\((판매|환불)\)$/, "신용카드($1)");
const dates = /^(매출인식시점|세금신고기준일|세금신고일|일자|날짜|거래일자|매출일자)$/;
function shape(h: string[]) {
  return [eats, smart, pos].find(names => names.every(s => h.includes(s)));
}
function stacked(upper: string[], lower: string[]) {
  let group = "";
  return upper.map((s, i) => {
    if (s) group = s;
    const t = lower[i] ?? "";
    if (!t) return s;
    for (const key of [s + t, t + "(" + group + ")", group + "(" + t + ")", t, s]) {
      const label = normalizeCard(key);
      if (dates.test(label) || eats.includes(label) || smart.includes(label) || pos.includes(label)) return label;
    }
    return s;
  });
}

/** 스마트스토어의 현금영수증은 소득공제·지출증빙·발행 제외 세 칸이다. 발행 제외는 2025-10-29 거래부터 생겼다. */
function cashColumns(upper: string[], lower: string[]) {
  const receipt: number[] = [], excluded: number[] = [];
  let group = "";
  upper.forEach((s, i) => {
    if (s) group = s;
    if (!group.startsWith("현금영수증")) return;
    const part = (group.slice(5) + (lower[i] ?? "")).replace(/[()[\]]/g, "");
    if (part === "소득공제" || part === "지출증빙") receipt.push(i);
    else if (part === "발행제외") excluded.push(i);
  });
  return receipt.length ? { receipt, excluded } : null;
}

type Part = "period" | "total" | "taxed" | "free" | "zero" | "card" | "cash" | "unissued" | "etc" | "storeCard" | "storeCash";
const parts: [Part, RegExp][] = [
  ["period", /^(기준년월|매출인식월|(부가세)?신고기간|년\/?월|매출월|기준월)$/],
  ["total", /^(총매출(금액|액)|합계(금액)?|총합계)$/],
  ["taxed", /^과세매출(금액|액)?$/],
  ["free", /^면세매출(금액|액)?$/],
  ["zero", /^영세(율)?매출(금액|액)?$/],
  ["card", /^신용([/·]?체크)?카드(전표)?(결제|발행)?(매출)?(금액)?$|^온라인(신용)?카드$/],
  ["unissued", /현금.*(발행제외|미발행)/],
  ["cash", /^(온라인)?현금영수증(결제|발행)?(매출)?(금액)?$|^현금결제(금액)?\(?(현금영수증|소득공제|지출증빙)?\)?$|^현금영수증\(?(소득공제|지출증빙)\)?$/],
  ["etc", /^(온라인)?(휴대폰|휴대전화|핸드폰|기타|선불전자)(결제|매출)?(금액)?$|^(G마켓|옥션)?쿠폰(금액)?$/i],
  ["storeCard", /^현장(신용)?카드$/],
  ["storeCash", /^현장현금$/],
];
const partOf = (title: string) => parts.find(([, pattern]) => pattern.test(title.replace(/\(원\)$/, "")))?.[0];

function mallOf(titles: string[], label: string): Mall {
  if (titles.some(t => /^(온라인|현장)(신용)?카드$/.test(t))) return "요기요";
  if (titles.includes("매출인식월")) return "쿠팡";
  if (titles.includes("부가수수료")) return "11번가";
  return malls.find(name => label.includes(name)) ?? (titles.some(t => /^G마켓쿠폰/i.test(t)) ? "G마켓" : "온라인몰");
}

/** 요기요·쿠팡 윙·11번가·G마켓·옥션의 월별 매출표. 결제수단별 합이 총매출과 같을 때만 바로 넣는다. */
function mall(rows: Cell[][], index: number, upper: string[], fileName: string): TableResult | null {
  const next = (rows[index + 1] ?? []).map(clean);
  const twoLines = next.some(Boolean) && !next.some(s => /\d/.test(s));
  let group = "";
  const titles = Array.from({ length: Math.max(upper.length, twoLines ? next.length : 0) }, (_, i) => {
    const top = upper[i] ?? "", low = twoLines ? next[i] ?? "" : "";
    if (top) group = top;
    if (!low) return top;
    return [group + low, low, top].find(title => partOf(title)) ?? top;
  });
  const at = new Map<Part, number[]>();
  titles.forEach((title, i) => {
    const part = partOf(title);
    if (part) at.set(part, [...(at.get(part) ?? []), i]);
  });
  if (!at.has("period") || !at.has("card") || !(at.has("cash") || at.has("etc")) || !(at.has("total") || at.has("taxed"))) return null;
  const label = clean(fileName) + rows.slice(0, index).flat().map(clean).join(" ");
  const source = mallOf(titles, label);
  const once: Part[] = ["period", "total", "taxed", "free", "zero", "card", "storeCard", "storeCash"];
  if (once.some(part => (at.get(part)?.length ?? 0) > 1)) return result(source, [], guide);
  // 쿠팡은 직접 보내는 상품과 로켓그로스를 다른 파일로 준다.
  const store = source !== "쿠팡" ? undefined : /로켓그로스/.test(label) ? "로켓그로스" : "마켓플레이스";
  const data: TableRow[] = [];
  let invalid = false;
  for (const r of rows.slice(index + (twoLines ? 2 : 1))) {
    if (!r || r.every(c => !clean(c)) || r.some(c => /^(총계|소계|합계|총합계)$/.test(clean(c)))) continue;
    const money = (part: Part) => (at.get(part) ?? []).map(i => /^-?$/.test(clean(r[i])) ? 0 : parseWon(r[i]));
    const all = parts.slice(1).flatMap(([part]) => money(part));
    const cell = r[at.get("period")![0]!];
    const days = clean(cell).match(/^(20\d\d)[./-]?(\d\d)[./-]?01[~〜](20\d\d)[./-]?(\d\d)[./-]?\d\d$/);
    const period = salesDate(days && days[1] === days[3] && days[2] === days[4] ? `${days[1]}-${days[2]}` : cell);
    if (!period?.month || all.includes(null)) {
      if (all.some(n => n)) invalid = true;
      continue;
    }
    const of = (part: Part) => money(part).reduce<number>((n, x) => n + x!, 0);
    const paid = [of("card"), of("cash"), of("etc")];
    const [stood, handed, unissued, taxed, free, zero] = [of("storeCard"), of("storeCash"), of("unissued"), of("taxed"), of("free"), of("zero")];
    const sum = paid.reduce((n, x) => n + x, 0) + stood + handed + unissued;
    const whole = at.has("total") ? of("total") : taxed + free + zero;
    if (!sum && !whole) continue;
    if (!sum) { invalid = true; continue; }
    const check = sum !== whole ? "총매출과 결제수단별 합계가 달라요. 원본에서 확인해 주세요."
      : zero ? "영세율로 판 매출이 섞여 있어요. 과세 매출과 나눠 확인해 주세요."
      : taxed && free ? "과세와 면세를 결제수단별로 나눠 확인해 주세요." : undefined;
    const sales = { source, store, tax: !at.has("taxed") ? undefined : free ? "exempt" : "taxable" } as const;
    split(data, period, sales, paid, check);
    split(data, period, { ...sales, agency: false }, [stood, 0, 0], check);
    split(data, period, { ...sales, agency: false }, [0, 0, handed], check ?? "만나서 결제한 현금의 현금영수증 발행 여부를 확인해 주세요.");
    split(data, period, sales, [0, 0, unissued], check ?? "현금영수증을 발행하지 않은 현금 매출이에요. 직접 발행해서 홈택스 자료에 들어 있는지 확인해 주세요.");
  }
  return result(source, data, invalid || !data.length ? source + "에서 연도와 월, 결제수단별 금액이 보이는 부가세 신고 자료를 다시 받아 주세요." : undefined);
}

// 홈택스 화면 예시와 열 이름은 data/forms/SALES.md에 정리한다.
// 분기 표지 대신 결제수단을 대조할 수 있는 월별 표를 읽는다.
const cardFields = ["승인년월", "자료구분", "매출액계", "신용카드결제", "구매전용카드결제", "비과세금액"];
const cashFields = ["거래년월", "거래건수", "총금액", "공급가액", "세액", "봉사료"];
function homeSales(rows: Cell[][], start: number, h: string[], card: boolean) {
  const fields = card ? cardFields : cashFields;
  if (repeated(h, fields)) return result("홈택스", [], guide);
  const indexes = fields.map(s => h.indexOf(s));
  const data: TableRow[] = [];
  let issue: string | undefined;
  const source = "홈택스";
  for (let j = start + 1; j < rows.length; j++) {
    const r = rows[j]!;
    if (!r || r.some(c => /합계|소계|총계/.test(clean(c)))) continue;
    const date = salesDate(r[indexes[0]!]);
    const period = date && salesDate(date.date.slice(0, 7));
    if (!period) {
      if (parseWon(r[indexes[2]!]) !== null) issue = "연도와 월을 확인할 수 있는 홈택스 월별 매출자료를 올려 주세요.";
      continue;
    }
    const [total, one, two, extra] = indexes.slice(2).map(k => parseWon(r[k]));
    if (total == null || one == null || two == null || extra == null) {
      issue = "금액이 비어 있거나 읽히지 않아요. 홈택스 월별 매출자료를 다시 받아 주세요.";
      continue;
    }
    if (!total && !one && !two && !extra) continue;
    if (card) {
      const type = clean(r[indexes[1]!]);
      const agency = type !== "신용카드자료";
      const check = agency ? "배달앱·오픈마켓·결제대행사 매출이에요. 그곳의 부가세 신고 자료를 올렸다면 이미 들어 있어요. 올리지 않은 곳의 매출이면 확인해 주세요."
        : two || extra || total !== one ? "구매전용카드·비과세 금액이 섞였는지 확인해 주세요." : undefined;
      split(data, period, { source, agency: agency || undefined }, [total], check);
    } else {
      const check = extra || one + two !== total || (two !== 0 && Math.sign(two) !== Math.sign(total))
        ? "봉사료와 현금영수증 총금액을 확인해 주세요." : undefined;
      data.push({date: period.date, direction: "sale", merchant: "홈택스 현금영수증", hint: "", evidence: "cash_receipt",
        supply: one, vat: two, total, check, sales: { source, month: true }});
    }
  }
  return result(source, data, issue ?? (data.length ? undefined : guide));
}

/** 수수료를 뺀 정산표는 날짜와 금액이 있어도 매출로 읽지 않는다. */
export function salesTable(rows: Cell[][], fileName: string): TableResult | null {
  const currencyRow = rows.findIndex(r => r.some(c => currencyHeader.test(clean(c))) &&
    r.some(c => /매출|판매|결제수단|현금영수증|거래년월/.test(clean(c))));
  if (currencyRow < 0) return readSales(rows, fileName);
  const column = rows[currencyRow]!.findIndex(c => currencyHeader.test(clean(c)));
  const local = rows.filter((r,i) => i <= currencyRow || !nonWon(clean(r[column])));
  const report = readSales(local, fileName);
  if (report && local.length < rows.length) report.issue = [unitWarning, report.issue].filter(Boolean).join(" ");
  return report;
}

function readSales(rows: Cell[][], fileName: string): TableResult | null {
  let cashSales = /현금영수증.*매출|매출.*현금영수증/.test(clean(fileName));
  for (let i = 0; i < rows.length; i++) {
    const raw = rows[i]!.map(clean);
    if (!cashSales && raw.some(c => c.includes("현금영수증"))) cashSales = raw.some(c => c.includes("매출"));
    if (baeminFields.every(s => raw.includes(s)) &&
        (/배민|배달의민족/.test(clean(fileName)) || rows.slice(i + 1, i + 12).some(r => r.some(x => clean(x).startsWith("배민만나서결제")))))
      return baemin(rows, i, raw, fileName);
    if (cardFields.every(s => raw.includes(s))) return homeSales(rows, i, raw, true);
    if (cashSales && cashFields.every(s => raw.includes(s))) return homeSales(rows, i, raw, false);
    if (raw.includes("승인년월") && raw.includes("매출액계") && rows[i + 1]) {
      const both = raw.map((s, k) => s + clean(rows[i + 1]![k]));
      if (cardFields.every(s => both.includes(s))) return homeSales(rows, i + 1, both, true);
    }
    if (raw.includes("구분") && raw.includes("결제수단") && raw.includes("합계") &&
        rows.slice(i + 1, i + 12).some(r => r.some(c => /신용·체크카드|현금영수증발행분|정규영수증외매출분/.test(clean(c))))) {
      return toss(rows, i, raw, fileName);
    }
    if (["기준년월", "승인번호", "세액"].every(s => raw.includes(s)))
      return { ...result("요기요", [], "요기요에 낸 수수료의 세금계산서 목록이에요. 홈택스에서 받은 세금계산서에 이미 들어 있어서 따로 올리지 않아도 돼요."), title: "요기요 매입 목록" };
    if (!raw.some(x => /판매|환불|매출|현금영수증|신용카드|실매출|과세|면세/.test(x))) continue;
    let h = raw.map(normalizeCard);
    // "현금영수증(소득공제)"처럼 한 줄로 적은 제목도 같은 표다.
    let cash = cashColumns(h, []);
    if (cash) h = h.map((s, k) => k === cash!.receipt[0] ? "현금영수증" : s);
    let layout = shape(h);
    if (!layout && rows[i + 1]) {
      h = stacked(raw, rows[i + 1]!.map(clean));
      layout = shape(h);
      if (layout) i++;
      cash ??= cashColumns(raw, rows[i]!.map(clean));
    }
    if (!layout) {
      const table = mall(rows, i, raw, fileName);
      if (table) return table;
      continue;
    }
    if (layout === smart) cash ??= cashColumns(h, (rows[i + 1] ?? []).map(clean));
    const source = layout === eats ? "쿠팡이츠" : layout === smart ? "스마트스토어" : "포스";
    const dateFields = h.filter(s => dates.test(s));
    if (repeated(h, [...layout, "주문번호", "StoreID", ...dateFields])) return result(source, [], guide);
    const columns = layout.map(s => h.indexOf(s));
    const preferred = layout === eats ? "매출인식시점" : layout === smart ? "세금신고기준일" : undefined;
    const day = preferred && h.includes(preferred) ? h.indexOf(preferred) : dateFields.length === 1 ? h.indexOf(dateFields[0]!) : -1;
    if (day < 0 && (dateFields.length || columns.includes(0) || ["주문번호", "StoreID"].includes(h[0]!))) return result(source, [], guide);
    const order = h.indexOf("주문번호");
    const store = h.indexOf("StoreID");
    const data: TableRow[] = [];
    let invalid = false;
    for (let j = i + 1; j < rows.length; j++) {
      const r = rows[j]!;
      if (!r || r.every(c => !clean(c)) || r.some(c => /^(총계|소계|합계|총합계)$/.test(clean(c)))) continue;
      // 월별 표의 기간 값은 연도와 월이 명시된 경우만 사용한다.
      const period = salesDate(r[day < 0 ? 0 : day]);
      if (!period || (day < 0 && (!period.month || /^\d+$/.test(clean(r[0]))))) {
        if (columns.some(k => parseWon(r[k]) !== null)) invalid = true;
        continue;
      }
      const values = columns.map(k => clean(r[k]) ? parseWon(r[k]) : 0);
      if (values.includes(null)) { invalid = true; continue; }
      let [a, b, c, d, e, f] = values as [number, number, number, number, number, number];
      if (layout === eats) {
        const amounts = [a - Math.abs(d), b - Math.abs(e), c - Math.abs(f)];
        split(data, period, { source, order: clean(r[order]) || undefined, store: clean(r[store]) || undefined }, amounts,
          a < 0 || b < 0 || c < 0 ? "판매와 환불의 부호를 확인해 주세요." : undefined);
      } else if (layout === smart) {
        const all = r[h.indexOf("총매출금액")];
        const parts = [cash?.receipt ?? [], cash?.excluded ?? []].map(list => list.map(k => clean(r[k]) ? parseWon(r[k]) : 0));
        if (parts.flat().includes(null) || (clean(all) && parseWon(all) !== a + b)) { invalid = true; continue; }
        const [receipt, unissued] = parts.map(list => list.reduce<number>((n, x) => n + x!, 0)) as [number, number];
        if (cash) d = receipt;
        const check = a + b !== c + d + e + unissued ? "과세·면세 합계와 결제수단 합계가 달라요." : a && b ? "과세와 면세를 결제수단별로 나눠 확인해 주세요." : undefined;
        if (check && !c && !d && !e && !unissued) invalid = true;
        split(data, period, { source, tax: b ? "exempt" : "taxable" }, [c, d, e], check);
        split(data, period, { source, tax: b ? "exempt" : "taxable" }, [0, 0, unissued], check ?? "스마트스토어가 현금영수증을 발행하지 않은 현금 매출이에요. 직접 발행해서 홈택스 자료에 들어 있는지 확인해 주세요.");
      } else {
        if (a !== b + c + d) { invalid = true; continue; }
        const posSale = { source, store: clean(r[store]) || undefined } as const;
        split(data, period, posSale, [b, 0, 0]);
        if (c || d) split(data, period, posSale, [0, 0, c + d], "현금영수증 발행 여부와 간편결제 수단을 확인해 주세요.");
      }
    }
    if (layout === smart && data.every(row => row.sales?.tax === "exempt")) for (const row of data) row.sales!.allExempt = true;
    return result(source, data, invalid || !data.length ? source + "에서 매출 날짜와 결제수단별 금액이 보이는 내역을 다시 받아 주세요." : undefined);
  }
  return null;
}

/** 카드를 쓴 사람이 받는 이용내역의 열. 이름에 "쿠팡"이나 "정산"이 들어가도 정산표가 아니다. */
export const cardUse = (header: string) => /이용일/.test(header) && /이용가맹점|이용금액/.test(header) && !/정산금액|정산액|정산예정|입금예정/.test(header);

// 안내 시트와 본문의 가맹점 이름은 정산표 판단에 쓰지 않는다.
export function settlementWarning(label: string, header: string): TableResult | null {
  if (/세금계산서|계산서목록/.test(label) || cardUse(header)) return null;
  const name = clean(label);
  const net = /정산금액|정산액|정산예정|입금예정/.test(header) || /정산|입금예정/.test(name);
  const vendor = /배달의민족|배민|쿠팡|요기요|스마트스토어|11번가|G마켓|옥션|이니시스|토스페이먼츠/.test(name);
  const purchase = /사용내역|이용내역|사업용신용카드|매입내역|카드청구명세서/.test(name);
  return net || (vendor && !purchase) ? result("정산", [], guide) : null;
}

export const SALES_OVERLAP = "같은 달의 다른 매출 자료에 들어 있을 수 있어요. 따로 판 돈이면 확인해 주세요.";
export const SALES_INCLUDED = "다른 매출 자료에 이미 들어 있어 한 번만 셈했어요.";
/** 겹치는 것이 분명해 뺀 줄은 사용자가 할 일이 아니다. */
export const PAID_INVOICE = "같은 곳의 세금계산서로 이미 넣은 금액이라 한 번만 셈했어요.";
export const PAID_BANK = "다른 증빙으로 이미 넣은 금액이라 한 번만 셈했어요.";
export const isIncluded = (row: { check?: string }) => row.check === SALES_INCLUDED || row.check === PAID_INVOICE || row.check === PAID_BANK;
export const needsCheck = (row: { check?: string }) => !!row.check && !isIncluded(row);

const priority: Record<SalesInfo["source"], number> = {
  "홈택스": 0, "여신금융협회": 1, "매출표": 2, "포스": 3, "토스페이먼츠": 5, "배달의민족": 5, "쿠팡이츠": 5, "스마트스토어": 5,
  "요기요": 5, "쿠팡": 5, "11번가": 5, "G마켓": 5, "옥션": 5, "온라인몰": 5,
};

/** 만나서 결제가 있는 배달앱. 그 카드 매출은 가게 단말기 자료에도 나온다. */
export const isDeliveryApp = (sales?: SalesInfo) => sales?.source === "배달의민족" || sales?.source === "요기요";

export function isSalesReport(sales: SalesInfo) {
  return sales.month || ["배달의민족", "스마트스토어", "쿠팡이츠", "토스페이먼츠", "포스"].includes(sales.source);
}

const sum = (rows: Entry[]) => rows.reduce((n, row) => n + row.total, 0);
const source = (e: Entry) => e.sales?.source ?? "매출표";
const rank = (e: Entry) => priority[source(e)];
const kind = (e: Entry) => e.evidence.startsWith("cash_receipt") ? "cash" : e.evidence;
const active = (e: Entry) => !e.check;
function groupBy<K>(rows: Entry[], key: (e: Entry) => K) {
  const groups = new Map<K, Entry[]>();
  for (const row of rows) {
    const k = key(row);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(row);
  }
  return groups;
}

// 다른 출처와 대조하기 전에 사본과 같은 가게의 월별·건별 내역부터 한 번으로 줄인다.
// 그래야 사본이 홈택스 월 합계를 부풀리거나, 앱 현금영수증이 두 번 들어가지 않는다.
function reconcileReports(group: Entry[]) {
  const periods = new Map<string, Map<string, Entry[]>>();
  // 2.9까지 올린 포스 매출에는 가게 이름이 없다. 그런 날은 이름을 빼고 견줘 두 번 세지 않는다.
  const unnamed = new Set(group.filter(e => e.sales && !e.sales.month && !e.sales.store && source(e) === "포스").map(e => e.date));
  for (const e of group) {
    if (!e.sales || !isSalesReport(e.sales)) continue;
    const { month, sheet, order } = e.sales;
    const store = source(e) === "포스" && !month && unnamed.has(e.date) ? undefined : e.sales.store;
    const key = JSON.stringify([source(e), month ? "" : e.date, store, order, order && Math.sign(e.total)]);
    if (!periods.has(key)) periods.set(key, new Map());
    const docs = periods.get(key)!;
    const file = e.docIds[0] + "/" + (sheet ?? 0);
    if (!docs.has(file)) docs.set(file, []);
    docs.get(file)!.push(e);
  }
  for (const docs of periods.values()) {
    if (docs.size < 2) continue;
    const copies = [...docs.values()];
    // 결제 합계만 같고 신고할 세액이 다르면 올린 순서로 고르지 않는다.
    const same = new Set(copies.map(rows => `${sum(rows)}/${rows.reduce((n,e) => n + e.vat, 0)}`)).size === 1;
    for (const rows of same ? copies.slice(1) : copies) for (const e of rows) e.check = same ? SALES_INCLUDED : SALES_OVERLAP;
  }
  for (const rows of groupBy(group.filter(active), source).values()) {
    if (!rows.some(e => e.sales?.month)) continue;
    const stores = groupBy(rows, e => e.sales?.store);
    // 가게 구분 없는 전체 월 합계가 있으면 가게별 합계와도 대조한다.
    const whole = stores.get(undefined)?.filter(e => e.sales?.month) ?? [];
    for (const store of stores.values()) {
      const monthly = store.filter(e => e.sales?.month);
      if (!monthly.length) continue;
      const detail = store.filter(e => !e.sales?.month);
      const same = sum(detail) === sum(monthly);
      for (const e of detail) e.check = same ? SALES_INCLUDED : SALES_OVERLAP;
    }
    if (whole.length) {
      const named = rows.filter(e => e.sales?.store && !e.check);
      const same = sum(named) === sum(whole);
      for (const e of named) e.check = same ? SALES_INCLUDED : SALES_OVERLAP;
    }
  }
}

/**
 * 월 합계는 같은 달 전체와, 건별 자료끼리는 날짜가 같은 것만 대조한다.
 * 앱에서 결제한 돈(agency)은 홈택스의 신용카드 자료에 없으므로 가게 단말기 매출과 따로 묶는다. 근거는 data/forms/SALES.md.
 */
export function reconcileSales(entries: Entry[]) {
  const sales = entries.filter(e => {
    if (e.direction !== "sale" || e.check || e.separateSale || e.manual || e.use === "personal") return false;
    // 2.0~2.3의 건별 카드·현금영수증은 출처 정보가 없어도 새 합계표와 대조한다.
    if (!e.sales && (!e.docIds.length || e.evidence === "etc")) return false;
    return ["cash", "card", "etc"].includes(kind(e));
  });
  for (const month of groupBy(sales, e => e.date.slice(0, 7)).values()) {
    const groups = groupBy(month, e => (e.sales?.agency ? "app-" : "") + kind(e));
    for (const group of groups.values()) if (group.length > 1) reconcileReports(group);
    // 사용자가 확인한 홈택스 대행 합계는 앱 카드·기타를 합쳐 한 번만 대조한다.
    const agency = month.filter(e => !e.check && e.sales?.agency);
    const base = agency.filter(e => source(e) === "홈택스");
    if (base.length) {
      const apps = agency.filter(e => source(e) !== "홈택스");
      const same = sum(base) === sum(apps);
      for (const e of apps) e.check = same ? SALES_INCLUDED : SALES_OVERLAP;
    }
    for (const key of ["cash", "card", "etc"]) {
      const shop = (groups.get(key) ?? []).filter(active);
      reconcile(shop, [], key === "cash");
      // 출처를 모르는 매출표와 포스에는 앱 주문이 섞일 수 있다. 빠진 줄은 기준이 되지 못한다.
      const mixed = shop.filter(e => !e.check && ["매출표", "포스"].includes(source(e)));
      reconcile((groups.get("app-" + key) ?? []).filter(active), mixed, false);
    }
  }
}

function reconcile(group: Entry[], others: Entry[], cash: boolean) {
  const all = [...group, ...others];
  if (all.length < 2) return;
  let first = Infinity, monthly = Infinity;
  const daily = new Map<string, number>();
  for (const e of all) {
    first = Math.min(first, rank(e));
    if (e.sales?.month) monthly = Math.min(monthly, rank(e));
    else daily.set(e.date, Math.min(daily.get(e.date) ?? Infinity, rank(e)));
  }
  const covered: Entry[] = [];
  for (const e of group) {
    const best = e.sales?.month ? first : Math.min(monthly, daily.get(e.date)!);
    if (rank(e) > best) {
      e.check = SALES_OVERLAP;
      covered.push(e);
    }
  }
  const base = sum(group.filter(e => source(e) === "홈택스" && e.sales?.month && !e.check));
  if (!base) return;
  // 만나서 결제와 출처 없는 표는 금액만 같다고 같은 거래가 아니다.
  const inside = covered.filter(e => cash && agencies.has(source(e)));
  const net = sum(inside);
  if (base > 0 ? net >= 0 && net <= base : net <= 0 && net >= base) {
    for (const e of inside) e.check = SALES_INCLUDED;
  }
  for (const name of ["여신금융협회", "포스"]) {
    const rows = covered.filter(e => source(e) === name);
    if (sum(rows) === base) for (const e of rows) e.check = SALES_INCLUDED;
  }
}
