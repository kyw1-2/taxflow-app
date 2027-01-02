import { filingRange, exemptStatus, simpleVat } from "./annual";
import { inYear } from "./ledger";
import { closedBefore, filingDay, filedKey, isFiled, vatKey, vatPeriod, type Book } from "./model";
import { certifiedDuty } from "./bookkeeping";
import { parseDate } from "./parse";
import { calculateIncome, calculateVat, incomeDue, isExemptSale, vatClosingConflict } from "./tax";

/** 이 사업자가 해야 하는 신고 하나. 가까운 것부터 준다. */
export interface Filing {
  id: "vat" | "vat-simple" | "exempt-status" | "income";
  /** "하반기 부가세"처럼 화면에 크게 쓰는 이름 */
  title: string;
  /** 무엇을 언제부터 언제까지 계산했는지 */
  start: string;
  end: string;
  due: string;
  /** 낼 세금(+)이나 돌려받을 세금(-). 낼 세금이 없는 신고는 null */
  amount: number | null;
  /** 연결할 서식. 아직 만들지 못하면 null */
  form: string | null;
  /** 납부의무 면제처럼 금액 아래에 한 줄로 알릴 말 */
  note: string | null;
  /** 확인 전에는 믿기 어려운 까닭 */
  review: string[];
}

/** 과세 유형에 맞는 신고 목록. 첫 번째가 홈에 크게 나온다.
 * 해가 바뀌고 부가세나 사업장현황신고 기한이 지나면 남은 종합소득세가 먼저다. */
export function businessFilings(book: Book, today?: string): Filing[] {
  const { period, profile } = book;
  const income = calculateIncome(book);
  const list: Filing[] = [];
  const range = filingRange(book);
  if (closedBefore(book, range.start) || range.start > range.end) {
    // 개업 전·폐업 후 반기에는 부가세 신고가 없다. 그해 소득세만 남는다.
  } else if (profile.taxpayer === "general") {
    const vat = calculateVat(book);
    list.push({ id: "vat", title: `${period.half === 1 ? "상" : "하"}반기 부가세`, ...range, amount: vatClosingConflict(book) ? null : vat.payable, form: "vat", note: null, review: vat.review });
  } else if (profile.taxpayer === "simplified") {
    const vat = simpleVat(book);
    list.push({ id: "vat-simple", title: "간이과세자 부가세", ...range, amount: vat.payable, form: "vat-simple",
      note: vat.payable !== null && vat.exempt ? `납부의무 면제 · ${vat.late.vat ? "가산세만 내요." : "신고는 필요해요."}` : null, review: vat.review });
  } else {
    list.push({ id: "exempt-status", title: "사업장현황신고", ...range, amount: null, form: "exempt-status",
      note: "부가세 없이 수입금액을 신고해요.", review: exemptStatus(book).review });
  }
  const beforeOpening = profile.openDate > `${income.year}-12-31`;
  list.push({ id: "income", title: "종합소득세", start: beforeOpening ? profile.openDate : `${income.year}-01-01`, end: `${income.year}-12-31`, due: income.due,
    amount: !beforeOpening && book.entries.some(entry => inYear(entry, income.year)) ? income.payable : null, form: beforeOpening ? null : "income", note: null, review: income.review });
  // 1월에 상반기를 골라 보는 사람에게는 고른 부가세를 그대로 보여 준다.
  const last = profile.taxpayer === "general" ? vatPeriod(book, { ...period, half: 2 }).due : list[0]!.due;
  if (today && Number(today.slice(0, 4)) > period.year && list[0]!.id !== "income" && (today > last || isFiled(book, list[0]!.id))) list.reverse();
  // 상반기 신고 직후 하반기로 넘어갔어도 이전 기간의 변경을 알린다.
  const labels: Record<string,string> = { "1":"상반기 부가세", "2":"하반기 부가세", simplified:"간이과세자 부가세", exempt:"사업장현황", income:"종합소득세" };
  for (const [key, state] of Object.entries(book.filedLedger ?? {})) {
    if (!state.changed || book.filed?.[key] === undefined) continue;
    const target = list.find(f => filedKey(book, f.id) === key) ?? list[0]!;
    target.review.push(`${key.slice(0,4)}년 ${labels[key.slice(5)]} 신고한 뒤 장부가 바뀌었어요. 신고한 내용과 다시 비교해 주세요.`);
  }
  return list;
}

