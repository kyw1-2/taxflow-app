import { READINESS_RULE_VERSION } from "./catalog";
import type {
  CaseState,
  CaseSummary,
  DocumentKind,
  FactRecord,
  PrimaryAction,
  ReadinessGroup,
  ReadinessSummary,
  RequirementEvaluation,
  RequirementSeverity,
  VatCalculation,
} from "./types";

interface NoneOption {
  code: string;
  value: string | boolean;
  label: string;
}

interface RequirementDefinition {
  code: string;
  title: string;
  taxType: "VAT" | "INCOME_TAX" | "COMMON";
  severity: RequirementSeverity;
  order: number;
  group: RequirementEvaluation["group"];
  appliesWhen: (state: CaseState) => boolean;
  satisfiedWhen: (state: CaseState) => boolean;
  blockedWhen?: (state: CaseState) => boolean;
  satisfiedBy?: (state: CaseState) => string | undefined;
  evidenceKind?: DocumentKind;
  noneOption?: NoneOption;
  canMarkNone?: (state: CaseState) => boolean;
  reason: (state: CaseState) => string;
  blockedReason?: (state: CaseState) => string;
  needed: (state: CaseState) => string[];
  acceptableDocuments: string[];
  action: string;
  uploadLabel: string;
  sourceHint: string;
}

const SEVERITY_ORDER: Record<RequirementSeverity, number> = {
  P0: 0,
  P1: 1,
  P2: 2,
};

export function getFact(state: CaseState, code: string): FactRecord | undefined {
  return state.facts.find((fact) => fact.code === code);
}

export function getConfirmedFact(
  state: CaseState,
  code: string,
): FactRecord | undefined {
  const fact = getFact(state, code);
  return fact?.status === "confirmed" ? fact : undefined;
}

function hasDocument(state: CaseState, kind: DocumentKind): boolean {
  return state.documents.some(
    (document) => document.kind === kind && document.status === "confirmed",
  );
}

function findDocumentName(state: CaseState, kind: DocumentKind): string | undefined {
  return state.documents.find(
    (document) => document.kind === kind && document.status === "confirmed",
  )?.name;
}

function noneFactIsConfirmed(state: CaseState, option?: NoneOption): boolean {
  if (!option) return false;
  return getConfirmedFact(state, option.code)?.value === option.value;
}

function taxPeriod(state: CaseState): string {
  return `${state.filing.periodStart}~${state.filing.periodEnd}`;
}

