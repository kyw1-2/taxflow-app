import type { CardRecord } from "./table";
import { PAYROLL } from "./bank";
import { isIncluded, isSalesReport, PAID_BANK, PAID_INVOICE, reconcileSales, SALES_OVERLAP } from "./sales";
import { ACCOUNTS, HOUSEHOLD, classify, isVatExcludedMerchant } from "./accounts";
import { FOREIGN_RECEIPT } from "./extract";
import type { BundleCategory, Extraction } from "./extract";
import type { AccountCode, Book, Doc, DocField, Entry, Evidence, Period, Profile, Use } from "./model";
import { appliedOf, EMPTY_ANSWERS, filingDay, DOC_LABEL, updateProfile, vatKey, defaultPeriod, periodOf, periodRange, selectPeriod } from "./model";
import { josa } from "./josa";
import { merchantKey, won } from "./parse";
import { POSTNATAL_CAP } from "./rates";
import { approvalKey, reconcileCards, REFUND_CHECK, sameCard, type TableRow } from "./table";

let counter = 0;
/** 시험에서 바꿔 끼울 수 있게 두는 아이디 생성기 */
export const nextId = (prefix: string) =>
  `${prefix}_${Date.now().toString(36)}${(counter += 1).toString(36)}`;

const digits = (value = "") => value.replace(/\D/g, "");

export function learnedKey(entry: Pick<Entry, "merchant" | "merchantNo" | "date">): string {
  const key = digits(entry.merchantNo) || merchantKey(entry.merchant);
  return key ? `${entry.date.slice(0, 4)}:${key}` : "";
}

type CardEntry = Entry & Pick<TableRow, "cardPurpose"> & { confirmedApprovalAmount?: number };

interface Draft extends Pick<TableRow, "cardPurpose"> {
  sales?: Entry["sales"];
  date: string;
  merchant: string;
  merchantNo?: string;
  direction: Entry["direction"];
  evidence: Evidence;
  supply: number;
  vat: number;
  total: number;
  approvalNo?: string;
  cardNo?: string;
  hint: string;
  electronic?: boolean;
  sentOn?: string;
  issuedOn?: string;
  registered?: boolean;
  grossConfirmed?: boolean;
  vatMissing?: boolean;
  vatBlocked?: string;
  check?: string;
}

const missingSaleVat = "매출 세액이 비어 있어요. 과세 여부와 부가세를 확인해 주세요.";

const overlapping = (check?: string) => check === SALES_OVERLAP || isIncluded({ check });

function grossSale(book: Book, e: Entry, previous?: Profile["taxpayer"]) {
  // 결제 합계만 적힌 자료는 부가가치세법 제29조⑦에 따라 부가세가 포함된 금액으로 보고 직접 적은 판 돈과 똑같이 나눈다.
  if (e.direction === "sale" && e.sales && !e.sales.tax && e.sales.source !== "매출표" && e.grossConfirmed && !e.amountEdited) {
    e.vat = book.profile.taxpayer === "exempt" ? 0 : Math.round(e.total / 11);
    e.supply = e.total - e.vat;
    delete e.vatMissing;
    if (e.check === missingSaleVat) delete e.check;
    return;
  }
  const mismatch = "자료의 과세·면세 구분과 사업자 유형을 확인해 주세요.";
  // 상호·날짜만 고친 줄도 유형을 바꿀 때 자동으로 나눴던 금액은 다시 나눈다.
  // 금액 수정 표시가 없는 구버전 장부도 이전 자동값과 다르면 보존한다.
  const automatic = previous && e.direction === "sale" && e.sales?.allExempt && !e.amountEdited && !e.evidenceEdited &&
    e.vat === (previous === "simplified" ? Math.round(e.total / 11) : 0) && e.supply + e.vat === e.total;
  if (e.sales?.tax && (!e.edited || automatic)) {
    const small = !!e.sales.allExempt && book.profile.taxpayer === "simplified";
    if (e.sales.allExempt) {
      e.vat = small ? Math.round(e.total / 11) : 0;
      e.supply = e.total - e.vat;
    }
    if (small) {
      if (e.check === mismatch) delete e.check;
    } else if ((e.sales.tax === "exempt") !== (book.profile.taxpayer === "exempt")) e.check ??= mismatch;
    else if (e.check === mismatch) delete e.check;
  }
  if (e.direction !== "sale" || !e.grossConfirmed || !e.vatMissing || e.evidence === "tax_invoice" || e.edited) return;
  if (book.profile.taxpayer === "general") e.check ??= missingSaleVat;
  else if (e.check === missingSaleVat) delete e.check;
}

export function changeProfile(book: Book, patch: Partial<Profile>) {
  const type = book.profile.taxpayer;
  updateProfile(book, patch);
  if (type === book.profile.taxpayer) return;
  for (const e of book.entries) {
    if (overlapping(e.check) || e.check === REFUND_CHECK) delete e.check;
    grossSale(book, e, type);
  }
  reconcileLedger(book);
}

function toEntry(book: Book, draft: Draft, docId: string): Entry {
  const { hint, ...rest } = draft;
  const base = { id: nextId("e"), docIds: [docId], ...rest };
  if (draft.direction === "sale") {
    const sale: Entry = { ...base, account: "sales", use: "business", reason: draft.sales?.month ? "월 매출 합계(월말 기준)" : "판 돈" };
    grossSale(book, sale);
    return sale;
  }
  const rule = !draft.check && !draft.cardPurpose && book.learned[learnedKey(base)];
  const blocked = draft.vatBlocked ?? (draft.evidence !== "tax_invoice" && isVatExcludedMerchant(draft.merchant)
    ? "교통·미용·입장권처럼 부가세 공제가 안 되는 업종이에요." : undefined);
  if (rule) {
    return { ...base, ...rule, vatBlocked: blocked, reason: "지난번에 고른 대로 넣었어요." };
  }
  const picked = classify({
    merchant: draft.merchant,
    hint: /\S/.test(hint) ? hint : "",
    supply: Math.abs(draft.supply),
    evidence: draft.evidence,
  });
  if (draft.cardPurpose) {
    picked.use = draft.cardPurpose;
    picked.reason = draft.cardPurpose === "business" ? "카드 내역에 사업용으로 표시된 거래예요." : "카드 내역에 개인 지출로 표시되어 사업 비용에서 뺐어요.";
  }
  return { ...base, ...picked, ...(blocked ? { vatBlocked: blocked } : {}) };
}

/** 같은 거래가 카드 영수증 사진과 홈택스 목록에 둘 다 있어도 한 번만 넣는다. */
export function isSame(a: Entry, b: Entry): boolean {
  if (a.date !== b.date || a.direction !== b.direction || a.total !== b.total) return false;
  // 이체와 증빙은 자료가 달라도 거래가 하나다. 합치지 않고 증빙을 남긴다(reconcileBank).
  if (!a.bank !== !b.bank) return false;
  // 월 합계가 먼저 올라와 보류된 승인도 다른 파일의 같은 승인과 연결해야 한다.
  if ([a,b].some(row => !matchableSource(row))) return false;
  // 수기 매출은 월 합계일 수 있어 원본에 합치지 않고 별도로 대조한다.
  if (a.direction === "sale" && (a.manual || b.manual)) return false;
  if (a.direction === "sale" && (!a.sales || !b.sales)) {
    const report = a.sales ?? b.sales;
    if (report && isSalesReport(report)) return false;
  }
  if (a.direction === "sale" && a.sales && b.sales) {
    if (a.evidence !== b.evidence || a.sales.source !== b.sales.source || a.sales.month || b.sales.month) return false;
    if (a.sales.order || b.sales.order) return a.sales.order === b.sales.order && a.sales.store === b.sales.store;
    if (isSalesReport(a.sales)) return false;
  }
  if (!sameCard(a.cardNo, b.cardNo) || differentOriginal(a, b)) return false;
  if (a.approvalNo && b.approvalNo) {
    if (approvalKey(a.approvalNo) !== approvalKey(b.approvalNo)) return false;
    if (digits(a.approvalNo).length >= 6) return true;
  }
  if (a.merchantNo && b.merchantNo) return digits(a.merchantNo) === digits(b.merchantNo);
  const x = merchantKey(a.merchant);
  const y = merchantKey(b.merchant);
  return x === y || (x.length >= 2 && y.length >= 2 && (x.includes(y) || y.includes(x))) || (a.direction === "purchase" && oneLetterOff(x, y));
}

