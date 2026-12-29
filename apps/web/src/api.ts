import type {
  CaseState,
  CaseSummary,
  CreditCalculation,
  DocumentKind,
  LawDefinition,
  PlanningInputs,
  TaxOpportunity,
  TreatmentLine,
  TaxType,
  TemporalRule,
} from "@taxflow/tax-core";

export interface CatalogSource {
  id: string;
  name: string;
  publisher: string;
  url: string;
  scope: string;
  cadence: string;
  role: string;
  status: string;
}

export interface PipelineStep {
  id: string;
  step: number;
  title: string;
  description: string;
  sla: string;
}

export interface CalendarEntry {
  day: string;
  title: string;
  detail: string;
}

export interface BootstrapData {
  state: CaseState;
  summary: CaseSummary;
  catalog: {
    summary: {
      baseVersion: string;
      taxTypeCount: number;
      lawCount: number;
      nationalTaxCount: number;
      localTaxCount: number;
      customsTaxCount: number;
      sourceCount: number;
      pipelineStepCount: number;
      seedRuleCount: number;
    };
    taxTypes: TaxType[];
    laws: LawDefinition[];
    sources: CatalogSource[];
    pipeline: PipelineStep[];
    calendar: CalendarEntry[];
    seedRules: TemporalRule[];
  };
  corpus: CorpusMetadata | null;
  qa: NtsQaMetadata | null;
  aiMode: "local" | "connected";
  dueDays: number;
  serverTime: string;
  exportId?: string;
}

export interface CorpusDocumentSummary {
  id: string;
  lawId: string;
  title: string;
  baseTitle: string;
  kind: "law" | "decree" | "rule";
  effectiveLabel: string;
  promulgationLabel: string;
  articleCount: number;
}

export interface CorpusMetadata {
  corpusVersion: string;
  syncedAt: string;
  source: string;
  sourceBaseUrl: string;
  documentCount: number;
  lawCount: number;
  baseLawCount: number;
  decreeCount: number;
  ruleCount: number;
  articleCount: number;
  documents: CorpusDocumentSummary[];
}

export interface CorpusSearchResult {
  documentId: string;
  lawId: string;
  documentTitle: string;
  baseTitle: string;
  kind: "law" | "decree" | "rule";
  effectiveLabel: string;
  promulgationLabel: string;
  key: string;
  heading: string;
  title: string;
  snippet: string;
  score: number;
  sourceHash: string;
}

export interface NtsQaMetadata {
  qaVersion: string;
  syncedAt: string;
  source: string;
  documentCount: number;
  scannedCount: number;
  categoryCounts: Record<string, number>;
}

export interface NtsQaSearchResult {
  id: string;
  title: string;
  taxType: string;
  docNo: string;
  registeredAt: string;
  summary: string;
  snippet: string;
  relatedLaws: string[];
  issueTags: string[];
  sourceUrl: string;
  score: number;
}

export interface EnrichedOpportunity extends TaxOpportunity {
  relatedQa: NtsQaSearchResult[];
  relatedQaTotal: number;
}

export interface OptimizationPayload {
  planning: PlanningInputs;
  credits: CreditCalculation;
  opportunities: EnrichedOpportunity[];
  treatments: Omit<
    import("@taxflow/tax-core").TreatmentSummary,
    "lines"
  > & {
    lines: Array<
      TreatmentLine & {
        qa: {
          docNo: string;
          title: string;
          registeredAt: string;
          summary: string;
          relatedLaws: string[];
          sourceUrl: string;
        } | null;
      }
    >;
  };
  qa: NtsQaMetadata | null;
  generatedAt: string;
}

export interface AssistantReply {
  answer: string;
  citations: string[];
  mode: "local" | "connected";
  note?: string;
}

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new ApiError(
      0,
      "로컬 서버에 연결하지 못했습니다. 앱이 실행 중인지 확인해 주세요.",
    );
  }
  if (!response.ok) {
    let message = "요청을 처리하지 못했습니다.";
    let code: string | undefined;
    try {
      const body = (await response.json()) as {
        message?: string;
        error?: string;
      };
      message = body.message ?? message;
      code = body.error;
    } catch {
      // 응답 본문이 JSON이 아닌 경우 기본 메시지를 사용한다.
    }
    throw new ApiError(response.status, message, code);
  }
  return (await response.json()) as T;
}

export function getBootstrap(): Promise<BootstrapData> {
  return request<BootstrapData>("/api/bootstrap");
}

export function searchLawCorpus(
  query: string,
  limit = 8,
): Promise<{
  metadata: CorpusMetadata | null;
  query: string;
  total: number;
  results: CorpusSearchResult[];
}> {
  return request(
    `/api/law-corpus?query=${encodeURIComponent(query)}&limit=${limit}`,
  );
}

export function getOptimization(): Promise<OptimizationPayload> {
  return request<OptimizationPayload>("/api/optimization");
}

export function savePlanning(
  caseId: string,
  planning: PlanningInputs,
): Promise<OptimizationPayload> {
  return request<OptimizationPayload>(
    `/api/cases/${encodeURIComponent(caseId)}/planning`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(planning),
    },
  );
}

export function searchNtsQa(
  query: string,
  limit = 8,
): Promise<{
  metadata: NtsQaMetadata | null;
  query: string;
  total: number;
  results: NtsQaSearchResult[];
}> {
  return request(
    `/api/nts-qa?query=${encodeURIComponent(query)}&limit=${limit}`,
  );
}

export function uploadDocument(
  caseId: string,
  kind: DocumentKind,
  file: File,
): Promise<BootstrapData> {
  const form = new FormData();
  form.append("file", file, file.name);
  return request<BootstrapData>(
    `/api/cases/${encodeURIComponent(caseId)}/documents?kind=${encodeURIComponent(kind)}`,
    { method: "POST", body: form },
  );
}

export function addSampleCard(caseId: string): Promise<BootstrapData> {
  return request<BootstrapData>(
    `/api/cases/${encodeURIComponent(caseId)}/sample-card`,
    { method: "POST" },
  );
}

export function confirmNoneFact(
  caseId: string,
  code: string,
  value: string | boolean,
): Promise<BootstrapData> {
  return request<BootstrapData>(
    `/api/cases/${encodeURIComponent(caseId)}/facts`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, value }),
    },
  );
}

export function renderDocumentPack(
  caseId: string,
): Promise<BootstrapData & { exportId: string }> {
  return request<BootstrapData & { exportId: string }>(
    `/api/cases/${encodeURIComponent(caseId)}/render`,
    { method: "POST" },
  );
}

export function resetDemo(): Promise<BootstrapData> {
  return request<BootstrapData>("/api/demo/reset", { method: "POST" });
}

export function askAssistant(message: string): Promise<AssistantReply> {
  return request<AssistantReply>("/api/assistant", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message }),
  });
}

export function exportDownloadUrl(exportId: string): string {
  return `/api/exports/${encodeURIComponent(exportId)}/download`;
}

export const sampleCardStatementUrl = "/api/sample/card-statement.csv";
