import { keepsThree } from "./freelance-withholding";
import { expenseRate } from "./expense-rates";
import { personalIncentive } from "./incentive";
import type { BundleCategory, Extraction } from "./extract";
import { nextId } from "./ledger";
import { DOC_LABEL, type Doc, type DocField } from "./model";
import { REFUND_CHECK, type CardRecord } from "./table";
import { CARD_OVERLAP_CHECK, CARD_SOURCE_CHECK, reconcilePersonalCards } from "./personal-card";
import { BUSINESS_CARD_REASON, RECEIPT_OVERLAP_CHECK, RECEIPT_CARD_CHECK, RECEIPT_CARD_COVERED, receiptMatch, receiptCardIdentity, reconcileReceiptReviews, reconcileReceiptCards, type ReceiptProof } from "./personal-receipt";
import { namesAnotherShop } from "./accounts";
import { josa } from "./josa";
import { isBizNo, isRealDate, merchantKey, short, won } from "./parse";
import {
  BASIC_DEDUCTION,
  childCutoff,
  incomeFilingCredit,
  PENSION_SAVINGS_CAP,
  PENSION_TOTAL_CAP,
  POSTNATAL_CAP,
  type Basis,
  basis,
  birthCredit,
  dependentLimit,
  bracketOf,
  childCredit,
  incomeTaxOn,
  pensionCreditBase,
  minimumTax,
  pensionNote,
  pensionRoom,
  umbrellaNote,
  umbrellaWithinMinimum,
  yellowUmbrellaCap,
  wageCredit,
  wageDeduction,
} from "./rates";
import type { Saving } from "./savings";
import type { TableResult, TableRow } from "./table";
import { daysUntil, incomeDue, OTHER_LIMIT } from "./tax";

/** 개인(직장인·프리랜서) 장부. 사업자 장부와 저장 파일부터 다르다. */
export interface PersonalBook {
  workflow?: import("./model").WorkflowState;
  materialSkips?: Record<string, string[]>;
  version: 2;
  demo: boolean;
  year: number;
  /** 직접 고른 연도는 false. 그 밖에는 올린 자료의 연도를 따른다. */
  autoYear?: boolean;
  person: Person;
  answers: PersonalAnswers;
  pastAnswers?: Record<number, PersonalAnswers>;
  pastEmployers?: Record<number, Pick<Person, "company" | "companyNo">>;
  pays: Pay[];
  items: DeductItem[];
  docs: Doc[];
  /** 종합소득세를 신고했다고 적은 해와 그때 낼 세금. 금액 계산에는 쓰지 않는다. */
  filed?: Record<string, number | null>;
}

export interface Person {
  birth?: string;
  name: string;
  company: string;
  companyNo: string;
  mobile: string;
  address: string;
}

export interface PersonalAnswers {
  selfFiling?: boolean;
  /** 근로소득만이면 연말정산, 3.3% 소득이 있으면 5월 종합소득세 */
  job: "employee" | "freelancer" | "both" | "other" | null;
  gross: number | null;
  withheld: number | null;
  /** 세금을 떼고 통장에 들어온 돈. 원천징수영수증이 없을 때 어림하는 데만 쓴다. */
  freelanceNet?: number | null;
  /** 실입금 전부에 원천징수된 율(지방세 포함)을 사용자가 확인. mixed면 역산하지 않는다. */
  freelanceNetRate?: "2.2" | "3.3" | "mixed" | null;
  /** 8.8%를 떼고 통장에 들어온 강연료·원고료. 영수증이 없을 때만 쓴다. */
  otherNet?: number | null;
  /** 기타소득금액이 300만원 이하일 때 합쳐 신고할지. 비어 있으면 5월에 어차피 신고할 때만 유리한 쪽을 고른다. */
  otherJoin?: boolean | null;
  spouse: boolean | null;
  olderChildren: number | null;
  youngerChildren: number | null;
  /** 올해 태어난 아이가 몇째인지. 0이면 없음 */
  newborn: number | null;
  parents: number | null;
  seniors: number | null;
  disabled: number | null;
  married: boolean | null;
  /** 무주택 세대주(또는 세대원) */
  noHouse: boolean | null;
  /** 중소기업 취업자 감면 */
  smallCompany: "youth" | "other" | "no" | null;
  freelanceCode: string | null;
  /** 배우자 없이 기본공제 자녀를 키우는지 (소득세법 제51조 제1항 제6호) */
  single: boolean | null;
  /** 맞벌이 배우자의 세전 연봉. 자녀 공제를 누가 받을지 견주는 데만 쓴다. */
  spouseGross?: number | null;
  /** 배우자가 있는 여성이거나, 부양가족이 있는 여성 세대주인지 (같은 항 제3호) */
  woman: boolean | null;
  /** 함께 사는 20세 이하 또는 60세 이상 형제자매 */
  siblings: number | null;
  /** 부모님 말고 본인·배우자·형제자매 중 70세 이상 */
  elder: number | null;
  /** 장기주택저당차입금의 상환 조건. 이자 공제 한도를 가른다 (제52조 제5·6항) */
  mortgage: keyof typeof MORTGAGE_CAP | "no" | null;
  /** 5월 신고를 하지 않아 기한후신고를 하는지 */
  lateFiling?: boolean | null;
  /** 작년 3.3% 수입이 3,600만원 이상이었는지. 단순경비율 자격을 가른다. */
  bigFreelance: boolean | null;
  /** 기준경비율로 셈할 때 따로 빼는 비용. 영수증이 있는 임차료·인건비·재료비만 (시행령 제143조③1 가·나목) */
  freelanceCosts?: number | null;
}

/** 소득세법 제52조 제5·6항, 2024년 귀속부터. 2011년까지 빌린 돈은 가장 낮은 한도로 어림한다. */
export const MORTGAGE_CAP = { both: 20_000_000, either: 18_000_000, plain: 8_000_000, short: 6_000_000, old: 6_000_000 };
const MORTGAGE_CAP_2023 = { both: 18_000_000, either: 15_000_000, plain: 5_000_000, short: 3_000_000, old: 5_000_000 };

const payFields = ["settledTax", "pension", "health", "employment"] as const;
type PayField = typeof payFields[number] | "cost" | "payer" | "payerNo" | "industry" | "until" | "paidOn";
type PayDetail = Pick<Pay, typeof payFields[number]> &
  Partial<Pick<Pay, "cost" | "payer" | "payerNo" | "industry" | "until" | "paidOn">> & { docId: string; sourceV?: 1 };
export interface Pay {
  details?: PayDetail[];
  manualFields?: PayField[];
  /** 직장 연말정산이 끝난 뒤의 결정 소득세. 5월 합산 신고에 사용한다. */
  settledTax?: number;
  /** 원본에 명시된 실제 지급일. date는 귀속을 나타낸다. */
  paidOn?: string;
  withholdingNote?: string;
  /** 사업소득 영수증에 적힌 업종구분 */
  industry?: string;
  /** 근무기간 마지막 날 */
  until?: string;
  /** 이 자료로 신고서의 회사와 번호를 자동으로 채웠다. */
  employerSource?: true;
  check?: string;
  dateMissing?: boolean;
  id: string;
  docIds: string[];
  kind: "payslip" | "yearly" | "freelance" | "other";
  /** 기타소득 영수증의 필요경비. 없으면 60%로 본다. */
  cost?: number;
  date: string;
  payer: string;
  payerNo?: string;
  gross: number;
  tax: number;
  pension: number;
  health: number;
  employment: number;
}

export type DeductCategory =
  | Exclude<BundleCategory, "card" | "debit" | "cash" | "medical" | "education" | "donation">
  | "usage"
  | "medicalSelf"
  | "medicalFamily"
  | "glasses"
  | "postnatal"
  | "educationSelf"
  | "educationChild"
  | "educationUniv"
  | "uniform"
  | "infertility"
  | "donation"
  | "political"
  | "hometown"
  | "none";

export type PayMethod = "card" | "debit" | "cash";

export interface DeductItem {
  /** 개별 영수증의 확인된 번호·결제수단. 구버전 원본은 없는 정보 그대로 남긴다. */
  receiptProofs?: ReceiptProof[];
  /** 카드 사용표 포함 여부는 현재 원본과 수정값에서 다시 계산한다. */
  receiptCardCovered?: true;
  /** 의료비처럼 따로 공제받되 카드 사용액은 카드표에 이미 들어 있는 영수증 */
  receiptCardPaid?: true;
  receiptCardReviewKey?: string;
  receiptCardApprovedKey?: string;
  /** 개인 카드표 한 그룹의 원본 거래. docIds의 단일 파일에 속한다. */
  purchases?: CardRecord[];
  /** 미리보기/수동 수정의 반영액과 별도로 항상 원본 금액을 보존한다. */
  cardBaseAmount?: number;
  cardDuplicates?: number;
  cardReviewed?: true;
  /** 자동 기여액과 중복 불명 상태를 기록해, 수동 편집의 원본 범위가 바뀌면 다시 확인한다. */
  cardComputedAmount?: number;
  cardApprovedBase?: number;
  cardUncertain?: boolean;
  cardApprovedUncertain?: boolean;
  cardClassEdited?: true;
  bundleAmounts?: { docId: string; amount: number }[];
  amountEdited?: boolean;
  payConfirmed?: boolean;
  id: string;
  docIds: string[];
  /** 상호로만 추정한 체육시설. 지정 사업자·시설이용분 확인 전에는 일반 결제로 분류한다. */
  sportsCandidate?: boolean;
  dateMissing?: boolean;
  category: DeductCategory;
  /** 무엇으로 냈는지. 의료비를 카드로 내면 의료비와 카드 공제를 둘 다 받는다. */
  pay: PayMethod | null;
  date: string;
  name: string;
  amount: number;
  source: "hometax" | "receipt" | "manual";
  reason: string;
  check?: string;
  /** 간소화 자료에 없다고 사용자가 확인한 경우 */
  keep?: boolean;
}

export const DEDUCT_LABEL: Record<DeductCategory, string> = {
  usage: "카드·현금영수증",
  market: "전통시장",
  transit: "대중교통",
  culture: "도서·공연·헬스",
  medicalSelf: "의료비(본인·6세 이하·65세 이상)",
  medicalFamily: "의료비(그 밖의 가족)",
  glasses: "안경·렌즈",
  postnatal: "산후조리원",
  medicalRefund: "실손보험금 받은 돈",
  infertility: "난임시술비",
  insurance: "보장성 보험료",
  insuranceDisabled: "장애인전용 보험료",
  educationSelf: "교육비(본인)",
  educationChild: "교육비(취학 전·초중고)",
  educationUniv: "교육비(대학생 가족)",
  uniform: "교복",
  educationSpecial: "장애인 특수교육비",
  donation: "기부금",
  political: "정치후원금",
  hometown: "고향사랑기부",
  rent: "월세",
  pensionSavings: "연금저축",
  retirementPension: "IRP·퇴직연금",
  personalPension: "개인연금저축(2000년 이전 가입)",
  youthFund: "청년형 장기펀드",
  employeeStock: "우리사주 출연금",
  growthFund: "국민성장펀드",
  housingSavings: "주택청약저축",
  leaseLoan: "전세·월세 대출 갚은 돈(원금+이자)",
  mortgage: "주택담보대출 이자",
  publicPension: "국민연금",
  healthInsurance: "건강·고용보험",
  yellowUmbrella: "노란우산",
  none: "공제 안 됨",
};

export const DEDUCT_CATEGORIES = Object.keys(DEDUCT_LABEL) as DeductCategory[];

const EMPTY: PersonalAnswers = {
  job: null, gross: null, withheld: null, freelanceNet: null, spouse: null, olderChildren: null, youngerChildren: null,
  newborn: null, parents: null, seniors: null, disabled: null, married: null, noHouse: null,
  smallCompany: null, freelanceCode: null, bigFreelance: null,
  single: null, woman: null, siblings: null, elder: null, mortgage: null,
};

export function selectPersonalYear(book: PersonalBook, year: number) {
  if (book.year === year) return;
  book.pastAnswers ??= {};
  book.pastAnswers[book.year] = book.answers;
  book.answers = { ...EMPTY, ...book.pastAnswers[year] };
  book.pastEmployers ??= {};
  const { company, companyNo } = book.person;
  book.pastEmployers[book.year] = { company, companyNo };
  Object.assign(book.person, book.pastEmployers[year] ?? { company: "", companyNo: "" });
  book.year = year;
}

export interface WageImport { rows: { key: "wageGross" | "wageTax" | "wagePension" | "wageHealth" | "wageEmployment" | "wageCard" | "wageHousing" | "wageCredits"; amount: number }[]; /** 결정세액을 모르는 영수증이 있다 */ unsettled: boolean }

/** 개인 장부의 그해 월급을 사업자의 '직장 월급' 칸에 맞춘다. 회사가 연말정산한 것처럼 월급만으로 다시 셈한다.
 * 한 해 월급을 정확히 알 때만 준다. 급여명세서 몇 달 치로 어림한 금액은 옮기지 않는다. */
export function wageImport(personal: PersonalBook, year: number): WageImport | null {
  const answers = year === personal.year ? personal.answers : { ...EMPTY, ...personal.pastAnswers?.[year] };
  const pays = personal.pays.filter(pay => isWage(pay) && !pay.check && !pay.dateMissing && pay.date.startsWith(`${year}-`)), yearly = pays.filter(pay => pay.kind === "yearly");
  if (!yearly.length && answers.gross == null) return null;
  const r = calculatePersonal({ ...personal, year, pays, answers: { ...answers, job: "employee", freelanceNet: null, otherNet: null, otherJoin: null } });
  if (r.gross <= 0) return null;
  const unsettled = !yearly.length || yearly.some(pay => pay.settledTax == null), c = r.credits;
  const sum = (key: "pension" | "health" | "employment") => yearly.reduce((n, pay) => n + pay[key], 0);
  const rows: WageImport["rows"] = [
    { key: "wageGross", amount: r.gross }, { key: "wageTax", amount: unsettled ? 0 : yearly.reduce((n, pay) => n + pay.settledTax!, 0) },
    { key: "wagePension", amount: sum("pension") }, { key: "wageHealth", amount: sum("health") }, { key: "wageEmployment", amount: sum("employment") },
    { key: "wageCard", amount: r.deductions.card }, { key: "wageHousing", amount: r.deductions.housing + r.deductions.loan },
    { key: "wageCredits", amount: c.insurance + c.insuranceDisabled + c.medical + c.education + c.donation + c.rent },
  ];
  return { rows: rows.filter(row => row.amount > 0 || (row.key === "wageTax" && !unsettled)), unsettled };
}

/** 회사에서 받은 월급 자료인지 */
export const isWage = (pay: Pick<Pay, "kind">) => pay.kind === "yearly" || pay.kind === "payslip";

/** 올린 소득 자료로 알 수 있는 답은 묻지 않는다. */
function settleIncome(book: PersonalBook, added?: Pay) {
  const pays = yearPays(book);
  const free = pays.filter((item) => item.kind === "freelance");
  const { job } = book.answers;
  const wage = pays.some(isWage) || !!book.answers.gross || job === "both";
  const freelance = free.length > 0 || job === "both" || (job !== "employee" && !!book.answers.freelanceNet);
  if (free.length || wage) book.answers.job = freelance && wage ? "both" : freelance ? "freelancer" : "employee";
  const codes = new Set(free.flatMap((item) => item.industry ?? []));
  const [code] = codes;
  if (codes.size === 1 && FREELANCE_CODES.some((item) => item.code === code)) book.answers.freelanceCode ??= code!;
  // 새 영수증의 업종이 앞의 것과 다르면 하나로 정하지 않고 다시 묻는다.
  else if (codes.size > 1 && added && free.includes(added) && codes.has(book.answers.freelanceCode ?? "")) book.answers.freelanceCode = null;
}

/** 고른 연도에 아무 자료도 답도 없으면 올린 자료의 연도로 옮긴다. 바뀌면 true */
export function settlePersonalYear(book: PersonalBook, today: string): boolean {
  if (book.autoYear === false) return false;
  const rows = [...book.pays, ...book.items];
  const { job, selfFiling: _selfFiling, ...answers } = book.answers;
  if (rows.some((row) => row.date.startsWith(`${book.year}-`)) || Object.values(answers).some((value) => value != null)) return false;
  const years = (list: (Pay | DeductItem)[]) => list.filter((row) => !row.check && !row.dateMissing)
    .map((row) => Number(row.date.slice(0, 4))).filter((year) => year >= 2020 && year <= Number(today.slice(0, 4)));
  // 영수증보다 소득 자료의 연도가 신고할 연도를 더 잘 말해 준다.
  const income = years(book.pays);
  const found = income.length ? income : years(book.items);
  if (!found.length) return false;
  const year = Math.max(...found);
  selectPersonalYear(book, year);
  book.answers.job ??= job;
  settleIncome(book);
  updateEmployer(book, year);
  return true;
}

