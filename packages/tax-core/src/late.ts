import { bookkeepingDuty } from "./bookkeeping";
import { calculateIncome, calculateVat, incomeDue, vatClosingConflict, vatStatus, type IncomeReturn, type VatReturn } from "./tax";
import { inPeriod } from "./ledger";
import { won } from "./parse";
import { filingRange, simpleVat } from "./annual";
import { type Book, isFiled, closedBefore } from "./model";
import type { PersonalReturn } from "./personal";

/** 기한이 지난 뒤 이만큼 안에 신고하면 무신고가산세를 깎는다 (국세기본법 제48조②2). 1주일은 2027년에 신고하는 것부터다 (제22143호 부칙 제6조). */
const CUTS = [{ days: 7, cut: 75 }, { months: 1, cut: 50 }, { months: 3, cut: 30 }, { months: 6, cut: 20 }];

/** 민법 제160조: 달로 센 기간은 그 달에 같은 날이 없으면 말일에 끝난다. */
function after(due: string, step: { days?: number; months?: number }) {
  const [y, m, d] = due.split("-").map(Number) as [number, number, number];
  if (step.days) return new Date(Date.UTC(y, m - 1, d + step.days)).toISOString().slice(0, 10);
  const last = new Date(Date.UTC(y, m + step.months!, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + step.months!, Math.min(d, last))).toISOString().slice(0, 10);
}

export const afterMonths = (due: string, months: number) => after(due, { months });

export interface Late {
  /** 이 날까지 신고하면 cut%를 깎는다 */
  until: string;
  cut: number;
  /** 오늘 신고하고 낼 때 붙는 무신고·납부지연가산세 */
  penalty: number;
  /** 기한을 넘겨 받지 못하게 된 창업·중소기업 감면 */
  lost?: number;
}

/**
 * 기한 후 신고의 가산세. 무신고가산세는 낼 세금의 20%이고, 늦은 날마다 0.022%가 붙는다
 * (국세기본법 제47조의2·제47조의4, 시행령 제27조의4). least는 복식부기 의무자가 적어도 내는 무신고가산세다.
 * 여섯 달이 지나면 깎아 주지 않으므로 알리지 않는다.
 * unkept는 이미 셈한 장부를 쓰지 않은 가산세다. 무신고가산세와 함께면 큰 쪽 하나만 낸다 (제47조의2⑥).
 */
export function lateFiling(tax: number, due: string, today: string, least = 0, unkept = 0): Late | null {
  if (today <= due) return null;
  const step = CUTS.filter(c => !c.days || today >= "2027-01-01").map(c => ({ until: after(due, c), cut: c.cut })).find(c => today <= c.until);
  if (!step) return null;
  const owed = Math.max(0, tax), days = Math.round((Date.parse(today) - Date.parse(due)) / 86_400_000);
  const missed = Math.max(Math.floor(owed * 20 / 100), least);
  const more = missed < unkept ? 0 : Math.max(0, Math.floor(missed * (100 - step.cut) / 100) - unkept);
  return { ...step, penalty: more + Math.floor(owed * days * 22 / 100_000) };
}

/** 무신고가산세를 매길 때는 이미 붙은 가산세를 빼고, 기한 뒤에는 못 받는 전자신고 공제를 되돌린다. */
export const lateVat = (vat: VatReturn, due: string, today: string) =>
  lateFiling(vat.payable - vat.lines["29"]!.vat + vat.lines["57"]!.vat, vat.filingDate > due ? vat.filingDate : due, today);

export const lateSimpleVat = (vat: ReturnType<typeof simpleVat>, due: string, today: string) =>
  vat.payable === null ? null : lateFiling(vat.exempt ? 0 : vat.payable - vat.late.vat + vat.filingCredit, due, today);

/** 복식부기 의무자는 낼 세금이 없어도 매출의 0.07%가 무신고가산세다 (제47조의2②1나). */
export function lateIncome(book: Book, income: IncomeReturn, today: string): Late | null {
  // 기한 후 신고에는 창업감면(제6조)과 특별세액감면(제7조)이 없다 (조특법 제128조②).
  const plain = today > income.due && income.relief?.amount ? calculateIncome({ ...book, answers: { ...book.answers, relief: null } }, income.year) : income;
  const late = lateFiling(plain.finalTax - plain.prepaid + plain.credits.efile, income.due, today,
    bookkeepingDuty(book, income.year).kind === "double" ? Math.floor(income.revenue * 7 / 10_000) : 0, plain.penalty);
  const lost = plain.finalTax - income.finalTax;
  return late && lost > 0 ? { ...late, lost } : late;
}

/** 사업자 장부에서 고른 기간의 신고가 늦었는지. 낼 세금이 없는 사업장현황신고에는 무신고가산세가 없다. */
export function lateBusiness(book: Book, id: string, today: string): Late | null {
  if (isFiled(book, id) || book.profile.openDate > `${book.period.year}-12-31`) return null;
  const range = filingRange(book);
  if (id !== "income" && (closedBefore(book, range.start) || range.start > range.end)) return null;
  if (id === "vat" && book.profile.taxpayer === "general") return vatClosingConflict(book) ? null : lateVat(calculateVat(book), range.due, today);
  if (id === "vat-simple" && book.profile.taxpayer === "simplified") return lateSimpleVat(simpleVat(book), range.due, today);
  return id === "income" ? lateIncome(book, calculateIncome(book), today) : null;
}

/** 개인의 종합소득세. 월급에서 뗀 세금을 모르면 낼 세금도 몰라 말하지 않는다. 환급 신고는 여섯 달 뒤에도 할 수 있다. */
export function latePersonal(result: PersonalReturn, today: string): Late | null {
  if (result.filing !== "income_tax" || !result.ready || result.paidUnknown) return null;
  const due = incomeDue(result.year), late = lateFiling(result.credits.efile - result.refund - result.penalty, due, today, 0, result.penalty);
  return late ?? (today > due && result.refund > 0 ? { until: due, cut: 0, penalty: 0 } : null);
}

/** 신고했다고 적은 뒤 자료가 늘어 세금이 달라졌으면 할 일을 알린다. 세금은 낼 돈이 양수다 (국세기본법 제45조·제45조의2·제48조②1). */
export function filedNote(was: number | null | undefined, now: number | null, due: string, today: string): string | null {
  if (was == null || now == null || Math.abs(now - was) < 1000) return null;
  return `신고한 뒤 세금이 ${won(Math.abs(now - was))} ${now > was ? "늘었어요" : "줄었어요"}. ${today <= due ? "기한 안에 다시 신고하면 돼요."
    : now > was ? "홈택스에서 수정신고를 하세요. 빨리 할수록 가산세를 더 깎아 줘요." : "홈택스에서 경정청구를 하면 돌려받아요. 신고 기한부터 5년 안에 하면 돼요."}`;
}

/** 부가세 환급금이 들어오는 마지막 날. 신고 기한 뒤 30일이고, 장비 같은 설비를 샀으면 15일이다 (부가가치세법 제59조). */
export function vatRefundBy(book: Book): string {
  const general = book.profile.taxpayer === "general", due = filingRange(book).due;
  const early = general && book.entries.some(e => e.direction === "purchase" && e.account === "asset" && e.vat > 0 && inPeriod(e, book.period) && vatStatus(e, book).ok);
  return after(due, { days: early ? 15 : 30 });
}
