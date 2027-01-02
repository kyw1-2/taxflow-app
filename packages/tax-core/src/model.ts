import { isNamedFilingHoliday } from "./filing-holidays";
/** 증빙 한 장이 어떤 종류인지. 부가세 공제 가능 여부가 여기서 갈린다. */
export type Evidence =
  | "tax_invoice" // 세금계산서(전자·종이)
  | "invoice" // 면세 계산서
  | "card" // 신용·체크카드 전표
  | "cash_receipt" // 현금영수증(지출증빙) 또는 현금영수증 매출
  | "cash_receipt_personal" // 현금영수증(소득공제용)
  | "simple_receipt" // 간이영수증
  | "etc"; // 이체·고지서 등

export type Direction = "sale" | "purchase";
/** business: 업무용, personal: 개인용, ask: 사용자에게 물어봐야 함 */
export type Use = "business" | "personal" | "ask";

export type AccountCode =
  | "goods"
  | "payroll"
  | "tax"
  | "rent"
  | "interest"
  | "entertain"
  | "donation"
  | "vehicle"
  | "fee"
  | "supplies"
  | "welfare"
  | "shipping"
  | "ads"
  | "travel"
  | "comms"
  | "utility"
  | "insurance"
  | "books"
  | "etc"
  | "asset"
  | "sales";

/** 과세사업용 재고를 취득한 뒤 별도로 발생한 사용·증여 사실. OCR로 만들지 않는다. */
export interface InventoryUse {
  date: string;
  kind: "private" | "customer" | "rental" | "unknown";
  ownRisk: boolean;
  market: number;
  incomeValue: number;
  basis: string;
  deducted: boolean;
  ordinary: boolean;
}

export interface Entry {
  sales?: import("./sales").SalesInfo;
  id: string;
  docIds: string[];
  /** 둘 이상의 자료가 합쳐질 때만, 삭제 시 복구할 원본별 값을 보관한다. */
  sources?: Array<{ docId: string; classification?: Pick<Entry, "account" | "use" | "reason"> } & Pick<Entry, "supply" | "vat" | "vatMissing" | "merchantNo" |
    "approvalNo" | "originalApprovalNo" | "cardNo" | "registered" | "vatBlocked" | "electronic" | "sentOn" | "issuedOn"> & Partial<Pick<Entry, "evidence" | "date">>>;
  /** 원본 없이 사용자가 직접 적은 거래 */
  manual?: true;
  separateSale?: boolean;
  amountEdited?: boolean;
  electronicEdited?: true;
  /** 원본 선호순위보다 사용자가 확인한 증빙 종류를 우선한다. */
  evidenceEdited?: true;
  /** 원본의 승인일/매입일을 대조하여 사용자가 확정한 거래 귀속 날짜. */
  dateEdited?: true;
  /** 거래처 사업자등록번호를 직접 적었다. 원본을 다시 맞춰도 지우지 않는다. */
  merchantNoEdited?: true;
  date: string;
  merchant: string;
  merchantNo?: string;
  direction: Direction;
  evidence: Evidence;
  supply: number;
  vat: number;
  total: number;
  account: AccountCode;
  /** 왜 이렇게 분류했는지 — 화면에 그대로 보여준다. */
  reason: string;
  use: Use;
  approvalNo?: string;
  originalApprovalNo?: string;
  partialRefund?: boolean;
  cardNo?: string;
  /** 전자세금계산서인지. 합계표에서 전자/그 외 칸이 갈린다. */
  electronic?: boolean;
  /** 전자(세금)계산서를 국세청에 전송한 날. 늦으면 합계표의 전자분이 아니다. */
  sentOn?: string;
  /** 세금계산서를 발급한 날. 작성일의 다음 달 10일이 지났으면 가산세가 붙는다. 수정세금계산서에는 없다. */
  issuedOn?: string;
  /** 홈택스에 등록한 사업용카드로 쓴 거래. 수령명세서에 합계만 적으면 된다. */
  registered?: boolean;
  /** 공급가액으로 역산하지 않고 원본에서 확인한 결제 총액 */
  grossConfirmed?: boolean;
  /** 부가세가 원본에 적혀 있지 않아 0으로 둔 경우 */
  vatMissing?: boolean;
  /** 홈택스에서 받은 자료가 이미 공제 불가로 표시한 경우 */
  vatBlocked?: string;
  /** 면세 상품도 파는 가게가 직접 고른 쓰임. 없으면 상품·재료는 과세 상품에, 나머지는 함께 쓴 것으로 본다. */
  serves?: "shared" | "taxed" | "exempt";
  /** 읽은 값이 서로 맞지 않아 사람이 한 번 봐야 하는 경우 */
  check?: string;
  dateMissing?: boolean;
  /** 통장 내역에서 읽은 이체 */
  bank?: true;
  /** 10만원까지 세금에서 바로 빼는 기부금 */
  donation?: "political" | "hometown";
  /** 사용자가 고친 항목은 다시 자동 분류하지 않는다. */
  edited?: boolean;
  gift?: InventoryUse | null;
}