export const yearPays = (book: PersonalBook) =>
  book.pays.filter((pay) => !pay.check && pay.date.startsWith(String(book.year)));

/** 연말정산(1~2월)과 종합소득세(5월)는 지난해 소득을 신고한다. */
export function createPersonalBook(today: string): PersonalBook {
  const [year = 2026, month = 1] = today.split("-").map(Number);
  return {
    version: 2,
    demo: false,
    year: month <= 5 || today <= incomeDue(year - 1) ? year - 1 : year,
    person: { name: "", company: "", companyNo: "", mobile: "", address: "" },
    answers: { ...EMPTY },
    pays: [],
    items: [],
    docs: [],
  };
}

/** 3.3% 프리랜서 업종별 단순경비율(기본·초과)과 기준경비율 (국세청 고시 제2026-14호, 2025년 귀속) */
export const FREELANCE_CODES: { code: string; label: string; base: number; over: number; standard: number }[] = ([
  // 많이 하는 일부터 보이고 나머지는 '더 보기'로 연다.
  ["940926", "개발자·소프트웨어", 20.9], ["940909", "그 밖의 프리랜서", 17.4], ["940903", "학원 강사·과외", 15.4], ["940925", "방과후 강사", 19.3], ["940306", "유튜버·크리에이터", 12.1], ["940918", "배달", 19.8], ["940913", "대리운전", 32.2],
  ["940100", "작가", 7.2], ["940200", "화가·일러스트", 16.6], ["940302", "배우", 5.9], ["940303", "모델", 10.0], ["940600", "자문·고문", 7.6], ["940904", "운동선수·트레이너", 15.7], ["940906", "보험설계사", 28.5], ["940916", "행사 도우미", 15.5],
  ["940912", "간병인", 34.0], ["940920", "학습지 방문강사", 31.5], ["940921", "교구 방문강사", 28.6], ["940922", "대여제품 방문점검", 29.9], ["940914", "골프장 캐디", 20.9], ["940908", "책·화장품 방문판매", 19.9], ["940907", "음료품 배달", 34.7], ["940910", "다단계 판매원", 14.1],
  ["940911", "모집·채권회수 수당", 15.8], ["940923", "대출 모집인", 28.6], ["940924", "신용카드 모집인", 29.2], ["940929", "중고차 판매원", 24.2], ["940928", "통학버스 기사", 19.8], ["940917", "심부름 용역", 25.6], ["940919", "이삿짐 운반", 27.6], ["940915", "목욕관리사", 39.7],
  ["940927", "관광통역 안내사", 17.0], ["940902", "꽃꽂이·요리 강사", 22.3], ["940304", "가수", 5.7], ["940301", "작곡가", 5.8], ["940305", "성악가", 26.6], ["940500", "연예 보조", 16.2], ["940905", "댄서·유흥접객원", 23.5], ["940901", "바둑기사", 16.9],
] as const).map(([code, label, standard]) => { const [base, over] = expenseRate(code)!; return { code, label, base, over, standard }; });
/** 프리랜서 수입에서 떼는 소득세율(%). 2027년에 받은 돈부터 2%다 (법률 제22151호 부칙 제16조). */
export const freelanceTaxRate = (year: number, code: string | null = null) => year >= 2027 && !keepsThree(code) ? 2 : 3;
/** 지방소득세까지 더한 이름: 3.3% 또는 2.2% */
export const freelanceTaxName = (year: number, code: string | null = null) => `${freelanceTaxRate(year, code) * 11 / 10}%`;
export const RATE_NOTICE = { year: 2025, title: "국세청 고시 제2026-14호(2025년 귀속 경비율)" };

/** 4천만원까지는 기본율, 넘는 부분은 초과율 (고시 제4조) */
export function simpleExpense(gross: number, code: string | null): number {
  const rate = FREELANCE_CODES.find((item) => item.code === code) ?? FREELANCE_CODES[1]!;
  return Math.floor((Math.min(gross, 40_000_000) * Math.round(rate.base * 10) + Math.max(0, gross - 40_000_000) * Math.round(rate.over * 10)) / 1000);
}

/** 기준경비율로 뺄 비용. costs는 영수증이 있는 임차료·인건비·재료비다. 소득은 단순경비율 소득의 2.8배까지고, 비용은 수입을 넘지 않는다
 * (시행령 제143조③1, 시행규칙 제67조). 지난해 수입이 7,500만원 이상이면 복식부기 의무자라 기준경비율은 절반, 배율은 3.4배다. */
export function standardExpense(gross: number, code: string | null, doubleEntry = false, costs = 0): number {
  const rate = FREELANCE_CODES.find((item) => item.code === code) ?? FREELANCE_CODES[1]!;
  const cap = Math.floor((gross - simpleExpense(gross, code)) * (doubleEntry ? 34 : 28) / 10);
  return Math.min(gross, Math.max(costs + Math.floor(gross * Math.round(rate.standard * 10) / (doubleEntry ? 2000 : 1000)), gross - cap));
}

/** 소득세법 제47조 제2항: 근무지가 둘 이상이면 주된 근무지 급여에서 먼저 뺀다. 급여가 가장 큰 곳을 주된 근무지로 본다. */
export function splitWageDeduction(gross: number[]): number[] {
  let left = wageDeduction(gross.reduce((sum, value) => sum + value, 0));
  const costs = gross.map(() => 0);
  for (const index of gross.map((_, i) => i).sort((a, b) => gross[b]! - gross[a]! || a - b)) {
    costs[index] = Math.min(left, gross[index]!);
    left -= costs[index]!;
  }
  return costs;
}


export interface CardUsage {
  card: number;
  debit: number;
  cash: number;
  culture: number;
  market: number;
  transit: number;
}

export interface CardDeduction {
  usage: CardUsage;
  total: number;
  threshold: number;
  deduction: number;
  limit: number;
}

/** 문화체육 30%는 2026년까지 총급여 7천만원 이하만, 2027년부터는 모두 받는다 (법률 제22152호). */
const cultureRate = (gross: number, year: number) => year >= 2027 || gross <= 70_000_000;

/**
 * 카드공제에서 어느 줄에 넣을 지출인지. 우대가 없는 문화체육과 2027년부터의 대중교통은 낸 방법대로 넣는다.
 * 일반 결제면 null이고 countCardPayment로 따로 정한다.
 */
export function cardLine(item: DeductItem, gross: number, year: number): keyof CardUsage | null {
  if (item.category === "market") return "market";
  if (item.category === "transit") return year >= 2027 ? item.pay ?? "card" : "transit";
  if (item.category === "culture") return cultureRate(gross, year) ? "culture" : item.pay ?? "card";
  return null;
}

/** 신용카드 등 소득공제 (조세특례제한법 제126조의2) */
export function cardDeduction(usage: CardUsage, gross: number, children: number, year = 2026): CardDeduction {
  if (year < 2026) children = 0;
  const low = gross <= 70_000_000;
  // 우대가 없는 문화체육과 대중교통은 신용카드 사용분으로 본다.
  const culture = cultureRate(gross, year) ? usage.culture : 0;
  const transit = year < 2027 ? usage.transit : 0;
  const credit = usage.card + usage.culture - culture + usage.transit - transit;
  const direct = usage.debit + usage.cash;
  const threshold = Math.floor(gross * 0.25);
  const total = usage.card + usage.debit + usage.cash + usage.culture + usage.market + usage.transit;
  const limit = low
    ? 3_000_000 + Math.min(children, 2) * 500_000
    : 2_500_000 + Math.min(children, 2) * 250_000;
  if (total <= threshold) return { usage, total, threshold, deduction: 0, limit };
  // 1/100원 단위로 문턱과 추가한도까지 계산한 뒤 원 단위로 한 번만 버린다.
  const special = (usage.market + transit) * 40 + culture * 30;
  const mid = direct + culture;
  const possible = Math.max(0, credit - threshold) * 15
    + Math.max(0, mid - Math.max(0, threshold - credit)) * 30
    + Math.max(0, usage.market + transit - Math.max(0, threshold - credit - mid)) * 40;
  const main = Math.min(possible, limit * 100);
  const extraCap = (low ? 3_000_000 : 2_000_000) - (year >= 2027 ? 1_000_000 : 0);
  const extra = Math.min(possible - main, special, extraCap * 100);
  return { usage, total, threshold, deduction: Math.floor((main + extra) / 100), limit };
}

// ─── 영수증 분류 ────────────────────────────────────────────────

const RULES: { category: DeductCategory; words: RegExp }[] = [
  { category: "postnatal", words: /산후\s*조리/ },
  { category: "glasses", words: /안경|렌즈|옵티컬|옵틱|다비치|룩옵티컬/ },
  { category: "medicalSelf", words: /병원|의원|치과|한의원|약국|의료원|보건소|보청기/ },
  { category: "uniform", words: /교복|학생복|스마트학생복|엘리트학생복|아이비클럽/ },
  { category: "market", words: /전통시장|재래시장|[가-힣]{2,}시장(?!조사)/ },
  { category: "transit", words: /코레일|한국철도|KTX|SRT|지하철|교통공사|시내버스|고속버스|시외버스|티머니|캐시비|후불교통/i },
  { category: "culture", words: /서점|교보문고|영풍문고|알라딘|YES24|예스24|CGV|롯데시네마|메가박스|영화|공연|뮤지컬|박물관|미술관/i },
];

// 조특법 제20617호 부칙 제23조: 시설을 이용하기 위해 지급한 날짜로 판단한다.
const SPORTS_START = "2025-07-01";
const SPORTS = /헬스(?!케어)|피트니스|휘트니스|수영장|스포츠센터|체력단련장/;
const sportsTooEarly = (item: DeductItem) => item.category === "culture" &&
  (item.sportsCandidate || SPORTS.test(item.name)) && item.date < SPORTS_START;
const sportsReview = "체육시설은 일반 결제로 셈했어요. 지정된 수영장·체력단련장의 이용료라면 분류를 문화체육으로 바꿔 주세요. 개인 강습비와 입회금은 안 돼요.";

/** 국민참여형 국민성장펀드 소득공제 (조특법 제91조의28②, 납입증명서 별지 제60호의20 계산식) */
export const growthFundDeduction = (paid: number) => Math.floor((Math.min(paid, 30_000_000) * 40
  + Math.max(0, Math.min(paid, 50_000_000) - 30_000_000) * 20 + Math.max(0, Math.min(paid, 70_000_000) - 50_000_000) * 10) / 100);

/** 카드로 내도 카드공제에서 빠지는 지출 (조특법 시행령 제121조의2 제6항) */
const NOT_COUNTED = /보험료|국세|지방세|세무서|구청|시청|전기(?:요금|료)|한국전력|수도|도시가스|가스료|전화료|인터넷이용료|통신|SK텔레콤|SKT|\bKT\b|LG\s?U|관리비|하이패스|도로공사|도로통행료|상품권|면세점|자동차판매|(?:유치원|어린이집|학교|대학원|대학)\s*(?:등록금|수업료|입학금|보육비|공납금)/i;

/** 어린 자녀 것이면 카드공제와 교육비 공제를 함께 받는 학원 (소득세법 제59조의4③1호). 어른이 다니는 곳은 뺀다. */
const ACADEMY = /학원|교습소|태권도|합기도|검도|발레|피아노|음악교실|미술교실|체육관/;
const GROWN_UP = /운전|자동차|공무원|고시|편입|취업|간호|요리|미용|컴퓨터|성인/;
const isAcademy = (name: string) => ACADEMY.test(name) && !GROWN_UP.test(name);

const methodOf = (evidence: string, debit?: boolean): PayMethod | null =>
  evidence === "card" ? (debit ? "debit" : "card") : evidence.startsWith("cash_receipt") ? "cash" : null;

export function classifyPersonal(name: string, evidence: string, debit?: boolean, date?: string | null, purpose?: TableRow["cardPurpose"]): Pick<DeductItem, "category" | "pay" | "reason" | "sportsCandidate"> {
  const pay = methodOf(evidence, debit);
  if (evidence === "card" && purpose === "business") return { category: "none", pay, reason: BUSINESS_CARD_REASON };
  if (evidence === "etc" && /월세|임대료|임차료/.test(name)) return { category: "rent", pay: null, reason: "통장에서 보낸 월세예요." };
  const blocked = name.match(NOT_COUNTED)?.[0];
  if (blocked && !namesAnotherShop(name, blocked)) return { category: "none", pay: null, reason: `'${blocked}'은 공제에서 빠지는 지출이에요.` };
  const sports = pay && name.match(SPORTS)?.[0];
  if (sports && !namesAnotherShop(name, sports)) {
    return { category: "usage", pay, sportsCandidate: true, reason: date && date < SPORTS_START
      ? "2025년 7월 1일 전 체육시설 지출은 일반 결제로 계산해요." : sportsReview };
  }
  for (const rule of RULES) {
    const hit = name.match(rule.words)?.[0];
    if (!hit || namesAnotherShop(name, hit)) continue;
    const special = rule.category === "market" || rule.category === "transit" || rule.category === "culture";
    if (special && !pay) break;
    return { category: rule.category, pay, reason: `'${hit}' → ${DEDUCT_LABEL[rule.category]}` };
  }
  if (!pay) return { category: "none", pay: null, reason: "간이영수증은 연말정산에서 공제되지 않아요." };
  return { category: "usage", pay, reason: { card: "신용카드로 쓴 돈", debit: "체크카드로 쓴 돈", cash: "현금영수증 받은 돈" }[pay] };
}

const BUNDLE_MAP: Record<BundleCategory, Pick<DeductItem, "category" | "pay">> = {
  card: { category: "usage", pay: "card" },
  debit: { category: "usage", pay: "debit" },
  cash: { category: "usage", pay: "cash" },
  market: { category: "market", pay: "card" },
  transit: { category: "transit", pay: "card" },
  culture: { category: "culture", pay: "card" },
  medical: { category: "medicalSelf", pay: null },
  medicalFamily: { category: "medicalFamily", pay: null },
  medicalRefund: { category: "medicalRefund", pay: null },
  glasses: { category: "glasses", pay: null },
  postnatal: { category: "postnatal", pay: null },
  insurance: { category: "insurance", pay: null },
  insuranceDisabled: { category: "insuranceDisabled", pay: null },
  leaseLoan: { category: "leaseLoan", pay: null },
  mortgage: { category: "mortgage", pay: null },
  education: { category: "educationChild", pay: null },
  donation: { category: "donation", pay: null },
  rent: { category: "rent", pay: null },
  pensionSavings: { category: "pensionSavings", pay: null },
  retirementPension: { category: "retirementPension", pay: null },
  educationSpecial: { category: "educationSpecial", pay: null },
  educationSelf: { category: "educationSelf", pay: null },
  educationUniv: { category: "educationUniv", pay: null },
  political: { category: "political", pay: null },
  hometown: { category: "hometown", pay: null },
  personalPension: { category: "personalPension", pay: null },
  youthFund: { category: "youthFund", pay: null },
  employeeStock: { category: "employeeStock", pay: null },
  growthFund: { category: "growthFund", pay: null },
  housingSavings: { category: "housingSavings", pay: null },
  publicPension: { category: "publicPension", pay: null },
  healthInsurance: { category: "healthInsurance", pay: null },
  yellowUmbrella: { category: "yellowUmbrella", pay: null },
};

export interface PersonalIngest {
  doc: Pick<Doc, "type" | "status" | "message" | "fields" | "entryCount" | "duplicateCount" | "family"> & { summary?: string };
  itemIds: string[];
}

const okDoc = (type: Doc["type"], message: string, fields: DocField[], entryCount: number): PersonalIngest["doc"] => ({
  type, status: "done", message, fields, entryCount, duplicateCount: 0,
});
const failDoc = (type: Doc["type"], message: string): PersonalIngest => ({
  doc: { type, status: "failed", message, fields: [], entryCount: 0, duplicateCount: 0 },
  itemIds: [],
});

const bundleConflict = "같은 연도 간소화 자료끼리 금액이 달라요. 예전 파일을 지우거나 맞는 금액을 적어 주세요.";

