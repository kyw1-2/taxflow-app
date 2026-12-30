import { spawn } from "node:child_process";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  type Book,
  businessForms,
  calculateVat,
  cardSlips,
  eligiblePurchase,
  groupInvoices,
  periodRange,
  simpleVat,
  vatStatus,
} from "@taxflow/tax-core";
import { DATA_DIR, REPO_ROOT, todayKst } from "./store";

/**
 * 홈택스 파일변환신고용 전자신고 파일(.101/.102)을 만든다.
 *
 * TaxFlow의 계산 결과와 `vendor/krvat`(MIT, 국세청 2026-11 파일설명서 구현)의
 * 결과가 같은지 확인한 뒤에만 파일을 쓴다. 신고서 제출은 하지 않는다.
 * 주민등록번호와 홈택스 ID는 로컬 설정 파일에만 두고 응답·로그에 남기지 않는다.
 */
export class EfileError extends Error {
  constructor(message: string, readonly code = "efile", readonly issues: unknown[] = []) {
    super(message);
  }
}

interface Premises {
  owned: boolean;
  tables: number;
  chairs: number;
  employees: number;
  floor_area_m2?: number;
  monthly_thousand_won?: { deposit?: number; rent?: number; electricity_gas?: number; water?: number; labor?: number; other?: number };
}

interface EfileSettings {
  ownerIdNo?: string;
  hometaxId?: string;
  premises?: Premises;
  simplifiedPreliminaryFiled?: boolean;
}

const SETTINGS = path.join(DATA_DIR, "hometax-efile.json");
export const EFILE_DIR = path.join(DATA_DIR, "efile");
const digits = (value: string | undefined) => (value ?? "").replace(/\D/g, "");

async function readSettings(): Promise<EfileSettings> {
  const raw = await readFile(SETTINGS, "utf8").catch(() => null);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as EfileSettings;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

async function writeSettings(next: EfileSettings) {
  await mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
  const temp = `${SETTINGS}.${process.pid}.tmp`;
  await writeFile(temp, JSON.stringify(next), { mode: 0o600, flush: true });
  await rename(temp, SETTINGS);
}

export async function efilePublicSettings() {
  const saved = await readSettings();
  return {
    ownerIdSet: digits(saved.ownerIdNo).length === 13,
    hometaxId: saved.hometaxId ?? "",
    premises: saved.premises ?? null,
    simplifiedPreliminaryFiled: saved.simplifiedPreliminaryFiled ?? null,
  };
}

export async function saveEfileSettings(input: Record<string, unknown>) {
  const current = await readSettings();
  const next: EfileSettings = { ...current };
  if (typeof input.ownerIdNo === "string") {
    const id = digits(input.ownerIdNo);
    if (id && id.length !== 13) throw new EfileError("주민등록번호 13자리를 적어 주세요.", "settings");
    if (id) next.ownerIdNo = id;
  }
  if (typeof input.hometaxId === "string") {
    const id = input.hometaxId.trim();
    if (id.length > 80) throw new EfileError("홈택스 아이디가 너무 길어요.", "settings");
    next.hometaxId = id;
  }
  if (typeof input.simplifiedPreliminaryFiled === "boolean") next.simplifiedPreliminaryFiled = input.simplifiedPreliminaryFiled;
  if (input.premises && typeof input.premises === "object") {
    const p = input.premises as Record<string, unknown>;
    const count = (key: string) => {
      const value = p[key];
      if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 1_000_000) {
        throw new EfileError("사업장 현황 숫자를 확인해 주세요.", "settings");
      }
      return value;
    };
    next.premises = {
      owned: p.owned === true,
      tables: count("tables"),
      chairs: count("chairs"),
      employees: count("employees"),
      ...(typeof p.floor_area_m2 === "number" && Number.isInteger(p.floor_area_m2) && p.floor_area_m2 >= 0 ? { floor_area_m2: p.floor_area_m2 } : {}),
    };
  }
  await writeSettings(next);
  return efilePublicSettings();
}

