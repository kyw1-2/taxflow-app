import { useState } from "react";
import clsx from "clsx";
import {
  CheckCircle2,
  Clock3,
  Download,
  FileSpreadsheet,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import { exportDownloadUrl } from "../api";
import {
  formatDateTime,
  formatFileSize,
} from "../lib/format";
import { useTaxFlow } from "../state";
import {
  InlineSpinner,
  PageHeading,
  SectionTitle,
  StatusChip,
} from "../components/ui";

const SHEETS = [
  { no: "00", name: "표지", detail: "사례·규칙·템플릿 버전과 검토용 경고" },
  { no: "01", name: "입력요약", detail: "확정된 사업자 정보와 사실" },
  { no: "02", name: "증빙목록", detail: "파일 지문·유형·처리 상태" },
  { no: "03", name: "매출명세", detail: "세금계산서·카드매출과 합계" },
  { no: "04", name: "매입명세", detail: "매입세금계산서와 합계" },
  { no: "05", name: "필요경비", detail: "임차·급여·보험·자산 준비 상태" },
  { no: "06", name: "부가세검토", detail: "매출세액·매입세액·차감세액" },
  { no: "07", name: "소득세검토", detail: "소득세 준비 항목과 보류 사유" },
  { no: "08", name: "누락정보", detail: "이유·필요자료·다음 행동" },
  { no: "09", name: "계산근거", detail: "수식·입력·규칙 버전 추적" },
  { no: "10", name: "변경이력", detail: "문서팩 생성 시점의 스냅샷" },
  { no: "11", name: "공제세액계산", detail: "연금계좌·자녀 세액공제와 법령 근거" },
];

export function DocumentsPage() {
  const { data, renderPack } = useTaxFlow();
  const [busy, setBusy] = useState(false);
  const [lastExportId, setLastExportId] = useState<string | null>(null);
  const { readiness } = data.summary;
  const exports = data.state.exports;
  const highlightedId = lastExportId ?? exports[0]?.id ?? null;
  const highlighted = exports.find((item) => item.id === highlightedId);
  const isFinal = readiness.status === "review_ready";

  const createPack = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await renderPack();
      setLastExportId(result.exportId);
      toast.success("문서팩을 만들었어요", {
        description: "아래에서 바로 다운로드할 수 있습니다.",
      });
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "문서팩을 만들지 못했습니다.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page documents-page">
      <PageHeading
        eyebrow="DOCUMENT PACK"
        title="문서팩"
        description="확정된 사실과 버전 고정 템플릿으로 엑셀 문서팩을 만듭니다. AI가 셀이나 수식을 직접 쓰지 않습니다."
        actions={
          highlighted ? (
            <a
              className="btn btn-secondary"
              href={exportDownloadUrl(highlighted.id)}
              download
            >
              <Download size={16} aria-hidden="true" />
              최신 문서팩 다운로드
            </a>
          ) : null
        }
      />

      {highlighted ? (
        <section className="export-ready-banner">
          <span className="export-ready-icon">
            <CheckCircle2 size={21} aria-hidden="true" />
          </span>
          <div className="export-ready-copy">
            <p className="eyebrow">JUST GENERATED</p>
            <h2>문서팩이 준비됐어요</h2>
            <p>
              {highlighted.fileName} · {highlighted.satisfiedCount}/
              {highlighted.totalCount} 항목 확인 ·{" "}
              {highlighted.status === "final" ? "최종 검토용" : "검토용 초안"}
            </p>
          </div>
          <div className="export-ready-actions">
            <a
              className="btn btn-primary"
              href={exportDownloadUrl(highlighted.id)}
              download
            >
              <Download size={16} aria-hidden="true" />
              엑셀 다운로드
            </a>
            <span className="export-hash">
              SHA-256 {highlighted.sha256.slice(0, 14)}…
            </span>
          </div>
        </section>
      ) : null}

      <div className="documents-layout">
        <section className="pack-preview-card">
          <SectionTitle
            eyebrow="WHAT'S INSIDE"
            title="한 번에 만들어지는 12개 시트"
            description="필요한 시트만이 아니라, 왜 이 값이 나왔는지 확인할 수 있는 추적 시트까지 포함합니다."
          />
          <div className="sheet-grid">
            {SHEETS.map((sheet) => (
              <div key={sheet.no} className="sheet-row">
                <span className="sheet-no">{sheet.no}</span>
                <span className="sheet-copy">
                  <strong>{sheet.name}</strong>
                  <span>{sheet.detail}</span>
                </span>
                <FileSpreadsheet size={17} aria-hidden="true" />
              </div>
            ))}
          </div>
          <div className="sheet-footer">
            <span>
              <ShieldCheck size={15} aria-hidden="true" />
              수식·명명 범위·셀 추적 포함
            </span>
            <span>
              템플릿 <code>{data.state.filing.templateVersion}</code>
            </span>
          </div>
        </section>

        <aside className="pack-action-column">
          <section
            className={clsx(
              "pack-action-card",
              isFinal && "is-ready",
              !isFinal && readiness.p0Blockers > 0 && "has-blocker",
            )}
          >
            <div className="pack-action-orb" aria-hidden="true">
              <FileSpreadsheet size={26} />
            </div>
            <p className="eyebrow">GENERATE</p>
            <h2>
              {isFinal
                ? "최종 검토용 문서팩을 만들까요?"
                : readiness.p0Blockers > 0
                  ? "지금은 검토용 초안을 만들 수 있어요"
                  : "검토용 문서팩을 만들까요?"}
            </h2>
            <p className="pack-action-description">
              {isFinal
                ? "모든 필수·권장 항목이 확인됐습니다. 만들어서 세무 검토를 시작하세요."
                : readiness.p0Blockers > 0
                  ? `필수 차단 항목 ${readiness.p0Blockers}개가 남아 있어요. 초안에는 잠정치와 누락 표시가 함께 들어갑니다.`
                  : `추가 자료 ${readiness.unmet}개가 남아 있어요. 지금도 검토용 초안을 만들 수 있습니다.`}
            </p>
            <div className="pack-status-list">
              <div>
                <span>현재 준비</span>
                <strong>
                  {readiness.satisfied} / {readiness.total} · {readiness.progress}%
                </strong>
              </div>
              <div>
                <span>필수 차단</span>
                <strong>{readiness.p0Blockers}개</strong>
              </div>
              <div>
                <span>규칙 버전</span>
                <strong className="pack-version">
                  {data.state.filing.rulepackVersion}
                </strong>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-large btn-block"
              onClick={() => void createPack()}
              disabled={busy}
            >
              {busy ? (
                <InlineSpinner label="문서팩 만드는 중" />
              ) : (
                <>
                  <Sparkles size={18} aria-hidden="true" />
                  {isFinal ? "문서팩 만들기" : "검토용 초안 만들기"}
                </>
              )}
            </button>
            <p className="pack-disclaimer">
              공식 신고서가 아닙니다. 세액 계산·누락 판정은 로컬 규칙 엔진이
              수행하며, 제출 전 세무 검토가 필요합니다.
            </p>
          </section>

          <section className="side-card render-info-card">
            <span className="tip-icon">
              <Clock3 size={18} aria-hidden="true" />
            </span>
            <div>
              <strong>생성은 보통 1초 안에 끝나요</strong>
              <p>
                AI 호출은 생성 경로에 없습니다. 현재 메모리에 있는 확정 스냅샷과
                로컬 템플릿만 사용합니다.
              </p>
            </div>
          </section>
        </aside>
      </div>

      <section className="export-history-card">
        <SectionTitle
          eyebrow="HISTORY"
          title="이전 문서팩"
          description="만든 문서팩은 파일 해시와 함께 이 기기에 보관됩니다."
        />
        {exports.length > 0 ? (
          <div className="table-scroll">
            <table className="ledger-table export-table">
              <thead>
                <tr>
                  <th>파일</th>
                  <th>생성 시각</th>
                  <th>준비 현황</th>
                  <th>상태</th>
                  <th>크기</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {exports.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <strong>{item.fileName}</strong>
                      <span className="table-sub">
                        SHA-256 {item.sha256.slice(0, 14)}…
                      </span>
                    </td>
                    <td className="mono">{formatDateTime(item.createdAt)}</td>
                    <td>
                      {item.satisfiedCount}/{item.totalCount}
                      {item.blockingCount > 0
                        ? ` · 차단 ${item.blockingCount}`
                        : ""}
                    </td>
                    <td>
                      <StatusChip tone={item.status === "final" ? "good" : "info"}>
                        {item.status === "final" ? "최종 검토용" : "검토용 초안"}
                      </StatusChip>
                    </td>
                    <td className="mono">{formatFileSize(item.size)}</td>
                    <td className="num">
                      <a
                        className="btn btn-quiet btn-small"
                        href={exportDownloadUrl(item.id)}
                        download
                      >
                        <Download size={14} aria-hidden="true" />
                        다운로드
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-panel export-empty">
            <span className="empty-icon">
              <FileSpreadsheet size={24} aria-hidden="true" />
            </span>
            <h3>아직 만든 문서팩이 없어요</h3>
            <p>위의 버튼으로 첫 문서팩을 만들어 보세요.</p>
          </div>
        )}
      </section>
    </div>
  );
}