function reconcileBundle(item: DeductItem) {
  if (!item.bundleAmounts?.length || item.amountEdited) return;
  const values = new Set(item.bundleAmounts.map(row => row.amount));
  if (values.size > 1) {
    item.check = bundleConflict;
    return;
  }
  if (item.check === bundleConflict) delete item.check;
  item.amount = item.bundleAmounts[0]!.amount;
  if (item.bundleAmounts.length === 1) delete item.bundleAmounts;
}

const payConflict = "같은 급여 자료의 결정세액이나 보험료가 달라요. 원본을 봐 주세요.";

const paySourceConflict = "같은 지급자료의 필요경비·업종·근무기간이 달라요. 원본을 확인해 주세요.";
const ambiguousPayment = "같은 귀속일·금액인 사업소득 자료가 있지만 실제 지급일이 없어 중복인지 확인할 수 없어요. 원본을 확인해 주세요.";
const checkPaySources = (check?: string) => check === payConflict || check === paySourceConflict;
function payDetail(docId: string, source: Pick<Pay, PayField>): PayDetail {
  const { settledTax, pension, health, employment, cost, payer, payerNo, industry, until, paidOn } = source;
  return { docId, sourceV: 1, settledTax, pension, health, employment, cost, payer, payerNo, industry, until, paidOn };
}
const payerDigits = (value?: string) => (value ?? "").trim().replace(/[\s-]/g, "");
const payerName = (value: string) => value.normalize("NFC").trim().replace(/\s+/g, " ");
/** 번호가 다르면 동명이인이다. 번호가 빠진 자료를 여러 후보 중 첫 줄에 임의 연결하지 않는다. */
function payCandidates(rows: Pay[], kind: Pay["kind"], date: string, incoming: NonNullable<Extraction["pay"]>): Pay[] {
  const id = payerDigits(incoming.payerNo), name = payerName(incoming.payer);
  const numbered: Pay[] = [], named: Pay[] = [];
  for (const row of rows) {
    if ((row.check && !checkPaySources(row.check)) || row.kind !== kind || row.gross !== incoming.gross ||
        row.tax !== incoming.tax || (kind === "yearly" ? row.date.slice(0,4) !== date.slice(0,4) : row.date !== date)) continue;
    // 귀속월을 같게 표시하는 정기 지급도 실제 지급일이 다르면 각기 다른 지급이다.
    if (kind === "freelance" && row.paidOn && incoming.paidOn && row.paidOn !== incoming.paidOn) continue;
    const other = payerDigits(row.payerNo);
    if (other && id) {
      if (other !== id) continue;
      if (isBizNo(id)) { numbered.push(row); continue; }
    }
    if (name && payerName(row.payer) === name) named.push(row);
  }
  const possible = numbered.length ? numbered : named;
  const dated = kind === "freelance" && incoming.paidOn ? possible.filter(row => row.paidOn === incoming.paidOn) : [];
  return dated.length ? dated : possible;
}

function reconcilePay(pay: Pay) {
  if (!pay.details?.length) return;
  if (checkPaySources(pay.check)) delete pay.check;
  for (const key of payFields) {
    if (pay.manualFields?.includes(key)) continue;
    // 보험료는 미인식 시 0으로 들어온다. 결정세액은 명시적인 0과 미인식을 구분한다.
    const known = new Set(pay.details.flatMap(d => {
      const value = d[key];
      return value === undefined || (key !== "settledTax" && !value) ? [] : [value];
    }));
    if (known.size > 1) pay.check ??= payConflict;
    const value = known.size === 1 ? [...known][0] : undefined;
    if (key === "settledTax") pay.settledTax = value;
    else pay[key] = value ?? 0;
  }
  // 새 원본은 비용 0원도 값이다. 옛 details가 저장하지 않은 필드는 현재 값을 함부로 지우지 않는다.
  const full = pay.details.every(d => d.sourceV === 1);
  for (const key of ["cost", "industry", "until", "paidOn"] as const) {
    if (pay.manualFields?.includes(key)) continue;
    const values = new Set(pay.details.map(d => d[key]).filter(v => v !== undefined && v !== ""));
    if (!full && pay[key] !== undefined) values.add(pay[key]!);
    if (values.size > 1) { if (full) delete pay[key]; pay.check ??= paySourceConflict; continue; }
    if (full || values.size) Object.assign(pay, { [key]: [...values][0] });
  }
  if (full) {
    const ids = pay.details.map(d => d.payerNo).filter((v): v is string => !!v);
    if (!pay.manualFields?.includes("payerNo")) pay.payerNo = ids.sort()[0];
    // 같은 번호의 표기 다른 이름은 하나로 셈하되, 원본 삭제 시 남은 이름으로 되돌린다.
    if (!pay.manualFields?.includes("payer")) {
      const names = pay.details.map(d => d.payer).filter((v): v is string => !!v);
      pay.payer = names.sort()[0] ?? "";
    }
  }
  if (pay.tax + pay.health + pay.employment + pay.pension > pay.gross) pay.check ??= payConflict;
  if (pay.details.length === 1) delete pay.details;
}

export function markPayEdits(pay: Pay, patch: Partial<Pay>) {
  const changed = ([...payFields, "cost", "payer", "payerNo", "industry", "until"] as const).filter(key => patch[key] !== undefined);
  if (changed.length) pay.manualFields = [...new Set([...(pay.manualFields ?? []), ...changed])];
}

/** 직접 고친 이름·번호와 출처가 기록되지 않은 옛 장부는 그대로 둔다. */
export function updateEmployer(book: PersonalBook, year: number, prior?: Pay) {
  const target = year === book.year ? book.person : book.pastEmployers?.[year];
  if (!target) return;
  const inYear = (p: Pay) => p.date.startsWith(year + "-");
  const previous = prior ?? book.pays.find(p => inYear(p) && p.employerSource);
  if (previous) {
    delete previous.employerSource;
    const kept = book.pays.find(p => p.id === previous.id);
    if (kept) delete kept.employerSource;
    if (target.company !== previous.payer || target.companyNo !== (previous.payerNo ?? "")) return;
  } else if (target.company || target.companyNo) return;
  const end = (p: Pay) => p.kind === "yearly" ? p.until : p.date;
  let latest: Pay | undefined;
  for (const pay of book.pays) {
    if (!inYear(pay) || pay.check || !isWage(pay) || !pay.payer) continue;
    if (!latest || (end(latest) && end(pay) && end(pay)! > end(latest)!)) latest = pay;
  }
  target.company = latest?.payer ?? "";
  target.companyNo = latest?.payerNo ?? "";
  if (latest) latest.employerSource = true;
}

export function ingestPersonal(book: PersonalBook, found: Extraction, docId: string, today: string): PersonalIngest {
  const label = DOC_LABEL[found.type];
  if (found.type === "lease") {
    return { doc: okDoc(found.type, "임대차계약서를 보관했어요. 무주택 요건을 확인하고 실제 낸 월세를 적어 주세요.", [], 0), itemIds: [] };
  }
  if (found.type === "business_registration" || found.type === "tax_invoice" || found.type === "vat_notice") {
    return failDoc(found.type, `${label}${josa(label, "은는")} 사업자용 자료예요. 위에서 '사업자'로 바꿔서 올려 주세요.`);
  }
  if (found.type === "unknown") {
    return failDoc(found.type, "세금 자료로 보이지 않아요. 글자가 또렷한 사진으로 다시 올려 주세요.");
  }

  if (found.pay) {
    if (found.pay.gross <= 0) return failDoc(found.type, found.type === "freelance_statement"
      ? "사업소득 지급총액을 읽지 못했어요. 금액이 보이는 사업소득 원천징수영수증을 올려 주세요."
      : found.type === "other_statement" ? "강연료·원고료 금액을 읽지 못했어요. 지급총액, 필요경비, 소득세가 보이는 기타소득 원천징수영수증을 올려 주세요."
      : "급여를 읽지 못했어요. 연간 총급여와 소득세를 확인해 주세요.");
    const kind = found.type === "freelance_statement" ? "freelance" : found.type === "other_statement" ? "other" : found.type === "wage_statement" ? "yearly" : "payslip";
    const date = found.date ?? `${book.year}-12-31`;
    let check = found.check ?? (found.date ? undefined : "귀속일을 읽지 못했어요. 날짜와 금액을 확인해 주세요.");
    const candidates = check ? [] : payCandidates(book.pays, kind, date, found.pay);
    if (candidates.length > 1) check = "같은 이름·금액인 지급자료가 여러 건이에요. 지급처 사업자번호와 원본을 확인해 주세요.";
    if (candidates.length === 1 && kind === "freelance" && (!found.pay.paidOn || !candidates[0]!.paidOn)) check = ambiguousPayment;
    const twin = !check && candidates.length === 1 ? candidates[0] : undefined;
    if (twin) {
      const prior = twin.employerSource ? { ...twin } : undefined;
      twin.details ??= twin.docIds.map(id => payDetail(id, twin));
      twin.details.push(payDetail(docId, found.pay));
      twin.docIds.push(docId);
      reconcilePay(twin);
      if (isWage(twin)) updateEmployer(book, Number(date.slice(0,4)), prior);
      const doc = okDoc(found.type, twin.check ?? "이미 있는 자료라 원본만 연결했어요.", [], 0);
      if (twin.check) doc.status = "check";
      return { doc: { ...doc, duplicateCount: 1 }, itemIds: [] };
    }
    const pay: Pay = { id: nextId("p"), docIds: [docId], kind, date, check, dateMissing: !found.date || undefined, ...found.pay };
    book.pays.push(pay);
    if (!check && isWage({ kind }) && date.startsWith(String(book.year))) updateEmployer(book, book.year);
    settleIncome(book, pay);
    const doc = okDoc(found.type, `${kind === "freelance" ? "사업소득" : kind === "other" ? "강연료·원고료" : kind === "yearly" ? "총급여" : "급여"} ${won(pay.gross)}, 뗀 소득세 ${won(pay.tax)}`, [
        { label: "귀속일", value: found.date ?? "미확인" },
        ...(kind === "freelance" ? [{ label: "실제 지급일", value: pay.paidOn ?? "미확인" }] : []),
        { label: "받은 돈", value: won(pay.gross) },
        { label: "뗀 소득세", value: won(pay.tax) },
        ...(pay.pension ? [{ label: "국민연금", value: won(pay.pension) }] : []),
        ...(pay.health ? [{ label: "건강보험", value: won(pay.health) }] : []),
      ], 1);
    if (check) {
      doc.status = "check";
      doc.message = check;
    } else if (!date.startsWith(String(book.year))) {
      doc.message = `${date.slice(0, 4)}년 소득이라 ${book.year}년 계산에서 제외했어요. 설정에서 연도를 바꿀 수 있어요.`;
    }
    return { doc, itemIds: [] };
  }

  if (found.bundle) {
    const gaps = found.bundleGaps?.length ? ` ${found.bundleGaps.join(", ")} 항목은 여기서 계산하지 않으니 회사에 낼 때 빠지지 않았는지 확인해 주세요.` : "";
    if (found.check || !found.bundle.length) return failDoc(found.type, (found.check || "간소화 자료인데 항목을 읽지 못했어요. 홈택스에서 받은 PDF 그대로 올려 주세요.") + gaps);
    const year = found.taxYear;
    if (!year || !Number.isInteger(year) || year < 2000 || year > 2099) return failDoc(found.type, "간소화 자료의 귀속연도를 확인할 수 없어 반영하지 않았어요. 원본을 확인해 주세요.");
    if (found.bundle.some(({ amount }) => !Number.isSafeInteger(amount) || amount < 0)) return failDoc(found.type, "간소화 금액을 확인할 수 없어 반영하지 않았어요. 원본을 확인해 주세요.");
    const items = found.bundle.map<DeductItem>(({ category, amount }) => ({
      id: nextId("i"), docIds: [docId], ...BUNDLE_MAP[category], date: `${year}-12-31`,
      name: "간소화 자료", amount, source: "hometax", reason: "홈택스 간소화 자료",
    }));
    // 파일 순서는 정정 여부를 증명하지 않는다. 같은 연도·항목·결제수단의 원본만 비교한다.
    const linked = items.map(item => {
      const prior = book.items.find(other => other.source === "hometax" && other.date.startsWith(String(year))
        && other.category === item.category && other.pay === item.pay);
      if (!prior) {
        book.items.push(item);
        return item;
      }
      prior.bundleAmounts ??= prior.docIds.map(id => ({ docId: id, amount: prior.amount }));
      // 같은 원본의 재판독은 그 원본의 종전 값만 교체한다.
      prior.bundleAmounts = prior.bundleAmounts.filter(detail => detail.docId !== docId);
      prior.bundleAmounts.push({ docId, amount: item.amount });
      if (!prior.docIds.includes(docId)) prior.docIds.push(docId);
      reconcileBundle(prior);
      return prior;
    });
    const doc = okDoc(found.type, `${year}년 공제 항목 ${items.length}개를 읽었어요.${year !== book.year ? " 선택한 연도와 달라 계산에서 제외했어요." : ""}${gaps}`,
      items.map(item => ({ label: itemLabel(item), value: won(item.amount) })), items.length);
    doc.summary = doc.message;
    if (linked.some(item => item.check === bundleConflict)) {
      doc.status = "check";
      doc.message = bundleConflict + gaps;
    }
    if (found.bundleFamily) doc.family = { year, born: found.bundleFamily };
    return { doc, itemIds: linked.map(item => item.id) };
  }

  const amount = found.amount ?? found.total;
  if (!Number.isSafeInteger(amount) || amount <= 0) return failDoc(found.type, found.check ?? "금액을 읽지 못했어요. 합계가 보이게 다시 찍어 주세요.");
  const fixed: Partial<Record<Doc["type"], DeductCategory>> = {
    yellow_umbrella: "yellowUmbrella",
    pension_savings: /IRP|퇴직연금/i.test(found.hint) ? "retirementPension" : "pensionSavings",
    donation_receipt: /정당|후원회|선거관리/.test(found.hint) ? "political" : /고향사랑/.test(found.hint) ? "hometown" : "donation",
    pension_statement: "publicPension",
    health_statement: "healthInsurance",
    education_receipt: "educationChild",
    lease: "rent",
    medical_receipt: "medicalSelf",
  };
  const category = fixed[found.type];
  if (found.type === "income_notice" || found.type === "invoice") return failDoc(found.type, `${label}${josa(label, "은는")} 개인 공제에 쓰이지 않아요.`);
  const candidateDate=found.date && /^\d{4}-\d{2}-\d{2}$/.test(found.date) ? found.date : null;
  const parts=candidateDate?.split("-").map(Number);
  const date=parts && isRealDate(parts[0]!,parts[1]!,parts[2]!) ? candidateDate : null;
  const picked = category
    ? { category, pay: methodOf(found.evidence, found.debit), reason: label }
    : classifyPersonal(found.merchant.trim(), found.evidence, found.debit, date);
  const { merchantNo, approvalNo, cardNo, evidence } = found;
  const proof: ReceiptProof={docId,date,amount,category:picked.category,name:found.merchant,pay:picked.pay,evidence,merchantNo,approvalNo,cardNo:receiptCardIdentity(cardNo)};
  const item: DeductItem = {
    id: nextId("i"), docIds: [docId], ...picked, receiptProofs:[proof],
    date: date ?? today, name: found.merchant || label, amount, source: "receipt",
    dateMissing: !date || undefined,
    check: found.check ?? (!date ? "거래일을 읽지 못했어요. 원본에서 확인해 주세요." : !category && date > today ? "앞날의 거래일이에요. 원본에서 확인해 주세요." : undefined),
  };
  const match = item.check ? { ambiguous:false } : receiptMatch(book.items,proof);
  const twin = match.twin;
  if (twin) {
    if (!twin.docIds.includes(docId)) twin.docIds.push(docId);
    twin.receiptProofs=(twin.receiptProofs ?? []).filter(source=>source.docId!==docId);
    twin.receiptProofs.push(proof);
    reconcileReceiptCards(book.items);
    const summary="이미 있는 영수증이라 원본만 연결했어요.";
    return { doc: { ...okDoc(found.type, twin.check ?? summary, [], 0), status:twin.check?"check":"done",summary,duplicateCount: 1 }, itemIds: [] };
  }
  if (match.ambiguous) item.check = RECEIPT_OVERLAP_CHECK;
  book.items.push(item);
  reconcileReceiptCards(book.items);
  return {
    doc: {
      ...okDoc(found.type, item.check ?? `${item.name} ${won(amount)}`, [
        { label: "어디서", value: item.name },
        { label: "날짜", value: date ?? "미확인" },
        { label: "금액", value: won(amount) },
        { label: "공제", value: itemLabel(item) },
      ], 1),
      status: item.check ? "check" : "done",
      summary: `${item.name} ${won(amount)}`,
    },
    itemIds: [item.id],
  };
}

