import type { DocType, Evidence, Profile } from "./model";
import { findBizNos, findDates, formatBizNo, isBizNo, isRealDate, parseWon } from "./parse";

/**
 * OCR이나 PDF에서 뽑은 "줄 단위 글"을 받아 어떤 자료인지 알아내고 숫자를 뽑는다.
 * 순수 함수라 이미지 없이 글만으로 시험할 수 있다.
 */
export interface Extraction {
  type: DocType;
  taxYear?: number;
  taxHalf?: 1 | 2;
  evidence: Evidence;
  merchant: string;
  merchantNo?: string;
  date: string | null;
  supply: number;
  vat: number;
  total: number;
  approvalNo?: string;
  cardNo?: string;
  /** 체크카드·직불카드 */
  debit?: boolean;
  hint: string;
  vatMissing?: boolean;
  check?: string;
  invoice?: {
    supplierNo?: string;
    supplierName?: string;
    buyerNo?: string;
    buyerName?: string;
    electronic: boolean;
  };
  registration?: Partial<Profile>;
  /** 납입증명서·고지서처럼 금액 하나가 전부인 자료 */
  amount?: number;
  pay?: PayInfo;
  bundle?: BundleItem[];
  /** 간소화 자료에 있지만 이 앱이 계산하지 않는 항목의 제목 */
  bundleGaps?: string[];
  /** 간소화 자료에 나온 자녀·부모 나이의 가족 생년월일 */
  bundleFamily?: string[];
}

export interface PayInfo {
  payer: string;
  payerNo?: string;
  gross: number;
  tax: number;
  settledTax?: number;
  /** 기타소득 원천징수영수증의 필요경비 */
  cost?: number;
  /** 사업소득 원천징수영수증의 업종구분 여섯 자리 */
  industry?: string;
  /** 근로소득 원천징수영수증의 근무기간 마지막 날. 이직한 해에 지금 회사를 가린다. */
  until?: string;
  pension: number;
  health: number;
  employment: number;
}

export type BundleCategory =
  | "card"
  | "debit"
  | "cash"
  | "market"
  | "transit"
  | "culture"
  | "medical"
  | "medicalFamily"
  | "medicalRefund"
  | "glasses"
  | "postnatal"
  | "insurance"
  | "insuranceDisabled"
  | "leaseLoan"
  | "mortgage"
  | "education"
  | "donation"
  | "rent"
  | "pensionSavings"
  | "retirementPension"
  | "educationSpecial"
  | "educationSelf"
  | "educationUniv"
  | "political"
  | "hometown"
  | "personalPension"
  | "youthFund"
  | "employeeStock"
  | "growthFund"
  | "housingSavings"
  | "publicPension"
  | "healthInsurance"
  | "yellowUmbrella";

export interface BundleItem {
  category: BundleCategory;
  amount: number;
}

const compact = (text: string) => text.replace(/\s+/g, "");

/** OCR이 흔히 틀리는 숫자 표기를 바로잡는다: "12. 727" → "12,727" */
export function tidyLine(line: string): string {
  let text = line
    .replace(/[０-９]/g, (digit) => String(digit.charCodeAt(0) - 0xff10))
    .replace(/[．]/g, ".")
    .replace(/[：]/g, ":")
    .replace(/[，]/g, ",")
    .replace(/[￦₩]/g, " ")
    .trim();
  for (let i = 0; i < 3; i += 1) {
    text = text.replace(/(?<![\d.\-/])(\d{1,3}(?:,\d{3})*)\s?[,.]\s?(\d{3})(?![\d])(?!\s?[./-]\s?\d{1,2}(?!\d))/g, "$1,$2");
  }
  return text;
}

