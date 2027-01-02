import { depositInterest, letsProperty } from "./rent";
import { inYear } from "./ledger";
import { needsCheck, SALES_INCLUDED } from "./sales";
import { afterClosing, appliedOf, vatPeriod, closingDue, filingDay, type Book, type Entry } from "./model";
import { cardIssueRule, vatFilingCredit } from "./rates";
import { calculateVat, consumerReview, consumerTrade, eInvoiceDuty, eligiblePurchase, lateInvoices, timelyInvoices, servesOf, supplyDay, VAT_CLOSING_REVIEW, vatClosingConflict } from "./tax";

export const industries = {
  "15": "소매·재생재료 수집 판매·음식점",
  "20": "제조·농림어업·소화물 전문 운송",
  "25": "숙박",
  "30": "건설·운수창고·정보통신·기타 서비스(인물사진·행사영상 포함)",
  "40": "금융보험 관련·전문과학기술·시설관리·사업지원·임대·부동산",
};
type Rate = keyof typeof industries;

// 국세청 업종별 간편장부 작성 사례와 통신판매·공유숙박 안내에 명시된 코드만 사용한다.
const industryCodes: Record<string, Rate> = {
  "525101": "15", "525102": "15", "552101": "15", "522071": "15", "222102": "20",
  "551002": "25", "551007": "25", "452106": "30", "453000": "30", "602310": "30",
  "922202": "30", "924903": "30", "701201": "40",
};
function activity(b: Book) {
  return [b.profile.bizType, b.profile.bizItem].join("/").replace(/[\sㆍ·,]/g, "");
}

// 단순 '서비스'나 코드 앞자리만으로는 업종을 확정할 수 없다.
export function sector(b: Book) {
  // '숙박 및 음식점업'은 음식점과 숙박업이 함께 쓰는 표준산업분류 이름이라 종목으로 가린다.
  const own = b.profile.bizItem.replace(/\s/g, "");
  const text = activity(b).replace("숙박및음식점업", !own ? "" : /숙박|여관|호텔|모텔|민박|펜션|게스트하우스|생활형/.test(own) ? "숙박업" : "음식점업");
  const rates = new Set<Rate>();
  const code = industryCodes[b.profile.industryCode];
  if (Object.hasOwn(industryCodes, b.profile.industryCode) && code) rates.add(code);
  if (/소매(?!중개)|재생용?재료수집|음식점|한식점|커피전문점|(?<!스터디|키즈|만화|보드게임|애견|고양이|PC|피씨)카페|제과점|음식업/.test(text)) rates.add("15");
  const parcel = /소화물전문운송/;
  const photo = /인물사진|행사용?영상촬영/;
  if (/제조|농업|임업|어업|농림어업/.test(text) || parcel.test(text)) rates.add("20");
  if (/숙박|여관업|민박업|호텔업/.test(text)) rates.add("25");
  if (/건설|정보통신|미용업|미용실|네일|세탁업|세탁소|그밖의서비스|기타서비스|기타개인서비스|교육서비스|여가관련서비스/.test(text) ||
    (!parcel.test(text) && /운수|창고업|화물운송/.test(text)) || photo.test(text)) rates.add("30");
  if (/금융및?보험관련|보험관련서비스|사업시설관리|사업지원|임대서비스|부동산관련|부동산중개/.test(text) || letsProperty(b) ||
    (!photo.test(text) && /전문과학|기술서비스업/.test(text))) rates.add("40");
  // 업태가 하나로 분명하면 종목의 '농업용', '건설용', '음식점용' 같은 말로 다른 업종을 더하지 않는다.
  const plain = ({ 소매: "15", 제조: "20", 건설: "30" } as const)[b.profile.bizType.replace(/\s|업$/g, "") as "소매"];
  if (plain && rates.has(plain) && (!code || code === plain) && !/소매|음식점/.test(plain === "15" ? "" : own.replace(/음식점용/g, ""))) return { mixed: false, rate: plain };
  const mixed = rates.size > 1;
  return { mixed, rate: mixed ? undefined : [...rates][0] ?? b.answers.simpleIndustry };
}