export const itemLabel = (item: Pick<DeductItem, "category" | "pay">) =>
  item.category === "usage"
    ? { card: "신용카드", debit: "체크카드", cash: "현금영수증" }[item.pay ?? "card"]
    : DEDUCT_LABEL[item.category];

/** 낱장으로 올린 계산서와 마찬가지로 상호만 보고 개인 영수증으로 분류하지 않는다. */
export const personalTableEvidence = (row: TableRow) => row.evidence !== "invoice" && row.evidence !== "tax_invoice";

/** 카드 내역 파일은 줄마다 넣지 않고 공제 종류별 합계로 묶는다. */
export function ingestPersonalTable(book: PersonalBook, table: TableResult, docId: string, deferCardReconcile = false): PersonalIngest {
  // 원래 결제가 다른 파일에 있는 취소도 쓴 돈에서 뺀다. 한 줄 때문에 파일 전체를 돌려보내지 않는다.
  const loose = table.rows.filter((row) => row.check === REFUND_CHECK && row.date.startsWith(String(book.year))).length;
  const pending = table.rows.find((row) => row.check && row.check !== REFUND_CHECK);
  if (pending || table.skipped) return failDoc("table", `${pending?.check ?? `읽지 못한 행이 ${table.skipped}건 있어요.`} 표 전체를 반영하지 않았어요. 원본을 고쳐 다시 올려 주세요.`);
  const groups = new Map<string, DeductItem & { count: number }>();
  let count = 0;
  for (const row of table.rows) {
    if (row.direction === "sale" || !personalTableEvidence(row) || !row.date.startsWith(String(book.year))) continue;
    count += 1;
    const picked = classifyPersonal(`${row.merchant} ${row.hint}`, row.evidence, row.debit, row.date, row.cardPurpose);
    // 상호별 자격과 지급일이 다르므로 체육시설 후보는 한 행씩 원본과 대조한다.
    const academy = picked.category === "usage" && isAcademy(row.merchant);
    // 카드와 다른 증빙을 한 묶음에 섞지 않아 원본 행 합계를 정확히 재계산한다.
    const card = row.evidence === "card" && !row.bank;
    const key = picked.sportsCandidate ? `sports:${count}` : `${picked.category}:${picked.pay}${academy ? ":academy" : ""}:${card ? "card" : "other"}`;
    const group = groups.get(key) ?? {
      id: nextId("i"), docIds: [docId], ...picked, date: row.date, name: picked.sportsCandidate ? row.merchant : academy ? "학원비" : "", amount: 0, source: "receipt" as const, count: 0,
    };
    group.amount += row.total;
    if (card) {
      const { date, merchant, merchantNo, direction, evidence, total, approvalNo, originalApprovalNo, cardNo, partialRefund } = row;
      (group.purchases ??= []).push({ date, merchant, merchantNo, direction, evidence, total, approvalNo, originalApprovalNo, cardNo, partialRefund });
      group.cardBaseAmount = group.amount;
    }
    if (!Number.isSafeInteger(group.amount)) return failDoc("table", "개인 지출 합계가 계산 범위를 넘었어요. 금액과 단위를 확인해 주세요.");
    group.count += 1;
    if (row.date > group.date) group.date = row.date;
    groups.set(key, group);
  }
  const items = [...groups.values()].map(({ count, ...item }) => ({ ...item,
    name: item.sportsCandidate ? item.name : `${item.name || (table.rows.every((row) => row.bank) ? "통장 이체" : "카드 내역")} ${count}건` }));
  if (items.length === 0) return failDoc("table", `${book.year}년에 쓴 내역이 없어요.`);
  book.items.push(...items);
  if (!deferCardReconcile) {
    reconcilePersonalCards(book.items);
    reconcileReceiptCards(book.items);
  }
  return {
    doc: okDoc("table", `${book.year}년 지출 ${count}건을 공제 종류별로 나눴어요.${loose ? ` 원래 결제를 못 찾은 취소 ${loose}건도 뺐어요.` : ""}`, items.map((item) => ({ label: itemLabel(item), value: won(item.amount) })), items.length),
    itemIds: items.map((item) => item.id),
  };
}

const CARD_TOO: DeductCategory[] = ["usage", "medicalSelf", "medicalFamily", "glasses", "postnatal", "uniform"];

/** 결제수단을 물어볼지. 다른 공제에서는 무엇으로 냈든 계산이 같고, 간소화 의료비는 여러 번 낸 돈의 합계라 하나를 고를 수 없다. */
export const asksPay = (item: DeductItem) => item.category === "usage" || item.category === "culture" ||
  (CARD_TOO.includes(item.category) && (item.source !== "hometax" || !!item.pay));

/** 계산 한 번에만 공유한다. 사용자가 자료를 바꾸면 다음 계산에서 새로 만든다. */
export function bundleIndex(book: PersonalBook) {
  const categories = new Set<DeductCategory>(), payments = new Set<PayMethod | null>();
  for (const other of book.items) {
    if (other.source !== "hometax" || other.check || !other.date.startsWith(String(book.year))) continue;
    if (other.category === "usage") payments.add(other.pay);
    else categories.add(other.category);
  }
  return { categories, payments };
}

/** 안경·교복의 별도 공제와 간소화 카드 사용액이 겹치지 않게 한다. */
export function countCardPayment(item: DeductItem, book: PersonalBook, index?: ReturnType<typeof bundleIndex>): boolean {
  if (!item.pay || item.receiptCardPaid || !CARD_TOO.includes(item.category)) return false;
  return item.category === "usage" || !(index ?? bundleIndex(book)).payments.has(item.pay);
}

// 간소화 문화체육 합계의 기본값인 신용카드와 사용자가 고른 결제수단을 구분한다.
const unconfirmedPay = (item: DeductItem) => (!item.pay || (item.source === "hometax" && item.pay === "card" && !item.payConfirmed));
export const unconfirmedCulture = (item: DeductItem) => item.category === "culture" && unconfirmedPay(item);

/** 이 항목을 계산에 넣는지. 간소화 자료와 겹치는 영수증은 자동으로 뺀다. */
export function itemStatus(item: DeductItem, book: PersonalBook, index?: ReturnType<typeof bundleIndex>): { ok: boolean; why: string } {
  if (item.check) return { ok: false, why: item.check };
  if (item.receiptCardCovered) return { ok: false, why: RECEIPT_CARD_COVERED };
  if (item.category === "none") return { ok: false, why: item.reason };
  if (!item.date.startsWith(String(book.year))) return { ok: false, why: `${book.year}년 지출이 아니에요.` };
  if (sportsTooEarly(item)) {
    return { ok: false, why: "체육시설 우대는 2025년 7월 1일 지급분부터예요. 일반 카드·현금영수증으로 바꿔 주세요." };
  }
  if (item.source !== "receipt" || item.keep) return { ok: true, why: item.reason };
  const { categories, payments } = index ?? bundleIndex(book);
  const has = item.category === "usage"
    ? payments.has(item.pay) || (item.sportsCandidate && categories.has("culture") && item.date >= SPORTS_START)
    : categories.has(item.category) || (book.year >= 2027 && item.category === "transit" && payments.has(item.pay)) ||
      (item.category === "medicalSelf" && categories.has("medicalFamily")) ||
      ((item.category === "medicalFamily" || item.category === "postnatal") && categories.has("medicalSelf")) ||
      (item.category === "postnatal" && categories.has("medicalFamily"));
  if (has) return { ok: false, why: "같은 항목의 간소화 자료가 있어 중복 방지를 위해 뺐어요." };
  if (item.sportsCandidate && item.category === "culture") return { ok: true, why: "직접 선택한 문화체육 사용분이에요. 지정 사업자와 시설이용분을 확인해 주세요." };
  return { ok: true, why: item.reason };
}

export interface PersonalReturn {
  year: number;
  reviewReasons: string[];
  /** 5월 종합소득세 신고 대상인지, 회사 연말정산인지 */
  filing: "year_end" | "income_tax";
  gross: number;
  /** 급여명세서 몇 달치로 1년을 어림했는지. 12면 실제 값 */
  payMonths: number;
  wageIncome: number;
  freelance: number;
  freelanceExpense: number;
  freelanceIncome: number;
  /** 단순경비율을 쓸 수 있는지 */
  simpleOk: boolean;
  /** 강연료·원고료 같은 기타소득. joined면 종합소득에 합쳤고, must면 꼭 합쳐야 한다. */
  other: OtherIncome & { joined: boolean };
  income: number;
  pensionPaid: number;
  people: number;
  sums: Partial<Record<DeductCategory, number>>;
  card: CardDeduction;
  deductions: { basic: number; extra: number; pension: number; health: number; loan: number; housing: number; card: number; yellowUmbrella: number;
    personalPension: number; youthFund: number; employeeStock: number; growthFund: number;
    /** 소득공제 종합한도 2,500만원을 넘어 빠진 금액 */ over: number; total: number };
  /** 추가공제 인원 */
  extras: { seniors: number; disabled: number; woman: boolean; single: boolean };
  /** 주택자금공제를 전세대출과 주택담보대출로 나눈 값 */
  loans: { lease: number; mortgage: number };
  base: number;
  rate: number;
  minus: number;
  tax: number;
  /** 소득세법 제61조 제1항: 보험료·의료비·교육비·월세 세액공제의 합산 한도 */
  wageTax: number;
  reduction: number;
  credits: {
    wage: number; child: number; birth: number; marriage: number; pension: number; insurance: number; insuranceDisabled: number; medical: number;
    education: number; donation: number; political: number; hometown: number; rent: number; standard: number; efile: number; total: number;
  };
  /** 신고서의 공제대상금액 칸. 세금이 0이 되어 공제액이 잘려도 대상금액은 그대로 적는다. */
  bases: { insurance: number; insuranceDisabled: number; medical: number; education: number; rent: number; donation: number };
  pensionRate: number;
  rentRate: number;
  finalTax: number;
  /** 장부를 쓰지 않은 가산세. 지난해 수입이 4,800만원 이상인 것을 영수증으로 확인한 때만 */
  penalty: number;
  withheld: number;
  /** 양수면 돌려받을 소득세, 음수면 더 낼 소득세 */
  refund: number;
  ready: boolean;
  /** 월급에서 뗀 소득세를 아직 모른다. refund는 한 푼도 안 냈다고 본 값이라 ‘더 낼 세금’으로 보여 주면 안 된다. */
  paidUnknown: boolean;
  /** 회사에서 정산을 끝낸 세금(결정세액)을 몰라 월급에서 뗀 세금으로 어림했다. 연말정산에서 돌려받았다면 환급이 실제보다 크게 나온다. */
  paidGuess: boolean;
  /** 영수증 없는 순액 자료라 신고에 쓸 수 없다(역산 보류 포함). */
  freelanceGuess: boolean;
  /** 단일 공제율이 확인되지 않아 순액 역산과 확정 합계를 보류한다. */
  freelanceNetHeld: boolean;
}

export interface OtherIncome { gross: number; cost: number; income: number; tax: number; guess: boolean; must: boolean }
/** 필요경비를 모르면 번 돈의 60%로 본다 (소득세법 시행령 제87조) */
export const otherCost = (pay: Pick<Pay, "gross" | "cost">) => pay.cost ?? Math.floor(pay.gross * 60 / 100);
/** 강연료·원고료처럼 한 번씩 번 돈. 한 건의 소득이 5만원 이하라 세금을 떼지 않은 돈은 신고하지 않는다 (소득세법 제84조). */
export const otherPays = (book: PersonalBook) =>
  yearPays(book).filter(pay => pay.kind === "other" && (pay.tax > 0 || pay.gross - otherCost(pay) > 50_000));
export function otherIncome(book: PersonalBook): OtherIncome {
  const net = yearPays(book).some(pay => pay.kind === "other") ? 0 : book.answers.otherNet ?? 0;
  // 비용 60%를 뺀 돈의 20%와 그 10%인 지방소득세, 곧 8.8%를 뗀 돈이 통장에 들어온다.
  const gross = Math.round(net * 1000 / 912);
  const rows = net ? [{ gross, cost: undefined, tax: Math.floor(gross * 8 / 100) }] : otherPays(book);
  const all = { gross: 0, cost: 0, income: 0, tax: 0, guess: net > 0, must: false };
  for (const row of rows) {
    const cost = otherCost(row);
    all.gross += row.gross; all.cost += cost; all.income += row.gross - cost; all.tax += row.tax;
    // 세금을 떼지 않은 돈은 떼는 것으로 끝낼 수 없다.
    if (!row.tax) all.must = true;
  }
  all.must ||= all.income > OTHER_LIMIT;
  return all;
}
/** 한 해에 드는 소득세. 합치지 않은 기타소득은 이미 뗀 세금으로 끝난다. */
export const yearTax = (r: PersonalReturn) => r.finalTax + r.penalty + (r.other.joined ? 0 : r.other.tax);

/** 영수증이 없을 때만 쓰는, 통장에 들어온 3.3% 수입 */
function freelanceNet({ answers }: PersonalBook, documented: boolean): number {
  return !documented && (answers.job === "freelancer" || answers.job === "both") ? answers.freelanceNet ?? 0 : 0;
}

/** 회사 연말정산이 끝난 뒤 빠뜨린 공제를 직접 돌려받는 길.
 * 5월은 종합소득세 근로소득 정기신고, 그 뒤 5년은 경정청구다(국세기본법 제45조의2). */
export interface SettledRefund {
  stage: "wait" | "file" | "claim";
  due: string;
  /** 회사가 확정한 세금보다 줄어드는 소득세. 결정세액을 모르면 null */
  amount: number | null;
}

export function settledRefund(book: PersonalBook, result: PersonalReturn, today: string): SettledRefund | null {
  const next = book.year + 1, may = incomeDue(book.year), last = `${next + 5}-03-10`;
  if (result.filing !== "year_end" || today < `${next}-03-01` || today > last) return null;
  const [pay, ...more] = yearPays(book).filter(row => row.kind === "yearly");
  const amount = result.ready && !more.length && pay?.settledTax !== undefined ? Math.max(0, pay.settledTax - result.finalTax) : null;
  return { stage: today < `${next}-05-01` ? "wait" : today <= may ? "file" : "claim", due: today <= may ? may : last, amount };
}

const CHILD_COSTS = ["educationChild", "educationUniv", "uniform"] as const;

/** 직장인이 월급에서 내는 몫. 국민연금은 2026년부터 해마다 0.25%p씩 오르고 상한은 7월에 바뀐다(보건복지부고시 제2026-31호, 2027년 7월부터는 아직 안 정해졌다).
 * health는 건강보험(2025년까지 3.545%, 2026·2027년 3.595%)에 장기요양과 고용보험 0.9%를 더한 비율이다. */
const WORKER_SHARE: Record<number, { pension: number; most: number; health: number }> = {
  2023: { pension: 0.045, most: 6 * (5_530_000 + 5_900_000), health: 0.0490 }, 2024: { pension: 0.045, most: 6 * (5_900_000 + 6_170_000), health: 0.0490 },
  2025: { pension: 0.045, most: 6 * (6_170_000 + 6_370_000), health: 0.0490 }, 2026: { pension: 0.0475, most: 6 * (6_370_000 + 6_590_000), health: 0.0497 },
  2027: { pension: 0.05, most: 12 * 6_590_000, health: 0.0499 },
};
const workerShare = (year: number) => WORKER_SHARE[Math.min(2027, Math.max(2023, year))]!;

/** 자녀와 자녀 교육비를 배우자가 받으면 부부 소득세를 더한 금액이 얼마나 줄어드는지. 음수면 지금처럼 내가 받는 편이 낫다.
 * 한 자녀는 신고서에 적은 한 사람만 공제받는다(소득세법 시행령 제106조①). 배우자는 급여와 보험료만 아는 것으로 어림한다. */
