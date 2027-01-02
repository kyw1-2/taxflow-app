import { bookkeepingDuty, simpleRateOffer, standardRateOffer } from "./bookkeeping";
import { RELIEF_LABEL } from "./relief";
import { childCutoff } from "./rates";
import { ACCOUNTS } from "./accounts";
import { annualEvidence, annualRange, filingRange, exemptStatus, simpleOther, simpleVat } from "./annual";
import { inPeriod, inYear } from "./ledger";
import { needsCheck } from "./sales";
import type { Book, Entry } from "./model";
import { giftDecision } from "./gift";
import { appliedOf, afterClosing, filingDay, closedBefore, periodLabel, periodRange } from "./model";
import { POSTNATAL_CAP } from "./rates";
import { type PersonalBook, RATE_NOTICE, type SettledRefund, bundleIndex, calculatePersonal, itemStatus, personalQuestions, settledRefund } from "./personal";
import { won } from "./parse";
import { calculateIncome, calculateVat, sumEntries as sum, sumAmounts, incomeDue, vatClosingConflict, vatStatus } from "./tax";

export type FormId =
  | "vat"
  | "vat-simple" | "exempt-status" | "exempt-sales" | "exempt-purchases"
  | "card-slips"
  | "sales-invoices"
  | "purchase-invoices"
  | "ledger"
  | "income"
  | "deduction"
  | "income-simple";

export interface FormLine {
  no: string;
  label: string;
  /** 금액 칸 */
  amount?: number;
  /** 세액 칸 */
  tax?: number;
  text?: string;
  strong?: boolean;
}

export interface Missing {
  key: string;
  label: string;
  /** profile·person: 글로 적는 칸, question: 한 번 누르면 되는 질문, answer: 금액 */
  kind: "profile" | "person" | "review" | "answer" | "upload";
  /** 없으면 없다고 누를 수 있는 것 */
  optional?: boolean;
}

export interface FormView {
  id: FormId;
  estimateOnly?: boolean;
  title: string;
  official: string;
  /** 어디에 내는지 */
  where: string;
  due: string;
  /** 회사 연말정산이 끝나 근로자가 홈택스에서 직접 고치는 때 */
  settled?: SettledRefund["stage"];
  result: { label: string; amount: number } | null;
  lines: FormLine[];
  missing: Missing[];
  /** 따로 확인해야 하는 것 */
  notes: string[];
}

const keep = (lines: FormLine[]) =>
  lines.filter((line) => line.strong || line.text || (line.amount ?? 0) !== 0 || (line.tax ?? 0) !== 0);

const partyKey = (entry: Entry) => entry.merchantNo?.replace(/[\s-]/g, "") || entry.merchant;
export const sumParties = (parties: InvoiceParty[]) => ({ places: parties.length, ...sumAmounts(parties) });

export interface InvoiceParty {
  no: string;
  name: string;
  count: number;
  supply: number;
  vat: number;
}
export interface InvoiceSummary {
  electronic: InvoiceParty[];
  paper: InvoiceParty[];
  unknown?: InvoiceParty[];
}

/** 면세 계산서는 세금계산서합계표가 아니라 제21호서식 (89)·(90)에 적는다. */
export function exemptInvoices(book: Book, trace?: Map<string,Entry[]>) {
  const totals = { sale: 0, purchase: 0 };
  for (const entry of book.entries) {
    if (entry.evidence !== "invoice" || !inScope(entry, book) || entry.use === "personal") continue;
    totals[entry.direction] += entry.supply;
    if (trace) {
      const no = entry.direction === "sale" ? "89" : "90";
      if (!trace.has(no)) trace.set(no,[]);
      trace.get(no)!.push(entry);
    }
  }
  return totals;
}

export const inScope = (e: Entry, b: Book) => !afterClosing(e, b) && (b.profile.taxpayer === "general" ? inPeriod(e, b.period) : inYear(e, b.period.year));

/** 과세기간이 끝난 다음 달 11일까지 전송해야 합계표의 전자분이다 (부가가치세법 제54조②). 면세 계산서 합계표도 같은 날로 나눈다. */
export function sentLate(entry: Entry, book: Book): boolean {
  if (!entry.electronic || !entry.sentOn) return false;
  const first = book.profile.taxpayer === "general" && entry.date.slice(5, 7) <= "06";
  const year = Number(entry.date.slice(0, 4));
  return entry.sentOn > filingDay(first ? `${year}-07-11` : `${year + 1}-01-11`);
}

/** 거래처별 세금계산서 합계 (별지 제38·39호) */
export function groupInvoices(book: Book, direction: Entry["direction"], kind: "invoice" | "tax_invoice" = "tax_invoice", trace?: Map<InvoiceParty,Entry[]>): InvoiceSummary {
  const collect = (electronic: boolean | undefined): InvoiceParty[] => {
    const map = new Map<string, InvoiceParty>();
    for (const entry of book.entries) {
      if (entry.direction !== direction || annualEvidence(entry, book) !== kind || !inScope(entry, book)) continue;
      if (entry.use === "personal") continue;
      const general = book.profile.taxpayer === "general";
      if (!general && entry.use === "ask") continue;
      const online = sentLate(entry, book) ? false : general ? entry.electronic !== false : entry.electronic;
      if (online !== electronic) continue;
      const key = partyKey(entry);
      const party = map.get(key) ?? { no: entry.merchantNo ?? "", name: entry.merchant, count: 0, supply: 0, vat: 0 };
      party.count += 1;
      party.supply += entry.supply;
      party.vat += entry.vat;
      map.set(key, party);
      if (trace) {
        if (!trace.has(party)) trace.set(party,[]);
        trace.get(party)!.push(entry);
      }
    }
    return [...map.values()].sort((a, b) => b.supply - a.supply);
  };
  return { electronic: collect(true), paper: collect(false), ...(book.profile.taxpayer === "general" ? {} : { unknown: collect(undefined) }) };
}

export interface SlipSum {
  count: number;
  supply: number;
  vat: number;
}
export interface SlipDetail extends SlipSum {
  cardNo: string;
  no: string;
  name: string;
}
export interface CardSlips {
  cash: SlipSum;
  registered: SlipSum;
  other: SlipSum;
  /** 홈택스에 등록하지 않은 카드는 가맹점별로 적어야 한다. */
  details: SlipDetail[];
  total: SlipSum;
}

