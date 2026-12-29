export type TaxGroup = "national" | "local" | "customs";
export type LawFamily =
  | "framework"
  | "tax"
  | "incentive"
  | "procedure"
  | "international"
  | "local";

export interface TaxType {
  id: string;
  name: string;
  group: TaxGroup;
  description: string;
  lawIds: string[];
}

export interface LawDefinition {
  id: string;
  title: string;
  shortTitle: string;
  family: LawFamily;
  jurisdiction: "national" | "local" | "customs";
  taxTypeIds: string[];
  sourcePortal: "nts-taxlaw" | "law-go-kr";
  status: "seed" | "imported" | "reviewed";
}

export interface LegalBasis {
  lawId: string;
  article: string;
  paragraph?: string;
  label?: string;
  effectiveFrom?: string;
  effectiveTo?: string | null;
}

export type RuleStatus = "seed" | "reviewed" | "active" | "deprecated";

export interface TemporalRule<TPayload = unknown> {
  id: string;
  version: string;
  title: string;
  taxTypeIds: string[];
  effectiveFrom: string;
  effectiveTo?: string | null;
  priority: number;
  status: RuleStatus;
  payload: TPayload;
  legalBasis: LegalBasis[];
  reviewNote?: string;
}

export interface FactRecord {
  code: string;
  value: string | number | boolean;
  valueType: "boolean" | "won" | "enum" | "text";
  status: "confirmed" | "needs_review";
  source: string;
  sourceRef?: string;
  updatedAt: string;
}

export type DocumentKind =
  | "business_registration"
  | "sales_tax_invoice_summary"
  | "purchase_tax_invoice_summary"
  | "prior_income_tax_return"
  | "card_sales_statement"
  | "cash_receipt_statement"
  | "rent_evidence"
  | "payroll_evidence"
  | "insurance_evidence"
  | "depreciation_evidence"
  | "other";

export interface DocumentRecord {
  id: string;
  name: string;
  kind: DocumentKind;
  status: "confirmed" | "needs_review" | "rejected";
  source: "seed" | "upload" | "generated";
  uploadedAt: string;
  size: number;
  sha256: string;
  summary?: string;
}

export interface TransactionRecord {
  id: string;
  date: string;
  counterparty: string;
  direction: "sale" | "purchase";
  kind: "tax_invoice" | "card_sale" | "cash_receipt_sale";
  evidenceType: string;
  supplyAmount: number;
  vatAmount: number;
  totalAmount: number;
  confirmed: boolean;
  source: string;
}

export interface ExportRecord {
  id: string;
  fileName: string;
  createdAt: string;
  sha256: string;
  size: number;
  status: "review" | "final";
  satisfiedCount: number;
  totalCount: number;
  blockingCount: number;
}

export interface PlanningInputs {
  taxYear: import("./tax-year-rules").TaxYear;
  pensionSavings: number;
  retirementPension: number;
  incomeBand: "over45" | "under45";
  youth: boolean;
  birthOrder: "none" | "first" | "second" | "third";
  children: number;
  treatments: import("./treatments").TreatmentInputs;
}

export interface CaseState {
  caseId: string;
  title: string;
  taxpayer: {
    displayName: string;
    taxpayerType: "individual" | "corporation";
  };
  business: {
    name: string;
    businessNumber: string;
    representativeName: string;
    industryName: string;
    vatType: string;
    bookkeepingType: string;
    openedAt: string;
  };
  filing: {
    label: string;
    periodLabel: string;
    periodStart: string;
    periodEnd: string;
    dueDate: string;
    rulepackVersion: string;
    templateVersion: string;
  };
  facts: FactRecord[];
  documents: DocumentRecord[];
  transactions: TransactionRecord[];
  exports: ExportRecord[];
  planning?: PlanningInputs;
  createdAt: string;
  updatedAt: string;
}

export type RequirementSeverity = "P0" | "P1" | "P2";
export type RequirementStatus =
  | "satisfied"
  | "missing"
  | "blocked"
  | "not_applicable";

export interface RequirementEvaluation {
  code: string;
  title: string;
  status: RequirementStatus;
  severity: RequirementSeverity;
  taxType: "VAT" | "INCOME_TAX" | "COMMON";
  group: "basics" | "sales" | "purchase" | "expense";
  order: number;
  reason: string;
  needed: string[];
  acceptableDocuments: string[];
  action: string;
  sourceHint: string;
  evidenceKind?: DocumentKind;
  satisfiedBy?: string;
  canMarkNone?: boolean;
  noneActionLabel?: string;
  noneFactCode?: string;
  noneFactValue?: string | boolean;
  ruleVersion: string;
}

export interface ReadinessGroup {
  id: "basics" | "sales" | "purchase" | "expense";
  label: string;
  satisfied: number;
  total: number;
}

export type CaseReadinessStatus = "blocked" | "draft" | "review_ready";

export interface ReadinessSummary {
  total: number;
  satisfied: number;
  unmet: number;
  progress: number;
  status: CaseReadinessStatus;
  p0Blockers: number;
  p1Open: number;
  p2Open: number;
  groups: ReadinessGroup[];
  headline: string;
  subline: string;
}

export interface PrimaryAction {
  kind: "upload" | "confirm_none" | "generate" | "review_profile" | "complete";
  requirementCode?: string;
  title: string;
  description: string;
  actionLabel: string;
  documentType?: DocumentKind;
  factCode?: string;
  factValue?: string | boolean;
  sourceHint: string;
  severity?: RequirementSeverity;
  note?: string;
}

export interface VatTraceLine {
  target: string;
  label: string;
  value: number;
  formula: string;
}

export interface VatCalculation {
  outputInvoiceVat: number;
  outputCardVat: number;
  outputVat: number;
  inputVat: number;
  netVat: number;
  status: "provisional" | "final";
  blockers: string[];
  trace: VatTraceLine[];
  rulepackVersion: string;
}

export interface CaseSummary {
  readiness: ReadinessSummary;
  requirements: RequirementEvaluation[];
  primaryAction: PrimaryAction;
  vat: VatCalculation;
  evaluatedAt: string;
}
