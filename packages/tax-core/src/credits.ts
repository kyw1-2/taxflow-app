import {
  DEFAULT_TREATMENTS,
  type TreatmentInputs,
} from "./treatments";
import {
  normalizeTaxYear,
  resolveTaxYearRule,
  TAX_YEAR_RULES,
  type TaxYear,
  type TaxYearRule,
} from "./tax-year-rules";
import type { CaseState, PlanningInputs, VatCalculation } from "./types";

export const CREDIT_RULE_VERSION = "kr-credit-2026.12.29-v2";

export const DEFAULT_PLANNING: PlanningInputs = {
  taxYear: 2026,
  pensionSavings: 0,
  retirementPension: 0,
  incomeBand: "over45",
  youth: false,
  birthOrder: "none",
  children: 0,
  treatments: DEFAULT_TREATMENTS,
};

export interface CreditLegalBasis {
  lawId: string;
  lawTitle: string;
  article: string;
  title: string;
  effectiveLabel: string;
}

export interface CreditLine {
  code: "pension" | "child";
  label: string;
  eligibleBase: number;
  ratePercent: number | null;
  rateLabel: string;
  credit: number;
  inputNote: string;
  legalBasis: CreditLegalBasis;
  conditions: string[];
}

export interface CreditRuleSummary {
  taxYear: TaxYear;
  incomeTaxEffectiveLabel: string;
  incomeTaxPromulgationLabel: string;
  childEligibleAge: number;
  birthAdoptionCredit: boolean;
  youthRetirementRatePercent: number | null;
  youthDefinitionConfirmed: boolean;
  isaConversionIncluded: boolean;
  vatRatePercent: number;
  vatEffectiveLabel: string;
  vatNote: string;
  verifiedAt: string;
}

export interface CreditCalculation {
  input: PlanningInputs;
  lines: CreditLine[];
  totalCredit: number;
  ruleVersion: string;
  taxYear: TaxYear;
  ruleSummary: CreditRuleSummary;
  notice: string;
}

export interface TaxOpportunity {
  id: string;
  title: string;
  category: "credit" | "deduction" | "evidence" | "election";
  status: "actionable" | "needs_info" | "candidate";
  estimatedSaving?: number;
  savingLabel: string;
  reason: string;
  action: string;
  legalBasis: Array<{
    lawId: string;
    lawTitle: string;
    article: string;
    title: string;
  }>;
  qaKeywords: string[];
  caution?: string;
}

const won = (value: number) => Math.round(value).toLocaleString("ko-KR");
const BIRTH_ORDERS = new Set(["none", "first", "second", "third"]);

function normalizeTreatments(raw?: Partial<TreatmentInputs> | null): TreatmentInputs {
  const clampMoney = (value: unknown) =>
    Math.max(0, Math.min(100_000_000, Math.round(Number(value) || 0)));
  return {
    businessGift: {
      enabled: Boolean(raw?.businessGift?.enabled),
      deemedSupply: Boolean(raw?.businessGift?.deemedSupply),
      inputVatDeducted: Boolean(raw?.businessGift?.inputVatDeducted),
      marketValue: clampMoney(raw?.businessGift?.marketValue),
    },
    buyerInvoice: {
      enabled: Boolean(raw?.buyerInvoice?.enabled),
      invoiceObtained: Boolean(raw?.buyerInvoice?.invoiceObtained),
      withinWindow: raw?.buyerInvoice?.withinWindow !== false,
      supplyAmount: clampMoney(raw?.buyerInvoice?.supplyAmount),
    },
    vehicleCarryforward: {
      enabled: Boolean(raw?.vehicleCarryforward?.enabled),
      carryforwardAmount: clampMoney(raw?.vehicleCarryforward?.carryforwardAmount),
      stillBusinessUse: Boolean(raw?.vehicleCarryforward?.stillBusinessUse),
      specialInsurance: Boolean(raw?.vehicleCarryforward?.specialInsurance),
    },
  };
}