/** 신용카드매출전표등 수령명세서(별지 제16호) */
export function cardSlips(book: Book, trace?: Map<string,Entry[]>): CardSlips {
  // 의제매입을 받는 면세 재료도 이 명세서가 증명서류다(시행령 제84조⑤).
  const materials = new Set(book.profile.taxpayer === "general" ? calculateVat(book).deemed?.slips : []);
  const rows = book.entries.filter(
    (entry) => (entry.evidence === "card" || entry.evidence === "cash_receipt") && inScope(entry, book) && (materials.has(entry) || vatStatus(entry, book).ok),
  );
  const other = rows.filter((entry) => entry.evidence === "card" && !entry.registered);
  const cash = rows.filter(e => e.evidence === "cash_receipt");
  const registered = rows.filter(e => e.evidence === "card" && e.registered);
  trace?.set("4", rows).set("5", cash).set("7", registered).set("8", other);
  const groups = new Map<string, SlipDetail>();
  for (const entry of other) {
    const cardNo = entry.cardNo ?? "";
    const key = [cardNo.replace(/[\s-]/g, ""), partyKey(entry)].join("|");
    const detail = groups.get(key) ?? { cardNo, no: entry.merchantNo ?? "", name: entry.merchant, count: 0, supply: 0, vat: 0 };
    detail.count += 1;
    detail.supply += entry.supply;
    detail.vat += entry.vat;
    groups.set(key, detail);
  }
  return {
    cash: sum(cash),
    registered: sum(registered),
    other: sum(other),
    details: [...groups.values()].sort((a, b) => b.supply - a.supply),
    total: sum(rows),
  };
}

/** 총수입금액 및 필요경비명세서의 줄 이름 → 금액 */
export function ledgerLines(book: Book, income = calculateIncome(book)): { revenue: number; rows: { label: string; amount: number }[]; total: number; goods: number } {
  const sums = new Map<string, number>();
  for (const [code, amount] of Object.entries(income.expenses)) {
    const { line } = ACCOUNTS[code as keyof typeof ACCOUNTS];
    sums.set(line, (sums.get(line) ?? 0) + amount);
  }
  const order = [
    "당기 상품매입액", "급료", "제세공과금", "임차료", "지급이자", "기업업무추진비", "기부금", "감가상각비", "차량유지비",
    "지급수수료", "소모품비", "복리후생비", "운반비", "광고선전비", "여비교통비", "기타",
  ];
  const rows = order.map((label) => ({ label, amount: sums.get(label) ?? 0 }));
  return { revenue: income.revenue, rows, total: rows.reduce((acc, row) => acc + row.amount, 0), goods: rows[0]!.amount };
}

const PROFILE_LABEL = { bizNo: "사업자등록번호", name: "상호", owner: "대표자 이름", address: "사업장 주소", bizType: "업태", bizItem: "종목" } as const;

function annualForm(book: Book, missing: Missing[]): FormView {
  const { due } = annualRange(book);
  const year = book.period.year;
  if (book.profile.taxpayer === "exempt") {
    const s = exemptStatus(book);
    const hold = s.hold;
    return {
      id: "exempt-status", title: "사업장현황신고서", official: "소득세법 시행규칙 별지 제19호서식",
      where: "홈택스 사업장현황신고", due, missing, estimateOnly: hold,
      result: hold ? null : { label: "수입금액", amount: s.total },
      lines: hold ? [] : keep([
        { no: "①", label: "수입금액", amount: s.total, strong: true },
        { no: "②", label: "계산서 발급분", amount: s.invoice },
        { no: "②", label: "신용카드", amount: s.card },
        { no: "②", label: "현금영수증", amount: s.cash },
        { no: "②", label: "기타 매출", amount: s.other },
        { no: "③", label: "매입 전자계산서", amount: s.electronic },
        { no: "③", label: "그 외 매입 계산서", amount: s.paper },
        { no: "③", label: "매입 전자세금계산서", amount: s.taxElectronic },
        { no: "③", label: "그 외 매입 세금계산서", amount: s.taxPaper },
        { no: "③", label: "카드·현금영수증 매입", amount: s.slips },
        { no: "③", label: "적격증명 수취 합계", amount: s.proof, strong: true },
      ]),
      notes: [...s.review, "주민등록번호·공동사업 여부는 직접 확인해 주세요. 업종별 검토표의 시설·종업원·기본경비는 자료가 없으면 비워 둬요.",
        "공동사업자는 뒷면 분배 내역도 작성하세요. 여러 업종이면 수입을 나눠 적으세요."],
    };
  }
  const v = simpleVat(book);
  const dueTax = v.payable;
  // 별지 제44호 (5)~(9): 부가가치율 15·20·25·30%는 (5)~(8), 40%는 (9). 업종명세는 38부터 5줄씩이다.
  const percent = Number(v.rate);
  const row = percent === 40 ? 9 : percent / 5 + 2;
  const base = 38 + (row - 5) * 5;
  if (book.answers.vatPrepaid == null || (v.notice && dueTax === null)) missing.push({ kind: "answer", key: "vatPrepaid",
    label: v.exempt && v.notice ? "7월에 실제 납부한 금액" : year + "년 7월 예정부과 또는 예정신고 세액", optional: true });
  if (!book.profile.openDate) missing.push({ kind: "profile", key: "openDate", label: "개업일" });
  if (!book.profile.industryCode) missing.push({ kind: "profile", key: "industryCode", label: "업종코드" });
  return {
    id: "vat-simple", title: "간이과세자 부가가치세 신고서", official: "부가가치세법 시행규칙 별지 제44호서식",
    where: "홈택스 부가가치세 정기신고", due, missing, estimateOnly: dueTax === null,
    result: dueTax === null ? null : { label: dueTax < 0 ? "돌려받을 부가세" : v.exempt && !v.late.vat ? "납부의무 면제" : "낼 부가세", amount: Math.abs(dueTax) },
    lines: dueTax === null ? [] : keep([
      { no: String(row), label: "공급대가 × " + v.rate + "% × 10%", amount: v.total, tax: v.output },
      { no: "13", label: "과세표준과 매출세액", amount: v.total, tax: v.output, strong: true },
      { no: "15", label: "매입 세금계산서·전표 수취 공제", amount: v.purchases, tax: v.purchaseCredit },
      { no: "19", label: "전자신고 공제", tax: v.filingCredit },
      { no: "20", label: "전자세금계산서 발급 공제", tax: v.invoiceCredit },
      { no: "22", label: "카드·현금영수증 발행 공제", amount: v.issued, tax: v.issueCredit },
      { no: "24", label: "공제 합계", tax: v.credits, strong: true },
      { no: "26", label: "예정부과 또는 예정신고", tax: v.prepaid },
      { no: "28", label: "늦은 세금계산서 가산세", amount: v.late.supply, tax: v.late.vat },
      { no: "29", label: v.exempt ? "납부의무 면제 적용 후" : "차감 납부할 세액", tax: dueTax, strong: true },
      { no: "37", label: "면세 수입금액", amount: v.exemptSales },
      { no: String(base), label: "세금계산서 발급", amount: v.invoice },
      { no: String(base + 2), label: "카드·현금영수증 발행", amount: v.slips },
      { no: String(base + 3), label: "기타 매출", amount: simpleOther(v) },
      { no: String(base + 4), label: "업종별 합계", amount: v.total },
    ]),
    notes: [...v.review, ...v.notes, "개업·휴폐업·과세 유형 전환이 있다면 신고기간을 확인하세요. 음식·숙박·서비스업 등은 별도 명세서가 필요할 수 있어요."],
  };
}

