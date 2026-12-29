import { resolveTaxYearRule, type TaxYear } from "./tax-year-rules";

export interface TreatmentInputs {
  businessGift: {
    enabled: boolean;
    deemedSupply: boolean;
    inputVatDeducted: boolean;
    marketValue: number;
  };
  buyerInvoice: {
    enabled: boolean;
    invoiceObtained: boolean;
    withinWindow: boolean;
    supplyAmount: number;
  };
  vehicleCarryforward: {
    enabled: boolean;
    carryforwardAmount: number;
    stillBusinessUse: boolean;
    specialInsurance: boolean;
  };
}

export interface TreatmentLine {
  id: "business-gift" | "buyer-invoice" | "vehicle-carryforward";
  title: string;
  taxType: "VAT" | "INCOME_TAX";
  qaDocNo: string;
  qaTitle: string;
  enabled: boolean;
  status: "applied" | "needs_review" | "not_applied";
  inputSummary: string;
  effectLabel: string;
  vatDelta: number;
  incomeExpenseAdjustment: number | null;
  carryforwardReconfirmed: number;
  explanation: string;
  conditions: string[];
  lawBasis: string[];
  caution: string;
}

export interface TreatmentSummary {
  taxYear: TaxYear;
  baseNetVat: number;
  extraOutputVat: number;
  extraInputVat: number;
  adjustedNetVat: number;
  lines: TreatmentLine[];
  incomeTaxNote: string;
}

export const DEFAULT_TREATMENTS: TreatmentInputs = {
  businessGift: {
    enabled: false,
    deemedSupply: false,
    inputVatDeducted: false,
    marketValue: 0,
  },
  buyerInvoice: {
    enabled: false,
    invoiceObtained: false,
    withinWindow: true,
    supplyAmount: 0,
  },
  vehicleCarryforward: {
    enabled: false,
    carryforwardAmount: 0,
    stillBusinessUse: false,
    specialInsurance: false,
  },
};

const won = (value: number) => Math.round(value).toLocaleString("ko-KR");

/**
 * 국세청 질의회신 중 사실관계와 세액 효과가 비교적 명확한 3건만 계산 어댑터로 연결한다.
 * 나머지 질의회신은 검색·참고용으로만 두고, 자동으로 세액에 반영하지 않는다.
 */
