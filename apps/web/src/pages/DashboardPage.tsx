import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import clsx from "clsx";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpenCheck,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Clock3,
  FileUp,
  FolderOpen,
  MapPin,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import {
  DOCUMENT_KIND_LABELS,
  SEVERITY_LABELS,
  type RequirementEvaluation,
} from "@taxflow/tax-core";
import { formatCompactWon, formatDate, formatWon, severityLabel, statusLabel } from "../lib/format";
import { useTaxFlow, useUi } from "../state";
import {
  FileGlyph,
  InlineSpinner,
  ProgressRing,
  SectionTitle,
  StatusChip,
} from "../components/ui";

type BusyAction = "sample" | "confirm" | "render" | null;

function severityTone(severity: RequirementEvaluation["severity"]) {
  return severity === "P0" ? "danger" : severity === "P1" ? "warn" : "neutral";
}

function PrimaryTaskCard({
  busy,
  onSample,
  onConfirm,
  onRender,
}: {
  busy: BusyAction;
  onSample: () => void;
  onConfirm: (requirement: RequirementEvaluation) => void;
  onRender: () => void;
}) {
  const { data } = useTaxFlow();
  const { openUpload } = useUi();
  const navigate = useNavigate();
  const primary = data.summary.primaryAction;
  const primaryRequirement = data.summary.requirements.find(
    (item) => item.code === primary.requirementCode,
  );
  const isCardAction =
    primary.requirementCode === "VAT_SALES_CARD_EVIDENCE";
  const isBlocked = data.summary.readiness.p0Blockers > 0;

  const actionButton =
    primary.kind === "upload" && primary.documentType ? (
      <button
        type="button"
        className="btn btn-primary btn-large"
        onClick={() => openUpload(primary.documentType)}
      >
        <FileUp size={18} aria-hidden="true" />
        {primary.actionLabel}
      </button>
    ) : primary.kind === "confirm_none" && primaryRequirement ? (
      <button
        type="button"
        className="btn btn-primary btn-large"
        onClick={() => onConfirm(primaryRequirement)}
        disabled={busy !== null}
      >
        {busy === "confirm" ? (
          <InlineSpinner label="확인 중" />
        ) : (
          <>
            <CheckCircle2 size={18} aria-hidden="true" />
            {primary.actionLabel}
          </>
        )}
      </button>
    ) : primary.kind === "generate" ? (
      <button
        type="button"
        className="btn btn-primary btn-large"
        onClick={onRender}
        disabled={busy !== null}
      >
        {busy === "render" ? (
          <InlineSpinner label="생성 중" />
        ) : (
          <>
            <Sparkles size={18} aria-hidden="true" />
            {primary.actionLabel}
          </>
        )}
      </button>
    ) : (
      <button
        type="button"
        className="btn btn-primary btn-large"
        onClick={() => navigate("/settings")}
      >
        {primary.actionLabel}
        <ArrowRight size={17} aria-hidden="true" />
      </button>
    );

  return (
    <section className={clsx("action-card", isBlocked && "has-blocker")}>
      <div className="action-card-glow" aria-hidden="true" />
      <div className="action-card-head">
        <span className="step-kicker">
          <span className="step-number">01</span>
          지금 가장 먼저 할 일
        </span>
        <StatusChip
          tone={primary.severity === "P0" ? "danger" : primary.severity === "P1" ? "warn" : "info"}
          dot
        >
          {primary.severity ? SEVERITY_LABELS[primary.severity] : "다음 단계"}
        </StatusChip>
      </div>
      <div className="action-card-body">
        <div className="action-icon">
          {isBlocked ? (
            <CircleAlert size={24} aria-hidden="true" />
          ) : (
            <CheckCircle2 size={24} aria-hidden="true" />
          )}
        </div>
        <div className="action-copy">
          <p className="eyebrow action-eyebrow">
            {data.summary.readiness.headline}
          </p>
          <h2>{primary.title}</h2>
          <p className="action-description">{primary.description}</p>
        </div>
      </div>
      <div className="source-hint">
        <MapPin size={17} aria-hidden="true" />
        <div>
          <span>받는 곳</span>
          <p>{primary.sourceHint}</p>
        </div>
      </div>
      <div className="action-card-foot">
        <div className="action-buttons">
          {actionButton}
          {primary.kind === "confirm_none" && primaryRequirement?.evidenceKind ? (
            <button
              type="button"
              className="btn btn-quiet btn-large"
              onClick={() => openUpload(primaryRequirement.evidenceKind)}
            >
              명세가 있어요
            </button>
          ) : null}
          {primary.kind === "generate" ? (
            <button
              type="button"
              className="btn btn-quiet btn-large"
              onClick={() => navigate("/documents")}
            >
              문서팩 살펴보기
            </button>
          ) : null}
          {isCardAction ? (
            <button
              type="button"
              className="btn btn-quiet btn-large"
              onClick={onSample}
              disabled={busy !== null}
            >
              {busy === "sample" ? (
                <InlineSpinner label="반영 중" />
              ) : (
                <>
                  <Sparkles size={16} aria-hidden="true" />
                  샘플로 먼저 확인
                </>
              )}
            </button>
          ) : null}
        </div>
        {primary.note ? <p className="action-note">{primary.note}</p> : null}
      </div>
    </section>
  );
}

