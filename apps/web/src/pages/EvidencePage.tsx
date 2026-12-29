import { useMemo, useState } from "react";
import clsx from "clsx";
import {
  CheckCircle2,
  CircleAlert,
  FileUp,
  Plus,
  UploadCloud,
} from "lucide-react";
import {
  DOCUMENT_KIND_LABELS,
  type DocumentKind,
  type DocumentRecord,
} from "@taxflow/tax-core";
import {
  formatDate,
  formatDateTime,
  formatFileSize,
  severityLabel,
} from "../lib/format";
import { useTaxFlow, useUi } from "../state";
import {
  FileGlyph,
  PageHeading,
  SectionTitle,
  StatusChip,
} from "../components/ui";

type Filter = "all" | "sales" | "purchase" | "expense" | "basics";

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: "all", label: "전체" },
  { id: "sales", label: "매출" },
  { id: "purchase", label: "매입" },
  { id: "expense", label: "비용·자산" },
  { id: "basics", label: "기본·이력" },
];

function categoryOf(kind: DocumentKind): Exclude<Filter, "all"> {
  if (
    [
      "sales_tax_invoice_summary",
      "card_sales_statement",
      "cash_receipt_statement",
    ].includes(kind)
  ) {
    return "sales";
  }
  if (kind === "purchase_tax_invoice_summary") return "purchase";
  if (
    [
      "rent_evidence",
      "payroll_evidence",
      "insurance_evidence",
      "depreciation_evidence",
    ].includes(kind)
  ) {
    return "expense";
  }
  return "basics";
}

function DocumentCard({ document }: { document: DocumentRecord }) {
  return (
    <article className="document-card">
      <FileGlyph fileName={document.name} size="lg" />
      <div className="document-card-main">
        <div className="document-card-title">
          <h3>{document.name}</h3>
          <StatusChip
            tone={document.status === "confirmed" ? "good" : "warn"}
          >
            {document.status === "confirmed" ? "확인됨" : "검토 필요"}
          </StatusChip>
        </div>
        <p className="document-kind">
          {DOCUMENT_KIND_LABELS[document.kind]} · {document.summary ?? "증빙 파일"}
        </p>
        <div className="document-meta">
          <span>{formatDate(document.uploadedAt)}</span>
          <span>{formatFileSize(document.size)}</span>
          <span>
            {document.source === "seed"
              ? "기본 제공"
              : document.source === "generated"
                ? "자동 생성"
                : "직접 업로드"}
          </span>
          <code title="SHA-256 지문">{document.sha256.slice(0, 10)}…</code>
        </div>
      </div>
      <div className="document-card-side">
        <span className="document-date-full">
          {formatDateTime(document.uploadedAt)}
        </span>
        <CheckCircle2 size={20} aria-hidden="true" />
      </div>
    </article>
  );
}