export function calculateTaxTreatments(
  raw: Partial<TreatmentInputs> | null | undefined,
  taxYear: unknown,
  baseNetVat: number,
): TreatmentSummary {
  const rule = resolveTaxYearRule(taxYear);
  const rate = rule.vat.ratePercent;
  const businessGift = { ...DEFAULT_TREATMENTS.businessGift, ...(raw?.businessGift ?? {}) };
  const buyerInvoice = { ...DEFAULT_TREATMENTS.buyerInvoice, ...(raw?.buyerInvoice ?? {}) };
  const vehicle = {
    ...DEFAULT_TREATMENTS.vehicleCarryforward,
    ...(raw?.vehicleCarryforward ?? {}),
  };

  let extraOutputVat = 0;
  let extraInputVat = 0;
  const lines: TreatmentLine[] = [];

  // 1) 사업상 증여 — 서면-2024-부가-4931
  if (!businessGift.enabled) {
    lines.push({
      id: "business-gift",
      title: "사업용 재화를 사업상 증여한 경우",
      taxType: "VAT",
      qaDocNo: "서면-2024-부가-4931",
      qaTitle: "사업 관련 취득재화를 무상 제공하는 경우 매입세액 불공제 가능 여부",
      enabled: false,
      status: "not_applied",
      inputSummary: "상황 미적용",
      effectLabel: "세액 영향 없음",
      vatDelta: 0,
      incomeExpenseAdjustment: null,
      carryforwardReconfirmed: 0,
      explanation: "현재 사례에 이 상황을 적용하지 않았습니다.",
      conditions: [],
      lawBasis: ["부가가치세법 제10조", "제29조", "제38조", "제39조"],
      caution:
        "사업상 증여가 부가가치세법상 간주공급에 해당하는지, 매입세액을 공제받았는지에 따라 처리가 달라집니다.",
    });
  } else if (!businessGift.deemedSupply || !businessGift.inputVatDeducted) {
    lines.push({
      id: "business-gift",
      title: "사업용 재화를 사업상 증여한 경우",
      taxType: "VAT",
      qaDocNo: "서면-2024-부가-4931",
      qaTitle: "사업 관련 취득재화를 무상 제공하는 경우 매입세액 불공제 가능 여부",
      enabled: true,
      status: "needs_review",
      inputSummary: `시가 ${won(businessGift.marketValue)}원 · 간주공급 ${businessGift.deemedSupply ? "예" : "아니오"} · 매입세액 공제 ${businessGift.inputVatDeducted ? "예" : "아니오"}`,
      effectLabel: "조건 확인 필요 · 자동 반영 안 함",
      vatDelta: 0,
      incomeExpenseAdjustment: null,
      carryforwardReconfirmed: 0,
      explanation:
        "질의회신은 ‘매입세액을 공제받은 재화가 부가가치세법 제10조 제4항·제5항에 따라 재화의 공급으로 보는 경우’를 전제로 합니다. 두 조건을 모두 충족하지 않으면 이 어댑터로 계산하지 않습니다.",
      conditions: [
        "자기의 사업을 위하여 사용하였거나 사용할 목적으로 취득",
        "당초 매입세액을 공제받음",
        "부가가치세법 제10조 제4항 또는 제5항의 재화의 공급에 해당",
      ],
      lawBasis: ["부가가치세법 제10조", "제29조", "제38조", "제39조"],
      caution:
        "매입세액 공제 여부와 간주공급 해당 여부는 거래 사실관계에 따라 달라집니다.",
    });
  } else {
    extraOutputVat = Math.round((businessGift.marketValue * rate) / 100);
    lines.push({
      id: "business-gift",
      title: "사업용 재화를 사업상 증여한 경우",
      taxType: "VAT",
      qaDocNo: "서면-2024-부가-4931",
      qaTitle: "사업 관련 취득재화를 무상 제공하는 경우 매입세액 불공제 가능 여부",
      enabled: true,
      status: "applied",
      inputSummary: `시가 ${won(businessGift.marketValue)}원 · 간주공급 예 · 매입세액 공제 예`,
      effectLabel: `매입세액 불공제 0원 · 간주공급 매출세액 +${won(extraOutputVat)}원`,
      vatDelta: extraOutputVat,
      incomeExpenseAdjustment: null,
      carryforwardReconfirmed: 0,
      explanation:
        "질의회신에 따라 당초 공제받은 매입세액은 불공제하지 않고, 간주공급 재화의 시가를 과세표준에 포함해 매출세액을 계산했습니다.",
      conditions: [
        "사업용 취득재화의 매입세액을 공제받음",
        "부가가치세법 제10조 제4항 또는 제5항의 재화의 공급에 해당",
        "시가를 과세표준에 포함",
      ],
      lawBasis: ["부가가치세법 제10조", "제29조 제3항 제4호", "제30조", "제38조", "제39조"],
      caution:
        "질의회신은 회신 당시 사실관계에 대한 해석입니다. 시가 산정과 간주공급 해당 여부는 세무 검토가 필요합니다.",
    });
  }

  // 2) 매입자발행세금계산서 — 서면-2026-법규부가-5135
  if (!buyerInvoice.enabled) {
    lines.push({
      id: "buyer-invoice",
      title: "매입자발행세금계산서로 매입세액 공제를 받는 경우",
      taxType: "VAT",
      qaDocNo: "서면-2026-법규부가-5135",
      qaTitle: "매입자발행세금계산서 발행을 위한 거래사실 확인신청시기",
      enabled: false,
      status: "not_applied",
      inputSummary: "상황 미적용",
      effectLabel: "세액 영향 없음",
      vatDelta: 0,
      incomeExpenseAdjustment: null,
      carryforwardReconfirmed: 0,
      explanation: "현재 사례에 이 상황을 적용하지 않았습니다.",
      conditions: [],
      lawBasis: ["부가가치세법 제34조의2", "제38조", "제39조"],
      caution:
        "매입자발행세금계산서는 공급자가 발급의무를 이행하지 않은 경우 등 법정 요건을 충족해야 합니다.",
    });
  } else if (!buyerInvoice.invoiceObtained || !buyerInvoice.withinWindow) {
    lines.push({
      id: "buyer-invoice",
      title: "매입자발행세금계산서로 매입세액 공제를 받는 경우",
      taxType: "VAT",
      qaDocNo: "서면-2026-법규부가-5135",
      qaTitle: "매입자발행세금계산서 발행을 위한 거래사실 확인신청시기",
      enabled: true,
      status: "needs_review",
      inputSummary: `공급가액 ${won(buyerInvoice.supplyAmount)}원 · 계산서 발급 ${buyerInvoice.invoiceObtained ? "예" : "아니오"} · 신청기한 이내 ${buyerInvoice.withinWindow ? "예" : "아니오"}`,
      effectLabel: "매입세액 공제 미반영 · 요건 확인 필요",
      vatDelta: 0,
      incomeExpenseAdjustment: null,
      carryforwardReconfirmed: 0,
      explanation:
        "질의회신은 거래사실 확인신청이 세금계산서 발급시기가 지난 날부터 가능하고, 공급시기가 속하는 과세기간 종료일부터 1년 이내에 신청해야 한다고 설명합니다. 실제 매입자발행세금계산서를 발급받기 전에는 매입세액을 반영하지 않았습니다.",
      conditions: [
        "공급자가 세금계산서 발급의무가 있음에도 발급하지 않음",
        "세금계산서 발급시기가 지난 날부터 신청",
        "공급시기가 속하는 과세기간 종료일부터 1년 이내 신청",
        "거래사실 확인 후 매입자발행세금계산서를 실제 발급받음",
      ],
      lawBasis: ["부가가치세법 제34조의2", "부가가치세법 시행령 제71조의2", "제38조", "제39조"],
      caution:
        "질의회신은 신청 가능 시기를 설명한 것으로, 실제 매입세액 공제는 발급받은 세금계산서와 공제 요건을 별도로 확인해야 합니다.",
    });
  } else {
    extraInputVat = Math.round((buyerInvoice.supplyAmount * rate) / 100);
    lines.push({
      id: "buyer-invoice",
      title: "매입자발행세금계산서로 매입세액 공제를 받는 경우",
      taxType: "VAT",
      qaDocNo: "서면-2026-법규부가-5135",
      qaTitle: "매입자발행세금계산서 발행을 위한 거래사실 확인신청시기",
      enabled: true,
      status: "applied",
      inputSummary: `공급가액 ${won(buyerInvoice.supplyAmount)}원 · 계산서 발급 예 · 신청기한 이내 예`,
      effectLabel: `매입세액 공제 +${won(extraInputVat)}원 (납부세액 감소)`,
      vatDelta: -extraInputVat,
      incomeExpenseAdjustment: null,
      carryforwardReconfirmed: 0,
      explanation:
        "질의회신의 신청기한 요건을 충족하고 매입자발행세금계산서를 실제 발급받았다는 가정으로 공급가액의 10%를 매입세액 공제에 반영했습니다.",
      conditions: [
        "공급자가 발급의무 있음에도 미발급",
        "신청기한 이내 거래사실 확인 신청",
        "매입자발행세금계산서 실제 발급",
        "부가가치세법 제38조·제39조 공제 요건 충족",
      ],
      lawBasis: ["부가가치세법 제34조의2", "제38조", "제39조"],
      caution:
        "어댑터는 발급 사실을 전제로 한 검토용 계산입니다. 사업과 직접 관련 없는 매입 등 공제배제 사유가 있으면 조정해야 합니다.",
    });
  }

  // 3) 업무용승용차 감가상각비 이월액 — 서면-2026-소득-2906
  if (!vehicle.enabled) {
    lines.push({
      id: "vehicle-carryforward",
      title: "업무용승용차 감가상각비 이월액을 추인하는 경우",
      taxType: "INCOME_TAX",
      qaDocNo: "서면-2026-소득-2906",
      qaTitle: "업무용승용차에 대한 감가상각비 추인방법",
      enabled: false,
      status: "not_applied",
      inputSummary: "상황 미적용",
      effectLabel: "소득금액 조정 없음",
      vatDelta: 0,
      incomeExpenseAdjustment: null,
      carryforwardReconfirmed: 0,
      explanation: "현재 사례에 이 상황을 적용하지 않았습니다.",
      conditions: [],
      lawBasis: ["소득세법 제33조의2", "소득세법 시행령 제78조의3"],
      caution:
        "업무용승용차 감가상각비는 연간 한도와 업무전용자동차보험 가입 여부 등에 따라 달라집니다.",
    });
  } else if (vehicle.carryforwardAmount <= 0) {
    lines.push({
      id: "vehicle-carryforward",
      title: "업무용승용차 감가상각비 이월액을 추인하는 경우",
      taxType: "INCOME_TAX",
      qaDocNo: "서면-2026-소득-2906",
      qaTitle: "업무용승용차에 대한 감가상각비 추인방법",
      enabled: true,
      status: "needs_review",
      inputSummary: "이월액 입력 필요",
      effectLabel: "조정 없음",
      vatDelta: 0,
      incomeExpenseAdjustment: null,
      carryforwardReconfirmed: 0,
      explanation: "직전 과세기간까지의 감가상각비 이월액을 입력해야 판단할 수 있습니다.",
      conditions: [],
      lawBasis: ["소득세법 제33조의2", "소득세법 시행령 제78조의3"],
      caution: "이월액은 세무조정 자료로 확인해야 합니다.",
    });
  } else if (!vehicle.stillBusinessUse && !vehicle.specialInsurance) {
    lines.push({
      id: "vehicle-carryforward",
      title: "업무용승용차 감가상각비 이월액을 추인하는 경우",
      taxType: "INCOME_TAX",
      qaDocNo: "서면-2026-소득-2906",
      qaTitle: "업무용승용차에 대한 감가상각비 추인방법",
      enabled: true,
      status: "applied",
      inputSummary: `직전 이월액 ${won(vehicle.carryforwardAmount)}원 · 당해연도 업무용승용차 해당 아니오 · 업무전용자동차보험 미가입`,
      effectLabel: "필요경비 추인 0원 · 이월액 재이월",
      vatDelta: 0,
      incomeExpenseAdjustment: 0,
      carryforwardReconfirmed: Math.round(vehicle.carryforwardAmount),
      explanation:
        "질의회신에 따라 당해연도에 업무용승용차로 보지 않고 업무전용자동차보험에도 가입하지 않은 경우, 직전 과세기간까지의 감가상각비 이월액은 필요경비로 추인하지 않고 재이월합니다.",
      conditions: [
        "직전연도에 감가상각비 한도초과액을 이월",
        "당해연도에는 시행령 제78조의3 제4항 제2호 가목의 업무용승용차에 해당하지 않음",
        "업무전용자동차보험 미가입",
      ],
      lawBasis: ["소득세법 제33조의2 제2항", "소득세법 시행령 제78조의3 제8항"],
      caution:
        "질의회신의 부정적 사실관계를 적용한 결과입니다. 긍정적 요건에 해당하면 별도의 한도 계산이 필요하므로 자동 추인하지 않습니다.",
    });
  } else {
    lines.push({
      id: "vehicle-carryforward",
      title: "업무용승용차 감가상각비 이월액을 추인하는 경우",
      taxType: "INCOME_TAX",
      qaDocNo: "서면-2026-소득-2906",
      qaTitle: "업무용승용차에 대한 감가상각비 추인방법",
      enabled: true,
      status: "needs_review",
      inputSummary: `이월액 ${won(vehicle.carryforwardAmount)}원 · 업무용승용차 해당 ${vehicle.stillBusinessUse ? "예" : "아니오"} · 보험 가입 ${vehicle.specialInsurance ? "예" : "아니오"}`,
      effectLabel: "별도 한도 계산 필요 · 자동 반영 안 함",
      vatDelta: 0,
      incomeExpenseAdjustment: null,
      carryforwardReconfirmed: 0,
      explanation:
        "질의회신은 ‘업무용승용차로 보지 않고 업무전용자동차보험에도 가입하지 않은 경우’를 다룹니다. 그 외의 경우에는 연간 감가상각비 한도와 이월액 추인 한도를 별도로 계산해야 하므로 이 어댑터에서 자동 반영하지 않습니다.",
      conditions: [],
      lawBasis: ["소득세법 제33조의2", "소득세법 시행령 제78조의3"],
      caution:
        "업무용승용차 여부·보험 가입·연간 한도·업무사용비율을 확인한 별도 세무조정이 필요합니다.",
    });
  }

  const adjustedNetVat = baseNetVat + extraOutputVat - extraInputVat;
  return {
    taxYear: rule.taxYear,
    baseNetVat,
    extraOutputVat,
    extraInputVat,
    adjustedNetVat,
    lines,
    incomeTaxNote:
      "차량 이월액 어댑터는 소득금액에 미치는 필요경비 추인 여부만 다룹니다. 종합소득세 전체 산출세액은 세율·다른 소득·공제에 따라 달라지므로 부가세 조정액과 합산하지 않습니다.",
  };
}