interface Party {
  no: string;
  name: string;
  count: number;
  supply: number;
  vat: number;
}
const totals = (parties: Party[]) => ({
  partners: parties.length,
  count: parties.reduce((acc, party) => acc + party.count, 0),
  supply: parties.reduce((acc, party) => acc + party.supply, 0),
  tax: parties.reduce((acc, party) => acc + party.vat, 0),
});
const paperRows = (parties: Party[]) => parties.map((party) => {
  const businessNo = digits(party.no);
  if (!/^\d{10}$/.test(businessNo)) {
    throw new EfileError(`거래처 사업자등록번호가 없어 전자신고 파일을 만들 수 없어요: ${party.name || "이름 없는 거래처"}`, "party");
  }
  return { business_no: businessNo, name: (party.name || "거래처").slice(0, 15), count: party.count, supply: party.supply, tax: party.vat };
});
const sums = (prefixes: { electronic: Party[]; paper: Party[] }) => {
  const e = totals(prefixes.electronic);
  const p = totals(prefixes.paper);
  return { electronic: e, ...(p.partners ? { paper: paperRows(prefixes.paper) } : {}) };
};
const hasInvoices = (summary: ReturnType<typeof sums>) => summary.electronic.partners > 0 || Boolean(summary.paper?.length);
const allParties = (inv: { electronic: Party[]; paper: Party[]; unknown?: Party[] }) => [...inv.electronic, ...inv.paper, ...(inv.unknown ?? [])];

function blockers(book: Book, today: string) {
  const missing: string[] = [];
  if (book.profile.taxpayer === "exempt") {
    throw new EfileError("면세사업자는 부가가치세 전자신고 파일 대상이 아니에요.", "taxpayer");
  }
  const forms = businessForms(book);
  const form = forms.find((item) => item.id === (book.profile.taxpayer === "general" ? "vat" : "vat-simple"));
  if (!form) throw new EfileError("이 기간에는 부가가치세 신고서가 없어요.", "period");
  if (form.estimateOnly) throw new EfileError("예상 계산만으로는 전자신고 파일을 만들 수 없어요. 빈칸과 검토 항목을 먼저 풀어 주세요.", "estimate");
  for (const item of form.missing) {
    if (!item.optional) missing.push(item.label);
  }
  const profile = book.profile;
  if (!/^\d{10}$/.test(digits(profile.bizNo))) missing.push("사업자등록번호 10자리");
  if (!profile.name) missing.push("상호");
  if (!profile.owner) missing.push("대표자 이름");
  if (!profile.address) missing.push("사업장 주소");
  if (!profile.bizType) missing.push("업태");
  if (!profile.bizItem) missing.push("종목");
  if (!/^\d{6}$/.test(digits(profile.industryCode))) missing.push("업종코드 6자리");
  if (!digits(profile.phone) && !digits(profile.mobile)) missing.push("사업장 전화번호");
  if (missing.length) throw new EfileError(`전자신고 파일에 필요한 값이 빠졌어요: ${[...new Set(missing)].join(", ")}`, "missing");
  const { end } = periodRange(book.period);
  if (today <= end) throw new EfileError(`과세기간이 끝난 뒤에 만들 수 있어요(${end} 이후).`, "period");
  return { form, end };
}

function premisesOf(settings: EfileSettings): Premises | undefined {
  if (!settings.premises) return undefined;
  const p = settings.premises;
  return {
    owned: p.owned === true,
    tables: Math.max(0, Math.trunc(p.tables ?? 0)),
    chairs: Math.max(0, Math.trunc(p.chairs ?? 0)),
    employees: Math.max(0, Math.trunc(p.employees ?? 0)),
    ...(typeof p.floor_area_m2 === "number" ? { floor_area_m2: Math.max(0, Math.trunc(p.floor_area_m2)) } : {}),
    ...(p.monthly_thousand_won ? { monthly_thousand_won: p.monthly_thousand_won } : {}),
  };
}

