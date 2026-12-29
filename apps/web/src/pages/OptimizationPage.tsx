import { useDeferredValue, useEffect, useMemo, useState } from "react";
import clsx from "clsx";
import {
  ArrowRight,
  Calculator,
  CheckCircle2,
  CircleAlert,
  ExternalLink,
  FileText,
  Info,
  Landmark,
  Search,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import {
  calculateCredits,
  type PlanningInputs,
} from "@taxflow/tax-core";
import {
  getOptimization,
  savePlanning,
  searchNtsQa,
  type EnrichedOpportunity,
  type NtsQaSearchResult,
  type OptimizationPayload,
} from "../api";
import { formatWon, wonFormatter } from "../lib/format";
import {
  InlineSpinner,
  PageHeading,
  SectionTitle,
  StatusChip,
} from "../components/ui";
import { useTaxFlow } from "../state";

const EMPTY_PLANNING: PlanningInputs = {
  pensionSavings: 0,
  retirementPension: 0,
  incomeBand: "over45",
  children: 0,
};

const CATEGORY_LABELS: Record<EnrichedOpportunity["category"], string> = {
  credit: "세액공제",
  deduction: "공제·차감",
  evidence: "증빙 보완",
  election: "제도 선택",
};

const STATUS_LABELS: Record<EnrichedOpportunity["status"], string> = {
  actionable: "적용 가능",
  needs_info: "조건 입력",
  candidate: "검토 후보",
};

function statusTone(status: EnrichedOpportunity["status"]) {
  if (status === "actionable") return "good";
  if (status === "needs_info") return "warn";
  return "neutral";
}

function MoneyInput({
  label,
  hint,
  value,
  onChange,
  actionLabel,
  onAction,
}: {
  label: string;
  hint: string;
  value: number;
  onChange: (value: number) => void;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="credit-field">
      <div className="credit-field-head">
        <label>{label}</label>
        {actionLabel && onAction ? (
          <button type="button" onClick={onAction}>
            {actionLabel}
          </button>
        ) : null}
      </div>
      <div className="money-input">
        <input
          type="number"
          min={0}
          max={100_000_000}
          step={100_000}
          value={value === 0 ? "" : value}
          placeholder="0"
          onChange={(event) =>
            onChange(
              Math.max(0, Math.min(100_000_000, Number(event.target.value) || 0)),
            )
          }
          aria-label={label}
        />
        <span>원</span>
      </div>
      <p>{hint}</p>
    </div>
  );
}

function OpportunityCard({
  opportunity,
  index,
}: {
  opportunity: EnrichedOpportunity;
  index: number;
}) {
  return (
    <article className={clsx("opportunity-card", `opp-${opportunity.status}`)}>
      <header className="opportunity-head">
        <span className="opportunity-number">
          {String(index + 1).padStart(2, "0")}
        </span>
        <div className="opportunity-title-wrap">
          <div className="opportunity-meta-line">
            <span>{CATEGORY_LABELS[opportunity.category]}</span>
            <StatusChip tone={statusTone(opportunity.status)} dot>
              {STATUS_LABELS[opportunity.status]}
            </StatusChip>
          </div>
          <h3>{opportunity.title}</h3>
        </div>
        <div className="opportunity-saving">
          <span>예상 절세 효과</span>
          <strong>{opportunity.savingLabel}</strong>
        </div>
      </header>
      <div className="opportunity-body">
        <p>{opportunity.reason}</p>
        <div className="opportunity-action">
          <ArrowRight size={15} aria-hidden="true" />
          <span>{opportunity.action}</span>
        </div>
        <div className="opportunity-tags">
          {opportunity.legalBasis.map((basis) => (
            <span key={`${basis.lawId}:${basis.article}`} className="law-basis-pill">
              <Landmark size={12} aria-hidden="true" />
              {basis.lawTitle} {basis.article}
            </span>
          ))}
        </div>
        {opportunity.caution ? (
          <div className="opportunity-caution">
            <Info size={14} aria-hidden="true" />
            <span>{opportunity.caution}</span>
          </div>
        ) : null}
        {opportunity.relatedQa.length > 0 ? (
          <details className="opportunity-qa">
            <summary>
              <span>
                <FileText size={14} aria-hidden="true" />
                관련 국세청 질의회답 {opportunity.relatedQaTotal}건
              </span>
              <span>펼쳐보기</span>
            </summary>
            <div className="opp-qa-list">
              {opportunity.relatedQa.map((qa) => (
                <a
                  key={qa.id}
                  href={qa.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="opp-qa-item"
                >
                  <span className="opp-qa-top">
                    <strong>{qa.docNo}</strong>
                    <span>{qa.registeredAt}</span>
                  </span>
                  <span className="opp-qa-title">{qa.title}</span>
                  <span className="opp-qa-summary">{qa.summary}</span>
                  <span className="opp-qa-link">
                    국세법령정보시스템에서 보기
                    <ExternalLink size={12} aria-hidden="true" />
                  </span>
                </a>
              ))}
            </div>
          </details>
        ) : null}
      </div>
    </article>
  );
}

function QaResultCard({ qa }: { qa: NtsQaSearchResult }) {
  return (
    <article className="qa-result-card">
      <header>
        <span className="qa-result-type">{qa.taxType}</span>
        <span>{qa.docNo}</span>
        <span>{qa.registeredAt}</span>
      </header>
      <h3>{qa.title}</h3>
      <p>{qa.snippet}</p>
      <footer>
        <span>{qa.relatedLaws.join(" · ") || "관련 법령 없음"}</span>
        <a href={qa.sourceUrl} target="_blank" rel="noreferrer">
          원문 보기
          <ExternalLink size={12} aria-hidden="true" />
        </a>
      </footer>
    </article>
  );
}

export function OptimizationPage() {
  const { data } = useTaxFlow();
  const [payload, setPayload] = useState<OptimizationPayload | null>(null);
  const [draft, setDraft] = useState<PlanningInputs>(EMPTY_PLANNING);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [qaQuery, setQaQuery] = useState("");
  const deferredQaQuery = useDeferredValue(qaQuery);
  const [qaSearch, setQaSearch] = useState<{
    loading: boolean;
    results: NtsQaSearchResult[];
    total: number;
    error: string | null;
  }>({ loading: false, results: [], total: 0, error: null });

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    getOptimization()
      .then((result) => {
        if (cancelled) return;
        setPayload(result);
        setDraft(result.planning);
        setError(null);
      })
      .catch((caught) => {
        if (cancelled) return;
        setError(
          caught instanceof Error
            ? caught.message
            : "절세 후보를 불러오지 못했습니다.",
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const query = deferredQaQuery.trim();
    if (query.length < 2) {
      setQaSearch({ loading: false, results: [], total: 0, error: null });
      return;
    }
    let cancelled = false;
    setQaSearch((current) => ({ ...current, loading: true, error: null }));
    const timer = window.setTimeout(async () => {
      try {
        const result = await searchNtsQa(query, 6);
        if (cancelled) return;
        setQaSearch({
          loading: false,
          results: result.results,
          total: result.total,
          error: null,
        });
      } catch (caught) {
        if (cancelled) return;
        setQaSearch({
          loading: false,
          results: [],
          total: 0,
          error:
            caught instanceof Error
              ? caught.message
              : "질의회답을 검색하지 못했습니다.",
        });
      }
    }, 240);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [deferredQaQuery]);

  const preview = useMemo(() => calculateCredits(draft), [draft]);
  const dirty = JSON.stringify(preview.input) !== JSON.stringify(payload?.planning);
  const pensionLine = preview.lines.find((line) => line.code === "pension")!;
  const childLine = preview.lines.find((line) => line.code === "child")!;

  const save = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const result = await savePlanning(data.state.caseId, draft);
      setPayload(result);
      setDraft(result.planning);
      toast.success("공제 조건을 저장하고 절세 후보를 갱신했어요");
    } catch (caught) {
      toast.error(
        caught instanceof Error ? caught.message : "조건을 저장하지 못했습니다.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="page optimization-page">
      <PageHeading
        eyebrow="TAX OPTIMIZER"
        title="절세 탐색"
        description="공제·증빙·제도 선택지를 비교해 세액을 줄일 수 있는 방법을 찾습니다. 공식 조문의 일반 요율로 계산한 검토용 후보이며, 최종 적용은 세무 검토 후에 확정합니다."
        actions={
          <StatusChip tone="info" dot>
            공식 조문 기반 · 검토용
          </StatusChip>
        }
      />

      <div className="optimizer-notice">
        <Info size={16} aria-hidden="true" />
        <p>
          <strong>부가가치세와 소득세 세액공제는 별도입니다.</strong> 아래 예상
          세액공제는 소득세 산출세액에서 차감되는 금액이며, 부가세 잠정
          납부세액에서 빼지 않습니다. 실제 적용하려면 해당 과세기간의 요건과
          산출세액 한도를 확인해야 합니다.
        </p>
      </div>

      <section className="credit-calculator-grid" aria-label="공제세액 계산">
        <div className="credit-form-card">
          <div className="credit-card-head">
            <span className="credit-card-icon">
              <Calculator size={21} aria-hidden="true" />
            </span>
            <div>
              <p className="eyebrow">DEDUCTION INPUTS</p>
              <h2>공제 조건 입력</h2>
              <p>가상의 조건을 입력해 예상 세액공제를 계산합니다. 저장 후 실제 사례의 절세 후보와 연결됩니다.</p>
            </div>
          </div>
          <div className="credit-fields">
            <MoneyInput
              label="연금저축계좌 연간 납입액"
              hint="연금저축계좌는 연 600만원까지 공제 대상에 포함됩니다."
              value={draft.pensionSavings}
              onChange={(value) =>
                setDraft((current) => ({ ...current, pensionSavings: value }))
              }
              actionLabel="600만원 채우기"
              onAction={() =>
                setDraft((current) => ({ ...current, pensionSavings: 6_000_000 }))
              }
            />
            <MoneyInput
              label="퇴직연금·IRP 연간 납입액"
              hint="연금저축과 합산해 연 900만원까지 공제 대상에 포함됩니다."
              value={draft.retirementPension}
              onChange={(value) =>
                setDraft((current) => ({ ...current, retirementPension: value }))
              }
              actionLabel="한도 채우기"
              onAction={() =>
                setDraft((current) => ({
                  ...current,
                  retirementPension: Math.max(
                    0,
                    9_000_000 - Math.min(current.pensionSavings, 6_000_000),
                  ),
                }))
              }
            />
            <div className="credit-field">
              <div className="credit-field-head">
                <label>종합소득금액 구간</label>
              </div>
              <div className="income-band-toggle" role="group" aria-label="종합소득금액 구간">
                <button
                  type="button"
                  className={clsx(draft.incomeBand === "over45" && "active")}
                  onClick={() =>
                    setDraft((current) => ({ ...current, incomeBand: "over45" }))
                  }
                >
                  4,500만원 초과
                  <span>12%</span>
                </button>
                <button
                  type="button"
                  className={clsx(draft.incomeBand === "under45" && "active")}
                  onClick={() =>
                    setDraft((current) => ({ ...current, incomeBand: "under45" }))
                  }
                >
                  4,500만원 이하
                  <span>15%</span>
                </button>
              </div>
              <p>근로소득만 있는 경우에는 총급여 5,500만원 이하 기준을 확인하세요.</p>
            </div>
            <div className="credit-field">
              <div className="credit-field-head">
                <label>13세 이상 기본공제대상 자녀·손자녀 수</label>
              </div>
              <div className="children-stepper">
                <button
                  type="button"
                  onClick={() =>
                    setDraft((current) => ({
                      ...current,
                      children: Math.max(0, current.children - 1),
                    }))
                  }
                  aria-label="자녀 수 줄이기"
                  disabled={draft.children === 0}
                >
                  −
                </button>
                <strong>{draft.children}명</strong>
                <button
                  type="button"
                  onClick={() =>
                    setDraft((current) => ({
                      ...current,
                      children: Math.min(10, current.children + 1),
                    }))
                  }
                  aria-label="자녀 수 늘리기"
                  disabled={draft.children === 10}
                >
                  +
                </button>
              </div>
              <p>1명 25만원 · 2명 55만원 · 3명 이상은 2명 초과 1명당 40만원을 더합니다.</p>
            </div>
          </div>
          <div className="credit-form-foot">
            {dirty ? (
              <span className="credit-dirty">
                <Sparkles size={14} aria-hidden="true" />
                조건이 변경됐어요. 저장하면 절세 후보가 갱신됩니다.
              </span>
            ) : (
              <span className="credit-saved">
                <CheckCircle2 size={14} aria-hidden="true" />
                저장된 조건과 같아요
              </span>
            )}
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void save()}
              disabled={saving || loading}
            >
              {saving ? <InlineSpinner label="저장 중" /> : "조건 저장하고 후보 갱신"}
            </button>
          </div>
        </div>

        <aside className="credit-result-card">
          <div className="credit-result-head">
            <div>
              <p className="eyebrow">ESTIMATED CREDIT</p>
              <h2>예상 세액공제</h2>
            </div>
            <StatusChip tone="warn">소득세 기준</StatusChip>
          </div>
          <div className="credit-total">
            <strong>{formatWon(preview.totalCredit)}</strong>
            <span>입력 조건 기준 · 산출세액 한도 내</span>
          </div>
          <div className="credit-lines">
            <div className="credit-line">
              <div>
                <span>연금계좌 세액공제</span>
                <small>
                  대상 {formatWon(pensionLine.eligibleBase)} × {pensionLine.ratePercent}%
                </small>
              </div>
              <strong>{formatWon(pensionLine.credit)}</strong>
            </div>
            <div className="credit-line">
              <div>
                <span>자녀세액공제</span>
                <small>{draft.children}명 기준 정액 공제</small>
              </div>
              <strong>{formatWon(childLine.credit)}</strong>
            </div>
          </div>
          <div className="credit-result-note">
            <ShieldCheck size={15} aria-hidden="true" />
            <p>
              근거: 소득세법 제59조의3(연금계좌세액공제), 제59조의2(자녀세액공제)
              · 계산 규칙 {preview.ruleVersion}
            </p>
          </div>
          <p className="credit-result-disclaimer">{preview.notice}</p>
        </aside>
      </section>

      <section className="opportunity-section">
        <SectionTitle
          eyebrow="SAVING OPPORTUNITIES"
          title="세액을 줄일 수 있는 선택지"
          description="적용 가능한 공제, 증빙 보완, 검토할 제도를 한곳에 정리했습니다. 각 후보에는 공식 법령 근거와 관련 국세청 질의회답을 연결했습니다."
          action={
            payload?.qa ? (
              <StatusChip tone="good" dot>
                질의회답 {payload.qa.documentCount}건 연계
              </StatusChip>
            ) : null
          }
        />
        {error ? (
          <div className="optimizer-error" role="alert">
            <CircleAlert size={18} aria-hidden="true" />
            <span>{error}</span>
          </div>
        ) : null}
        {loading || !payload ? (
          <div className="route-loading">
            <span className="spinner" aria-hidden="true" />
            절세 후보를 불러오는 중
          </div>
        ) : (
          <div className="opportunity-list">
            {payload.opportunities.map((opportunity, index) => (
              <OpportunityCard
                key={opportunity.id}
                opportunity={opportunity}
                index={index}
              />
            ))}
          </div>
        )}
      </section>

      <section className="qa-search-section" aria-labelledby="qa-search-title">
        <SectionTitle
          eyebrow="NTS Q&A SEARCH"
          title="국세청 질의회답 함께 찾기"
          description="국세법령정보시스템의 질의회신을 검색합니다. 질의회답은 특정 사실관계에 대한 해석이므로 그대로 나의 사례에 적용된다고 단정하지 말고, 원문과 관련 법령을 함께 확인하세요."
          action={
            payload?.qa ? (
              <StatusChip tone="info">
                {payload.qa.qaVersion}
              </StatusChip>
            ) : null
          }
        />
        <div className="qa-search-shell">
          <label className="law-search-box">
            <Search size={18} aria-hidden="true" />
            <input
              id="qa-search-title"
              value={qaQuery}
              onChange={(event) => setQaQuery(event.target.value)}
              placeholder="예: 연금계좌 세액공제, 매입세액, 기부금"
              aria-label="국세청 질의회답 검색"
              maxLength={120}
            />
            <span className="law-search-status">
              {qaSearch.loading ? "검색 중…" : "국세법령정보시스템"}
            </span>
          </label>
          <div className="law-search-examples">
            <span>예시</span>
            {["연금계좌 세액공제", "매입세액", "기부금", "감가상각"].map((example) => (
              <button
                key={example}
                type="button"
                onClick={() => setQaQuery(example)}
              >
                {example}
              </button>
            ))}
          </div>
          {qaSearch.error ? (
            <p className="law-search-error" role="alert">{qaSearch.error}</p>
          ) : null}
          {qaSearch.results.length > 0 ? (
            <>
              <div className="law-search-meta">
                <span>
                  <strong>{wonFormatter.format(qaSearch.total)}</strong>건 일치
                </span>
                <span>관련도 순</span>
              </div>
              <div className="qa-result-list">
                {qaSearch.results.map((qa) => (
                  <QaResultCard key={qa.id} qa={qa} />
                ))}
              </div>
            </>
          ) : null}
          {deferredQaQuery.trim().length >= 2 &&
          !qaSearch.loading &&
          !qaSearch.error &&
          qaSearch.results.length === 0 ? (
            <div className="law-search-empty">
              <Search size={20} aria-hidden="true" />
              <strong>일치하는 질의회답이 없어요</strong>
              <p>키워드를 짧게 바꿔 다시 검색해 보세요.</p>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}
