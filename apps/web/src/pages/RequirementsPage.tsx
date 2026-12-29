import { useMemo, useState } from "react";
import clsx from "clsx";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  FileUp,
  MapPin,
} from "lucide-react";
import { toast } from "sonner";
import type {
  RequirementEvaluation,
  RequirementSeverity,
} from "@taxflow/tax-core";
import { severityLabel, statusLabel } from "../lib/format";
import { useTaxFlow, useUi } from "../state";
import {
  InlineSpinner,
  PageHeading,
  StatusChip,
} from "../components/ui";

type Filter = "open" | "done" | "all";

function severityTone(severity: RequirementSeverity) {
  if (severity === "P0") return "danger";
  if (severity === "P1") return "warn";
  return "neutral";
}

function RequirementDetail({
  requirement,
  expanded,
  busy,
  onToggle,
  onConfirm,
}: {
  requirement: RequirementEvaluation;
  expanded: boolean;
  busy: boolean;
  onToggle: () => void;
  onConfirm: () => void;
}) {
  const { openUpload } = useUi();
  const isDone = requirement.status === "satisfied";
  return (
    <article
      className={clsx(
        "req-item",
        expanded && "is-open",
        !isDone && requirement.severity === "P0" && "is-blocking",
        isDone && "is-done",
      )}
    >
      <button
        type="button"
        className="req-head"
        onClick={onToggle}
        aria-expanded={expanded}
      >
        <span
          className={clsx(
            "req-status-icon",
            isDone && "is-done",
            requirement.status === "blocked" && "is-blocked",
          )}
        >
          {isDone ? (
            <Check size={17} aria-hidden="true" />
          ) : requirement.status === "blocked" ? (
            <CircleAlert size={17} aria-hidden="true" />
          ) : (
            <span>{requirement.order}</span>
          )}
        </span>
        <span className="req-head-main">
          <span className="req-title-line">
            <strong>{requirement.title}</strong>
            {!isDone ? (
              <StatusChip tone={severityTone(requirement.severity)}>
                {severityLabel(requirement.severity)}
              </StatusChip>
            ) : null}
          </span>
          <span className="req-reason-preview">
            {isDone ? requirement.satisfiedBy ?? requirement.reason : requirement.reason}
          </span>
        </span>
        <span className="req-head-side">
          {!isDone ? (
            <StatusChip
              tone={requirement.status === "blocked" ? "info" : "neutral"}
              dot
            >
              {statusLabel(requirement.status)}
            </StatusChip>
          ) : (
            <span className="req-done-label">준비됨</span>
          )}
          <ChevronDown
            size={18}
            aria-hidden="true"
            className={clsx("req-chevron", expanded && "rotated")}
          />
        </span>
      </button>

      {expanded ? (
        <div className="req-body">
          <div className="req-body-copy">
            <p className="req-reason-full">{requirement.reason}</p>
            <div className="req-info-grid">
              <div>
                <span className="req-info-label">필요한 것</span>
                <ul>
                  {requirement.needed.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
              <div>
                <span className="req-info-label">인정되는 서류</span>
                <ul>
                  {requirement.acceptableDocuments.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            </div>
            {!isDone ? (
              <div className="req-source">
                <MapPin size={15} aria-hidden="true" />
                <span>{requirement.sourceHint}</span>
              </div>
            ) : null}
          </div>
          {!isDone ? (
            <div className="req-actions">
              {requirement.canMarkNone && requirement.noneFactCode ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={onConfirm}
                  disabled={busy}
                >
                  {busy ? (
                    <InlineSpinner label="확인 중" />
                  ) : (
                    <>
                      <Check size={16} aria-hidden="true" />
                      {requirement.noneActionLabel ?? "해당 없음으로 확인"}
                    </>
                  )}
                </button>
              ) : null}
              {requirement.evidenceKind ? (
                <button
                  type="button"
                  className={clsx(
                    "btn",
                    requirement.canMarkNone ? "btn-secondary" : "btn-primary",
                  )}
                  onClick={() => openUpload(requirement.evidenceKind)}
                >
                  <FileUp size={16} aria-hidden="true" />
                  명세 올리기
                </button>
              ) : null}
              <p className="req-action-note">
                {requirement.action}
              </p>
            </div>
          ) : (
            <div className="req-done-box">
              <CheckCircle2 size={19} aria-hidden="true" />
              <div>
                <strong>이 항목은 준비됐어요</strong>
                <p>{requirement.satisfiedBy ?? "확인된 증빙이 있습니다."}</p>
              </div>
            </div>
          )}
        </div>
      ) : null}
    </article>
  );
}

export function RequirementsPage() {
  const { data, confirmNone } = useTaxFlow();
  const [filter, setFilter] = useState<Filter>("open");
  const [expanded, setExpanded] = useState<string | null>(
    data.summary.primaryAction.requirementCode ??
      data.summary.requirements.find(
        (item) => item.status === "missing" || item.status === "blocked",
      )?.code ??
      null,
  );
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const { requirements, readiness } = data.summary;

  const openItems = useMemo(
    () =>
      requirements
        .filter((item) => item.status === "missing" || item.status === "blocked")
        .sort((a, b) => {
          const order = { P0: 0, P1: 1, P2: 2 };
          return order[a.severity] - order[b.severity] || a.order - b.order;
        }),
    [requirements],
  );
  const doneItems = requirements.filter(
    (item) => item.status === "satisfied",
  );
  const visibleItems =
    filter === "open" ? openItems : filter === "done" ? doneItems : [...openItems, ...doneItems];

  const confirm = async (requirement: RequirementEvaluation) => {
    if (!requirement.noneFactCode) return;
    setBusyCode(requirement.code);
    try {
      await confirmNone(
        requirement.noneFactCode,
        requirement.noneFactValue ?? "none",
      );
      toast.success(`${requirement.title}을 확인했어요`);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "확인하지 못했습니다.",
      );
    } finally {
      setBusyCode(null);
    }
  };

  return (
    <div className="page requirements-page">
      <PageHeading
        eyebrow="WHAT AND WHY"
        title="할 일"
        description="무엇을 준비해야 하는지, 왜 필요한지, 어디서 받는지까지 한 번에 확인하세요. 준비된 항목은 계산과 문서팩에만 반영됩니다."
      />

      <div className="requirement-stats">
        <div className="req-stat">
          <span>남은 할 일</span>
          <strong>{openItems.length}</strong>
          <small>{readiness.satisfied} / {readiness.total} 준비됨</small>
        </div>
        <div className="req-stat">
          <span>필수 차단</span>
          <strong className={readiness.p0Blockers > 0 ? "text-danger" : ""}>
            {readiness.p0Blockers}
          </strong>
          <small>먼저 해결할 항목</small>
        </div>
        <div className="req-stat">
          <span>권장·보완</span>
          <strong>{readiness.p1Open + readiness.p2Open}</strong>
          <small>정확도를 높이는 항목</small>
        </div>
        <div className="req-stat req-stat-note">
          <span className="req-stat-icon">
            <CheckCircle2 size={18} aria-hidden="true" />
          </span>
          <p>
            완료된 항목은 초록색이 아니라 <strong>조용한 회색</strong>으로
            표시해, 지금 할 일이 더 눈에 띄도록 했어요.
          </p>
        </div>
      </div>

      <div className="req-toolbar">
        <div className="filter-bar" role="tablist" aria-label="할 일 필터">
          {(
            [
              ["open", "남은 할 일", openItems.length],
              ["done", "준비된 항목", doneItems.length],
              ["all", "전체", requirements.length],
            ] as Array<[Filter, string, number]>
          ).map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={filter === id}
              className={clsx("filter-tab", filter === id && "active")}
              onClick={() => setFilter(id)}
            >
              {label}
              <span>{count}</span>
            </button>
          ))}
        </div>
        <p className="req-toolbar-note">
          요구사항 버전 <code>{requirements[0]?.ruleVersion}</code>
        </p>
      </div>

      <div className="req-list">
        {visibleItems.map((requirement) => (
          <RequirementDetail
            key={requirement.code}
            requirement={requirement}
            expanded={expanded === requirement.code}
            busy={busyCode === requirement.code}
            onToggle={() =>
              setExpanded((current) =>
                current === requirement.code ? null : requirement.code,
              )
            }
            onConfirm={() => void confirm(requirement)}
          />
        ))}
        {visibleItems.length === 0 ? (
          <div className="empty-panel req-empty">
            <span className="empty-icon">
              <CheckCircle2 size={25} aria-hidden="true" />
            </span>
            <h3>
              {filter === "open"
                ? "남은 할 일이 없어요"
                : "아직 준비된 항목이 없어요"}
            </h3>
            <p>
              {filter === "open"
                ? "문서팩을 만들어 검토를 시작할 수 있습니다."
                : "위의 남은 할 일에서 증빙을 올리거나 해당 없음을 확인하세요."}
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