export function normalizePlanning(
  input?: Partial<PlanningInputs> | null,
): PlanningInputs {
  const clampMoney = (value: unknown) =>
    Math.max(0, Math.min(100_000_000, Math.round(Number(value) || 0)));
  const birthOrder = BIRTH_ORDERS.has(String(input?.birthOrder))
    ? (input!.birthOrder as PlanningInputs["birthOrder"])
    : "none";
  return {
    taxYear: normalizeTaxYear(input?.taxYear),
    pensionSavings: clampMoney(input?.pensionSavings),
    retirementPension: clampMoney(input?.retirementPension),
    incomeBand: input?.incomeBand === "under45" ? "under45" : "over45",
    youth: Boolean(input?.youth),
    birthOrder,
    children: Math.max(0, Math.min(10, Math.floor(Number(input?.children) || 0))),
    treatments: normalizeTreatments(input?.treatments),
  };
}

function birthOrderLabel(value: PlanningInputs["birthOrder"]): string {
  return value === "first"
    ? "첫째"
    : value === "second"
      ? "둘째"
      : value === "third"
        ? "셋째 이상"
        : "없음";
}

function ruleSummary(rule: TaxYearRule): CreditRuleSummary {
  return {
    taxYear: rule.taxYear,
    incomeTaxEffectiveLabel: rule.incomeTax.effectiveLabel,
    incomeTaxPromulgationLabel: rule.incomeTax.promulgationLabel,
    childEligibleAge: rule.childCredit.eligibleAge,
    birthAdoptionCredit: rule.childCredit.birthAdoptionCredit,
    youthRetirementRatePercent: rule.pensionCredit.youthRetirementRatePercent,
    youthDefinitionConfirmed: rule.pensionCredit.youthDefinitionConfirmed,
    isaConversionIncluded: rule.pensionCredit.isaConversionIncluded,
    vatRatePercent: rule.vat.ratePercent,
    vatEffectiveLabel: rule.vat.effectiveLabel,
    vatNote: rule.vat.note,
    verifiedAt: rule.vat.verifiedAt,
  };
}