export function EvidencePage() {
  const { data } = useTaxFlow();
  const { openUpload } = useUi();
  const [filter, setFilter] = useState<Filter>("all");
  const documents = useMemo(
    () =>
      [...data.state.documents].sort((a, b) =>
        b.uploadedAt.localeCompare(a.uploadedAt),
      ),
    [data.state.documents],
  );
  const filtered = documents.filter(
    (document) => filter === "all" || categoryOf(document.kind) === filter,
  );
  const missingEvidence = data.summary.requirements
    .filter(
      (item) =>
        (item.status === "missing" || item.status === "blocked") &&
        item.evidenceKind,
    )
    .sort((a, b) => {
      const order = { P0: 0, P1: 1, P2: 2 };
      return order[a.severity] - order[b.severity] || a.order - b.order;
    });
  const confirmed = documents.filter(
    (document) => document.status === "confirmed",
  ).length;

  return (
    <div className="page evidence-page">
      <PageHeading
        eyebrow="EVIDENCE INBOX"
        title="증빙함"
        description="신고 준비에 쓰는 파일을 한곳에서 확인하세요. 파일을 올리면 준비 현황과 다음 할 일이 바로 업데이트됩니다."
        actions={
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => openUpload()}
          >
            <FileUp size={17} aria-hidden="true" />
            증빙 올리기
          </button>
        }
      />

      <div className="stat-strip evidence-stats">
        <div className="stat-cell">
          <span>전체 증빙</span>
          <strong>{documents.length}</strong>
          <small>업로드·기본 제공</small>
        </div>
        <div className="stat-cell">
          <span>확인 완료</span>
          <strong>{confirmed}</strong>
          <small>문서팩에 반영됨</small>
        </div>
        <div className="stat-cell">
          <span>추가로 필요</span>
          <strong className={missingEvidence.length > 0 ? "text-warm" : ""}>
            {missingEvidence.length}
          </strong>
          <small>서류·확인 항목</small>
        </div>
        <div className="stat-cell stat-cell-wide">
          <span>마지막 업데이트</span>
          <strong className="stat-date">{formatDateTime(data.state.updatedAt)}</strong>
          <small>자동 저장됨</small>
        </div>
      </div>

      <div className="evidence-layout">
        <div className="evidence-main">
          <button
            type="button"
            className="evidence-upload-panel"
            onClick={() => openUpload()}
          >
            <span className="upload-panel-icon">
              <UploadCloud size={23} aria-hidden="true" />
            </span>
            <span className="upload-panel-copy">
              <strong>새 증빙 추가</strong>
              <span>CSV · XLSX · PDF · 이미지 · HWP/HWPX</span>
            </span>
            <span className="upload-panel-action">
              <Plus size={16} aria-hidden="true" />
              파일 선택
            </span>
          </button>

          <div className="filter-bar" role="tablist" aria-label="증빙 분류">
            {FILTERS.map((item) => {
              const count =
                item.id === "all"
                  ? documents.length
                  : documents.filter(
                      (document) => categoryOf(document.kind) === item.id,
                    ).length;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={filter === item.id}
                  className={clsx("filter-tab", filter === item.id && "active")}
                  onClick={() => setFilter(item.id)}
                >
                  {item.label}
                  <span>{count}</span>
                </button>
              );
            })}
          </div>

          <div className="document-list">
            {filtered.map((document) => (
              <DocumentCard key={document.id} document={document} />
            ))}
            {filtered.length === 0 ? (
              <div className="empty-panel">
                <span className="empty-icon">
                  <UploadCloud size={24} aria-hidden="true" />
                </span>
                <h3>이 분류에는 아직 증빙이 없어요</h3>
                <p>필요한 서류를 올리면 자동으로 이곳에 정리됩니다.</p>
                <button
                  type="button"
                  className="btn btn-secondary btn-small"
                  onClick={() => openUpload()}
                >
                  증빙 올리기
                </button>
              </div>
            ) : null}
          </div>
        </div>

        <aside className="evidence-side">
          <section className="side-card needed-card">
            <SectionTitle
              eyebrow="STILL NEEDED"
              title="아직 필요한 증빙"
              description="중요한 순서대로 정리했어요."
            />
            {missingEvidence.length > 0 ? (
              <div className="needed-list">
                {missingEvidence.map((item) => (
                  <div key={item.code} className="needed-item">
                    <span className="needed-icon">
                      {item.severity === "P0" ? (
                        <CircleAlert size={17} aria-hidden="true" />
                      ) : (
                        <Plus size={17} aria-hidden="true" />
                      )}
                    </span>
                    <div className="needed-copy">
                      <div className="needed-title">
                        <strong>{item.title}</strong>
                        <StatusChip
                          tone={
                            item.severity === "P0"
                              ? "danger"
                              : item.severity === "P1"
                                ? "warn"
                                : "neutral"
                          }
                        >
                          {severityLabel(item.severity)}
                        </StatusChip>
                      </div>
                      <p>{item.reason}</p>
                      <button
                        type="button"
                        className="needed-action"
                        onClick={() => openUpload(item.evidenceKind)}
                      >
                        <FileUp size={14} aria-hidden="true" />
                        파일 올리기
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="needed-empty">
                <CheckCircle2 size={23} aria-hidden="true" />
                <strong>필요한 증빙이 모두 준비됐어요</strong>
                <p>문서팩을 만들고 검토를 시작할 수 있습니다.</p>
              </div>
            )}
          </section>

          <section className="side-card tip-card">
            <span className="tip-icon">
              <UploadCloud size={19} aria-hidden="true" />
            </span>
            <div>
              <strong>파일이 많아도 순서는 걱정 없어요</strong>
              <p>
                확인되지 않은 서류는 자동으로 계산에 반영하지 않습니다. 출처와
                검토 상태를 함께 저장해요.
              </p>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