export function annualRange(book: Book) {
  const year = book.period.year;
  const start = year + "-01-01";
  const open = book.profile.openDate;
  const closed = book.profile.closeDate ?? "", shut = closed >= start && closed <= year + "-12-31";
  // 사업장현황신고는 폐업해도 다음 해 2월 10일까지다.
  return { start: open > start ? open : start, end: shut ? closed : year + "-12-31",
    due: shut && book.profile.taxpayer !== "exempt" ? closingDue(closed) : filingDay(String(year + 1) + (book.profile.taxpayer === "exempt" ? "-02-10" : "-01-25")) };
}

/** 신고서와 기한에 표시할 기간. 반기 중 개업했으면 그날부터 표시한다. */
export function filingRange(book: Book) {
  if (book.profile.taxpayer !== "general") return annualRange(book);
  const range = vatPeriod(book);
  return book.profile.openDate > range.start ? { ...range, start: book.profile.openDate } : range;
}

export const simpleOther = (v: Pick<ReturnType<typeof simpleVat>, "total" | "invoice" | "slips">) => v.total - v.invoice - v.slips;
export const gross = (rows: Entry[]) => rows.reduce((n, e) => n + e.total, 0);
/** 그해 장사한 달수. 새로 열었거나 닫은 해의 매출은 열두 달로 환산한다 (제69조③). */
const months = ({ profile: { openDate, closeDate } }: Book, year: number) =>
  (closeDate?.startsWith(year + "-") ? Number(closeDate.slice(5, 7)) : 12) - (openDate?.startsWith(year + "-") ? Number(openDate.slice(5, 7)) - 1 : 0);
const perThousand = (n: number, rate: number) => Number(BigInt(n) * BigInt(rate) / 1000n);
const slip = (e: Entry) => e.evidence === "card" || e.evidence.startsWith("cash_receipt");

// 제36조의2의 적용기간은 납부의무 면제 판정 연도와 다르다.
function reference(b: Book, year: number) {
  if (b.profile.openDate >= (year + 1) + "-01-01") return "영수증";
  const rows = b.entries.filter(e => e.direction === "sale" && e.date.startsWith(year + "-") && e.check !== SALES_INCLUDED);
  if (!rows.length || rows.some(e => e.check)) return "기준 자료 없음";
  const sales = gross(rows);
  const limit = letsProperty(b) || /과세유흥/.test(activity(b)) ? 48_000_000 : year < 2023 ? 80_000_000 : 104_000_000;
  if (sales >= limit * months(b, year) / 12) return "과세유형 전환 확인";
  return sales >= 4_000_000 * months(b, year) ? "세금계산서 원칙" : "영수증";
}

function issueRules(book: Book) {
  const year = book.period.year;
  const consumer = book.answers.consumerFacing ?? (consumerTrade(book) ? true : null);
  return { consumer, halves: [reference(book, year - 2), reference(book, year - 1)] };
}

export function needsConsumerAnswer(book: Book) {
  if (book.answers.consumerFacing !== null || book.profile.taxpayer === "exempt") return false;
  if (book.profile.taxpayer === "general") return calculateVat(book).review.includes(consumerReview);
  return simpleVat(book).consumerNeeded;
}

export function annualReview(book: Book) {
  const { start, end } = annualRange(book);
  const review: string[] = [];
  if (vatClosingConflict(book)) review.push(VAT_CLOSING_REVIEW);
  const types = new Set(book.docs.filter(d => d.type === "business_registration" && d.status === "done")
    .flatMap(d => d.fields.filter(f => f.label === "과세 유형").map(f => f.value)));
  if (types.size > 1 || book.answers.taxpayerChanged) review.push("과세 유형이 바뀌었거나 등록증마다 달라요. 바뀐 해에는 앞뒤 기간을 나눠 신고해야 해서 여기서는 셈하지 않아요.");
  if (start > end || book.entries.some(e => inYear(e, book.period.year) && e.direction === "sale" && e.date < start))
    review.push("개업일과 매출 날짜를 확인해 주세요.");
  if (book.entries.some(e => e.gift?.date.startsWith(book.period.year + "-"))) review.push("재고를 직접 쓰거나 남에게 준 내역이 있어요. 여기서는 셈하지 않으니 따로 확인해 주세요.");
  return review;
}