const REQUIREMENT_DEFINITIONS: RequirementDefinition[] = [
  {
    code: "PROFILE_BASIC",
    title: "사업자 기본정보",
    taxType: "COMMON",
    severity: "P0",
    order: 1,
    group: "basics",
    appliesWhen: () => true,
    satisfiedWhen: (state) => getConfirmedFact(state, "profile_complete")?.value === true,
    satisfiedBy: (state) =>
      getConfirmedFact(state, "profile_complete")?.source ?? undefined,
    reason: () => "사업자번호·과세유형·장부 방식 등 기본정보가 아직 확인되지 않았습니다.",
    needed: () => ["사업자 기본정보 확인"],
    acceptableDocuments: ["사업자등록증", "기본정보 확인"],
    action: "사업자 기본정보를 확인해 주세요.",
    uploadLabel: "기본정보 확인",
    sourceHint: "사업자등록증 또는 설정 > 사업자 정보",
  },
  {
    code: "VAT_SALES_TAX_INVOICE",
    title: "매출 세금계산서 합계표",
    taxType: "VAT",
    severity: "P0",
    order: 2,
    group: "sales",
    appliesWhen: () => true,
    satisfiedWhen: (state) =>
      hasDocument(state, "sales_tax_invoice_summary"),
    satisfiedBy: (state) =>
      findDocumentName(state, "sales_tax_invoice_summary"),
    evidenceKind: "sales_tax_invoice_summary",
    reason: () => "과세기간 매출 세금계산서 합계표가 아직 없습니다.",
    needed: (state) => [`${taxPeriod(state)} 매출 세금계산서 합계표`],
    acceptableDocuments: ["홈택스 매출세금계산서 합계표", "거래처별 세금계산서 합계"],
    action: "홈택스에서 매출세금계산서 합계표를 내려받아 업로드하세요.",
    uploadLabel: "매출 합계표 올리기",
    sourceHint: "홈택스 > 조회/발급 > 세금계산서 > 매출 세금계산서 합계표",
  },
  {
    code: "VAT_PURCHASE_TAX_INVOICE",
    title: "매입 세금계산서 합계표",
    taxType: "VAT",
    severity: "P1",
    order: 3,
    group: "purchase",
    appliesWhen: () => true,
    satisfiedWhen: (state) =>
      hasDocument(state, "purchase_tax_invoice_summary"),
    satisfiedBy: (state) =>
      findDocumentName(state, "purchase_tax_invoice_summary"),
    evidenceKind: "purchase_tax_invoice_summary",
    reason: () => "매입 세금계산서 합계표가 없어 매입세액 공제를 확인할 수 없습니다.",
    needed: (state) => [`${taxPeriod(state)} 매입 세금계산서 합계표`],
    acceptableDocuments: ["홈택스 매입세금계산서 합계표", "매입처별 세금계산서 합계"],
    action: "홈택스에서 매입세금계산서 합계표를 내려받아 업로드하세요.",
    uploadLabel: "매입 합계표 올리기",
    sourceHint: "홈택스 > 조회/발급 > 세금계산서 > 매입 세금계산서 합계표",
  },
  {
    code: "VAT_SALES_CARD_EVIDENCE",
    title: "카드매출 명세",
    taxType: "VAT",
    severity: "P0",
    order: 4,
    group: "sales",
    appliesWhen: (state) =>
      getConfirmedFact(state, "card_sales_positive")?.value !== false,
    satisfiedWhen: (state) => hasDocument(state, "card_sales_statement"),
    satisfiedBy: (state) => findDocumentName(state, "card_sales_statement"),
    evidenceKind: "card_sales_statement",
    reason: () =>
      "카드매출이 있다고 확인됐지만 과세기간 매출 명세가 없어 과세표준을 검증할 수 없습니다.",
    needed: (state) => [
      `${taxPeriod(state)} 카드매출 승인·매입대금 내역`,
    ],
    acceptableDocuments: ["카드사 매출대금 명세", "여신금융협회 카드매출 조회 결과"],
    action: "카드사 또는 여신금융협회에서 과세기간 매출내역을 CSV/XLSX로 내려받아 업로드하세요.",
    uploadLabel: "카드매출 명세 올리기",
    sourceHint: "카드사 사업자 포털 > 매출대금 내역 / 여신금융협회 카드매출 조회",
  },
  {
    code: "VAT_SALES_CASH_RECEIPT_EVIDENCE",
    title: "현금영수증 매출 확인",
    taxType: "VAT",
    severity: "P1",
    order: 5,
    group: "sales",
    appliesWhen: () => true,
    satisfiedWhen: (state) =>
      hasDocument(state, "cash_receipt_statement") ||
      noneFactIsConfirmed(state, {
        code: "cash_receipt_sales_state",
        value: "none",
        label: "발행 없음",
      }),
    satisfiedBy: (state) =>
      findDocumentName(state, "cash_receipt_statement") ??
      (getConfirmedFact(state, "cash_receipt_sales_state")?.value === "none"
        ? "현금영수증 발행 없음 확인"
        : undefined),
    blockedWhen: (state) => {
      const value = getConfirmedFact(state, "cash_receipt_sales_state")?.value;
      return value === undefined || value === "unknown";
    },
    evidenceKind: "cash_receipt_statement",
    noneOption: {
      code: "cash_receipt_sales_state",
      value: "none",
      label: "현금영수증 발행 없음",
    },
    canMarkNone: (state) =>
      getConfirmedFact(state, "cash_receipt_sales_state")?.value !== "issued",
    reason: () => "과세기간 현금영수증 매출 명세가 아직 없습니다.",
    blockedReason: () => "현금영수증을 발행했는지 아직 확인되지 않았습니다.",
    needed: () => ["현금영수증 발행 여부", "발행 시 과세기간 매출 명세"],
    acceptableDocuments: ["현금영수증 발행내역", "발행 없음 확인"],
    action: "현금영수증 발행 여부를 확인하고, 발행했다면 매출 명세를 업로드하세요.",
    uploadLabel: "현금영수증 명세 올리기",
    sourceHint: "현금영수증 사이트 > 발행내역 조회 / 발행하지 않았다면 ‘발행 없음’ 선택",
  },
  {
    code: "INCOME_RENT_EVIDENCE",
    title: "임차료·임대차계약 증빙",
    taxType: "INCOME_TAX",
    severity: "P1",
    order: 6,
    group: "expense",
    appliesWhen: (state) =>
      getConfirmedFact(state, "rent_expense_exists")?.value !== false,
    satisfiedWhen: (state) =>
      hasDocument(state, "rent_evidence") ||
      getConfirmedFact(state, "rent_expense_exists")?.value === false,
    satisfiedBy: (state) =>
      findDocumentName(state, "rent_evidence") ??
      (getConfirmedFact(state, "rent_expense_exists")?.value === false
        ? "임차 없음 확인"
        : undefined),
    blockedWhen: (state) =>
      getConfirmedFact(state, "rent_expense_exists")?.value === undefined,
    evidenceKind: "rent_evidence",
    noneOption: {
      code: "rent_expense_exists",
      value: "false",
      label: "임차 없음",
    },
    canMarkNone: (state) =>
      getConfirmedFact(state, "rent_expense_exists")?.value !== true,
    reason: () =>
      "사업장 임차 사실은 확인됐지만 계약·납부 증빙이 없어 필요경비를 검증할 수 없습니다.",
    blockedReason: () => "사업장을 임차했는지 아직 확인되지 않았습니다.",
    needed: () => ["임대차계약서", "과세기간 월세 납부내역"],
    acceptableDocuments: ["임대차계약서 사본", "월세 이체내역", "세금계산서·영수증"],
    action: "임대차계약서와 월세 납부내역을 업로드하세요.",
    uploadLabel: "임대차 증빙 올리기",
    sourceHint: "임대인에게 받은 계약서 / 사업용 계좌의 월세 이체내역",
  },
  {
    code: "INCOME_PAYROLL_EVIDENCE",
    title: "급여 지급 명세",
    taxType: "INCOME_TAX",
    severity: "P1",
    order: 7,
    group: "expense",
    appliesWhen: (state) =>
      getConfirmedFact(state, "payroll_exists")?.value !== false,
    satisfiedWhen: (state) =>
      hasDocument(state, "payroll_evidence") ||
      getConfirmedFact(state, "payroll_exists")?.value === false,
    satisfiedBy: (state) =>
      findDocumentName(state, "payroll_evidence") ??
      (getConfirmedFact(state, "payroll_exists")?.value === false
        ? "급여 지급 없음 확인"
        : undefined),
    evidenceKind: "payroll_evidence",
    blockedWhen: (state) =>
      getConfirmedFact(state, "payroll_exists")?.value === undefined,
    reason: () =>
      "급여 지급 사실은 확인됐지만 급여대장·지급명세가 없습니다.",
    blockedReason: () => "급여 지급 여부가 아직 확인되지 않았습니다.",
    needed: () => ["과세기간 급여대장", "급여 이체내역"],
    acceptableDocuments: ["급여대장", "원천징수이행상황신고서", "급여 이체내역"],
    action: "급여대장과 지급내역을 업로드하세요.",
    uploadLabel: "급여 명세 올리기",
    sourceHint: "급여대장 / 사업용 계좌 이체내역 / 원천징수 신고내역",
  },
  {
    code: "INCOME_INSURANCE_EVIDENCE",
    title: "4대보험 납부 증빙",
    taxType: "INCOME_TAX",
    severity: "P1",
    order: 8,
    group: "expense",
    appliesWhen: (state) =>
      getConfirmedFact(state, "insurance_exists")?.value !== false,
    satisfiedWhen: (state) =>
      hasDocument(state, "insurance_evidence") ||
      getConfirmedFact(state, "insurance_exists")?.value === false,
    satisfiedBy: (state) =>
      findDocumentName(state, "insurance_evidence") ??
      (getConfirmedFact(state, "insurance_exists")?.value === false
        ? "4대보험 납부 없음 확인"
        : undefined),
    blockedWhen: (state) =>
      getConfirmedFact(state, "insurance_exists")?.value === undefined,
    evidenceKind: "insurance_evidence",
    reason: () =>
      "4대보험 납부 사실은 확인됐지만 납부확인서가 없습니다.",
    blockedReason: () => "4대보험 납부 여부가 아직 확인되지 않았습니다.",
    needed: (state) => [`${state.filing.periodStart}~${state.filing.periodEnd} 납부확인서`],
    acceptableDocuments: ["4대보험 납부확인서", "급여대장의 공제 내역"],
    action: "국민연금·건강보험·고용보험·산재보험 납부확인서를 업로드하세요.",
    uploadLabel: "4대보험 증빙 올리기",
    sourceHint: "4대사회보험 정보연계센터 > 납부확인서",
  },
  {
    code: "INCOME_DEPRECIATION_EVIDENCE",
    title: "감가상각 대상 자산 확인",
    taxType: "INCOME_TAX",
    severity: "P2",
    order: 9,
    group: "expense",
    appliesWhen: () => true,
    satisfiedWhen: (state) =>
      hasDocument(state, "depreciation_evidence") ||
      noneFactIsConfirmed(state, {
        code: "depreciable_asset_state",
        value: "none",
        label: "취득 없음",
      }),
    satisfiedBy: (state) =>
      findDocumentName(state, "depreciation_evidence") ??
      (getConfirmedFact(state, "depreciable_asset_state")?.value === "none"
        ? "감가상각 대상 자산 없음 확인"
        : undefined),
    blockedWhen: (state) => {
      const value = getConfirmedFact(state, "depreciable_asset_state")?.value;
      return value === undefined || value === "unknown";
    },
    evidenceKind: "depreciation_evidence",
    noneOption: {
      code: "depreciable_asset_state",
      value: "none",
      label: "취득한 자산 없음",
    },
    canMarkNone: (state) =>
      getConfirmedFact(state, "depreciable_asset_state")?.value !== "acquired",
    reason: () => "감가상각 대상 자산의 취득내역이 아직 없습니다.",
    blockedReason: () =>
      "과세기간 중 감가상각 대상 자산을 취득했는지 확인되지 않았습니다.",
    needed: () => ["고정자산 취득 여부", "취득 시 자산명·취득일·금액·내용연수"],
    acceptableDocuments: ["고정자산 대장", "세금계산서", "취득 없음 확인"],
    action: "과세기간 중 자산을 취득했는지 확인하고 취득내역을 업로드하세요.",
    uploadLabel: "자산 취득내역 올리기",
    sourceHint: "고정자산 대장 / 취득 세금계산서 / 없으면 ‘취득 없음’ 선택",
  },
  {
    code: "INCOME_PRIOR_RETURN",
    title: "전년도 종합소득세 신고서",
    taxType: "INCOME_TAX",
    severity: "P2",
    order: 10,
    group: "basics",
    appliesWhen: () => true,
    satisfiedWhen: (state) => hasDocument(state, "prior_income_tax_return"),
    satisfiedBy: (state) =>
      findDocumentName(state, "prior_income_tax_return"),
    evidenceKind: "prior_income_tax_return",
    reason: () => "전년도 신고서가 없어 전기 공제·손금 이월을 확인하기 어렵습니다.",
    needed: () => ["2025년 귀속 종합소득세 신고서"],
    acceptableDocuments: ["전년도 종합소득세 신고서", "납부확인서"],
    action: "홈택스에서 전년도 신고서를 내려받아 업로드하세요.",
    uploadLabel: "전년도 신고서 올리기",
    sourceHint: "홈택스 > 민원증명 > 신고사실확인서 / 전년도 신고서",
  },
];