function ReadinessCard({
  busy,
  onRender,
}: {
  busy: BusyAction;
  onRender: () => void;
}) {
  const { data } = useTaxFlow();
  const navigate = useNavigate();
  const { readiness, vat } = data.summary;
  const statusTone =
    readiness.status === "blocked"
      ? "danger"
      : readiness.status === "draft"
        ? "warn"
        : "good";
  const statusText =
    readiness.status === "blocked"
      ? `차단 ${readiness.p0Blockers}개`
      : readiness.status === "draft"
        ? "초안 가능"
        : "준비 완료";

  return (
    <section className="readiness-card">
      <div className="readiness-noise" aria-hidden="true" />
      <header className="readiness-head">
        <div>
          <p className="eyebrow eyebrow-light">SIGNAL READINESS</p>
          <h2>이번 신고 준비</h2>
        </div>
        <StatusChip tone={statusTone} dot>
          {statusText}
        </StatusChip>
      </header>
      <div className="readiness-main">
        <ProgressRing value={readiness.progress} size={158} stroke={11}>
          <strong>{readiness.progress}%</strong>
          <span>
            {readiness.satisfied} / {readiness.total} 준비
          </span>
        </ProgressRing>
        <div className="readiness-copy">
          <h3>{readiness.headline}</h3>
          <p>{readiness.subline}</p>
          <div className="readiness-mini-stats">
            <div>
              <span>남은 할 일</span>
              <strong>{readiness.unmet}개</strong>
            </div>
            <div>
              <span>예상 납부세액</span>
              <strong>{formatCompactWon(vat.netVat)}</strong>
              <small>{vat.status === "final" ? "확정 가능" : "잠정"}</small>
            </div>
          </div>
        </div>
      </div>
      <footer className="readiness-foot">
        <div className="readiness-foot-note">
          <Clock3 size={15} aria-hidden="true" />
          <span>
            {data.state.filing.periodLabel} · 기한 {formatDate(data.state.filing.dueDate)}
          </span>
        </div>
        {readiness.status === "review_ready" ? (
          <button
            type="button"
            className="btn btn-light btn-small"
            onClick={onRender}
            disabled={busy !== null}
          >
            {busy === "render" ? <InlineSpinner label="생성 중" /> : "문서팩 만들기"}
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-ghost-light btn-small"
            onClick={() => navigate("/documents")}
          >
            문서팩 미리보기
            <ArrowUpRight size={14} aria-hidden="true" />
          </button>
        )}
      </footer>
    </section>
  );
}