export function simpleVat(book: Book, trace?: Map<string,Entry[]>) {
  const { year } = book.period;
  const { rate, mixed } = sector(book);
  const { end, due } = annualRange(book);
  const { consumer, halves } = issueRules(book);
  // 제36조①: 직전 연도 공급대가가 4,800만원 이상이면 간이과세자도 세금계산서가 원칙이다. 시행령 제73조③: 소비자 상대 업종은 요구받을 때 발급한다.
  const issuing = halves.flatMap((rule, i) => rule === "세금계산서 원칙" ? [["상반기", "하반기"][i]!] : []);
  const notes = issuing.length ? [`${issuing.length === 2 ? "올해는" : issuing[0] + "에는"} 세금계산서를 발급하는 간이과세자예요.${consumer ? " 소비자 상대 가게라 사업자 손님이 달라고 할 때 발급하면 돼요." : ""}`] : [];
  const blocked = annualReview(book);
  if (end === book.profile.closeDate) notes.push("폐업할 때 남은 재고와 장비는 시가로 매출에 넣어야 해요. 살 때 부가세를 공제받은 것만요. 여기에는 넣지 않았어요.");
  if (mixed) blocked.push("업종마다 부가가치율이 달라요. 매출을 업종별로 나눠 주세요.");
  else if (!rate) blocked.push("등록증의 업종을 골라 주세요.");
  if (year < 2022) blocked.push("간이과세 신고는 2022년부터 셈해요.");
  else if (halves.includes("과세유형 전환 확인")) blocked.push("지난 매출로 보면 일반과세로 바뀌는 해일 수 있어요. 세무서에서 받은 유형 전환 안내를 확인해 주세요.");
  const rows = book.entries.filter(e => inYear(e, year) && !afterClosing(e, book));
  // 간이과세자는 영수증에 부가세를 따로 적지 않으므로(제36조①) 부가세 0원만으로 면세라고 볼 수 없다. 계산서로 판 것만 면세다.
  const sold = rows.filter(e => e.direction === "sale"), sales = sold.filter(e => e.evidence !== "invoice");
  const invoiced = sales.filter(e => e.evidence === "tax_invoice");
  const slips = sales.filter(slip);
  const interest = depositInterest(book, book.period);
  const total = gross(sales) + interest.supply;
  const bought = rows.filter(e => eligiblePurchase(e, book).ok);
  // 시행령 제111조⑦: 과세와 면세에 함께 쓴 매입은 과세공급대가 ÷ 총공급대가만큼만 공제 대상이다. 부가세를 내고 산 상품·재료는 과세 몫으로 본다.
  const exemptSales = gross(sold.filter(e => e.evidence === "invoice")), shared = exemptSales <= 0 || total <= 0 ? 0 : gross(bought.filter(e => servesOf(e, book) === "shared"));
  const sharedCut = shared > 0 ? Math.floor(shared * exemptSales / (total + exemptSales)) : 0;
  const purchases = gross(bought) - sharedCut;
  if (invoiced.some(e => !e.vat || e.vatMissing))
    blocked.push("부가세가 없는 세금계산서 매출이 있어요. 영세율인지 확인해 주세요. 영세율은 아직 셈하지 않아요.");
  if (exemptSales < 0) blocked.push("면세로 판 것보다 취소한 금액이 많아요. 취소 내역을 확인해 주세요.");
  if (!Number.isSafeInteger(total) || !Number.isSafeInteger(purchases) || total < 0 || purchases < 0)
    blocked.push("취소한 금액이 원래 거래보다 많아요. 취소 내역을 확인해 주세요.");
  // 확인된 첫 매출일보다 늦게 개업할 수는 없다. 최단 영업기간으로도 면제면 날짜를 추정할 필요가 없다.
  const minMonths = sales.reduce((n, e) => Math.max(n, 13 - Number(e.date.slice(5, 7))), 1);
  if (!book.profile.openDate && total >= minMonths * 4_000_000 && total < 48_000_000 && !book.entries.some(e => !e.check && e.date < year + "-01-01"))
    blocked.push("부가세를 안 내도 되는지 알려면 개업일이 필요해요.");
  const review: string[] = [];
  if (book.entries.some(e => e.date.startsWith(year + "-") && needsCheck(e))) review.push("확인 중인 거래는 합계에서 뺐어요.");
  if (interest.ask) review.push(interest.ask);
  if (interest.supply) notes.push(`매출에는 세입자 보증금의 이자 ${interest.supply.toLocaleString("ko-KR")}원이 들어 있어요.`);
  if (exemptSales && slips.length) notes.push("계산서로 판 것만 면세로 셌어요. 카드·현금영수증으로 판 면세 상품은 구분할 수 없어 과세 매출에 들어 있어요.");
  if (sharedCut) notes.push(`면세 매출이 있어서 월세·전기처럼 함께 쓴 비용 ${shared.toLocaleString("ko-KR")}원 중 ${sharedCut.toLocaleString("ko-KR")}원은 공제에서 뺐어요. 과세 상품에만 쓴 비용은 그 거래를 열어 바꾸고, 모두 그렇다면 설정의 '면세 상품에도 함께 쓴 비용'에서 바꿔 주세요.`);
  const prepaid = book.answers.vatPrepaid ?? 0;
  const notice = book.docs.some(d => appliedOf(d).some(a => a.key === "vatPrepaid" && !a.half && a.year === year));
  if (invoiced.some(e => e.date <= year + "-06-30")) {
    notes.push("상반기에 세금계산서를 발급했다면 " + filingDay(year + "-07-25") + "까지 한 번 신고해야 해요. 그때 신고한 세금만 (26)에 넣어 주세요.");
    if (book.answers.vatPrepaid == null || notice)
      blocked.push("상반기 세금계산서가 있어요. 고지서 금액 말고 7월에 신고한 세금을 적어 주세요.");
  }
  const issuedRows = slips.filter(e => consumer || halves[Number(e.date.slice(5, 7)) > 6 ? 1 : 0] === "영수증");
  const issued = gross(issuedRows);
  const filingDate = book.vatFilingDates?.[year + "-simplified"] ?? due;
  if (filingDate <= end || filingDate > due) blocked.push(`신고일이 신고 기간을 벗어났어요. ${end.slice(0, 4)}년이 끝난 뒤부터 ${due} 사이로 고쳐 주세요.`);
  const exempt = total < 4_000_000 * months(book, year);
  if (exempt && total + exemptSales >= 4_000_000 * months(book, year)) review.push("과세 매출만 세어 납부 면제로 봤어요. 면세 매출까지 더하면 연 4,800만원이 넘으니 세무서에 확인해 주세요.");
  if (exempt && notice) blocked.push("낼 부가세가 없는 해예요. 고지서만으로는 실제로 냈는지 알 수 없으니 7월에 낸 금액을 적어 주세요.");
  const output = blocked.length ? 0 : perThousand(total, Number(rate));
  const purchaseCredit = blocked.length ? 0 : perThousand(purchases, 5);
  // 납부면제면 뺄 세액이 없다. 국세청 파일설명서도 이때 전자신고 공제(310)를 받지 않는다.
  const filingCredit = book.answers.selfFiling === false || exempt ? 0 : Math.min(vatFilingCredit(year, filingDate), Math.max(0, output - purchaseCredit));
  // 제63조④ 및 법률 제19194호 부칙 제3조: 2023.7.1. 이후 공급분부터, 영수증 발급기간 제외.
  const mine = book.profile.openDate >= year + "-01-01" ? [] : invoiced.filter(e => halves[Number(e.date.slice(5, 7)) > 6 ? 1 : 0] !== "영수증");
  const sentRows = timelyInvoices(mine.filter(e => e.date >= "2023-07-01"));
  const sent = sentRows.length;
  if (trace) {
    trace.set("13",sales).set("15",bought).set("20",sentRows).set("22",issuedRows);
    trace.set("24",[...bought,...issuedRows,...sentRows]).set("payable",[...sold,...bought]);
    trace.set("37",sold.filter(e => e.evidence === "invoice"));
    trace.set("세금계산서 발급",invoiced).set("카드·현금영수증 발행",slips);
    trace.set("기타 매출",sales.filter(e => !slip(e) && e.evidence !== "tax_invoice"));
  }
  // 영 제89조①: 반기별 영수증 판정과 달리 전년도 공급가액(면세 포함)을 본다.
  const priorSupply = sent ? book.entries.reduce((n, e) => e.direction === "sale" && inYear(e, year - 1) ? n + e.supply : n, 0) : 0;
  const room = exempt ? 0 : Math.max(0, output - purchaseCredit - filingCredit);
  const invoiceCredit = priorSupply >= 300_000_000 ? 0 : Math.min(room, 1_000_000, sent * 200);
  // 제46조②·제63조⑥: 발행공제 전 잔액이 없으면 업종에 관계없이 공제액은 0원이다.
  // 다른 사유로 계산을 보류한 0은 확정된 잔액이 아니므로 기존 질문을 유지한다.
  const noRoom = !blocked.length && output <= purchaseCredit + filingCredit + invoiceCredit;
  const consumerNeeded = consumer === null && !noRoom &&
    slips.some(e => halves[Number(e.date.slice(5, 7)) > 6 ? 1 : 0] !== "영수증");
  if (consumerNeeded && !blocked.length) blocked.push("카드·현금영수증 발행 공제 대상인지 골라 주세요.");
  // 제68조의2①: 늦게 발급한 가산세(제60조②1)는 일반과세자와 같다. 납부의무 면제(제69조①)는 제63조② 세액만이라 가산세는 남는다.
  const late = blocked.length ? { vat: 0, count: 0, supply: 0 } : lateInvoices(book, mine, due, trace).issued;
  if (late.vat) notes.push(`${supplyDay(end)}의 다음 달 10일이 지나서 발급한 세금계산서 ${late.count}장의 가산세 ${late.vat.toLocaleString("ko-KR")}원을 넣었어요.`);
  if (!blocked.length) notes.push(...eInvoiceDuty(book, mine, due));
  if (!blocked.length && invoiceCredit) notes.push(`전자세금계산서 ${sent}장의 발급 공제 ${invoiceCredit.toLocaleString("ko-KR")}원을 넣었어요. 발급세액공제신고서도 함께 내요. 신고 파일로 내면 들어 있어요.`);
  else if (!blocked.length && room && priorSupply < 300_000_000 && mine.some(e => e.date >= "2023-07-01" && e.electronic && !(e.issuedOn && e.sentOn)))
    notes.push("전자세금계산서를 보내서 받는 공제는 홈택스의 세금계산서 목록을 올리면 넣어요.");
  const rule = cardIssueRule(year);
  const issueCredit = Math.min(Math.max(0, output - purchaseCredit - filingCredit - invoiceCredit), rule.cap,
    perThousand(Math.max(0, issued), Math.round(rule.rate * 1000)));
  const credits = Math.min(output, purchaseCredit + filingCredit + invoiceCredit + issueCredit);
  const payable = blocked.length ? null : (exempt ? 0 : output - credits) - prepaid + late.vat;
  if (payable !== null && exempt) notes.push(`매출이 적어 낼 부가세가 없어요.${late.vat ? " 가산세만 내요." : ""} 신고는 해야 해요.${prepaid || book.answers.vatPrepaid == null ? " 7월에 낸 부가세가 있으면 돌려받아요." : ""}`);
  return { rate, total, exemptSales, sharedCut, depositInterest: interest.supply, notice, invoice: gross(invoiced), slips: gross(slips), issued, output, purchases, purchaseCredit, filingCredit,
    consumerNeeded, sent, invoiceCredit, issueCredit, credits, late, prepaid, exempt, payable, notes, review: [...blocked, ...review] };
}