function satisfactionSource(
  definition: RequirementDefinition,
  state: CaseState,
): string | undefined {
  const namedSource = definition.satisfiedBy?.(state);
  if (namedSource) return namedSource;
  if (noneFactIsConfirmed(state, definition.noneOption)) {
    return definition.noneOption?.label;
  }
  return undefined;
}

export function evaluateRequirements(
  state: CaseState,
  evaluatedAt = new Date().toISOString(),
): RequirementEvaluation[] {
  return REQUIREMENT_DEFINITIONS.map((definition) => {
    const applies = definition.appliesWhen(state);
    const satisfied = applies && definition.satisfiedWhen(state);
    let status: RequirementEvaluation["status"] = "missing";
    if (!applies) status = "not_applicable";
    else if (satisfied) status = "satisfied";
    else if (definition.blockedWhen?.(state)) status = "blocked";

    let reason = definition.reason(state);
    if (status === "not_applicable") {
      reason = "현재 사례에는 적용되지 않습니다.";
    } else if (status === "blocked") {
      reason = definition.blockedReason?.(state) ?? definition.reason(state);
    } else if (status === "satisfied") {
      const source = satisfactionSource(definition, state);
      reason = source
        ? `${source}에서 확인되었습니다.`
        : "확인된 증빙이 있습니다.";
    }

    const canMarkNone =
      status !== "satisfied" &&
      Boolean(definition.noneOption) &&
      (definition.canMarkNone?.(state) ?? true);

    return {
      code: definition.code,
      title: definition.title,
      status,
      severity: definition.severity,
      taxType: definition.taxType,
      group: definition.group,
      order: definition.order,
      reason,
      needed: definition.needed(state),
      acceptableDocuments: definition.acceptableDocuments,
      action: definition.action,
      sourceHint: definition.sourceHint,
      evidenceKind: definition.evidenceKind,
      satisfiedBy: status === "satisfied" ? satisfactionSource(definition, state) : undefined,
      canMarkNone,
      noneActionLabel: canMarkNone ? definition.noneOption?.label : undefined,
      noneFactCode: status === "satisfied" ? undefined : definition.noneOption?.code,
      noneFactValue: canMarkNone ? definition.noneOption?.value : undefined,
      ruleVersion: READINESS_RULE_VERSION,
    } satisfies RequirementEvaluation;
  });
}

