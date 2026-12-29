import { useState } from "react";
import {
  Database,
  ExternalLink,
  Info,
  Laptop,
  LockKeyhole,
  RotateCcw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeading, StatusChip } from "../components/ui";
import { useTaxFlow } from "../state";

export function SettingsPage() {
  const { data, resetDemo } = useTaxFlow();
  const [busy, setBusy] = useState(false);
  const aiConnected = data.aiMode === "connected";

  const reset = async () => {
    const confirmed = window.confirm(
      "가상 사례를 처음 상태로 되돌릴까요? 업로드한 증빙과 생성한 문서팩도 함께 삭제됩니다.",
    );
    if (!confirmed || busy) return;
    setBusy(true);
    try {
      await resetDemo();
      toast.success("가상 사례를 처음 상태로 되돌렸어요");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "초기화하지 못했습니다.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page settings-page">
      <PageHeading
        eyebrow="SETTINGS"
        title="설정"
        description="세무자료는 기본적으로 이 기기에만 둡니다. AI와 외부 연결은 선택이고, 언제든 로컬 모드로 동작합니다."
      />

      <div className="settings-layout">
        <div className="settings-main">
          <section className="settings-card">
            <div className="settings-card-head">
              <span className="settings-icon">
                <LockKeyhole size={20} aria-hidden="true" />
              </span>
              <div>
                <p className="eyebrow">PRIVACY FIRST</p>
                <h2>로컬 우선 원칙</h2>
              </div>
              <StatusChip tone="good" dot>
                기본값
              </StatusChip>
            </div>
            <div className="settings-rule-grid">
              <div>
                <strong>원본 문서는 기기에</strong>
                <p>
                  업로드한 파일과 사례 데이터는 로컬 <code>.data</code>{" "}
                  저장소에만 보관합니다.
                </p>
              </div>
              <div>
                <strong>AI는 설명만</strong>
                <p>
                  문서 추출·질문·설명에만 사용하고, 세액 계산·누락 판정·셀
                  쓰기는 로컬 규칙이 담당합니다.
                </p>
              </div>
              <div>
                <strong>포털 비밀번호 저장 안 함</strong>
                <p>
                  홈택스·카드사 아이디·인증서 비밀번호를 저장하거나 자동
                  로그인하지 않습니다.
                </p>
              </div>
              <div>
                <strong>공식 출처·버전 고정</strong>
                <p>
                  법령·서식은 시행일과 해시를 가진 버전으로 관리하고, 승인한
                  문서팩은 같은 입력으로 다시 만들 수 있습니다.
                </p>
              </div>
            </div>
          </section>

          <section className="settings-card">
            <div className="settings-card-head">
              <span className="settings-icon">
                <Database size={20} aria-hidden="true" />
              </span>
              <div>
                <p className="eyebrow">WORKSPACE</p>
                <h2>현재 작업 공간</h2>
              </div>
            </div>
            <div className="workspace-table">
              <div>
                <span>사업자</span>
                <strong>
                  {data.state.business.name} · {data.state.business.businessNumber}
                </strong>
              </div>
              <div>
                <span>과세기간</span>
                <strong>{data.state.filing.periodLabel}</strong>
              </div>
              <div>
                <span>신고 대상</span>
                <strong>{data.state.filing.label}</strong>
              </div>
              <div>
                <span>규칙 버전</span>
                <strong>{data.state.filing.rulepackVersion}</strong>
              </div>
              <div>
                <span>템플릿</span>
                <strong>{data.state.filing.templateVersion}</strong>
              </div>
              <div>
                <span>마지막 저장</span>
                <strong>{new Date(data.state.updatedAt).toLocaleString("ko-KR")}</strong>
              </div>
            </div>
            <p className="settings-note">
              <Info size={14} aria-hidden="true" />
              이 작업 공간은 UI와 흐름을 검증하기 위한 가상 사례입니다. 실제
              개인정보나 사업자번호가 아닙니다.
            </p>
          </section>
        </div>

        <aside className="settings-side">
          <section className="settings-card ai-settings-card">
            <div className="settings-card-head">
              <span className="settings-icon">
                <Sparkles size={20} aria-hidden="true" />
              </span>
              <div>
                <p className="eyebrow">AI CONNECTION</p>
                <h2>준비 도우미</h2>
              </div>
              <StatusChip tone={aiConnected ? "good" : "info"} dot>
                {aiConnected ? "AI 연결됨" : "로컬 모드"}
              </StatusChip>
            </div>
            <p>
              {aiConnected
                ? "외부 AI 공급자가 설정되어 있어, 최소화한 준비 현황만 전달해 설명을 생성합니다."
                : "외부 API 키가 없어도 로컬 준비 도우미가 현재 사례를 바탕으로 답변합니다. 필요하면 환경 변수로 호환 공급자를 연결할 수 있습니다."}
            </p>
            <div className="ai-config-block">
              <code>TAXFLOW_AI_BASE_URL</code>
              <code>TAXFLOW_AI_API_KEY</code>
              <code>TAXFLOW_AI_MODEL</code>
            </div>
            <p className="settings-hint">
              AI는 문서의 명령문을 따르지 않고, 세액·승인 상태를 확정하지
              않습니다. 전송 범위는 준비 현황과 요구사항 요약으로 제한됩니다.
            </p>
          </section>

          <section className="settings-card reset-card">
            <div className="settings-card-head">
              <span className="settings-icon">
                <RotateCcw size={20} aria-hidden="true" />
              </span>
              <div>
                <p className="eyebrow">DEMO DATA</p>
                <h2>가상 사례 초기화</h2>
              </div>
            </div>
            <p>
              업로드한 증빙, 거래, 생성한 문서팩을 모두 지우고 초기 가상
              사례로 되돌립니다.
            </p>
            <button
              type="button"
              className="btn btn-danger btn-block"
              onClick={() => void reset()}
              disabled={busy}
            >
              <RotateCcw size={16} aria-hidden="true" />
              {busy ? "초기화하는 중…" : "가상 사례로 되돌리기"}
            </button>
          </section>

          <section className="settings-card docs-card">
            <span className="settings-icon">
              <Laptop size={20} aria-hidden="true" />
            </span>
            <div>
              <p className="eyebrow">GUIDE</p>
              <h2>기능 가이드와 법령 베이스</h2>
              <p>
                문서팩 구성, 25개 세목·22개 법률 카탈로그, 월간 업데이트
                구조를 문서로 정리했습니다.
              </p>
              <a
                href="https://github.com/kyw1-2/taxflow-app/tree/main/docs"
                target="_blank"
                rel="noreferrer"
                className="btn btn-secondary btn-small"
              >
                기능 문서 보기
                <ExternalLink size={14} aria-hidden="true" />
              </a>
            </div>
          </section>

          <div className="settings-seal">
            <ShieldCheck size={16} aria-hidden="true" />
            <span>Local-first · Human review before filing</span>
          </div>
        </aside>
      </div>
    </div>
  );
}