/** 금액으로 볼 수 있는 숫자만 고른다. 날짜·전화·사업자번호·승인번호는 뺀다. */
export function amountsIn(line: string): number[] {
  const cleaned = line
    .replace(/(?:승\s*인|주문|가맹점|단말기?|거래|전표|카드|사업자|등록|회원)\s*(?:번\s*호|NO\.?)\s*[:#]?\s*[\d*X-]+/gi, " ")
    .replace(/(?<!\d)\d{4}-[\d*X]{2,4}-[\d*X]{2,4}-[\d*X]{3,4}(?!\d)/gi, " ")
    .replace(/(?:19|20)\d{2}\s*년(?:\s*\d{1,2}\s*월(?:\s*\d{1,2}\s*일)?)?/g, " ")
    .replace(/(?<!\d)20[1-4]\d(?:0[1-9]|1[012])(?:0[1-9]|[12]\d|3[01])(?!\d)/g, " ")
    .replace(/\d{3}-\d{2}-\d{5}/g, " ")
    .replace(/\d{2,4}\s*[-)]\s*\d{3,4}\s*-\s*\d{4}/g, " ")
    .replace(/(20)?\d{2}\s*[./-]\s*\d{1,2}\s*[./-]\s*\d{1,2}/g, " ")
    .replace(/\d{1,2}:\d{2}(:\d{2})?/g, " ")
    .replace(/\d+\s*%/g, " ");
  const found: number[] = [];
  for (const match of cleaned.matchAll(/(?<![\d,*])([-−△▲]?)\s?(\d{1,3}(?:,\d{3})+|\d{1,8})(?![\d,*])/g)) {
    const value = parseWon(match[2]);
    if (value !== null) found.push(match[1] ? -value : value);
  }
  return found;
}

const LABELS = {
  total:
    /합계금액|총합계|합계|총액|총금액|결제금액|결제대상금액|승인금액|받을금액|받은금액|판매금액|판매합계|거래금액|청구금액|이용금액|사용금액|매출금액|납부금액|총결제|TOTAL|^일?금(?=[\d,]+원)/i,
  supply:
    /공급가액|공급가|과세물품가액|과세물품|과세금액|과세매출|과세공급|부가세과세|과세합계|물품가액|순매출/,
  vat: /부가가치세|부가세(?!과세)|세액|VAT|V\.A\.T|^세금(?!계산서|포함)/i,
  free: /면세물품|면세금액|면세매출|면세합계|비과세/,
  tip: /봉사료/,
};

const NOISE = /^[\s\-=_*.·1lI|]+$/;

function labelledField(lines: string[], label: RegExp, avoid?: RegExp) {
  for (let i = 0; i < lines.length; i += 1) {
    const packed = compact(lines[i]!);
    if (!label.test(packed) || (avoid && avoid.test(packed))) continue;
    // 라벨 뒤에 있는 숫자만 본다. 띄어쓰기가 끼어 있어도 찾도록 글자 단위로 맞춘다.
    const after = sliceAfter(lines[i]!, label);
    const here = amountsIn(after);
    if (here.length > 0) return { value: here[here.length - 1]!, text: after };
    // 제목 줄 아래에 값이 따로 있는 영수증
    const next = lines[i + 1];
    if (next && !/[가-힣]{2,}/.test(next)) {
      const below = amountsIn(next);
      if (below.length === 1) return { value: below[0]!, text: after + " " + next };
    }
  }
  return null;
}

function labelled(lines: string[], label: RegExp, avoid?: RegExp): number | null {
  return labelledField(lines, label, avoid)?.value ?? null;
}

function sliceAfter(line: string, label: RegExp): string {
  let packed = "";
  const map: number[] = [];
  for (let i = 0; i < line.length; i += 1) {
    if (/\s/.test(line[i]!)) continue;
    packed += line[i];
    map.push(i);
  }
  const match = packed.match(label);
  if (!match || match.index === undefined) return line;
  const end = match.index + match[0].length;
  return end >= map.length ? "" : line.slice(map[end]);
}

const foreignMoney = /[$€£¥]\s?\d|\d\s?(?:USD|EUR|JPY|GBP|CNY)|(?:USD|EUR|JPY|GBP|CNY)\s?\d/i;
export const FOREIGN_RECEIPT = "외화로 적힌 영수증이에요. 원화 금액이 나오는 카드 이용내역을 올려 주세요.";

interface Money {
  supply: number;
  vat: number;
  total: number;
  vatMissing?: boolean;
  check?: string;
}

const nearVat = (vat: number, base: number) => Math.abs(vat - base) <= Math.max(1, base * 0.002);

const brokenDigits = /\d[OoIl|]|[OoIl|][\d,]|\d원?[-−]$/;

/** 품목 이름(10l, 3Mol)이나 표의 세로줄이 아니라, 금액 길이의 숫자에 글자가 섞인 것만 본다. */
const brokenAmount = /(?<![A-Za-z\d,])(?=[\d,]*[OoIl])(?=[\d,OoIl]*\d)[\d,OoIl]{4,}(?![A-Za-z\d,])/;

/** 같은 필드가 반복되거나 숫자가 잘렸을 때 마지막 숫자 하나만 채택하지 않는다. */
function suspectField(lines: string[], label: RegExp, avoid?: RegExp): boolean {
  const amounts = new Set<number>();
  for (const [i, line] of lines.entries()) {
    const packed = compact(line);
    if (!label.test(packed) || avoid?.test(packed)) continue;
    let after = sliceAfter(line, label);
    const next = lines[i + 1];
    if (!/\d/.test(after) && next && !/[가-힣]{2,}/.test(next) && amountsIn(next).length === 1) after = next;
    if (brokenDigits.test(after) || /\d[.,](?!\d{3}(?:\D|$))|\(\s*\d/.test(after)) return true;
    const values = amountsIn(after);
    if (values.length > 1 || (!values.length && /\d/.test(after))) return true;
    if (values.length) amounts.add(values[0]!);
  }
  return amounts.size > 1;
}

export function reconcileMoney(lines: string[]): Money {
  // 한 줄에 나란히 인쇄된 금액, 승인번호, 잔액을 별개의 칸으로 읽는다.
  lines = lines.flatMap((line) => line.split(/(?<=\d원?)\s*(?=(?:공급가|부\s*가|세액|면세|봉사료|합\s*계|총액|결제|승인|카드번호|잔액|포인트|거스름돈|VAT))/i));
  const ignoreTotal = /세액|공급가|과세|면세|할인|소계|중간합계|포인트|누적|받은금액|SUBTOTAL/i;
  const field = labelledField(lines, /총결제금액|결제금액|승인금액|받을금액|최종합계/, /할인|취소전/) ??
    labelledField(lines, LABELS.total, ignoreTotal);
  if (field && foreignMoney.test(field.text)) return { total: 0, supply: 0, vat: 0, check: FOREIGN_RECEIPT };
  const total = field?.value ?? null;
  const supply = labelled(lines, LABELS.supply, LABELS.free);
  const vat = labelled(lines, LABELS.vat, /포함|합계금액/);
  const free = labelled(lines, LABELS.free) ?? 0;
  const tip = labelled(lines, LABELS.tip) ?? 0;
  // 카드 전표는 '판매금액 + 부가세 + 봉사료 = 합계'로 찍힌다. 판매금액을 또 하나의 합계로 보지 않는다.
  if (supply === null && vat !== null && vat > 0) {
    const totalLine = (line: string) => LABELS.total.test(compact(line)) && !ignoreTotal.test(compact(line));
    const amountOf = (line: string) => totalLine(line) ? amountsIn(sliceAfter(line, LABELS.total)) : [];
    const [low, high, more] = [...new Set(lines.flatMap(amountOf))].sort((a, b) => a - b);
    if (low && high && more === undefined && low + vat + free + tip === high) {
      return reconcileMoney(lines.map((line) => amountOf(line)[0] === low ? `공급가액 ${low}` : line));
    }
  }
  const every = lines.filter((line) => !/번호|카드No|포인트|마일리지|잔액|거스름|전화|TEL|일시|일자|단말/i.test(compact(line)))
    .flatMap(amountsIn).filter((value) => value >= 100);
  const conflict = "공급가액·부가세와 합계가 맞지 않아요. 원본과 비교해 주세요.";
  if (total !== null && total <= 0) return { supply: 0, vat: 0, total: 0, check: "취소·0원 거래는 자동 반영하지 않아요." };
  if (suspectField(lines, LABELS.total, ignoreTotal) || suspectField(lines, LABELS.supply, LABELS.free) ||
    suspectField(lines, LABELS.vat, /포함|합계금액/) || suspectField(lines, LABELS.tip) || suspectField(lines, LABELS.free)) {
    const candidate = total ?? supply ?? 0;
    return { total: candidate, supply: candidate, vat: 0, vatMissing: true, check: "금액이 여러 개이거나 숫자 형식이 불분명해요. 원본과 비교해 주세요." };
  }
  if (total !== null && vat !== null && (vat < 0 || vat > total / 11 + 1)) {
    return { total, vat: 0, supply: total, vatMissing: true, check: conflict };
  }

  if (total !== null && supply !== null && vat !== null) {
    if (supply >= 0 && free >= 0 && tip >= 0 && supply + vat + free + tip === total) {
      return { supply: total - vat, vat, total };
    }
    return { supply: total - vat, vat, total, check: conflict };
  }
  if (total !== null && vat !== null && vat > 0 && vat < total / 5) {
    // 면세 물건이 섞이면 부가세가 총액의 1/11보다 작을 수 있다.
    if (vat <= total / 11 + 1) return { supply: total - vat, vat, total };
  }
  if (total === null && supply !== null && vat !== null && nearVat(vat, supply / 10)) {
    return { supply: supply + free + tip, vat, total: supply + vat + free + tip };
  }

  // 라벨을 못 읽었을 때: 서로 맞아떨어지는 세 숫자(공급가+세액=합계)를 찾는다.
  const sorted = [...new Set(every)].sort((a, b) => b - a);
  for (const sum of sorted) {
    if (total !== null && sum !== total) continue;
    const tax = sorted.find((value) => nearVat(value, sum / 11) && sorted.includes(sum - value));
    if (tax && vat !== 0) return { supply: sum - tax, vat: tax, total: sum, check: "금액이 흐려서 다른 숫자로 맞춰 봤어요. 원본과 같은지 봐 주세요." };
  }
  if (total !== null && total > 0) {
    if (supply !== null && supply + free + tip !== total) return { supply: total, vat: 0, total, vatMissing: true, check: conflict };
    return { supply: total, vat: 0, total, vatMissing: free !== total && vat !== 0 };
  }
  const largest = sorted.find((value) => value % 10 === 0) ?? sorted[0] ?? 0;
  return {
    supply: largest,
    vat: 0,
    total: largest,
    vatMissing: true,
    check: largest > 0 ? "합계 줄을 못 찾아 가장 큰 금액을 넣었어요." : "금액을 읽지 못했어요. 원본을 보고 적어 주세요.",
  };
}

const NAME_LABEL =
  /(?:가맹점명|가맹점|상호명|상호|업체명|매장명|점포명|판매자|업소명|사업장명|요양기관명칭|요양기관명|의료기관명)\s*[:)\]]?\s*(.+)$/;