export type DocType =
  | "card_receipt"
  | "cash_receipt"
  | "simple_receipt"
  | "tax_invoice"
  | "invoice"
  | "business_registration"
  | "lease"
  | "payroll"
  | "pension_statement"
  | "health_statement"
  | "yellow_umbrella"
  | "pension_savings"
  | "donation_receipt"
  | "vat_notice"
  | "income_notice"
  | "medical_receipt"
  | "education_receipt"
  | "wage_statement"
  | "freelance_statement"
  | "other_statement"
  | "year_end_bundle"
  | "table"
  | "unknown";

export type DocStatus = "done" | "check" | "failed";

export interface DocField {
  label: string;
  value: string;
}

export interface ImportColumnMapping {
  version:1;kind:"purchase"|"sale"|"bank";sheet:number;headerRow:number;date:number;merchant:number;unit:"KRW";
  total?:number;deposit?:number;withdrawal?:number;supply?:number;vat?:number;approval?:number;originalApproval?:number;
  card?:number;merchantNo?:number;status?:number;currency?:number;
}
export interface Doc {
  /** Server-validated interpretation of retained spreadsheet columns. */
  importMapping?: ImportColumnMapping;
  importMappingHash?: string;
  importFormatFingerprint?: string;
  previewId?: string;
  /** Optional derived copy has its own integrity metadata; old copies may lack it. */
  previewSize?: number;
  previewSha256?: string;
  id: string;
  name: string;
  ext: string;
  size: number;
  sha256: string;
  uploadedAt: string;
  type: DocType;
  status: DocStatus;
  message: string;
  fields: DocField[];
  entryCount: number;
  duplicateCount: number;
  /** 매출인지 매입인지 파일만으로 알 수 없어 매입으로 넣은 경우 */
  unsure?: boolean;
  /** 간소화 자료에 나온 가족의 생년월일. 가족 공제 칸을 미리 채우는 데만 쓴다. */
  family?: { year: number; born: string[] };
  /** 설정에 자동 반영한 금액의 출처. 직접 수정 시 연결을 해제한다. 간소화 자료는 여러 개다. */
  applied?: Applied | Applied[];
}

export interface Applied { key: keyof Answers; year: number; half?: 1 | 2; amount: number }
export const appliedOf = (doc?: Pick<Doc, "applied">): Applied[] => doc?.applied ? [doc.applied].flat() : [];

export interface Profile {
  name: string;
  owner: string;
  bizNo: string;
  birth: string;
  openDate: string;
  /** 폐업했으면 그날. 부가세 기간과 기한이 앞당겨진다. */
  closeDate?: string;
  address: string;
  bizType: string;
  bizItem: string;
  industryCode: string;
  phone: string;
  mobile: string;
  email: string;
  taxOffice: string;
  taxpayer: "general" | "simplified" | "exempt";
  /** 급여에서 뗀 세금을 세무서 승인을 받아 반년에 한 번 내면 "half" (소득세법 제128조②) */
  payTax?: "month" | "half";
}