export function DashboardPage() {
  const { data, addSampleCard, confirmNone, renderPack } = useTaxFlow();
  const { openAssistant } = useUi();
  const navigate = useNavigate();
  const [busy, setBusy] = useState<BusyAction>(null);
  const { readiness, requirements, vat } = data.summary;

  const unmet = requirements
    .filter((item) => item.status === "missing" || item.status === "blocked")
    .sort((a, b) => {
      const order = { P0: 0, P1: 1, P2: 2 };
      return order[a.severity] - order[b.severity] || a.order - b.order;
    });
  const remaining = unmet.filter(
    (item) => item.code !== data.summary.primaryAction.requirementCode,
  );
  const recentDocs = [...data.state.documents]
    .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))
    .slice(0, 3);
  const heroTitle =
    readiness.status === "blocked" ? (
      <>
        이번 신고,{" "}
        <em>{readiness.p0Blockers === 1 ? "딱 한 가지만" : `필수 서류 ${readiness.p0Blockers}개`}</em>{" "}
        더 준비하면 돼요.
      </>
    ) : readiness.status === "draft" ? (
      <>
        이번 신고, <em>초안</em>을 만들 수 있어요.
      </>
    ) : (
      <>
        이번 신고, <em>준비 완료</em>됐어요.
      </>
    );

  const handleSample = async () => {
    setBusy("sample");
    try {
      await addSampleCard();
      toast.success("샘플 카드매출 명세를 반영했어요", {
        description: "잠정 납부세액과 다음 할 일이 업데이트됐어요.",
      });
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "샘플을 반영하지 못했습니다.",
      );
    } finally {
      setBusy(null);
    }
  };

  const handleConfirm = async (requirement: RequirementEvaluation) => {
    if (!requirement.noneFactCode) return;
    setBusy("confirm");
    try {
      await confirmNone(
        requirement.noneFactCode,
        requirement.noneFactValue ?? "none",
      );
      toast.success(`${requirement.title}을 확인했어요`, {
        description: "해당 없음으로 처리하고 준비 현황을 업데이트했어요.",
      });
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "확인하지 못했습니다.",
      );
    } finally {
      setBusy(null);
    }
  };

  const handleRender = async () => {
    setBusy("render");
    try {
      await renderPack();
      toast.success("문서팩을 만들었어요", {
        description: "문서팩 메뉴에서 다운로드할 수 있어요.",
      });
      navigate("/documents");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "문서팩을 만들지 못했습니다.",
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="page dashboard-page">
      <header className="dashboard-greeting">
        <div>
          <p className="eyebrow">2026 YEAR-END · VAT + INCOME TAX</p>
          <h1>{heroTitle}</h1>
          <p>
            {data.state.business.name}의 신고 준비 현황을 가장 중요한 순서로
            정리했어요.
          </p>
        </div>
        <div className="dashboard-date">
          <span className="live-dot" aria-hidden="true" />
          <span>
            {formatDate(data.serverTime)} 기준
            <small>증빙 확인 즉시 업데이트</small>
          </span>
        </div>
      </header>

      <div className="hero-grid">
        <PrimaryTaskCard
          busy={busy}
          onSample={() => void handleSample()}
          onConfirm={(requirement) => void handleConfirm(requirement)}
          onRender={() => void handleRender()}
        />
        <ReadinessCard busy={busy} onRender={() => void handleRender()} />
      </div>

      <div className="dashboard-content-grid">
        <section className="dashboard-tasks">
          <SectionTitle
            eyebrow="REMAINING TASKS"
            title={unmet.length > 0 ? "이어서 준비할 것" : "모든 준비 완료"}
            description={
              unmet.length > 0
                ? "첫 번째 항목을 끝내면 아래 순서대로 이어서 진행하면 돼요."
                : "필요한 증빙이 모두 확인됐어요. 이제 문서팩을 검토할 차례입니다."
            }
            action={
              <Link to="/requirements" className="text-link">
                전체 할 일 <ArrowUpRight size={15} aria-hidden="true" />
              </Link>
            }
          />
          <div className="task-list card-list">
            {remaining.length > 0 ? (
              remaining.slice(0, 4).map((item, index) => (
                <Link
                  key={item.code}
                  to="/requirements"
                  className="task-row"
                >
                  <span
                    className={clsx(
                      "task-index",
                      `task-index-${severityTone(item.severity)}`,
                    )}
                  >
                    {String(index + 2).padStart(2, "0")}
                  </span>
                  <span className="task-main">
                    <span className="task-title-line">
                      <strong>{item.title}</strong>
                      <StatusChip tone={severityTone(item.severity)}>
                        {severityLabel(item.severity)}
                      </StatusChip>
                    </span>
                    <span className="task-reason">{item.reason}</span>
                  </span>
                  <span className="task-side">
                    <StatusChip tone={item.status === "blocked" ? "info" : "neutral"}>
                      {statusLabel(item.status)}
                    </StatusChip>
                    <ChevronRight size={17} aria-hidden="true" />
                  </span>
                </Link>
              ))
            ) : (
              <div className="task-empty">
                <span className="task-empty-icon">
                  <CheckCircle2 size={23} aria-hidden="true" />
                </span>
                <div>
                  <strong>
                    {unmet.length === 0
                      ? "문서팩을 만들 준비가 끝났어요"
                      : "다음 할 일은 위 카드에서 바로 처리할 수 있어요"}
                  </strong>
                  <p>
                    {unmet.length === 0
                      ? "문서팩 메뉴에서 엑셀을 생성하고 검토를 시작하세요."
                      : "카드의 버튼을 누르면 준비 현황이 바로 바뀝니다."}
                  </p>
                </div>
              </div>
            )}
          </div>
        </section>

        <aside className="dashboard-side">
          <section className="insight-card coverage-card">
            <div className="insight-card-head">
              <div>
                <p className="eyebrow">EVIDENCE COVERAGE</p>
                <h3>증빙 커버리지</h3>
              </div>
              <span className="insight-stat">
                {readiness.satisfied}
                <small>/{readiness.total}</small>
              </span>
            </div>
            <div className="coverage-list">
              {readiness.groups.map((group) => {
                const percent =
                  group.total === 0
                    ? 0
                    : Math.round((group.satisfied / group.total) * 100);
                return (
                  <div key={group.id} className="coverage-row">
                    <div className="coverage-label">
                      <span>{group.label}</span>
                      <strong>
                        {group.satisfied}
                        <small>/{group.total}</small>
                      </strong>
                    </div>
                    <div
                      className="coverage-track"
                      role="progressbar"
                      aria-valuenow={percent}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label={`${group.label} 준비율`}
                    >
                      <span style={{ width: `${percent}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
            <button
              type="button"
              className="insight-link"
              onClick={() => navigate("/evidence")}
            >
              증빙함 열기
              <ArrowUpRight size={14} aria-hidden="true" />
            </button>
          </section>

          <section className="insight-card recent-card">
            <div className="insight-card-head">
              <div>
                <p className="eyebrow">RECENT EVIDENCE</p>
                <h3>최근 증빙</h3>
              </div>
              <FolderOpen size={20} aria-hidden="true" className="insight-head-icon" />
            </div>
            <div className="recent-list">
              {recentDocs.map((document) => (
                <Link
                  key={document.id}
                  to="/evidence"
                  className="recent-row"
                >
                  <FileGlyph fileName={document.name} size="sm" />
                  <span className="recent-copy">
                    <strong>{document.name}</strong>
                    <span>
                      {DOCUMENT_KIND_LABELS[document.kind]} · {formatDate(document.uploadedAt)}
                    </span>
                  </span>
                  <CheckCircle2
                    size={17}
                    aria-label="확인됨"
                    className="recent-check"
                  />
                </Link>
              ))}
            </div>
          </section>
        </aside>
      </div>

      <div className="dashboard-bottom-grid">
        <Link to="/updates" className="law-teaser">
          <span className="law-teaser-icon">
            <BookOpenCheck size={22} aria-hidden="true" />
          </span>
          <span className="law-teaser-copy">
            <span className="eyebrow">LEGAL BASE · MONTHLY RELEASE</span>
            <strong>모든 세법을 하나의 엔진 위에.</strong>
            <span>
              국세·지방세·관세 {data.catalog.summary.taxTypeCount}개 세목,{" "}
              {data.catalog.summary.lawCount}개 법률을 공통 스키마로 묶고 매월
              업데이트합니다.
            </span>
          </span>
          <span className="law-teaser-stats">
            <span>
              <strong>{data.catalog.summary.taxTypeCount}</strong>
              세목
            </span>
            <span>
              <strong>{data.catalog.summary.lawCount}</strong>
              법률
            </span>
            <span>
              <strong>{data.catalog.summary.pipelineStepCount}</strong>
              단계
            </span>
          </span>
          <span className="law-teaser-arrow">
            <ArrowRight size={18} aria-hidden="true" />
          </span>
        </Link>

        <section className="assistant-teaser">
          <span className="assistant-teaser-icon">
            <Sparkles size={20} aria-hidden="true" />
          </span>
          <div>
            <p className="eyebrow">AI PREP COMPANION</p>
            <h3>어디서 받는지 모르겠어요?</h3>
            <p>
              준비 도우미가 지금 필요한 서류와 받는 곳을 쉬운 말로
              설명해요.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-dark btn-small"
            onClick={openAssistant}
          >
            물어보기
          </button>
        </section>
      </div>

      <p className="dashboard-footnote">
        <Sparkles size={13} aria-hidden="true" />
        현재 {formatWon(vat.netVat)}은{" "}
        {vat.status === "final" ? "모든 증빙이 확인된 계산입니다" : "확보된 증빙만 반영한 잠정치입니다"}.
        제출 전 세무 검토가 필요합니다.
      </p>
    </div>
  );
}