const NOT_NAME =
  /^일?금\s*[\d,]|영수증|귀하|귀중|매출전표|신용카드|체크카드|현금|승인|전표|고객용|가맹점용|재발행|사업자|대표|주소|전화|TEL|일시|날짜|금액|합계|단말|카드|주문|테이블|환영|감사|\bNO\b|번호|^[^\p{L}]*$|^\d/iu;

function cleanName(raw: string): string {
  return raw
    .replace(/(?:대표자?|성명|사업자|전화|TEL|주소|번호).*$/i, "")
    .replace(/\d{3}-\d{2}-\d{5}/g, "")
    .replace(/^(?!\((?:주|유|사|재)\))[\s:()[\]·*\-|]+|[\s:([\]·*\-|]+$/g, "")
    .trim()
    .slice(0, 40);
}

export function findMerchant(lines: string[]): string {
  for (const line of lines) {
    const match = line.match(NAME_LABEL);
    if (!match) continue;
    const name = cleanName(match[1]!);
    if (name.length >= 2 && !/^\d+$/.test(name)) return name;
  }
  const head = lines.slice(0, 7);
  for (const line of head) {
    const name = cleanName(line);
    if (name.length >= 2 && !NOT_NAME.test(name) && /[\p{L}]{2,}/u.test(name)) return name;
  }
  return "";
}

function findOnlyDate(lines: string[]): string | null {
  // 출력일·승인번호 안의 날짜가 잘못 읽힌 거래일을 대신하지 않게 한다.
  const transaction = /거래일|승인일|판매일|작성일|작성연월일|공급연월일|공급일(?!반)|결제일|이용일|구매일|진료일|조제일|기부일|납입일|납부일/;
  const labelled = lines.filter((line) => transaction.test(compact(line)));
  const candidates = labelled.length ? labelled : lines.filter((line) => !/번호|출력|발급|발행|인쇄|유효기간|납부기한|생년월일/.test(compact(line)));
  const dates = new Set<string>();
  for (const line of candidates) {
    const found = findDates(line);
    if (labelled.length && !found.length) return null;
    found.forEach((date) => dates.add(date));
  }
  return dates.size === 1 ? [...dates][0]! : null;
}

function afterLabel(lines: string[], label: RegExp, stop?: RegExp): string {
  for (const line of lines) {
    if (!label.test(compact(line))) continue;
    let value = sliceAfter(line, label).replace(/^[\s:)\]·]+/, "").trim();
    if (stop) value = value.replace(new RegExp(`\\s*(?:${stop.source}).*$`), "").trim();
    if (value) return value.replace(/^\((?!(?:주|유|사|재)\))[^)]*\)\s*:?\s*/, "").trim();
  }
  return "";
}

export function detectType(text: string): DocType {
  const t = compact(text);
  if (/소득(?:[·ㆍ・･.]?세액|\(세액\))공제증명서류|소득공제증명서류|연말정산간소화/.test(t)) return "year_end_bundle";
  if (/근로소득원천징수영수증/.test(t)) return "wage_statement";
  if (/사업소득원천징수영수증|거주자의사업소득|사업소득지급명세서/.test(t)) return "freelance_statement";
  if (/기타소득(?:원천징수영수증|지급명세서)|거주자의기타소득/.test(t)) return "other_statement";
  if (/진료비.{0,8}(영수증|계산서)|약제비.{0,8}(영수증|계산서)|요양기관/.test(t)) return "medical_receipt";
  if (/교육비납입증명|수업료납입|등록금납입|교육비납부/.test(t)) return "education_receipt";
  if (/사업자등록증/.test(t) && /개업|일반과세자|간이과세자|면세사업자/.test(t)) return "business_registration";
  if (/세금계산서/.test(t) && /공급받는자|공급자/.test(t)) return "tax_invoice";
  if (/계산서/.test(t) && /공급받는자/.test(t) && /공급가액/.test(t)) return "invoice";
  if (/임대차계약/.test(t)) return "lease";
  if (/급여명세|급여대장|임금명세|급여지급|급여내역|급상여/.test(t)) return "payroll";
  if (/노란우산|소기업소상공인공제/.test(t)) return "yellow_umbrella";
  if (/기부금영수증/.test(t)) return "donation_receipt";
  if (/(연금저축|퇴직연금|개인형IRP|연금납입).*(확인|증명|내역)|연금납입확인/.test(t)) return "pension_savings";
  if (/예정고지|예정부과/.test(t) && /부가가치세/.test(t)) return "vat_notice";
  if (/중간예납/.test(t)) return "income_notice";
  if (/(국민연금|연금보험료).*(납부|확인|증명)/.test(t) && !/건강보험료/.test(t)) return "pension_statement";
  if (/(건강보험|장기요양).*(납부|확인|증명)/.test(t)) return "health_statement";
  if (/현금영수증|현금\(지출증빙\)|현금\(소득공제\)/.test(t)) return "cash_receipt";
  if (/신용카드|체크카드|카드매출|카드번호|승인번호|일시불|할부|매출전표|IC승인|신용승인/.test(t)) return "card_receipt";
  if (/영수증|합계|받을금액|결제금액|거래금액/.test(t)) return "simple_receipt";
  return "unknown";
}