function unmetSort(
  a: RequirementEvaluation,
  b: RequirementEvaluation,
): number {
  return (
    SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
    a.order - b.order
  );
}

export function getPrimaryAction(
  requirements: RequirementEvaluation[],
): PrimaryAction {
  const unmet = requirements
    .filter(
      (item) => item.status === "missing" || item.status === "blocked",
    )
    .sort(unmetSort);
  const first = unmet[0];

  if (!first) {
    return {
      kind: "generate",
      title: "문서팩을 만들 준비가 됐어요",
      description:
        "모든 필수·권장 증빙이 확인됐습니다. 이제 검토 가능한 엑셀 문서팩을 만들 수 있어요.",
      actionLabel: "문서팩 만들기",
      sourceHint: "문서팩 메뉴에서 생성하고 다운로드할 수 있습니다.",
    };
  }

  if (first.canMarkNone && first.noneFactCode) {
    return {
      kind: "confirm_none",
      requirementCode: first.code,
      title: first.title.endsWith("확인")
        ? first.title
        : `${first.title}을 확인해 주세요`,
      description: `${first.reason} 해당하지 않는다면 바로 확인 처리할 수 있어요.`,
      actionLabel: first.noneActionLabel ?? "해당 없음으로 확인",
      factCode: first.noneFactCode,
      factValue: first.noneFactValue ?? "none",
      sourceHint: first.sourceHint,
      severity: first.severity,
      note:
        first.status === "blocked"
          ? "있는지 없는지만 알려주세요. 있으면 명세를 올리면 됩니다."
          : undefined,
    };
  }

  if (first.evidenceKind) {
    const definition = REQUIREMENT_DEFINITIONS.find(
      (item) => item.code === first.code,
    );
    return {
      kind: "upload",
      requirementCode: first.code,
      title: first.title,
      description: first.reason,
      actionLabel: definition?.uploadLabel ?? "증빙 올리기",
      documentType: first.evidenceKind,
      sourceHint: first.sourceHint,
      severity: first.severity,
    };
  }

  return {
    kind: "review_profile",
    requirementCode: first.code,
    title: `${first.title}을 확인해 주세요`,
    description: first.reason,
    actionLabel: "기본정보 확인",
    sourceHint: first.sourceHint,
    severity: first.severity,
  };
}