export function businessForms(book: Book): FormView[] {
  const vat = calculateVat(book);
  const income = calculateIncome(book);
  const { profile } = book;
  const year = book.period.year;
  const at = (no: string) => vat.lines[no]!;
  const identity: Missing[] = (Object.keys(PROFILE_LABEL) as (keyof typeof PROFILE_LABEL)[])
    .filter((key) => !profile[key])
    .map((key) => ({ key, label: PROFILE_LABEL[key], kind: "profile" as const }));
  const asks = book.entries.filter((entry) => entry.use === "ask" && inScope(entry, book)).length;
  const review: Missing[] = asks ? [{ key: "review", label: `이번 신고 기간에 업무용인지 고를 지출 ${asks}건`, kind: "review" }] : [];
  const sales = vat.gifts.count > 0 || book.entries.some((entry) => entry.direction === "sale" && inScope(entry, book));
  const noSales: Missing[] = sales ? [] : [{ key: "sales", label: "매출 자료(카드 매출, 세금계산서)", kind: "upload" }];
  const forms: FormView[] = [];

  const annual = profile.taxpayer !== "general";
  const range = filingRange(book);
  const shut = closedBefore(book, range.start) || range.start > range.end;
  const closingConflict = vatClosingConflict(book);
  if (annual && !shut) {
    const need = profile.taxpayer === "exempt" && !sales ? [{ key: "sales", label: "매출 자료(카드 매출, 계산서)", kind: "upload" as const }] : noSales;
    forms.push(annualForm(book, [...identity, ...need, ...review]));
  }
  if (profile.taxpayer === "general" && !shut) {
    const half = periodRange(book.period);
    const span = range.start === half.start && range.end === half.end
      ? (book.period.half === 1 ? "1~6월" : "7~12월") : `${range.start}~${range.end}`;
    const exempt = exemptInvoices(book);
    forms.push({
      id: "vat",
      title: "부가가치세 신고서",
      official: "부가가치세법 시행규칙 별지 제21호서식",
      where: "홈택스 → 세금신고 → 부가가치세 → 정기신고(확정)",
      due: range.due,
      ...(closingConflict ? { estimateOnly: true } : {}),
      result: closingConflict ? null : { label: vat.payable >= 0 ? "낼 부가세" : "돌려받을 부가세", amount: Math.abs(vat.payable) },
      lines: closingConflict ? [] : keep([
        { no: "1", label: "세금계산서로 판 돈", amount: at("1").supply, tax: at("1").vat },
        { no: "3", label: "카드·현금영수증으로 판 돈", amount: at("3").supply, tax: at("3").vat },
        { no: "4", label: vat.gifts.count ? "기타 매출 (재고 사용·증여 포함)" : "그 밖에 판 돈", amount: at("4").supply, tax: at("4").vat },
        { no: "5", label: "영세율 세금계산서", amount: at("5").supply, tax: 0 },
        { no: "9", label: "판 돈 합계", amount: at("9").supply, tax: at("9").vat, strong: true },
        { no: "10", label: "세금계산서로 산 것", amount: at("10").supply, tax: at("10").vat },
        { no: "12", label: "세금계산서로 산 장비", amount: at("12").supply, tax: at("12").vat },
        { no: "15", label: vat.deemed ? "카드·현금영수증으로 산 것과 의제매입" : "카드·현금영수증으로 산 것", amount: at("15").supply, tax: at("15").vat },
        { no: "16", label: "공제 전 매입 합계", amount: at("16").supply, tax: at("16").vat, strong: true },
        { no: "17", label: "공제 못 받는 것", amount: at("17").supply, tax: at("17").vat },
        { no: "18", label: "공제받는 매입 합계", amount: at("18").supply, tax: at("18").vat, strong: true },
        { no: "다", label: "매출세액에서 매입세액을 뺀 금액", tax: at("net").vat },
        { no: "19", label: at("58").vat ? "전자신고와 전자세금계산서 발급 공제" : "전자신고 공제", tax: at("19").vat },
        { no: "20", label: "카드 매출 공제", amount: at("20").supply, tax: at("20").vat },
        { no: "21", label: "경감·공제 합계", tax: at("21").vat },
        { no: "24", label: "이미 낸 예정고지", tax: at("24").vat },
        ...(at("29").vat ? [{ no: "29", label: "늦은 세금계산서 가산세", tax: at("29").vat }] : []),
        { no: "30", label: vat.payable >= 0 ? "낼 세금" : "돌려받을 세금", tax: vat.payable, strong: true },
        ...["44", "45", "46", "52", "53", ...(at("54").vat ? ["54"] : []), "56", "57", ...(at("58").vat ? ["58"] : []), "63"].map(no => ({ no,
          label: { 44: "카드 등 일반 매입", 45: "카드 등 장비 매입", 46: "의제매입세액(면세로 산 재료)", 52: "그 밖의 공제매입 합계", 53: "공제받지 못할 매입", 54: "함께 쓴 비용 중 면세 몫", 56: "공제받지 못할 매입 합계",
            57: "전자신고 공제 명세", 58: "전자세금계산서 발급 공제", 63: "그 밖의 공제 합계" }[no]!,
          amount: Number(no) < 57 ? at(no).supply : undefined, tax: at(no).vat })),
        { no: "85", label: "면세 수입금액", amount: vat.exemptSales },
        { no: "89", label: "면세 계산서 발급액", amount: exempt.sale },
        { no: "90", label: "면세 계산서 수취액", amount: exempt.purchase },
      ]),
      missing: [...identity, ...noSales, ...review, ...(book.answers.vatPrepaid === null ? [{ key: "vatPrepaid", label: `${year}년 ${book.period.half === 1 ? 4 : 10}월에 고지서로 낸 부가세`, kind: "answer" as const, optional: true }] : [])],
      notes: [`${periodLabel(book.period)} (${span}) 확정신고예요.${at("57").vat ? ` 신고일을 ${Number(vat.filingDate.slice(5, 7))}월 ${Number(vat.filingDate.slice(8))}일로 보고 전자신고 공제를 넣었어요.` : ""}`,
        ...(vat.gifts.count ? [`(4)에는 직접 쓰거나 남에게 준 재고의 시가 ${won(vat.gifts.supply)}과 부가세 ${won(vat.gifts.vat)}이 들어 있어요. (부가가치세법 제10조·제29조)`] : []),
        ...(vat.deemed ? [`의제매입은 재료 ${won(vat.deemed.amount)}과 한도 ${won(vat.deemed.limit)}(과세표준의 ${vat.deemed.percent}%) 중 적은 금액에 ${vat.deemed.up}/${100 + vat.deemed.up}로 셈했어요. 의제매입세액 공제신고서도 함께 내야 하고, 신고 파일에는 들어 있어요.`] : []),
        ...(vat.shared ? ["'공제받지 못할 매입세액 명세서'의 공통매입세액 안분 계산(⑩~⑭)도 함께 내야 하고, 신고 파일에는 들어 있어요."] : []),
        ...vat.notes,
        ...(at("58").vat ? ["전자세금계산서 발급세액공제신고서도 함께 내야 하고, 신고 파일에는 들어 있어요."] : []),
        ...vat.review.map(reason => `검토 필요: ${reason}`)],
    });

  }
  if (!shut && !closingConflict) {
    const slips = cardSlips(book);
    if (slips.total.count > 0) {
      forms.push({
        id: "card-slips",
        title: "카드·현금영수증 수령명세서",
        official: "부가가치세법 시행규칙 별지 제16호서식(1)",
        where: "부가가치세 신고서와 함께 제출",
        due: range.due,
        result: { label: annual ? "매입 전표의 부가세" : "돌려받는 부가세", amount: slips.total.vat },
        lines: keep([
          { no: "5", label: `현금영수증 ${slips.cash.count}건`, amount: slips.cash.supply, tax: slips.cash.vat },
          { no: "7", label: `홈택스 등록 카드 ${slips.registered.count}건`, amount: slips.registered.supply, tax: slips.registered.vat },
          { no: "8", label: `그 밖의 카드 ${slips.other.count}건`, amount: slips.other.supply, tax: slips.other.vat },
          { no: "4", label: `합계 ${slips.total.count}건`, amount: slips.total.supply, tax: slips.total.vat, strong: true },
        ]),
        missing: identity,
        notes: slips.details.length ? ["등록하지 않은 카드는 카드번호를 직접 적어야 해요. 영수증에는 번호가 가려져 있어요."] : [],
      });
    }
    for (const [direction, id, title, official] of [
      ["sale", "exempt-sales", "매출처별 계산서합계표", "소득세법 시행규칙 별지 제29호서식(1)"],
      ["purchase", "exempt-purchases", "매입처별 계산서합계표", "소득세법 시행규칙 별지 제29호서식(2)"],
      ["sale", "sales-invoices", "매출처별 세금계산서합계표", "부가가치세법 시행규칙 별지 제38호서식(1)"],
      ["purchase", "purchase-invoices", "매입처별 세금계산서합계표", "부가가치세법 시행규칙 별지 제39호서식(1)"],
    ] as const) {
      const plain = id === "exempt-sales" || id === "exempt-purchases";
      if (plain && profile.taxpayer !== "exempt" || id === "sales-invoices" && profile.taxpayer === "exempt") continue;
      const { electronic, paper, unknown = [] } = groupInvoices(book, direction, plain ? "invoice" : "tax_invoice");
      const total = [...electronic, ...paper, ...unknown];
      if (!total.length) continue;
      const totals = sumParties(total);
      const tardy = book.entries.filter(e => e.direction === direction && e.use !== "personal" && inScope(e, book) && annualEvidence(e, book) === (plain ? "invoice" : "tax_invoice") && sentLate(e, book)).length;
      forms.push({
        id, title, official,
        where: profile.taxpayer === "exempt" ? "사업장현황신고서와 함께 제출" : "부가가치세 신고서와 함께 제출",
        due: range.due,
        result: { label: "공급가액 합계", amount: totals.supply },
        lines: [
          ...unknown.map(party => ({ no: "미확인", label: party.name + " " + party.count + "장", amount: party.supply, tax: party.vat })),
          ...electronic.map(party => ({ no: "전자", label: `${party.name} ${party.count}장`, amount: party.supply, tax: party.vat })),
          ...paper.map((party, index) => ({ no: String(index + 1), label: `${party.name} ${party.count}장`, amount: party.supply, tax: party.vat })),
          { no: "계", label: `거래처 ${total.length}곳`, amount: totals.supply, tax: totals.vat, strong: true },
        ],
        missing: identity,
        notes: tardy ? [`국세청에 늦게 전송된 ${tardy}장은 종이 계산서처럼 거래처별로 적어요.`] : unknown.length ? ["전자·종이 구분을 확인해 주세요. 미확인분은 합계에만 넣었어요."] : electronic.length ? [annual ? "전자분은 다음 해 1월 11일까지 국세청에 전송됐는지 확인하세요." : "전자세금계산서는 합계만 적으면 돼요."] : [],
      });
    }
  }

  if (profile.openDate > `${year}-12-31`) return forms;
  const ledger = ledgerLines(book, income);
  const balance = income.revenue - income.expenseTotal;
  const yearAsks = book.entries.filter((entry) => !entry.check && entry.use === "ask" && entry.date.startsWith(`${year}-`)).length;
  const yearReview: Missing[] = yearAsks ? [{ key: "review", label: `${year}년에 업무용인지 고를 지출 ${yearAsks}건`, kind: "review" }] : [];
  // 경비율로 신고하면 간편장부 명세서는 내지 않는다.
  if (!income.simple) forms.push({
    id: "ledger",
    title: "간편장부 소득금액계산서·비용명세서",
    official: "소득세법 시행규칙 별지 제74호서식과 부표",
    where: "종합소득세 신고서와 함께 제출",
    due: income.due,
    result: { label: balance < 0 ? "사업 손실" : "사업으로 번 돈", amount: Math.abs(balance) },
    lines: keep([
      { no: "13", label: "판 돈 합계", amount: ledger.revenue, strong: true },
      ...ledger.rows.map((row, i) => ({ no: String(i === 0 ? 15 : 24 + i), label: row.label, amount: row.amount })),
      { no: "41", label: "부표 비용 합계", amount: ledger.total, strong: true },
      { no: "16", label: "한도를 넘은 접대비", amount: income.entertainOver },
      { no: "18", label: "인정된 비용", amount: income.expenseTotal + income.donationOver },
      { no: "20", label: "한도를 넘은 기부금", amount: income.donationOver },
      { no: "22", label: "남은 돈(소득금액)", amount: balance, strong: true },
    ]),
    missing: [...identity, ...yearReview, ...(profile.taxpayer === "simplified" && book.answers.simpleVatPaid == null
      ? [{ kind: "answer" as const, key: "simpleVatPaid", label: year + "년에 실제 낸 부가세 중 장부에 없는 금액", optional: true }] : [])],
    notes: [],
  });

  const { answers } = book;
  const ask = (key: keyof typeof answers, label: string): Missing[] =>
    answers[key] === null ? [{ key, label, kind: "answer", optional: true }] : [];
  const { deductions, credits } = income;
  forms.push({
    id: "income",
    title: income.simple ? `종합소득세 신고서(${income.simple.name})` : "종합소득세 신고서",
    official: "소득세법 시행규칙 별지 제40호서식(1)",
    where: income.simple && !income.simple.standard ? "홈택스 → 세금신고 → 종합소득세 → 단순경비율 신고" : "홈택스 → 세금신고 → 종합소득세 → 일반 신고",
    due: income.due,
    result: { label: income.payable >= 0 ? "낼 소득세" : "돌려받을 소득세", amount: Math.abs(income.payable) },
    lines: keep([
      ...(income.simple ? [{ no: "", label: "한 해 매출", amount: income.revenue }, ...(income.simple.standard ? [
        { no: "", label: "재료·물건값(매입비용)", amount: income.simple.major.goods }, { no: "", label: "임차료", amount: income.simple.major.rent }, { no: "", label: "직원 급여", amount: income.simple.major.payroll },
        { no: "", label: `기준경비율 ${income.simple.standard}%`, amount: Math.floor(income.revenue * Math.round(income.simple.standard * 10) / 1000) }] : []),
        { no: "", label: income.simple.standard ? "인정되는 비용" : `비용(단순경비율 ${income.simple.base}%)`, amount: income.expenseTotal }] : []),
      ...(income.carriedLoss || income.wage.gross || income.other.joined ? [{ no: "", label: "사업소득금액", amount: Math.max(0, balance) }] : []),
      ...(income.wage.gross ? [{ no: "", label: "근로소득금액(근로소득공제를 뺀 월급)", amount: income.wage.income }] : []),
      ...(income.wage.offset ? [{ no: "", label: "월급에서 뺀 올해 사업 손실", amount: -income.wage.offset }] : []),
      ...(income.other.joined ? [{ no: "", label: "기타소득금액(강연료·원고료에서 비용을 뺀 돈)", amount: income.other.income }] : []),
      ...(income.other.offset ? [{ no: "", label: "기타소득에서 뺀 올해 사업 손실", amount: -income.other.offset }] : []),
      ...(income.carriedLoss ? [
        { no: "", label: "지난해까지의 손실(이월결손금)", amount: -income.carriedLoss }] : []),
      { no: "19", label: "종합소득금액", amount: income.income, strong: true },
      { no: "", label: `기본공제 ${deductions.people}명`, amount: deductions.basic },
      { no: "", label: "추가공제(70세 이상·장애인·부녀자·한부모)", amount: deductions.extra },
      { no: "", label: "국민연금", amount: deductions.pension },
      { no: "", label: "직장 건강보험·고용보험", amount: deductions.insurance },
      { no: "", label: "직장에서 받은 주택자금 공제", amount: deductions.housing },
      { no: "", label: "직장에서 받은 신용카드 등 공제", amount: deductions.card },
      { no: "", label: "노란우산", amount: deductions.yellowUmbrella },
      { no: "20", label: "소득공제 합계", amount: deductions.total },
      { no: "21", label: "과세표준", amount: income.base },
      { no: "22", label: "세율", text: `${Math.round(income.rate * 100)}%` },
      { no: "23", label: "산출세액", amount: income.tax, strong: true },
      { no: "24", label: income.relief ? `세액감면 · ${RELIEF_LABEL[income.relief.kind]} ${income.relief.rate * 100}%` : "세액감면", amount: income.relief?.amount ?? 0 },
      { no: "", label: "근로소득 세액공제", amount: credits.wage },
      { no: "", label: "직장에서 받은 보험·의료비·교육비·기부금·월세 공제", amount: credits.work },
      { no: "", label: "자녀 세액공제", amount: credits.child },
      { no: "", label: "출산·입양 세액공제", amount: credits.birth },
      { no: "", label: "혼인 세액공제", amount: credits.marriage },
      { no: "", label: "정치자금 10만원까지 세액공제", amount: credits.political },
      { no: "", label: "고향사랑기부 10만원까지 세액공제", amount: credits.hometown },
      { no: "", label: "연금계좌 세액공제", amount: credits.pensionAccount },
      { no: "", label: "표준 세액공제", amount: credits.standard },
      { no: "", label: "전자신고 공제", amount: credits.efile },
      { no: "", label: "의료비·교육비 세액공제(성실사업자)", amount: credits.care },
      { no: "", label: "월세 세액공제(성실사업자)", amount: credits.rent },
      { no: "25", label: "세액공제 합계", amount: credits.total },
      { no: "29", label: "장부를 쓰지 않은 가산세", amount: income.penalty },
      { no: "31", label: "이미 낸 세금을 빼기 전 금액", amount: income.finalTax + income.penalty },
      { no: "53", label: "농어촌특별세(공제액의 20%)", amount: income.ruralTax },
      { no: "32", label: `이미 낸 세금(${["중간예납", income.wage.tax && "직장에서 낸 소득세", income.other.joined && income.other.tax && "강연료에서 뗀 소득세"].filter(Boolean).join("·")})`, amount: income.prepaid },
      { no: "37", label: income.payable >= 0 ? "낼 세금" : "돌려받을 세금", amount: income.payable, strong: true },
    ]),
    missing: [
      ...identity, ...(income.simple && !income.simple.standard ? [] : yearReview),
      ...ask("dependents", "부양가족 수(나 빼고)"), ...ask("children", `${childCutoff(year)}년까지 태어난 기본공제 대상 자녀 수`),
      ...ask("nationalPension", "올해 낸 국민연금"), ...(income.simple ? [] : ask("healthInsurance", "올해 낸 건강보험료")),
      ...ask("yellowUmbrella", "올해 낸 노란우산"), ...ask("pensionSavings", "올해 넣은 연금저축"), ...ask("incomePrepaid", "11월에 낸 중간예납"),
    ],
    notes: [...(income.other.joined ? ["강연료·원고료는 홈택스 신고서에서 기타소득을 고르고, 원천징수영수증의 지급액·필요경비·소득세를 옮겨 적어 주세요."] : []), ...(income.wage.gross ? ["홈택스 신고서의 근로소득은 회사가 낸 자료로 '근로소득 불러오기'에서 채워요. 연말정산에서 받은 공제도 거기서 함께 넣어 주세요."] : []), ...(income.carriedLoss ? ["이월결손금은 홈택스 신고서의 '이월결손금명세서'에도 발생한 해별로 적어 주세요."] : []), "이 금액은 소득세예요. 10%쯤인 개인지방소득세는 홈택스 신고를 마치고 위택스로 넘어가 한 번 더 신고해요."],
  });
  for (const form of forms) {
    const annual = form.id === "income" || form.id === "ledger";
    if (annual) {
      if (income.gifts.revenue) form.notes.push(`재고를 직접 쓰거나 남에게 준 ${won(income.gifts.revenue)}도 매출에 넣었어요. (소득세법 제25조②)`);
      form.notes.push(...income.review.map(reason => `검토 필요: ${reason}`));
      if (book.answers.relief && !income.relief) form.notes.push(income.simple && year >= 2027 && book.answers.relief === "startup" ? "창업 감면은 장부로 신고할 때만 받을 수 있어 넣지 않았어요." : "고른 세액감면은 지금 업종·개업일·주소로는 대상이 아니라 넣지 않았어요.");
      if (income.relief?.amount) form.notes.push(`세액감면은 신고할 때 '세액감면신청서'를 같이 내야 받아요. ${income.relief.kind === "startup" && year >= 2027 ? "기한 안에 장부로 신고해야 하고, " : ""}기한이 지나 신고하면 못 받아요.`);
      const offer = income.simple ? null : simpleRateOffer(book, year) ?? standardRateOffer(book, year);
      if (offer?.code) {
        const other = calculateIncome({ ...book, answers: { ...book.answers, simpleRate: true, standardRate: true } }, year), less = income.payable - other.payable;
        if (less > 0) form.notes.unshift(`${offer.standard ? "장부" : "영수증"} 대신 ${offer.name}로 신고하면 약 ${won(less)} 줄어요. 절세 화면의 '${offer.name}로 신고하기'에서 바꿀 수 있어요.`);
      }
      const duty = bookkeepingDuty(book, year);
      if (duty.kind === "simple" && duty.note) form.notes.push(duty.note);
    }
    const pending = book.entries.filter(e => needsCheck(e) && (e.dateMissing || (annual ? e.date.startsWith(`${year}-`) : e.date >= range.start && e.date <= range.end))).length;
    if (pending) form.missing.unshift({ kind: "review", key: "ocr", label: `아직 계산에 안 넣은 거래 ${pending}건` });
  }
  return forms;
}

