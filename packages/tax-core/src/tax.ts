import type { AccountCode, Book, Entry, Period } from "./model";
import { filingDay, periodRange, selectPeriod } from "./model";
import { inPeriod, inYear } from "./ledger";
import {
  BASIC_DEDUCTION,
  incomeFilingCredit,
  vatFilingCredit,
  bracketOf,
  cardIssueRule,
  childCredit,
  incomeTaxOn,
  pensionCreditBase,
  yellowUmbrellaCap,
} from "./rates";

export interface VatStatus {
  ok: boolean;
  why: string;
}

/** 이 지출의 부가세를 돌려받을 수 있는지와 그 이유 (부가가치세법 제38·39조) */
export function vatStatus(entry: Entry, book: Pick<Book, "answers" | "profile">): VatStatus {
  if (entry.check) return { ok: false, why: "원본 확인 전까지 계산에서 제외해요." };
  if (entry.direction === "sale") return { ok: false, why: "" };
  if (book.profile.taxpayer !== "general") return { ok: false, why: "일반과세자만 부가세를 공제받아요." };
  if (entry.use === "personal") return { ok: false, why: "개인 지출은 공제되지 않아요." };
  if (entry.use === "ask") return { ok: false, why: "업무용인지 먼저 골라 주세요." };
  if (entry.vatBlocked) return { ok: false, why: entry.vatBlocked };
  switch (entry.evidence) {
    case "invoice": return { ok: false, why: "면세 거래라 돌려받을 부가세가 없어요." };
    case "simple_receipt": return { ok: false, why: "간이영수증은 비용만 되고 부가세 공제는 안 돼요." };
    case "cash_receipt_personal": return { ok: false, why: "소득공제용이에요. 지출증빙용으로 바꾸면 공제돼요." };
    case "etc": return { ok: false, why: "부가세 공제용 증빙이 아니에요." };
    default:
  }
  if (entry.account === "entertain") return { ok: false, why: "거래처 접대비는 부가세 공제가 안 돼요." };
  if (entry.account === "vehicle" && book.answers.vehicle !== "deductible") {
    return {
      ok: false,
      why: book.answers.vehicle === "passenger"
        ? "일반 승용차에 쓴 돈은 부가세 공제가 안 돼요."
        : "차 종류를 알려주면 공제 여부를 정할게요.",
    };
  }
  if (entry.vatMissing) return { ok: false, why: "영수증에 부가세가 따로 적혀 있지 않아요." };
  if (entry.vat === 0) return { ok: false, why: "부가세가 0원이에요." };
  return { ok: true, why: "부가세를 돌려받아요." };
}

export interface Money2 {
  supply: number;
  vat: number;
  count: number;
}

export interface VatReturn {
  period: Period;
  /** 신고서 줄 번호 → 금액·세액. 화면과 PDF가 같은 값을 쓴다. */
  lines: Record<string, Money2>;
  /** 양수면 낼 세금, 음수면 돌려받을 세금 */
  payable: number;
  outputVat: number;
  inputVat: number;
}

const sum = (entries: Entry[]): Money2 => ({
  supply: entries.reduce((acc, entry) => acc + entry.supply, 0),
  vat: entries.reduce((acc, entry) => acc + entry.vat, 0),
  count: entries.length,
});
const only = (vat: number, supply = 0): Money2 => ({ supply, vat, count: 0 });
const plus = (...items: Money2[]): Money2 => ({
  supply: items.reduce((acc, item) => acc + item.supply, 0),
  vat: items.reduce((acc, item) => acc + item.vat, 0),
  count: items.reduce((acc, item) => acc + item.count, 0),
});

const cardSales = (entries: Entry[]) =>
  entries.filter((entry) => entry.direction === "sale" && (entry.evidence === "card" || entry.evidence === "cash_receipt"));

