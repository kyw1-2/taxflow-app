/**
 * 세율·한도 표. 값마다 근거 조문을 적어 둔다.
 * 확인일 2026-12-29 (국가법령정보센터 본문, 국세청 2026년 귀속 연말정산 신고안내)
 */
export const BASIC_DEDUCTION = 1_500_000; // 소득세법 제50조

interface Bracket {
  upTo: number;
  rate: number;
  minus: number;
}

/** 소득세법 제55조, 2023년 이후 */
const BRACKETS: Bracket[] = [
  { upTo: 14_000_000, rate: 0.06, minus: 0 },
  { upTo: 50_000_000, rate: 0.15, minus: 1_260_000 },
  { upTo: 88_000_000, rate: 0.24, minus: 5_760_000 },
  { upTo: 150_000_000, rate: 0.35, minus: 15_440_000 },
  { upTo: 300_000_000, rate: 0.38, minus: 19_940_000 },
  { upTo: 500_000_000, rate: 0.4, minus: 25_940_000 },
  { upTo: 1_000_000_000, rate: 0.42, minus: 35_940_000 },
  { upTo: Infinity, rate: 0.45, minus: 65_940_000 },
];

export function bracketOf(base: number): Bracket {
  return BRACKETS.find((bracket) => base <= bracket.upTo) ?? BRACKETS[BRACKETS.length - 1]!;
}

export function incomeTaxOn(base: number): number {
  if (base <= 0) return 0;
  const { rate, minus } = bracketOf(base);
  const percent = Math.round(rate * 100);
  // 100원 묶음과 나머지를 분리해 중간 곱도 안전한 정수 범위에 둔다.
  return Math.floor(base / 100) * percent + Math.floor((base % 100) * percent / 100) - minus;
}

/**
 * 자녀세액공제 대상 나이. 2026~2029년에는 한 살씩 오르고 2017년생은 2030년까지 빠져서
 * 결국 "2016년 12월 31일 이전에 태어난 자녀"가 된다. (소득세법 부칙 제21548호, 2026. 4. 21.)
 */
export const childCutoff = (year: number) =>
  year < 2026 ? year - 8 : year < 2030 ? 2016 : year - 13;
export const CHILD_CREDIT_BORN_BY = `${childCutoff(2026)}년 12월 31일`;

/** 공제받는 가족의 소득 한도 (소득세법 제50조 제1항, 2027년부터 법률 제22151호) */
export const dependentLimit = (year: number) => year < 2027 ? "100만원(월급만 있으면 총급여 500만원)" : "300만원(월급만 있으면 총급여 750만원)";

/** 소득세법 제59조의2 */
export function childCredit(children: number, year = 2026): number {
  if (children <= 0) return 0;
  if (year < 2025) {
    if (children === 1) return 150_000;
    return (year === 2024 ? 350_000 : 300_000) + (children - 2) * 300_000;
  }
  if (children === 1) return 250_000;
  return 550_000 + Math.max(0, children - 2) * 400_000;
}

/** 출산·입양: 첫째 30만, 둘째 50만, 셋째부터 70만. 2026년 귀속까지 (제59조의2 제3항, 2026. 12. 22. 삭제) */
/** 혼인공제(조특법 제92조)는 2026년 혼인신고까지, 출산·입양공제(소득세법 제59조의2③)는 법률 제22151호로 2027년 소득부터 없다.
 * 지원금 이름은 인구전략위원회 2026-12-22 안내를 따랐다. 금액과 신청 방법은 세금이 아니라서 적지 않는다. */
export const CREDIT_ENDED = "2027년부터 혼인·출산 세액공제가 없어졌어요. 세금과 상관없이 받는 혼인지원금과 아이맞이지원금으로 바뀌니, 신청하는 때와 방법은 정부24나 주민센터에서 확인해 주세요.";

export function birthCredit(order: number, year: number): number {
  if (year > 2026 || order <= 0) return 0;
  return order === 1 ? 300_000 : order === 2 ? 500_000 : 700_000;
}

export const PENSION_SAVINGS_CAP = 6_000_000; // 소득세법 제59조의3
export const PENSION_TOTAL_CAP = 9_000_000;

export function pensionCreditBase(savings: number, retirement: number): number {
  return Math.min(Math.min(savings, PENSION_SAVINGS_CAP) + retirement, PENSION_TOTAL_CAP);
}

/** 연금저축·IRP에 더 넣으면 득이 되는 금액. 남은 한도 안에서, 남은 세금을 0원으로 만드는 데까지다. */
export function pensionRoom(savings: number, retirement: number, tax: number, rate: number): number {
  const room = Math.max(0, PENSION_TOTAL_CAP - Math.min(savings, PENSION_SAVINGS_CAP) - retirement);
  return Math.min(room, Math.ceil(tax / rate / 10_000) * 10_000);
}

/** 노란우산 소득공제 한도 (조세특례제한법 제86조의3). 사업소득금액 기준 */
export function yellowUmbrellaCap(businessIncome: number, year = 2026): number {
  if (year < 2025) return businessIncome <= 40_000_000 ? 5_000_000 : businessIncome <= 100_000_000 ? 3_000_000 : 2_000_000;
  if (businessIncome <= 40_000_000) return 6_000_000;
  if (businessIncome <= 60_000_000) return 5_000_000;
  if (businessIncome <= 100_000_000) return 4_000_000;
  return 2_000_000;
}

/**
 * 소득세 최저한세 (조세특례제한법 제132조 제2항). 사업소득 산출세액 3천만원까지 35%, 넘는 부분은 45%.
 * share는 종합소득 중 사업소득의 몫이다.
 */