/** 영수증만으로는 알 수 없어서 한 번만 물어보는 것들. null = 아직 안 물어봄 */
export interface Answers {
  simpleIndustry?: "15" | "20" | "25" | "30" | "40";
  taxpayerChanged?: boolean;
  /** 해당 연도에 실제 낸 부가세 중 지출 장부에 아직 없는 금액 */
  simpleVatPaid?: number | null;
  selfFiling?: boolean;
  children: number | null;
  dependents: number | null;
  /** 소득세법 제51조 추가공제. 나를 포함한 기본공제 대상 중 70세 이상·장애인 수 */
  elder?: number | null;
  disabled?: number | null;
  single?: boolean | null;
  woman?: boolean | null;
  /** 올해 태어나거나 입양한 아이가 몇째인지, 올해 혼인신고했는지 */
  newborn?: number | null;
  married?: boolean | null;
  pensionSavings: number | null;
  retirementPension: number | null;
  yellowUmbrella: number | null;
  nationalPension: number | null;
  healthInsurance: number | null;
  incomePrepaid: number | null;
  /** 직장도 다니면 사업소득과 합쳐 신고한다. 총급여, 연말정산 결정세액, 급여에서 뗀 보험료 */
  wageGross?: number | null;
  wageTax?: number | null;
  wagePension?: number | null;
  wageHealth?: number | null;
  wageEmployment?: number | null;
  /** 연말정산에서 받은 공제. 신용카드 등 소득공제, 주택자금 소득공제, 보험·의료비·교육비·기부금·월세 세액공제의 합 */
  wageCard?: number | null;
  wageHousing?: number | null;
  wageCredits?: number | null;
  /** 강연료·원고료 같은 기타소득. 필요경비를 뺀 소득금액과 미리 뗀 소득세 */
  otherIncome?: number | null;
  otherTax?: number | null;
  /** 지난해까지 장부로 신고한 손실 중 아직 쓰지 않은 금액 */
  carriedLoss?: number | null;
  /** 신고서에 넣기로 한 세액감면 (조특법 제6조·제7조). 둘 중 하나만 받는다. */
  relief?: "startup" | "small" | null;
  /** 종합소득세를 장부 대신 단순경비율로 신고하는지 */
  simpleRate?: boolean | null;
  /** 종합소득세를 장부 대신 기준경비율로 신고하는지 */
  standardRate?: boolean | null;
  /** 조특법 제122조의3 성실사업자. 맞을 때만 아래 지출을 묻는다. 의료비 self는 본인·65세 이상·장애인처럼 한도가 없는 몫 */
  faithful?: boolean | null;
  rentPaid?: number | null;
  medicalSelf?: number | null;
  medicalFamily?: number | null;
  educationChild?: number | null;
  educationUniv?: number | null;
  /** 월세·전기 같은 비용을 면세 상품에도 함께 썼는지. 아니라고 답하면 부가세를 나누지 않는다. */
  sharedCosts?: boolean | null;
  vatPrepaid: number | null;
  /** 직전 연도 공급가액(면세 포함)이 3억원 미만인지. 장부에 지난해 매출이 없을 때만 묻는다 (부가가치세법 시행령 제89조①1). */
  smallPriorSales?: boolean | null;
  /** 종합소득세를 기한 안에 신고하지 않은 해라고 확인했는지. 기한후신고에는 창업·중소기업 감면과 전자신고 공제가 없다. */
  lateFiling?: boolean | null;
  /** 음식점·소매처럼 손님이 주로 일반 소비자인 업종인지 */
  consumerFacing: boolean | null;
  /** 폐업일 뒤 날짜의 거래를 부가세 신고에 넣을지. 폐업 전에 거래하고 증빙만 늦었으면 넣고, 닫은 뒤의 거래면 뺀다 (부가가치세법 제5조③). */
  afterClose?: boolean | null;
  /** 승용차인지, 경차·화물차·9인승 이상인지 */
  vehicle: "passenger" | "deductible" | null;
}

export interface Period {
  year: number;
  half: 1 | 2;
}

export interface LearnedRule {
  account: AccountCode;
  use: Use;
}

export interface Tenant {
  id: string;
  name: string;
  /** 사업자등록번호 숫자 10자리 */
  no: string;
  /** 지하 1층은 B1, 1~3층은 1-3 */
  floor: string;
  unit: string;
  /** 제곱미터 */
  area: string;
  deposit: number | null;
  /** 월세. 일반과세자는 부가세를 빼고, 간이과세자는 넣은 금액 */
  rent: number | null;
  /** 과세기간 도중에 들어오거나 나갔을 때만 */
  from?: string;
  to?: string;
}

/** Mode-local workflow metadata; existing version-2 backups remain readable.
 * Each namespace is validated independently at the server and on restore. */
export interface WorkflowState {
  version: 1;
  evidence?: unknown;
  planning?: unknown;
  filing?: unknown;
  settlement?: unknown;
  audit?: unknown;
}

export interface Book {
  workflow?: WorkflowState;
  materialSkips?: Record<string, string[]>;
  version: 2;
  demo: boolean;
  period: Period;
  autoPeriod?: boolean;
  pastAnswers?: Record<number, Answers>;
  pastVat?: Record<string, number | null>;
  vatFilingDates?: Record<string, string>;
  /** 사용자가 '신고했어요'를 누른 신고와 그때 낼 세금. 금액 계산에는 쓰지 않는다. */
  filed?: Record<string, number | null>;
  /** 신고 당시 장부와의 대조용. 과거 장부에는 없을 수 있다. */
  filedLedger?: Record<string, { digest: string; changed: boolean }>;
  /** 부동산 임대업자의 세입자. 보증금 이자와 부동산임대공급가액명세서에 쓴다. */
  tenants?: Tenant[];
  profile: Profile;
  answers: Answers;
  docs: Doc[];
  entries: Entry[];
  /** 사용자가 한 번 고른 가맹점 분류. 다음 영수증부터 그대로 적용한다. */
  learned: Record<string, LearnedRule>;
}

