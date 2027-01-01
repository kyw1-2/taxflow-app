import { createHash } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  type Book, type Entry, annualRange, businessForms, calculateVat, cardSlips, eligiblePurchase, exemptInvoices, groupInvoices, inScope,
  type InvoiceParty, isBizNo as checkedBizNo, isIncluded, offTenPercent, periodRange, sentLate, simpleVat, vatPeriod, vatRefundBy, vatStatus,
  lettings, letsProperty,
} from "@taxflow/tax-core";
import { DATA_DIR, REPO_ROOT, todayKst } from "./store";

/**
 * 장부로 홈택스 파일변환신고에 올리는 부가가치세 전자신고 파일(.101 일반, .102 간이)을 만든다.
 *
 * 금액은 TaxFlow 계산을 옮기기만 한다. 파일 모양은 vendor/krvat(MIT, 국세청 2026-11 파일설명서)이 만들고,
 * 신고서 칸이 TaxFlow 계산과 하나라도 다르면 파일을 쓰지 않는다. 사실과 다르게 적어야 만들 수 있는 자료는
 * 어림하지 않고 이유를 말하고 멈춘다. 주민등록번호와 파일은 이 컴퓨터의 자료 폴더에만 두고 기록에 남기지 않는다.
 */
export class EfileError extends Error {}

/** 국세청 파일설명서가 환급 계좌로 받는 은행 */
export const BANKS: Record<string, string> = {
  "004": "국민", "088": "신한", "020": "우리", "081": "하나", "011": "농협", "012": "지역농협·축협", "003": "기업", "090": "카카오뱅크",
  "002": "산업", "007": "수협", "023": "SC제일", "027": "씨티", "031": "iM뱅크(대구)", "032": "부산", "034": "광주", "035": "제주",
  "037": "전북", "039": "경남", "045": "새마을금고", "048": "신협", "050": "저축은행",
};

export interface Premises { owned: boolean; tables: number; chairs: number; employees: number }
interface Settings { ownerIdNo?: string; hometaxId?: string; premises?: Premises; bank?: string; account?: string }

const SETTINGS = path.join(DATA_DIR, "hometax-efile.json");
const EFILE_DIR = path.join(DATA_DIR, "efile");
const FILE_NAME = /^\d{18}\.10[12]$/;
const digits = (value: string | undefined) => (value ?? "").replace(/\D/g, "");
const day = (date: string) => `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일`;
/** 숫자 10자리이고 검증번호까지 맞는지. 한 자리 잘못 읽은 번호를 홈택스에 올리기 전에 막는다. */
const isBizNo = (value: string) => /^\d{10}$/.test(value) && checkedBizNo(value);

/** 파일의 칸 크기는 글자 수가 아니라 바이트다(한글 2). 글자 가운데서 자르지 않는다. */
export function fit(text: string, bytes: number) {
  let size = 0, out = "";
  for (const letter of text.normalize("NFC").replace(/\s+/g, " ").trim()) {
    size += letter.charCodeAt(0) < 0x80 ? 1 : 2;
    if (size > bytes) break;
    out += letter;
  }
  return out.trim();
}

async function readSettings(): Promise<Settings> {
  try { return JSON.parse(await readFile(SETTINGS, "utf8")) as Settings; } catch { return {}; }
}

export async function saveEfileSettings(input: Settings) {
  const next = { ...await readSettings() };
  if (input.ownerIdNo) {
    if (digits(input.ownerIdNo).length !== 13) throw new EfileError("주민등록번호 13자리를 적어 주세요.");
    next.ownerIdNo = digits(input.ownerIdNo);
  }
  if (input.hometaxId !== undefined) next.hometaxId = input.hometaxId.trim();
  if (input.premises) next.premises = input.premises;
  if (input.bank) {
    const account = digits(input.account);
    if (!BANKS[input.bank] || !/^\d{6,16}$/.test(account)) throw new EfileError("환급 계좌의 은행과 계좌번호를 확인해 주세요.");
    Object.assign(next, { bank: input.bank, account });
  }
  await mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
  const temp = `${SETTINGS}.${process.pid}.tmp`;
  await writeFile(temp, JSON.stringify(next), { mode: 0o600, flush: true });
  await rename(temp, SETTINGS);
}

/** 저장한 값과 만든 파일을 모두 지운다. 둘 다 주민등록번호가 들어 있다. */
export async function forgetEfile() {
  await Promise.all([rm(SETTINGS, { force: true }), rm(EFILE_DIR + ".stamp", { force: true }), rm(EFILE_DIR, { recursive: true, force: true })]);
}