function extractInvoice(lines: string[], base: Extraction): Extraction {
  const text = lines.join("\n");
  const numbers = findBizNos(text);
  const names: string[] = [];
  for (const line of lines) {
    if (!/상\s*호/.test(line)) continue;
    for (const match of line.matchAll(/상\s*호\s*(?:\(\s*법\s*인\s*명\s*\)|\(법인명\))?\s*[:]?\s*(.*?)(?=\s*(?:성\s*명|대\s*표|상\s*호)|$)/g)) {
      const name = cleanName(match[1] ?? "");
      if (name.length >= 2) names.push(name);
    }
    if (names.length >= 2) break;
  }
  let supply = 0;
  let vat = 0;
  let total = 0;
  let date = base.date;
  let check: string | undefined;
  let missing = false;
  for (let i = 0; i < lines.length; i += 1) {
    const packed = compact(lines[i]!);
    // 2027년 7월 1일부터 '작성 연월일'이 '공급 연월일'로 바뀐다 (부가가치세법 제32조①4, 법률 제22149호 부칙).
    if (/작성|공급연월일|공급일(?!반)|공급(?=공급가액)/.test(packed) && /공급가액/.test(packed)) {
      for (const line of [lines[i]!, lines[i + 1] ?? "", lines[i + 2] ?? ""]) {
        const [found] = findDates(line);
        const values = amountsIn(line).filter((value) => Math.abs(value) >= 100);
        if (found && values.length >= 1) {
          date = found;
          if (brokenAmount.test(line)) check = "세금계산서의 공급가액·세액·합계를 확인해 주세요.";
          supply = values[0]!;
          vat = base.type === "invoice" ? 0 : (values[1] ?? 0);
          total = supply + vat;
          missing = base.type === "tax_invoice" && values[1] === undefined;
          break;
        }
      }
      if (total) break;
    }
  }
  if (!total) {
    const money = reconcileMoney(lines);
    ({ supply, vat, total, check } = money);
    missing = base.type === "tax_invoice" && !!money.vatMissing;
  }
  const printed = labelled(lines, /합계금액|총합계/);
  if (missing || (printed !== null && printed !== total) || (vat !== 0 && !nearVat(vat, supply / 10))) {
    check = "세금계산서의 공급가액·세액·합계를 확인해 주세요.";
  }
  const itemLine = lines.find((line) => /품\s*목/.test(line));
  const item = itemLine ? (lines[lines.indexOf(itemLine) + 1] ?? "") : "";
  return {
    ...base,
    evidence: base.type === "invoice" ? "invoice" : "tax_invoice",
    date,
    supply,
    vat,
    total,
    vatMissing: missing || undefined,
    check: total > 0 ? check : "금액을 읽지 못했어요. 원본을 보고 적어 주세요.",
    approvalNo: compact(text).match(/승인번호:?(\d{8}-?[\da-zA-Z]{8}-?[\da-zA-Z]{8})/)?.[1],
    hint: item.replace(/[\d,]+/g, " ").trim(),
    merchant: names[0] ?? base.merchant,
    merchantNo: numbers[0],
    invoice: {
      supplierNo: numbers[0],
      supplierName: names[0],
      buyerNo: numbers[1],
      buyerName: names[1],
      electronic: /전자세금계산서|전자계산서|승인번호/.test(compact(text)),
    },
  };
}

function extractRegistration(lines: string[]): Partial<Profile> {
  const text = lines.join("\n");
  const stop = /성명|생년|개업|법인|사업장|대표/;
  const [bizNo] = findBizNos(text);
  const openLine = lines.find((line) => /개업/.test(compact(line)));
  const birthLine = lines.find((line) => /생년월일/.test(compact(line)));
  const packed = compact(text);
  const office = lines.map((line) => compact(line).match(/([가-힣]{1,6})세무서장/)?.[1]).find(Boolean);
  const type = afterLabel(lines, /업태/, /종\s*목/);
  const item = afterLabel(lines, /종목/, /생산|발급|공동/);
  return Object.fromEntries(
    Object.entries({
      bizNo,
      name: afterLabel(lines, /(?:상호|단체명|법인명)(?:\([^)]*\))?/, stop),
      owner: afterLabel(lines, /(?:성명|대표자)(?:\([^)]*\))?/, /생년|개업|주민/).replace(/\s/g, ""),
      birth: birthLine ? registrationDate(birthLine) : "",
      openDate: openLine ? registrationDate(openLine) : "",
      address: afterLabel(lines, /사업장소재지|사업장주소|소재지/),
      bizType: type,
      bizItem: item,
      industryCode: packed.match(/업종코드[:：]?(\d{6})(?!\d)/)?.[1],
      taxOffice: office ?? "",
      taxpayer: /간이과세자/.test(packed)
        ? "simplified"
        : /면세사업자/.test(packed)
          ? "exempt"
            : /일반과세자/.test(packed) ? "general" : undefined,
    }).filter(([, value]) => value),
  ) as Partial<Profile>;
}

function registrationDate(line: string): string | null {
  const match = line.match(/((?:19|20)\d{2})\s*[년.\-/]\s*(\d{1,2})\s*[월.\-/]\s*(\d{1,2})/);
  if (!match || !isRealDate(Number(match[1]), Number(match[2]), Number(match[3]))) return null;
  return `${match[1]}-${match[2]!.padStart(2, "0")}-${match[3]!.padStart(2, "0")}`;
}

/**
 * 급여명세서는 지급·공제가 나란히 두 단이거나, 항목 줄 아래에 금액 줄이 온다.
 * 어느 쪽이든 "항목 금액" 한 쌍씩으로 편다.
 */
function payCells(lines: string[]): string[] {
  const cells: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const labels = line.split(/\s+/).filter(Boolean);
    const values = (lines[i + 1] ?? "").split(/\s+/).filter(Boolean);
    if (labels.length >= 2 && labels.length === values.length && !/\d/.test(line) && values.every((value) => /^[\d,]+원?$/.test(value))) {
      labels.forEach((label, index) => cells.push(`${label} ${values[index]}`));
      i += 1;
    } else cells.push(...line.split(/(?<=\d원?)\s+(?=[가-힣])/));
  }
  return cells;
}

/** 원천징수영수증의 세액명세는 소득세, 지방소득세, 농특세 순이다. */
function withholdingTax(lines: string[]): number {
  const workplace = /(?:종|주)\((?:전|현)\)근무지/;
  const first = (line: string, label: RegExp) => amountsIn(sliceAfter(line, label))[0];
  const amounts = lines.filter((line) => workplace.test(compact(line)))
    .map((line) => first(line, workplace)).filter((v): v is number => v !== undefined);
  if (amounts.length) return amounts.reduce((a, b) => a + b, 0);
  for (const line of lines) {
    if (!/기납부세액/.test(compact(line))) continue;
    const value = first(line, /기납부세액/);
    if (value !== undefined) return value;
  }
  return 0;
}