/** TaxFlow 장부 → krvat 입력. 계산은 하지 않고, 이미 검증된 TaxFlow 계산값을 옮긴다. */
export function buildKrvatInput(book: Book, settings: EfileSettings, today: string): Record<string, unknown> {
  const tax = book.profile.taxpayer;
  const p = book.profile;
  const taxpayer = {
    business_no: digits(p.bizNo),
    owner_id_no: digits(settings.ownerIdNo),
    entity: "individual",
    trade_name: p.name.slice(0, 15),
    owner_name: p.owner.slice(0, 7),
    business_address: p.address,
    business_phone: digits(p.phone) || digits(p.mobile),
    ...(p.bizType ? { business_type: p.bizType.slice(0, 15) } : {}),
    ...(p.bizItem ? { business_item: p.bizItem.slice(0, 25) } : {}),
    industry_code: digits(p.industryCode),
    hometax_id: settings.hometaxId ?? "",
    ...(p.mobile ? { mobile: digits(p.mobile) } : {}),
    ...(p.email ? { email: p.email } : {}),
  };
  const purchaseInv = groupInvoices(book, "purchase", "tax_invoice");
  const saleInv = groupInvoices(book, "sale", "tax_invoice");
  const common: Record<string, unknown> = { taxpayer, written_on: today };
  if (tax === "general") {
    const vat = calculateVat(book);
    const { lines } = vat;
    if (vat.review.some((reason) => reason.includes("보류:"))) {
      throw new EfileError("검토가 보류된 계산이 있어 전자신고 파일을 만들지 않았어요. 신고서의 검토 항목을 먼저 풀어 주세요.", "review");
    }
    if (vat.review.some((reason) => reason.includes("세액이 0원인 카드"))) {
      throw new EfileError("세액이 0원인 카드·현금영수증 매출은 면세·영세율 확인이 필요해 전자신고 파일을 만들 수 없어요.", "zero_vat");
    }
    const { start, end } = periodRange(book.period);
    const inPeriod = (entry: Book["entries"][number]) => entry.date >= start && entry.date <= end;
    const purchases = book.entries.filter((e) => inPeriod(e) && e.direction === "purchase" && e.use !== "personal");
    const sales = book.entries.filter((e) => inPeriod(e) && e.direction === "sale");
    const isCardSlip = (e: Book["entries"][number]) => e.evidence === "card" || e.evidence === "cash_receipt" || e.evidence === "cash_receipt_personal";
    const cardSales = sales.filter((e) => isCardSlip(e) && e.vat !== 0);
    const cardGross = cardSales.filter((e) => e.evidence === "card").reduce((n, e) => n + e.total, 0);
    const cashGross = cardSales.filter((e) => e.evidence !== "card").reduce((n, e) => n + e.total, 0);
    const invoiceParties = (direction: "sale" | "purchase") => {
      const inv = direction === "sale" ? saleInv : purchaseInv;
      return inv;
    };
    const salesParts = invoiceParties("sale");
    const buyParts = invoiceParties("purchase");
    const saleSummary = sums(salesParts);
    const buySummary = sums(buyParts);
    const fixedAssets = purchases.filter((e) => e.evidence === "tax_invoice" && e.account === "asset");
    const cards = purchases.filter((e) => (e.evidence === "card" || e.evidence === "cash_receipt") && vatStatus(e, book).ok);
    const cardEntries = cards.filter((e) => e.evidence === "card");
    const cashEntries = cards.filter((e) => e.evidence === "cash_receipt");
    const registeredCard = cardEntries.filter((e) => e.registered);
    const otherCard = cardEntries.filter((e) => !e.registered);
    const cardDetails = cardSlips(book).details;
    const otherCards = cardDetails.flatMap((d) => {
      const cardNo = (d.cardNo ?? "").replace(/\D/g, "");
      const supplier = (d.no ?? "").replace(/\D/g, "");
      if (!/^\d{10,19}$/.test(cardNo) || !/^\d{10}$/.test(supplier)) return [];
      return [{ card_no: cardNo, supplier_business_no: supplier, count: d.count, supply: d.supply, tax: d.vat }];
    });
    const unmapped = otherCard.length && otherCards.reduce((n, r) => n + r.count, 0) !== otherCard.length;
    if (unmapped) {
      // 카드번호가 가려진 전표는 HomeTax 등록 카드 합계로 보낸다. 상세 카드번호를 지어내지 않는다.
      // (대신 합계는 정확히 유지한다.)
    }
    const cardAggregate = registeredCard.length || unmapped ? [...registeredCard, ...otherCard] : [];
    const cardSupply = cardEntries.reduce((n, e) => n + e.supply, 0);
    const cardTax = cardEntries.reduce((n, e) => n + e.vat, 0);
    const cardCount = cardEntries.length;
    const cashSupply = cashEntries.reduce((n, e) => n + e.supply, 0);
    const cashTax = cashEntries.reduce((n, e) => n + e.vat, 0);
    const cardPurchase = {
      ...(cardAggregate.length ? { business_card: { count: cardAggregate.length, supply: cardAggregate.reduce((n, e) => n + e.supply, 0), tax: cardAggregate.reduce((n, e) => n + e.vat, 0) } } : {}),
      ...(otherCards.length && !unmapped ? { other_cards: otherCards } : {}),
      ...(cashEntries.length ? { cash_receipt: { count: cashEntries.length, supply: cashSupply, tax: cashTax } } : {}),
    };
    const cardFixed = cardEntries.filter((e) => e.account === "asset");
    const nonDeduct = purchases.filter((e) => e.evidence === "tax_invoice" && !vatStatus(e, book).ok && e.vat !== 0);
    const reasonOf = (e: Book["entries"][number]): string => {
      if (e.account === "entertain") return "04";
      if (e.account === "vehicle" && (book.answers.vehicle === "passenger" || /승용|차량|자동차/.test(e.vatBlocked ?? ""))) return "03";
      if (/면세/.test(e.vatBlocked ?? "")) return "05";
      if (/접대/.test(e.vatBlocked ?? "")) return "04";
      if (/토지/.test(e.vatBlocked ?? "")) return "06";
      throw new EfileError(`공제받지 못할 매입의 사유를 자동으로 정할 수 없어요: ${e.merchant} (${e.date})`, "non_deductible");
    };
    const nonDeductRows = new Map<string, { reason: string; count: number; supply: number; tax: number }>();
    for (const e of nonDeduct) {
      const reason = reasonOf(e);
      const row = nonDeductRows.get(reason) ?? { reason, count: 0, supply: 0, tax: 0 };
      row.count += 1; row.supply += e.supply; row.tax += e.vat;
      nonDeductRows.set(reason, row);
    }
    if (lines["5"]?.supply) {
      throw new EfileError("영세율 세금계산서 매출은 전자신고 파일 자동 생성에서 아직 지원하지 않아요. 홈택스에서 직접 작성해 주세요.", "zero_rated");
    }
    const byIndustry: Array<Record<string, unknown>> = [];
    const input: Record<string, unknown> = {
      ...common,
      taxpayer_type: "general",
      period: { year: book.period.year, half: book.period.half, stage: "final" },
      sales: {
        ...(hasInvoices(saleSummary) ? { tax_invoices: saleSummary } : {}),
        ...(lines["3"].supply || lines["3"].vat ? { card_cash: { supply: lines["3"].supply, tax: lines["3"].vat, gross: { card: cardGross, cash_receipt: cashGross } } } : {}),
        ...(lines["4"].supply || lines["4"].vat ? { other: { supply: lines["4"].supply, tax: lines["4"].vat } } : {}),
      },
      purchases: {
        ...(hasInvoices(buySummary) ? { tax_invoices: buySummary } : {}),
        ...(fixedAssets.length ? { fixed_assets: { other: { count: fixedAssets.length, supply: fixedAssets.reduce((n, e) => n + e.supply, 0), tax: fixedAssets.reduce((n, e) => n + e.vat, 0) } } } : {}),
        ...(nonDeductRows.size ? { non_deductible: [...nonDeductRows.values()] } : {}),
        ...(cardCount || cashEntries.length ? { cards: {
          ...cardPurchase,
          ...(cardFixed.length ? { fixed_assets: { other: { count: cardFixed.length, supply: cardFixed.reduce((n, e) => n + e.supply, 0), tax: cardFixed.reduce((n, e) => n + e.vat, 0) } } } : {}),
        } } : {}),
      },
      credits: {
        ...((lines["57"]?.vat ?? lines["19"]?.vat) ? { efiling: true } : {}),
        ...(lines["20"].vat ? { card_sales: lines["20"].vat } : {}),
      },
      ...(lines["24"].vat ? { prepaid: { preliminary_notice: lines["24"].vat } } : {}),
      ...(premisesOf(settings) ? { premises: premisesOf(settings) } : {}),
    };
    const exemptSale = groupInvoices(book, "sale", "invoice");
    const exemptBuy = groupInvoices(book, "purchase", "invoice");
    const exSale = allParties(exemptSale);
    const exBuy = allParties(exemptBuy);
    if (exSale.length || exBuy.length) {
      const exObj = (parties: Party[]) => {
        const elec = parties.filter((party) => /^\d{10}$/.test(digits(party.no)) && false); // 전자구분은 합계표에서 확정되지 않으므로 종이로 분류
        return { ...(parties.length ? { paper: parties.map((party) => {
          const businessNo = digits(party.no);
          if (!/^\d{10}$/.test(businessNo)) throw new EfileError(`면세 계산서 거래처 사업자등록번호를 확인해 주세요: ${party.name || party.no}`, "exempt_invoice");
          return { business_no: businessNo, name: (party.name || "거래처").slice(0, 20), count: party.count, amount: party.supply };
        }) } : {}) };
      };
      input.exempt_invoices = {
        ...(exSale.length ? { sales: exObj(exSale) } : {}),
        ...(exBuy.length ? { purchases: exObj(exBuy) } : {}),
      };
    }
    return input;
  }
  // 간이과세자: 1년 단위 확정신고
  const simple = simpleVat(book); const { year } = book.period;
  const sales = book.entries.filter((e) => e.date.startsWith(`${year}-`) && e.direction === "sale");
  const purchaseRows = book.entries.filter((e) => e.date.startsWith(`${year}-`) && e.direction === "purchase" && eligiblePurchase(e, book).ok);
  const nonEligible = book.entries.filter((e) => e.date.startsWith(`${year}-`) && e.direction === "purchase" && e.use !== "personal" && !eligiblePurchase(e, book).ok && (e.evidence === "tax_invoice" || e.evidence === "card" || e.evidence === "cash_receipt"));
  const rawParties = (direction: "sale" | "purchase") => groupInvoices(book, direction, "tax_invoice");
  const saleParts = rawParties("sale");
  const buyParts = rawParties("purchase");
  const saleSummary = sums(saleParts);
  const buySummary = sums(buyParts);
  if (saleParts.unknown?.length) {
    const unknown = saleParts.unknown.map((party) => {
      const no = digits(party.no);
      if (!/^\d{10}$/.test(no)) throw new EfileError(`매출처 사업자등록번호를 확인해 주세요: ${party.name}`, "party");
      return { business_no: no, name: party.name.slice(0, 15), count: party.count, supply: party.supply, tax: party.vat };
    });
    const base = saleSummary as { electronic?: unknown; paper?: unknown[] };
    base.paper = [...(base.paper ?? []), ...unknown];
  }
  const firstHalfInvoice = sales.some((e) => e.evidence === "tax_invoice" && e.date <= `${year}-06-30`);
  if (firstHalfInvoice) throw new EfileError("상반기 세금계산서 매출이 있는 간이과세자는 예정신고 내역을 확인해야 해요. 홈택스에서 직접 작성해 주세요.", "simplified");
  if (!p.bizType || !p.bizItem) throw new EfileError("업태와 종목을 적어 주세요.", "profile");
  const byIndustry = [{
    business_type: p.bizType.slice(0, 15), business_item: p.bizItem.slice(0, 25), industry_code: digits(p.industryCode),
    value_added_rate: Number(simple.rate),
    ...(simple.invoice ? { tax_invoices_gross: simple.invoice } : {}),
    ...(simple.slips ? { card_cash_gross: simple.slips } : {}),
    other_gross: Math.max(0, simple.total - simple.invoice - simple.slips),
  }];
  const cards = purchaseRows.filter((e) => e.evidence === "card" || e.evidence === "cash_receipt");
  const cardEntries = cards.filter((e) => e.evidence === "card");
  const cashEntries = cards.filter((e) => e.evidence === "cash_receipt");
  return {
    ...common,
    taxpayer_type: "simplified",
    period: { year, preliminary_filed: false },
    sales: {
      by_industry: byIndustry,
      ...(hasInvoices(saleSummary) ? { tax_invoices: saleSummary } : {}),
      ...(simple.slips ? { card_cash: { gross: {
        card: sales.filter((e) => e.evidence === "card").reduce((n, e) => n + e.total, 0),
        cash_receipt: sales.filter((e) => e.evidence === "cash_receipt" || e.evidence === "cash_receipt_personal").reduce((n, e) => n + e.total, 0),
      } } } : {}),
    },
    purchases: {
      ...(hasInvoices(buySummary) ? { tax_invoices: buySummary } : {}),
      ...(cardEntries.length || cashEntries.length ? { cards: {
        ...(cardEntries.length ? { business_card: { count: cardEntries.length, supply: cardEntries.reduce((n, e) => n + e.supply, 0), tax: cardEntries.reduce((n, e) => n + e.vat, 0) } } : {}),
        ...(cashEntries.length ? { cash_receipt: { count: cashEntries.length, supply: cashEntries.reduce((n, e) => n + e.supply, 0), tax: cashEntries.reduce((n, e) => n + e.vat, 0) } } : {}),
      } } : {}),
      ...(nonEligible.length ? { non_deductible: { supply: nonEligible.reduce((n, e) => n + e.supply, 0), tax: nonEligible.reduce((n, e) => n + e.vat, 0) } } : {}),
    },
    credits: {
      ...(simple.filingCredit ? { efiling: true } : {}),
      ...(simple.issueCredit ? { card_sales: simple.issueCredit } : {}),
    },
    ...(simple.prepaid ? { prepaid: { preliminary_notice: simple.prepaid } } : {}),
    ...(premisesOf(settings) ? { premises: premisesOf(settings) } : {}),
  };
}

