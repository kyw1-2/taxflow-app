export type TaxYear = 2026 | 2027;

export interface TaxYearRule {
  taxYear: TaxYear;
  effectiveFrom: string;
  effectiveTo: string | null;
  incomeTax: {
    lawTitle: string;
    effectiveLabel: string;
    promulgationLabel: string;
    officialVersionDate: string;
    lsiSeq: string;
    verifiedAt: string;
  };
  childCredit: {
    eligibleAge: number;
    birthAdoptionCredit: boolean;
    firstChildBirthCredit: number;
    secondChildBirthCredit: number;
    thirdPlusChildBirthCredit: number;
  };
  pensionCredit: {
    baseRatePercent: number;
    lowIncomeRatePercent: number;
    youthRetirementRatePercent: number | null;
    youthDefinitionConfirmed: boolean;
    isaConversionIncluded: boolean;
    savingsCap: number;
    combinedCap: number;
  };
  vat: {
    ratePercent: number;
    lawTitle: string;
    effectiveLabel: string;
    promulgationLabel: string;
    lsiSeq: string;
    verifiedAt: string;
    note: string;
  };
}

const INCOME_TAX_SOURCE = {
  lawTitle: "소득세법",
  lsiSeq: "280405",
  verifiedAt: "2026-12-29",
} as const;

const VAT_SOURCE_2026 = {
  lawTitle: "부가가치세법",
  lsiSeq: "276117",
  effectiveLabel: "2026. 1. 2.",
  promulgationLabel: "법률 제21065호, 2025. 10. 1., 타법개정",
  verifiedAt: "2026-12-29",
  note:
    "2027. 1. 1. 시행 부가가치세법 개정본은 2026-12-29 공식 조회에서 확인되지 않았습니다. 2026. 1. 2. 시행본의 제30조 세율 10%를 2026·2027 거래에 동일 적용하며, 2027년 개정 여부는 시행 전 재확인 대상입니다.",
} as const;

/**
 * 공식 국가법령정보센터에서 2026-12-29에 직접 조회한 시행본을 기준으로 한다.
 * - 소득세법 2026. 1. 1. 시행본: 자녀세액공제 8세 이상 + 출산·입양 세액공제 유지
 * - 소득세법 2027. 1. 1. 시행본: 자녀세액공제 13세 이상, 출산·입양 세액공제 삭제,
 *   연금계좌세액공제에 청년 퇴직연금계좌 15% 조항 신설
 * - 2027년 청년의 범위를 정하는 시행령 시행본은 같은 날짜 기준 공식 확인되지 않아
 *   youthDefinitionConfirmed=false로 두고 UI에서 가정 입력임을 명시한다.
 */
export const TAX_YEAR_RULES: Record<TaxYear, TaxYearRule> = {
  2026: {
    taxYear: 2026,
    effectiveFrom: "2026-01-01",
    effectiveTo: "2026-12-31",
    incomeTax: {
      ...INCOME_TAX_SOURCE,
      effectiveLabel: "2026. 1. 1.",
      promulgationLabel: "법률 제21221호, 2025. 12. 23., 일부개정",
      officialVersionDate: "2026-01-01",
    },
    childCredit: {
      eligibleAge: 8,
      birthAdoptionCredit: true,
      firstChildBirthCredit: 300_000,
      secondChildBirthCredit: 500_000,
      thirdPlusChildBirthCredit: 700_000,
    },
    pensionCredit: {
      baseRatePercent: 12,
      lowIncomeRatePercent: 15,
      youthRetirementRatePercent: null,
      youthDefinitionConfirmed: true,
      isaConversionIncluded: false,
      savingsCap: 6_000_000,
      combinedCap: 9_000_000,
    },
    vat: { ...VAT_SOURCE_2026, ratePercent: 10 },
  },
  2027: {
    taxYear: 2027,
    effectiveFrom: "2027-01-01",
    effectiveTo: null,
    incomeTax: {
      ...INCOME_TAX_SOURCE,
      effectiveLabel: "2027. 1. 1.",
      promulgationLabel: "법률 제21221호, 2025. 12. 23., 일부개정",
      officialVersionDate: "2027-01-01",
    },
    childCredit: {
      eligibleAge: 13,
      birthAdoptionCredit: false,
      firstChildBirthCredit: 0,
      secondChildBirthCredit: 0,
      thirdPlusChildBirthCredit: 0,
    },
    pensionCredit: {
      baseRatePercent: 12,
      lowIncomeRatePercent: 15,
      youthRetirementRatePercent: 15,
      youthDefinitionConfirmed: false,
      isaConversionIncluded: false,
      savingsCap: 6_000_000,
      combinedCap: 9_000_000,
    },
    vat: { ...VAT_SOURCE_2026, ratePercent: 10 },
  },
};

export function normalizeTaxYear(value: unknown): TaxYear {
  return value === 2027 || value === "2027" ? 2027 : 2026;
}

export function resolveTaxYearRule(value: unknown): TaxYearRule {
  return TAX_YEAR_RULES[normalizeTaxYear(value)];
}