function extractPay(source: string[], type: DocType): PayInfo {
  const text = source.join("\n");
  const lines = type === "payroll" ? payCells(source) : source;
  const pick = (label: RegExp, avoid?: RegExp) => labelled(lines, label, avoid) ?? 0;
  const numbers = findBizNos(text);
  const payer = afterLabel(
    lines,
    /(?:회사명|법인명\(상호\)|상호\(법인명\)|법인명|상호|징수의무자|지급처)/,
    /대표|성명|사업자|\d{3}-/,
  );
  const base = { payer: cleanName(payer), payerNo: numbers[0] };
  if (type === "freelance_statement") {
    const gross = pick(/지급총액|지급액|총지급액|합계/);
    // 줄에 여러 숫자가 이어지므로 세율에 맞는 값을 고른다.
    const fits = (tax: number, value: number) => freelanceRates(text).some(rate => Math.abs(tax - value * rate / 100) <= 10);
    const all = lines.flatMap(amountsIn);
    const total = Math.max(gross, ...all.filter((value) => all.some((tax) => value >= 1000 && fits(tax, value))), 0);
    const tax = all.find((value) => total > 0 && fits(value, total)) ?? pick(/소득세/, /지방/);
    // 940909처럼 생년월일과 모양이 같은 코드가 있다. 업종 칸 바로 뒤에 하나만 적힌 값만 믿는다.
    const codes = new Set([...text.matchAll(/업종\s*(?:구분|코드)[^\d\n]{0,12}(9\d{5})(?![\d,]|\s*[-–~*])/g)].map(m => m[1]!));
    return { ...base, ...(codes.size === 1 && { industry: [...codes][0] }), gross: total, tax, pension: 0, health: 0, employment: 0 };
  }
  if (type === "other_statement") {
    // 한 줄에 지급총액, (비과세), 필요경비, 소득금액, 세율, 소득세가 이어진다. 세 금액과 20%가 맞는 줄만 믿고, 같은 줄이 또 나오면 사본이다.
    const rows = [...new Set(lines)].flatMap(line => {
      const n = amountsIn(line);
      for (let i = 0; i + 2 < n.length; i += 1) for (let j = i + 1; j <= i + 2 && j + 1 < n.length; j += 1) {
        const [gross, cost, income] = [n[i]!, n[j]!, n[j + 1]!];
        if (gross < 1000 || income <= 0 || gross - cost !== income) continue;
        const tax = n.slice(j + 2).find(value => Math.abs(value - income * 0.2) <= 10);
        if (tax !== undefined) return [{ gross, cost, tax, total: /합계|총계|^계/.test(compact(line)) }];
      }
      return [];
    });
    const add = (list: typeof rows, key: "gross" | "cost" | "tax") => list.reduce((sum, row) => sum + row[key], 0);
    const last = rows.at(-1), before = rows.slice(0, -1);
    const used = last && before.length && (last.total || (before.length > 1 && last.gross === add(before, "gross"))) ? [last] : rows;
    return { ...base, gross: add(used, "gross"), cost: add(used, "cost"), tax: add(used, "tax"), pension: 0, health: 0, employment: 0 };
  }
  if (type === "wage_statement") {
    const gross = lines.filter((line) => /총급여/.test(compact(line)))
      .map((line) => amountsIn(sliceAfter(line, /총급여/)).find((value) => value > 1000)).find((n) => n !== undefined);
    return {
      ...base,
      gross: gross ?? pick(/총급여|근무처별소득명세.*계|⑯계|계\(⑬/),
      tax: withholdingTax(lines),
      settledTax: lines.filter((line) => /결정세액/.test(compact(line)))
        .map((line) => amountsIn(sliceAfter(line, /결정세액/))[0]).find((n) => n !== undefined),
      pension: pick(/국민연금/),
      health: pick(/건강보험/),
      employment: pick(/고용보험/),
    };
  }
  return {
    ...base,
    gross: pick(/지급총액|지급합계|지급액계|급여총액|총지급액|지급계|급여합계|임금총액/, /공제|차인|실지급|실수령/),
    tax: pick(/소득세|갑근세/, /지방|주민/),
    pension: pick(/국민연금/),
    health: pick(/건강보험/, /장기요양/) + pick(/장기요양/),
    employment: pick(/고용보험/),
  };
}

const BUNDLE_LABELS: [RegExp, BundleCategory][] = [
  [/실손/, "medicalRefund"],
  [/의료비/, "medical"],
  // 두 보험을 한 표에 담은 쪽은 줄로 나누고, 나누지 못하면 공제율이 낮은 일반 보험으로 본다.
  [/^(?!.*(?:^|[^인용])보장성보험).*(?:장애인(?:전용)?보장성|장애인전용)/, "insuranceDisabled"],
  [/보장성보험/, "insurance"],
  [/직불카드|체크카드/, "debit"],
  [/신용카드/, "card"],
  [/현금영수증/, "cash"],
  [/전통시장/, "market"],
  [/대중교통/, "transit"],
  [/문화체육|도서|공연/, "culture"],
  [/국민연금/, "publicPension"],
  [/건강보험|고용보험/, "healthInsurance"],
  // 2000년 이전에 가입한 개인연금저축은 세액공제가 아니라 소득공제다. 연금계좌와 한 제목이면 나누지 못한다.
  [/개인연금(?!.*연금(?:계좌|저축))/, "personalPension"],
  [/청년형.*장기집합/, "youthFund"],
  [/국민성장/, "growthFund"],
  [/우리사주(?!.*기부)/, "employeeStock"],
  [/퇴직연금/, "retirementPension"],
  [/연금저축|연금계좌/, "pensionSavings"],
  [/주택임차차입금/, "leaseLoan"],
  [/장기주택저당차입금/, "mortgage"],
  [/주택마련저축|청약/, "housingSavings"],
  [/월세/, "rent"],
  [/소기업|노란우산/, "yellowUmbrella"],
  [/특수교육/, "educationSpecial"],
  [/교육비|교복|수능|학자금/, "education"],
  [/기부금/, "donation"],
];

/** 프리랜서 수입에서 뗀 소득세율. 2027년에 받은 돈부터 2%이고 보험 모집 등은 3% 그대로다. */
const freelanceRates = (text: string) => /20(?:2[7-9]|[3-9]\d)/.test(text) ? [3, 2] : [3];

function attributionYears(text: string): Set<number> {
  return new Set([...text.matchAll(/(20\d{2})년?(?:도)?귀속|귀속(?:연도|년도|년월)?[:：]?(20\d{2})/g)]
    .map((match) => Number(match[1] ?? match[2])));
}

function noticePeriod(text: string, declared: Set<number>): Pick<Extraction, "taxYear" | "taxHalf"> {
  // 납기·고지일로 반기를 추정하지 않는다. 여러 기간이 적힌 고지도 자동 배정하지 않는다.
  const years = new Set(declared);
  const halves = new Set<1 | 2>();
  for (const match of text.matchAll(/(20\d{2})년(?:도)?(?:귀속)?(?:제?([12])기(?!간)|([상하])반기)/g)) {
    years.add(Number(match[1]));
    halves.add(match[2] === "1" || match[3] === "상" ? 1 : 2);
  }
  if (years.size !== 1 || halves.size !== 1) return {};
  return { taxYear: [...years][0], taxHalf: [...halves][0] };
}

const bundleTotal = /인별합계금액|총합계|납입금액합계|합계금액|합계/;

/** 한 쪽에 여러 종류가 섞여 나오는 항목. 앞의 것부터 맞춰 본다. 부속학교와 학교 어린이집은 대학 이름이 있어도 초중고·취학 전이다. */
const BUNDLE_ROWS: Partial<Record<BundleCategory, [RegExp, BundleCategory][]>> = {
  education: [
    [/유치원|어린이집|보육|초등|중학교|고등학교|초중고|학원|체육시설|교복|체험학습|수능|입학전형/, "education"],
    // 대학원, 직업훈련, 학자금 상환은 본인만 공제받는다 (소득세법 제59조의4③2).
    [/대학원|직업능력|직업훈련|학자금/, "educationSelf"],
    [/대학|학점인정|독학학위/, "educationUniv"],
  ],
  // 장애인전용은 일반 보험과 한도가 따로고 공제율이 15%다 (제59조의4①1호).
  insurance: [[/장애인전용|장애인보장성/, "insuranceDisabled"], [/보장성/, "insurance"]],
  donation: [[/정치자금/, "political"], [/고향사랑/, "hometown"], [/기부금|종교|법정|지정|특례|일반/, "donation"]],
};

/** 줄 끝에 나란히 선 금액 칸들 */
const tailMoney = (line: string) => (line.match(/(?:(?:^|\s)(?:\d{1,3}(?:,\d{3})+|\d{1,3}))+\s*$/)?.[0].trim().split(/\s+/) ?? []).map(text => Number(text.replace(/,/g, "")));

/** 줄마다 종류를 읽어 나눈다. 줄 금액을 더해 합계와 1원까지 맞을 때만 믿는다. 보험은 종류와 금액이 다른 줄에 있기도 하다. */
function bundleRows(lines: string[], category: BundleCategory, total: number): [BundleCategory, number][] | null {
  const kinds = BUNDLE_ROWS[category];
  if (!kinds) return null;
  const rows: { kind?: BundleCategory; values: number[] }[] = [];
  let above: BundleCategory | undefined;
  for (const line of lines) {
    const packed = compact(line);
    if (/^[■[［]/.test(packed) || bundleTotal.test(packed)) continue;
    const values = tailMoney(line), kind = kinds.find(([pattern]) => pattern.test(packed))?.[1] ?? above;
    above = values.length ? undefined : kind;
    if (values.length) rows.push({ kind, values });
  }
  // 기부금은 끝에 공제대상 금액과 기부장려금이 더 있다. 모든 줄에서 같은 칸을 본다.
  for (const at of [-1, -2, -3]) {
    const picked = rows.flatMap(({ kind, values }): [BundleCategory, number][] => kind && values.at(at) !== undefined ? [[kind, values.at(at)!]] : []);
    if (picked.length && picked.reduce((sum, [, value]) => sum + value, 0) === total) return picked;
  }
  return null;
}

const personTotal = /^인별합계금액/;

/** 그 쪽(한 사람)의 합계. 없으면 null, 숫자를 믿을 수 없으면 NaN */
function pageTotal(lines: string[]): number | null {
  const own = lines.filter(line => personTotal.test(compact(line)));
  if (own.length === 1) {
    // 기부금 합계 = 공제대상 + 기부장려금 신청금액
    const [whole, deductible, given, ...more] = tailMoney(own[0]!);
    if (given !== undefined && !more.length && whole === deductible! + given) return deductible!;
  }
  if (suspectField(own.length ? own : lines, bundleTotal)) return NaN;
  return labelled(lines, own.length ? personTotal : bundleTotal);
}

const CARD_KINDS: [RegExp, "general" | "market" | "transit" | "culture"][] =
  [[/^일반/, "general"], [/^전통시장/, "market"], [/^대중교통/, "transit"], [/^(?:문화체육|도서|공연)/, "culture"]];

/** 카드 쪽의 종류별 금액. 집계표(머리글 아래 금액 줄, 빈칸은 -)나 카드사별 줄에서 읽고, 합계와 맞을 때만 믿는다. */
function cardParts(lines: string[], total: number | null) {
  const sum = (parts: [string, number][]) => {
    const out = { general: 0, market: 0, transit: 0, culture: 0 };
    for (const [kind, value] of parts) out[kind as keyof typeof out] += value;
    return { ...out, whole: parts.reduce((acc, [, value]) => acc + value, 0) };
  };
  const at = lines.findIndex(line => /^일반전통시장대중교통.*합계/.test(compact(line)));
  if (at >= 0) {
    const heads = compact(lines[at]!).match(/일반|전통시장|대중교통|도서[^합]*|문화체육[^합]*|합계/g) ?? [];
    const cells = (lines[at + 1] ?? "").trim().split(/\s+/).map(text => /^[-–]$/.test(text) ? 0 : /^(?:\d{1,3}(?:,\d{3})+|\d{1,3})$/.test(text) ? Number(text.replace(/,/g, "")) : NaN);
    const parts = sum(heads.slice(0, -1).map((head, i) => [CARD_KINDS.find(([pattern]) => pattern.test(head))![1], cells[i]!]));
    if (cells.length === heads.length && parts.whole === cells.at(-1) && (total === null || total === parts.whole)) return parts;
  }
  const rows = sum(lines.flatMap((line): [string, number][] => {
    const [, head, money] = line.match(/(?:^|\s)(일반|전통시장|대중교통|(?:도서|문화체육)\S*(?:\s\S*공연\S*)?)(?:\s*거래)?\s+(\d{1,3}(?:,\d{3})+|\d{1,3})$/) ?? [];
    return head ? [[CARD_KINDS.find(([pattern]) => pattern.test(head))![1], Number(money!.replace(/,/g, ""))]] : [];
  }));
  return total !== null && rows.whole === total ? rows : null;
}

/** 쪽 위쪽 인적사항의 생년월일(뒷자리는 가려져 있다). 세기를 모르니 귀속연도보다 뒤면 1900년대로 본다. */
function personOf(lines: string[], year: number) {
  const front = lines.slice(0, 12).join(" ").match(/(?<!\d)(\d{2})(\d{4})\s*-\s*[\d*]{7}(?!\d)/);
  if (!front) return null;
  const born = Number(front[1]) + (Number(front[1]) > year % 100 ? 1900 : 2000), day = front[2]!;
  return {
    key: `${born}-${day.slice(0, 2)}-${day.slice(2)}`,
    born,
    adult: year - born >= 19,
    // 과세기간 개시일 현재 6세 이하이거나 종료일 현재 65세 이상이면 의료비 한도가 없다(소득세법 제59조의4②).
    uncapped: year - born >= 65 || year - born < 7 || (year - born === 7 && day !== "0101"),
  };
}

/**
 * 연말정산 간소화 PDF: 쪽마다 [의료비], [신용카드] 같은 제목이 있고, 한 사람의 마지막 쪽에 인별합계금액이 있다.
 * 카드 쪽은 일반·전통시장·대중교통·문화체육이 한 표에 같이 나온다.
 */
export const extractBundle = (pages: string[][]): BundleItem[] => readBundle(pages).items;

function readBundle(pages: string[][]): { items: BundleItem[]; family: string[] } {
  const none = { items: [], family: [] };
  const sums = new Map<BundleCategory, number>();
  const add = (category: BundleCategory, amount: number) =>
    sums.set(category, (sums.get(category) ?? 0) + amount);
  // 줄이 많으면 여러 쪽으로 이어지고 합계는 마지막 쪽에만 있다.
  let held: { title: string; lines: string[] } | null = null;
  const year = Number(compact(pages.map(page => page.slice(0, 3).join(" ")).join(" ")).match(/(20\d{2})년귀속/)?.[1] ?? 0);
  const people: (NonNullable<ReturnType<typeof personOf>> & { payer: boolean })[] = [];
  const medical: { person: ReturnType<typeof personOf>; amount: number }[] = [];
  for (const page of pages) {
    const heading = compact(page.slice(0, 8).join(" "));
    const own = heading.match(/[[［]([^\]］]+)[\]］]/)?.[1];
    const bracket: string = own ?? (held ? held.title : heading);
    const category = BUNDLE_LABELS.find(([pattern]) => pattern.test(bracket))?.[1];
    const person = year ? personOf(page.map(tidyLine), year) : null;
    if (person) people.push({ ...person, payer: category === "publicPension" || category === "healthInsurance" });
    if (held && held.title !== bracket) return none;
    if (!category) continue;
    const isPay = category === "card" || category === "debit" || category === "cash";
    const lines: string[] = [...(held?.lines ?? []), ...page.map(tidyLine)];
    held = null;
    const amount = pageTotal(lines);
    if (Number.isNaN(amount)) return none;
    const parts = isPay ? cardParts(lines, amount) : null;
    if (parts) {
      add(category, parts.general); add("market", parts.market); add("transit", parts.transit); add("culture", parts.culture);
      continue;
    }
    if (amount === null) { held = { title: bracket, lines }; continue; }
    if (isPay) {
      let known = 0;
      for (const label of [/^일반/, /^전통시장/, /^대중교통/, /^(문화체육|도서|공연)/]) {
        if (suspectField(lines, label)) return none;
      }
      for (const line of lines) {
        const packed = compact(line);
        const values = amountsIn(line);
        const value = values[values.length - 1];
        if (!value || value < 0) continue;
        if (/^전통시장/.test(packed)) { add("market", value); known += value; }
        else if (/^대중교통/.test(packed)) { add("transit", value); known += value; }
        else if (/^(문화체육|도서|공연)/.test(packed)) { add("culture", value); known += value; }
      }
      const general = lines.find((line) => /^일반/.test(compact(line)) && amountsIn(line).length > 0);
      if (known > amount) return none;
      const generalValue = general ? amountsIn(general).at(-1)! : Math.max(0, amount - known);
      if (generalValue < 0 || generalValue + known !== amount) return none;
      add(category, generalValue);
      continue;
    }
    if (amount < 0) return none;
    if (category === "medical") {
      // 의료비 쪽은 의료비, 안경구입비, 산후조리원, 전체 순서로 합계가 네 줄이다.
      const part = (label: RegExp) => suspectField(lines, label) ? NaN : labelled(lines, label) ?? 0;
      const glasses = part(/^안경(?:구입비)?인별합계금액/), postnatal = part(/^산후조리원인별합계금액/);
      if (!(glasses >= 0 && postnatal >= 0 && glasses + postnatal <= amount)) return none;
      medical.push({ person: year ? personOf(lines, year) : null, amount: amount - glasses - postnatal });
      add("glasses", Math.min(glasses, 500_000)); // 한 사람에 50만원까지 (시행령 제118조의5①). 쪽마다 한 사람이다.
      add("postnatal", postnatal);
      continue;
    }
    for (const [kind, value] of bundleRows(lines, category, amount) ?? [[category, amount] as const]) add(kind, value);
  }
  if (held) return none;
  // 건강보험·국민연금을 낸 사람이 하나면 그 사람이, 아니면 먼저 나온 어른이 근로자다.
  const payers = new Set(people.filter(p => p.payer).map(p => p.key));
  const worker = payers.size === 1 ? [...payers][0] : people.find(p => p.adult)?.key;
  for (const { person, amount } of medical)
    add(!person || person.uncapped || person.key === worker ? "medical" : "medicalFamily", amount);
  // 자녀나 부모로 볼 만큼 나이가 벌어진 가족만. 배우자와 형제자매는 나이로 알 수 없다.
  const own = people.find(p => p.key === worker)?.born;
  const family = people.filter(p => p.key !== worker && (year - p.born <= 20 || year - p.born >= 60) && (own === undefined || Math.abs(p.born - own) >= 16)).map(p => p.key);
  return {
    items: [...sums].filter(([, amount]) => amount > 0).map(([category, amount]) => ({ category, amount })),
    family: [...new Set(family)].sort(),
  };
}

/** 금액이 있는데 어느 공제인지 모르는 쪽의 제목. 조용히 버리지 않고 사용자에게 알린다. */
function bundleGaps(pages: string[][]): string[] {
  const titles = pages.flatMap(page => {
    const title = compact(page.slice(0, 8).join(" ")).match(/[[［]([^\]］]+)[\]］]/)?.[1];
    if (!title || title.length > 24 || BUNDLE_LABELS.some(([pattern]) => pattern.test(title))) return [];
    return (labelled(page.map(tidyLine), bundleTotal) ?? 0) > 0 ? [title] : [];
  });
  return [...new Set(titles)];
}