export function coupleGain(book: PersonalBook, spouseGross: number): number {
  const mine = calculatePersonal(book);
  const without = structuredClone(book);
  Object.assign(without.answers, { olderChildren: 0, youngerChildren: 0, newborn: 0 });
  without.items = without.items.filter(item => !(CHILD_COSTS as readonly string[]).includes(item.category));
  const spouse = createPersonalBook(`${book.year}-12-31`);
  spouse.year = book.year;
  Object.assign(spouse.answers, { job: "employee", gross: spouseGross, withheld: 0 });
  const put = (category: DeductCategory, amount: number) => {
    if (amount > 0) spouse.items.push({ id: category, docIds: [], category, pay: null, date: `${book.year}-12-31`, name: "", amount: Math.round(amount), source: "manual", reason: "" });
  };
  const share = workerShare(book.year);
  put("publicPension", Math.min(spouseGross, share.most) * share.pension);
  put("healthInsurance", spouseGross * share.health);
  const before = yearTax(mine) + calculatePersonal(spouse).finalTax;
  const { olderChildren, youngerChildren, newborn } = book.answers;
  Object.assign(spouse.answers, { olderChildren, youngerChildren, newborn });
  for (const category of CHILD_COSTS) put(category, mine.sums[category] ?? 0);
  return before - yearTax(calculatePersonal(without)) - calculatePersonal(spouse).finalTax;
}

export function calculatePersonal(book: PersonalBook): PersonalReturn {
  const best = (joined: boolean) => {
    const special = compute(book, true, joined);
    // 특별공제를 하나도 안 받고 표준세액공제(13만원)를 받는 편이 나으면 자동으로 고른다.
    const standard = compute(book, false, joined);
    return special.finalTax + special.penalty <= standard.finalTax + standard.penalty ? special : standard;
  };
  const other = otherIncome(book), { otherJoin } = book.answers;
  if (!other.income) return best(false);
  const joined = best(true);
  if (other.must || otherJoin) return joined;
  const apart = best(false);
  if (!apart.ready) return joined;
  const better = yearTax(joined) < yearTax(apart);
  if (better && otherJoin !== false && apart.filing === "income_tax") return joined;
  if (!better) apart.reviewReasons.push("강연료·원고료는 이미 뗀 세금으로 끝내는 편이 나아서 합치지 않았어요. 소득이 300만원을 넘지 않으면 그대로 두어도 돼요.");
  return apart;
}