export function calculateCredits(
  rawInput?: Partial<PlanningInputs> | null,
): CreditCalculation {
  const input = normalizePlanning(rawInput);
  const rule = resolveTaxYearRule(input.taxYear);

  // 연금저축 600만원, 연금저축+퇴직연금 900만원 한도.
  // ISA 만기 전환금은 이 계산에서 제외한다(2027년 제59조의3 제3·4항 별도 계산 필요).
  const eligibleSavings = Math.min(input.pensionSavings, rule.pensionCredit.savingsCap);
  const eligibleTotal = Math.min(
    eligibleSavings + input.retirementPension,
    rule.pensionCredit.combinedCap,
  );
  const eligibleRetirement = Math.max(0, eligibleTotal - eligibleSavings);
  const lowIncome = input.incomeBand === "under45";
  const baseRate = rule.pensionCredit.baseRatePercent;
  const lowIncomeRate = rule.pensionCredit.lowIncomeRatePercent;
  const youthRate = rule.pensionCredit.youthRetirementRatePercent;
  const youthApplied = !lowIncome && Boolean(input.youth) && youthRate !== null;

  let pensionCredit = 0;
  let ratePercent: number | null = lowIncome ? lowIncomeRate : baseRate;
  let rateLabel = `${ratePercent}%`;
  if (lowIncome) {
    pensionCredit = Math.round((eligibleTotal * lowIncomeRate) / 100);
  } else if (youthApplied && youthRate !== null) {
    pensionCredit = Math.round(
      (eligibleSavings * baseRate + eligibleRetirement * youthRate) / 100,
    );
    ratePercent = null;
    rateLabel =
      eligibleRetirement > 0
        ? `연금저축 ${baseRate}% + 퇴직연금 ${youthRate}%`
        : `${baseRate}%`;
  } else {
    pensionCredit = Math.round((eligibleTotal * baseRate) / 100);
  }

  const childCount = input.children;
  const standardChildCredit =
    childCount === 1
      ? 250_000
      : childCount === 2
        ? 550_000
        : childCount >= 3
          ? 550_000 + (childCount - 2) * 400_000
          : 0;
  const birthCredit =
    rule.childCredit.birthAdoptionCredit && input.birthOrder !== "none"
      ? input.birthOrder === "first"
        ? rule.childCredit.firstChildBirthCredit
        : input.birthOrder === "second"
          ? rule.childCredit.secondChildBirthCredit
          : rule.childCredit.thirdPlusChildBirthCredit
      : 0;
  const childCredit = standardChildCredit + birthCredit;

  const lines: CreditLine[] = [
    {
      code: "pension",
      label: "연금계좌 세액공제",
      eligibleBase: eligibleTotal,
      ratePercent,
      rateLabel,
      credit: pensionCredit,
      inputNote:
        `연금저축 ${won(input.pensionSavings)}원 · 퇴직연금/IRP ${won(input.retirementPension)}원 입력, 적용 대상 ${won(eligibleTotal)}원` +
        (input.taxYear === 2027 && input.youth && !lowIncome
          ? " · 청년 퇴직연금 15% 가정(2027 시행령상 청년 범위 확인 전)"
          : "") +
        (input.taxYear === 2027 ? " · ISA 만기 전환금 제외" : ""),
      legalBasis: {
        lawId: "income-tax-act",
        lawTitle: "소득세법",
        article: "제59조의3",
        title: "연금계좌세액공제",
        effectiveLabel: rule.incomeTax.effectiveLabel,
      },
      conditions:
        input.taxYear === 2027
          ? [
              "종합소득이 있는 거주자",
              "연금저축계좌는 연 600만원, 연금저축+퇴직연금계좌 합계는 연 900만원 한도",
              "2027년 시행본: 대통령령으로 정하는 청년의 퇴직연금계좌 납입액은 15% 적용",
              "청년 범위를 정하는 시행령은 2026-12-29 기준 공식 확인되지 않아 청년 선택은 가정 입력",
              "ISA 만기 전환금 특례는 이 계산에서 제외",
              "종합소득산출세액 한도 내에서 공제",
            ]
          : [
              "종합소득이 있는 거주자",
              "연금저축계좌는 연 600만원, 연금저축+퇴직연금계좌 합계는 연 900만원 한도",
              "2026년 시행본: 일반 12%, 종합소득금액 4,500만원 이하(근로소득만 있으면 총급여 5,500만원 이하) 15%",
              "과세이연 소득·계좌이전 금액 등은 제외",
              "종합소득산출세액 한도 내에서 공제",
            ],
    },
    {
      code: "child",
      label: "자녀세액공제",
      eligibleBase: childCount,
      ratePercent: null,
      rateLabel: birthCredit > 0 ? "정액 + 출산·입양" : "정액",
      credit: childCredit,
      inputNote:
        `${rule.childCredit.eligibleAge}세 이상 기본공제대상 자녀·손자녀 ${childCount}명` +
        (rule.childCredit.birthAdoptionCredit
          ? ` + 출산·입양 신고 ${birthOrderLabel(input.birthOrder)}${birthCredit > 0 ? ` (${won(birthCredit)}원)` : ""}`
          : " · 2027년 시행본에서 출산·입양 세액공제 삭제"),
      legalBasis: {
        lawId: "income-tax-act",
        lawTitle: "소득세법",
        article: "제59조의2",
        title: "자녀세액공제",
        effectiveLabel: rule.incomeTax.effectiveLabel,
      },
      conditions:
        input.taxYear === 2027
          ? [
              "종합소득이 있는 거주자",
              "기본공제대상자에 해당하는 자녀(입양자·위탁아동 포함) 및 손자녀로서 13세 이상",
              "2027년 시행본에서 출산·입양 세액공제는 삭제",
              "종합소득산출세액 한도 내에서 공제",
            ]
          : [
              "종합소득이 있는 거주자",
              "기본공제대상자에 해당하는 자녀(입양자·위탁아동 포함) 및 손자녀로서 8세 이상",
              "해당 과세기간에 출산하거나 입양 신고한 공제대상자녀: 첫째 30만원 · 둘째 50만원 · 셋째 이상 70만원",
              "종합소득산출세액 한도 내에서 공제",
            ],
    },
  ];

  return {
    input,
    lines,
    totalCredit: pensionCredit + childCredit,
    ruleVersion: CREDIT_RULE_VERSION,
    taxYear: input.taxYear,
    ruleSummary: ruleSummary(rule),
    notice:
      `${rule.taxYear}년 귀속 · 소득세법 ${rule.incomeTax.effectiveLabel} 시행본 기준 검토용 계산입니다. ` +
      "산출세액 한도, 실제 소득·가족관계, 중복지원 배제, 제출 서류에 따라 달라질 수 있습니다." +
      (input.taxYear === 2027
        ? " 2027년 청년 퇴직연금 15% 가정은 시행령상 청년 범위가 확인되기 전까지 검토용입니다."
        : "") +
      (input.taxYear === 2027 ? " ISA 만기 전환금 특례는 포함하지 않았습니다." : ""),
  };
}

