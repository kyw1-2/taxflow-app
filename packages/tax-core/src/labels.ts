import type { DocumentKind, RequirementSeverity } from "./types";

export const DOCUMENT_KIND_LABELS: Record<DocumentKind, string> = {
  business_registration: "사업자등록증",
  sales_tax_invoice_summary: "매출세금계산서 합계표",
  purchase_tax_invoice_summary: "매입세금계산서 합계표",
  prior_income_tax_return: "전년도 종합소득세 신고서",
  card_sales_statement: "카드매출 명세",
  cash_receipt_statement: "현금영수증 매출 명세",
  rent_evidence: "임대차·월세 증빙",
  payroll_evidence: "급여대장·지급명세",
  insurance_evidence: "4대보험 납부확인서",
  depreciation_evidence: "고정자산 취득내역",
  other: "기타 증빙",
};

export const UPLOADABLE_KINDS: DocumentKind[] = [
  "card_sales_statement",
  "cash_receipt_statement",
  "rent_evidence",
  "payroll_evidence",
  "insurance_evidence",
  "depreciation_evidence",
  "other",
];

export const SEVERITY_LABELS: Record<RequirementSeverity, string> = {
  P0: "필수",
  P1: "권장",
  P2: "보완",
};

export const EXPENSE_DOCUMENT_KINDS: DocumentKind[] = [
  "rent_evidence",
  "payroll_evidence",
  "insurance_evidence",
  "depreciation_evidence",
];