/** 제19호 뒷면 작성방법 3. 같은 매출의 카드와 계산서는 계산서에 한 번만 적는다. */
export function annualEvidence(e: Entry, book: Book) {
  if (book.profile.taxpayer !== "exempt" || e.edited) return e.evidence;
  const invoice = e.sources?.find(s => s.evidence === "invoice" || s.evidence === "tax_invoice");
  return invoice?.evidence ?? e.evidence;
}

/** 과세기간이 끝난 다음 달 11일까지 전송해야 합계표의 전자분이다 (부가가치세법 제54조②). 면세 계산서 합계표도 같은 날로 나눈다. */
export function sentLate(entry: Entry, book: Book): boolean {
  if (!entry.electronic || !entry.sentOn) return false;
  const first = book.profile.taxpayer === "general" && entry.date.slice(5, 7) <= "06";
  const year = Number(entry.date.slice(0, 4));
  return entry.sentOn > filingDay(first ? `${year}-07-11` : `${year + 1}-01-11`);
}

export function exemptStatus(book: Book, trace?: Map<string,Entry[]>) {
  const rows = book.entries.filter(e => inYear(e, book.period.year));
  const sales = rows.filter(e => e.direction === "sale");
  const buys = rows.filter(e => e.direction === "purchase" && e.use === "business");
  const amount = (kind: Entry["evidence"]) => {
    const group = sales.filter(e => annualEvidence(e, book) === kind);
    trace?.set(kind,group);
    return gross(group);
  };
  const invoice = amount("invoice");
  const card = amount("card");
  const cash = amount("cash_receipt") + amount("cash_receipt_personal");
  const total = gross(sales);
  const eligible = buys.filter(e => ["invoice", "tax_invoice", "card", "cash_receipt", "cash_receipt_personal"].includes(annualEvidence(e, book)));
  const received = (kind: Entry["evidence"], electronic: boolean) => {
    const group = eligible.filter(e => annualEvidence(e, book) === kind && (sentLate(e, book) ? false : e.electronic) === electronic);
    trace?.set(kind + "/" + electronic,group);
    return gross(group);
  };
  const slips = eligible.filter(e => !annualEvidence(e, book).endsWith("invoice"));
  if (trace) {
    trace.set("수입금액",sales).set("적격증명 수취 합계",eligible).set("카드·현금영수증 매입",slips);
    trace.set("현금영수증",[...trace.get("cash_receipt")!,...trace.get("cash_receipt_personal")!]);
    trace.set("기타 매출",sales.filter(e => !["invoice","card","cash_receipt","cash_receipt_personal"].includes(annualEvidence(e,book))));
  }
  const blocked = annualReview(book);
  if (sales.some(e => annualEvidence(e, book) === "tax_invoice")) blocked.push("세금계산서 매출이 있어요. 면세사업자는 세금계산서를 발급하지 않으니 증빙이나 과세 유형을 고쳐 주세요.");
  const review = [...blocked];
  if (rows.some(e => annualEvidence(e, book).endsWith("invoice") && e.electronic === undefined))
    review.push("계산서가 전자인지 종이인지 적혀 있지 않아요. 합계와 내역이 맞는지 봐 주세요.");
  return { hold: blocked.length > 0, total, invoice, card, cash, other: total - invoice - card - cash, proof: gross(eligible),
    paper: received("invoice", false), electronic: received("invoice", true),
    taxPaper: received("tax_invoice", false), taxElectronic: received("tax_invoice", true),
    slips: gross(slips), review };
}
