import { type Book, type Entry, type Period, type Tenant, vatPeriod } from "./model";
import { annualRange } from "./annual";
import { isIncluded } from "./sales";

/** 상가 임대업. 주택 임대는 면세라 과세유형이 다르다. */
export const letsProperty = ({ profile }: Pick<Book, "profile">) => {
  if (/^701[2-7]/.test(profile.industryCode)) return true;
  // 등록증에는 '부동산업 / 비주거용 건물 임대업', '부동산 / 점포임대'처럼 적힌다. 주택만 빌려주면 면세라 뺀다.
  const text = (profile.bizType + profile.bizItem).replace(/\s/g, "");
  return /부동산.*(임대|점포|상가)|(건물|점포|상가|사무실|오피스텔|토지)임대/.test(text) && !(/주택|(?<!비)주거용/.test(text) && !/비주거|점포|상가|사무실|토지/.test(text));
};

/**
 * 부가가치세법 시행규칙 제47조 연 3.1%. 2025년 3월 21일 개정(기획재정부령 제1116호)이 그날이 든 과세기간부터 적용되고(부칙 제2조),
 * 2026년 3월 20일 개정은 이 조문을 바꾸지 않았다. 해마다 3월에 바뀔 수 있어 확인한 해만 셈한다. 2027년은 3월 개정을 본 뒤에 넣는다.
 */
const DEPOSIT_RATE: Record<number, number> = { 2025: 31, 2026: 31 };
const DAY = 86_400_000;

const general = (book: Book) => book.profile.taxpayer === "general";
/** 일반은 반년, 간이는 한 해. 임대용역이 개업 전·폐업 후 존재한다고 가정하지 않는다 (부가세법 제5조②③). */
function rangeOf(book: Book, period: Period) {
  const range = general(book) ? vatPeriod(book, period) : annualRange({ ...book, period });
  const { openDate, closeDate } = book.profile;
  // 이미 폐업한 다음 기간이나 아직 개업 전인 기간은 start > end인 빈 구간이다.
  return { start: openDate > range.start ? openDate : range.start,
    end: closeDate && closeDate < range.end ? closeDate : range.end };
}
const invoicesOf = (book: Book, period: Period) => {
  const { start, end } = rangeOf(book, period);
  return book.entries.filter(e => e.direction === "sale" && e.evidence === "tax_invoice" && !e.check && !isIncluded(e) && e.date >= start && e.date <= end);
};
/** 간이과세자는 시행령 제111조①에 따라 공급가액을 공급대가로 읽는다. */
const amountOf = (book: Book, e: Entry) => general(book) ? e.supply : e.total;

export interface Let extends Tenant { interest: number; /** 이 기간의 월세 */ received: number }

/** 이 기간에 있던 세입자마다 보증금 이자(시행령 제65조①, 끝수는 국세청 2026년 2기 작성사례처럼 반올림)와 받은 월세. 월세는 세금계산서를 따르고, 없으면 적은 월세 × 달수로 본다. */
export function lettings(book: Book, period: Period): Let[] {
  const { start, end } = rangeOf(book, period), rate = DEPOSIT_RATE[period.year] ?? 0;
  if (start > end) return [];
  const here = (book.tenants ?? []).filter(t => (t.from ?? start) <= end && (t.to ?? end) >= start);
  const invoices = invoicesOf(book, period);
  const rows = here.map(t => {
    const from = t.from && t.from > start ? t.from : start, to = t.to && t.to < end ? t.to : end;
    const days = (Date.parse(to) - Date.parse(from)) / DAY + 1;
    const months = Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1;
    const { from: _from, to: _to, ...rest } = t;
    return { ...rest, ...(from > start || to < end ? { from, to } : {}), received: (t.rent ?? 0) * months,
      interest: Math.round((t.deposit ?? 0) * rate * days / (1000 * (period.year % 4 ? 365 : 366))) };
  });
  // 한 사람이 여러 칸을 빌리면 세금계산서 합계를 적은 월세의 비율로 나눈다.
  for (const no of new Set(rows.map(row => row.no).filter(Boolean))) {
    const own = rows.filter(row => row.no === no), sum = own.reduce((n, row) => n + row.received, 0);
    const billed = invoices.filter(e => (e.merchantNo ?? "").replace(/\D/g, "") === no).reduce((n, e) => n + amountOf(book, e), 0);
    if (billed <= 0) continue;
    let left = billed;
    own.forEach((row, i) => { row.received = i === own.length - 1 ? left : Math.floor(sum ? billed * row.received / sum : billed / own.length); left -= row.received; });
  }
  return rows;
}

/** 세금계산서를 끊어 준 상대 중 아직 세입자 목록에 없는 곳 */
export function suggestedTenants(book: Book, period: Period): Tenant[] {
  const known = new Set((book.tenants ?? []).flatMap(t => [t.id, t.no])), found = new Map<string, Tenant>();
  for (const e of invoicesOf(book, period)) {
    const no = (e.merchantNo ?? "").replace(/\D/g, "");
    if (no.length === 10 && !known.has(no)) found.set(no, { id: no, name: e.merchant.slice(0, 30), no, floor: "", unit: "", area: "", deposit: null, rent: amountOf(book, e) });
  }
  return [...found.values()];
}

/** 보증금을 물어볼 세입자. 이자율을 확인하지 못한 해에는 묻지 않는다. */
export function depositsToAsk(book: Book, period: Period): Tenant[] {
  if (!letsProperty(book) || book.profile.taxpayer === "exempt" || !DEPOSIT_RATE[period.year]) return [];
  const here = new Set(lettings(book, period).filter(t => t.deposit === null).map(t => t.id));
  return [...(book.tenants ?? []).filter(t => here.has(t.id)), ...suggestedTenants(book, period)];
}

export function depositInterest(book: Book, period: Period) {
  const none = { supply: 0, vat: 0, count: 0, ask: "" };
  if (!letsProperty(book)) return none;
  const { start, end } = rangeOf(book, period);
  if (start > end) return none;
  const lead = "세입자에게 받은 보증금이 있으면 그 이자만큼을 매출에 더해 신고해야 해요. ";
  if (!DEPOSIT_RATE[period.year]) return { ...none, ask: `${lead}${period.year}년 이자율을 아직 확인하지 못해 넣지 않았어요.` };
  const rows = lettings(book, period), blank = rows.filter(row => row.deposit === null);
  const unlisted = suggestedTenants(book, period).map(t => t.name);
  const names = (list: string[]) => list.slice(0, 3).join(", ") + (list.length > 3 ? ` 외 ${list.length - 3}곳` : "");
  const supply = rows.reduce((n, row) => n + row.interest, 0);
  return { supply, vat: Math.floor(supply / 10), count: supply ? 1 : 0,
    ask: !rows.length ? `${lead}설정의 세입자에 보증금을 적어 주세요. 없으면 0을 적어 주세요.`
      : blank.length ? `세입자에게 받은 보증금을 적어 주세요. 없으면 0을 적어 주세요: ${names(blank.map(row => row.name || "이름 없는 세입자"))}`
      : unlisted.length ? `세금계산서를 끊어 준 곳이 세입자 목록에 없어요. 세입자라면 설정에 적어 주세요: ${names(unlisted)}` : "" };
}