function compute(book: PersonalBook, itemized: boolean, joined: boolean): PersonalReturn {
  const { answers, year } = book;
  const reviewReasons = new Set<string>();
  if (year === 2027) reviewReasons.add("2027년 귀속은 2026년 12월 22일에 공포된 법으로 계산했어요. 청년 나이와 지역 우대처럼 시행령이 정하는 기준은 아직 넣지 않았어요.");
  if (year < 2025 || year > 2027) reviewReasons.add(`${year}년 소득은 그해 법을 모두 확인하지 못했어요. 신고하기 전에 그해 기준을 봐 주세요.`);
  const pays = yearPays(book);
  const yearly = pays.filter((pay) => pay.kind === "yearly");
  const slips = pays.filter((pay) => pay.kind === "payslip");
  const months = new Set(slips.map((pay) => pay.date.slice(0, 7))).size;
  const wages = yearly.length ? yearly : slips;
  const scale = yearly.length || months === 0 ? 1 : 12 / months;
  const add = (key: "gross" | "tax" | "pension" | "health" | "employment") =>
    Math.round(wages.reduce((acc, pay) => acc + pay[key], 0) * scale);
  const gross = yearly.length ? add("gross") : answers.gross ?? add("gross");
  if (!yearly.length && months > 0 && months < 12) {
    if (answers.gross == null) reviewReasons.add(`급여명세서 ${months}개월분으로 1년 급여를 어림했어요. 1년치 원천징수영수증을 올리면 정확해져요.`);
    else if (answers.withheld == null && add("tax")) reviewReasons.add("급여에서 뗀 소득세로 1년 세금을 어림했어요. 실제로 낸 금액을 적으면 정확해져요.");
    if (answers.gross != null && (add("pension") || add("health") || add("employment")))
      reviewReasons.add("급여명세서의 보험료로 1년 보험료를 어림했어요. 1년치 원천징수영수증을 올리면 정확해져요.");
  }
  // 제73조②·제137조의2·제138조: 별도 정산한 두 근무지는 합산 신고. 월 명세서 수로 판단하지 않는다.
  const employerIds = new Set(yearly.map(p => p.payerNo?.replace(/\D/g, "")).filter(Boolean));
  const employerNames = new Set(yearly.map(p => p.payer.replace(/\s/g, "")).filter(Boolean));
  const multiple = employerIds.size > 1 || (!employerIds.size && employerNames.size > 1);
  if (multiple) reviewReasons.add("회사마다 따로 연말정산했다고 보고 5월에 합쳐서 하는 신고를 셈했어요. 이미 한 회사에서 합쳐 정산했다면 이전 회사 급여와 세금은 빼 주세요.");
  else if (yearly.length > 1) reviewReasons.add("근무처별 원천징수영수증이 여러 장이에요. 전 직장 소득이 두 번 들어가지 않았는지 봐 주세요.");
  const free = pays.filter((pay) => pay.kind === "freelance");
  const net = freelanceNet(book, free.length > 0);
  // 소득세와 그 10%인 지방소득세를 뗀 돈이 통장에 들어온다.
  // 12월에 일하고 1월에 받은 돈처럼 지급 시기가 다르면 설정에서 실제로 뗀 비율을 고른다.
  // 고르지 않았으면 그해 받은 돈의 일반 비율로 어림하고, 섞였다고 답한 때만 영수증을 기다린다.
  const netRate = answers.freelanceNetRate;
  const cut = netRate === "2.2" && !keepsThree(answers.freelanceCode) ? 2 : netRate === "3.3" ? 3 : netRate == null ? freelanceTaxRate(year, answers.freelanceCode) : 0;
  const pendingFree = net > 0 && book.pays.some(p => p.kind === "freelance" && p.check && (p.dateMissing || p.date.startsWith(`${year}-`)));
  const netHeld = net > 0 && !cut;
  const freelance = net && !netHeld ? Math.round(net * 1000 / (1000 - cut * 11)) : free.reduce((acc, pay) => acc + pay.gross, 0);
  if (pendingFree) reviewReasons.add("사업소득 원천징수영수증에 확인할 금액이 있어요. 확인하기 전까지는 통장에 받은 돈으로 어림해요.");
  if (netHeld) reviewReasons.add("사업소득 실입금의 공제율이 확인되지 않거나 섞여서 총수입과 뗀 세금의 역산을 보류했어요. 지급별 원천징수영수증을 올려 주세요.");
  else if (net) reviewReasons.add(`${cut * 11 / 10}% 수입을 통장에 받은 돈으로 어림했어요. 신고하려면 사업소득 원천징수영수증을 올려 주세요.`);
  for (const pay of free) if (pay.withholdingNote) reviewReasons.add(pay.withholdingNote);
  const other = otherIncome(book);
  if (joined && other.guess) reviewReasons.add("강연료·원고료는 통장에 받은 돈으로 어림했어요. 신고하려면 기타소득 원천징수영수증을 올려 주세요.");
  const combined = freelance > 0 || multiple || joined;
  const paidAtWork = yearly.length
    ? yearly.reduce((sum, pay) => sum + (combined ? pay.settledTax ?? pay.tax : pay.tax), 0)
    : answers.withheld ?? add("tax");
  const withheld = paidAtWork + (net ? Math.floor(freelance * cut / 100) : free.reduce((acc, pay) => acc + pay.tax, 0)) + (joined ? other.tax : 0);

  const wageIncome = gross - wageDeduction(gross);
  // 지난해 영수증이 있으면 묻지 않고도 안다. 적게 올렸을 수 있어 많은 쪽만 믿는다.
  const lastFree = book.pays.reduce((sum, pay) => pay.kind === "freelance" && !pay.check && !pay.dateMissing && pay.date.startsWith(`${year - 1}-`) ? sum + pay.gross : sum, 0);
  const simpleOk = ((multiple || joined) && !freelance) || ((answers.bigFreelance ?? lastFree >= 36_000_000) !== true && freelance < 75_000_000);
  if (freelance > 0) {
    if (!simpleOk) reviewReasons.add(`${freelance >= 75_000_000 ? `${year}년 수입이 7,500만원 이상이라` : `${year - 1}년 수입이 3,600만원 이상이라`} 단순경비율 대신 기준경비율로 셈했어요. 일하는 데 쓴 돈이 더 많으면 장부로 신고하는 편이 나아요.`);
    else {
      if (!FREELANCE_CODES.some(({ code }) => code === answers.freelanceCode) || answers.bigFreelance == null) reviewReasons.add(`하는 일이나 ${year - 1}년 프리랜서 수입을 아직 답하지 않았어요. 답하면 인정받는 비용이 정해져요.`);
    }
  }
  const unsettled = combined && gross > 0 && (!yearly.length ? answers.withheld == null : yearly.some((pay) => pay.settledTax == null));
  if (unsettled) reviewReasons.add("회사에서 이미 낸 소득세는 원천징수영수증의 '결정세액'으로 셈해야 정확해요. 영수증을 올리거나 금액을 적어 주세요.");
  const freelanceExpense = simpleOk ? simpleExpense(freelance, answers.freelanceCode) : standardExpense(freelance, answers.freelanceCode, lastFree >= 75_000_000, answers.freelanceCosts ?? 0);
  const freelanceIncome = freelance - freelanceExpense;
  const income = wageIncome + freelanceIncome + (joined ? other.income : 0);
  // 3.3% 수입도 있다고 했으면 금액을 적기 전에도 5월 신고다. 0원이라고 답하면 연말정산으로 끝난다.
  const filing = combined || netHeld || (answers.job === "both" && answers.freelanceNet == null) || (!gross && (answers.job === "freelancer" || answers.job === "both")) ? "income_tax" : "year_end";

  const sums: Partial<Record<DeductCategory, number>> = {};
  const usage: CardUsage = { card: 0, debit: 0, cash: 0, culture: 0, market: 0, transit: 0 };
  const bundles = bundleIndex(book);
  for (const item of book.items) {
    const status = itemStatus(item, book, bundles);
    if (!status.ok) {
      if (item.date.startsWith(String(year)) && item.check === bundleConflict) reviewReasons.add(`${itemLabel(item)} 제외: ${status.why}`);
      if (item.date.startsWith(String(year)) && (sportsTooEarly(item) || item.check === CARD_OVERLAP_CHECK || item.check === CARD_SOURCE_CHECK || item.check === RECEIPT_OVERLAP_CHECK || item.check === RECEIPT_CARD_CHECK)) reviewReasons.add(status.why);
      continue;
    }
    if (item.sportsCandidate && item.date >= SPORTS_START && item.category === "usage" && cultureRate(gross, year)) reviewReasons.add(sportsReview);
    sums[item.category] = (sums[item.category] ?? 0) + item.amount;
    const line = cardLine(item, gross, year);
    if (line) {
      if (line !== item.category && unconfirmedPay(item)) reviewReasons.add(`${DEDUCT_LABEL[item.category]} 합계는 무엇으로 결제했는지 적혀 있지 않아 신용카드로 셈했어요.`);
      usage[line] += item.amount;
    } else if (item.pay && countCardPayment(item, book, bundles)) usage[item.pay] += item.amount;
  }
  // 카드 취소가 한 해 사용액보다 크더라도 음수 공제는 만들지 않는다.
  for (const key of Object.keys(usage) as (keyof CardUsage)[]) usage[key] = Math.max(0, usage[key]);
  const of = (category: DeductCategory) => Math.max(0, sums[category] ?? 0);

  const older = answers.olderChildren ?? 0;
  const younger = answers.youngerChildren ?? 0;
  const kids = older + younger;
  const people = 1 + (answers.spouse ? 1 : 0) + kids + (answers.parents ?? 0) + (answers.siblings ?? 0);
  const basic = people * BASIC_DEDUCTION;
  // 소득세법 제51조①: 한부모와 부녀자가 겹치면 한부모만. 부녀자는 종합소득금액 3천만원 이하만.
  const single = answers.single === true && kids > 0 && !answers.spouse;
  const parents = answers.parents ?? 0;
  const extras = { seniors: Math.min(answers.seniors ?? 0, parents) + Math.min(answers.elder ?? 0, people - parents - kids), disabled: Math.min(answers.disabled ?? 0, people),
    single, woman: !single && answers.woman === true && income <= 30_000_000 };
  const extra = extras.seniors * 1_000_000 + extras.disabled * 2_000_000 + (extras.single ? 1_000_000 : 0) + (extras.woman ? 500_000 : 0);
  const pensionPaid = Math.max(add("pension"), of("publicPension"));
  const hasWage = gross > 0;
  // 소득세법 제52조, 조특법 제87조·제126조의2: 근로소득에서만 차감한다.
  const health = itemized && hasWage ? Math.min(wageIncome, Math.max(add("health") + add("employment"), of("healthInsurance"))) : 0;
  const housing = hasWage && gross <= 70_000_000 && answers.noHouse === true ? Math.min(wageIncome - health, Math.floor(Math.min(of("housingSavings"), year < 2024 ? 2_400_000 : 3_000_000) * 0.4)) : 0;
  // 제52조④: 전세대출 원리금 40%는 청약저축과 합쳐 400만원까지. ⑤⑥: 주택담보대출 이자는 앞의 둘과 합쳐 상환 조건별 한도까지.
  const wantsLoan = itemized && hasWage;
  const lease = wantsLoan && answers.noHouse === true
    ? Math.min(wageIncome - health - housing, 4_000_000 - housing, Math.floor(of("leaseLoan") * 40 / 100)) : 0;
  const mortgageCap = answers.mortgage && answers.mortgage !== "no" ? (year < 2024 ? MORTGAGE_CAP_2023 : MORTGAGE_CAP)[answers.mortgage] : 0;
  const mortgage = wantsLoan ? Math.max(0, Math.min(wageIncome - health - housing - lease, mortgageCap - housing - lease, of("mortgage"))) : 0;
  const loan = lease + mortgage;
  if (of("leaseLoan")) reviewReasons.add("전세·월세 대출은 전용 85㎡ 이하 집을 빌린 무주택 세대주의 원금과 이자만 돼요. 개인에게 빌렸다면 총급여 5천만원 이하여야 해요.");
  if (of("mortgage") && answers.mortgage !== "no") reviewReasons.add(answers.mortgage === "old"
    ? "2011년까지 빌린 주택담보대출은 상환기간에 따라 한도가 1,000만~1,500만원일 수 있어요. 여기서는 600만원까지만 계산했어요."
    : "주택담보대출 이자는 집이 한 채이고 직접 살 때, 집을 산 때의 기준시가가 6억원(2019~2023년에 샀다면 5억원) 이하일 때만 돼요.");
  const card = cardDeduction(usage, gross, kids, year);
  card.deduction = Math.min(wageIncome - health - housing - loan, card.deduction);
  // 신고서 제40호(4) 작성방법: 개인연금저축은 납입액의 40%와 72만원 중 적은 금액.
  const personalPension = Math.min(720_000, Math.floor(of("personalPension") * 40 / 100));
  // 조특법 제91조의20: 납입 600만원까지 40%. 근로소득만 있으면 총급여 8천만원, 아니면 종합소득 6,700만원을 넘는 해는 못 받는다.
  const fundOk = freelance > 0 || joined ? income <= 67_000_000 : gross <= 80_000_000;
  const youthFund = fundOk ? Math.floor(Math.min(of("youthFund"), 6_000_000) * 40 / 100) : 0;
  if (of("youthFund")) reviewReasons.add(fundOk ? "청년형 장기펀드는 2025년까지 가입해 유지 중인 계좌만 돼요."
    : "올해 소득이 청년형 장기펀드 공제 기준을 넘어 빼지 않았어요.");
  const wageLeft = hasWage ? Math.max(0, wageIncome - health - housing - loan - card.deduction) : 0;
  // 조특법 제88조의4①. 벤처기업은 1,500만원까지지만 자료로 알 수 없어 400만원까지만 센다.
  const employeeStock = Math.min(wageLeft, of("employeeStock"), 4_000_000);
  if (of("employeeStock") > 4_000_000) reviewReasons.add("우리사주 출연금은 400만원까지 셈했어요. 벤처기업이면 1,500만원까지예요.");
  const growthFund = year >= 2026 ? growthFundDeduction(of("growthFund")) : 0;
  if (growthFund) reviewReasons.add("국민성장펀드 공제는 전용계좌로 가입하고 3년 이상 유지할 때만 받아요. 납입증명서 금액과 같은지 봐 주세요.");
  const besides = loan + housing + (hasWage ? card.deduction : 0) + employeeStock + growthFund;
  const yellowPaid = freelance > 0 ? Math.min(freelanceIncome, of("yellowUmbrella"), yellowUmbrellaCap(freelanceIncome, year)) : 0;
  const beforeYellow = Math.max(0, income - basic - extra - health - personalPension - youthFund - Math.min(25_000_000, besides) - pensionPaid);
  const freelanceShare = income > 0 ? freelanceIncome / income : 0;
  const yellow = umbrellaWithinMinimum(beforeYellow, yellowPaid, freelanceShare);
  // 그 밖의 소득공제는 합쳐서 연 2,500만원까지 (조특법 제132조의2)
  const capped = besides + yellow;
  const others = Math.min(25_000_000, capped);
  // 소득세법 제51조의3③: 종합소득금액을 넘는 부분부터 연금보험료 미공제로 처리한다.
  const pension = Math.min(pensionPaid, Math.max(0, income - basic - extra - health - personalPension - youthFund - others));
  // 신고서의 소득공제 합계는 각 줄을 더한 값이다. 소득보다 커도 자르지 않고 과세표준만 0원이 된다.
  const total = basic + extra + pension + health + personalPension + youthFund + others;
  const base = Math.max(0, income - total);
  const { rate, minus } = bracketOf(base);
  const tax = incomeTaxOn(base);

  // 원 단위로 한 번만 절사한다. 비율을 먼저 실수로 만들면 경계에서 1원이 달라진다.
  const wagePortion = (percent: number) => income > 0
    ? Number(BigInt(tax) * BigInt(wageIncome) * BigInt(percent) / (BigInt(income) * 100n)) : 0;
  const wageTax = wagePortion(100);
  const reductionRate = answers.smallCompany === "youth" ? 90 : answers.smallCompany === "other" ? 70 : 0;
  const reduction = Math.min(2_000_000, wagePortion(reductionRate));
  if (reduction > 0) reviewReasons.add("근로소득 전액을 감면받는 급여로 셈했어요. 감면받는 회사에서, 감면 기간 안에 받은 급여가 맞는지 봐 주세요.");
  if (reductionRate === 70 && year >= 2027) reviewReasons.add("중소기업 취업자 감면은 70%로 계산했어요. 2027년부터 회사가 지방 우대 지역에 있으면 75~90%예요.");

  let left = tax - reduction;
  const take = (value: number) => {
    const used = Math.max(0, Math.min(left, Math.floor(value)));
    left -= used;
    return used;
  };
  const wage = wageTax > 0 ? take(wageCredit(wageTax, gross) * (wageTax - reduction) / wageTax) : 0;
  const claimed = answers.married && year >= 2024 && year <= 2026;
  const conflict = claimed && [2024, 2025, 2026].find(y => y !== year && book.pastAnswers?.[y]?.married);
  if (conflict) reviewReasons.add(`혼인공제를 아직 안 넣었어요. ${conflict}년에도 받는 것으로 골랐어요. 혼인신고한 해에만 남겨 주세요.`);
  const marriage = claimed && !conflict ? take(500_000) : 0;
  if (marriage > 0) reviewReasons.add("혼인신고한 해에 평생 한 번만 받는 공제예요. 전에 받은 적이 있으면 골라 둔 것을 빼 주세요.");
  const child = take(childCredit(older, year));
  const birth = take(birthCredit(answers.newborn ?? 0, year));
  const onlyWage = freelance === 0;
  const pensionRate = (onlyWage && !joined ? gross <= 55_000_000 : income <= 45_000_000) ? 0.15 : 0.12;
  const wants = itemized && hasWage;
  // 제61조①·시행령 제119조의3①: 아래 네 항목만 공유하는 한도. 제59조 근로소득세액공제는 별도다.
  let specialLeft = wageTax;
  const takeSpecial = (value: number) => {
    const used = wants ? take(Math.min(value, specialLeft)) : 0;
    specialLeft -= used;
    return used;
  };
  const insurance = takeSpecial(Math.min(of("insurance"), 1_000_000) * 12 / 100);
  // 제59조의4①1호: 장애인전용 보험은 일반 보장성 보험과 따로 100만원까지 15%
  const insuranceDisabled = takeSpecial(Math.min(of("insuranceDisabled"), 1_000_000) * 15 / 100);
  if (of("insuranceDisabled") && !extras.disabled) reviewReasons.add("장애인전용 보험료는 기본공제를 받는 장애인을 위한 보험만 돼요. 가족 공제에서 장애인 수를 확인해 주세요.");

  // 총급여 3%를 넘는 의료비만. 문턱은 가족 의료비에서 먼저 깎는다 (제59조의4 제2항)
  const floor = gross * 0.03;
  const refunded = of("medicalRefund");
  // 간소화 의료비 합계에는 난임시술비도 들어 있다. 따로 적은 만큼 빼서 공제도 서식도 두 번 세지 않는다.
  const infertilityPaid = of("infertility");
  const inBundle = book.items.some(i => i.source === "hometax" && (i.category === "medicalSelf" || i.category === "medicalFamily") && itemStatus(i, book).ok);
  if (inBundle && infertilityPaid) {
    const rest = Math.max(0, infertilityPaid - of("medicalSelf"));
    sums.medicalSelf = Math.max(0, of("medicalSelf") - infertilityPaid);
    sums.medicalFamily = Math.max(0, of("medicalFamily") - rest);
  }
  const medicalSelf = of("medicalSelf"), medicalFamily = of("medicalFamily");
  const selfPaid = medicalSelf + Math.min(of("glasses"), 500_000 * people);
  const self = Math.max(0, selfPaid - refunded);
  const familyRefunded = Math.max(0, refunded - medicalSelf - of("glasses"));
  // 산후조리원은 출산 한 번에 200만원까지다 (시행령 제118조의5①7). 2023년까지는 총급여 7천만원 이하만.
  const postnatal = year < 2024 && gross > 70_000_000 ? 0 : Math.min(of("postnatal"), POSTNATAL_CAP);
  const family = Math.max(0, medicalFamily + postnatal - familyRefunded);
  const infertility = Math.max(0, infertilityPaid - Math.max(0, familyRefunded - medicalFamily - postnatal));
  const familyOver = Math.min(7_000_000, Math.max(0, family - floor));
  const selfOver = Math.max(0, self - Math.max(0, floor - family));
  const infertilityOver = Math.max(0, infertility - Math.max(0, floor - family - self));
  const medical = takeSpecial(((familyOver + selfOver) * 15 + infertilityOver * 30) / 100);
  if (infertilityPaid && inBundle) reviewReasons.add("난임시술비는 간소화 의료비에 이미 들어 있다고 보고 그만큼 빼서 30%로 계산했어요. 간소화에 없는 금액이면 의료비에도 더해 주세요.");
  if (refunded && of("medicalFamily") && (of("medicalSelf") || of("glasses")))
    reviewReasons.add("실손보험금은 내 의료비부터 뺐어요. 가족이 받은 보험금이면 금액이 달라질 수 있어요.");
  if (of("postnatal") > POSTNATAL_CAP) reviewReasons.add("산후조리원은 출산 한 번에 200만원까지만 의료비로 셈했어요. 한 해에 두 번 출산했다면 확인해 주세요.");
  if (of("glasses") > 500_000) reviewReasons.add("안경·렌즈는 한 사람당 1년에 50만원까지예요. 한 사람 몫이 넘지 않는지 봐 주세요.");
  if (hasWage && (medicalSelf || medicalFamily) && (younger || answers.newborn || inBundle))
    reviewReasons.add("미숙아의 특별한 치료비와 선천성이상아의 해당 질환 치료비는 20% 공제 대상일 수 있어요. 여기서는 일반 의료비와 구분하지 못하니 신고할 때 따로 확인해 주세요.");
  if (of("medicalFamily") || book.items.some(i => i.source === "hometax" && i.category === "medicalSelf" && i.date.startsWith(String(year)) && !i.check))
    reviewReasons.add("의료비는 가족의 나이나 소득과 상관없이 실제로 낸 사람이 받아요. 맞벌이라면 둘이 같은 의료비를 넣지 않았는지 봐 주세요. 가족 몫은 700만원까지지만 본인·65세 이상 등은 한도가 없어요.");

  const seats = Math.max(1, kids);
  // 소득세법 제59조의4③3: 장애인 특수교육비에는 한도가 없다.
  const educationBase = of("educationSelf") + of("educationSpecial")
    + Math.min(of("educationChild") + Math.min(of("uniform"), 500_000 * seats), 3_000_000 * seats)
    + Math.min(of("educationUniv"), 9_000_000 * seats);
  const education = takeSpecial(educationBase * 15 / 100);
  if (of("educationChild") || of("educationUniv") || of("uniform"))
    reviewReasons.add(`가족 교육비는 한 명당 얼마인지 몰라 어림했어요. 한 명당 취학 전·초중고는 300만원, 대학생은 900만원, 중고생 교복은 50만원까지예요.${year === 2025 ? " 소득이 많은 가족의 교육비는 빼 주세요." : ""}`);
  const rentOk = answers.noHouse === true && gross <= (year < 2024 ? 70_000_000 : 80_000_000) && income <= (year < 2024 ? 60_000_000 : 70_000_000);
  const rentBase = Math.min(of("rent"), year < 2024 ? 7_500_000 : year < 2027 ? 10_000_000 : 14_000_000);
  const rentRate = gross <= 55_000_000 && income <= 45_000_000 ? 0.17 : 0.15;
  const rent = rentOk ? takeSpecial(rentBase * Math.round(rentRate * 100) / 100) : 0;
  if (rent > 0 && rentRate < 0.17 && year >= 2027 && year <= 2029) reviewReasons.add("청년이면 월세 공제율이 15%가 아니라 17%예요. 나이 기준은 시행령에서 정해요.");
  if (of("rent")) reviewReasons.add("월세는 집이 없는 세대만 받아요. 계약서와 전입 주소가 같은지, 배우자도 신청하지 않았는지 봐 주세요.");
  const tenth = (value: number) => (Math.min(value, 100_000) * 100) / 110;
  // 조특법 제76조·제58조. 사업자의 10만원 초과분은 필요경비 검토 대상이다.
  const politicalSum = Math.min(of("political"), onlyWage ? income : 100_000);
  const political = take(tenth(politicalSum) + Math.min(29_900_000, Math.max(0, politicalSum - 100_000)) * 0.15
    + Math.max(0, politicalSum - 30_000_000) * 0.25);
  const homeSum = Math.min(of("hometown"), !onlyWage ? 100_000 : year < 2025 ? 5_000_000 : 20_000_000);
  const hometown = take(tenth(homeSum) + Math.min(Math.max(0, homeSum - 100_000), 100_000) * (year >= 2026 ? 0.4 : 0.15)
    + Math.max(0, homeSum - 200_000) * 0.15);
  if (year >= 2027 && homeSum > 100_000)
    reviewReasons.add("고향사랑기부금은 가장 낮은 공제율로 계산했어요. 지방 우대 지역에 기부했다면 10만원 초과분을 50%까지 돌려받아요.");
  if (year >= 2025 && homeSum > (year === 2025 ? 100_000 : 200_000))
    reviewReasons.add("고향사랑기부금은 일반 지역 기준으로 셈했어요. 특별재난지역에 냈다면 더 돌려받을 수 있으니 기부한 날과 지역을 봐 주세요.");
  if (year === 2026 && combined && (older || homeSum > 100_000))
    reviewReasons.add("지금 나와 있는 서식과 2026년 기준이 조금 달라요. 자녀는 2016년생까지, 고향사랑기부금은 10만원 넘고 20만원까지 40%로 셈했어요. 신고할 때는 새 서식을 써 주세요.");
  const standard = itemized && hasWage ? 0 : take(hasWage ? 130_000 : 70_000);
  const efile = combined && answers.selfFiling !== false && answers.lateFiling !== true
    ? take(yellowPaid ? Math.min(incomeFilingCredit(year), Math.max(0, tax - minimumTax(incomeTaxOn(beforeYellow), freelanceShare))) : incomeFilingCredit(year)) : 0;
  // 제61조②의 공제군 한도를 먼저 적용하고, ③의 전체 초과액만큼 연금계좌 미공제로 본다.
  const pensionRequested = Math.floor(pensionCreditBase(of("pensionSavings"), of("retirementPension")) * Math.round(pensionRate * 100) / 100);
  const donationRoom = Math.max(0, tax - child - birth - pensionRequested - insurance - insuranceDisabled - medical - education - political - hometown - standard);
  // 소득세법 제59조의4④·⑨2: 사업소득만 있는 경우와 달리 합산 기타소득도 대상이다.
  // 근로소득이 없으면 표준세액공제와 일반기부금이 양자택일이 아니다.
  const claimGift = hasWage ? itemized : joined;
  const gift = Math.min(of("donation"), Math.floor(income * 30 / 100));
  const giftCredit = Math.floor((Math.min(gift, 10_000_000) * 15 + Math.max(0, gift - 10_000_000) * 30) / 100);
  const donation = claimGift ? take(Math.min(donationRoom, giftCredit)) : 0;
  if ((hasWage || joined) && (of("donation") > gift || giftCredit > donationRoom))
    reviewReasons.add("일반 기부금 중 소득 한도나 공제기준산출세액을 넘긴 몫은 다음 해부터 10년간 이월할 수 있어요. 지난해 이월액은 자동으로 더하지 않으니 기부금명세서를 확인해 주세요.");
  if (of("donation")) reviewReasons.add("일반 기부금은 종교단체가 아닌 곳에 낸 것으로 셈했어요. 종교단체라면 한도가 달라요.");
  const pensionCredit = take(pensionRequested);
  const credits = {
    wage, child, birth, marriage, pension: pensionCredit, insurance, insuranceDisabled, medical, education, donation, political, hometown, rent, standard, efile,
    total: wage + child + birth + marriage + pensionCredit + insurance + insuranceDisabled + medical + education + donation + political + hometown + rent + standard + efile,
  };
  const bases = {
    insurance: wants ? Math.min(of("insurance"), 1_000_000) : 0,
    insuranceDisabled: wants ? Math.min(of("insuranceDisabled"), 1_000_000) : 0,
    medical: wants ? Math.floor(familyOver + selfOver + infertilityOver) : 0,
    education: wants ? educationBase : 0,
    rent: wants && rentOk ? rentBase : 0,
    donation: claimGift ? gift : 0,
  };
  const finalTax = tax - reduction - credits.total;
  // 소득세법 제81조의5: 산출세액 중 장부 없는 소득 몫의 20%. 지난해 수입 4,800만원 미만은 빼 준다 (시행령 제147조①·제132조④).
  // 회사가 연말정산해 주는 보험 모집·음료 배달·방문판매 소득만 있으면 뺀다 (같은 항 제3호, 법 제73조①4). 복식부기 의무자는 아니다.
  const exempt = keepsThree(answers.freelanceCode) && lastFree < 75_000_000 && !gross && !joined;
  const unkept = freelance > 0 && !simpleOk && income > 0 && !exempt ? Math.floor(tax * freelanceIncome / income * 0.2) : 0;
  // 지난해 영수증으로 확인한 때에만 예상 세금에 넣는다. 모르는 수입을 넘겨짚지 않는다.
  const penalty = lastFree >= 48_000_000 ? unkept : 0;
  if (unkept > 0) reviewReasons.add(`${year - 1}년 수입이 4,800만원 이상${penalty ? "이라" : "이면"} 장부를 쓰지 않은 가산세 ${short(unkept)}이 더 붙어요. ${penalty ? "예상 세금에 넣었어요." : "여기 세금에는 넣지 않았어요."} ${lastFree >= 75_000_000 ? "7,500만원도 넘어 기준경비율은 절반만 넣었어요." : "7,500만원 이상이면 기준경비율도 절반만 인정돼요."}`);
  if (yellow < yellowPaid && finalTax > 0) reviewReasons.add(umbrellaNote(yellowPaid, yellow));
  const pensionLeft = pensionNote(of("pensionSavings") + of("retirementPension"), pensionCredit, pensionRate);
  if (pensionLeft) reviewReasons.add(pensionLeft);
  return {
    year, wageTax, reviewReasons: [...reviewReasons], filing, gross, payMonths: yearly.length || answers.gross !== null || months === 0 ? 12 : months,
    wageIncome, freelance, freelanceExpense, freelanceIncome, simpleOk, other: { ...other, joined }, income, pensionPaid, people, sums, card,
    deductions: { basic, extra, pension, health, loan, housing, card: hasWage ? card.deduction : 0, yellowUmbrella: yellow, personalPension, youthFund, employeeStock, growthFund, over: capped - others, total },
    extras, loans: { lease, mortgage },
    base, rate, minus, tax, reduction, credits, bases, pensionRate, rentRate, finalTax, penalty, withheld,
    refund: withheld - finalTax - penalty, ready: !netHeld && (gross > 0 || freelance > 0 || joined),
    paidUnknown: gross > 0 && !wages.length && answers.withheld == null, paidGuess: unsettled && wages.length > 0, freelanceGuess: net > 0, freelanceNetHeld: netHeld,
  };
}