export const EMPTY_PROFILE: Profile = {
  name: "",
  owner: "",
  bizNo: "",
  birth: "",
  openDate: "",
  address: "",
  bizType: "",
  bizItem: "",
  industryCode: "",
  phone: "",
  mobile: "",
  email: "",
  taxOffice: "",
  taxpayer: "general",
};

export const EMPTY_ANSWERS: Answers = {
  children: null,
  dependents: null,
  pensionSavings: null,
  retirementPension: null,
  yellowUmbrella: null,
  nationalPension: null,
  healthInsurance: null,
  incomePrepaid: null,
  vatPrepaid: null,
  consumerFacing: null,
  vehicle: null,
};

export const EVIDENCE_LABEL: Record<Evidence, string> = {
  tax_invoice: "세금계산서",
  invoice: "계산서(면세)",
  card: "카드",
  cash_receipt: "현금영수증",
  cash_receipt_personal: "현금영수증(소득공제용)",
  simple_receipt: "간이영수증",
  etc: "기타",
};

export const DOC_LABEL: Record<DocType, string> = {
  card_receipt: "카드 영수증",
  cash_receipt: "현금영수증",
  simple_receipt: "영수증",
  tax_invoice: "세금계산서",
  invoice: "계산서(면세)",
  business_registration: "사업자등록증",
  lease: "임대차계약서",
  payroll: "급여 자료",
  pension_statement: "국민연금 납부확인서",
  health_statement: "건강보험 납부확인서",
  yellow_umbrella: "노란우산 납입증명서",
  pension_savings: "연금 납입확인서",
  donation_receipt: "기부금 영수증",
  vat_notice: "부가세 예정고지서",
  income_notice: "소득세 중간예납 고지서",
  medical_receipt: "병원·약국 영수증",
  education_receipt: "교육비 납입증명서",
  wage_statement: "근로소득 원천징수영수증",
  freelance_statement: "사업소득 원천징수영수증",
  other_statement: "기타소득 원천징수영수증",
  year_end_bundle: "연말정산 간소화 자료",
  table: "거래 목록",
  unknown: "알 수 없는 파일",
};

/** 지금 신고할 과세기간. 1월에는 지난해 2기를, 7월에는 신고 기한까지 그해 1기를 신고한다. */
export function defaultPeriod(today: string): Period {
  const [year = 2026, month = 1] = today.split("-").map(Number);
  if (month === 1) return { year: year - 1, half: 2 };
  return { year, half: month <= 6 || today <= filingDay(`${year}-07-25`) ? 1 : 2 };
}

/** 국세기본법 §5: 주말 및 검증된 2025~2027년 공휴일·대체일·노동절을 순연한다. */
export function filingDay(date: string): string {
  // 거래마다 같은 날짜로 불린다. 1만 건 장부에서 절세 계산의 대부분이 이 날짜 셈이었다.
  const known = workdays.get(date);
  if (known) return known;
  const d = new Date(date + "T00:00:00Z");
  let day = d.toISOString().slice(0, 10);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6 || isNamedFilingHoliday(day)) {
    d.setUTCDate(d.getUTCDate() + 1);
    day = d.toISOString().slice(0, 10);
  }
  if (workdays.size > 5000) workdays.clear();
  workdays.set(date, day);
  return day;
}
const workdays = new Map<string, string>();

/** The period that a visible action or download refers to (without exposing any ledger contents). */
export function viewedPeriod(view: { mode: "business" | "personal" | null; business: { period: Period }; personal: { year: number } }): string | undefined {
  if (view.mode === "business") return `${view.business.period.year}-${view.business.period.half}`;
  if (view.mode === "personal") return String(view.personal.year);
  return undefined;
}

export function vatKey(type: Profile["taxpayer"], { year, half }: Period) {
  return year + "-" + (type === "general" ? half : type);
}

export const filedKey = ({ profile, period }: Pick<Book, "profile" | "period">, id: string) => id === "income" ? `${period.year}-income` : vatKey(profile.taxpayer, period);
/** 신고했다고 적은 때의 세금. 적지 않았으면 undefined, 금액이 없는 신고는 null */
export const filedAmount = (book: Book, id: string) => book.filed?.[filedKey(book, id)];
export const isFiled = (book: Book, id: string) => filedAmount(book, id) !== undefined;