export function calculateVat(book: Book, period: Period = book.period): VatReturn {
  if (period.year !== book.period.year || period.half !== book.period.half) {
    book = { ...book, answers: { ...book.answers }, pastVat: { ...book.pastVat }, pastAnswers: { ...book.pastAnswers } };
    selectPeriod(book, period);
  }
  const entries = book.entries.filter((entry) => inPeriod(entry, period));
  const sales = entries.filter((entry) => entry.direction === "sale");
  const buys = entries.filter((entry) => entry.direction === "purchase" && entry.use !== "personal");
  const invoices = buys.filter((entry) => entry.evidence === "tax_invoice");
  const cards = buys.filter(
    (entry) => (entry.evidence === "card" || entry.evidence === "cash_receipt") && vatStatus(entry, book).ok,
  );
  const isAsset = (entry: Entry) => entry.account === "asset";

  const line1 = sum(sales.filter((entry) => entry.evidence === "tax_invoice" && entry.vat !== 0));
  const line3 = sum(cardSales(sales));
  const line4 = sum(sales.filter((entry) => ["simple_receipt", "etc", "cash_receipt_personal"].includes(entry.evidence)));
  const line5 = sum(sales.filter((entry) => entry.evidence === "tax_invoice" && entry.vat === 0));
  const line9 = plus(line1, line3, line4, line5);

  const line10 = sum(invoices.filter((entry) => !isAsset(entry)));
  const line12 = sum(invoices.filter(isAsset));
  const line44 = sum(cards.filter((entry) => !isAsset(entry)));
  const line45 = sum(cards.filter(isAsset));
  const line15 = plus(line44, line45);
  const line16 = plus(line10, line12, line15);
  const line17 = sum(invoices.filter((entry) => !vatStatus(entry, book).ok && entry.vat !== 0));
  const line18: Money2 = { supply: line16.supply - line17.supply, vat: line16.vat - line17.vat, count: 0 };
  const net = line9.vat - line18.vat;

  const active = line9.supply !== 0 || line16.supply !== 0;
  const efile = active && book.answers.selfFiling !== false && book.profile.taxpayer === "general"
    ? vatFilingCredit(period.year) : 0;
  let cardCredit = 0;
  const priorSupply = sum(book.entries.filter((e) => e.direction === "sale" && inYear(e, period.year - 1))).supply;
  const eligible = book.profile.taxpayer === "general" && book.answers.consumerFacing && priorSupply <= 1_000_000_000;
  const issued = cardSales(sales).filter((e) => e.vat !== 0 && !e.vatMissing).reduce((acc, e) => acc + e.total, 0);
  if (eligible) {
    const { rate, cap } = cardIssueRule(period.year);
    // 상반기 납부세액 부족으로 공제받지 못한 금액은 연간 한도를 소진하지 않는다.
    const used = period.half === 2 ? calculateVat(book, { year: period.year, half: 1 }).lines["20"]!.vat : 0;
    const calculated = Math.floor(issued * Math.round(rate * 1000) / 1000);
    cardCredit = Math.max(0, Math.min(calculated, cap - used, net - efile));
  }
  const line19 = only(efile);
  const line20 = only(cardCredit, eligible ? issued : 0);
  const line21 = only(efile + cardCredit);
  const line24 = only(book.answers.vatPrepaid ?? 0);
  const payable = net - line21.vat - line24.vat;

  return {
    period,
    lines: {
      "1": line1, "3": line3, "4": line4, "5": line5, "9": line9,
      "10": line10, "12": line12, "15": line15, "16": line16, "17": line17, "18": line18,
      "net": only(net),
      "19": line19, "20": line20, "21": line21, "24": line24, "30": only(payable),
      "44": line44, "45": line45, "52": line15, "53": line17, "56": line17, "57": line19, "63": line19,
    },
    payable,
    outputVat: line9.vat,
    inputVat: line18.vat,
  };
}

export interface IncomeReturn {
  year: number;
  revenue: number;
  /** 분류별 비용 */
  expenses: Partial<Record<AccountCode, number>>;
  expenseTotal: number;
  /** 한도를 넘어 비용에서 뺀 접대비 */
  entertainOver: number;
  /** 여러 해에 나눠 넣어야 해서 이번 비용에서 뺀 장비 */
  assets: number;
  income: number;
  deductions: { basic: number; pension: number; yellowUmbrella: number; total: number; people: number };
  base: number;
  rate: number;
  /** 세율에서 빼는 누진공제 */
  minus: number;
  tax: number;
  credits: { child: number; pensionAccount: number; pensionRate: number; standard: number; efile: number; total: number };
  finalTax: number;
  prepaid: number;
  payable: number;
  /** 자료가 있는 달 */
  months: number[];
}

const isDirectCost = (entry: Entry) => entry.direction === "purchase" && entry.use === "business";