// ─── 질문과 추천 ────────────────────────────────────────────────

export interface PersonalQuestion {
  key: keyof PersonalAnswers;
  title: string;
  detail: string;
  type: "choice" | "count" | "money";
  options?: { label: string; value: string }[];
  /** 같은 묶음의 질문은 한 화면에서 해당하는 것만 고른다. */
  group?: "family";
  /** "해당 없음"일 때 저장할 답 */
  none?: 0 | false;
}

const yesNo = (yes = "네", no = "아니요") => [{ label: yes, value: "true" }, { label: no, value: "false" }];

/** 올린 간소화 자료에 나온 자녀와 부모님 수. 소득이 있는지는 알 수 없어 답을 대신하지 않고 칸만 미리 채운다. */
export function familyHint(book: PersonalBook): Partial<Record<"olderChildren" | "youngerChildren" | "parents", number>> {
  const born = new Set(book.docs.flatMap(doc => doc.family?.year === book.year ? doc.family.born : []));
  const count = (test: (year: number) => boolean) => [...born].filter(date => test(Number(date.slice(0, 4)))).length;
  const cutoff = childCutoff(book.year);
  const hint = {
    olderChildren: count(y => book.year - y <= 20 && y <= cutoff),
    youngerChildren: count(y => book.year - y <= 20 && y > cutoff),
    parents: count(y => book.year - y >= 60),
  };
  return Object.fromEntries(Object.entries(hint).filter(([, n]) => n > 0));
}

/** 한 번에 하나씩 묻는다. 자료로 알 수 있는 건 묻지 않고, 답에 따라 필요 없는 질문은 건너뛴다. */
export function personalQuestions(book: PersonalBook, result = calculatePersonal(book)): PersonalQuestion[] {
  const { answers, year } = book;
  const pays = yearPays(book);
  const list: PersonalQuestion[] = [];
  const hasWage = pays.some(isWage) || answers.gross !== null;
  const documented = pays.some((pay) => pay.kind === "freelance");
  const hasFree = documented || result.freelanceGuess;
  const ask = (condition: boolean, question: PersonalQuestion) => {
    if (condition && answers[question.key] == null) list.push(question);
  };
  ask(!hasWage && !hasFree, {
    key: "job", type: "choice", title: "어떻게 돈을 버세요?", detail: "맞는 신고 방법을 알아서 골라 드려요.",
    options: [{ label: "회사에 다녀요", value: "employee" }, { label: `${freelanceTaxName(year)} 떼고 받아요`, value: "freelancer" }, { label: "둘 다요", value: "both" },
      ...(result.other.gross ? [{ label: "강연료·원고료만 받았어요", value: "other" }] : [])],
  });
  const wage = answers.job === "employee" || answers.job === "both" || hasWage;
  ask(wage && !hasWage, { key: "gross", type: "money", title: `${year}년 세전 연봉은 얼마예요?`, detail: "급여명세서나 원천징수영수증을 올리면 자동으로 채워져요." });
  ask(result.gross > 0 && !pays.some(isWage), { key: "withheld", type: "money", title: `${year}년 월급에서 뗀 소득세는요?`, detail: "급여명세서 '소득세'를 1년치 더한 금액이에요. 적으면 돌려받거나 더 낼 돈이 나와요." });
  ask(!documented && (answers.job === "both" || (answers.job === "freelancer" && !hasWage)), { key: "freelanceNet", type: "money", title: `${year}년에 ${freelanceTaxName(year, answers.freelanceCode)} 떼고 받은 돈은요?`, detail: "통장에 들어온 금액을 모두 더해 주세요. 떼기 전 금액과 뗀 세금은 알아서 셈해요." });
  // 영수증에 업종이 둘 이상이면 수입이 큰 일부터 보인다. 94로 시작하는 일은 한 건으로 합쳐 신고한다.
  const jobs = FREELANCE_CODES.map((item) => ({ ...item, gross: pays.reduce((sum, pay) => sum + (pay.kind === "freelance" && pay.industry === item.code ? pay.gross : 0), 0) }))
    .filter(({ gross }) => gross > 0).sort((x, y) => y.gross - x.gross);
  ask(hasFree, {
    key: "freelanceCode", type: "choice", title: jobs.length > 1 ? "어떤 일의 수입이 가장 커요?" : "어떤 일을 하세요?",
    detail: jobs.length > 1
      ? `${jobs.map(({ label, gross }) => `${label} ${gross.toLocaleString("ko-KR")}원`).join(", ")}이 들어왔어요. 신고할 때는 한 가지 일로 합쳐 적어요.`
      : "직업마다 자동으로 인정되는 비용이 달라요.",
    options: [...jobs, ...FREELANCE_CODES.filter(({ code }) => !jobs.some((job) => job.code === code))].map((item) => ({ label: item.label, value: item.code })),
  });
  ask(hasFree && result.simpleOk, { key: "bigFreelance", type: "choice", title: `${year - 1}년 프리랜서 수입이 3,600만원 이상이었나요?`, detail: `미만이거나 ${year}년에 처음이면 영수증 없이도 비용을 크게 인정받아요.`, options: yesNo("네, 이상이에요", "아니요") });
  ask(true, { group: "family", none: false, key: "spouse", type: "choice", title: "소득이 거의 없는 배우자가 있나요?", detail: `배우자 소득금액이 ${dependentLimit(year)} 이하면 150만원을 공제받아요.`, options: yesNo("있어요", "없어요") });
  const familyIncome = `연 소득금액 ${dependentLimit(year)} 이하여야 해요.`;
  ask(true, { group: "family", none: 0, key: "olderChildren", type: "count", title: `${childCutoff(year)}년 12월 31일까지 태어난 자녀는 몇 명인가요?`, detail: `20세 이하 자녀·손자녀예요. 장애인은 나이 제한이 없어요. ${familyIncome}` });
  ask(true, { group: "family", none: 0, key: "youngerChildren", type: "count", title: `${childCutoff(year) + 1}년부터 태어난 자녀는 몇 명인가요?`, detail: `기본공제 대상인 자녀·손자녀만 세어 주세요. ${familyIncome}` });
  ask((answers.youngerChildren ?? 0) > 0 && year <= 2026, {
    key: "newborn", type: "choice", title: `${year}년에 태어나거나 입양한 아이가 있나요?`, detail: "첫째 30만원, 둘째 50만원, 셋째부터 70만원이에요.",
    options: [{ label: "없어요", value: "0" }, { label: "첫째", value: "1" }, { label: "둘째", value: "2" }, { label: "셋째 이상", value: "3" }],
  });
  ask(true, { group: "family", none: 0, key: "parents", type: "count", title: "60세 이상이고 소득이 거의 없는 부모님은요?", detail: `${familyIncome} 따로 살아도 생활비를 드리면 돼요. 형제가 이미 공제받으면 빼 주세요. 장애인이면 60세가 안 되어도 돼요.` });
  ask(true, { group: "family", none: 0, key: "siblings", type: "count", title: "함께 사는 20세 이하 또는 60세 이상 형제자매는요?", detail: `${familyIncome} 내가 생활비를 대는 형제자매로 배우자의 형제자매도 돼요. 장애인이면 나이는 상관없어요.` });
  ask(true, { group: "family", none: 0, key: "elder", type: "count", title: "부모님 말고 나, 배우자, 형제자매 중 70세 이상은요?", detail: "한 명마다 100만원을 더 공제받아요. 부모님은 따로 여쭤봐요." });
  ask(true, { group: "family", none: 0, key: "disabled", type: "count", title: "나와 위 가족 중 장애인이나 중증환자는 몇 명인가요?", detail: "한 명마다 200만원을 더 공제받아요. 암처럼 늘 치료가 필요한 중증환자도 병원에서 장애인증명서를 받으면 돼요." });
  ask(result.income <= 30_000_000, { group: "family", none: false, key: "woman", type: "choice", title: "배우자가 있는 여성이거나, 가족을 부양하는 여성 세대주인가요?", detail: "종합소득금액이 3천만원 이하면 50만원을 더 공제받아요. 배우자의 소득은 상관없어요.", options: yesNo() });
  ask((answers.olderChildren ?? 0) + (answers.youngerChildren ?? 0) > 0 && answers.spouse === false, {
    key: "single", type: "choice", title: "배우자 없이 자녀를 키우시나요?", detail: "이혼·사별·미혼이면 100만원을 더 공제받아요. 소득이 있는 배우자가 있으면 '아니요'예요.", options: yesNo(),
  });
  ask((answers.parents ?? 0) > 0, { key: "seniors", type: "count", title: "그중 70세 이상은 몇 분인가요?", detail: "한 분마다 100만원을 더 공제받아요." });
  ask(year >= 2024 && year <= 2026, { group: "family", none: false, key: "married", type: "choice", title: `${year}년에 혼인신고하고 처음으로 혼인공제를 받으시나요?`, detail: "혼인신고한 해에 생애 한 번, 산출세액에서 최대 50만원을 공제해요.", options: yesNo("네", "아니요") });
  // 금액이 들어온 뒤에만 묻는다. 표준공제와 한도는 실제 계산과 같은 방법으로 비교한다.
  const housing = answers.noHouse === null && result.gross > 0 && !!(result.sums.rent || result.sums.housingSavings || result.sums.leaseLoan)
    && calculatePersonal({ ...book, answers: { ...answers, noHouse: true } }).finalTax < result.finalTax;
  ask(housing, { key: "noHouse", type: "choice", title: "집이 없는 세대의 세대주인가요?", detail: `월세, 전세대출, 주택청약 공제를 받을 수 있는지 확인해요.${book.year >= 2026 ? " 월세는 다른 시·군·구에 따로 사는 세대주의 배우자도 돼요." : ""}`, options: yesNo("네", "아니요") });
  ask(result.gross > 0 && (result.sums.mortgage ?? 0) > 0 && result.finalTax > 0, {
    key: "mortgage", type: "choice", title: "주택담보대출은 어떤 조건인가요?", detail: "살고 있는 집 한 채를 사면서 빌린 돈만 돼요. 은행 앱의 대출 정보에서 상환기간, 금리, 갚는 방법을 확인해 주세요.",
    options: [
      { label: "15년 이상 · 고정금리로 처음부터 나눠 갚기", value: "both" }, { label: "15년 이상 · 고정금리나 나눠 갚기 중 하나", value: "either" },
      { label: "15년 이상 · 둘 다 아님", value: "plain" }, { label: "10~15년 · 고정금리나 나눠 갚기", value: "short" },
      { label: "2011년까지 빌린 대출", value: "old" }, { label: "조건에 안 맞아요", value: "no" },
    ],
  });
  ask(result.wageTax > 1, {
    key: "smallCompany", type: "choice", title: "중소기업 취업자 감면 대상인가요?", detail: "회사에서 대상 업종과 감면 기간을 확인해 주세요. 급여 전액이 감면 대상이라고 가정해요.",
    options: [{ label: "네, 34세 이하에 입사", value: "youth" }, { label: "네, 60세 이상·장애인·경력단절", value: "other" }, { label: "아니요", value: "no" }],
  });
  return list;
}

const INCOME = "소득세법";
const SPECIAL = "조세특례제한법";