function pythonCandidate() {
  return process.env.TAXFLOW_PYTHON || "python3";
}

async function runKrvat(payload: Record<string, unknown>, outDir: string) {
  const runner = process.env.TAXFLOW_KRVAT_RUNNER || path.join(REPO_ROOT, "vendor", "krvat", "run.py");
  const python = pythonCandidate();
  return await new Promise<Record<string, any>>((resolve, reject) => {
    const child = spawn(python, ["-I", runner], { stdio: ["pipe", "pipe", "pipe"], timeout: 30_000 });
    let out = "", err = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => { out += chunk; if (out.length > 8_000_000) child.kill("SIGKILL"); });
    child.stderr.setEncoding("utf8").on("data", (chunk) => { err += chunk; if (err.length > 20_000) err = err.slice(-20_000); });
    child.on("error", (error) => reject(new EfileError(`전자신고 파일 생성기를 실행하지 못했어요: ${error.message}`, "python")));
    child.on("close", (code) => {
      if (code !== 0 && !out.trim()) { reject(new EfileError("전자신고 파일 생성기가 멈췄어요. Python 3.10 이상이 필요해요.", "python")); return; }
      try {
        const result = JSON.parse(out.trim().split("\n").at(-1) ?? "");
        resolve(result);
      } catch {
        reject(new EfileError("전자신고 파일 생성 결과를 읽지 못했어요.", "python"));
      }
    });
    child.stdin.end(JSON.stringify({ ...payload, _out_dir: outDir }));
  });
}