export function maxPensionCreditForInput(
  input: Partial<PlanningInputs> | null | undefined,
): number {
  const normalized = normalizePlanning(input);
  return calculateCredits({
    ...normalized,
    pensionSavings: 6_000_000,
    retirementPension: 4_000_000,
  }).lines.find((line) => line.code === "pension")!.credit;
}

export function buildOptimizationOpportunities(
  state: CaseState,
  credits: CreditCalculation,
  vat: VatCalculation,
): TaxOpportunity[] {
  const pension = credits.lines.find((line) => line.code === "pension")!;
  const child = credits.lines.find((line) => line.code === "child")!;
  const maxPension = maxPensionCreditForInput(credits.input);
  const ageThreshold = credits.ruleSummary.childEligibleAge;

  const opportunities: TaxOpportunity[] = [
    {
      id: "pension-credit",
      title: `연금계좌 세액공제 (${credits.taxYear}년 귀속)`,
      category: "credit",
      status: pension.credit > 0 ? "actionable" : "needs_info",
      estimatedSaving: pension.credit,
      savingLabel:
        pension.credit > 0
          ? `입력 기준 예상 ${won(pension.credit)}원`
          : `최대 ${won(maxPension)}원 (한도 900만원 가정)`,
      reason:
        pension.credit > 0
          ? `연금계좌 납입액 중 ${won(pension.eligibleBase)}원을 대상으로 ${pension.rateLabel} 세액공제를 적용했습니다.`
          : "연금저축·퇴직연금(IRP) 납입액을 입력하면 예상 세액공제를 계산할 수 있습니다.",
      action: "연금계좌 납입액을 입력하고 연말정산·납입증명서를 확인하세요.",
      legalBasis: [
        {
          lawId: "income-tax-act",
          lawTitle: "소득세법",
          article: "제59조의3",
          title: "연금계좌세액공제",
        },
      ],
      qaKeywords: ["연금계좌", "연금저축", "IRP"],
      caution:
        "납입액이 있다는 사실만으로 절세가 확정되지는 않습니다. 산출세액·과세이연 금액·중복지원 배제 여부를 확인해야 합니다." +
        (credits.taxYear === 2027 ? " 2027년 청년 15%는 시행령 확인 전 가정 입력입니다." : ""),
    },
    {
      id: "child-credit",
      title: `자녀세액공제 (${credits.taxYear}년 귀속)`,
      category: "credit",
      status: child.credit > 0 ? "actionable" : "needs_info",
      estimatedSaving: child.credit,
      savingLabel:
        child.credit > 0
          ? `입력 기준 예상 ${won(child.credit)}원`
          : `${ageThreshold}세 이상 대상 자녀 1명당 연 25만원부터`,
      reason:
        child.credit > 0
          ? `${ageThreshold}세 이상 기본공제대상 자녀·손자녀 ${credits.input.children}명에 대한 세액공제를 계산했습니다.`
          : `${ageThreshold}세 이상 기본공제대상 자녀·손자녀 수를 입력하면 예상 공제액을 계산할 수 있습니다.`,
      action: "가족관계·연령·소득 요건을 확인하고 자녀 수를 입력하세요.",
      legalBasis: [
        {
          lawId: "income-tax-act",
          lawTitle: "소득세법",
          article: "제59조의2",
          title: "자녀세액공제",
        },
      ],
      qaKeywords: ["자녀세액공제", "자녀"],
      caution:
        "자녀가 다른 거주자의 기본공제대상자인 경우 등에는 중복 적용이 제한될 수 있습니다." +
        (credits.ruleSummary.birthAdoptionCredit
          ? " 2026년 시행본의 출산·입양 세액공제는 출산·입양 신고 자녀 순위로 별도 입력합니다."
          : " 2027년 시행본에서 출산·입양 세액공제는 삭제되었습니다."),
    },
    {
      id: "purchase-vat-credit",
      title: "매입세액 공제 누락 점검",
      category: "evidence",
      status: "candidate",
      savingLabel: "누락 매입세액만큼 납부세액 감소",
      reason: `현재 확정 매입세액 ${won(vat.inputVat)}원이 반영되어 있습니다. 공제 가능한 매입세액이 더 있는지 대조하면 부가가치세를 줄일 수 있는 여지가 있습니다.`,
      action: "매입세금계산서 합계표·카드매출·현금영수증 매입내역을 대조하고 누락분을 업로드하세요.",
      legalBasis: [
        {
          lawId: "vat-act",
          lawTitle: "부가가치세법",
          article: "제38조",
          title: "공제하는 매입세액",
        },
      ],
      qaKeywords: ["매입세액", "세금계산서"],
      caution:
        "사업과 직접 관련 없는 매입, 비영업용 소형승용차 등 공제배제 항목은 제외해야 합니다.",
    },
    {
      id: "sme-special-credit",
      title: "중소기업 특별세액감면 검토",
      category: "election",
      status: "candidate",
      savingLabel: "업종·규모·지역에 따라 감면율 상이",
      reason:
        "중소기업 특별세액감면은 감면 업종, 상시근로자 수, 사업장 소재지, 감면 기간과 배제 요건을 모두 충족해야 적용됩니다.",
      action: "업종·상시근로자·사업장 소재지·기존 감면 수령 여부를 확인하세요.",
      legalBasis: [
        {
          lawId: "restriction-of-special-treatment-act",
          lawTitle: "조세특례제한법",
          article: "제7조",
          title: "중소기업에 대한 특별세액감면",
        },
      ],
      qaKeywords: ["중소기업 특별세액감면", "중소기업"],
      caution:
        "감면율과 한도가 업종·지역별로 다르고 다른 세액공제와 중복지원이 배제될 수 있어 자동 계산하지 않았습니다.",
    },
    {
      id: "donation-credit",
      title: "기부금 세액공제 검토",
      category: "deduction",
      status: "candidate",
      savingLabel: "기부금 1,000만원 초과 시 30% 구간",
      reason:
        "기부금 세액공제는 1,000만원 이하 15%, 초과분 30% 구조지만, 사업소득만 있는 거주자는 원칙적으로 제외되고 일정 예외가 있습니다.",
      action: "기부금영수증과 소득 유형(근로소득 유무 등)을 확인하세요.",
      legalBasis: [
        {
          lawId: "income-tax-act",
          lawTitle: "소득세법",
          article: "제59조의4",
          title: "특별세액공제(기부금)",
        },
      ],
      qaKeywords: ["기부금"],
      caution:
        "사업소득만 있는 경우 제외가 원칙입니다. 공제 가능 여부를 먼저 확인해야 하므로 계산에서 제외했습니다.",
    },
  ];

  return opportunities.sort((left, right) => {
    const statusOrder = { actionable: 0, needs_info: 1, candidate: 2 };
    return (
      statusOrder[left.status] - statusOrder[right.status] ||
      (right.estimatedSaving ?? -1) - (left.estimatedSaving ?? -1)
    );
  });
}

export function resolveCreditYearRule(taxYear: TaxYear): TaxYearRule {
  return TAX_YEAR_RULES[taxYear];
}