export function personalSavings(book: PersonalBook, today: string): Saving[] {
  const result = calculatePersonal(book);
  if (!result.ready) return [];
  const { answers, year } = book;
  const list: Saving[] = [];
  const yearEnd = `${year}-12-31`;
  const left = daysUntil(yearEnd, today);
  const inTime = left >= 0;
  const due = left === 0 ? "오늘까지예요." : `12월 31일까지예요 (${left}일 남음).`;
  const push = (item: Omit<Saving, "amount"> & { amount: number | null }) => {
    if (item.amount !== null && item.amount < 1000) return;
    list.push(item);
  };
  /** 답이나 항목을 바꿔 다시 계산해 실제로 줄어드는 세금을 구한다. */
  const gain = (change: (copy: PersonalBook) => void): number => {
    const copy = structuredClone(book);
    change(copy);
    return yearTax(result) - yearTax(calculatePersonal(copy));
  };
  const addItem = (category: DeductCategory, amount: number, pay: PayMethod | null = null) => (copy: PersonalBook) => {
    copy.items.push({ id: "what-if", docIds: [], category, pay, date: yearEnd, name: "", amount, source: "manual", reason: "" });
  };
  // POST /api/items는 직접 적은 연도별 합계만 교체한다. 올린 원본은 그대로 더해진다.
  const inputStep = (category: DeductCategory, more: number) => {
    const manual = book.items.reduce((sum, i) => i.source === "manual" && i.category === category && !i.check && i.date.startsWith(`${year}-`) ? sum + i.amount : sum, 0);
    return `이만큼 더 냈다면 직접 입력할 합계는 ${short(manual + more)}이에요. 올린 자료에 든 금액은 빼고 적으세요.`;
  };
  const law = (...items: Basis[]) => items;

  if (result.other.gross && !result.other.joined && answers.otherJoin !== false && today <= incomeDue(year)) {
    push({
      id: "other-income", title: "강연료·원고료도 합쳐 신고하기", why: `미리 뗀 소득세 ${won(result.other.tax)}이 내 세율로 낼 세금보다 많아요. 5월에 합쳐 신고하면 차액을 돌려받아요.`,
      amount: gain((copy) => { copy.answers.otherJoin = true; }), state: "todo", action: { type: "answer", key: "otherJoin" },
      steps: ["회사 연말정산은 그대로 하고, 5월에 홈택스에서 월급과 함께 신고해요.", "돈을 준 곳의 기타소득 원천징수영수증이 필요해요."],
      basis: law(basis(INCOME, "제14조"), basis(INCOME, "제70조")), deadline: incomeDue(year),
    });
  }

  if (result.gross > 0 && answers.smallCompany === null) {
    push({
      id: "small-company", title: "중소기업 청년이면 소득세 90% 감면", why: "입사할 때 만 34세 이하였다면 5년 동안, 1년에 200만원까지 깎아 줘요.",
      amount: gain((copy) => { copy.answers.smallCompany = "youth"; }), state: "check", action: { type: "answer", key: "smallCompany" },
      steps: ["회사에 '중소기업 취업자 소득세 감면신청서'를 내면 돼요.", "이미 지난 해도 최대 5년치를 돌려받을 수 있어요.", "군 복무 기간은 나이에서 빼 줘요."],
      basis: law(basis(SPECIAL, "제30조")),
    });
  }
  if (inTime) {
    const savings = result.sums.pensionSavings ?? 0;
    const retirement = result.sums.retirementPension ?? 0;
    const room = pensionRoom(savings, retirement, result.finalTax, result.pensionRate);
    if (room > 0) {
      push({
        id: "pension", title: `연금저축·IRP ${short(room)} 더 넣기`, why: `IRP에 더 넣으면 남은 세금 안에서 납입액의 ${Math.round(result.pensionRate * 100)}%까지 공제돼요.`,
        amount: gain(addItem("retirementPension", room)), state: "todo", action: { type: "answer", key: "item:retirementPension" },
        steps: [`${due} 증권사·은행 앱에서 IRP를 만들어 넣으면 돼요.`, inputStep("retirementPension", room), `연금저축은 ${short(PENSION_SAVINGS_CAP)}, 합쳐서 ${short(PENSION_TOTAL_CAP)}까지예요.`, "55세 이후에 받을 돈이라 중간에 빼면 불리해요."],
        basis: law(basis(INCOME, "제59조의3")), deadline: yearEnd,
      });
    }
    if (result.freelance > 0 && result.finalTax > 0) {
      // 노란우산 가입대상 안내: 사업자등록이 없어도 3.3% 원천징수영수증으로 가입한다.
      const paid = result.sums.yellowUmbrella ?? 0;
      const top = structuredClone(book);
      addItem("yellowUmbrella", Math.max(0, yellowUmbrellaCap(result.freelanceIncome, year) - paid))(top);
      const more = Math.floor((calculatePersonal(top).deductions.yellowUmbrella - paid) / 10_000) * 10_000;
      if (more > 0) push({
        id: "yellow-umbrella", title: `노란우산 ${short(more)} 더 넣기`, why: "사업자등록이 없는 프리랜서도 가입할 수 있어요. 넣은 만큼 올해 소득에서 빠져요.",
        amount: gain(addItem("yellowUmbrella", more)), state: "todo", action: { type: "answer", key: "item:yellowUmbrella" },
          steps: [`${due} 노란우산 누리집이나 은행에서 사업소득 원천징수영수증으로 가입해요.`, inputStep("yellowUmbrella", more), "프리랜서는 일을 그만둬도 폐업으로 찾을 수 없고, 60세가 넘고 10년 이상 냈을 때처럼 정해진 때에만 찾아요.", "중간에 해지하면 세금을 다시 낼 수 있으니 여유 자금으로 넣으세요."],
        basis: law(basis(SPECIAL, "제86조의3")), deadline: yearEnd,
      });
    }
    if (!result.sums.hometown) {
      push({
        id: "hometown", title: "고향사랑기부 10만원", why: "남은 세금이 적으면 기부금의 일부만 공제돼요. 표시한 금액은 소득세만 비교한 값이에요.",
        amount: gain(addItem("hometown", 100_000)), state: "todo", action: { type: "answer", key: "item:hometown" },
        steps: [`${due} '고향사랑e음'에서 기부하면 돼요.`, result.freelance > 0
          ? "사업소득이 있으면 10만원 초과분은 필요경비 여부를 확인해 주세요."
          : `일반 지역 기부금 10만원 초과 20만원 이하 구간의 국세 공제율은 ${year >= 2026 ? 40 : 15}%예요.`],
        basis: law(basis(SPECIAL, "제58조")), deadline: yearEnd,
      });
    }
  }
  if (result.gross > 0) {
    const { card } = result;
    if (result.finalTax > 0 && card.total < card.threshold) {
      list.push({
        id: "card-threshold", title: inTime ? `카드공제까지 ${short(card.threshold - card.total)} 남음` : `${year}년 카드 사용액 확인하기`, why: `연봉의 25%(${won(card.threshold)})를 넘게 쓴 돈부터 공제돼요.`,
        amount: null, state: "check", action: { type: "upload" },
        steps: ["카드 내역이나 간소화 자료를 아직 안 올렸다면 먼저 올려 주세요.", ...(inTime ? ["25%까지는 혜택 좋은 신용카드로, 그다음부터는 체크카드로 쓰면 유리해요."] : [])],
        basis: law(basis(SPECIAL, "제126조의2")),
      });
    } else if (result.finalTax > 0 && left >= 14) { // 연말 며칠 앞에서는 바꿀 지출이 거의 없다.
      push({
        id: "card-switch", title: "지금부터는 체크카드·현금영수증으로", why: "연봉 25% 이상을 썼어요. 같은 일반 지출 100만원을 신용카드(15%) 대신 체크카드(30%)로 낼 때의 차이예요.",
        amount: gain(addItem("usage", 1_000_000, "debit")) - gain(addItem("usage", 1_000_000, "card")), state: "todo", action: { type: "guide" },
        steps: ["카드로 낼 일이 남았다면 체크카드나 현금영수증을 쓰세요.", year < 2027 ? "전통시장과 대중교통은 40%라 더 좋아요." : "전통시장은 40%라 더 좋아요."],
        basis: law(basis(SPECIAL, "제126조의2")), deadline: yearEnd,
      });
    }
    // 무주택 답변 하나로 기존 청약·대출까지 활성화되는 효과는 새 지출의 절세액이 아니다.
    const housingGain = answers.noHouse == null && (result.sums.housingSavings || result.sums.leaseLoan)
      ? gain(copy => { copy.answers.noHouse = true; }) : 0;
    if (!result.sums.rent && result.gross <= 80_000_000 && answers.noHouse !== false) {
      push({
        id: "rent", title: "월세 사시나요?", why: `낸 월세의 ${Math.round(result.rentRate * 100)}%를 돌려받아요. 금액은 월 50만원으로 어림했어요.`,
        amount: gain((copy) => { copy.answers.noHouse = true; addItem("rent", 6_000_000)(copy); }) - housingGain, state: "check", action: { type: "answer", key: "item:rent" },
        steps: ["임대차계약서, 이체 내역, 주민등록등본이 필요해요.", "전입신고가 되어 있어야 해요. 집주인 동의는 필요 없어요.",
          ...(year >= 2026 ? [`서로 다른 시·군·구에 사는 무주택 주말부부는 세대주의 배우자도 따로 받아요. 둘이 합쳐 한 해 ${year < 2027 ? "1,000" : "1,400"}만원까지예요.`] : [])],
        basis: law(basis(SPECIAL, "제95조의2")),
      });
    }
    const lessons = book.items.filter(item => item.category === "usage" && !item.check && item.date.startsWith(String(year)) && isAcademy(item.name)).reduce((sum, item) => sum + item.amount, 0);
    const typed = book.items.some(item => item.source === "manual" && item.category === "educationChild" && item.date.startsWith(String(year)));
    const academyGain = !typed && (lessons > 0 || (answers.youngerChildren ?? 0) > 0) ? gain(addItem("educationChild", lessons || 1_200_000)) : 0;
    if (academyGain >= 1000 && result.sums.educationChild) {
      push({ id: "academy", title: "학원비가 교육비에 이미 들어 있나요?", why: "이미 읽은 교육비와 겹칠 수 있어 추가 절세액은 계산하지 않았어요.",
        amount: null, state: "check", action: { type: "answer", key: "item:educationChild" },
        steps: ["교육비 납입증명서와 올린 자료를 대조해 공제 대상 중 빠진 금액만 적어 주세요."], basis: law(basis(INCOME, "제59조의4")) });
    } else if (academyGain > 0) {
      push({
        id: "academy", title: lessons > 0 ? `어린 자녀 학원비 ${short(lessons)}을 교육비로도 넣기` : "어린 자녀가 학원에 다니나요?",
        why: `${year >= 2026 ? "취학 전이거나 초등 2학년까지면" : "취학 전이면"} 학원비의 15%를 돌려받아요. 카드공제와 함께 받을 수 있어요.${lessons > 0 ? "" : " 금액은 한 해 120만원으로 어림했어요."}`,
        amount: academyGain, state: "check", action: { type: "answer", key: "item:educationChild" },
        steps: [year >= 2026 ? "초등학생은 9세 미만이거나 2학년까지, 음악·미술·무용 학원과 태권도장 같은 체육시설만 돼요." : "초등학생부터는 학원비가 공제되지 않아요.",
          "일주일에 한 번 이상, 달마다 내는 수업이어야 해요. 학교 교육비와 합쳐 한 명당 300만원까지예요.", "간소화 자료에 이미 있으면 넣지 마세요. 없으면 학원에서 '교육비 납입증명서'를 받아 회사에 내세요."],
        basis: law(basis(INCOME, "제59조의4")),
      });
    }
    if (!result.sums.leaseLoan && !result.sums.mortgage && !result.sums.rent && !(answers.noHouse === false && answers.mortgage === "no")) {
      const own = answers.noHouse === false;
      push({
        id: "home-loan", title: own ? "주택담보대출 이자 내시나요?" : "전세대출 갚고 계신가요?",
        why: own ? "1년에 최대 2,000만원까지 이자가 소득에서 빠져요. 금액은 이자 300만원으로 어림했어요."
          : "갚은 원금과 이자의 40%가 소득에서 빠져요. 금액은 1년에 300만원을 갚은 것으로 어림했어요.",
        amount: gain((copy) => {
          if (own) copy.answers.mortgage = "plain"; else copy.answers.noHouse = true;
          addItem(own ? "mortgage" : "leaseLoan", 3_000_000)(copy);
        }) - housingGain, state: "check", action: { type: "answer", key: own ? "item:mortgage" : "item:leaseLoan" },
        steps: own ? ["살고 있는 집 한 채를 살 때 빌린 10년 이상 대출이어야 해요.", "간소화 자료의 '장기주택저당차입금'에 나와요."]
          : ["집이 없는 세대의 세대주이고, 전용 85㎡ 이하 집이어야 해요.", "간소화 자료의 '주택임차차입금'에 나와요. 빠졌다면 은행에서 상환증명서를 받으세요."],
        basis: law(basis(INCOME, "제52조")),
      });
    }
    const medicalSum = (result.sums.medicalSelf ?? 0) + (result.sums.medicalFamily ?? 0) + (result.sums.glasses ?? 0) + Math.min(result.sums.postnatal ?? 0, POSTNATAL_CAP);
    const floor = result.gross * 0.03;
    if (!result.sums.postnatal && (answers.newborn ?? 0) > 0) {
      push({
        id: "postnatal", title: "산후조리원비 200만원까지 의료비로", why: "출산 한 번에 200만원까지예요. 의료비는 연봉의 3%를 넘는 만큼 15%를 돌려받아요.",
        amount: gain(addItem("postnatal", POSTNATAL_CAP)), state: "check", action: { type: "answer", key: "item:postnatal" },
        steps: ["간소화 자료의 의료비에 이미 들어 있으면 넣지 마세요.", "빠졌다면 조리원에서 이용자 이름이 적힌 영수증을 받아 올려 주세요."],
        basis: law(basis(`${INCOME} 시행령`, "제118조의5")),
      });
    }
    if (!result.sums.glasses && medicalSum + 500_000 > floor) {
      push({
        id: "glasses", title: "안경·렌즈 영수증 챙기기", why: "간소화 자료에 자주 빠져요. 1명당 50만원까지 의료비로 인정돼요.",
        amount: gain(addItem("glasses", 500_000)), state: "check", action: { type: "upload" },
        steps: ["안경점에서 '연말정산용 시력교정 영수증'을 받아 올려 주세요."],
        basis: law(basis(`${INCOME} 시행령`, "제118조의5")),
      });
    }
    if (result.gross <= 70_000_000 && answers.noHouse === true && (result.sums.housingSavings ?? 0) < 3_000_000 && inTime) {
      push({
        id: "housing", title: "주택청약저축 채우기", why: "1년에 300만원까지 넣은 돈의 40%가 소득에서 빠져요.",
        amount: gain(addItem("housingSavings", 3_000_000 - (result.sums.housingSavings ?? 0))), state: "todo", action: { type: "answer", key: "item:housingSavings" },
        steps: [due, inputStep("housingSavings", 3_000_000 - (result.sums.housingSavings ?? 0)), "은행에 '무주택확인서'를 내야 간소화 자료에 나와요."],
        basis: law(basis(SPECIAL, "제87조")), deadline: yearEnd,
      });
    }
  }
  if (answers.parents === null) {
    push({
      id: "parents", title: "부모님 1명마다 150만원 공제", why: "60세 이상이고 소득이 거의 없으면, 따로 살아도 돼요.",
      amount: gain((copy) => { copy.answers.parents = 1; }), state: "check", action: { type: "answer", key: "parents" },
      steps: ["형제자매 중 한 명만 받을 수 있어요."], basis: law(basis(INCOME, "제50조")),
    });
  }
  // 배우자가 따로 벌면(소득이 적은 배우자도, 한부모도 아니면) 자녀를 누가 받을지 고를 수 있다.
  if (result.gross > 0 && answers.spouse === false && answers.single === false && (answers.olderChildren ?? 0) + (answers.youngerChildren ?? 0) > 0) {
    const better = answers.spouseGross ? coupleGain(book, answers.spouseGross) : null;
    list.push({
      id: "couple", title: better === null ? "맞벌이면 자녀 공제는 누가 받을까요?" : better >= 10_000 ? "자녀 공제는 배우자가 받는 게 나아요" : "자녀 공제는 지금처럼 내가 받는 게 나아요",
      why: better === null ? "배우자 연봉을 적으면 두 사람 세금을 더해 견줘 드려요." : "두 사람 소득세를 더해 견줬어요. 배우자는 연봉과 보험료만으로 어림했어요.",
      amount: better !== null && better >= 10_000 ? better : null, hint: better === null ? "연봉을 적으면 계산돼요" : better >= 10_000 ? undefined : "이대로 두세요",
      state: "check", action: { type: "answer", key: "spouseGross" },
      steps: better !== null && better >= 10_000
        ? ["배우자가 회사에 내는 공제신고서에 자녀를 적고, 여기서는 자녀 수를 0명으로 바꾸세요.", "자녀의 의료비와 교육비도 자녀 공제를 받는 사람만 넣을 수 있어요."]
        : ["한 자녀는 부부 중 한 사람만 받을 수 있어요.", "자녀의 의료비와 교육비도 자녀 공제를 받는 사람만 넣을 수 있어요."],
      basis: law(basis(INCOME, "제50조"), basis(`${INCOME} 시행령`, "제106조")),
    });
  }
  const estimates = list.filter(item => item.amount !== null);
  if (estimates.length > 1) for (const item of estimates) {
    item.steps.push("이 방법만 적용한 금액이에요. 여러 방법을 함께 쓰면 한도 때문에 합계와 달라질 수 있어요.");
  }
  list.push(...personalIncentive(book, result, today));
  const done: [keyof PersonalReturn["credits"], string][] = [
    ["marriage", "혼인 세액공제"], ["birth", "출산·입양 세액공제"], ["child", "자녀 세액공제"], ["rent", "월세 세액공제"],
    ["medical", "의료비 세액공제"], ["education", "교육비 세액공제"], ["pension", "연금계좌 세액공제"], ["insurance", "보험료 세액공제"], ["insuranceDisabled", "장애인전용 보험료 세액공제"], ["donation", "기부금 세액공제"],
  ];
  for (const [key, title] of done) {
    if (result.credits[key] > 0) {
      list.push({ id: `done:${key}`, title, why: "올린 자료로 계산에 넣었어요.", amount: result.credits[key], state: "done", action: { type: "guide" }, steps: ["신고서에 이미 채워져 있어요."], basis: [] });
    }
  }
  if (result.reduction > 0) {
    list.push({ id: "done:reduction", title: "중소기업 취업자 감면", why: "회사에 감면신청서를 냈는지 확인해 주세요.", amount: result.reduction, state: "done", action: { type: "guide" }, steps: ["신청하지 않았다면 회사에 '중소기업 취업자 소득세 감면신청서'를 내세요."], basis: law(basis(SPECIAL, "제30조")) });
  }
  const order = { todo: 0, check: 1, done: 2 };
  return list.sort((a, b) => order[a.state] - order[b.state] || (b.amount ?? 1) - (a.amount ?? 1));
}

export function removePersonalDoc(book: PersonalBook, docId: string): void {
  book.docs = book.docs.filter((doc) => doc.id !== docId);
  const drop = <T extends { docIds: string[] }>(items: T[]): T[] =>
    items.map((item) => ({ ...item, docIds: item.docIds.filter((id) => id !== docId) }));
  const hadDoc = new Set([...book.items, ...book.pays].filter((item) => item.docIds.includes(docId)).map((item) => item.id));
  book.items = drop(book.items).filter((item) => !hadDoc.has(item.id) || item.docIds.length > 0);
  for (const item of book.items) {
    if (!hadDoc.has(item.id)) continue;
    if (item.receiptProofs) {
      item.receiptProofs=item.receiptProofs.filter(row=>row.docId!==docId);
      if (!item.receiptProofs.length) delete item.receiptProofs;
    }
    if (item.bundleAmounts) {
      item.bundleAmounts = item.bundleAmounts.filter(row => row.docId !== docId);
      reconcileBundle(item);
    }
  }
  reconcileReceiptReviews(book.items);
  const prior = book.pays.find(p => p.employerSource && hadDoc.has(p.id));
  book.pays = drop(book.pays).filter((pay) => !hadDoc.has(pay.id) || pay.docIds.length > 0);
  for (const pay of book.pays) {
    if (!pay.details || !hadDoc.has(pay.id)) continue;
    pay.details = pay.details.filter(detail => detail.docId !== docId);
    reconcilePay(pay);
  }
  // 같은 귀속일·금액 묶음에서 하나만 남으면 중복 보류만 푼다. 많은 후보를 서로 대조하지 않는다.
  if (hadDoc.size && book.pays.some(p => p.check === ambiguousPayment)) {
    const key = (p: Pay) => p.date + "/" + p.gross + "/" + p.tax;
    const counts = new Map<string, number>();
    for (const p of book.pays) if (p.kind === "freelance") counts.set(key(p), (counts.get(key(p)) ?? 0) + 1);
    for (const p of book.pays) if (p.check === ambiguousPayment && counts.get(key(p)) === 1) delete p.check;
  }
  if (prior) updateEmployer(book, Number(prior.date.slice(0,4)), prior);
  reconcilePersonalCards(book.items);
  reconcileReceiptCards(book.items);
}