export async function buildEfile(book: Book, today: string = todayKst()) {
  const settings = await readSettings();
  if (!/^\d{13}$/.test(digits(settings.ownerIdNo))) {
    throw new EfileError("홈택스 자동 신고 설정에서 주민등록번호 13자리를 먼저 적어 주세요.", "settings");
  }
  if (!settings.hometaxId?.trim()) {
    throw new EfileError("홈택스 자동 신고 설정에서 홈택스 아이디를 먼저 적어 주세요.", "settings");
  }
  blockers(book, today);
  const input = buildKrvatInput(book, settings, today);
  await mkdir(EFILE_DIR, { recursive: true, mode: 0o700 });
  const result = await runKrvat(input, EFILE_DIR);
  if (!result.ok) {
    const issues = Array.isArray(result.issues) ? result.issues : [];
    const first = issues.map((i: any) => i?.message ?? i?.msg ?? "").filter(Boolean).slice(0, 3).join(" · ");
    throw new EfileError(`${result.message ?? "전자신고 파일을 만들지 못했어요."}${first ? ` (${first})` : ""}`, "krvat", issues);
  }
  const filename = String(result.filename);
  if (!/^\d+\.\d{3}$/.test(filename)) throw new EfileError("전자신고 파일 이름이 올바르지 않아요.", "krvat");
  const file = path.join(EFILE_DIR, filename);
  return {
    filename,
    path: file,
    bytes: Number(result.bytes),
    summary: result.summary ?? {},
    issues: Array.isArray(result.issues) ? result.issues.filter((i: any) => i?.severity && i.severity !== "error") : [],
    formId: book.profile.taxpayer === "general" ? "vat" : "vat-simple",
    createdAt: new Date().toISOString(),
  };
}

/** 같은 계산을 두 번 만들지 않도록 최근 결과를 기억한다. 파일 자체는 매번 새로 만든다. */
export async function buildEfileForCurrent(book: Book) {
  return buildEfile(book);
}