export function personalForms(book: PersonalBook, today?: string): FormView[] {
  const result = calculatePersonal(book), settled = today ? settledRefund(book, result, today) : null;
  const { sums, credits, deductions, year } = result;
  const { person } = book;
  const pending = [...book.pays, ...book.items].filter((item) => item.check && (item.dateMissing || item.date.startsWith(`${year}-`))).length;
  const questions = personalQuestions(book, result).length;
  const reviews = result.reviewReasons.map(reason => `검토 필요: ${reason}`);
  const open: Missing[] = [
    ...(pending ? [{ kind: "review" as const, key: "ocr", label: `아직 계산에 안 넣은 자료 ${pending}건` }] : []),
    ...(person.name ? [] : [{ key: "name", label: "이름", kind: "person" as const }]),
    ...(result.ready ? [] : [{ key: "income", label: "급여명세서나 원천징수영수증", kind: "upload" as const }]),
    ...(questions ? [{ key: "review", label: `답하지 않은 질문 ${questions}개`, kind: "review" as const }] : []),
  ];
  const refund = result.paidUnknown ? { label: "1년 소득세 (뗀 세금 빼기 전)", amount: result.finalTax }
    : { label: (result.refund >= 0 ? "돌려받을 소득세" : "더 낼 소득세") + (result.paidGuess ? " (어림)" : ""), amount: Math.abs(result.refund) };
  const of = (key: keyof typeof sums) => sums[key] ?? 0;
  const itemLines: FormLine[] = [
    { no: "", label: `기본공제 ${result.people}명`, amount: deductions.basic },
    { no: "", label: "추가공제(70세 이상·장애인·부녀자·한부모)", amount: deductions.extra },
    { no: "", label: "국민연금", amount: deductions.pension },
    { no: "", label: "건강·고용보험", amount: deductions.health },
    { no: "", label: "전세·월세 대출 원리금", amount: of("leaseLoan"), tax: result.loans.lease },
    { no: "", label: "주택담보대출 이자", amount: of("mortgage"), tax: result.loans.mortgage },
    { no: "", label: "주택청약저축", amount: of("housingSavings"), tax: deductions.housing },
    { no: "", label: "카드·현금영수증", amount: result.card.total, tax: deductions.card },
    { no: "", label: "개인연금저축(2000년 이전 가입)", amount: of("personalPension"), tax: deductions.personalPension },
    { no: "", label: "청년형 장기펀드", amount: of("youthFund"), tax: deductions.youthFund },
    { no: "", label: "우리사주 출연금", amount: of("employeeStock"), tax: deductions.employeeStock },
    { no: "", label: "국민성장펀드", amount: of("growthFund"), tax: deductions.growthFund },
    { no: "", label: "자녀", tax: credits.child },
    { no: "", label: "출산·입양", tax: credits.birth },
    { no: "", label: "혼인", tax: credits.marriage },
    { no: "", label: "연금저축·IRP", amount: of("pensionSavings") + of("retirementPension"), tax: credits.pension },
    { no: "", label: "보장성 보험료", amount: of("insurance"), tax: credits.insurance },
    { no: "", label: "장애인전용 보험료", amount: of("insuranceDisabled"), tax: credits.insuranceDisabled },
    { no: "", label: "의료비", amount: of("medicalSelf") + of("medicalFamily") + Math.min(of("postnatal"), POSTNATAL_CAP) + of("infertility") + Math.min(of("glasses"), 500_000 * result.people), tax: credits.medical },
    { no: "", label: "교육비", amount: of("educationSelf") + of("educationChild") + of("educationUniv") + of("uniform") + of("educationSpecial"), tax: credits.education },
    { no: "", label: "기부금", amount: of("donation"), tax: credits.donation },
    { no: "", label: "정치후원금", amount: of("political"), tax: credits.political },
    { no: "", label: "고향사랑기부", amount: of("hometown"), tax: credits.hometown },
    { no: "", label: "월세", amount: of("rent"), tax: credits.rent },
  ];

  if (result.filing === "year_end") {
    return [{
      id: "deduction",
      title: "소득·세액 공제신고서",
      official: "소득세법 시행규칙 별지 제37호서식(1)",
      where: settled ? "홈택스 → 세금신고 → 종합소득세 신고 → 근로소득 신고" : "회사에 내거나 홈택스 편리한 연말정산에 입력",
      due: settled?.due ?? `${year + 1}-02-10`,
      ...(settled && { settled: settled.stage }),
      result: settled && settled.amount !== null ? { label: "더 돌려받을 소득세", amount: settled.amount } : result.ready ? refund : null,
      lines: keep(itemLines),
      missing: open,
      notes: [
        ...reviews,
        "기본·추가공제와 자녀·출산·혼인 공제는 신고서 첫 쪽에 금액 대신 인원이나 표시로 들어가요.",
        ...(credits.standard ? [`표준세액공제를 적용했어요. ${settled ? "홈택스에서도 표준공제를 골라 주세요." : "특별공제 대신 표준공제를 선택했는지 회사에 알려 주세요."}`] : []),
        ...(of("pensionSavings") || of("retirementPension") || of("housingSavings") ? ["저축 명세서에는 금융회사와 계좌별 금액을 직접 적어 주세요."] : []),
        ...(deductions.growthFund ? ["국민성장펀드 공제는 이 서식에 칸이 없어 합계에만 들어 있어요. 납입증명서를 함께 내 주세요."] : []),
        ...(of("rent") ? ["월세 명세서에는 계약별 주소와 지급액을 직접 적어 주세요."] : []),
        ...(settled ? [] : ["회사마다 내는 날이 달라요. 보통 1월 말~2월 초예요."]),
        "주민등록번호는 출력한 뒤 직접 적어 주세요. 업로드 원본에는 남아 있어요.",
      ],
    }];
  }
  const wageOnly = !result.freelance && (result.gross > 0 || result.other.joined), other = result.other.joined ? result.other : null;
  return [{
    id: "income-simple",
    estimateOnly: !result.simpleOk || result.freelanceGuess || !!other?.guess,
    title: !result.simpleOk || result.freelanceGuess || other?.guess ? "종합소득세 예상 계산" : wageOnly ? (other ? "종합소득세 신고서(기타소득 합산)" : "종합소득세 신고서(근로소득 합산)") : "종합소득세 신고서(단순경비율)",
    official: "소득세법 시행규칙 별지 제40호서식(4)",
    where: wageOnly ? "홈택스 → 세금신고 → 종합소득세" : result.simpleOk ? "홈택스 → 세금신고 → 종합소득세 → 모두채움/단순경비율 신고" : "홈택스 → 세금신고 → 종합소득세 → 일반 신고(기준경비율 또는 간편장부)",
    due: incomeDue(year),
    result: result.ready ? refund : null,
    lines: keep([
      { no: "76", label: "프리랜서 수입 합계", amount: result.freelance },
      { no: "78", label: result.simpleOk ? "자동으로 인정되는 비용 합계" : book.answers.freelanceCosts ? "비용(기준경비율과 적은 비용)" : "비용(기준경비율)", amount: result.freelanceExpense },
      { no: "88", label: "월급에서 계산한 소득", amount: result.wageIncome },
      { no: "88", label: "강연료·원고료에서 비용을 뺀 소득", amount: other?.income ?? 0 },
      { no: "13", label: "종합소득금액", amount: result.income, strong: true },
      { no: "14", label: "소득공제 합계", amount: deductions.total },
      { no: "31", label: "과세표준", amount: result.base },
      { no: "32", label: "세율", text: `${Math.round(result.rate * 100)}%` },
      { no: "33", label: "산출세액", amount: result.tax, strong: true },
      { no: "참고", label: "산출세액 중 근로소득분", amount: result.wageTax },
      { no: "101", label: "중소기업 취업자 감면", amount: result.reduction },
      { no: "35", label: "근로소득자 감면 합계", amount: result.reduction },
      { no: "36", label: "세액공제 합계", amount: credits.total },
      { no: "48", label: "결정세액", amount: result.finalTax, strong: true },
      { no: "참고", label: "장부를 쓰지 않은 가산세", amount: result.penalty },
      { no: "60", label: "이미 뗀 세금", amount: result.withheld },
      { no: "63", label: result.refund >= 0 ? "돌려받을 소득세" : "더 낼 소득세", amount: result.finalTax + result.penalty - result.withheld, strong: true },
    ]),
    missing: open,
    notes: [
      ...(result.simpleOk ? [] : ["단순경비율을 쓸 수 없는 수입이라 '사업자' 모드에서 비용 영수증을 모아 장부로 신고하는 편이 유리해요."]),
      ...reviews,
      ...(result.freelance && (of("political") > 100_000 || of("hometown") > 100_000) ? ["사업자의 정치·고향사랑기부금은 종류별 10만원까지만 세액공제했어요. 초과분의 필요경비 처리는 별도로 확인하세요."] : []),
      ...(year !== RATE_NOTICE.year && result.freelance ? [`${year}년 경비율은 아직 나오지 않아 ${RATE_NOTICE.year}년 비율로 어림했어요.`] : []),
      "주민등록번호는 출력한 뒤 직접 적어 주세요. 업로드 원본에는 남아 있어요.",
    ],
  }];
}

