import type { AccountCode, Book, Entry, Period } from "./model";
import { afterClosing, appliedOf, closedAfter, filingDay, periodRange, selectPeriod, vatPeriod } from "./model";
import { depreciation } from "./assets";
import { deemedInput, exemptGoods, type Deemed } from "./deemed";
import { donationKind, inPeriod, inYear } from "./ledger";
import { isIncluded, PAID_INVOICE } from "./sales";
import { giftAdjustment, giftDecision, giftIncome } from "./gift";
import { depositInterest, letsProperty } from "./rent";
import { type SimpleRate, bookkeepingDuty, certifiedDuty, simpleCost, simpleRateOffer, standardCost, standardRateOffer } from "./bookkeeping";
import { regionOf, reliefCap, type ReliefKind, reliefOffer } from "./relief";
import { parseDate } from "./parse";
import {
  BASIC_DEDUCTION,
  wageCredit,
  wageDeduction,
  incomeFilingCredit,
  vatFilingCredit,
  bracketOf,
  cardIssueRule,
  birthCredit, childCredit,
  incomeTaxOn,
  pensionCreditBase,
  minimumTax, businessMinimumRoom,
  pensionNote,
  umbrellaNote,
  umbrellaWithinMinimum,
  yellowUmbrellaCap,
} from "./rates";

export interface VatStatus {
  ok: boolean;
  why: string;
}

/** 이 지출의 부가세를 돌려받을 수 있는지와 그 이유 (부가가치세법 제38·39조) */
export function vatStatus(entry: Entry, book: Pick<Book, "answers" | "profile">): VatStatus {
  if (book.profile.taxpayer === "exempt") return { ok: false, why: "면세사업자는 매입세액을 공제하지 않아요." };
  const status = eligiblePurchase(entry, book);
  return status.ok && book.profile.taxpayer === "simplified"
    ? { ok: true, why: "공급대가의 0.5%를 납부세액 한도 안에서 공제해요." } : status;
}