export function calculateVat(state: CaseState): VatCalculation {
  const confirmed = state.transactions.filter((row) => row.confirmed);
  const sum = (rows: typeof confirmed) =>
    rows.reduce((total, row) => total + row.vatAmount, 0);
  const invoiceSales = confirmed.filter(
    (row) => row.direction === "sale" && row.kind === "tax_invoice",
  );
  const cardSales = confirmed.filter((row) => row.kind === "card_sale");
  const purchases = confirmed.filter((row) => row.direction === "purchase");

  const outputInvoiceVat = sum(invoiceSales);
  const outputCardVat = sum(cardSales);
  const outputVat = outputInvoiceVat + outputCardVat;
  const inputVat = sum(purchases);
  const netVat = outputVat - inputVat;
  const blockers = evaluateRequirements(state)
    .filter(
      (item) => item.status === "missing" || item.status === "blocked",
    )
    .map((item) => item.code);

  return {
    outputInvoiceVat,
    outputCardVat,
    outputVat,
    inputVat,
    netVat,
    status: blockers.length === 0 ? "final" : "provisional",
    blockers,
    rulepackVersion: state.filing.rulepackVersion,
    trace: [
      {
        target: "outputInvoiceVat",
        label: "매출세액 · 세금계산서",
        value: outputInvoiceVat,
        formula: "확정된 매출 세금계산서 세액 합계",
      },
      {
        target: "outputCardVat",
        label: "매출세액 · 카드",
        value: outputCardVat,
        formula: "확정된 카드매출 명세 세액 합계",
      },
      {
        target: "inputVat",
        label: "매입세액",
        value: inputVat,
        formula: "확정된 매입 세금계산서 세액 합계",
      },
      {
        target: "netVat",
        label: "차감 납부세액",
        value: netVat,
        formula: "매출세액(세금계산서+카드) - 매입세액",
      },
    ],
  };
}