/** 신고서에 실제로 들어간 항목만 (출력·엑셀용) */
export const countedItems = (book: PersonalBook) => {
  const bundles = bundleIndex(book);
  return book.items.filter(item => itemStatus(item, book, bundles).ok);
};

/** 현재 서식의 실제 줄을 조회한다. 합계가 같은 거래를 역으로 추정하지 않는다. */
export function formLineSources(book: Book, id: FormId, line: FormLine, index: number) {
  const { no, label } = line;
  const { year, half } = book.period;
  const trace = new Map<string,Entry[]>();
  let rows: Entry[] = [], direct = false;
  let allocated: ((entry:Entry) => number) | undefined;
  const keys: (keyof Book["answers"])[] = [];
  if (id === "vat") {
    const vat = calculateVat(book, book.period, trace);
    if (no === "89" || no === "90") exemptInvoices(book, trace);
    if (no === "54") allocated = vat.shared?.cutOf;
    if (no === "24" || no === "30") keys.push("vatPrepaid");
    rows = trace.get(no) ?? [];
    direct = ["10","12","44","45","53"].includes(no);
  } else if (id === "card-slips") {
    cardSlips(book,trace);
    rows = trace.get(no) ?? [];
    direct = true;
  } else if (["sales-invoices","purchase-invoices","exempt-sales","exempt-purchases"].includes(id)) {
    const groups = new Map<InvoiceParty,Entry[]>();
    const sale = id === "sales-invoices" || id === "exempt-sales";
    const {unknown=[], electronic, paper} = groupInvoices(book,sale ? "sale" : "purchase",id.startsWith("exempt") ? "invoice" : "tax_invoice",groups);
    // 전자분은 번호와 표시 이름이 모두 같을 수 있어 서식 순서로 찾는다.
    const parties = [...unknown,...electronic,...paper];
    rows = (no === "계" ? parties : parties.slice(index,index+1)).flatMap(p => groups.get(p) ?? []);
    direct = true;
  } else if (id === "vat-simple") {
    simpleVat(book,trace);
    if (no === "26" || no === "29") keys.push("vatPrepaid");
    const key = no === "29" ? "payable" : Number(no) <= 9 || label === "업종별 합계" ? "13" : no;
    rows = trace.get(key) ?? trace.get(label) ?? [];
  } else if (id === "exempt-status") {
    exemptStatus(book,trace);
    const fields: Record<string,string> = {
      "계산서 발급분":"invoice", "신용카드":"card", "매입 전자계산서":"invoice/true", "그 외 매입 계산서":"invoice/false",
      "매입 전자세금계산서":"tax_invoice/true", "그 외 매입 세금계산서":"tax_invoice/false",
    };
    rows = trace.get(fields[label] ?? label) ?? [];
  } else if (id === "ledger" || id === "income") {
    const costs: Entry[] = [], major = new Map<Entry,string>();
    const income = calculateIncome(book,year,(e,part) => {
      costs.push(e);
      if (part) major.set(e,part);
    });
    const sales = book.entries.filter(e => e.direction === "sale" && inYear(e,year) ||
      e.gift?.date.startsWith(year+"-") && giftDecision(book,e)?.revenue);
    const paid = income.simple ? income.simple.standard ? [...major.keys()] : [] : costs;
    if (id === "ledger") {
      if (no === "13") rows = sales;
      else if (no === "22") rows = [...sales,...costs];
      else if (no === "18" || no === "41") rows = costs;
      else if (no === "16") rows = costs.filter(e=>e.account==="entertain");
      else if (no === "20") rows = costs.filter(e=>e.account==="donation");
      else rows = costs.filter(e => ACCOUNTS[e.account].line === label);
      if (["18","22","41"].includes(no) || label === ACCOUNTS.insurance.line) keys.push("healthInsurance");
      if (["18","22","41"].includes(no) || label === ACCOUNTS.tax.line) keys.push("simpleVatPaid");
    } else {
      const parts: Record<string,string> = {"재료·물건값(매입비용)":"goods","임차료":"rent","직원 급여":"payroll"};
      if (label === "한 해 매출" || label.startsWith("기준경비율") || label.startsWith("비용(단순경비율")) rows = sales;
      else if (parts[label]) rows = paid.filter(e=>major.get(e)===parts[label]);
      else if (["19","21","22","23","24","25","29","31","37","53"].includes(no) ||
        ["사업소득금액","인정되는 비용","월급에서 뺀 올해 사업 손실","기타소득에서 뺀 올해 사업 손실"].includes(label)) rows = [...sales,...paid];
      else if (label.startsWith("정치자금") || label.startsWith("고향사랑")) rows = costs.filter(e=>e.account==="donation");
      if (no === "32" || no === "37") {
        keys.push("incomePrepaid");
        if (income.wage.gross) keys.push("wageTax");
        if (income.other.joined) keys.push("otherTax");
      }
      if (label === "국민연금" || ["20","21","23","31","37"].includes(no)) keys.push("nationalPension","wagePension");
      if (label === "노란우산" || ["20","21","23","31","37"].includes(no)) keys.push("yellowUmbrella");
      if (label === "연금계좌 세액공제" || ["25","31","37"].includes(no)) keys.push("pensionSavings","retirementPension");
      if (label === "직장 건강보험·고용보험" || ["20","21","23","31","37"].includes(no)) keys.push("wageHealth","wageEmployment");
      if (!income.simple && ["19","21","23","31","37"].includes(no)) keys.push("healthInsurance","simpleVatPaid");
    }
  }
  const applied = book.docs.filter(d=>appliedOf(d).some(a=>keys.includes(a.key) && a.year===year &&
    (a.key!=="vatPrepaid" || a.half===(id==="vat" ? half : undefined)) && book.answers[a.key]===a.amount));
  return { rows:[...new Set(rows)], allocated, applied, direct };
}