export function eligiblePurchase(entry: Entry, book: Pick<Book, "answers" | "profile">): VatStatus {
  if (isIncluded(entry)) return { ok: false, why: entry.check! };
  if (entry.check) return { ok: false, why: "원본 확인 전까지 계산에서 제외해요." };
  if (entry.direction === "sale") return { ok: false, why: "" };
  if (entry.use === "personal") return { ok: false, why: "개인 지출은 공제되지 않아요." };
  if (afterClosing(entry, book)) return { ok: false, why: "폐업일 뒤에 산 거라 부가세 신고에서 뺐어요." };
  if (entry.use === "ask") return { ok: false, why: "업무용인지 먼저 골라 주세요." };
  if (entry.vatBlocked) return { ok: false, why: entry.vatBlocked };
  if (entry.serves === "exempt") return { ok: false, why: "면세 상품에만 쓴 비용이라 부가세를 돌려받지 못해요." };
  switch (entry.evidence) {
    case "invoice": return { ok: false, why: entry.account === "goods" && book.profile.taxpayer === "general"
      ? "면세 거래라 적힌 부가세가 없어요. 음식점·제조업 재료는 신고서에서 의제매입으로 따로 셈해요." : "면세 거래라 돌려받을 부가세가 없어요." };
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
  filingDate: string;
  review: string[];
  /** 할 일은 아니지만 결과가 달라질 수 있는 조건 */
  notes: string[];
  gifts: Money2;
  /** 신고서 줄 번호 → 금액·세액. 화면과 PDF가 같은 값을 쓴다. */
  lines: Record<string, Money2>;
  /** 양수면 낼 세금, 음수면 돌려받을 세금 */
  payable: number;
  /** 아직 넣지 못한 공제가 있어 신고 파일을 만들면 안 된다. */
  held: boolean;
  /** 같은 해 상반기에 이미 받은 전자세금계산서 발급 공제 */
  eInvoiceUsed: number;
  /** (4)에 넣은 보증금 이자 */
  depositInterest: number;
  outputVat: number;
  inputVat: number;
  /** 의제매입세액 계산 내역. 받을 수 없거나 정할 수 없으면 null */
  deemed: Deemed | null;
  /** 과세와 면세에 함께 쓴 비용. 나누지 않아도 되면 null */
  shared: SharedInput | null;
  /** 면세사업 수입금액 */
  exemptSales: number;
}

const sum = (entries: Entry[]): Money2 => ({
  supply: entries.reduce((acc, entry) => acc + entry.supply, 0),
  vat: entries.reduce((acc, entry) => acc + entry.vat, 0),
  count: entries.length,
});
export { sum as sumEntries };
const only = (vat: number, supply = 0): Money2 => ({ supply, vat, count: 0 });
const plus = (...items: Money2[]) => sumAmounts(items);
export const sumAmounts = (items: Money2[]): Money2 => ({
  supply: items.reduce((acc, item) => acc + item.supply, 0),
  vat: items.reduce((acc, item) => acc + item.vat, 0),
  count: items.reduce((acc, item) => acc + item.count, 0),
});

// 부가가치세법 제46조①: 판매자가 발급한 현금영수증은 구매자의 소득공제용도 포함한다.
const isSlip = (entry: Entry) => entry.evidence === "card" || entry.evidence === "cash_receipt" || entry.evidence === "cash_receipt_personal";
// 공급가액 × 10%와 세액 차이가 1원을 넘으면 혼합결제 또는 오인식 가능성. 법정 허용오차가 아니다.
// 월 합계는 건마다 끊은 세액을 더한 값이라 5,000원에 1원꼴로 더 봐준다.
export const offTenPercent = (entry: Entry) =>
  Math.abs(entry.supply - entry.vat * 10) > 10 * (1 + (entry.sales?.month ? Math.floor(Math.abs(entry.total) / 5000) : 0));
const mixedSlip = (entry: Entry) => entry.vatMissing || offTenPercent(entry);

/** 카드·현금영수증 발행 세액공제를 넣지 못한 까닭의 첫 문장 */
const creditHeld = "카드 매출 공제를 아직 안 넣었어요.";
// 부가가치세법 시행령 제73조의 소비자 상대 업종
export const consumerReview = `${creditHeld} 손님이 주로 소비자인지 알려 주세요.`;

/** 제46조①·②, 시행령 제88조②·③. 사업장 하나의 연간 한도를 반기별로 배분한다. */
/**
 * 등록증만으로 소비자 상대 업종(부가가치세법 시행령 제73조①, 시행규칙 제53조)임이 분명한지.
 * 도매·제조·중개가 섞이면 카드로 받아도 대상이 아닐 수 있어 false 로 두고 묻는다.
 */
export function consumerTrade(book: Book): boolean {
  const { bizType, bizItem, industryCode } = book.profile;
  const [type, item] = [bizType, bizItem].map(name => name.replace(/[\sㆍ·,]/g, "").replace(/음식료품/g, "")) as [string, string];
  // 시행규칙 제53조: 제조·중개·건설 중에도 명시된 사업이 있다. 제품명이나 겸업은 제외한다.
  if (/^제조업?$/.test(type) && /^(떡방앗간|양복점|양장점|양화점|자동차제조)업?$/.test(item)) return true;
  if (/^(도매및소매|도소매|소매|자동차판매)업?$/.test(type) && /^(중고|신품)?자동차판매업?$/.test(item)) return true;
  if (/^부동산업?$/.test(type) && /^부동산중개업?$/.test(item)) return true;
  if (/^건설업?$/.test(type) && /^주거용건물(수리|보수|개량)(및?(수리|보수|개량))*업?$/.test(item)) return true;
  if (/도매|제조|중개|산업용|세탁물/.test(item)) return false;
  if (/임대|컨설팅|광고대행|소프트웨어개발/.test(item)) return false;
  if (["525101", "525102", "552101", "522071", "551002", "551007"].includes(industryCode)) return true;
  if (/소매업?$/.test(item)) return true;
  // 만들거나 도매로 파는 곳은 종목이 '음식점용 가구', '미용기구'여도 소비자 상대가 아니다. '도매 및 소매업'도 종목으로 가린다.
  if (/도매|도소매|제조|건설/.test(type) || /^([0-4]|51)/.test(industryCode)) return false;
  if (/^운수업?$/.test(type)) return true;
  if (/서비스업?$/.test(type)) {
    if (/^(?:네일아트|일반이용|주차장운영)업?$/.test(item)) return true;
    if (/^(?:자동차(?:종합|부분)?|컴퓨터(?:및주변기기)?|모터사이클|시계귀금속및악기)수리업?$/.test(item)) return true;
    if (/^(?:체력단련시설|당구장|볼링장|수영장|골프연습장(?:\(실내\)|\(야외\))?|노래연습장)(?:운영)?업?$/.test(item)) return true;
  }
  // "미용, 네일"처럼 늘어놓은 종목은 하나씩 본다.
  return [type, item, ...`${bizType},${bizItem}`.split(/[ㆍ·,]/).map(name => name.replace(/\s/g, ""))].some(name => /(?:소매|음식점?|한식점|제과점|(?<!스터디|키즈|만화|보드게임|애견|고양이|PC|피씨)카페|커피전문점|숙박|미용실?|이용업|네일(?:아트)?|세탁소?|목욕|욕탕)업?$/.test(name));
}

function issueCredit(book: Book, slips: Entry[], limit: number, review: string[], notes: string[] = []): Money2 {
  const { year, half } = book.period;
  if (book.profile.taxpayer !== "general" || !slips.length || book.answers.consumerFacing === false) return only(0);
  if (!book.answers.consumerFacing && !consumerTrade(book)) {
    // 답을 바꿔도 공제액이 0원이면 질문하지 않는다. 먼저 풀어야 하는 거래 보류만 남긴다.
    if (limit <= 0) return only(0);
    const reasons: string[] = [];
    const eligible = { ...book, answers: { ...book.answers, consumerFacing: true } };
    if (issueCredit(eligible, slips, limit, reasons).vat > 0) review.push(consumerReview);
    else review.push(...reasons.filter(reason => reason.startsWith(creditHeld)));
    return only(0);
  }
  const prior = year - 1;
  const priorSales = book.entries.filter(e => e.direction === "sale" && e.date.startsWith(`${prior}-`) && !isIncluded(e));
  const priorGifts = ([1, 2] as const).map(h => giftAdjustment(book, { year: prior, half: h }));
  if (priorSales.some(e => e.check || (isSlip(e) && (e.vat === 0 || mixedSlip(e)))) || priorGifts.some(g => g.review.length)) {
    review.push(`${creditHeld} ${prior}년 매출과 남에게 준 재고 중 확인할 것을 먼저 봐 주세요. ${prior}년 매출이 10억원을 넘으면 받을 수 없어요.`);
    return only(0);
  }
  // 제21호서식 3쪽 (20): 직전 연도 과세공급가액. 면세 계산서는 빼고 영세율 세금계산서는 포함한다.
  const priorSupply = plus(sum(priorSales.filter(e => e.evidence !== "invoice")), ...priorGifts).supply;
  if (priorSupply > 1_000_000_000) return only(0);
  // 장부에 없는 지난 매출은 가게 주인이 바로 아는 사실이라 할 일로 세지 않고 조건만 알린다.
  const conditions = !priorSales.length && !book.profile.openDate.startsWith(`${year}-`) && !book.answers.smallPriorSales
    ? [`카드 매출 공제는 ${prior}년 매출이 10억원 이하일 때 받아요.`] : [];
  let unseen = false;
  const issued = slips.reduce((total, e) => total + e.total, 0);
  const { rate, cap } = cardIssueRule(year);
  let used = 0;
  if (half === 2) {
    const first = { year, half: 1 } as const;
    const { start, end } = periodRange(first);
    const rows = book.entries.filter(e => e.date >= start && e.date <= end && !isIncluded(e));
    if (rows.some(e => e.check || (e.direction === "sale" && isSlip(e) && mixedSlip(e))) || giftAdjustment(book, first).review.length) {
      review.push(`${creditHeld} ${year}년 상반기 거래 중 확인할 것을 먼저 봐 주세요. 상반기에 받은 공제를 빼고 셈해야 해요.`);
      return only(0);
    }
    unseen = !rows.some(e => e.direction === "sale") && book.profile.openDate <= end;
    // 상반기 납부세액 부족으로 적용하지 못한 공제액은 한도를 소진하지 않는다.
    used = calculateVat(book, first).lines["20"]!.vat;
  }
  const calculated = Math.floor(issued * Math.round(rate * 1000) / 1000);
  const credit = Math.max(0, Math.min(calculated, cap - used, limit));
  if (credit && unseen) conditions.push(`${year}년 상반기 신고 때 카드 매출 공제를 ${Math.floor((cap - credit) / 10_000).toLocaleString("ko-KR")}만원 넘게 받았다면 넘은 만큼 줄어요.`);
  if (credit && conditions.length) notes.push(conditions.join(" "));
  return only(credit, issued);
}

/**
 * 종이로 발급했거나 다음 날을 넘겨 전송한 세금계산서의 가산세 안내 (부가가치세법 제60조②2가·3, 제32조②③, 시행령 제68조①②).
 * 한 해 공급가액이 8천만원을 넘긴 다음 해 7월부터 의무지만, 세무서 통지를 받아야 시작돼서(제68조④) 세액에 넣지 않고 알리기만 한다.
 */
export function eInvoiceDuty(book: Book, sales: Entry[], due: string): string[] {
  const yearly = new Map<number, number>();
  for (const e of book.entries) if (e.direction === "sale" && !isIncluded(e)) {
    const year = Number(e.date.slice(0, 4));
    yearly.set(year, (yearly.get(year) ?? 0) + e.supply);
  }
  // 영 제31445호 부칙 제7조, 제33271호 부칙 제3조. 2022년 공급분 기준부터 의무가 계속된다.
  const years = [...yearly].filter(([year, supply]) => supply >= (year >= 2023 ? 80_000_000
    : year === 2022 ? 100_000_000 : year === 2021 ? 200_000_000 : 300_000_000));
  if (!years.length) return [];
  const bound = sales.filter(e => e.evidence === "tax_invoice" && e.supply > 0 && (!e.issuedOn || e.issuedOn <= due)
    && !issuedLate(e, due) && years.some(([year]) => e.date >= `${year + 1}-07-01` && (year >= 2022 || e.date <= `${year + 2}-06-30`)));
  const paper = bound.filter(e => e.electronic === false);
  const late = bound.filter(e => e.electronic && e.issuedOn && e.sentOn && e.sentOn > nextWorkday(e.issuedOn));
  return ([[paper, "종이로 발급한", 10], [late.filter(e => e.sentOn! <= due), "발급하고 다음 날을 넘겨 국세청에 보낸", 3],
    [late.filter(e => e.sentOn! > due), "확정신고 기한이 지나 국세청에 보낸", 5]] as const).flatMap(([rows, what, perMille]) => {
    const fine = Math.floor(sum(rows).supply * perMille / 1000);
    return fine ? [`${what} 세금계산서가 ${rows.length}장 있어요. 세무서 통지의 전자발급 의무기간에 모두 해당한다면 가산세 ${fine.toLocaleString("ko-KR")}원을 홈택스에서 더해 주세요. 의무 시작 한 달 전까지 통지를 못 받았다면 받은 달의 다음 다음 달 1일부터예요.`] : [];
  });
}

const nextWorkday = (date: string) => filingDay(new Date(Date.parse(date) + 86_400_000).toISOString().slice(0, 10));

/** 발급한 다음 날까지 전송한 전자세금계산서 장수. 발급일과 전송일을 모두 아는 것만 센다. */
export function timelyInvoices(sales: Entry[]) {
  return sales.filter(e => e.evidence === "tax_invoice" && e.electronic && e.issuedOn && e.sentOn
    && e.issuedOn <= "2027-12-31" && e.sentOn <= nextWorkday(e.issuedOn));
}
export function sentInTime(sales: Entry[]): number {
  return timelyInvoices(sales).length;
}

/** 지난해 매출을 몰라 전자세금계산서 발급 공제를 넣지 못한 까닭 */
const invoiceHeld = "전자세금계산서 발급 공제를 아직 안 넣었어요.";
export const priorSalesReview = (year: number) => `${invoiceHeld} ${year - 1}년 매출이 3억원 미만인지 알려 주세요.`;

/**
 * 전자세금계산서 발급 세액공제. 발급한 다음 날까지 전송한 한 장에 200원, 한 해 100만원까지 (부가가치세법 제47조, 시행령 제89조).
 * 홈택스 목록에서 발급일과 전송일을 모두 읽은 것만 센다.
 */
function eInvoiceCredit(book: Book, sales: Entry[], limit: number, review: string[], notes: string[]) {
  const { year, half } = book.period;
  const none = { line: only(0), used: 0 };
  if (book.profile.taxpayer !== "general") return none;
  const count = sentInTime(sales);
  if (!count || limit <= 0) return none;
  const before = book.entries.filter(e => e.direction === "sale" && e.date.startsWith(`${year - 1}-`) && !isIncluded(e)), prior = sum(before).supply;
  const fresh = book.profile.openDate.startsWith(`${year}-`), { smallPriorSales } = book.answers;
  if (prior >= 300_000_000 || (smallPriorSales === false && !fresh)) return none;
  // 지난해 매출을 하나도 올리지 않았으면 3억원 미만인지 알 수 없다. 짐작해서 넣지 않고 한 번 묻는다.
  if (!before.length && !fresh && smallPriorSales == null) {
    review.push(priorSalesReview(year));
    return none;
  }
  const used = half === 2 ? calculateVat(book, { year, half: 1 }).lines["58"]!.vat : 0;
  const credit = Math.max(0, Math.min(count * 200, 1_000_000 - used, limit));
  if (credit) notes.push(`전자세금계산서 ${count}장의 발급 공제 ${credit.toLocaleString("ko-KR")}원을 넣었어요.`
    + (fresh || smallPriorSales ? "" : ` ${year - 1}년 매출이 면세를 더해 3억원 이상이면 받을 수 없어요.`));
  return { line: { supply: 0, vat: credit, count }, used };
}

/** 세금계산서에 적힌 날의 이름. 2027년 7월 1일부터 '작성일'이 '공급일'로 바뀐다 (법률 제22149호 부칙). */
export const supplyDay = (end: string) => end >= "2027-07-01" ? "공급일" : "작성일";

/**
 * 늦게 발급하거나 받은 세금계산서의 가산세 (부가가치세법 제34조③, 제60조②1·⑦1, 시행령 제75조3·제108조⑤).
 * 발급일을 아는 것만 센다. 확정신고기한이 지난 뒤 발급된 것은 이 신고서에서 다루지 않는다.
 */
function issuedLate(e: Entry, due: string): boolean {
  if (!e.issuedOn || e.supply <= 0 || e.issuedOn > due) return false;
  const [year, month] = [Number(e.date.slice(0, 4)), Number(e.date.slice(5, 7))];
  return e.issuedOn > filingDay(month === 12 ? `${year + 1}-01-10` : `${year}-${String(month + 1).padStart(2, "0")}-10`);
}
export function lateInvoices(book: Book, invoices: Entry[], due: string, trace?: Map<string,Entry[]>) {
  const late = invoices.filter(e => issuedLate(e, due));
  const fine = (rows: Entry[], perMille: number): Money2 => {
    const { supply, count } = sum(rows);
    return { supply, vat: Math.floor(supply * perMille / 1000), count };
  };
  const issued = late.filter(e => e.direction === "sale");
  const received = late.filter(e => e.direction === "purchase" && e.vat > 0 && vatStatus(e, book).ok);
  trace?.set("29", [...issued, ...received]).set("28",issued);
  return { issued: fine(issued, 10), received: fine(received, 5) };
}

/** 면세 매출. 계산서를 발급했거나 부가세가 0원인 카드·현금영수증 매출이다. 세금계산서의 0원은 영세율이라 여기에 넣지 않는다. */
export const isExemptSale = (e: Entry) => e.direction === "sale" && (e.evidence === "invoice" || (isSlip(e) && e.vat === 0));

/** 면세 상품도 파는 가게. 간이과세자는 영수증에 부가세를 적지 않아 계산서로 판 것만 센다. */
export const sellsExempt = (book: Book) => book.profile.taxpayer !== "exempt" &&
  book.entries.some(e => book.profile.taxpayer === "general" ? isExemptSale(e) : e.direction === "sale" && e.evidence === "invoice");

/** 이 비용을 과세·면세 중 어디에 썼는지. 거래에서 고른 것이 먼저고, 쓰임이 분명한 비용은 나누지 않는다 (시행령 제81조①). */
export const servesOf = (e: Entry, { answers }: Pick<Book, "answers">) => e.serves ?? (e.account === "goods" || answers.sharedCosts === false ? "taxed" : "shared");

export interface SharedInput {
  /** 함께 쓴 비용의 공급가액과 부가세 */
  supply: number; vat: number;
  /** 총공급가액과 그중 면세 */
  total: number; exempt: number;
  /** 공제하지 못하는 몫 */
  cut: Money2;
  has: (entry: Entry) => boolean;
  /** 신고서에 적힌 합계 불공제액을 거래별로 원 단위 배분한 값 */
  cutOf: (entry: Entry) => number;
}

/** 음수 취소도 수학적인 내림을 적용해 양수 거래와 같은 방식으로 잔여 원을 나눈다. */
function divided(amount: bigint, denominator: bigint) {
  const remainder = amount % denominator;
  return { whole: amount / denominator - (remainder < 0n ? 1n : 0n),
    remainder: remainder < 0n ? remainder + denominator : remainder };
}

/** 원 단위 합계가 일치하도록 가장 큰 나머지부터 배분한다. 법정 안분액은 합계에 한 번만 적용한다.
 * 같은 나머지는 거래일·고유 ID 순서로 정하므로 목록 순서가 바뀌어도 비용이 달라지지 않는다.
 * 경비·거래 상세에만 필요하여 신고서 합계만 계산할 때에는 이 배분을 만들지 않는다. */
function sharedAllocation(rows: Entry[], exempt: number, total: number, target: number) {
  let allocations: Map<Entry, number> | undefined;
  let byId: Map<string, number> | undefined;
  let legacyIds: Set<string> | undefined;
  const exact = [exempt, total, target].every(Number.isSafeInteger) && rows.every(e => Number.isSafeInteger(e.vat));
  return (entry: Entry): number => {
    // 원 단위 정수로 읽히지 않은 이전 자료의 어림은 유지하고 임의 정수화하지 않는다.
    if (!exact) {
      legacyIds ??= new Set(rows.map(e => e.id));
      return legacyIds.has(entry.id) ? Math.round(entry.vat * exempt / total) : 0;
    }
    if (!allocations) {
      const numerator = BigInt(exempt), denominator = BigInt(total);
      const parts = rows.map(e => ({ entry: e, ...divided(BigInt(e.vat) * numerator, denominator) }));
      let left = Number(BigInt(target) - parts.reduce((n, item) => n + item.whole, 0n));
      if (left > 0) parts.sort((a, b) => a.remainder !== b.remainder ? (a.remainder > b.remainder ? -1 : 1)
        : a.entry.date !== b.entry.date ? (a.entry.date < b.entry.date ? -1 : 1)
          : a.entry.id === b.entry.id ? 0 : a.entry.id < b.entry.id ? -1 : 1);
      allocations = new Map();
      byId = new Map();
      for (const item of parts) {
        const amount = Number(item.whole + (left > 0 ? 1n : 0n));
        if (left > 0) left--;
        allocations.set(item.entry, amount);
        byId.set(item.entry.id, amount);
      }
    }
    return allocations.get(entry) ?? byId!.get(entry.id) ?? 0;
  };
}

/**
 * 과세와 면세 장사에 함께 쓴 비용 중 공제하지 못하는 몫 (부가가치세법 제40조, 시행령 제81조①②).
 * 상품·재료는 부가세를 내고 샀으면 과세 상품으로 팔았다고 보고, 나머지 비용은 함께 쓴 것으로 본다.
 */
export function sharedInput(book: Book, period: Period): SharedInput | null {
  if (book.profile.taxpayer !== "general") return null;
  const entries = book.entries.filter(e => inPeriod(e, period) && !afterClosing(e, book)), sales = entries.filter(e => e.direction === "sale");
  const exempt = sum(sales.filter(isExemptSale)).supply;
  if (exempt <= 0) return null;
  const taxed = sum(sales.filter(e => !isExemptSale(e))).supply + giftAdjustment(book, period).supply + depositInterest(book, period).supply;
  const has = (e: Entry) => e.direction === "purchase" && e.use !== "personal" && servesOf(e, book) === "shared" && e.vat !== 0 && vatStatus(e, book).ok;
  const common = entries.filter(has), { supply, vat } = sum(common), total = exempt + taxed;
  // 면세가 5% 미만이면서 함께 쓴 부가세가 500만원 미만이거나, 그 부가세가 5만원 미만이면 모두 공제한다.
  if (taxed <= 0 || vat < 50_000 || (exempt < total * 0.05 && vat < 5_000_000)) return null;
  const part = (amount: number) => [amount, exempt, total].every(Number.isSafeInteger)
    ? Number(divided(BigInt(amount) * BigInt(exempt), BigInt(total)).whole)
    : Math.floor(amount * exempt / total);
  const cut = only(part(vat), part(supply));
  return { supply, vat, total, exempt, has, cut, cutOf: sharedAllocation(common, exempt, total, cut.vat) };
}

/** 과거 거래를 표시할 때 그 귀속연도에 입력한 답변을 사용한다. 실제 선택 기간과 원장은 바꾸지 않는다. */
function vatEntryBooks(book: Book) {
  const years = new Map<number, Book>([[book.period.year, book]]);
  return (entry: Entry): Book => {
    const year = Number(entry.date.slice(0, 4));
    if (!/^\d{4}-/.test(entry.date) || entry.dateMissing) return book;
    const known = years.get(year);
    if (known) return known;
    const scoped = { ...book, answers: { ...book.answers }, pastVat: { ...book.pastVat }, pastAnswers: { ...book.pastAnswers } };
    selectPeriod(scoped, { year, half: book.period.half });
    years.set(year, scoped);
    return scoped;
  };
}

/** 거래 목록 필터도 거래별 공제액과 같은 귀속연도의 답변으로 상태를 분류한다. */
export function vatEntryStatuses(book: Book): (entry: Entry) => VatStatus & { serves: NonNullable<Entry["serves"]> } {
  const scoped = vatEntryBooks(book);
  return entry => {
    const at = scoped(entry);
    return { ...vatStatus(entry, at), serves: servesOf(entry, at) };
  };
}

/** 거래마다 실제로 공제하는 부가세. 함께 쓴 비용은 신고서의 합계 불공제액을 거래별로 나누고, 공제되지 않으면 null이다. */
export function vatCredits(book: Book): (entry: Entry) => number | null {
  const halves = new Map<string, SharedInput | null>();
  const view = vatEntryBooks(book);
  return entry => {
    const scoped = view(entry);
    if (!vatStatus(entry, scoped).ok) return null;
    // 날짜 누락 자료는 현재 답변을 그대로 사용하므로 확인된 과거 귀속 거래의 캐시와 섞지 않는다.
    const year = Number(entry.date.slice(0, 4)), half = entry.date.slice(5, 7) < "07" ? 1 : 2, key = `${year}-${half}:${scoped.period.year}`;
    if (!halves.has(key)) halves.set(key, sharedInput(scoped, { year, half }));
    const shared = halves.get(key);
    return shared?.has(entry) ? entry.vat - shared.cutOf(entry) : entry.vat;
  };
}

/** 폐업 전 공급의 늦은 증빙인지 닫은 뒤의 거래인지는 날짜만으로 알 수 없다. 답하기 전에는 신고서 금액을 확정하지 않는다. */
export const VAT_CLOSING_REVIEW = "폐업일 뒤 날짜의 거래가 있어요. 폐업 전에 거래한 것인지 답하면 부가세를 셈해요.";
export function closingConflicts(book: Book, period: Period = book.period): Entry[] {
  if (book.answers.afterClose != null || !book.profile.closeDate) return [];
  const { start, end } = book.profile.taxpayer === "general" ? periodRange(period) : { start: `${period.year}-01-01`, end: `${period.year}-12-31` };
  return book.entries.filter(e => !e.check && !e.dateMissing && closedAfter(e, book.profile) && book.profile.closeDate! >= start && e.date <= end
    && (e.direction === "sale" || e.use !== "personal"));
}
export const vatClosingConflict = (book: Book, period: Period = book.period) => closingConflicts(book, period).length > 0;

export function calculateVat(book: Book, period: Period = book.period, trace?: Map<string,Entry[]>): VatReturn {
  if (period.year !== book.period.year || period.half !== book.period.half) {
    book = { ...book, answers: { ...book.answers }, pastVat: { ...book.pastVat }, pastAnswers: { ...book.pastAnswers } };
    selectPeriod(book, period);
  }
  const entries = book.entries.filter((entry) => inPeriod(entry, period) && !afterClosing(entry, book));
  const sales = entries.filter((entry) => entry.direction === "sale");
  const buys = entries.filter((entry) => entry.direction === "purchase" && entry.use !== "personal");
  const invoices = buys.filter((entry) => entry.evidence === "tax_invoice");
  const cards = buys.filter(
    (entry) => (entry.evidence === "card" || entry.evidence === "cash_receipt") && vatStatus(entry, book).ok,
  );
  const isAsset = (entry: Entry) => entry.account === "asset";

  const { review, ...gifts } = giftAdjustment(book, period);
  const closingConflict = vatClosingConflict(book, period);
  if (closingConflict) review.push(VAT_CLOSING_REVIEW);
  const notes: string[] = [];
  const range = periodRange(period);
  const paid = book.entries.filter(e => e.check === PAID_INVOICE && e.date >= range.start && e.date <= range.end).length;
  if (paid) review.push(`세금계산서와 가게·금액이 같은 카드 결제 ${paid}건은 한 번만 셈했어요. 따로 산 거래라면 거래를 눌러 알려 주세요.`);
  const slips = sales.filter(isSlip);
  const taxableSlips = slips.filter(e => e.vat !== 0);
  if (slips.length !== taxableSlips.length) {
    review.push("부가세가 0원인 카드·현금영수증 매출은 면세로 보고 과세 매출과 카드 매출 공제에서 뺐어요. 면세 상품이 맞는지 봐 주세요.");
  }
  // 별지 제21호 2쪽 3.가: 과세매출은 각 줄 금액 × 세율. 매입은 3.마에 따라 기재 세액 합산.
  const { ask, ...interest } = depositInterest(book, period);
  if (ask) review.push(ask);
  if (interest.supply) notes.push(`(4)에는 세입자 보증금의 이자 ${interest.supply.toLocaleString("ko-KR")}원이 들어 있어요.`);
  const taxableSales = (rows: Entry[], no: string, extra = only(0)) => {
    trace?.set(no, rows);
    const line = plus(sum(rows), extra);
    if (rows.some(mixedSlip)) {
      review.push(no === "3"
        ? `${creditHeld} 부가세가 금액의 10%와 다른 카드·현금영수증 매출이 있어요. 면세 상품이 섞였는지 원본을 봐 주세요.`
        : `부가세가 금액의 10%와 다른 매출이 있어요. (${no})에는 적힌 부가세를 그대로 더했으니 원본과 같은지 봐 주세요.`);
    } else {
      line.vat = Math.trunc(line.supply / 10);
    }
    return line;
  };
  const subtotal = (no:string, rows:Entry[]) => {
    trace?.set(no,rows);
    return sum(rows);
  };
  const line1 = taxableSales(sales.filter((entry) => entry.evidence === "tax_invoice" && entry.vat !== 0), "1");
  const line3 = taxableSales(taxableSlips, "3");
  const mixed = taxableSlips.some(mixedSlip);
  const line4 = taxableSales(sales.filter((entry) => entry.evidence === "simple_receipt" || entry.evidence === "etc"), "4", plus(gifts, interest));
  const line5 = subtotal("5", sales.filter((entry) => entry.evidence === "tax_invoice" && entry.vat === 0));
  const line9 = plus(line1, line3, line4, line5);

  const line10 = subtotal("10", invoices.filter((entry) => !isAsset(entry)));
  const line12 = subtotal("12", invoices.filter(isAsset));
  const exemptSales = sales.some(isExemptSale);
  const deemed = deemedInput(book, period, line9.supply, exemptSales);
  // 카드로 산 면세 재료는 수령명세서에 적어야 의제매입이 된다(시행령 제84조⑤). (44)의 금액에도 들어간다.
  const line44 = subtotal("44", [...cards.filter((entry) => !isAsset(entry)), ...(deemed?.slips ?? [])]);
  const line45 = subtotal("45", cards.filter(isAsset));
  const line46: Money2 = deemed ? { supply: deemed.amount, vat: deemed.credit, count: deemed.invoices.length + deemed.slips.length } : only(0);
  const line15 = plus(line44, line45, line46);
  const line16 = plus(line10, line12, line15);
  const line53 = subtotal("53", invoices.filter((entry) => !vatStatus(entry, book).ok && entry.vat !== 0));
  const shared = sharedInput(book, period), line54 = shared?.cut ?? only(0);
  const line17 = plus(line53, line54);
  const line18: Money2 = { supply: line16.supply - line17.supply, vat: line16.vat - line17.vat, count: 0 };
  if (shared) notes.push(`면세 매출이 전체의 ${Math.round(shared.exempt / shared.total * 1000) / 10}%라서, 월세·전기처럼 함께 쓴 비용의 부가세 ${shared.vat.toLocaleString("ko-KR")}원 중 ${line54.vat.toLocaleString("ko-KR")}원을 공제에서 뺐어요. `
    + "상품과 재료의 부가세는 모두 공제했어요. 과세 상품에만 쓴 비용은 그 거래를 열어 바꾸고, 모두 그렇다면 설정의 '면세 상품에도 함께 쓴 비용'에서 바꿔 주세요.");
  const net = line9.vat - line18.vat;
  if (book.profile.taxpayer === "general") {
    if (deemed) {
      review.push(`면세로 산 재료 ${deemed.amount.toLocaleString("ko-KR")}원의 의제매입세액을 넣었어요. 농산물·축산물·수산물이 아닌 것이 섞였다면 분류를 바꿔 주세요.`);
    } else if (line9.supply && exemptGoods(book, period).some(e => e.evidence === "invoice")) {
      // 시행규칙 제56조④: 겸영하면 매출 비율로 나눈다. 그대로 되판 것은 빼야 하는데 그 몫을 알 수 없어 금액만 알린다.
      const all = exemptSales ? deemedInput(book, period, line9.supply, false) : null, free = sum(sales.filter(isExemptSale)).supply;
      const part = all && free > 0 ? Math.floor(Math.min(all.limit, all.amount * line9.supply / (line9.supply + free)) * all.up / (100 + all.up)) : 0;
      review.push("계산서로 산 면세 상품이 있어요. 음식이나 제품을 만드는 재료라면 의제매입세액 공제를 더 받을 수 있어요. "
        + (part ? `매출 비율로 나누면 ${part.toLocaleString("ko-KR")}원까지예요. 그대로 되판 상품은 빼야 해서 여기에는 넣지 않았어요. 홈택스에서 직접 적어 주세요.` : "업종이 분명하지 않아 아직 넣지 않았어요."));
    }
  }

  const active = line9.supply !== 0 || line16.supply !== 0;
  const { due, end } = vatPeriod(book, period);
  if (end === book.profile.closeDate) review.push("폐업할 때 남은 재고와 장비는 시가로 매출에 넣어야 해요. 살 때 부가세를 공제받은 것만요. 여기에는 넣지 않았어요.");
  const filingDate = book.vatFilingDates?.[`${period.year}-${period.half}`] ?? due;
  let efile = 0, held = false;
  if (active && book.answers.selfFiling !== false && book.profile.taxpayer === "general") {
    if (parseDate(filingDate) !== filingDate || filingDate <= end) {
      held = true;
      review.push("전자신고 공제를 아직 안 넣었어요. 신고일을 과세기간이 끝난 뒤로 고쳐 주세요.");
    } else {
      if (filingDate > due) review.push("신고일이 마감일보다 늦어요. 세무서에서 기한을 연장받았을 때만 이 계산이 맞아요. 마감이 지난 뒤 하는 신고는 지원하지 않아요.");
      efile = vatFilingCredit(period.year, filingDate);
    }
  }
  const line57 = only(efile);
  const line20 = mixed ? only(0) : issueCredit(book, taxableSlips, net - efile, review, notes);
  const { line: line58, used: eInvoiceUsed } = eInvoiceCredit(book, sales, net - efile - line20.vat, review, notes);
  const line19 = only(efile + line58.vat);
  const line21 = only(line19.vat + line20.vat);
  const line24 = only(book.answers.vatPrepaid ?? 0);
  const fines = book.profile.taxpayer === "general" ? lateInvoices(book, [...sales.filter(e => e.evidence === "tax_invoice"), ...invoices], due, trace) : { issued: only(0), received: only(0) };
  if (trace) {
    const union = (...keys:string[]) => [...new Set(keys.flatMap(k => trace.get(k) ?? []))];
    const inventory = book.entries.filter(e => e.gift && e.gift.date >= range.start && e.gift.date <= range.end && giftDecision(book,e)?.supply);
    trace.set("4", [...union("4"), ...inventory]);
    trace.set("9", union("1","3","4","5"));
    trace.set("46", deemed ? [...deemed.invoices, ...deemed.slips] : []);
    trace.set("15", union("44","45","46")).set("52", union("15"));
    trace.set("16", union("10","12","15"));
    trace.set("54", shared ? buys.filter(shared.has) : []);
    trace.set("17", union("53","54")).set("56", union("17"));
    trace.set("18", union("16","17"));
    trace.set("85", sales.filter(isExemptSale));
    trace.set("다", union("9","18",...(shared ? ["85"] : [])));
    trace.set("58", timelyInvoices(sales));
    trace.set("19", union("58")).set("63", union("58"));
    trace.set("20", taxableSlips);
    trace.set("21", union("19","20"));
    trace.set("30", union("다","21","29"));
  }
  const line29 = only(fines.issued.vat + fines.received.vat);
  const payable = net - line21.vat - line24.vat + line29.vat;
  for (const [{ count, vat }, what] of [[fines.issued, "발급한"], [fines.received, "발급받은"]] as const)
    if (vat) notes.push(`${supplyDay(end)}의 다음 달 10일이 지나서 ${what} 세금계산서 ${count}장의 가산세 ${vat.toLocaleString("ko-KR")}원을 넣었어요.`);
  if (book.profile.taxpayer === "general") notes.push(...eInvoiceDuty(book, sales, due));

  return {
    period,
    filingDate,
    review,
    notes,
    held: held || closingConflict || review.some(reason => reason.startsWith(creditHeld) || reason.startsWith(invoiceHeld)),
    gifts,
    eInvoiceUsed,
    depositInterest: interest.supply,
    lines: {
      "1": line1, "3": line3, "4": line4, "5": line5, "9": line9,
      "10": line10, "12": line12, "15": line15, "16": line16, "17": line17, "18": line18,
      "net": only(net),
      "19": line19, "20": line20, "21": line21, "24": line24, "29": line29, "30": only(payable),
      "44": line44, "45": line45, "46": line46, "52": line15, "53": line53, "54": line54, "56": line17, "57": line57, "58": line58, "63": line19, "65": fines.issued, "66": fines.received, "84": line29,
    },
    payable,
    outputVat: line9.vat,
    inputVat: line18.vat,
    deemed,
    shared,
    exemptSales: sum(sales.filter(isExemptSale)).supply,
  };
}

// 소득세법 제45조③, 법률 제9270호 부칙 제4조, 제17757호 부칙 제7·30조
export const lossPeriods = "2019년까지 생긴 손실은 10년, 2020년부터 생긴 손실은 15년 동안 뺄 수 있어요.";

export interface IncomeReturn {
  year: number;
  review: string[];
  revenue: number;
  gifts: { revenue: number; review: string[] };
  /** 분류별 비용 */
  expenses: Partial<Record<AccountCode, number>>;
  expenseTotal: number;
  /** 한도를 넘어 비용에서 뺀 접대비 */
  entertainOver: number;
  /** 한도를 넘어 비용에서 뺀 기부금 */
  donationOver: number;
  /** 장비의 미상각잔액. 폐업연도의 잔액은 처분·개인전용을 확인할 금액 */
  assets: number;
  /** 종합소득금액. 이월결손금까지 뺀 금액 */
  income: number;
  /** 그중 사업소득금액 */
  businessIncome: number;
  /** 직장 월급. income은 근로소득공제와 사업 손실을 뺀 금액, offset은 월급에서 뺀 올해 사업 손실이다. */
  wage: { gross: number; income: number; offset: number; tax: number };
  /** 강연료·원고료 같은 기타소득. income은 소득금액, offset은 여기서 뺀 올해 사업 손실, joined는 합쳐 신고하는지 */
  other: { income: number; offset: number; tax: number; joined: boolean };
  /** 다음 해로 넘길 올해 손실 */
  loss: number;
  /** 올해 쓴 이월결손금 */
  carriedLoss: number;
  /** 정치자금·고향사랑기부금 중 세액공제로 돌린 금액 */
  gifted: { political: number; hometown: number };
  deductions: { basic: number; extra: number; extras: { elder: number; disabled: number; single: boolean; woman: boolean }; pension: number; yellowUmbrella: number; insurance: number; housing: number; card: number; total: number; people: number };
  base: number;
  rate: number;
  /** 세율에서 빼는 누진공제 */
  minus: number;
  tax: number;
  /** 산출세액 중 사업소득의 몫. 창업·중소기업 감면과 기장세액공제는 여기에만 된다 */
  ownTax: number;
  /** 세액감면. 고르지 않았거나 대상이 아니면 0원 */
  relief: { kind: ReliefKind; rate: number; amount: number } | null;
  /** 장부 대신 단순경비율이나 기준경비율로 신고할 때만. major는 기준경비율에서 따로 빼는 매입비용·임차료·급여다. */
  simple: (SimpleRate & { major: { goods: number; rent: number; payroll: number } }) | null;
  /** 장부를 쓰지 않은 가산세 */
  penalty: number;
  /** 신고 기한. 성실신고확인서를 내는 사업자는 한 달 길다. */
  due: string;
  credits: { wage: number; work: number; child: number; birth: number; marriage: number; political: number; hometown: number; pensionAccount: number; pensionRate: number; standard: number; efile: number; care: number; rent: number; careBase: number; rentBase: number; total: number };
  finalTax: number;
  /** 농어촌특별세. 조특법 제122조의3 공제액의 20% */
  ruralTax: number;
  prepaid: number;
  payable: number;
  /** 자료가 있는 달 */
  months: number[];
}

/** 기준경비율로 신고해도 따로 빼는 비용. 물건·연료·전기, 임차료, 급여만 되고 수수료·보험·통신·광고·밥값 같은 용역은 안 된다 (국세청 고시 제2024-31호 제2·3조). */
function majorCost(entry: Entry, { bizType, bizItem }: Book["profile"]): "goods" | "rent" | "payroll" | null {
  if (entry.account === "rent" || entry.account === "payroll") return entry.account;
  return ["goods", "supplies", "utility"].includes(entry.account) || (entry.account === "vehicle" && FUEL.test(entry.merchant)) ||
    (entry.account === "shipping" && /운수|운송|택배|화물/.test(bizType + bizItem)) ||
    (entry.account === "fee" && /외주|가공|하도급/.test(entry.merchant) && /제조|건설|공사/.test(bizType + bizItem)) ? "goods" : null;
}
const FUEL = /주유|충전|석유|에너지|오일|OIL|칼텍스/i;
const isDirectCost = (entry: Entry) => entry.direction === "purchase" && entry.use === "business";

/** 비용으로 들어가는 금액. 돌려받는 부가세는 비용이 아니다 (소득세법 제33조 제1항 제9호). */
export const costOf = (entry: Entry, book: Pick<Book, "answers" | "profile">) =>
  entry.manual && !entry.docIds.length && entry.direction === "purchase" && entry.evidence === "etc" ? 0 :
    book.profile.taxpayer === "general" && vatStatus(entry, book).ok ? entry.supply : entry.total;

/** 그해에 가게를 연 달수. 달력대로 세고 한 달이 안 되는 날은 한 달로 친다 (소득세법 제35조③1, 시행령 제85조②). */
export function openMonths({ openDate, closeDate }: Pick<Book["profile"], "openDate" | "closeDate">, year: number): number {
  const inside = (date: string | null) => date?.startsWith(`${year}-`) ? date : null;
  const from = inside(parseDate(openDate)) ?? `${year}-01-01`, to = inside(parseDate(closeDate ?? "")) ?? `${year}-12-31`;
  const part = (date: string, at: number) => Number(date.slice(at, at + 2));
  return Math.max(1, part(to, 5) - part(from, 5) + (part(to, 8) >= part(from, 8) ? 1 : 0));
}

/** 소득세법 제35조③: 중소기업 기본한도 + 특수관계인 거래가 없는 단일 사업장 매출 기준. */
function entertainCap(revenue: number, months: number) {
  const sales = Math.max(0, revenue);
  const variable = sales <= 10_000_000_000 ? Math.floor(sales * 30 / 10_000)
    : sales <= 50_000_000_000 ? 30_000_000 + Math.floor((sales - 10_000_000_000) * 20 / 10_000)
      : 110_000_000 + Math.floor((sales - 50_000_000_000) * 3 / 10_000);
  return 3_000_000 * months + variable;
}

/**
 * 성실사업자의 의료비·교육비·월세 세액공제 (조세특례제한법 제122조의3).
 * 의료비 문턱은 총급여 대신 사업소득금액의 3%이고, 월세 한도와 소득 기준은 종합소득금액으로 본다.
 */
function livingCredit(answers: Book["answers"], income: number, businessIncome: number, family: number, year: number) {
  const none = { care: 0, rent: 0, careBase: 0, rentBase: 0, review: [] as string[] };
  if (!answers.faithful || year > 2029) return none;
  const self = answers.medicalSelf ?? 0, others = answers.medicalFamily ?? 0;
  const floor = businessIncome * 3 / 100;
  const medical = Math.floor(Math.min(7_000_000, Math.max(0, others - floor)) + Math.max(0, self - Math.max(0, floor - others)));
  const seats = Math.max(1, family);
  const education = Math.min(answers.educationChild ?? 0, 3_000_000 * seats) + Math.min(answers.educationUniv ?? 0, 9_000_000 * seats);
  const paid = answers.rentPaid ?? 0;
  const rentBase = income > (year < 2024 ? 60_000_000 : 70_000_000) ? 0 : Math.min(paid, year < 2024 ? 7_500_000 : year < 2027 ? 10_000_000 : 14_000_000);
  const review: string[] = [];
  if (self || others || education || paid) review.push("성실사업자 요건은 2년 넘게 사업, 카드·현금영수증 가맹, 장부 신고, 사업용 계좌 3분의 2 이상 사용, 지난 3년 평균의 절반을 넘는 매출, 세금 체납 없음이에요. 나중에 소득을 20% 이상 줄여 신고한 것이 드러나면 공제를 돌려줘야 해요.");
  if (paid && !rentBase) review.push("종합소득금액이 7천만원을 넘어 월세 공제는 뺐어요.");
  if (rentBase) review.push("월세는 집이 없는 세대가 사는 집에 낸 것만 돼요. 전입 주소와 계약서를 확인해 주세요."
    + (income > 45_000_000 && year >= 2027 ? " 청년이면 공제율이 15%가 아니라 17%예요." : ""));
  if (others || education) review.push("가족 의료비는 700만원, 교육비는 한 명당 초중고 이하 300만원·대학생 900만원까지로 셈했어요. 본인 교육비는 한도가 없어요. 난임·미숙아 의료비는 20~30%라 따로 확인해 주세요.");
  return { care: Math.floor((medical + education) * 15 / 100), rent: Math.floor(rentBase * (income <= 45_000_000 ? 17 : 15) / 100), careBase: medical + education, rentBase, review };
}

type CostTrace = (e:Entry, major:string|null) => void;
export function calculateIncome(book: Book, year: number = book.period.year, onCost?: CostTrace): IncomeReturn {
  if (year !== book.period.year) {
    book = { ...book, pastVat: { ...book.pastVat }, pastAnswers: { ...book.pastAnswers } };
    selectPeriod(book, { year, half: 2 });
  }
  // 기타소득금액이 300만원을 넘거나 세금을 떼지 않았으면 꼭 합치고, 아니면 덜 내는 쪽을 고른다 (소득세법 제14조③8).
  const { otherIncome, otherTax } = book.answers;
  // 소득 합산·공제 선택 전의 장부 비용은 모든 후보가 공유하므로 한 번만 기록한다.
  if (!otherIncome) return bestIncome(book, year, false, onCost);
  const joined = bestIncome(book, year, true, onCost);
  if (otherIncome > OTHER_LIMIT || otherTax === 0) return joined;
  const apart = bestIncome(book, year, false);
  return joined.payable < apart.payable ? joined : apart;
}

/** 기타소득금액이 이보다 많으면 꼭 합쳐 신고한다 (소득세법 제14조③8) */
export const OTHER_LIMIT = 3_000_000;

function bestIncome(book: Book, year: number, withOther: boolean, onCost?: CostTrace): IncomeReturn {
  const plain = computeIncome(book, year, false, withOther, onCost);
  if (!book.answers.wageGross) return plain;
  // 특별소득공제(건강·고용보험, 주택자금)와 특별세액공제·월세를 받거나, 받지 않고 표준세액공제 13만원을 받는다 (소득세법 제59조의4⑨1).
  const insured = computeIncome(book, year, true, withOther);
  return insured.finalTax + insured.ruralTax <= plain.finalTax + plain.ruralTax ? insured : plain;
}

/** 간소화 자료의 국민연금·건강보험은 직장에서 낸 것까지 더한 금액이다. */
const fromBundle = (book: Book, key: "nationalPension" | "healthInsurance", year: number) =>
  book.docs.some(doc => doc.type === "year_end_bundle" && appliedOf(doc).some(a => a.key === key && a.year === year));

function computeIncome(book: Book, year: number, insured: boolean, withOther: boolean, onCost?: CostTrace): IncomeReturn {
  const entries = book.entries.filter((entry) => inYear(entry, year));
  const simplified = book.profile.taxpayer !== "general";
  const salesRevenue = entries
    .filter((entry) => entry.direction === "sale")
    .reduce((acc, entry) => acc + (simplified ? entry.total : entry.supply), 0);
  const gifts = giftIncome(book, year);
  const offered = (book.answers.simpleRate && simpleRateOffer(book, year)) || (book.answers.standardRate && standardRateOffer(book, year)) || null, simple = offered?.code ? offered : null;
  // 소득세법 제25조①, 시행령 제53조③2·④2: 장부면 건물값(토지 제외)을 넘는 보증금에만, 추계면 보증금 전부에 이자를 붙인다. 건물값을 몰라 최대 금액만 알린다.
  const halves = book.profile.taxpayer === "general" ? [1, 2] as const : [2] as const;
  const deemedRent = halves.reduce((n, half) => n + depositInterest(book, { year, half }).supply, 0);
  const revenue = salesRevenue + gifts.revenue + (simple ? deemedRent : 0);
  const expenses: Partial<Record<AccountCode, number>> = {};
  // 면세 몫으로 공제하지 못한 부가세는 비용이다 (소득세법 제33조①9 단서).
  const shares = ([1, 2] as const).map(half => ({ half, shared: sharedInput(book, { year, half }) }));
  const costWithVat = (entry: Entry) => {
    const shared = shares.find(({ half }) => inPeriod(entry, { year, half }))?.shared;
    return costOf(entry, book) + (shared?.has(entry) ? shared.cutOf(entry) : 0);
  };
  const given = { political: 0, hometown: 0 }, major = { goods: 0, rent: 0, payroll: 0 };
  for (const entry of entries.filter(isDirectCost)) {
    if (entry.account === "asset") continue;
    const cost = costWithVat(entry);
    expenses[entry.account] = (expenses[entry.account] ?? 0) + cost;
    const part = majorCost(entry, book.profile);
    onCost?.(entry,part);
    if (part) major[part] += cost;
    const kind = entry.account === "donation" && (entry.donation ?? donationKind(entry.merchant));
    if (kind) given[kind] += cost;
  }
  const equipment = depreciation(book, year, costWithVat, onCost);
  if (equipment.used) expenses.asset = equipment.used;
  // 공제받은 의제매입세액은 원재료 값에서 뺀다 (소득세법 시행령 제89조④).
  if (([1, 2] as const).some(half => exemptGoods(book, { year, half }).length)) {
    const credit = calculateVat(book, { year, half: 1 }).lines["46"]!.vat + calculateVat(book, { year, half: 2 }).lines["46"]!.vat;
    if (credit) expenses.goods = (expenses.goods ?? 0) - credit;
    major.goods -= credit;
  }
  // 소득세법 제33조①9. 예정부과액·계산상 납부액을 실제 납부로 간주하지 않는다.
  if (book.profile.taxpayer === "simplified" && book.answers.simpleVatPaid) {
    expenses.tax = (expenses.tax ?? 0) + book.answers.simpleVatPaid;
  }
  // 지역가입자 건강보험료도 사업자 본인의 필요경비다 (소득세법 시행령 제55조 제1항 제11호의3)
  const gross = book.answers.wageGross ?? 0, atWork = (key: "wagePension" | "wageHealth" | "wageEmployment" | "wageTax" | "wageCard" | "wageHousing" | "wageCredits") => gross ? book.answers[key] ?? 0 : 0;
  const ownHealth = Math.max(0, (book.answers.healthInsurance ?? 0) - (fromBundle(book, "healthInsurance", year) ? atWork("wageHealth") : 0));
  if (ownHealth) expenses.insurance = (expenses.insurance ?? 0) + ownHealth;
  const opened = openMonths(book.profile, year);
  const entertainOver = Math.max(0, (expenses.entertain ?? 0) - entertainCap(salesRevenue, opened));
  // 추계신고의 창업감면 배제(조특법 제128조①2)는 법률 제22152호 부칙 제33조①에 따라 2027년 개시 과세연도부터다.
  // 기한 후 신고에도 창업감면과 특별세액감면이 없다 (제128조②).
  const late = book.answers.lateFiling === true, chosen = late ? null : book.answers.relief;
  const answers = simple ? { ...book.answers, carriedLoss: null, faithful: null, relief: year >= 2027 && chosen === "startup" ? null : chosen } : { ...book.answers, relief: chosen };
  // 정치자금·고향사랑기부금은 10만원까지 세액공제하고 나머지만 비용이다 (조특법 제58·76조).
  const gifted = { political: Math.max(0, Math.min(100_000, given.political)), hometown: Math.max(0, Math.min(100_000, given.hometown)) };
  const credited = gifted.political + gifted.hometown;
  if (credited) expenses.donation = expenses.donation! - credited;
  const spent = Object.values(expenses).reduce((acc, value) => acc + value, 0) - entertainOver;
  // 한도는 기부금을 빼기 전 소득에서 이월결손금을 뺀 금액이고, 일반기부금은 거기서 30%까지다 (소득세법 제34조, 시행령 제81조④).
  const donated = Math.max(0, expenses.donation ?? 0);
  const special = Math.min(donated, Math.max(0, given.political + given.hometown - credited));
  const room = Math.max(0, revenue - (spent - donated) - (answers.carriedLoss ?? 0));
  const allowed = Math.min(special, room);
  const donationOver = donated - allowed - Math.min(donated - special, Math.floor((room - allowed) * 3 / 10));
  const expenseTotal = !simple ? spent - donationOver : simple.standard ? standardCost(simple, revenue, major.goods + major.rent + major.payroll, year) : simpleCost(simple, revenue);
  // 소득세법 제45조③: 장부로 신고할 때만 기한이 남은 손실을 먼저 뺀다.
  // 제45조①③: 남은 손실은 근로소득에서도 뺀다. 부동산임대업의 손실은 뺄 수 없다(②).
  const profit = revenue - expenseTotal, wageBefore = gross - wageDeduction(gross);
  const rental = letsProperty(book);
  const offset = rental ? 0 : Math.min(wageBefore, Math.max(0, -profit));
  const ownCarried = Math.min(Math.max(0, profit), answers.carriedLoss ?? 0);
  const wageCarried = rental ? 0 : Math.min(wageBefore - offset, (answers.carriedLoss ?? 0) - ownCarried);
  // 손실은 근로소득 다음에 기타소득에서 뺀다 (제45조①③).
  const otherBefore = withOther ? book.answers.otherIncome ?? 0 : 0;
  const otherOffset = rental ? 0 : Math.min(otherBefore, Math.max(0, -profit) - offset);
  const otherCarried = rental ? 0 : Math.min(otherBefore - otherOffset, (answers.carriedLoss ?? 0) - ownCarried - wageCarried);
  const carriedLoss = ownCarried + wageCarried + otherCarried;
  const businessIncome = Math.max(0, profit) - ownCarried, wageIncome = wageBefore - offset - wageCarried, otherLeft = otherBefore - otherOffset - otherCarried;
  const income = businessIncome + wageIncome + otherLeft;
  const share = income > 0 ? businessIncome / income : 1;

  const people = 1 + (answers.dependents ?? answers.children ?? 0);
  const basic = people * BASIC_DEDUCTION;
  // 소득세법 제51조①. 한부모와 부녀자는 겹치면 한부모만, 부녀자는 종합소득금액 3천만원까지.
  const single = answers.single === true && people > 1;
  const extras = { elder: Math.min(answers.elder ?? 0, people), disabled: Math.min(answers.disabled ?? 0, people),
    single, woman: !single && answers.woman === true && income <= 30_000_000 };
  const extra = extras.elder * 1_000_000 + extras.disabled * 2_000_000 + (single ? 1_000_000 : 0) + (extras.woman ? 500_000 : 0);
  const umbrellaPaid = Math.min(businessIncome, answers.yellowUmbrella ?? 0, yellowUmbrellaCap(businessIncome, year));
  const pensionPaid = fromBundle(book, "nationalPension", year) ? Math.max(answers.nationalPension ?? 0, atWork("wagePension")) : (answers.nationalPension ?? 0) + atWork("wagePension");
  // 소득세법 제52조①: 직장에서 낸 건강·고용보험료는 근로소득에서만 뺀다.
  const insurance = insured ? Math.min(wageIncome, atWork("wageHealth") + atWork("wageEmployment")) : 0;
  const housing = insured ? Math.min(wageIncome - insurance, atWork("wageHousing")) : 0;
  // 카드 공제는 표준세액공제와 함께 받는다. 모두 근로소득금액까지만이다 (조특법 제126조의2①).
  const card = Math.min(wageIncome - insurance - housing, atWork("wageCard"));
  const paidAtWork = insurance + housing + card;
  // 최저한세는 노란우산을 빼기 전 과세표준으로 센다. 국민연금이 다 들어갈 자리가 없으면 그 과세표준은 0원이다.
  const beforeUmbrella = Math.max(0, income - basic - extra - paidAtWork - pensionPaid);
  const yellowUmbrella = umbrellaWithinMinimum(beforeUmbrella, umbrellaPaid, share);
  // 소득세법 제51조의3③: 인적공제·조특법 소득공제 차감 후 남은 금액까지만 적용.
  const pension = Math.min(pensionPaid, Math.max(0, income - basic - extra - paidAtWork - yellowUmbrella));
  const duty = revenue > 0 ? bookkeepingDuty(book, year) : null;
  const certified = certifiedDuty(book, year);
  const review = [...(certified ? [certified.note] : []), ...(duty && duty.kind !== "simple" ? [duty.note] : []), ...gifts.review];
  if (gross && [answers.wageCard, answers.wageHousing, answers.wageCredits].every(value => value == null))
    review.push("직장에서 연말정산한 카드·주택자금·보험·의료비·교육비·월세 공제는 아직 안 뺐어요. 설정의 '직장 월급'에 적으면 세금이 줄어요.");
  if (atWork("wageCredits") && income > 45_000_000)
    review.push(`직장에서 월세 공제를 받았다면 확인해 주세요. 사업소득까지 합친 소득이 4,500만원을 넘으면 공제율이 17%가 아니라 15%${income > 70_000_000 ? "이고, 7천만원을 넘으면 받을 수 없어요" : "예요"}.`);
  if (gross && answers.wageTax == null) review.push("직장에서 낸 소득세를 몰라 빼지 않았어요. 원천징수영수증을 올리거나 설정에 결정세액을 적어 주세요.");
  const { otherIncome, otherTax } = book.answers;
  if (otherIncome && otherTax == null) review.push("강연료·원고료에서 뗀 소득세를 몰라요. 기타소득 원천징수영수증을 올리거나 설정에 적으면 덜 내는 쪽으로 셈해요.");
  else if (otherIncome && !withOther) review.push("강연료·원고료는 합치지 않는 편이 나아서 뺐어요. 소득이 300만원을 넘지 않으면 이미 뗀 세금으로 끝나요.");
  if (otherOffset) review.push(`사업 손실 ${otherOffset.toLocaleString("ko-KR")}원을 강연료·원고료에서 뺐어요.`);
  if (simple) review.push(`비용은 영수증 대신 업종코드 ${simple.code}의 ${simple.name} ${simple.standard || simple.base}%로 셈했어요.${year === RATE_YEAR ? "" : ` ${year}년 비율은 ${year + 1}년 3월 말에 나와서 ${RATE_YEAR}년 비율로 어림했어요.`}${simple.sure ? "" : simple.standard ? ` ${year - 1}년 매출이 커서 복식부기를 써야 하면 쓸 수 없어요.` : ` ${year - 1}년 매출이 ${simple.limit}보다 적었어야 쓸 수 있어요.`}`);
  if (simple?.standard) review.push("재료·물건값, 임차료, 급여는 증빙이 있는 것만 더 뺐어요. 급여는 세무서에 지급명세서를 낸 것만 되고, 재고가 남았다면 그만큼 줄여야 해요.");
  if (offset) review.push(`사업 손실 ${offset.toLocaleString("ko-KR")}원을 월급에서 뺐어요. 장부로 신고할 때만 되고, 남은 손실은 15년 동안 빠져요.`);
  else if (profit < 0) review.push("올해는 손실이라 사업소득을 0원으로 계산했어요. 다른 소득에서 빼고 남은 손실은 다음 해 설정의 '이월결손금'에 적으면 15년 동안 빠져요.");
  if (equipment.used && !simple) review.push("장비는 비품·차량 기준인 5년 정률법으로 나눠 넣었어요. 업종 전용 기계라면 내용연수를 확인해 주세요.");
  if (book.profile.closeDate?.startsWith(`${year}-`) && (equipment.used || equipment.left) && !simple)
    review.push("폐업일까지의 사업사용 월수만 감가상각에 반영했어요. 미상각 장비는 처분·개인전용 여부에 따라 소득세·부가세가 달라져 잔액 전부를 비용으로 넣지 않았어요.");
  if (equipment.afterClose && !simple) review.push(`폐업일 이후 취득 날짜가 적힌 장비 ${equipment.afterClose}건은 감가상각에서 뺐어요. 실제 취득·사업사용일과 수정 증빙을 확인해 주세요.`);
  if (equipment.property && !simple) review.push(`건물·토지 취득액 ${equipment.property.toLocaleString("ko-KR")}원은 비용에서 뺐어요. 건물은 감가상각비를 따로 확인해 주세요.`);
  if (donationOver && !simple) review.push(`한도를 넘은 기부금 ${donationOver.toLocaleString("ko-KR")}원은 비용에서 뺐어요. 일반기부금은 10년 동안 이월할 수 있어요.`);
  if (donated > special && !simple) review.push("기부금은 비종교단체 한도 30%로 셈했어요. 종교단체라면 10%예요.");
  if (answers.carriedLoss) review.push(`이월결손금은 아직 쓸 수 있는 금액을 적었다고 보고 올해 소득까지만 뺐어요. ${lossPeriods} 주거용이 아닌 부동산을 빌려주고 생긴 손실은 그 임대소득에서만 빠져요.`);
  if (!simple && (expenses.entertain ?? 0) > 1_000_000 * opened)
    review.push("거래처 접대비는 중소기업 한도로 셈했어요. 중소기업이 아니거나 가족·특수관계 회사에 판 매출이 많으면 한도가 줄어요. 카드·현금영수증·세금계산서로 낸 것인지 봐 주세요.");
  if (simple && deemedRent) review.push(`경비율로 신고하면 보증금 이자도 매출이라 ${deemedRent.toLocaleString("ko-KR")}원을 더했어요.`);
  else if (deemedRent) review.push(`보증금 이자는 소득세에도 더할 수 있어요. 보증금이 건물값(땅값 빼고)보다 크면 넘는 만큼에 연 이자를 곱해 더하고, 경비율로 신고하면 ${deemedRent.toLocaleString("ko-KR")}원을 모두 더해요. 여기에는 넣지 않았어요.`);
  if (yellowUmbrella && rental)
    review.push("부동산 임대소득이 있으면 노란우산 공제가 줄어들 수 있어요. 가입한 때에 따라 셈이 달라서 여기서는 줄이지 않았어요.");
  // 신고서의 소득공제 합계는 각 줄을 더한 값이다. 소득보다 커도 자르지 않고 과세표준만 0원이 된다.
  const deductionTotal = basic + extra + paidAtWork + pension + yellowUmbrella;
  const base = Math.max(0, income - deductionTotal);
  const { rate, minus } = bracketOf(base);
  const tax = incomeTaxOn(base);

  const pensionRate = income <= 45_000_000 ? 0.15 : 0.12;
  // 근로소득세액공제는 산출세액 중 근로소득의 몫으로 셈한다 (소득세법 제59조①).
  const wageShare = wageIncome ? Number(BigInt(tax) * BigInt(wageIncome) / BigInt(income)) : 0;
  // 세액감면과 가산세는 사업소득의 몫으로만 셈한다.
  const otherShare = otherLeft ? Number(BigInt(tax) * BigInt(otherLeft) / BigInt(income)) : 0, ownTax = tax - wageShare - otherShare;
  // 세액감면이 세액공제보다 먼저다 (소득세법 제60조①). 전액 감면이 아니면 최저한세 아래로 못 내린다 (조특법 제132조②4).
  // 근로·기타소득의 산출세액은 사업분의 감면 여유가 아니다. 부동산임대 특례의
  // 적용 여부는 자료를 더 확인해야 하므로 이 변경에서는 기존 임대 경로와 구분한다.
  const priorTax = incomeTaxOn(beforeUmbrella);
  const minimumRoom = rental ? Math.max(0, tax - minimumTax(priorTax, share)) : businessMinimumRoom(priorTax, tax, businessIncome, income);
  const offer = answers.relief ? reliefOffer(book.profile, answers.relief, year, revenue) : null;
  const wanted = offer ? Math.min(Math.floor(ownTax * Math.round(offer.rate * 100) / 100), reliefCap(offer.kind, book.profile.openDate)) : 0;
  const reliefAmount = offer && offer.rate < 1 ? Math.min(wanted, minimumRoom) : wanted;
  const relief = offer ? { kind: offer.kind, rate: offer.rate, amount: reliefAmount } : null;
  if (offer && !offer.sure) review.push(book.profile.openDate.startsWith("2027") && regionOf(book.profile.address ?? "").sure
    ? "2027년에 창업하면 지방은 지역에 따라 감면 비율이 더 높아요. 지역 기준이 나오기 전이라 낮은 비율로 셈했어요."
    : "창업 감면 비율은 동네에 따라 달라요. 과밀억제권역으로 보고 낮은 비율로 셈했으니, 아니라면 더 받을 수 있어요.");
  if (reliefAmount < wanted) review.push(`세액감면 ${wanted.toLocaleString("ko-KR")}원${reliefAmount ? ` 중 ${reliefAmount.toLocaleString("ko-KR")}원만 넣었어요` : "은 넣지 못했어요"}. 감면을 받아도 원래 세금의 35%(3천만원이 넘는 부분은 45%)는 내야 해요.`);
  let left = tax - reliefAmount;
  const take = (amount: number) => {
    const used = Math.max(0, Math.min(left, Math.floor(amount)));
    left -= used;
    return used;
  };
  const wage = wageShare ? take(wageCredit(wageShare, gross)) : 0;
  const child = take(childCredit(Math.min(answers.children ?? 0, people - 1), year));
  // 출산·입양(소득세법 제59조의2③)과 혼인(조특법 제92조)은 종합소득이 있으면 사업자도 받는다.
  const birth = take(birthCredit(answers.newborn ?? 0, year));
  const claimed = answers.married === true && year >= 2024 && year <= 2026;
  const taken = claimed && [2024, 2025, 2026].find(y => y !== year && book.pastAnswers?.[y]?.married);
  if (taken) review.push(`혼인공제를 아직 안 넣었어요. ${taken}년에도 받는 것으로 골랐어요. 혼인신고한 해에만 남겨 주세요.`);
  const marriage = take(claimed && !taken ? 500_000 : 0);
  // 보험·의료비·교육비·월세 공제는 산출세액 중 근로소득의 몫까지만이다 (소득세법 제61조①). 기부금도 그 안에서만 셈했다.
  const work = insured ? take(Math.min(wageShare, atWork("wageCredits"))) : 0;
  const political = take(gifted.political * 100 / 110);
  const hometown = take(gifted.hometown * 100 / 110);
  // 조특법 제122조의3과 전자신고 공제(제104조의8)는 최저한세 아래로 못 내린다. 넘으면 조문이 앞선 전자신고부터 빠진다.
  const limitedRoom = minimumRoom - (offer && offer.rate < 1 ? reliefAmount : 0);
  const filing = answers.selfFiling === false || late ? 0 : incomeFilingCredit(year);
  const pensionWanted = Math.floor(pensionCreditBase(answers.pensionSavings ?? 0, answers.retirementPension ?? 0) * Math.round(pensionRate * 100) / 100);
  const living = livingCredit(answers, income, businessIncome + ownCarried, people - 1, year);
  const finish = (takeCare: boolean, takeRent: boolean) => {
    let rest = left, room = limitedRoom;
    const use = (value: number, limited = false) => {
      const used = Math.max(0, Math.min(rest, limited ? room : rest, value));
      rest -= used;
      if (limited) room -= used;
      return used;
    };
    const care = takeCare ? use(living.care, true) : 0;
    const rent = takeRent ? use(living.rent, true) : 0;
    // 소득세법 제59조의4⑨2: 성실사업자는 12만원, 위 공제를 신청하면 표준세액공제는 없다.
    const standard = takeCare || takeRent || insurance + housing + work ? 0 : use(gross ? 130_000 : answers.faithful ? 120_000 : 70_000);
    const efile = use(filing, true);
    // 소득세법 제61조③: 전체 공제 초과액만큼 연금계좌 공제를 받지 않은 것으로 본다.
    const pensionAccount = use(pensionWanted);
    // 농어촌특별세법 제5조①1. 제122조의3은 같은 법 시행령 제4조의 비과세 목록에 없다.
    const ruralTax = Math.floor((care + rent) * 20 / 100);
    return { care, rent, standard, efile, pensionAccount, ruralTax, owed: rest + ruralTax };
  };
  // 농어촌특별세가 붙어 둘 다 받는 것보다 하나만 받는 편이 나을 때가 있다.
  const { care, rent, standard, efile, pensionAccount, ruralTax } = ([[true, true], [true, false], [false, true]] as const)
    .filter(([a, b]) => (!a || living.care > 0) && (!b || living.rent > 0))
    .map(([a, b]) => finish(a, b))
    .reduce((best, way) => way.owed < best.owed ? way : best, finish(false, false));
  if (answers.faithful) review.push(...living.review, care + rent
    ? `월세·의료비·교육비 공제 ${(care + rent).toLocaleString("ko-KR")}원에는 농어촌특별세 20%(${ruralTax.toLocaleString("ko-KR")}원)가 붙어요. 그래도 표준세액공제보다 유리해서 골랐어요.`
    : gross ? "월세·의료비·교육비는 받지 않는 편이 나아요." : "성실사업자 표준세액공제 12만원을 적용했어요.");
  const credits = { wage, work, child, birth, marriage, political, hometown, pensionAccount, pensionRate, standard, efile, care, rent, careBase: living.careBase, rentBase: living.rentBase,
    total: wage + work + child + birth + marriage + political + hometown + pensionAccount + standard + efile + care + rent };
  const finalTax = tax - reliefAmount - credits.total;
  if (yellowUmbrella < umbrellaPaid && finalTax > 0) review.push(umbrellaNote(umbrellaPaid, yellowUmbrella));
  const pensionLeft = pensionNote((answers.pensionSavings ?? 0) + (answers.retirementPension ?? 0), pensionAccount, pensionRate);
  if (pensionLeft) review.push(pensionLeft);
  // 소득세법 제81조의5: 산출세액 중 장부를 쓰지 않은 소득의 몫에 20%
  const penalty = simple?.penalty ? Math.floor(ownTax * 20 / 100) : 0;
  const prepaid = (answers.incomePrepaid ?? 0) + atWork("wageTax") + (withOther ? answers.otherTax ?? 0 : 0);
  return {
    year,
    review,
    revenue,
    gifts,
    expenses,
    expenseTotal,
    entertainOver,
    donationOver,
    assets: equipment.left,
    income,
    businessIncome,
    wage: { gross, income: wageBefore, offset, tax: atWork("wageTax") },
    other: { income: book.answers.otherIncome ?? 0, offset: otherOffset, tax: book.answers.otherTax ?? 0, joined: withOther },
    loss: Math.max(0, -profit) - offset - otherOffset,
    carriedLoss,
    gifted,
    deductions: { basic, extra, extras, pension, yellowUmbrella, insurance, housing, card, total: deductionTotal, people },
    base,
    rate,
    minus,
    tax,
    ownTax,
    due: incomeDue(year, certified?.sure),
    relief,
    simple: simple && { ...simple, major },
    penalty,
    credits,
    finalTax,
    ruralTax,
    prepaid,
    payable: finalTax + ruralTax + penalty - prepaid,
    months: [...new Set(entries.map((entry) => Number(entry.date.slice(5, 7))))].sort((a, b) => a - b),
  };
}

/** 두 날짜 사이 남은 날 */
export function daysUntil(date: string, today: string): number {
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

export const vatDue = (period: Period) => periodRange(period).due;
/** 단순경비율 표의 귀속연도 */
export const RATE_YEAR = 2025;
export const incomeDue = (year: number, certified = false) => filingDay(`${year + 1}-${certified ? "06-30" : "05-31"}`);