/** 예정고지는 4월·10월, 간이과세자 예정부과는 7월, 소득세 중간예납은 11월에 온다. 오기 전에는 묻지 않는다. */
export function noticeAhead(book: Book, key: string, today: string): boolean {
  const { year, half } = book.period;
  const month = key === "incomePrepaid" ? "11" : key !== "vatPrepaid" ? null
    : book.profile.taxpayer === "simplified" ? "07" : half === 1 ? "04" : "10";
  return month !== null && today < `${year}-${month}-01`;
}

/** 올해 장부를 보는 동안 놓치기 쉬운 지난해 종합소득세의 기한. 지난해 거래가 있거나, 아직 아무것도 올리지 않은 지난해 이전 개업자에게만 알린다. */
export function lastYearIncomeDue(book: Book, today: string): string | null {
  const last = Number(today.slice(0, 4)) - 1, due = incomeDue(last, certifiedDuty(book, last)?.sure);
  const had = book.entries.length ? book.entries.some(entry => !entry.dateMissing && inYear(entry, last)) : book.profile.openDate <= `${last}-12-31`;
  return book.filed?.[`${last}-income`] === undefined && book.period.year === last + 1 && today <= due && had ? due : null;
}

export interface PayReport { name: "간이지급명세서" | "지급명세서"; from: string; to: string; due: string; paid: number; /** 전액 미제출 가정의 가산세 */ penalty: number; closure?: true; afterClosure?: true }

const payrollPaid = (book: Book, from: string, to: string) => book.entries.filter(entry => entry.account === "payroll" && entry.direction === "purchase" && entry.use === "business"
    && !entry.check && !entry.dateMissing && entry.date >= from && entry.date <= to).reduce((sum, entry) => sum + entry.total, 0);

/** 급여를 준 사업자가 세금과 따로 내는 명세서 가운데 지금 낼 것 (소득세법 제164조, 제164조의3).
 * 상용근로자 간이지급명세서는 2027년 지급분부터 매달 내지만 그해에는 반기로 내도 가산세가 없다(제81조의11③1). */
export function payReport(book: Book, today: string): PayReport | null {
  const year = Number(today.slice(0, 4)), month = Number(today.slice(5, 7)), last = year - 1;
  const paid = (from: string, to: string) => payrollPaid(book, from, to);
  const half = (from: string, to: string, due: string) => ({ name: "간이지급명세서" as const, from, to, due: filingDay(due), rate: 25 });
  const open = month === 7 || month === 8 ? half(`${year}-01-01`, `${year}-06-30`, `${year}-07-31`)
    : month === 1 || today <= filingDay(`${year}-01-31`) ? half(`${last}-07-01`, `${last}-12-31`, `${year}-01-31`)
    : { name: "지급명세서" as const, from: `${last}-01-01`, to: `${last}-12-31`, due: filingDay(`${year}-03-10`), rate: 100 };
  // 2026년 상용근로 급여: 폐업일이 속한 달의 다음달 말일(간이), 다다음달 말일(지급).
  // 실제 지급일·지급 의제와 근로형태는 현재 급여 장부 날짜만으로 확정할 수 없다.
  const closed = book.profile.closeDate;
  if (closed?.startsWith("2026-") && parseDate(closed) === closed && today >= closed) {
    const halfStart = Number(closed.slice(5, 7)) <= 6 ? "2026-01-01" : "2026-07-01";
    const endOfMonth = (offset: number) => filingDay(new Date(Date.UTC(2026, Number(closed.slice(5, 7)) + offset, 0)).toISOString().slice(0, 10));
    // 이미 지나간 상반기 제출, 전년도 연간 제출 등 독립 기간은 기존 일정대로 둔다.
    const samePeriod = open.from.startsWith("2026-") && (open.name === "지급명세서" || open.from >= halfStart);
    const candidates = [
      ...(!samePeriod ? [{ ...open, closure: false }] : []),
      { ...half(halfStart, closed, endOfMonth(1)), closure: true },
      { name: "지급명세서" as const, from: "2026-01-01", to: closed, due: endOfMonth(2), rate: 100, closure: true },
    ].sort((a, b) => a.due.localeCompare(b.due));
    // 폐업 이후 날짜의 급여 거래도 원본은 유지하고 실제 지급일 및 정정 여부를 확인하도록 알린다.
    const later = book.entries.some(e => e.account === "payroll" && e.direction === "purchase" && e.use === "business" &&
      !e.dateMissing && e.date > closed && e.date <= "2026-12-31");
    for (const candidate of candidates) {
      const { rate, closure, ...rest } = candidate;
      const sum = paid(rest.from, rest.to);
      if (today > rest.due || book.filed?.[`pay-${rest.due}`] !== undefined || (sum <= 0 && !(closure && later))) continue;
      return { ...rest, paid: sum, penalty: Math.floor(Math.max(0, sum) * rate / 10_000), ...(closure ? { closure: true as const, ...(later ? { afterClosure: true as const } : {}) } : {}) };
    }
    return null;
  }
  const sum = paid(open.from, open.to);
  if (sum <= 0 || today > open.due) return null;
  const { rate, ...rest } = open;
  return { ...rest, paid: sum, penalty: Math.floor(sum * rate / 10_000) };
}