/** 비용으로 들어가는 금액. 돌려받는 부가세는 비용이 아니다 (소득세법 제33조 제1항 제9호). */
export const costOf = (entry: Entry, book: Pick<Book, "answers" | "profile">) =>
  vatStatus(entry, book).ok ? entry.supply : entry.total;

/** 중소기업 기업업무추진비 기본한도 연 3,600만원 + 수입금액 0.3% (소득세법 제35조) */
const entertainCap = (revenue: number, months: number) =>
  Math.floor((36_000_000 * months) / 12 + Math.min(revenue, 10_000_000_000) * 0.003);

export function calculateIncome(book: Book, year: number = book.period.year): IncomeReturn {
  if (year !== book.period.year) {
    book = { ...book, pastVat: { ...book.pastVat }, pastAnswers: { ...book.pastAnswers } };
    selectPeriod(book, { year, half: 2 });
  }
  const entries = book.entries.filter((entry) => inYear(entry, year));
  const simplified = book.profile.taxpayer !== "general";
  const revenue = entries
    .filter((entry) => entry.direction === "sale")
    .reduce((acc, entry) => acc + (simplified ? entry.total : entry.supply), 0);
  const expenses: Partial<Record<AccountCode, number>> = {};
  let assets = 0;
  for (const entry of entries.filter(isDirectCost)) {
    const cost = costOf(entry, book);
    if (entry.account === "asset") assets += cost;
    else expenses[entry.account] = (expenses[entry.account] ?? 0) + cost;
  }
  // 지역가입자 건강보험료도 사업자 본인의 필요경비다 (소득세법 시행령 제55조 제1항 제11호의3)
  if (book.answers.healthInsurance) {
    expenses.insurance = (expenses.insurance ?? 0) + book.answers.healthInsurance;
  }
  const opened = book.profile.openDate.startsWith(String(year)) ? 13 - Number(book.profile.openDate.slice(5, 7)) : 12;
  const entertainOver = Math.max(0, (expenses.entertain ?? 0) - entertainCap(revenue, opened));
  const expenseTotal = Object.values(expenses).reduce((acc, value) => acc + value, 0) - entertainOver;
  const income = Math.max(0, revenue - expenseTotal);

  const { answers } = book;
  const people = 1 + (answers.dependents ?? answers.children ?? 0);
  const basic = people * BASIC_DEDUCTION;
  const pension = answers.nationalPension ?? 0;
  const yellowUmbrella = Math.min(income, answers.yellowUmbrella ?? 0, yellowUmbrellaCap(income, year));
  const deductionTotal = Math.min(income, basic + pension + yellowUmbrella);
  const base = Math.max(0, income - deductionTotal);
  const { rate, minus } = bracketOf(base);
  const tax = incomeTaxOn(base);

  const pensionRate = income <= 45_000_000 ? 0.15 : 0.12;
  let left = tax;
  const take = (amount: number) => {
    const used = Math.max(0, Math.min(left, Math.floor(amount)));
    left -= used;
    return used;
  };
  const child = take(childCredit(Math.min(answers.children ?? 0, people - 1), year));
  const pensionAccount = take(pensionCreditBase(answers.pensionSavings ?? 0, answers.retirementPension ?? 0) * pensionRate);
  const standard = take(70_000);
  const efile = answers.selfFiling === false ? 0 : take(incomeFilingCredit(year));
  const credits = { child, pensionAccount, pensionRate, standard, efile, total: child + pensionAccount + standard + efile };
  const finalTax = tax - credits.total;
  const prepaid = answers.incomePrepaid ?? 0;
  return {
    year,
    revenue,
    expenses,
    expenseTotal,
    entertainOver,
    assets,
    income,
    deductions: { basic, pension, yellowUmbrella, total: deductionTotal, people },
    base,
    rate,
    minus,
    tax,
    credits,
    finalTax,
    prepaid,
    payable: finalTax - prepaid,
    months: [...new Set(entries.map((entry) => Number(entry.date.slice(5, 7))))].sort((a, b) => a - b),
  };
}

/** 두 날짜 사이 남은 날 */
export function daysUntil(date: string, today: string): number {
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

export const vatDue = (period: Period) => periodRange(period).due;
export const incomeDue = (year: number) => filingDay(`${year + 1}-05-31`);
