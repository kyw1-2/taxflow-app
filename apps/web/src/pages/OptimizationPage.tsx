import { useDeferredValue, useEffect, useMemo, useState } from "react";
import type { Dispatch, ReactNode, SetStateAction } from "react";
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
  calculateTaxTreatments,
  TAX_YEAR_RULES,
  type PlanningInputs,
  type TreatmentLine,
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
  taxYear: 2026,
  pensionSavings: 0,
  retirementPension: 0,
  incomeBand: "over45",
  youth: false,
  birthOrder: "none",
  children: 0,
  treatments: {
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
  },
};

type QaRef = NonNullable<OptimizationPayload["treatments"]["lines"][number]["qa"]>;

function TreatmentFactCheck({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="treatment-check">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{children}</span>
    </label>
  );
}

function TreatmentAmount({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="treatment-amount">
      <span>{label}</span>
      <span className="money-input">
        <input
          type="number"
          min={0}
          max={100_000_000}
          step={100_000}
          value={value === 0 ? "" : value}
          placeholder="0"
          aria-label={label}
          onChange={(event) =>
            onChange(
              Math.max(0, Math.min(100_000_000, Number(event.target.value) || 0)),
            )
          }
        />
        <span>원</span>
      </span>
    </label>
  );
}

function TreatmentEditor({
  line,
  qa,
  draft,
  setDraft,
}: {
  line: TreatmentLine;
  qa: QaRef | null | undefined;
  draft: PlanningInputs;
  setDraft: Dispatch<SetStateAction<PlanningInputs>>;
}) {
  const statusLabel =
    line.status === "applied"
      ? "적용됨"
      : line.status === "needs_review"
        ? "조건 확인 필요"
        : "상황 미적용";
  const tone =
    line.status === "applied" ? "good" : line.status === "needs_review" ? "warn" : "neutral";
  const setTreatment = (
    id: TreatmentLine["id"],
    updater: (current: any) => any,
  ) => {
    setDraft((current) => ({
      ...current,
      treatments: {
        ...current.treatments,
        [id === "business-gift"
          ? "businessGift"
          : id === "buyer-invoice"
            ? "buyerInvoice"
            : "vehicleCarryforward"]: updater(
          id === "business-gift"
            ? current.treatments.businessGift
            : id === "buyer-invoice"
              ? current.treatments.buyerInvoice
              : current.treatments.vehicleCarryforward,
        ),
      },
    }));
  };

  return (
    <article className={clsx("treatment-card", `treatment-${line.status}`)}>
      <header className="treatment-head">
        <div>
          <div className="opportunity-meta-line">
            <span>{line.taxType === "VAT" ? "부가가치세" : "종합소득세"}</span>
            <StatusChip tone={tone} dot>{statusLabel}</StatusChip>
          </div>
          <h3>{line.title}</h3>
        </div>
        <label className="treatment-enable">
          <input
            type="checkbox"
            checked={line.enabled}
            onChange={(event) => {
              const enabled = event.target.checked;
              setTreatment(line.id, (current: any) => ({ ...current, enabled }));
            }}
          />
          <span>이 상황 적용</span>
        </label>
      </header>
      <div className="treatment-body">
        {line.id === "business-gift" ? (
          <>
            <TreatmentAmount
              label="사업상 증여 재화의 시가"
              value={draft.treatments.businessGift.marketValue}
              onChange={(marketValue) =>
                setTreatment("business-gift", (current) => ({
                  ...current,
                  marketValue,
                }))
              }
            />
            <TreatmentFactCheck
              checked={draft.treatments.businessGift.deemedSupply}
              onChange={(deemedSupply) =>
                setTreatment("business-gift", (current) => ({
                  ...current,
                  deemedSupply,
                }))
              }
            >
              부가가치세법 제10조 제4항·제5항의 ‘재화의 공급으로 보는 경우’에 해당
            </TreatmentFactCheck>
            <TreatmentFactCheck
              checked={draft.treatments.businessGift.inputVatDeducted}
              onChange={(inputVatDeducted) =>
                setTreatment("business-gift", (current) => ({
                  ...current,
                  inputVatDeducted,
                }))
              }
            >
              이 재화의 매입세액을 당초 공제받았음
            </TreatmentFactCheck>
          </>
        ) : null}
        {line.id === "buyer-invoice" ? (
          <>
            <TreatmentAmount
              label="매입자발행세금계산서 공급가액"
              value={draft.treatments.buyerInvoice.supplyAmount}
              onChange={(supplyAmount) =>
                setTreatment("buyer-invoice", (current) => ({
                  ...current,
                  supplyAmount,
                }))
              }
            />
            <TreatmentFactCheck
              checked={draft.treatments.buyerInvoice.invoiceObtained}
              onChange={(invoiceObtained) =>
                setTreatment("buyer-invoice", (current) => ({
                  ...current,
                  invoiceObtained,
                }))
              }
            >
              거래사실 확인 후 매입자발행세금계산서를 실제 발급받았음
            </TreatmentFactCheck>
            <TreatmentFactCheck
              checked={draft.treatments.buyerInvoice.withinWindow}
              onChange={(withinWindow) =>
                setTreatment("buyer-invoice", (current) => ({
                  ...current,
                  withinWindow,
                }))
              }
            >
              공급시기가 속하는 과세기간 종료일부터 1년 이내에 신청
            </TreatmentFactCheck>
          </>
        ) : null}
        {line.id === "vehicle-carryforward" ? (
          <>
            <TreatmentAmount
              label="직전 과세기간까지의 감가상각비 이월액"
              value={draft.treatments.vehicleCarryforward.carryforwardAmount}
              onChange={(carryforwardAmount) =>
                setTreatment("vehicle-carryforward", (current) => ({
                  ...current,
                  carryforwardAmount,
                }))
              }
            />
            <TreatmentFactCheck
              checked={draft.treatments.vehicleCarryforward.stillBusinessUse}
              onChange={(stillBusinessUse) =>
                setTreatment("vehicle-carryforward", (current) => ({
                  ...current,
                  stillBusinessUse,
                }))
              }
            >
              당해연도에도 시행령 제78조의3 제4항 제2호 가목의 업무용승용차에 해당
            </TreatmentFactCheck>
            <TreatmentFactCheck
              checked={draft.treatments.vehicleCarryforward.specialInsurance}
              onChange={(specialInsurance) =>
                setTreatment("vehicle-carryforward", (current) => ({
                  ...current,
                  specialInsurance,
                }))
              }
            >
              업무전용자동차보험에 가입
            </TreatmentFactCheck>
          </>
        ) : null}
        <div className="treatment-result">
          <span>세액·소득금액 영향</span>
          <strong>{line.effectLabel}</strong>
          <p>{line.explanation}</p>
        </div>
        {line.status === "applied" ? (
          <div className="treatment-applied-note">
            <CheckCircle2 size={14} aria-hidden="true" />
            계산에 반영됨 · 부가세 조정 {line.vatDelta > 0 ? "+" : ""}
            {formatWon(line.vatDelta)}
            {line.carryforwardReconfirmed > 0
              ? ` · 재이월 ${formatWon(line.carryforwardReconfirmed)}`
              : ""}
          </div>
        ) : null}
        {qa ? (
          <details className="opportunity-qa treatment-qa">
            <summary>
              <span>
                <FileText size={14} aria-hidden="true" />
                근거 질의회신 {qa.docNo} · {qa.registeredAt}
              </span>
              <span>펼쳐보기</span>
            </summary>
            <div className="opp-qa-list">
              <a href={qa.sourceUrl} target="_blank" rel="noreferrer" className="opp-qa-item">
                <span className="opp-qa-title">{qa.title}</span>
                <span className="opp-qa-summary">{qa.summary}</span>
                <span className="opp-qa-link">
                  국세법령정보시스템에서 보기
                  <ExternalLink size={12} aria-hidden="true" />
                </span>
              </a>
            </div>
          </details>
        ) : null}
        <div className="opportunity-caution">
          <Info size={14} aria-hidden="true" />
          <span>{line.caution}</span>
        </div>
      </div>
    </article>
  );
}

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
  const treatmentPreview = useMemo(
    () =>
      calculateTaxTreatments(
        draft.treatments,
        draft.taxYear,
        data.summary.vat.netVat,
      ),
    [draft.treatments, draft.taxYear, data.summary.vat.netVat],
  );
  const treatmentQaMap = useMemo(
    () =>
      new Map(
        (payload?.treatments.lines ?? []).map((line) => [line.id, line.qa]),
      ),
    [payload],
  );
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

      <div className="year-rule-grid" aria-label="귀속연도별 적용 규칙">
        {([2026, 2027] as const).map((year) => {
          const rule = TAX_YEAR_RULES[year];
          const active = draft.taxYear === year;
          return (
            <button
              key={year}
              type="button"
              className={clsx("year-rule-card", active && "active")}
              onClick={() =>
                setDraft((current) => ({ ...current, taxYear: year }))
              }
            >
              <span className="year-rule-head">
                <strong>{year}년 귀속</strong>
                <StatusChip tone={active ? "good" : "neutral"} dot={active}>
                  {active ? "적용 중" : "선택"}
                </StatusChip>
              </span>
              <span className="year-rule-version">
                소득세법 {rule.incomeTax.effectiveLabel} 시행본
              </span>
              <span className="year-rule-points">
                <span>자녀 {rule.childCredit.eligibleAge}세 이상</span>
                <span>
                  출산·입양 공제 {rule.childCredit.birthAdoptionCredit ? "유지" : "삭제"}
                </span>
                <span>
                  연금계좌 {rule.pensionCredit.baseRatePercent}% / 저소득 {rule.pensionCredit.lowIncomeRatePercent}%
                </span>
                <span>
                  청년 퇴직연금 {rule.pensionCredit.youthRetirementRatePercent === null ? "특례 없음" : "15% 신설*"}
                </span>
              </span>
              <small>
                공식 버전 검증 {rule.incomeTax.verifiedAt}
                {year === 2027 ? " · * 대통령령상 청년 범위 미확인" : ""}
              </small>
            </button>
          );
        })}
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
                <label>{preview.ruleSummary.childEligibleAge}세 이상 기본공제대상 자녀·손자녀 수</label>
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
            {draft.taxYear === 2026 ? (
              <div className="credit-field credit-field-wide">
                <div className="credit-field-head">
                  <label>해당 과세기간 출산·입양 신고 자녀 순위</label>
                  <span className="field-year-tag">2026년 시행본 · 8세 미만 신생아 포함 별도 공제</span>
                </div>
                <div className="birth-order-toggle" role="group" aria-label="출산·입양 신고 자녀 순위">
                  {([
                    ["none", "없음"],
                    ["first", "첫째 30만원"],
                    ["second", "둘째 50만원"],
                    ["third", "셋째 이상 70만원"],
                  ] as const).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      className={clsx(draft.birthOrder === value && "active")}
                      onClick={() =>
                        setDraft((current) => ({ ...current, birthOrder: value }))
                      }
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <p>2026년 시행본 제59조의2 제3항에 따른 출산·입양 세액공제입니다. 2027년 시행본에서는 삭제됩니다.</p>
              </div>
            ) : (
              <div className="credit-field credit-field-wide">
                <div className="credit-field-head">
                  <label>2027년 청년 퇴직연금 15% 가정</label>
                  <span className="field-year-tag is-warn">시행령 확인 전</span>
                </div>
                <label className="youth-check">
                  <input
                    type="checkbox"
                    checked={draft.youth}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, youth: event.target.checked }))
                    }
                  />
                  <span>
                    대통령령으로 정하는 청년 요건을 충족한다고 가정합니다. 청년 범위를 정하는 시행령은 2026-12-29 기준 공식 확인되지 않아 검토용 가정으로만 반영합니다.
                  </span>
                </label>
                <p>2027년 시행본에서 출산·입양 세액공제는 삭제되었고, 자녀세액공제 대상 연령은 13세 이상으로 변경되었습니다.</p>
              </div>
            )}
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
                  대상 {formatWon(pensionLine.eligibleBase)} × {pensionLine.rateLabel}
                </small>
              </div>
              <strong>{formatWon(pensionLine.credit)}</strong>
            </div>
            <div className="credit-line">
              <div>
                <span>자녀세액공제</span>
                <small>
                  {preview.ruleSummary.childEligibleAge}세 이상 {draft.children}명
                  {preview.ruleSummary.birthAdoptionCredit && draft.birthOrder !== "none"
                    ? ` + 출산·입양 ${draft.birthOrder === "first" ? "첫째" : draft.birthOrder === "second" ? "둘째" : "셋째 이상"}`
                    : ""}
                </small>
              </div>
              <strong>{formatWon(childLine.credit)}</strong>
            </div>
          </div>
          <div className="credit-result-note">
            <ShieldCheck size={15} aria-hidden="true" />
            <p>
              근거: 소득세법 제59조의3(연금계좌세액공제), 제59조의2(자녀세액공제)
              · {preview.taxYear}년 귀속 {preview.ruleSummary.incomeTaxEffectiveLabel} 시행본
              · 계산 규칙 {preview.ruleVersion}
            </p>
          </div>
          <p className="credit-result-disclaimer">{preview.notice}</p>
        </aside>
      </section>

      <section className="treatment-section" aria-labelledby="treatment-title">
        <SectionTitle
          eyebrow="Q&A-DRIVEN TREATMENTS"
          title="질의회신이 세액에 반영되는 상황별 처리"
          description="공식 질의회신 중 사실관계와 세액 효과가 명확한 3건만 계산 어댑터로 연결했습니다. 조건을 충족하면 부가세·소득금액 조정에 반영되고, 조건이 불충분하면 계산하지 않고 ‘조건 확인 필요’로 표시합니다."
          action={
            <StatusChip
              tone={treatmentPreview.lines.some((line) => line.status === "applied") ? "good" : "neutral"}
              dot
            >
              부가세 조정 {formatWon(treatmentPreview.adjustedNetVat - treatmentPreview.baseNetVat)}
            </StatusChip>
          }
        />
        <div className="treatment-grid">
          {treatmentPreview.lines.map((line) => (
            <TreatmentEditor
              key={line.id}
              line={line}
              qa={treatmentQaMap.get(line.id)}
              draft={draft}
              setDraft={setDraft}
            />
          ))}
        </div>
        <div className="treatment-summary-bar">
          <div className="treatment-summary-main">
            <span>기준 부가세</span>
            <strong>{formatWon(treatmentPreview.baseNetVat)}</strong>
            <span>+ 매출세액</span>
            <strong>{formatWon(treatmentPreview.extraOutputVat)}</strong>
            <span>− 매입세액</span>
            <strong>{formatWon(treatmentPreview.extraInputVat)}</strong>
            <span>= 조정 후 예상 납부세액</span>
            <strong className="treatment-summary-total">
              {formatWon(treatmentPreview.adjustedNetVat)}
            </strong>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void save()}
            disabled={saving || loading}
          >
            {saving ? <InlineSpinner label="저장 중" /> : "처리 상황 저장하고 세액 갱신"}
          </button>
        </div>
        <p className="treatment-footnote">
          {treatmentPreview.incomeTaxNote} 질의회신은 회신 당시 사실관계에 대한 해석이므로, 실제 적용 전 원문과 관련 법령을 함께 확인해야 합니다.
        </p>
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