export interface Withholding { /** 급여를 준 첫 달과 마지막 달 */ from: string; to: string; due: string; paid: number }

/** 지난달 급여에서 뗀 소득세를 이달 10일까지 신고하고 낸다 (소득세법 제128조①, 시행령 제185조). 뗀 세금이 0원이어도 신고한다.
 * 반기 납부를 승인받았으면 지난 반년 치를 1월과 7월에 낸다 (제128조②). */
export function withholding(book: Book, today: string): Withholding | null {
  const year = Number(today.slice(0, 4)), month = Number(today.slice(5, 7)), half = book.profile.payTax === "half";
  if (half && month !== 1 && month !== 7) return null;
  const last = (back: number) => new Date(Date.UTC(year, month - 1 - back, 1)).toISOString().slice(0, 7);
  const from = last(half ? 6 : 1), to = last(1);
  const due = filingDay(`${today.slice(0, 7)}-10`), paid = payrollPaid(book, `${from}-01`, `${to}-31`);
  return paid > 0 && today <= due ? { from, to, due, paid } : null;
}

export interface PaymentNotice { id: "vat" | "income"; due: string; /** 석 달 매출이 지난 반기의 3분의 1보다 적어 고지서 대신 신고할 수 있다 */ less: boolean }

/** 신고가 아니라 고지서로 내는 달. 부가세 예정고지(부가가치세법 제48조③·제66조①)와 소득세 중간예납(소득세법 제65조①). 낸 세금을 적었으면 묻지 않는다. */
export function paymentNotice(book: Book, today: string): PaymentNotice | null {
  const { profile, answers, period } = book;
  const year = Number(today.slice(0, 4)), month = Number(today.slice(5, 7));
  const income = month === 11, simple = profile.taxpayer === "simplified";
  if (!income && (profile.taxpayer === "exempt" || !(simple ? [7] : [4, 10]).includes(month))) return null;
  const due = filingDay(`${today.slice(0, 7)}-${income ? 30 : 25}`), closed = closedBefore(book, today);
  // 지난 기간에 장사한 사람에게만 온다.
  const from = income || simple || month === 4 ? `${year}-01-01` : `${year}-07-01`;
  // 고지서와 3분의 1 비교(시행령 제90조⑥1)는 부가세가 붙는 공급가액으로 본다. 소득세는 면세 매출도 센다.
  const sold = (start: string, end: string) => book.entries.reduce((sum, entry) =>
    entry.direction === "sale" && !entry.check && !entry.dateMissing && entry.date >= start && entry.date < end && (income || !isExemptSale(entry)) ? sum + entry.supply : sum, 0);
  const last = month === 4 ? `${year - 1}-07-01` : `${from.slice(0, 5)}01-01`;
  const before = sold(simple || income ? `${year - 1}-01-01` : last, from);
  if (today > due || closed || !(before > 0 || (profile.openDate && profile.openDate < from))) return null;
  const key = vatKey(profile.taxpayer, { year, half: month === 4 ? 1 : 2 });
  const paid = income ? (period.year === year ? answers : book.pastAnswers?.[year])?.incomePrepaid
    : key === vatKey(profile.taxpayer, period) ? answers.vatPrepaid : book.pastVat?.[key];
  if (paid != null) return null;
  const now = income || simple ? 0 : sold(from, `${today.slice(0, 7)}-01`);
  return { id: income ? "income" : "vat", due, less: now > 0 && now * 3 < before };
}