/** 자료 한 장(여러 쪽이면 쪽마다 줄 목록)을 읽는다. */
export function extractDocument(pages: string[][]): Extraction {
  const lines = pages.flat().map(tidyLine).filter((line) => line && !NOISE.test(line));
  const text = lines.join("\n");
  const packed = compact(text);
  const type = detectType(text);
  const years = attributionYears(packed);
  const taxYear = years.size === 1 ? [...years][0] : undefined;
  const money: Money =
    lines.length > 0 ? reconcileMoney(lines) : { supply: 0, vat: 0, total: 0, check: "글자를 찾지 못했어요. 더 밝고 또렷하게 찍어 주세요." };
  if (!money.total && foreignMoney.test(text)) money.check = FOREIGN_RECEIPT;
  const personalCash = /소득공제/.test(packed) && !/지출증빙/.test(packed);
  const evidence: Evidence =
    type === "card_receipt"
      ? "card"
      : type === "cash_receipt"
        ? personalCash
          ? "cash_receipt_personal"
          : "cash_receipt"
        : type === "simple_receipt"
          ? "simple_receipt"
          : /카드번호|신용카드|체크카드/.test(packed)
            ? "card"
            : "etc";
  const base: Extraction = {
    type,
    evidence,
    taxYear,
    merchant: findMerchant(lines),
    merchantNo: findBizNos(text)[0],
    date: findOnlyDate(lines),
    ...money,
    approvalNo: packed.match(/승인번호:?\[?(\d{6,12})/)?.[1],
    cardNo: packed.match(/(\d{4})[-*]?[\dX*]{2,4}[-*]*[\dX*]{4}[-*]*([\dX*]{3,4})/i)?.[0],
    debit: /체크카드|직불|체크승인/.test(packed) || undefined,
    hint: lines.slice(0, 40).join(" ").slice(0, 600),
  };
  switch (type) {
    case "tax_invoice":
    case "invoice":
      return extractInvoice(lines, base);
    case "business_registration":
      return { ...base, registration: extractRegistration(lines), check: undefined };
    case "wage_statement":
    case "freelance_statement":
    case "other_statement":
    case "payroll": {
      const pay = extractPay(lines, type);
      const month = packed.match(/(20\d{2})년(0?[1-9]|1[012])월/);
      const statementMonth = type === "freelance_statement" || type === "other_statement" ? text.match(/(?:^|\n)\s*(20\d{2})\s+(0?[1-9]|1[012])\s+\d/) : null;
      const period = lines.find((line) => /근무기간|귀속기간|지급일|귀속일/.test(compact(line)));
      const day = period ? findDates(period)[0] : undefined;
      // 주(현) 근무지 칸이 맨 앞이고 그 뒤에 종(전) 근무지 기간이 이어진다.
      if (type === "wage_statement") pay.until = findDates(lines.find((line) => /근무기간/.test(compact(line))) ?? "")[1];
      const date = type === "payroll" && month
        ? (day?.startsWith(`${month[1]}-${month[2]!.padStart(2, "0")}`) ? day : `${month[1]}-${month[2]!.padStart(2, "0")}-01`)
        : statementMonth ? `${statementMonth[1]}-${statementMonth[2]!.padStart(2, "0")}-01`
        : taxYear && type !== "payroll" ? `${taxYear}-12-31` : day ?? base.date;
      const deductions = pay.tax + pay.pension + pay.health + pay.employment;
      const payroll = type === "payroll" ? payCells(lines) : [];
      const deducted = labelled(payroll, /공제합계|공제계|공제총액/);
      const net = labelled(payroll, /실지급액|실수령액|차인지급액/);
      let check: string | undefined;
      if (years.size > 1 || (taxYear && date && !date.startsWith(`${taxYear}-`)) ||
        (type === "wage_statement" && !taxYear && (!period || !/근무기간|귀속/.test(compact(period)))) ||
        (type === "payroll" && period && !day && /지급일|귀속일/.test(compact(period)))) {
        check = "소득 귀속연도를 원본에서 확인해 주세요.";
      } else if (suspectField(payroll, /지급합계|지급총액|급여총액|급여합계|총지급액/) ||
        suspectField(payroll, /소득세|갑근세/, /지방|주민/) ||
        (deducted !== null && (deducted < deductions || (net !== null && pay.gross - deducted !== net))) ||
        [pay.tax, pay.pension, pay.health, pay.employment, pay.settledTax ?? 0].some((n) => n < 0 || n > pay.gross) || deductions > pay.gross) {
        check = "급여와 공제액이 맞지 않아요. 원본의 총액·세액을 확인해 주세요.";
      } else if (type === "freelance_statement" && !freelanceRates(pages.flat().join("\n")).some(rate => Math.abs(pay.tax - pay.gross * rate / 100) <= 10)) {
        check = "프리랜서(인적용역) 자료인지 지급액과 소득세를 확인해 주세요.";
      } else if (type === "wage_statement" && !pay.tax) {
        check = "기납부 소득세가 0원으로 읽혔어요. 결정세액과 구분해 확인해 주세요.";
      }
      return { ...base, pay, date, check };
    }
    case "year_end_bundle": {
      if (!taxYear || pages.some((page) => page.some((line) => line.trim()) && !attributionYears(compact(page.map(tidyLine).join(""))).has(taxYear))) {
        return { ...base, bundle: [], check: "각 쪽의 귀속연도가 없거나 달라요. 연도별로 나누어 올려 주세요." };
      }
      const { items: bundle, family } = readBundle(pages);
      return { ...base, bundle, bundleFamily: family.length ? family : undefined, bundleGaps: bundleGaps(pages), check: bundle.length ? undefined : "간소화 항목과 합계를 확인할 수 없어요. 원본을 확인해 주세요." };
    }
    case "medical_receipt":
      return {
        ...base,
        amount: labelled(lines, /환자부담총액|납부할금액|납부한금액|총수납금액|수납금액|본인부담금?총액|총액|합계/) ?? base.total,
      };
    case "yellow_umbrella":
    case "pension_savings":
    case "donation_receipt":
    case "pension_statement":
    case "health_statement":
    case "education_receipt":
      {
        const label = /납입금액합계|납입합계|납부합계|총납입액|총납부액|납부할세액|고지세액|기부금액|총합계|합계|납입금액|납부금액|금액/;
        const amount = labelled(lines, label);
        const check = amount === null || years.size > 1 || (taxYear && base.date && !base.date.startsWith(`${taxYear}-`)) || suspectField(lines, label)
          ? "귀속연도와 납입금액을 원본에서 확인해 주세요." : undefined;
        return { ...base, amount: amount ?? base.total, check };
      }
    case "vat_notice":
    case "income_notice": {
      const label = /납부할세액|예정부과세액|예정고지세액|중간예납세액|고지세액|고지금액|납부금액/;
      const amount = labelled(lines, label);
      const period = type === "vat_notice" && !/예정부과/.test(packed) ? noticePeriod(packed, years) : { taxYear };
      const check = amount === null || suspectField(lines, label) ? "고지세액을 원본에서 확인해 주세요."
        : !period.taxYear ? "고지서의 과세기간을 원본에서 확인해 주세요." : undefined;
      return { ...base, taxYear: undefined, ...period, amount: amount ?? 0, check };
    }
    default:
      if (/승인취소|취소전표|매출취소|결제취소|취소금액|반품영수증|(?:거래구분|승인구분|거래유형|거래상태)[:：]?부분취소/.test(packed)) {
        return { ...base, total: 0, supply: 0, vat: 0, check: "취소 영수증은 자동 반영하지 않아요. 카드사 내역 파일을 올려 주세요." };
      }
      if (pages.filter((page) => /합계|결제금액|승인금액/.test(compact(page.join("")))).length > 1) {
        return { ...base, total: 0, check: "여러 장의 영수증이 보여요. 거래별로 나눠 올려 주세요." };
      }
      return base;
  }
}

export const isKnownBizNo = isBizNo;
export { formatBizNo };
