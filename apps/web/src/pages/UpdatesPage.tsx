import { useDeferredValue, useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  BookOpenCheck,
  CheckCircle2,
  Clock3,
  ExternalLink,
  FileText,
  Globe2,
  Landmark,
  Layers,
  RefreshCw,
  Scale,
  Search,
  ShieldCheck,
} from "lucide-react";
import { searchLawCorpus, type CorpusSearchResult } from "../api";
import { formatDateTime } from "../lib/format";
import { PageHeading, SectionTitle, StatusChip } from "../components/ui";
import { useTaxFlow } from "../state";

const FAMILY_LABELS: Record<string, string> = {
  framework: "기본·절차",
  tax: "세목별 세법",
  incentive: "특례·감면",
  procedure: "절차·책임",
  international: "국제조세",
  local: "지방세",
};

const KIND_LABELS = {
  law: "법률",
  decree: "시행령",
  rule: "시행규칙",
} as const;

const SEARCH_EXAMPLES = [
  "부가가치세법 제30조",
  "카드매출",
  "가산세",
  "중소기업 특례",
  "증여재산",
];

export function UpdatesPage() {
  const { data } = useTaxFlow();
  const { catalog, corpus } = data;
  const summary = catalog.summary;
  const groups = [
    {
      id: "national" as const,
      label: "국세",
      count: summary.nationalTaxCount,
      description: "소득·법인·상속·증여·부가가치세 등",
      icon: Landmark,
    },
    {
      id: "local" as const,
      label: "지방세",
      count: summary.localTaxCount,
      description: "취득세·재산세·자동차세 등",
      icon: Layers,
    },
    {
      id: "customs" as const,
      label: "관세·국제",
      count: summary.customsTaxCount,
      description: "관세와 국제조세 조정",
      icon: Globe2,
    },
  ];
  const lawGroups = Object.entries(
    catalog.laws.reduce<Record<string, typeof catalog.laws>>((acc, law) => {
      acc[law.family] = [...(acc[law.family] ?? []), law];
      return acc;
    }, {}),
  );

  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [search, setSearch] = useState<{
    loading: boolean;
    results: CorpusSearchResult[];
    total: number;
    error: string | null;
  }>({ loading: false, results: [], total: 0, error: null });

  useEffect(() => {
    const normalized = deferredQuery.trim();
    if (normalized.length < 2) {
      setSearch({ loading: false, results: [], total: 0, error: null });
      return;
    }
    let cancelled = false;
    setSearch((current) => ({ ...current, loading: true, error: null }));
    const timer = window.setTimeout(async () => {
      try {
        const response = await searchLawCorpus(normalized, 6);
        if (cancelled) return;
        setSearch({
          loading: false,
          results: response.results,
          total: response.total,
          error: null,
        });
      } catch (error) {
        if (cancelled) return;
        setSearch({
          loading: false,
          results: [],
          total: 0,
          error:
            error instanceof Error
              ? error.message
              : "법령 원문을 검색하지 못했습니다.",
        });
      }
    }, 240);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [deferredQuery]);

  const corpusStats = useMemo(
    () => ({
      lawCount: corpus?.baseLawCount ?? summary.lawCount,
      articleCount: corpus?.articleCount ?? 0,
      documentCount: corpus?.documentCount ?? 0,
    }),
    [corpus, summary.lawCount],
  );
  const synced = Boolean(corpus && corpus.articleCount > 0);
  const activeQuery = deferredQuery.trim();

  return (
    <div className="page updates-page">
      <PageHeading
        eyebrow="LEGAL BASE & MONTHLY RELEASES"
        title="모든 세법을 하나의 엔진 위에."
        description="세목·법률·조문 시행일·국세청 해석례를 같은 스키마로 연결합니다. 규칙은 시행일과 법령 근거를 가지며, 월간 업데이트는 검토와 서명을 거쳐 활성화됩니다."
        actions={
          <div className="base-version-chip">
            <span className="live-dot" aria-hidden="true" />
            법령 코퍼스 <strong>{corpus?.corpusVersion ?? `v${summary.baseVersion}`}</strong>
            <StatusChip tone={synced ? "good" : "warn"}>
              {synced ? "공식 원문 동기화" : "초기 시드"}
            </StatusChip>
          </div>
        }
      />

      <div className="update-hero-grid">
        <section className="legal-hero-card">
          <div className="legal-hero-copy">
            <p className="eyebrow">FOUNDATION, NOT A SILO</p>
            <h2>
              세법마다 다른 프로그램을 만들지 않고,
              <br />
              <em>같은 규칙 커널</em>에 모두 올립니다.
            </h2>
            <p>
              {corpus
                ? `국가법령정보센터에서 법률 ${corpus.baseLawCount}개, 시행령 ${corpus.decreeCount}개, 시행규칙 ${corpus.ruleCount}개를 동기화했습니다. 총 ${corpus.articleCount.toLocaleString("ko-KR")}개 조문을 법령명·시행일·원문 해시와 함께 보관하며, 아래에서 바로 검색할 수 있습니다.`
                : "세목과 법률은 카탈로그로, 판단은 요구사항 정의로, 계산은 버전 고정 규칙으로 분리합니다."}
            </p>
            <div className="legal-hero-points">
              <span>
                <CheckCircle2 size={16} aria-hidden="true" />
                시행일 기반 규칙 선택
              </span>
              <span>
                <CheckCircle2 size={16} aria-hidden="true" />
                법령 근거 → 규칙 역추적
              </span>
              <span>
                <CheckCircle2 size={16} aria-hidden="true" />
                공식 원문 해시 보존
              </span>
            </div>
          </div>
          <div className="rule-code-card" aria-label="규칙 스키마 예시">
            <div className="code-card-head">
              <span>
                <span className="code-dot red" />
                <span className="code-dot amber" />
                <span className="code-dot green" />
              </span>
              <span>TemporalRule · seed</span>
            </div>
            <pre>{`{
  id: "vat.standard-rate",
  taxTypeIds: ["vat"],
  effectiveFrom: "2026-01-01",
  effectiveTo: null,
  priority: 100,
  legalBasis: [{
    lawId: "vat-act",
    article: "제30조"
  }],
  status: "seed"
}`}</pre>
            <div className="code-card-foot">
              <ShieldCheck size={14} aria-hidden="true" />
              원문 동기화됨 · 계산 규칙 검토 전
            </div>
          </div>
        </section>

        <div className="update-metrics">
          <div className="update-metric-card">
            <span className="update-metric-icon">
              <Layers size={18} aria-hidden="true" />
            </span>
            <strong>{summary.taxTypeCount}</strong>
            <span>세목</span>
            <small>국세 {summary.nationalTaxCount} · 지방세 {summary.localTaxCount} · 관세 {summary.customsTaxCount}</small>
          </div>
          <div className="update-metric-card">
            <span className="update-metric-icon">
              <Scale size={18} aria-hidden="true" />
            </span>
            <strong>{corpusStats.lawCount}</strong>
            <span>법률</span>
            <small>기본·세목·특례·절차·지방세</small>
          </div>
          <div className="update-metric-card update-metric-accent">
            <span className="update-metric-icon">
              <FileText size={18} aria-hidden="true" />
            </span>
            <strong>{corpusStats.articleCount.toLocaleString("ko-KR")}</strong>
            <span>공식 원문 조문</span>
            <small>법률·시행령·시행규칙 {corpusStats.documentCount}개 문서</small>
          </div>
          <div className="update-metric-card">
            <span className="update-metric-icon">
              <BookOpenCheck size={18} aria-hidden="true" />
            </span>
            <strong>{summary.pipelineStepCount}</strong>
            <span>단계 파이프라인</span>
            <small>수집 → 영향 분석 → 검토 → 서명 → 시행</small>
          </div>
        </div>
      </div>

      <section className="coverage-section">
        <SectionTitle
          eyebrow="TAX TYPE COVERAGE"
          title={`${summary.taxTypeCount}개 세목이 공통 카탈로그에 있습니다`}
          description="세목·법률 메타데이터와 공식 원문은 동기화됐습니다. 세액 계산과 요구사항 콘텐츠는 세무 검토를 거쳐 ‘검토됨’으로 승격합니다."
          action={
            <StatusChip tone={synced ? "good" : "warn"} dot>
              {synced ? "공식 원문 동기화" : "초기 시드"}
            </StatusChip>
          }
        />
        <div className="tax-group-grid">
          {groups.map((group) => {
            const Icon = group.icon;
            const items = catalog.taxTypes.filter(
              (item) => item.group === group.id,
            );
            return (
              <article key={group.id} className="tax-group-card">
                <header>
                  <span className="tax-group-icon">
                    <Icon size={18} aria-hidden="true" />
                  </span>
                  <div>
                    <h3>{group.label}</h3>
                    <p>{group.description}</p>
                  </div>
                  <strong>{group.count}</strong>
                </header>
                <div className="tax-chip-list">
                  {items.map((item) => (
                    <span
                      key={item.id}
                      className="tax-chip"
                      title={item.description}
                    >
                      <span className="tax-chip-dot" aria-hidden="true" />
                      {item.name}
                    </span>
                  ))}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section className="law-catalog-section">
        <SectionTitle
          eyebrow="LAW CATALOG"
          title="법률도 버전과 출처를 가진 데이터로 관리합니다"
          description="공식 원문은 수집 시점의 스냅샷과 해시로 보존하고, 규칙의 legalBasis가 어느 조문을 근거로 하는지 연결합니다."
        />
        <div className="law-catalog-card">
          {lawGroups.map(([family, laws]) => (
            <div key={family} className="law-family">
              <span className="law-family-label">
                {FAMILY_LABELS[family] ?? family}
                <small>{laws.length}</small>
              </span>
              <div className="law-pill-list">
                {laws.map((law) => (
                  <span key={law.id} className="law-pill" title={law.title}>
                    {law.shortTitle}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="law-search-section" aria-labelledby="law-search-title">
        <SectionTitle
          eyebrow="OFFICIAL LAW SEARCH"
          title="최신 법령 원문을 바로 검색하세요"
          description="공식 국가법령정보센터에서 동기화한 조문을 법령명과 조문으로 검색합니다. 결과에는 시행일·공포정보·원문 스니펫이 함께 표시됩니다."
          action={
            corpus ? (
              <StatusChip tone="good" dot>
                {corpus.documentCount}개 문서 · {corpus.articleCount.toLocaleString("ko-KR")}개 조문
              </StatusChip>
            ) : null
          }
        />
        <div className="law-search-shell">
          <label className="law-search-box">
            <Search size={18} aria-hidden="true" />
            <input
              id="law-search-title"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="예: 부가가치세법 제30조, 카드매출, 가산세"
              aria-label="최신 법령 원문 검색"
              maxLength={120}
            />
            {search.loading ? (
              <span className="law-search-status">검색 중…</span>
            ) : (
              <span className="law-search-status">공식 원문 기준</span>
            )}
          </label>
          <div className="law-search-examples">
            <span>예시</span>
            {SEARCH_EXAMPLES.map((example) => (
              <button
                key={example}
                type="button"
                onClick={() => setQuery(example)}
              >
                {example}
              </button>
            ))}
          </div>
          {search.error ? (
            <p className="law-search-error" role="alert">
              {search.error}
            </p>
          ) : null}
          {activeQuery.length >= 2 && !search.loading && !search.error ? (
            <div className="law-search-meta">
              <span>
                <strong>{search.total.toLocaleString("ko-KR")}</strong>개 조문 일치
              </span>
              <span>관련도 순</span>
            </div>
          ) : null}
          {search.results.length > 0 ? (
            <div className="law-search-results">
              {search.results.map((result) => (
                <article
                  key={`${result.documentId}:${result.key}`}
                  className="law-result-card"
                >
                  <header>
                    <span className="law-result-kind">
                      {KIND_LABELS[result.kind]}
                    </span>
                    <span className="law-result-doc">
                      {result.documentTitle}
                    </span>
                    <span className="law-result-effective">
                      시행 {result.effectiveLabel || "확인 필요"}
                    </span>
                  </header>
                  <h3>{result.heading}</h3>
                  <p>{result.snippet}</p>
                  <footer>
                    <span title="원문 스냅샷 해시">
                      SHA-256 {result.sourceHash.slice(0, 12)}…
                    </span>
                    <span>{result.promulgationLabel}</span>
                  </footer>
                </article>
              ))}
            </div>
          ) : null}
          {activeQuery.length >= 2 &&
          !search.loading &&
          !search.error &&
          search.results.length === 0 ? (
            <div className="law-search-empty">
              <Search size={20} aria-hidden="true" />
              <strong>일치하는 조문이 없어요</strong>
              <p>법령명이나 짧은 키워드로 다시 검색해 보세요. 예: “부가가치세”, “가산세”</p>
            </div>
          ) : null}
          {corpus && corpus.documents.length > 0 ? (
            <details className="corpus-browser">
              <summary>
                동기화된 법령 문서 {corpus.documentCount}개 보기
                <span>
                  {formatDateTime(corpus.syncedAt)} 동기화 · {corpus.corpusVersion}
                </span>
              </summary>
              <div className="corpus-doc-grid">
                {corpus.documents.map((document) => (
                  <div key={document.id} className="corpus-doc">
                    <span className="corpus-doc-kind">
                      {KIND_LABELS[document.kind]}
                    </span>
                    <div>
                      <strong>{document.title}</strong>
                      <span>
                        시행 {document.effectiveLabel || "확인 필요"} · 조문{" "}
                        {document.articleCount}개
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </details>
          ) : null}
        </div>
      </section>

      <section className="pipeline-section">
        <SectionTitle
          eyebrow="MONTHLY RELEASE PIPELINE"
          title="매월, 바뀐 세법이 고객 사례에 닿기까지"
          description="국세청 질의회답은 자동으로 결론이 되지 않습니다. 공식 출처에서 수집하고, 법령과 매핑하고, 영향 규칙과 사례를 분석한 뒤 세무 검토와 서명을 거칩니다."
        />
        <div className="pipeline-grid">
          {catalog.pipeline.map((step) => (
            <article key={step.id} className="pipeline-step">
              <div className="pipeline-step-head">
                <span>{String(step.step).padStart(2, "0")}</span>
                <ArrowRight size={15} aria-hidden="true" />
              </div>
              <h3>{step.title}</h3>
              <p>{step.description}</p>
              <footer>
                <Clock3 size={13} aria-hidden="true" />
                {step.sla}
              </footer>
            </article>
          ))}
        </div>
        <div className="release-calendar">
          {catalog.calendar.map((entry, index) => (
            <div key={entry.title} className="calendar-step">
              <span className="calendar-index">{index + 1}</span>
              <span className="calendar-line" aria-hidden="true" />
              <strong>{entry.day}</strong>
              <h4>{entry.title}</h4>
              <p>{entry.detail}</p>
            </div>
          ))}
        </div>
      </section>

      <div className="update-lower-grid">
        <section className="source-section">
          <SectionTitle
            eyebrow="OFFICIAL SOURCES"
            title="어디서 가져오나"
            description="공식 출처의 원문·게시일·해시를 기록합니다. 법령 원문은 동기화됐고, 나머지 수집원은 연결 설계 단계입니다."
          />
          <div className="source-list">
            {catalog.sources.map((source) => (
              <a
                key={source.id}
                className="source-card"
                href={source.url}
                target="_blank"
                rel="noreferrer"
              >
                <span className="source-icon">
                  <BookOpenCheck size={18} aria-hidden="true" />
                </span>
                <span className="source-copy">
                  <span className="source-publisher">{source.publisher}</span>
                  <strong>{source.name}</strong>
                  <span>{source.scope}</span>
                  <small>
                    {source.cadence} · {source.role}
                  </small>
                </span>
                <ExternalLink size={15} aria-hidden="true" />
              </a>
            ))}
          </div>
        </section>

        <section className="qa-policy-card">
          <span className="qa-policy-icon">
            <Scale size={23} aria-hidden="true" />
          </span>
          <p className="eyebrow">NTS Q&A POLICY</p>
          <h2>국세청 질의회답은<br />‘검토 재료’로 다룹니다.</h2>
          <p>
            질의회답·예규·판례는 사실관계에 따라 결론이 달라질 수 있고, 법령을
            대체하지 않습니다. 수집된 해석례는 조문과 고객 사례에 매핑한 뒤
            세무 검토를 통과한 것만 규칙팩에 반영합니다.
          </p>
          <div className="qa-flow">
            <span>질의·예규</span>
            <ArrowRight size={13} aria-hidden="true" />
            <span>조문 매핑</span>
            <ArrowRight size={13} aria-hidden="true" />
            <span>영향 규칙</span>
            <ArrowRight size={13} aria-hidden="true" />
            <span>세무 검토</span>
            <ArrowRight size={13} aria-hidden="true" />
            <span className="qa-flow-strong">릴리스</span>
          </div>
          <div className="qa-policy-foot">
            <ShieldCheck size={15} aria-hidden="true" />
            자동 수집 · 자동 배포 금지 · 버전 고정 · 승인 후 활성화
          </div>
        </section>
      </div>

      <p className="updates-disclaimer">
        <Scale size={14} aria-hidden="true" />
        공식 법령 원문은 {corpus?.corpusVersion ?? "초기 시드"} 기준으로
        동기화했습니다. 계산 규칙과 국세청 해석례는 별도 세무 검토가 필요하며,
        실제 신고·제출 전에는 권위 있는 원문을 다시 확인해야 합니다.
      </p>
    </div>
  );
}