/** 신고를 마쳤다고 적는다. 상반기 부가세를 마치면 하반기 장부로 넘어간다. */
export function markFiled(book: Book, id: string, done: boolean, amount: number | null = null) {
  const key = filedKey(book, id);
  if (book.filedLedger) delete book.filedLedger[key];
  const { [key]: _, ...rest } = book.filed ?? {};
  book.filed = done ? { ...rest, [key]: amount } : rest;
  if (done && id === "vat" && book.period.half === 1 && !book.profile.closeDate) selectPeriod(book, { year: book.period.year, half: 2 }, book.autoPeriod !== false);
}

export function updateProfile(book: Book, patch: Partial<Profile>) {
  const previous = book.profile.taxpayer;
  if (patch.closeDate !== undefined && patch.closeDate !== book.profile.closeDate && book.profile.closeDate) {
    // 이전 폐업일 뒤의 거래에 한정해 받은 답이다. 다른 연도를 열고 수정할 수도 있다.
    const year = Number(book.profile.closeDate.slice(0, 4));
    const answers = year === book.period.year ? book.answers : book.pastAnswers?.[year];
    if (answers) delete answers.afterClose;
  }
  if (patch.taxpayer && previous !== patch.taxpayer) {
    book.pastVat ??= {};
    book.pastVat[vatKey(previous, book.period)] = book.answers.vatPrepaid;
    book.answers.vatPrepaid = book.pastVat[vatKey(patch.taxpayer, book.period)] ?? null;
  }
  Object.assign(book.profile, patch);
}

export function selectPeriod(book: Book, next: Period, automatic = false) {
  book.autoPeriod = automatic;
  const { year, half } = book.period;
  if (year === next.year && half === next.half) return;
  book.pastVat ??= {};
  const type = book.profile.taxpayer;
  book.pastVat[vatKey(type, book.period)] = book.answers.vatPrepaid;
  if (year !== next.year) {
    book.pastAnswers ??= {};
    book.pastAnswers[year] = book.answers;
    book.answers = { ...EMPTY_ANSWERS, ...book.pastAnswers[next.year] };
  }
  book.answers.vatPrepaid = book.pastVat[vatKey(type, next)] ?? null;
  book.period = next;
}

export function periodRange(period: Period): { start: string; end: string; due: string } {
  return period.half === 1
    ? { start: `${period.year}-01-01`, end: `${period.year}-06-30`, due: filingDay(`${period.year}-07-25`) }
    : {
        start: `${period.year}-07-01`,
        end: `${period.year}-12-31`,
        due: filingDay(`${period.year + 1}-01-25`),
      };
}

/** 폐업한 달의 다음 달 25일 (부가가치세법 제49조①·제67조①) */
export function closingDue(closed: string): string {
  const [year, month] = closed.split("-").map(Number) as [number, number];
  return filingDay(new Date(Date.UTC(year, month, 25)).toISOString().slice(0, 10));
}

/** 이 장부의 부가세 신고 기간. 그 안에 폐업했으면 폐업일에 끝나고 기한도 당겨진다 (제5조③). */
export function vatPeriod({ profile, period }: Pick<Book, "profile" | "period">, of: Period = period) {
  const range = periodRange(of), closed = profile.closeDate ?? "";
  return closed >= range.start && closed <= range.end ? { ...range, end: closed, due: closingDue(closed) } : range;
}
/** 이 날이 시작되기 전에 이미 문을 닫았는지 */
export const closedBefore = ({ profile }: Pick<Book, "profile">, start: string) => !!profile.closeDate && profile.closeDate < start;

export const closedAfter = (entry: Entry, { closeDate, taxpayer }: Book["profile"]) =>
  !!closeDate && taxpayer !== "exempt" && entry.date > closeDate && entry.date.slice(0, 4) === closeDate.slice(0, 4);
/** 닫은 뒤의 거래라고 답해 부가세 신고에서 뺀 거래. 소득세의 수입·비용에는 그대로 남는다. */
export const afterClosing = (entry: Entry, book: Pick<Book, "answers" | "profile">) =>
  book.answers.afterClose === false && closedAfter(entry, book.profile);
export function periodOf(date: string): Period {
  return { year: Number(date.slice(0, 4)), half: Number(date.slice(5, 7)) <= 6 ? 1 : 2 };
}

export const periodLabel = (period: Period) => `${period.year}년 ${period.half}기`;

export function createBook(today: string): Book {
  return {
    version: 2,
    demo: false,
    period: defaultPeriod(today),
    autoPeriod: true,
    profile: { ...EMPTY_PROFILE },
    answers: { ...EMPTY_ANSWERS },
    docs: [],
    entries: [],
    learned: {},
  };
}