function buildReadiness(
  requirements: RequirementEvaluation[],
  primaryAction: PrimaryAction,
): ReadinessSummary {
  const applicable = requirements.filter(
    (item) => item.status !== "not_applicable",
  );
  const satisfied = applicable.filter(
    (item) => item.status === "satisfied",
  ).length;
  const unmetItems = applicable.filter(
    (item) => item.status === "missing" || item.status === "blocked",
  );
  const p0Blockers = unmetItems.filter((item) => item.severity === "P0").length;
  const p1Open = unmetItems.filter((item) => item.severity === "P1").length;
  const p2Open = unmetItems.filter((item) => item.severity === "P2").length;
  const total = applicable.length;
  const progress = total === 0 ? 0 : Math.round((satisfied / total) * 100);
  const status: ReadinessSummary["status"] =
    p0Blockers > 0 ? "blocked" : unmetItems.length > 0 ? "draft" : "review_ready";

  const groupDefs: Array<{ id: ReadinessGroup["id"]; label: string }> = [
    { id: "basics", label: "기본·이력" },
    { id: "sales", label: "매출 증빙" },
    { id: "purchase", label: "매입 증빙" },
    { id: "expense", label: "비용·자산" },
  ];
  const groups: ReadinessGroup[] = groupDefs.map((group) => {
    const rows = applicable.filter((item) => item.group === group.id);
    return {
      ...group,
      total: rows.length,
      satisfied: rows.filter((item) => item.status === "satisfied").length,
    };
  });

  let headline = "신고 준비가 끝났어요";
  let subline = "문서팩을 만들고 검토를 시작하세요.";
  if (p0Blockers > 0) {
    headline =
      primaryAction.requirementCode === "VAT_SALES_CARD_EVIDENCE"
        ? "카드매출 명세가 먼저 필요해요"
        : `${primaryAction.title}이 먼저 필요해요`;
    subline = `차단 항목 ${p0Blockers}개를 해결하면 문서팩을 최종본으로 승격할 수 있어요.`;
  } else if (unmetItems.length > 0) {
    headline = "문서팩 초안을 만들 수 있어요";
    subline = `추가 자료 ${unmetItems.length}개를 채우면 더 정확한 문서팩이 됩니다.`;
  }

  return {
    total,
    satisfied,
    unmet: unmetItems.length,
    progress,
    status,
    p0Blockers,
    p1Open,
    p2Open,
    groups,
    headline,
    subline,
  };
}

export function buildCaseSummary(
  state: CaseState,
  evaluatedAt = new Date().toISOString(),
): CaseSummary {
  const requirements = evaluateRequirements(state, evaluatedAt);
  const primaryAction = getPrimaryAction(requirements);
  const readiness = buildReadiness(requirements, primaryAction);
  const vat = calculateVat(state);
  return {
    readiness,
    requirements,
    primaryAction,
    vat,
    evaluatedAt,
  };
}
