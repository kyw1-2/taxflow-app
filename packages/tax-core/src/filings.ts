import { annualRange, exemptStatus, simpleVat } from "./annual";
import { inYear } from "./ledger";
import { closedBefore, filingDay, vatPeriod, type Book } from "./model";
import { certifiedDuty } from "./bookkeeping";
import { calculateIncome, calculateVat, incomeDue } from "./tax";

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
  const range = profile.taxpayer === "general" ? vatPeriod(book) : annualRange(book);
  if (closedBefore(book, profile.taxpayer === "general" ? range.start : `${period.year}-01-01`)) {
    // 문을 닫은 뒤에는 부가세 신고가 없다. 그해 소득세만 남는다.
  } else if (profile.taxpayer === "general") {
    const vat = calculateVat(book);
    list.push({ id: "vat", title: `${period.half === 1 ? "상" : "하"}반기 부가세`, ...range, amount: vat.payable, form: "vat", note: null, review: vat.review });
  } else if (profile.taxpayer === "simplified") {
    const vat = simpleVat(book);
    list.push({ id: "vat-simple", title: "간이과세자 부가세", ...annualRange(book), amount: vat.payable, form: "vat-simple",
      note: vat.payable !== null && vat.exempt ? `납부의무 면제 · ${vat.late.vat ? "가산세만 내요." : "신고는 필요해요."}` : null, review: vat.review });
  } else {
    list.push({ id: "exempt-status", title: "사업장현황신고", ...annualRange(book), amount: null, form: "exempt-status",
      note: "부가세 없이 수입금액을 신고해요.", review: exemptStatus(book).review });
  }
  list.push({ id: "income", title: "종합소득세", start: `${income.year}-01-01`, end: `${income.year}-12-31`, due: income.due,
    amount: book.entries.some(entry => inYear(entry, income.year)) ? income.payable : null, form: "income", note: null, review: income.review });
  // 1월에 상반기를 골라 보는 사람에게는 고른 부가세를 그대로 보여 준다.
  const last = profile.taxpayer === "general" ? vatPeriod(book, { ...period, half: 2 }).due : list[0]!.due;
  if (today && Number(today.slice(0, 4)) > period.year && today > last) list.reverse();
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
  return book.period.year === last + 1 && today <= due && had ? due : null;
}

export interface PayReport { name: "간이지급명세서" | "지급명세서"; from: string; to: string; due: string; paid: number; /** 내지 않으면 붙는 가산세 */ penalty: number }

/** 급여를 준 사업자가 세금과 따로 내는 명세서 가운데 지금 낼 것 (소득세법 제164조, 제164조의3).
 * 상용근로자 간이지급명세서는 2027년 지급분부터 매달 내지만 그해에는 반기로 내도 가산세가 없다(제81조의11③1). */
export function payReport(book: Book, today: string): PayReport | null {
  const year = Number(today.slice(0, 4)), month = Number(today.slice(5, 7)), last = year - 1;
  const paid = (from: string, to: string) => book.entries.filter(entry => entry.account === "payroll" && entry.direction === "purchase" && entry.use === "business"
    && !entry.check && !entry.dateMissing && entry.date >= from && entry.date <= to).reduce((sum, entry) => sum + entry.total, 0);
  const half = (from: string, to: string, due: string) => ({ name: "간이지급명세서" as const, from, to, due: filingDay(due), rate: 25 });
  const open = month === 7 || month === 8 ? half(`${year}-01-01`, `${year}-06-30`, `${year}-07-31`)
    : month === 1 || today <= filingDay(`${year}-01-31`) ? half(`${last}-07-01`, `${last}-12-31`, `${year}-01-31`)
    : { name: "지급명세서" as const, from: `${last}-01-01`, to: `${last}-12-31`, due: filingDay(`${year}-03-10`), rate: 100 };
  const sum = paid(open.from, open.to);
  if (sum <= 0 || today > open.due) return null;
  const { rate, ...rest } = open;
  return { ...rest, paid: sum, penalty: Math.floor(sum * rate / 10_000) };
}