/** 사진에서 한 글자를 잘못 읽은 이름. 짧은 이름은 한 글자만 달라도 다른 가게다. */
function oneLetterOff(x: string, y: string) {
  if (Math.min(x.length, y.length) < 5 || Math.abs(x.length - y.length) > 1) return false;
  let i = 0;
  while (i < x.length && x[i] === y[i]) i += 1;
  return x.slice(i + (x.length >= y.length ? 1 : 0)) === y.slice(i + (y.length >= x.length ? 1 : 0));
}

const differentOriginal = (a: Entry, b: Entry) => a.total < 0 && a.originalApprovalNo && b.originalApprovalNo &&
  approvalKey(a.originalApprovalNo) !== approvalKey(b.originalApprovalNo);

const dayGap = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

/**
 * 승인일과 매입일처럼 자료마다 날짜가 며칠 달라도 승인번호와 금액이 같으면 같은 결제다.
 * 가맹점 번호는 보지 않는다. 간편결제는 한 자료에 대행사, 다른 자료에 가게 번호가 적혀 두 번 비용이 된다.
 */
const matchableSource = (row: Entry) => !row.check || overlapping(row.check) || row.check === REFUND_CHECK ||
  row.check === APPROVAL_AMOUNT || row.check === CONFLICT || row.check === EVIDENCE_CONFLICT || row.check === DATE_CONFLICT;

const halfOf = (date: string) => date.slice(0, 4) + (date.slice(5, 7) < "07" ? "-1" : "-2");
const sourceDates = (row: Entry) => {
  const values = row.sources?.flatMap(s => s.date ? [s.date] : []) ?? [];
  if (!values.length || row.sources?.some(s=>!s.date)) values.push(row.date);
  return values;
};
function sameApprovalDates(a:Entry,b:Entry) {
  let earliest="",latest="";
  for (const date of [...sourceDates(a),...sourceDates(b)]) {
    if (!earliest || date<earliest) earliest=date;
    if (!latest || date>latest) latest=date;
  }
  return dayGap(earliest,latest)<=7;
}

const sameApproval = (a: Entry, b: Entry) => a.direction === "purchase" && b.direction === "purchase" && a.evidence === "card" && b.evidence === "card" &&
  !!a.approvalNo && !!b.approvalNo && digits(a.approvalNo).length >= 6 && approvalKey(a.approvalNo) === approvalKey(b.approvalNo) &&
  a.total === b.total && !differentOriginal(a,b) && sameCard(a.cardNo, b.cardNo) &&
  // 이미 병합된 다른 날짜를 잃지 않되, 여러 파일로 날짜 차이가 7일 이상 이어지는 연쇄 병합은 허용하지 않는다.
  sameApprovalDates(a,b) && !a.dateMissing && !b.dateMissing;

/** 세금계산서를 받고 카드로 낸 거래는 자료가 두 장이다. 비용과 매입세액을 두 번 넣지 않게 카드 쪽을 뺀다. */
function reconcilePurchases(entries: Entry[], reversed: Set<CardRecord>) {
  const ready = entries.filter(e => e.direction === "purchase" && !e.check && e.use !== "personal");
  const invoices = ready.filter(e => ["tax_invoice", "invoice"].includes(e.evidence) && e.total > 0);
  if (!invoices.length) return;
  // 짝이 확실한 전액 취소는 그 승인만 뺀다. 짝을 모르는 취소만 날짜로 대조한다.
  const cards = ready.filter(e => !reversed.has(e) && ["card", "cash_receipt"].includes(e.evidence) && (e.total < 0 || !e.separateSale));
  invoices.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  for (const { take } of paymentCandidates(invoices, cards, false)) {
    for (let gap = 0; gap <= 31; gap++) {
      const paid = take(gap);
      if (paid) { paid.check = PAID_INVOICE; break; }
    }
  }
}