/** 국세청 설명서 2427줄: 음식·숙박과 일부 서비스업은 사업장현황명세서를 함께 낸다. */
export const needsPremises = (code: string) => (code >= "551000" && code <= "551999") || (code >= "552100" && code <= "553999") || (code >= "930100" && code <= "930902")
  || (code >= "930908" && code <= "930912") || code === "930917" || code === "930919";

// 국세청 파일설명서 II.1.4, 사업장현황명세서. 매출이 없어도 주업종 01은 쓰되 명세서는 붙이지 않는다.
const hasSales = (book: Book) => book.profile.taxpayer === "general"
  ? calculateVat(book).lines["9"]!.supply !== 0 : simpleVat(book).total !== 0;

const names = (entries: { merchant: string }[]) => {
  const list = [...new Set(entries.map(entry => entry.merchant))];
  return list.slice(0, 3).join(", ") + (list.length > 3 ? ` 외 ${list.length - 3}곳` : "");
};

/** 지금 이 장부로 파일을 만들 수 없는 까닭. 만들 수 있으면 null. */
export function efileBlock(book: Book, today = todayKst()): string | null {
  const { profile, answers } = book;
  if (profile.taxpayer === "exempt") return "면세사업자는 부가세 신고 파일이 없어요.";
  const general = profile.taxpayer === "general";
  const { start, end } = general ? vatPeriod(book) : annualRange(book);
  if (end === profile.closeDate) return `폐업한 달의 부가세는 파일로 만들 수 없어요. 홈택스 부가세 신고에서 폐업일을 적고 아래 숫자를 옮겨 적어 주세요.`;
  const form = businessForms(book).find(item => item.id === (general ? "vat" : "vat-simple"));
  if (!form) return "이 기간에는 부가세 신고서가 없어요.";
  if (book.period.year < 2026) return "2026년 신고분부터 만들 수 있어요.";
  if (today <= end) {
    const next = new Date(`${end}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    return `${day(next.toISOString().slice(0, 10))}부터 만들 수 있어요. 신고 기간이 끝나야 해요.`;
  }
  const key = `${book.period.year}-${general ? book.period.half : "simplified"}`;
  const due = [form.due, book.vatFilingDates?.[key] ?? ""].sort().at(-1)!;
  if (today > due) return `신고 기한(${day(due)})이 지났어요. 기한후신고는 가산세를 계산해야 해서 홈택스에서 직접 해 주세요.`;
  // 다른 칸을 다 채운 뒤에 거절하지 않게 먼저 알린다.
  const statement = ownStatement(digits(profile.industryCode)), extra = (general || statement === RENT_STATEMENT) && statement;
  if (extra === RENT_STATEMENT && letsProperty(book)) {
    const lets = lettings(book, book.period);
    if (!lets.length) return "세입자마다 층·면적·보증금을 적는 명세서가 필요해요. 설정의 세입자에 적어 주세요.";
    const lacking = lets.filter(t => !t.name.trim() || t.no.length !== 10 || !t.floor || !t.area || t.deposit === null || t.rent === null);
    if (lacking.length) return `설정의 세입자에서 빈칸을 채워 주세요: ${lacking.map(t => t.name || "이름 없는 세입자").slice(0, 3).join(", ")}${lacking.length > 3 ? ` 외 ${lacking.length - 3}곳` : ""}`;
    const wrong = lets.filter(t => !isBizNo(t.no));
    if (wrong.length) return `설정의 세입자에서 사업자등록번호를 고쳐 주세요. 없는 번호예요: ${names(wrong.map(t => ({ merchant: t.name })))}`;
  } else if (extra) return `이 업종은 ${extra}를 함께 내야 해서 신고 파일을 만들 수 없어요. 홈택스 부가세 신고 화면에서 그 명세서를 쓰고, 나머지는 아래 숫자를 옮겨 적어 주세요.`;
  const rows = book.entries.filter(entry => entry.date >= start && entry.date <= end && entry.use !== "personal" && !isIncluded(entry));
  // HEAD 17·18은 공란 허용. 세금계산서 표지와 계산서 제출자 레코드에만 별도 요건이 있다.
  const taxTable = rows.some(e => e.evidence === "tax_invoice");
  const invoiceTable = rows.some(e => e.evidence === "invoice" && e.direction === "purchase");
  // 아래에서 형식까지 보는 칸은 한 번만 적는다.
  const own = ["sales", "address", "bizNo", "industryCode"];
  const blanks = form.missing.filter(item => !item.optional && !own.includes(item.key)).map(item => item.label);
  const ownNo = digits(profile.bizNo);
  if (ownNo.length !== 10) blanks.push("사업자등록번호 10자리");
  else if (!isBizNo(ownNo)) blanks.push("맞는 사업자등록번호");
  if (!/^\d{6}$/.test(digits(profile.industryCode))) blanks.push("업종코드 6자리");
  if ((invoiceTable || taxTable) && !profile.address.trim()) blanks.push("사업장 주소");
  const phone = digits(profile.phone) || digits(profile.mobile);
  if ((invoiceTable || phone) && !/^\d{7,14}$/.test(phone)) blanks.push("전화번호");
  for (const [label, value] of [["상호", profile.name], ["대표자 이름", profile.owner], ["업태", profile.bizType], ["종목", profile.bizItem]] as const)
    if (!value.trim()) blanks.push(label);
  if (blanks.length) return `먼저 채워 주세요: ${[...new Set(blanks)].join(", ")}`;
  if (form.estimateOnly) return "아직 확인할 내용이 있어요. 아래 안내를 먼저 풀어 주세요.";

  const waiting = rows.filter(entry => entry.check);
  if (waiting.length) return `원본을 확인할 거래가 있어요: ${names(waiting)}`;
  const sales = rows.filter(entry => entry.direction === "sale"), buys = rows.filter(entry => entry.direction === "purchase");
  if (sales.some(entry => entry.evidence === "tax_invoice" && entry.vat === 0))
    return "영세율 매출이 있어요. 따로 내는 명세서가 있어서 홈택스에서 직접 신고해 주세요.";
  if (general && calculateVat(book).held) return "아직 확인할 내용이 있어요. 아래 안내를 먼저 풀어 주세요.";
  if (!general && sales.some(entry => entry.evidence === "tax_invoice" && entry.date <= `${book.period.year}-06-30`))
    return "상반기에 세금계산서를 발급해서 7월 예정신고 내역이 필요해요. 홈택스에서 직접 신고해 주세요.";
  if (!general && simpleVat(book).late.vat) return "늦게 발급한 세금계산서의 가산세가 있어요. 간이과세자는 홈택스에서 아래 숫자를 옮겨 적어 신고해 주세요.";
  // 세액이 공급가액의 10%가 아닌 매출은 신고서에서 추정으로만 계산한다. 확정한 숫자처럼 파일에 넣지 않는다.
  const odd = general ? sales.filter(entry => offTenPercent(entry) && entry.vat !== 0) : [];
  if (odd.length) return `부가세가 공급가액의 10%가 아닌 매출이 있어요: ${names(odd)}. 원본과 금액을 맞춰 주세요.`;
  const invoices = rows.filter(entry => entry.evidence === "tax_invoice" || entry.evidence === "invoice");
  // 합계표의 전자분과 그 외 명세는 서로 바꿔 쓸 수 없다. 구분이 없으면 기존 거래의 증빙 선택으로 연결한다.
  const unknown = invoices.filter(entry => entry.electronic === undefined);
  if (unknown.length) return `내역에서 읽은 값 고치기 → 증빙에서 전자 또는 종이를 골라 주세요: ${names(unknown)}`;
  const nameless = invoices.filter(entry => (entry.electronic === false || sentLate(entry, book)) && ![10, 13].includes(digits(entry.merchantNo).length));
  if (nameless.length) return `종이나 늦게 전송된 세금계산서에는 거래처 사업자등록번호가 필요해요: ${names(nameless)}. 그 거래를 열어 '읽은 값 고치기'에 적어 주세요.`;
  // 전자분은 합계만 적어서 번호를 보지 않는다. 주민등록번호는 2020년 10월부터 검증번호가 없어 자릿수만 본다.
  const misread = invoices.filter(entry => (entry.electronic === false || sentLate(entry, book)) && digits(entry.merchantNo).length === 10 && !isBizNo(digits(entry.merchantNo)));
  if (misread.length) return `거래처 사업자등록번호를 잘못 읽었어요. 없는 번호라 홈택스가 받지 않아요: ${names(misread)}. 그 거래를 열어 '읽은 값 고치기'에서 고쳐 주세요.`;
  const materials = new Set(general ? calculateVat(book).deemed?.slips : []);
  const deductible = (entry: Entry) => materials.has(entry) || vatStatus(entry, book).ok;
  // 등록하지 않은 카드는 카드번호와 가맹점 번호를 모두 적는다. 등록한 카드인 것처럼 합계로 적지 않는다.
  const cards = buys.filter(entry => entry.evidence === "card" && !entry.registered && deductible(entry)
    && !(/^\d{10,19}$/.test((entry.cardNo ?? "").replace(/[\s-]/g, "")) && isBizNo(digits(entry.merchantNo))));
  if (cards.length) return `카드번호나 가맹점 사업자번호가 다 보이지 않는 카드 사용이 있어요: ${names(cards)}. 홈택스에 등록한 카드라면 홈택스의 사업용 카드 내역을 올려 주세요.`;
  const vague = general ? buys.filter(entry => entry.evidence === "tax_invoice" && entry.vat !== 0 && !deductible(entry) && !reasonOf(entry, answers.vehicle)) : [];
  if (vague.length) return `부가세를 돌려받지 못하는 까닭을 정하지 못한 세금계산서가 있어요: ${names(vague)}. 지출 분류를 확인하고, 맞다면 홈택스에서 사유를 직접 선택해 주세요.`;
  return null;
}

/** 공제받지 못할 매입세액명세서의 사유 번호. 모르는 것을 지어내지 않는다. */
function reasonOf(entry: Entry, vehicle: Book["answers"]["vehicle"]) {
  if (entry.serves === "exempt") return "05";
  if (entry.account === "entertain") return "04";
  if (entry.account === "vehicle" && vehicle === "passenger") return "03";
  return null;
}

type Sum = { count: number; supply: number; vat: number };
const total = <T extends Sum>(rows: T[]) => ({ count: rows.reduce((n, row) => n + row.count, 0), supply: rows.reduce((n, row) => n + row.supply, 0), tax: rows.reduce((n, row) => n + row.vat, 0) });
const sumOf = (entries: Entry[]) => ({ count: entries.length, supply: entries.reduce((n, entry) => n + entry.supply, 0), tax: entries.reduce((n, entry) => n + entry.vat, 0) });
const some = <T,>(key: string, list: unknown[], value: () => T) => (list.length ? { [key]: value() } : {});

/** 세금계산서 합계표. 주민등록번호로 주고받은 것은 따로 합친다. */
function taxInvoices({ electronic, paper }: { electronic: InvoiceParty[]; paper: InvoiceParty[] }) {
  const person = (party: InvoiceParty) => digits(party.no).length === 13;
  const sums = (parties: InvoiceParty[]) => ({ partners: parties.length, ...total(parties) });
  const [ep, eb] = [electronic.filter(person), electronic.filter(party => !person(party))];
  const [pp, pb] = [paper.filter(person), paper.filter(party => !person(party))];
  return {
    ...some("electronic", eb, () => sums(eb)), ...some("electronic_individuals", ep, () => sums(ep)), ...some("paper_individuals", pp, () => sums(pp)),
    ...some("paper", pb, () => pb.map(party => ({ business_no: digits(party.no), name: fit(party.name, 30) || "거래처", ...total([party]) }))),
  };
}

function cardPurchases(book: Book) {
  const { cash, registered, details } = cardSlips(book);
  const sum = ({ count, supply, vat }: Sum) => ({ count, supply, tax: vat });
  return {
    ...(registered.count ? { business_card: sum(registered) } : {}),
    ...(cash.count ? { cash_receipt: sum(cash) } : {}),
    ...some("other_cards", details, () => details.map(item => ({ card_no: digits(item.cardNo), supplier_business_no: digits(item.no), ...sum(item) }))),
  };
}

/** TaxFlow 장부 → krvat 입력과, 만들어진 신고서에서 같아야 하는 칸. */
export function efileInput(book: Book, settings: Settings, today: string) {
  const { profile, period } = book;
  const general = profile.taxpayer === "general";
  const { start, end } = general ? periodRange(period) : annualRange(book);
  const code = digits(profile.industryCode);
  const taxpayer = {
    business_no: digits(profile.bizNo), owner_id_no: digits(settings.ownerIdNo), entity: "individual",
    trade_name: fit(profile.name, 30), owner_name: fit(profile.owner, 30), business_address: fit(profile.address, 70),
    business_phone: digits(profile.phone) || digits(profile.mobile), business_type: fit(profile.bizType, 30), business_item: fit(profile.bizItem, 50),
    industry_code: code, hometax_id: settings.hometaxId ?? "",
    ...(/^\d{9,14}$/.test(digits(profile.mobile)) ? { mobile: digits(profile.mobile) } : {}),
    ...(profile.email ? { email: profile.email } : {}),
  };
  const rows = book.entries.filter(entry => inScope(entry, book) && entry.use !== "personal");
  const sales = rows.filter(entry => entry.direction === "sale"), buys = rows.filter(entry => entry.direction === "purchase");
  const gross = (evidence: Entry["evidence"][]) => sales.filter(entry => evidence.includes(entry.evidence) && (!general || entry.vat !== 0)).reduce((n, entry) => n + entry.total, 0);
  const slips = { card: gross(["card"]), cash_receipt: gross(["cash_receipt", "cash_receipt_personal"]) };
  const free = (evidence: Entry["evidence"][]) => sales.filter(entry => general && evidence.includes(entry.evidence) && entry.vat === 0).reduce((n, entry) => n + entry.total, 0);
  const freeSlips = { card: free(["card"]), cash_receipt: free(["cash_receipt", "cash_receipt_personal"]) };
  // 합계표는 인쇄할 때와 같은 번호로 먼저 묶어야 거래처 수와 명세 건수가 일치한다.
  const grouped = { ...book, entries: rows.map(row => ({ ...row,
    merchantNo: row.merchantNo?.replace(/[\s-]/g, ""), cardNo: row.cardNo?.replace(/[\s-]/g, ""),
  })) };
  const saleInvoices = taxInvoices(groupInvoices(grouped, "sale")), buyInvoices = taxInvoices(groupInvoices(grouped, "purchase"));
  const cards = cardPurchases(grouped);
  // 부가가치세법 제5조②. 간이의 annualRange는 이미 개업일부터 시작한다.
  const opened = profile.openDate >= start && profile.openDate <= end ? { start: profile.openDate } : {};
  const base = { taxpayer, written_on: today, ...(needsPremises(code) && settings.premises && hasSales(book) ? { premises: settings.premises } : {}) };
  const tables = { ...some("tax_invoices", Object.keys(buyInvoices), () => buyInvoices) };

  const rentals = letsProperty(book) ? { rentals: { address: fit(profile.address, 70), units: lettings(book, period).map(t => ({
    floor: t.floor, ...(t.unit ? { unit: fit(t.unit, 10) } : {}), area_m2: t.area, tenant: fit(t.name, 30), tenant_no: t.no,
    ...(t.from ? { moved_in: t.from } : {}), ...(t.to ? { moved_out: t.to } : {}), deposit: t.deposit ?? 0, monthly_rent: t.rent ?? 0, rent: t.received })) } } : {};

  if (!general) {
    const vat = simpleVat(book);
    const blocked = buys.filter(entry => entry.evidence === "tax_invoice" && !eligiblePurchase(entry, book).ok);
    const { supply, tax } = sumOf(blocked);
    return {
      input: {
        ...base, taxpayer_type: "simplified", period: { year: period.year, ...opened, preliminary_filed: false },
        sales: {
          by_industry: [{ business_type: fit(profile.bizType, 30), business_item: fit(profile.bizItem, 50), industry_code: code, value_added_rate: Number(vat.rate),
            tax_invoices_gross: vat.invoice, card_cash_gross: vat.slips, other_gross: vat.total - vat.invoice - vat.slips,
            ...(vat.depositInterest ? { excluded_from_income: vat.depositInterest } : {}) }],
          ...some("tax_invoices", Object.keys(saleInvoices), () => saleInvoices),
          ...(vat.slips ? { card_cash: { gross: slips } } : {}),
        },
        ...rentals,
        ...(vat.exemptSales ? { exempt_sales: [{ business_type: fit(profile.bizType, 30), business_item: fit(profile.bizItem, 50), industry_code: code, amount: vat.exemptSales }] } : {}),
        purchases: { ...tables, ...some("cards", Object.keys(cards), () => cards), ...some("non_deductible", blocked, () => ({ supply, tax })),
          ...(vat.sharedCut ? { exempt_share_gross: vat.sharedCut } : {}) },
        credits: { ...(vat.filingCredit ? { efiling: true } : {}), ...(vat.issueCredit ? { card_sales: vat.issueCredit } : {}),
          ...(vat.invoiceCredit ? { e_invoice: { count: vat.sent, credit: vat.invoiceCredit, limit: 1_000_000, small_business: true } } : {}) },
        ...(vat.prepaid ? { prepaid: { preliminary_notice: vat.prepaid } } : {}),
      },
      expect: { "I106000.17": {
        과세표준금액: vat.total, 산출세액: vat.output, "매입세금계산서등공제금액_21.7.1.이후": vat.purchases, "매입세금계산서등공제세액_21.7.1.이후": vat.purchaseCredit,
        면세수입금액합계: vat.exemptSales, 공제세액: vat.credits, "예정부과(신고)세액": vat.prepaid, 실차감납부할세액: vat.payable!,
      } },
      payable: vat.payable!,
    };
  }

  const vat = calculateVat(book), { lines } = vat;
  const assets = (evidence: Entry["evidence"][]) => buys.filter(entry => entry.account === "asset" && evidence.includes(entry.evidence)
    && (entry.evidence === "tax_invoice" || vatStatus(entry, book).ok));
  const [invoiceAssets, cardAssets] = [assets(["tax_invoice"]), assets(["card", "cash_receipt"])];
  const refused = new Map<string, Entry[]>();
  for (const entry of buys) if (entry.evidence === "tax_invoice" && entry.vat !== 0 && !vatStatus(entry, book).ok) {
    const reason = reasonOf(entry, book.answers.vehicle)!;
    refused.set(reason, [...refused.get(reason) ?? [], entry]);
  }
  const exempt = groupInvoices(grouped, "purchase", "invoice");
  const exemptSold = groupInvoices(grouped, "sale", "invoice"), { shared } = vat;
  const exemptSum = (parties: InvoiceParty[]) => ({ partners: parties.length, count: total(parties).count, amount: total(parties).supply });
  const invoiceSide = (side: typeof exempt) => ({
    ...some("electronic", side.electronic, () => exemptSum(side.electronic)),
    ...some("paper", side.paper, () => side.paper.map(party => ({ business_no: digits(party.no), name: fit(party.name, 40) || "거래처", count: party.count, amount: party.supply }))),
  });
  const { deemed } = vat;
  const material = (entries: Entry[]) => ({ partners: new Set(entries.map(entry => digits(entry.merchantNo) || entry.merchant)).size,
    count: entries.length, amount: entries.reduce((n, entry) => n + entry.supply, 0) });
  return {
    input: {
      ...base, taxpayer_type: "general", period: { year: period.year, half: period.half, stage: "final", ...opened },
      sales: {
        ...some("tax_invoices", Object.keys(saleInvoices), () => saleInvoices),
        ...(slips.card || slips.cash_receipt || freeSlips.card || freeSlips.cash_receipt ? { card_cash: { supply: lines["3"]!.supply, tax: lines["3"]!.vat, gross: slips,
          ...(freeSlips.card || freeSlips.cash_receipt ? { exempt: freeSlips } : {}) } } : {}),
        ...(lines["4"]!.supply || lines["4"]!.vat ? { other: { supply: lines["4"]!.supply, tax: lines["4"]!.vat } } : {}),
        // 소득세는 보증금 이자를 따로 셈하므로(소득세법 시행령 제53조③) 수입금액에서 뺀다.
        ...(vat.depositInterest ? { excluded_from_income: vat.depositInterest } : {}),
      },
      ...rentals,
      purchases: {
        ...tables,
        ...some("fixed_assets", invoiceAssets, () => ({ other: sumOf(invoiceAssets) })),
        ...some("non_deductible", [...refused], () => [...refused].map(([reason, entries]) => ({ reason, ...sumOf(entries) }))),
        ...(shared ? { shared: { supply: shared.supply, tax: shared.vat, total_sales: shared.total, exempt_sales: shared.exempt, denied_supply: shared.cut.supply, denied_tax: shared.cut.vat } } : {}),
        ...some("cards", Object.keys(cards), () => ({ ...cards, ...some("fixed_assets", cardAssets, () => ({ other: sumOf(cardAssets) })) })),
        ...(deemed ? { deemed_input: { rate: `${deemed.up}/${100 + deemed.up}`, sales_base: { preliminary: 0, final: deemed.base },
          ...some("by_invoice", deemed.invoices, () => material(deemed.invoices)), ...some("by_card", deemed.slips, () => material(deemed.slips)) } } : {}),
      },
      ...some("exempt_invoices", [exempt, exemptSold].flatMap(side => [...side.electronic, ...side.paper]), () => ({
        ...some("purchases", [...exempt.electronic, ...exempt.paper], () => invoiceSide(exempt)),
        ...some("sales", [...exemptSold.electronic, ...exemptSold.paper], () => invoiceSide(exemptSold)),
      })),
      ...(vat.exemptSales ? { exempt_sales: [{ business_type: fit(profile.bizType, 30), business_item: fit(profile.bizItem, 50), industry_code: code, amount: vat.exemptSales }] } : {}),
      credits: { ...(lines["57"]!.vat ? { efiling: true } : {}), ...(lines["20"]!.vat ? { card_sales: lines["20"]!.vat } : {}),
        ...(lines["58"]!.vat ? { e_invoice: { count: lines["58"]!.count, credit: lines["58"]!.vat, already_used: vat.eInvoiceUsed, limit: 1_000_000, small_business: true } } : {}) },
      ...(lines["24"]!.vat ? { prepaid: { preliminary_notice: lines["24"]!.vat } } : {}),
      ...(lines["29"]!.vat ? { penalties: { items: ([["B3100", lines["65"]!], ["B3200", lines["66"]!]] as const).filter(([, line]) => line.vat)
        .map(([code, line]) => ({ code, base: line.supply, amount: line.vat })) } } : {}),
    },
    expect: { "I103200.17": {
      매출과세세금계산서발급금액: lines["1"]!.supply, 매출과세세금계산서발급세액: lines["1"]!.vat, 매출과세카드현금발행금액: lines["3"]!.supply, 매출과세카드현금발행세액: lines["3"]!.vat,
      매출과세기타금액: lines["4"]!.supply, 매출과세기타세액: lines["4"]!.vat, 과세표준금액: lines["9"]!.supply, 산출세액: vat.outputVat,
      매입세금계산서수취일반금액: lines["10"]!.supply, 매입세금계산서수취일반세액: lines["10"]!.vat, 매입세금계산서수취고정자산금액: lines["12"]!.supply, 매입세금계산서수취고정자산세액: lines["12"]!.vat,
      매입기타공제매입금액: lines["15"]!.supply, 매입기타공제매입세액: lines["15"]!.vat, 공제받지못할매입합계금액: lines["17"]!.supply, 공제받지못할매입합계세액: lines["17"]!.vat,
      공제받지못할매입금액: lines["53"]!.supply, 공제받지못할매입세액: lines["53"]!.vat, 공제받지못할공통매입면세사업금액: lines["54"]!.supply, 공제받지못할공통매입면세사업세액: lines["54"]!.vat,
      면세사업합계수입금액: vat.exemptSales, 계산서교부금액: exemptInvoices(book).sale,
      차감합계금액: lines["18"]!.supply, 차감합계세액: lines["18"]!.vat, "납부(환급)세액": lines["net"]!.vat, 그밖의경감공제세액: lines["19"]!.vat, 그밖의경감공제명세합계세액: lines["63"]!.vat,
      경감공제합계세액: lines["21"]!.vat, 예정고지세액: lines["24"]!.vat, 가산세액계: lines["29"]!.vat, 차감납부할세액: vat.payable, 계산서수취금액: exemptInvoices(book).purchase,
    } },
    payable: vat.payable,
  };
}

/** 파이썬 3.9 이상을 찾는다. 개발 도구가 없는 맥에서 /usr/bin/python3 를 부르면 설치 창이 뜨므로 건너뛴다. */
let python: Promise<string[] | null> | undefined;
async function findPython(): Promise<string[] | null> {
  const mac = process.platform === "darwin";
  const tools = ["/Library/Developer/CommandLineTools/usr/bin/python3", "/Applications/Xcode.app/Contents/Developer/usr/bin/python3"];
  const folders = (process.env.PATH ?? "").split(path.delimiter).filter(folder => folder && !(mac && path.resolve(folder) === "/usr/bin"));
  const found = process.platform === "win32" ? [["py", "-3"], ["python"], ["python3"]]
    : [...folders.map(folder => path.join(folder, "python3")), "/opt/homebrew/bin/python3", "/usr/local/bin/python3", ...(mac ? tools : ["/usr/bin/python3"])]
      .filter(file => existsSync(file)).map(file => [file]);
  for (const command of process.env.TAXFLOW_PYTHON ? [[process.env.TAXFLOW_PYTHON]] : found) {
    const [file, ...args] = command as [string, ...string[]];
    const ok = await new Promise<boolean>(resolve => execFile(file, [...args, "-I", "-c", "import sys; print(sys.version_info >= (3, 9))"],
      { timeout: 10_000, windowsHide: true }, (error, out) => resolve(!error && out.trim() === "True")));
    if (ok) return command;
  }
  return null;
}

interface Reply {
  ok: boolean; filename?: string; bytes?: number;
  issues?: { code: string; severity?: string; message: string; fix?: string }[];
  different?: { name: string; expected: number; got: number }[];
}

async function runKrvat(payload: object): Promise<Reply> {
  const command = await (python ??= findPython());
  if (!command) {
    python = undefined; // 설치한 뒤 다시 누르면 새로 찾는다.
    throw new EfileError("신고 파일을 만들려면 파이썬 3.9 이상이 필요해요. python.org에서 설치한 뒤 다시 눌러 주세요.");
  }
  const [file, ...args] = command as [string, ...string[]];
  return new Promise((resolve, reject) => {
    const failed = () => reject(new EfileError("신고 파일을 만들지 못했어요. 다시 눌러도 같으면 아래 숫자를 홈택스에 옮겨 적어 주세요."));
    // -B: 설치 폴더에 __pycache__ 를 만들지 않는다.
    const child = spawn(file, [...args, "-I", "-B", path.join(REPO_ROOT, "vendor", "krvat", "run.py")],
      { stdio: ["pipe", "pipe", "ignore"], timeout: 30_000, windowsHide: true });
    const out: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stdin.on("error", () => undefined);
    child.on("error", failed);
    child.on("close", () => { try { resolve(JSON.parse(Buffer.concat(out).toString("utf8")) as Reply); } catch { failed(); } });
    child.stdin.end(JSON.stringify(payload));
  });
}

export async function efileView(book: Book) {
  const settings = await readSettings();
  const zeroSales = !hasSales(book);
  const ask = !zeroSales && needsPremises(digits(book.profile.industryCode));
  const block = efileBlock(book), payable = block ? 0 : book.profile.taxpayer === "general" ? calculateVat(book).payable : simpleVat(book).payable ?? 0;
  return {
    ownerIdSet: digits(settings.ownerIdNo).length === 13, hometaxId: settings.hometaxId ?? "", premises: settings.premises ?? null, askPremises: ask,
    ready: digits(settings.ownerIdNo).length === 13 && !!settings.hometaxId && (!ask || !!settings.premises),
    block, zeroSales,
    /** 신고서에 계좌를 적을 수 있는 환급이면 은행을 고르게 한다. 저장한 계좌는 돌려주지 않는다. */
    askAccount: payable < 0 && payable > -50_000_000, accountSet: !!settings.account, banks: BANKS,
  };
}

// 파일명은 같은 날 여러 번 쓸 수 있다. 장부와 설정, 완성된 바이트를 함께 대조한다.
export function efileStamp(filename: string, book: object, settings: object, bytes: Buffer) {
  return createHash("sha256").update(JSON.stringify([filename, book, settings])).update(bytes).digest("hex");
}

const RENT_STATEMENT = "부동산임대공급가액명세서";
/** 장부에 없는 내용(세입자·현금 손님)을 적는 명세서가 꼭 필요한 업종. 목록은 vendor/krvat의 checks.py와 같다. */
const CASH_STATEMENT = new Set(`
  702001 741101 741104 741107 741110 741201 741202 741203 741204 741401 742101 742105 742106 742202
  749904 749906 851101 851102 851103 851113 851114 851211 851212 851219 852000 921505 930901`.trim().split(/\s+/));
export const ownStatement = (code: string) =>
  (code >= "701101" && code <= "701700") || code === "921404" ? RENT_STATEMENT
    : CASH_STATEMENT.has(code) || (code >= "851201" && code <= "851209") ? "현금매출명세서" : "";

export async function buildEfile(book: Book, today = todayKst()) {
  const block = efileBlock(book, today);
  if (block) throw new EfileError(block);
  const settings = await readSettings();
  if (digits(settings.ownerIdNo).length !== 13 || !settings.hometaxId) throw new EfileError("주민등록번호와 홈택스 아이디를 먼저 적어 주세요.");
  const { input: numbers, expect, payable } = efileInput(book, settings, today);
  const notes: string[] = [];
  // 별지 제21호서식 ②: 환급세액이 5천만원 이상이면 신고서에 계좌를 적지 않는다.
  const big = -payable >= 50_000_000, account = payable < 0 && !big && settings.bank && settings.account;
  const input = { ...numbers, ...(account ? { refund_account: { bank_code: settings.bank, account_no: settings.account } } : {}) };
  if (payable < 0) {
    notes.push(`환급금은 ${day(vatRefundBy(book))}까지 들어와요.`);
    if (big) notes.push("환급액이 5천만원 이상이면 세무서에 계좌개설신고서를 따로 내야 해요.");
    else if (!account) notes.push("환급 계좌를 넣지 않았어요. 홈택스에서 신고한 뒤 환급계좌를 등록해 주세요.");
  }
  await mkdir(EFILE_DIR, { recursive: true, mode: 0o700 });
  const made = await runKrvat({ ...input, _out_dir: EFILE_DIR, _expect: expect });
  if (made.different) throw new EfileError(`만든 파일의 ${made.different[0]!.name} 칸이 TaxFlow 계산과 달라서 쓰지 않았어요. 아래 숫자를 홈택스에 옮겨 적어 주세요.`);
  if (!made.ok || !FILE_NAME.test(made.filename ?? "")) {
    const why = (made.issues ?? []).slice(0, 2).map(issue => issue.message).join(" ");
    throw new EfileError(`국세청 파일 규격에 맞지 않아 만들지 않았어요.${why ? ` ${why}` : ""}`);
  }
  const filename = made.filename!;
  // 주민등록번호가 든 파일을 쌓아 두지 않는다. 방금 만든 것만 남긴다.
  for (const old of await readdir(EFILE_DIR)) if (old !== filename) await rm(path.join(EFILE_DIR, old), { force: true });
  const file = path.join(EFILE_DIR, filename);
  const bytes = await readFile(file);
  await writeFile(EFILE_DIR + ".stamp", efileStamp(filename, book, settings, bytes), { mode: 0o600, flush: true });
  return { filename, path: file, payable, notes };
}

export async function readEfile(name: string, book: Book) {
  if (!FILE_NAME.test(name)) return null;
  const stamp = await readFile(EFILE_DIR + ".stamp", "utf8").catch(() => null);
  if (!stamp) return null;
  const bytes = await readFile(path.join(EFILE_DIR, name)).catch(() => null);
  return bytes && stamp === efileStamp(name, book, await readSettings(), bytes) ? bytes : null;
}