export function minimumTax(tax: number, share = 1): number {
  const own = tax * share;
  return share > 0 ? Math.ceil((Math.min(own, 30_000_000) * 35 + Math.max(0, own - 30_000_000) * 45) / 100 / share) : 0;
}

/**
 * 조특법 §132②: 사업소득에 대한 산출세액 기준으로 남은 감면·공제 가능액.
 * 종합소득으로 환산한 최저한세(노란우산 소득공제 탐색용)와 달리 세액감면 한도에는
 * 근로·기타소득 몫을 더하지 않는다. 비율을 먼저 실수로 만들지 않고 마지막에 원 단위 절사한다.
 * before와 after는 최저한세 대상 소득공제 전후의 종합소득산출세액, own은 사업소득금액이다.
 */
export function businessMinimumRoom(before: number, after: number, own: number, income: number): number {
  if (own <= 0 || income <= 0) return after;
  const divisor = BigInt(income), numerator = BigInt(own);
  const prior = BigInt(before) * numerator;
  const first = 30_000_000n * divisor;
  const low = prior < first ? prior : first;
  const floor = 35n * low + 45n * (prior - low);
  const room = BigInt(after) * numerator * 100n - floor;
  return room <= 0n ? 0 : Number(room / (divisor * 100n));
}

/**
 * 노란우산(제86조의3)은 최저한세 대상이라, 빼고 난 세금이 최저한세보다 적어지지 않는 만큼만 뺀다.
 * room은 노란우산을 빼기 전 과세표준이다. 세율 구간 때문에 식 대신 가장 큰 금액을 찾는다.
 */
export function umbrellaWithinMinimum(room: number, wanted: number, share = 1): number {
  const floor = minimumTax(incomeTaxOn(room), share);
  if (wanted <= 0 || incomeTaxOn(room - wanted) >= floor) return wanted;
  let low = 0, high = wanted;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (incomeTaxOn(room - middle) >= floor) low = middle; else high = middle;
  }
  return low;
}

export const umbrellaNote = (wanted: number, used: number) =>
  `노란우산 ${wanted.toLocaleString("ko-KR")}원 중 ${used.toLocaleString("ko-KR")}원만 뺐어요. 노란우산을 빼도 원래 세금의 35%는 내야 하는 최저한세 때문이고, 남은 금액은 다음 해로 넘어가지 않아요.`;

/** 소득세법 시행령 제118조의3: 공제받지 못한 연금계좌 납입액은 신청하면 다음 해 납입으로 돌린다. 적은 금액은 알리지 않는다. */
export function pensionNote(paid: number, credit: number, rate: number): string | null {
  const left = paid - Math.ceil(credit / rate);
  return left < 100_000 ? null
    : `연금저축·IRP에 넣은 ${left < paid ? `${paid.toLocaleString("ko-KR")}원 중 ` : ""}${left.toLocaleString("ko-KR")}원은 이번에 공제받지 못했어요. 가입한 금융회사에 신청하면 다음 해에 넣은 돈으로 돌려 공제받을 수 있어요.`;
}

/** 신용카드매출전표 발행세액공제 (부가가치세법 제46조, 시행령 제88조) */
export function cardIssueRule(year: number): { rate: number; cap: number } {
  return year <= 2027 ? { rate: 0.013, cap: 10_000_000 } : { rate: 0.01, cap: 5_000_000 };
}

/** 전자신고 세액공제 (조세특례제한법 시행령 제104조의5, 2026. 2. 27. 개정) */
export const E_FILING_INCOME = 10_000;
export const E_FILING_VAT = 5_000;

// 정기 확정신고를 직접 전자신고하는 경우. 2026년 2월 개정 전후의 신고 시점을 구분한다.
export const incomeFilingCredit = (year: number) => year < 2025 ? 20_000 : E_FILING_INCOME;
// 대통령령 제36127호 부칙 제25조. 신고일이 없는 기존 호출만 정기신고 연도 기준을 쓴다.
export const vatFilingCredit = (year: number, filingDate?: string) =>
  (filingDate ? filingDate < "2026-02-27" : year < 2026) ? 10_000 : E_FILING_VAT;

export interface Basis {
  law: string;
  article: string;
}
export const basis = (law: string, article: string): Basis => ({ law, article });

/** 산후조리원 의료비 한도. 출산 한 번 기준이다 (소득세법 시행령 제118조의5①7). */
export const POSTNATAL_CAP = 2_000_000;

/** 소득세법 제47조 */
export function wageDeduction(gross: number): number {
  const amount =
    gross <= 5_000_000 ? gross * 70 / 100
      : gross <= 15_000_000 ? 3_500_000 + (gross - 5_000_000) * 0.4
        : gross <= 45_000_000 ? 7_500_000 + (gross - 15_000_000) * 0.15
          : gross <= 100_000_000 ? 12_000_000 + (gross - 45_000_000) * 0.05
            : 14_750_000 + (gross - 100_000_000) * 0.02;
  return Math.min(Math.floor(amount), 20_000_000, gross);
}

/** 소득세법 제59조 */
export function wageCredit(tax: number, gross: number): number {
  const credit = tax <= 1_300_000 ? tax * 55 / 100 : 715_000 + (tax - 1_300_000) * 30 / 100;
  const cap =
    gross <= 33_000_000 ? 740_000
      : gross <= 70_000_000 ? Math.max(660_000, 740_000 - (gross - 33_000_000) * 0.008)
        : gross <= 120_000_000 ? Math.max(500_000, 660_000 - (gross - 70_000_000) / 2)
          : Math.max(200_000, 500_000 - (gross - 120_000_000) / 2);
  return Math.floor(Math.min(credit, cap));
}