/** 세금계산서나 영수증이 있는 지출을 통장에서도 읽었으면 이체 쪽을 뺀다. 이름이 달라도 분류와 금액이 같으면 같은 지출로 본다. */
function reconcileBank(entries: Entry[]) {
  const transfers = entries.filter(e => e.bank && !e.check && !e.separateSale && e.use !== "personal");
  if (!transfers.length) return;
  const papers = entries.filter(e => !e.bank && e.direction === "purchase" && e.total > 0 && (!e.check || e.check === PAID_INVOICE) && !(e.manual && !e.docIds.length));
  // 급여대장은 세금을 떼기 전 금액이고 통장은 뗀 뒤 금액이라 달로 맞춘다. 다음 달에 주는 곳도 있다.
  const months = new Set(papers.filter(e => e.account === "payroll").flatMap(e => {
    const [year = 0, month = 0] = e.date.split("-").map(Number);
    return [e.date.slice(0, 7), month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, "0")}`];
  }));
  const pending = paymentCandidates(transfers.filter(e => {
    if (e.account !== "payroll") return true;
    if (months.has(e.date.slice(0, 7))) e.check = PAID_BANK;
    return false;
  }), papers.filter(e => e.account !== "payroll" && !e.check), true);
  // 기존과 같은 우선순위: 날짜 차이 → 이체 순서 → 증빙 순서. 모든 쌍을 만들지 않는다.
  for (let gap = 0; gap <= 31; gap++) {
    for (const { target, take } of pending) {
      if (!target.check && take(gap)) target.check = PAID_BANK;
    }
  }
}

/** 금액·날짜별로 같은 가게 또는 계정의 증빙을 원래 순서대로 한 번씩 꺼낸다. */
function paymentCandidates(targets: Entry[], papers: Entry[], bank: boolean) {
  // 가맹점 번호가 양쪽에 있으면 이름이 같아도 번호로만 대조한다.
  const amounts = new Set(targets.map(e => e.total));
  const byName = targets.some(e => !e.merchantNo) || papers.some(e => !e.merchantNo);
  const keys = (e: Entry, paper: boolean) => {
    if (bank && !paper && e.use === "ask") return ["all"];
    const list: string[] = bank ? [e.account] : [];
    if (bank && paper) list.push("all");
    if (e.merchantNo) list.push("id/" + digits(e.merchantNo));
    if (!byName) return list;
    const name = merchantKey(e.merchant);
    if (name.length >= 2) {
      if (paper || !e.merchantNo) list.push("name/" + name);
      if (paper ? !e.merchantNo : e.merchantNo) list.push("unnumbered/" + name);
    }
    return list;
  };
  const day = (e: Entry) => Date.parse(e.date) / 86_400_000;
  const byTotal = new Map<number, Map<number, Map<string, number[]>>>();
  const refunds = new Map<number, Map<string, number>>();
  for (let i = papers.length - 1; i >= 0; i--) {
    const e = papers[i]!;
    if (!amounts.has(Math.abs(e.total))) continue;
    const at = day(e);
    if (!Number.isFinite(at)) continue;
    if (e.total < 0) {
      if (!refunds.has(-e.total)) refunds.set(-e.total, new Map());
      const last = refunds.get(-e.total)!;
      for (const key of keys(e, true)) last.set(key, Math.max(at, last.get(key) ?? -Infinity));
      continue;
    }
    if (!byTotal.has(e.total)) byTotal.set(e.total, new Map());
    const days = byTotal.get(e.total)!;
    if (!days.has(at)) days.set(at, new Map());
    const groups = days.get(at)!;
    for (const key of keys(e, true)) {
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(i);
    }
  }
  const used = new Set<number>();
  return targets.flatMap(target => {
    const days = byTotal.get(target.total);
    if (!days) return [];
    const at = day(target), match = keys(target, false);
    const last = refunds.get(target.total);
    const refunded = Math.max(...match.map(key => last?.get(key) ?? -Infinity));
    const take = (gap: number) => {
      let best = Infinity;
      for (const date of gap ? [at - gap, at + gap] : [at]) {
        if (date <= refunded) continue;
        const groups = days.get(date);
        if (!groups) continue;
        for (const key of match) {
          const stack = groups.get(key);
          while (stack?.length) {
            const i = stack[stack.length - 1]!;
            if (used.has(i) || (bank && gap > 7 && !["tax_invoice", "invoice"].includes(papers[i]!.evidence))) stack.pop();
            else { best = Math.min(best, i); break; }
          }
        }
      }
      if (best === Infinity) return;
      used.add(best);
      return papers[best];
    };
    return [{ target, take }];
  });
}

/** 이름을 묶는 규칙이 바뀌어도 사용자가 고른 분류를 이어 쓴다. */
export function refreshLearned(book: Book) {
  for (const e of book.entries) {
    if (!e.edited || e.direction !== "purchase" || e.use === "ask" || e.check || !e.reason.startsWith("직접 고른")) continue;
    const key = learnedKey(e);
    if (key) book.learned[key] ??= { account: e.account, use: e.use };
  }
}

const CONFLICT = "같은 거래의 원본마다 공급가액이나 부가세가 달라요. 연결된 원본을 모두 봐 주세요.";
const EVIDENCE_CONFLICT = "같은 거래의 증빙 종류를 확정할 수 없어요. 연결된 원본을 모두 확인해 주세요.";
export const DATE_CONFLICT = "같은 승인 자료의 거래일이 서로 달라요. 실제 거래 귀속 날짜를 원본에서 확인해 주세요.";
const APPROVAL_DATE_AMBIGUOUS = "같은 승인번호가 여러 거래일에 있어 어느 원본과 같은 결제인지 확인해야 해요.";

function sourcesOf(entry: Entry): NonNullable<Entry["sources"]> {
  const { supply, vat, vatMissing, merchantNo, approvalNo, originalApprovalNo, cardNo, registered, vatBlocked, electronic, sentOn, issuedOn } = entry;
  // 직접 적은 거래도 빈 docId로 남겨, 나중에 겹친 원본을 지우면 적었던 값으로 돌아온다.
  return entry.sources ?? (entry.manual ? [""] : entry.docIds).map(docId => ({
    docId, evidence: entry.evidence, date: entry.dateMissing ? undefined : entry.date, supply, vat, vatMissing, merchantNo, approvalNo, originalApprovalNo, cardNo, registered, vatBlocked, electronic, ...(sentOn && { sentOn }), ...(issuedOn && { issuedOn }),
    // 결제액에서 나눈 값은 원본에 적혀 있던 세액이 아니다. 명시된 세액과 구별해 둔다.
    ...(entry.sales && entry.direction === "sale" ? { grossConfirmed: !!entry.grossConfirmed, vatMissing: entry.grossConfirmed || vatMissing } : {}),
    classification: { account: entry.account, use: entry.use, reason: entry.reason, ...((entry as CardEntry).cardPurpose && {cardPurpose: entry.use}) },
  }));
}

function rebuild(entry: CardEntry) {
  const papers = entry.sources?.filter(s => s.docId);
  const sources = papers?.length ? papers : entry.sources;
  if (!sources?.length) return;
  const known = sources.filter(s => !s.vatMissing);
  const pool = known.length ? known : sources;
  // 명시된 금액을 우선한다. 같은 금액이면 실제 계산서를 결제수단보다 우선(별개 날짜 대조와 동일).
  const rank: Record<Evidence, number> = { tax_invoice: 0, invoice: 1, card: 2, cash_receipt: 3, cash_receipt_personal: 4, simple_receipt: 5, etc: 6 };
  const first = pool.reduce((best, s) => (s.evidence ? rank[s.evidence] : 7) < (best.evidence ? rank[best.evidence] : 7) ? s : best);
  if (entry.check === CONFLICT || entry.check === EVIDENCE_CONFLICT || entry.check === DATE_CONFLICT) delete entry.check;
  if (!entry.dateEdited) {
    // 오래된 원본 기록에는 날짜가 없을 수 있다. 옛 파일의 날짜는 새로 만들어내지 않는다.
    // 전부 기록된 경우에는 첫 번째 파일의 삭제에도 나머지 원본 날짜가 복원된다.
    const dates = new Set(sources.flatMap(source => source.date ? [source.date] : []));
    const incomplete = sources.some(source => !source.date);
    if (incomplete && dates.size) dates.add(entry.date);
    if (!incomplete && dates.size) entry.date = [...dates].sort()[0]!;
    // 승인일과 매입일은 며칠 다른 것이 보통이라 이른 날(승인일)로 적는다. 신고할 반기가 갈릴 때만 묻는다.
    if (new Set([...dates].map(halfOf)).size > 1) entry.check ??= DATE_CONFLICT;
  }
  if (!entry.evidenceEdited) {
    const types = new Set(sources.map(s => s.evidence));
    if (!first.evidence || (types.has("tax_invoice") && types.has("invoice")) ||
        (types.has("cash_receipt") && types.has("cash_receipt_personal"))) entry.check ??= EVIDENCE_CONFLICT;
    if (first.evidence) entry.evidence = first.evidence;
  }
  if (!entry.amountEdited) {
    entry.supply = first.supply;
    entry.vat = first.vat;
    entry.total = first.supply + first.vat;
    entry.vatMissing = first.vatMissing;
    if ("grossConfirmed" in first) entry.grossConfirmed = first.grossConfirmed === true;
    if (known.some(s => s.vat !== first.vat || s.supply !== first.supply)) entry.check ??= CONFLICT;
  }
  // 총액으로 추정한 자산 여부보다 공급가가 확인된 자료의 분류를 우선한다.
  if (!entry.edited && entry.direction === "purchase" && !entry.gift) {
    const choices = [first, ...pool.filter(s => s !== first)].flatMap(s => s.classification ?? []);
    const picked = choices.find(c => c.use !== "ask") ?? choices[0];
    const explicit = sources.map(s => s.classification as (typeof picked & Pick<TableRow,"cardPurpose">) | undefined)
      .find(c => c?.cardPurpose || c?.reason.startsWith("카드 내역에 "));
    delete entry.cardPurpose;
    if (picked) Object.assign(entry, picked);
    if (explicit) Object.assign(entry, { cardPurpose: explicit.use, use: explicit.use, reason: explicit.reason });
  }
  if (!entry.merchantNoEdited) entry.merchantNo = sources.find(s => s.merchantNo)?.merchantNo;
  entry.approvalNo = sources.find(s => s.approvalNo)?.approvalNo;
  entry.originalApprovalNo = sources.find(s => s.originalApprovalNo)?.originalApprovalNo;
  entry.cardNo = sources.find(s => s.cardNo)?.cardNo;
  const form = first.evidence ? [first, ...sources.filter(s => s !== first && s.evidence === first.evidence)] : sources;
  entry.registered = form.find(s => s.registered !== undefined)?.registered;
  if (!entry.electronicEdited) entry.electronic = form.find(s => s.electronic !== undefined)?.electronic;
  entry.sentOn = form.find(s => s.sentOn)?.sentOn;
  entry.issuedOn = form.find(s => s.issuedOn)?.issuedOn;
  entry.vatBlocked = form.find(s => s.vatBlocked)?.vatBlocked;
  if (entry.sources!.length === 1 && first.evidence && first.date && !entry.dateEdited) delete entry.sources;
}

const overflow = "거래 합계가 정확히 계산할 수 있는 범위를 넘었어요. 금액과 단위를 확인해 주세요.";

const APPROVAL_AMOUNT = "같은 카드 승인에 서로 다른 결제 금액이 있어요. 원본에서 실제 결제 금액을 확인해 주세요.";

function checkApprovalAmounts(entries: CardEntry[]) {
  const approvals = new Map<string, Entry[]>();
  for (const row of entries) {
    if (row.check === APPROVAL_AMOUNT) delete row.check;
    if (row.check || row.direction !== "purchase" || row.evidence !== "card" || row.total <= 0 ||
        !row.cardNo || !row.approvalNo || digits(row.approvalNo).length < 6 || row.dateMissing || row.use === "personal") continue;
    const key = row.date + "/" + approvalKey(row.approvalNo);
    const earlier = approvals.get(key) ?? [];
    // 한 명세에 나눠 낸 결제와 취소는 별개다. 다른 원본의 같은 승인만 대조한다.
    if (row.confirmedApprovalAmount !== row.total && earlier.some(other => other.total !== row.total &&
        sameCard(row.cardNo, other.cardNo) && !other.docIds.some(id => row.docIds.includes(id)))) {
      row.check = APPROVAL_AMOUNT;
    } else {
      earlier.push(row);
      approvals.set(key, earlier);
    }
  }
}

export function reconcileLedger(book: Book) {
  for (const row of book.entries) if (row.check === overflow || overlapping(row.check)) delete row.check;
  checkApprovalAmounts(book.entries);
  // 같은 날의 부분 취소가 원승인 잔액을 넘을 때에도 파일 순서로 결과가 바뀌지 않게 한다.
  const refunds: Entry[] = [], cards: Entry[] = [];
  for (const e of book.entries) {
    if (e.evidence !== "card" && e.check !== REFUND_CHECK) continue;
    if (e.direction === "sale" && e.total < 0) refunds.push(e);
    else cards.push(e);
  }
  refunds.sort((a,b) => a.total - b.total || (a.approvalNo ?? "").localeCompare(b.approvalNo ?? ""));
  for (const row of refunds) cards.push(row);
  const reversed = new Set<CardRecord>();
  const match = () => {
    reconcileCards(cards, reversed);
    // 산 돈의 취소는 원래 결제가 없어도 비용과 공제를 줄이는 쪽이라 그대로 뺀다. 판 돈의 취소만 원본을 확인한다.
    for (const row of cards) if (row.check === REFUND_CHECK && (row.direction === "purchase" || row.sales?.refundConfirmed)) delete row.check;
  };
  match();
  reconcileSales(book.entries);
  reconcilePurchases(book.entries, reversed);
  reconcileBank(book.entries);
  settleManual(book);
  // 입력 순서에 따라 마지막 한 줄만 빠지지 않도록 같은 해·방향·부호의 거래를 함께 대조한다.
  const sums = new Map<string, number>();
  const group = (row: Entry) => row.date.slice(0,4) + row.direction + Math.sign(row.total);
  for (const row of book.entries) {
    if (row.check || row.use === "personal") continue;
    const key = group(row);
    sums.set(key, (sums.get(key) ?? 0) + row.total);
  }
  const unsafe = new Set([...sums].flatMap(([key,sum]) => Number.isSafeInteger(sum) ? [] : [key]));
  if (unsafe.size) {
    for (const row of book.entries) {
      if (!row.check && row.use !== "personal" && unsafe.has(group(row))) row.check = overflow;
    }
    match();
  }
}

export interface AddResult {
  added: Entry[];
  duplicates: number;
  rowIds: string[];
}

export function addEntries(book: Book, entries: Entry[]): AddResult {
  const added: Entry[] = [];
  const rowIds: string[] = [];
  let duplicates = 0;
  const key = (entry: Entry) => [entry.date, entry.direction, entry.total].join("/");
  const before = new Map<string, Entry[]>();
  const unnumbered = new Map<string, Entry[]>();
  const approved = new Map<string, Entry[]>();
  for (const row of book.entries) {
    const group = key(row);
    if (!before.has(group)) before.set(group, []);
    before.get(group)!.push(row);
    const index = row.approvalNo ? approved : unnumbered;
    const ref = row.approvalNo ? approvalKey(row.approvalNo) : group;
    if (!index.has(ref)) index.set(ref, []);
    index.get(ref)!.push(row);
  }
  const matched = new Set<string>();
  const fresh = (other: Entry, entry: Entry) => !matched.has(other.id) && !other.docIds.some(id => entry.docIds.includes(id));
  // 번호 없는 앞줄이 뒤의 정확한 승인에 해당하는 거래를 가져가지 않도록 먼저 짝을 정한다.
  const reserved = new Map<Entry, Entry>();
  for (const entry of entries) {
    if (!entry.approvalNo) continue;
    const candidates = approved.get(approvalKey(entry.approvalNo));
    let exact = candidates?.find(other => fresh(other, entry) && isSame(other, entry));
    if (!exact) {
      let possible:Entry|undefined;
      for (const other of candidates ?? []) if (fresh(other,entry) && sameApproval(other,entry)) {
        if (possible) { entry.check ??= APPROVAL_DATE_AMBIGUOUS;possible=undefined;break; }
        possible=other;
      }
      exact=possible;
    }
    if (exact) {
      reserved.set(entry, exact);
      matched.add(exact.id);
    }
  }
  for (const entry of entries) {
    const numbered = entry.approvalNo && entry.direction === "purchase";
    const twin = reserved.get(entry) ?? (numbered ? unnumbered : before).get(key(entry))?.find(other =>
      fresh(other, entry) && isSame(other, entry));
    if (twin) {
      matched.add(twin.id);
      rowIds.push(twin.id);
      duplicates += 1;
      twin.sources = [...sourcesOf(twin), ...sourcesOf(entry)];
      twin.docIds = [...new Set([...twin.docIds, ...entry.docIds])];
      if (overlapping(twin.check)) delete twin.check;
      rebuild(twin);
      grossSale(book, twin);
      continue;
    }
    book.entries.push(entry);
    added.push(entry);
    rowIds.push(entry.id);
  }
  reconcileLedger(book);
  return { added, duplicates, rowIds };
}

const OVERLAP = "올린 매출 자료에 이미 들어 있을 수 있어요. 따로 판 돈이면 확인을 눌러 주세요.";
export const isSaleOverlap = (e: Entry) => e.direction === "sale" && (e.check === OVERLAP || e.check === SALES_OVERLAP);

export interface ManualDraft { direction: Entry["direction"]; date: string; merchant: string; total: number; evidence: Evidence }

/** 원본 없이 적은 거래. 같은 날 같은 금액을 두 번 적으면 두 건이다. */
export function addManual(book: Book, { merchant, ...draft }: ManualDraft): Entry {
  const sale = draft.direction === "sale";
  // 산 돈의 부가세는 원본에서 확인해야 공제하므로 짐작하지 않는다.
  const unknown = !sale && ["tax_invoice", "card", "cash_receipt"].includes(draft.evidence);
  const { docIds: _none, ...entry } = toEntry(book, {
    ...draft, merchant: merchant || (sale ? "현금 매출" : "직접 적은 지출"), hint: "", supply: draft.total, vat: 0,
    ...(unknown ? { vatMissing: true } : {}),
  }, "");
  const added: Entry = { ...entry, docIds: [], manual: true };
  if (sale) added.reason = "직접 적은 판 돈이에요.";
  else if (added.evidence === "etc") added.reason = "증빙이 없어 장부에만 남겨요.";
  book.entries.push(added);
  reconcileLedger(book);
  return added;
}

/** 직접 적은 판 돈의 부가세를 과세 유형에 맞추고, 올린 매출 자료와 겹칠 수 있으면 확인 전까지 뺀다. */
export function settleManual(book: Book) {
  const rows = book.entries.filter(entry => entry.manual && entry.direction === "sale");
  if (!rows.length) return;
  const slip = (entry: Entry) => entry.evidence === "card" ? "card" : entry.evidence.startsWith("cash_receipt") ? "cash" : null;
  const sums = new Map<string, number>();
  const daily = new Set<string>();
  for (const e of book.entries) {
    const kind = slip(e) ?? (e.sales && e.evidence === "etc" ? "etc" : null);
    if (!kind || !e.docIds.length || e.direction !== "sale" || e.check || e.use === "personal") continue;
    daily.add(e.date + "/" + e.total);
    if (e.sales?.month) daily.add(e.date.slice(0,7) + "/" + e.total);
    for (const date of [e.date,e.date.slice(0,7)]) {
      for (const key of [date,date+kind]) sums.set(key,(sums.get(key) ?? 0)+e.total);
    }
  }
  const overlaps = (e: Entry) => {
    const month = e.date.slice(0,7);
    if (slip(e)) return sums.has(month+slip(e));
    if (!["etc","simple_receipt"].includes(e.evidence)) return false;
    return [e.date,month].some(date => daily.has(date+"/"+e.total) ||
      ["", "card", "cash", "etc"].some(kind => sums.get(date + kind) === e.total));
  };
  for (const row of rows) {
    if (!row.amountEdited && !row.sources) {
      row.vat = book.profile.taxpayer === "exempt" || row.evidence === "invoice" ? 0 : Math.round(row.total / 11);
      row.supply = row.total - row.vat;
    }
    if (!row.separateSale && !row.docIds.length && overlaps(row)) row.check ??= OVERLAP;
    else if (row.check === OVERLAP) delete row.check;
  }
}

export const entriesFromTable = (book: Book, rows: TableRow[], docId: string): Entry[] =>
  rows.map(({ debit: _debit, bank, ...row }) => {
    const entry = toEntry(book, row, docId);
    if (!bank) return entry;
    entry.bank = true;
    if (entry.reason === HOUSEHOLD || entry.reason.startsWith("지난번에")) return entry;
    if (PAYROLL.test(`${row.merchant} ${row.hint}`)) Object.assign(entry, { account: "payroll", use: "business", reason: "통장에서 보낸 급여예요." });
    // 기부금은 영수증이 있어야 비용이 된다.
    else if (entry.account === "donation") Object.assign(entry, { use: "ask", reason: "기부금 영수증이 있을 때만 비용이 돼요." });
    return entry;
  });

export interface Ingested {
  doc: Pick<Doc, "type" | "status" | "message" | "fields" | "entryCount" | "duplicateCount" | "applied">;
  entries: Entry[];
}

const field = (label: string, value: string | undefined): DocField[] => (value ? [{ label, value }] : []);

/** 정치자금과 고향사랑기부금은 10만원까지 비용이 아니라 세액공제다 (조세특례제한법 제58·76조). */
export const donationKind = (text: string): Entry["donation"] =>
  /정당|후원회|선거관리/.test(text) ? "political" : /고향사랑/.test(text) ? "hometown" : undefined;

/** 종합소득세에 쓰는 간소화 항목. 의료비부터는 성실사업자만 공제받아 그렇다고 답했을 때만 계산된다. */
const BUNDLE_ANSWERS: [keyof Book["answers"], string, (of: (category: BundleCategory) => number) => number][] = [
  ["nationalPension", "국민연금", of => of("publicPension")],
  ["healthInsurance", "건강보험료", of => of("healthInsurance")],
  ["yellowUmbrella", "노란우산", of => of("yellowUmbrella")],
  ["pensionSavings", "연금저축", of => of("pensionSavings")],
  ["retirementPension", "IRP", of => of("retirementPension")],
  ["rentPaid", "월세", of => of("rent")],
  ["medicalSelf", "본인 의료비", of => Math.max(0, of("medical") + of("glasses") - of("medicalRefund"))],
  ["medicalFamily", "가족 의료비", of => Math.max(0, of("medicalFamily") + Math.min(of("postnatal"), POSTNATAL_CAP) - Math.max(0, of("medicalRefund") - of("medical") - of("glasses")))],
  ["educationChild", "자녀 교육비", of => of("education")],
  ["educationUniv", "대학 교육비", of => of("educationUniv")],
];

/** 간소화 자료는 장부의 신고 연도가 달라도 그 자료의 해에 넣는다. 이미 적은 금액은 바꾸지 않는다. */
function ingestBundle(book: Book, found: Extraction): Ingested {
  const label = DOC_LABEL[found.type], year = found.taxYear, bundle = found.bundle ?? [];
  if (found.check || !bundle.length) return failed(found, found.check ?? "간소화 자료인데 항목을 읽지 못했어요. 홈택스에서 받은 PDF 그대로 올려 주세요.");
  if (!year || year < 2000 || year > 2099) return failed(found, "간소화 자료의 귀속연도를 확인할 수 없어 반영하지 않았어요. 원본을 확인해 주세요.");
  if (bundle.some(({ amount }) => !Number.isSafeInteger(amount) || amount < 0 || amount > 1e12)) return failed(found, "간소화 금액을 확인할 수 없어 반영하지 않았어요. 원본을 확인해 주세요.");
  const of = (category: BundleCategory) => bundle.find(item => item.category === category)?.amount ?? 0;
  const rows = BUNDLE_ANSWERS.map(([key, name, read]) => ({ key, name, amount: read(of) })).filter(row => row.amount > 0);
  if (!rows.length) return failed(found, `${label}에 종합소득세에 쓰는 항목이 없어요. 직장인 연말정산이면 위에서 '개인'으로 바꿔서 올려 주세요.`);
  const given = of("donation") + of("political") + of("hometown");
  return fillAnswers(book, found, year, rows, given ? `기부금 ${won(given)}은 기부금 영수증을 올리면 들어가요.` : "");
}

/** 직장도 다니는 사장님의 근로소득 원천징수영수증. 사업소득과 합쳐 신고한다 (소득세법 제70조). */
function ingestWage(book: Book, found: Extraction): Ingested {
  const { pay } = found, year = found.taxYear ?? Number(found.date?.slice(0, 4));
  if (found.check || !pay || pay.gross <= 0) return failed(found, found.check ?? "총급여를 읽지 못했어요. 설정의 '직장 월급'에 적어 주세요.");
  if (!year || year < 2000 || year > 2099) return failed(found, "소득 귀속연도를 원본에서 확인해 주세요.");
  const answers = year === book.period.year ? book.answers : book.pastAnswers?.[year];
  if (answers?.wageGross != null) return failed(found, `${year}년 월급이 이미 있어 덮어쓰지 않았어요. 회사가 둘이면 설정의 '직장 월급'에 더한 금액을 적어 주세요.`);
  return fillAnswers(book, found, year, [
    { key: "wageGross", name: "총급여", amount: pay.gross }, { key: "wageTax", name: "직장에서 낸 소득세", amount: pay.settledTax ?? pay.tax },
    { key: "wagePension", name: "직장 국민연금", amount: pay.pension }, { key: "wageHealth", name: "직장 건강보험", amount: pay.health }, { key: "wageEmployment", name: "고용보험", amount: pay.employment },
  ], pay.settledTax == null ? "결정세액을 찾지 못해 떼인 소득세를 넣었어요. 설정에서 확인해 주세요." : "");
}

/** 강연료·원고료는 여러 곳에서 받는다. 영수증마다 더하고, 지우면 그만큼 뺀다. */
function ingestOther(book: Book, found: Extraction, docId: string): Ingested {
  const { pay } = found, year = found.taxYear ?? Number(found.date?.slice(0, 4));
  if (found.check || !pay || pay.gross <= 0) return failed(found, found.check ?? "강연료·원고료 금액을 읽지 못했어요. 설정의 '강연료·원고료'에 적어 주세요.");
  if (!year || year < 2000 || year > 2099) return failed(found, "소득 귀속연도를 원본에서 확인해 주세요.");
  const answers = year === book.period.year ? book.answers : ((book.pastAnswers ??= {})[year] ??= { ...EMPTY_ANSWERS });
  const income = pay.gross - (pay.cost ?? 0);
  const fields = [...(pay.payer ? [{ label: "준 곳", value: pay.payer }] : []), ...(found.date ? [{ label: "받은 날", value: found.date }] : []),
    { label: "받은 돈", value: won(pay.gross) }, { label: "필요경비", value: won(pay.cost ?? 0) }, { label: "뗀 소득세", value: won(pay.tax) }];
  if (book.docs.some(d => d.id !== docId && d.type === found.type && appliedOf(d).some(a => a.year === year) && JSON.stringify(d.fields) === JSON.stringify(fields)))
    return failed(found, "같은 영수증이 이미 있어 더하지 않았어요. 다른 강연료라면 설정의 '강연료·원고료'에 더한 금액을 적어 주세요.");
  answers.otherIncome = (answers.otherIncome ?? 0) + income;
  answers.otherTax = (answers.otherTax ?? 0) + pay.tax;
  return {
    doc: {
      type: found.type, status: "done", entryCount: 0, duplicateCount: 0,
      message: `${year}년 강연료·원고료에서 비용을 뺀 소득 ${won(income)}을 넣었어요. 합쳐 신고할지는 세금이 적은 쪽으로 골라요.`,
      fields,
      applied: [{ key: "otherIncome", year, amount: income }, { key: "otherTax", year, amount: pay.tax }],
    },
    entries: [],
  };
}

/** 비어 있는 답만 채우고, 자료를 지우면 함께 지울 수 있게 출처를 남긴다. */
function fillAnswers(book: Book, found: Extraction, year: number, rows: { key: keyof Book["answers"]; name: string; amount: number }[], more: string): Ingested {
  const answers = year === book.period.year ? book.answers : ((book.pastAnswers ??= {})[year] ??= { ...EMPTY_ANSWERS });
  const added = rows.filter(row => answers[row.key] == null), kept = rows.filter(row => answers[row.key] != null && answers[row.key] !== row.amount);
  if (!added.length) return failed(found, `${rows.map(row => row.name).join(", ")}${josa(rows.at(-1)!.name, "이가")} 이미 있어 덮어쓰지 않았어요. 원본과 합계를 확인해 주세요.`);
  Object.assign(answers, Object.fromEntries(added.map(row => [row.key, row.amount])));
  return {
    doc: {
      type: found.type, status: "done", entryCount: 0, duplicateCount: 0,
      message: [found.type === "wage_statement" ? `${year}년 월급을 사업소득과 합쳐 계산했어요.` : `${year}년 종합소득세에 쓸 ${added.length}가지를 넣었어요.`,
        kept.length ? `${kept.map(row => row.name).join(", ")}${josa(kept.at(-1)!.name, "은는")} 적어 둔 금액을 그대로 뒀어요.` : "", more].filter(Boolean).join(" "),
      fields: added.filter(row => row.amount).map(row => ({ label: row.name, value: won(row.amount) })),
      applied: added.map(({ key, amount }) => ({ key, year, amount })),
    },
    entries: [],
  };
}

/** 읽은 자료 한 장을 장부에 반영한다. 화면에 보여줄 한 줄 결과를 함께 돌려준다. */
export function ingestExtraction(book: Book, found: Extraction, docId: string, today: string): Ingested {
  const label = DOC_LABEL[found.type];
  const done = (message: string, fields: DocField[] = []): Ingested => ({
    doc: { type: found.type, status: "done", message, fields, entryCount: 0, duplicateCount: 0 },
    entries: [],
  });

  if (found.registration) {
    const got = found.registration;
    changeProfile(book, got);
    const taxpayer = { general: "일반과세자", simplified: "간이과세자", exempt: "면세사업자" }[book.profile.taxpayer];
    return done(`${got.name ?? "사업자"} 정보를 채웠어요.`, [
      ...field("상호", got.name),
      ...field("사업자번호", got.bizNo),
      ...field("대표자", got.owner),
      ...field("업종", [got.bizType, got.bizItem].filter(Boolean).join(" · ")),
      ...field("과세 유형", taxpayer),
    ]);
  }

  const amount = found.amount ?? 0;
  if (amount && found.taxYear && found.taxYear !== book.period.year) {
    return failed(found, `${found.taxYear}년 자료예요. 설정에서 신고 연도를 바꾼 뒤 다시 올려 주세요.`);
  }
  const answer = (key: keyof Book["answers"], text: string): Ingested => {
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 1e12 || found.check) return failed(found, found.check ?? `${label}의 금액을 확인할 수 없어요. 설정에 직접 적어 주세요.`);
    if (!found.taxYear || (key === "vatPrepaid" && (book.profile.taxpayer === "simplified" ? !!found.taxHalf : found.taxHalf !== book.period.half))) {
      return failed(found, "귀속연도나 과세기간을 대조하지 못했어요. 원본 확인 후 해당 기간 설정에 직접 적어 주세요.");
    }
    if (book.answers[key] != null) return failed(found, `${text}${josa(text, "이가")} 이미 있어 덮어쓰지 않았어요. 원본과 합계를 확인해 주세요.`);
    (book.answers as unknown as Record<string, unknown>)[key] = amount;
    const half = key === "vatPrepaid" ? found.taxHalf : undefined;
    const result = done(`${text} ${won(amount)}을 넣었어요.`, [
      ...field("귀속", `${found.taxYear}년${half ? ` ${half}기` : ""}`), ...field("금액", won(amount)),
    ]);
    result.doc.applied = { key, year: found.taxYear, half, amount };
    return result;
  };
  switch (found.type) {
    case "yellow_umbrella": return answer("yellowUmbrella", "노란우산 납입액");
    case "pension_savings": return answer(/IRP|퇴직연금/i.test(found.hint) ? "retirementPension" : "pensionSavings", "연금 납입액");
    case "pension_statement": return answer("nationalPension", "국민연금 납부액");
    case "health_statement": return answer("healthInsurance", "건강보험료");
    case "vat_notice": return answer("vatPrepaid", "이미 고지된 부가세");
    case "income_notice": return answer("incomePrepaid", "중간예납 세액");
    case "unknown": return failed(found, found.check === FOREIGN_RECEIPT ? FOREIGN_RECEIPT : "세금 자료로 보이지 않아요. 글자가 또렷한 사진으로 다시 올려 주세요.");
    case "year_end_bundle": return ingestBundle(book, found);
    case "wage_statement": return ingestWage(book, found);
    case "other_statement": return ingestOther(book, found, docId);
    default:
  }

  let draft: Draft;
  if (found.pay) {
    if (found.pay.gross <= 0) return failed(found, "급여 합계를 읽지 못했어요. 합계가 보이게 다시 올려 주세요.");
    draft = {
      date: found.date ?? today,
      merchant: "직원 급여",
      check: found.check ?? (found.date ? undefined : "급여 귀속일을 확인해 주세요."),
      direction: "purchase",
      evidence: "etc",
      supply: found.pay.gross,
      vat: 0,
      total: found.pay.gross,
      hint: "",
    };
    const entry: Entry = { ...toEntry(book, draft, docId), account: "payroll", use: "business", reason: "급여 자료에서 읽었어요." };
    return finish(book, found, entry, today);
  }
  if (found.type === "lease") {
    return done("임대차계약서를 보관했어요. 월세 세금계산서나 이체 내역을 올리면 비용에 들어가요.");
  }
  if (found.type === "donation_receipt") {
    if (amount <= 0) return failed(found, "기부 금액을 읽지 못했어요. 금액이 보이게 다시 올려 주세요.");
    const entry: Entry = {
      ...toEntry(book, { ...found, date: found.date ?? today, direction: "purchase", evidence: "etc", supply: amount, vat: 0, total: amount, vatMissing: undefined, hint: "" }, docId),
      account: "donation", use: "business", reason: "기부금 영수증",
      check: found.check ?? (!found.date ? "기부일과 금액을 확인해 주세요." : undefined),
    };
    const kind = donationKind(`${found.merchant ?? ""} ${found.hint}`);
    if (kind) entry.donation = kind;
    return finish(book, found, entry, today);
  }

  const ownNo = digits(book.profile.bizNo);
  let direction: Entry["direction"] = "purchase";
  let merchant = found.merchant;
  let merchantNo = found.merchantNo;
  if (found.invoice) {
    const { supplierNo, buyerNo, buyerName, supplierName } = found.invoice;
    if (ownNo && digits(supplierNo) === ownNo) {
      direction = "sale";
      merchant = buyerName ?? "거래처";
      merchantNo = buyerNo;
    } else {
      merchant = supplierName ?? merchant;
      merchantNo = supplierNo;
      if (!ownNo || digits(buyerNo) !== ownNo) {
        found.check ??= "본인 사업자번호를 대조하지 못했어요. 매출·매입 방향과 거래처를 확인해 주세요.";
      }
    }
  } else if (ownNo && digits(merchantNo) === ownNo) {
    // 내 가게에서 끊은 전표
    direction = "sale";
  }
  if (found.total <= 0) return failed(found, found.check ?? "금액을 읽지 못했어요. 합계가 보이게 다시 찍어 주세요.");
  const { type: _type, registration: _r, amount: _a, pay: _p, bundle: _b, debit: _d, invoice, check, ...rest } = found;
  draft = {
    ...rest,
    merchant: merchant || "이름을 못 읽은 가게",
    merchantNo,
    direction,
    date: found.date ?? today,
    electronic: invoice?.electronic,
    grossConfirmed: !invoice && found.vatMissing && !check ? true : undefined,
    check: check ?? (found.date ? undefined : "거래일을 읽지 못했어요. 원본에서 확인해 주세요.") ??
      (direction === "sale" && found.vatMissing ? missingSaleVat : undefined),
  };
  return finish(book, found, toEntry(book, draft, docId), today);
}

function finish(book: Book, found: Extraction, entry: Entry, today: string): Ingested {
  if (!found.date) entry.dateMissing = true;
  if (entry.date > today && !book.demo) entry.check ??= "앞날의 날짜로 읽혔어요. 날짜를 확인해 주세요.";
  const { added, duplicates } = addEntries(book, [entry]);
  const conflict = duplicates ? book.entries.find((row) => row.docIds.includes(entry.docIds[0]!) && row.check)?.check : undefined;
  const fields: DocField[] = [
    ...field("사용처", entry.merchant),
    ...field("날짜", found.date ?? "미확인"),
    ...field("금액", won(entry.total)),
    ...field("부가세", entry.vat ? won(entry.vat) : undefined),
    ...field("분류", entry.use === "personal" ? "개인 지출" : ACCOUNTS[entry.account].label),
  ];
  return {
    doc: {
      type: found.type,
      status: conflict || (entry.check && added.length) ? "check" : "done",
      message: conflict ?? (duplicates
        ? "이미 있는 거래라 원본만 연결했어요."
        : entry.check ?? `${entry.merchant} ${won(entry.total)}`),
      fields,
      entryCount: added.length,
      duplicateCount: duplicates,
    },
    entries: added,
  };
}

function failed(found: Extraction, message: string): Ingested {
  return {
    doc: { type: found.type, status: "failed", message, fields: [], entryCount: 0, duplicateCount: 0 },
    entries: [],
  };
}

export interface EntryPatch {
  date?: string;
  merchant?: string;
  supply?: number;
  vat?: number;
  account?: AccountCode;
  use?: Use;
  confirm?: boolean;
  direction?: Entry["direction"];
  evidence?: Evidence;
  electronic?: boolean | null;
  merchantNo?: string;
  gift?: Entry["gift"];
}

/** 사용자가 고친 내용을 반영하고, 같은 가게의 아직 안 고친 거래에도 똑같이 적용한다. */
export function patchEntry(book: Book, id: string, patch: EntryPatch): { entry: Entry; also: number } | null {
  const entry = book.entries.find((item) => item.id === id);
  if (!entry) return null;
  const { confirm, electronic, merchantNo, ...fields } = patch;
  if (patch.date !== undefined && (patch.date !== entry.date || (confirm && entry.check === DATE_CONFLICT))) {
    if (!entry.manual && entry.docIds.length) entry.sources ??= sourcesOf(entry);
    entry.dateEdited = true;
  }
  if (patch.evidence && (patch.evidence !== entry.evidence || (confirm && entry.check === EVIDENCE_CONFLICT))) entry.evidenceEdited = true;
  if (merchantNo !== undefined) {
    entry.merchantNo = merchantNo || undefined;
    entry.merchantNoEdited = true;
  }
  if (electronic !== undefined) {
    entry.electronic = electronic ?? undefined;
    entry.electronicEdited = true;
  }
  if (electronic !== undefined || merchantNo !== undefined) {
    // 발급 방법이나 번호만 고쳐도 금액·재고 공제의 근거가 사라지지 않게 한다.
    if (!confirm && !Object.keys(fields).length) {
      if (merchantNo !== undefined) reconcileLedger(book);
      return { entry, also: 0 };
    }
  }
  if (entry.gift && patch.gift === undefined && Object.keys(fields).length) entry.gift.deducted = false;
  if (entry.manual || entry.sales || entry.direction === "sale" || overlapping(entry.check) || entry.separateSale) {
    const changed = ["date","direction","evidence","supply","vat"].some(key => key in fields &&
      fields[key as keyof typeof fields] !== entry[key as keyof Entry]);
    if (entry.sales && confirm && entry.check === REFUND_CHECK) entry.sales = { ...entry.sales, refundConfirmed: true };
    else if (entry.sales?.refundConfirmed && changed) delete entry.sales.refundConfirmed;
    if (confirm && (entry.check === OVERLAP || overlapping(entry.check))) entry.separateSale = true;
    else if (changed) delete entry.separateSale;
  }
  // 대조 창은 고치지 않은 금액도 전송한다. 중복 여부에 답한 것만으로 세액을 고정하지 않는다.
  const unchanged = confirm && (entry.manual || entry.grossConfirmed) && entry.direction === "sale" &&
    (patch.supply ?? entry.supply) === entry.supply && (patch.vat ?? entry.vat) === entry.vat && !entry.vatMissing;
  Object.assign(entry, fields);
  if (!unchanged && (patch.supply !== undefined || patch.vat !== undefined)) {
    entry.amountEdited = true;
    entry.total = entry.supply + entry.vat;
    delete entry.vatMissing;
  }
  if (patch.direction === "sale") {
    entry.account = "sales";
    entry.use = "business";
    entry.reason = "매출로 확인했어요.";
  }
  if (patch.direction === "purchase" && entry.account === "sales") entry.account = "etc";
  if (confirm) {
    if (entry.check === APPROVAL_AMOUNT) (entry as CardEntry).confirmedApprovalAmount = entry.total;
    delete entry.check;
    delete entry.dateMissing;
  }
  entry.edited = true;
  reconcileLedger(book);
  let also = 0;
  if ((patch.account || patch.use) && entry.direction === "purchase" && !entry.check) {
    if (entry.use === "ask") entry.use = "business";
    entry.reason = "직접 고른 분류예요.";
    const key = learnedKey(entry);
    if (key) {
      book.learned[key] = { account: entry.account, use: entry.use };
      for (const other of book.entries) {
        if (other.id === id || other.edited || other.check || other.gift || other.direction !== "purchase") continue;
        if ((other as CardEntry).cardPurpose || learnedKey(other) !== key) continue;
        Object.assign(other, book.learned[key], { reason: `${entry.merchant}에서 고른 대로 넣었어요.` });
        also += 1;
      }
    }
  }
  return { entry, also };
}

export const inPeriod = (entry: Entry, period: Period) => {
  const { start, end } = periodRange(period);
  return !entry.check && entry.date >= start && entry.date <= end;
};
export const inYear = (entry: Entry, year: number) => !entry.check && entry.date.startsWith(String(year));

/**
 * 자동 선택은 업로드 순서와 무관하다. 지금 신고할 반기에 거래가 있으면 그 반기, 없으면 최신 거래를 따른다.
 * 1월에 쓴 영수증 한 장이 신고 중인 지난 하반기를 밀어내지 않게 한다. 직접 고른 기간은 유지한다.
 */
export function settlePeriod(book: Book, today?: string): boolean {
  const ready = book.entries.filter((entry) => !entry.check);
  if (book.autoPeriod === false) return false;
  // 2월 초의 면세사업자는 아직 지난해 사업장현황을 신고한다. 빈 장부도 그해를 연다.
  if (today && !book.entries.length && book.autoPeriod && book.profile.taxpayer === "exempt" && today <= filingDay(today.slice(0, 4) + "-02-10")) {
    const year = Number(today.slice(0, 4)) - 1;
    if (book.period.year === year) return false;
    selectPeriod(book, { year, half: 2 }, true);
    return true;
  }
  if (!ready.length) return false;
  // 기존 장부에서 직접 선택 여부를 알 수 없으면 표시 중인 거래를 우선한다.
  if (book.autoPeriod === undefined && ready.some(entry => inPeriod(entry, book.period))) return false;
  const due = today ? defaultPeriod(today) : null;
  // 신고를 마친 반기로는 돌아가지 않는다. 하반기를 마쳤으면 그해 소득세가 남아 그대로 둔다.
  if (due && book.profile.taxpayer === "general" && book.filed?.[vatKey("general", due)] !== undefined) {
    if (due.half === 2 || (book.period.year === due.year && book.period.half === 2)) return false;
    selectPeriod(book, { year: due.year, half: 2 }, true);
    return true;
  }
  const year = Number(today?.slice(0, 4));
  const deadline = book.profile.taxpayer === "exempt" ? "-02-10" : "-01-25";
  const current = today && book.profile.taxpayer !== "general"
    ? ready.filter(e => inYear(e, today <= filingDay(year + deadline) ? year - 1 : year))
    : due ? ready.filter((entry) => inPeriod(entry, due)) : [];
  const latest = (current.length ? current : ready).reduce((a, b) => (a.date > b.date ? a : b));
  if (inPeriod(latest, book.period)) return false;
  selectPeriod(book, periodOf(latest.date), true);
  return true;
}

export function changeAnswers(book: Book, patch: Partial<Book["answers"]>) {
  for (const doc of book.docs) {
    const kept = appliedOf(doc).filter(a => a.year !== book.period.year || !Object.hasOwn(patch, a.key)
      || (a.key === "vatPrepaid" && vatKey(book.profile.taxpayer, book.period) !== a.year + "-" + (a.half ?? "simplified")));
    if (!kept.length) delete doc.applied;
    else if (Array.isArray(doc.applied)) doc.applied = kept;
  }
  Object.assign(book.answers, patch);
}

export function removeDoc(book: Book, docId: string): void {
  for (const { key, year, half, amount } of appliedOf(book.docs.find((doc) => doc.id === docId))) {
    const answers = year === book.period.year ? book.answers : book.pastAnswers?.[year];
    const period = year + "-" + (half ?? "simplified");
    if (key === "vatPrepaid" && period !== vatKey(book.profile.taxpayer, book.period)) {
      if (book.pastVat?.[period] === amount) book.pastVat[period] = null;
    } else if (key === "otherIncome" || key === "otherTax") {
      // 남은 소득이 있으면 뗀 세금 0원은 "떼지 않음"이라 그대로 둔다.
      if (answers?.[key] != null) answers[key] = Math.max(0, answers[key]! - amount) || (key === "otherTax" && answers.otherIncome ? 0 : null);
    } else if (answers?.[key] === amount) Object.assign(answers, { [key]: null });
  }
  book.docs = book.docs.filter((doc) => doc.id !== docId);
  book.entries = book.entries
    .map((entry) => {
      if (!entry.docIds.includes(docId)) return entry;
      const next = { ...entry, docIds: entry.docIds.filter(id => id !== docId) };
      if (next.sources) {
        next.sources = next.sources.filter(s => s.docId !== docId);
        rebuild(next);
        grossSale(book, next);
      }
      return next;
    })
    .filter((entry) => entry.manual || entry.docIds.length > 0);
  reconcileLedger(book);
}

export const profileReady = (profile: Profile) => Boolean(profile.bizNo && profile.name);

/** 매출 파일인데 매입으로 읽었을 때(또는 반대) 한 번에 뒤집는다. */
export function flipDoc(book: Book, docId: string): number {
  let count = 0;
  for (const entry of book.entries) {
    if (entry.edited || entry.docIds.length !== 1 || entry.docIds[0] !== docId) continue;
    const { id, docIds, ...rest } = entry;
    const direction = entry.direction === "sale" ? "purchase" : "sale";
    const next = toEntry(book, { ...rest, direction, hint: "" }, docId);
    Object.assign(entry, next, { id, docIds });
    const missing = "매출 부가세를 확인해 주세요.";
    if (direction === "sale" && entry.vatMissing && !entry.grossConfirmed) entry.check ??= missing;
    if (direction === "purchase" && entry.check === missingSaleVat) delete entry.check;
    if (direction === "purchase" && entry.check === missing) delete entry.check;
    count += 1;
  }
  reconcileLedger(book);
  return count;
}
