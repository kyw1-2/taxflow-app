import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import clsx from "clsx";
import {
  BellRing,
  BookOpenCheck,
  Calculator,
  ChevronDown,
  CircleHelp,
  ClipboardCheck,
  Command,
  Files,
  FolderKanban,
  LayoutList,
  Menu,
  ReceiptText,
  Search,
  Settings2,
  Sparkles,
  X,
} from "lucide-react";
import type { DocumentKind } from "@taxflow/tax-core";
import { dueLabel } from "../lib/format";
import { UiProvider, useTaxFlow } from "../state";
import { BrandMark, StatusChip } from "./ui";

const UploadModal = lazy(() =>
  import("./UploadModal").then((module) => ({ default: module.UploadModal })),
);
const AssistantDrawer = lazy(() =>
  import("./AssistantDrawer").then((module) => ({
    default: module.AssistantDrawer,
  })),
);
const CommandPalette = lazy(() =>
  import("./CommandPalette").then((module) => ({
    default: module.CommandPalette,
  })),
);

const PAGE_META: Record<string, { title: string; hint: string }> = {
  "/": { title: "신고 준비", hint: "지금 필요한 것만" },
  "/requirements": { title: "할 일", hint: "무엇이 왜 필요한지" },
  "/optimization": { title: "절세 탐색", hint: "공제·증빙·제도 비교" },
  "/evidence": { title: "증빙함", hint: "파일과 처리 상태" },
  "/transactions": { title: "거래 내역", hint: "매출·매입·카드" },
  "/documents": { title: "문서팩", hint: "엑셀 자동 생성" },
  "/updates": { title: "법령·업데이트", hint: "세법 베이스와 월간 릴리스" },
  "/settings": { title: "설정", hint: "로컬 우선 원칙과 데모" },
};

function NavBadge({ children }: { children: ReactNode }) {
  return <span className="nav-badge">{children}</span>;
}

function SidebarContent({
  data,
  onNavigate,
}: {
  data: ReturnType<typeof useTaxFlow>["data"];
  onNavigate?: () => void;
}) {
  const unmet = data.summary.readiness.unmet;
  const docs = data.state.documents.length;
  const txs = data.state.transactions.length;
  const exportsCount = data.state.exports.length;
  return (
    <>
      <div className="sidebar-top">
        <NavLink to="/" className="brand" onClick={onNavigate} aria-label="TaxFlow 홈">
          <BrandMark />
          <span className="brand-word">
            taxflow<span className="brand-dot">.</span>
          </span>
          <span className="brand-locale">KR</span>
        </NavLink>

        <button
          className="workspace-switcher"
          type="button"
          onClick={onNavigate}
          aria-label="현재 작업 공간"
        >
          <span className="workspace-avatar">한</span>
          <span className="workspace-copy">
            <span className="workspace-name">{data.state.business.name}</span>
            <span className="workspace-period">2026년 2기 · 가상 사례</span>
          </span>
          <ChevronDown size={15} aria-hidden="true" />
        </button>
      </div>

      <nav className="sidebar-nav" aria-label="주요 메뉴">
        <p className="nav-section-label">신고 준비</p>
        <NavLink
          to="/"
          end
          onClick={onNavigate}
          className={({ isActive }) => clsx("nav-item", isActive && "active")}
        >
          <ClipboardCheck size={18} aria-hidden="true" />
          <span>신고 준비</span>
          {unmet > 0 ? <NavBadge>{unmet}</NavBadge> : null}
        </NavLink>
        <NavLink
          to="/requirements"
          onClick={onNavigate}
          className={({ isActive }) => clsx("nav-item", isActive && "active")}
        >
          <LayoutList size={18} aria-hidden="true" />
          <span>할 일</span>
          {unmet > 0 ? <NavBadge>{unmet}</NavBadge> : null}
        </NavLink>
        <NavLink
          to="/optimization"
          onClick={onNavigate}
          className={({ isActive }) => clsx("nav-item", isActive && "active")}
        >
          <Calculator size={18} aria-hidden="true" />
          <span>절세 탐색</span>
          <span className="nav-soft-badge">NEW</span>
        </NavLink>
        <NavLink
          to="/evidence"
          onClick={onNavigate}
          className={({ isActive }) => clsx("nav-item", isActive && "active")}
        >
          <FolderKanban size={18} aria-hidden="true" />
          <span>증빙함</span>
          <NavBadge>{docs}</NavBadge>
        </NavLink>
        <NavLink
          to="/transactions"
          onClick={onNavigate}
          className={({ isActive }) => clsx("nav-item", isActive && "active")}
        >
          <ReceiptText size={18} aria-hidden="true" />
          <span>거래 내역</span>
          <NavBadge>{txs}</NavBadge>
        </NavLink>
        <NavLink
          to="/documents"
          onClick={onNavigate}
          className={({ isActive }) => clsx("nav-item", isActive && "active")}
        >
          <Files size={18} aria-hidden="true" />
          <span>문서팩</span>
          {exportsCount > 0 ? <NavBadge>{exportsCount}</NavBadge> : null}
        </NavLink>

        <p className="nav-section-label nav-section-spaced">세법 인텔리전스</p>
        <NavLink
          to="/updates"
          onClick={onNavigate}
          className={({ isActive }) => clsx("nav-item", isActive && "active")}
        >
          <BookOpenCheck size={18} aria-hidden="true" />
          <span>법령·업데이트</span>
          <span className="nav-soft-badge">매월</span>
        </NavLink>
        <NavLink
          to="/settings"
          onClick={onNavigate}
          className={({ isActive }) => clsx("nav-item", isActive && "active")}
        >
          <Settings2 size={18} aria-hidden="true" />
          <span>설정</span>
        </NavLink>
      </nav>

      <div className="sidebar-spacer" />

      <NavLink to="/updates" className="sidebar-law-card" onClick={onNavigate}>
        <span className="law-orbit" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
        <span className="law-card-copy">
          <span className="law-card-label">법령 베이스</span>
          <strong>v{data.catalog.summary.baseVersion}</strong>
          <span>
            {data.catalog.summary.taxTypeCount}개 세목 · {data.catalog.summary.lawCount}개 법률
          </span>
        </span>
        <span className="law-card-arrow" aria-hidden="true">
          →
        </span>
      </NavLink>

      <div className="sidebar-profile">
        <span className="profile-avatar">도</span>
        <span className="profile-copy">
          <strong>{data.state.taxpayer.displayName}</strong>
          <span>대표 · 개인사업자</span>
        </span>
        <StatusChip tone="dark">가상</StatusChip>
      </div>
    </>
  );
}

export function AppShell() {
  const { data } = useTaxFlow();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadKind, setUploadKind] = useState<DocumentKind | undefined>();
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);

  const meta = PAGE_META[location.pathname] ?? {
    title: "TaxFlow",
    hint: "AI 세무신고 준비",
  };

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  const openUpload = useCallback((kind?: DocumentKind) => {
    setUploadKind(kind);
    setUploadOpen(true);
  }, []);
  const openAssistant = useCallback(() => setAssistantOpen(true), []);
  const openCommand = useCallback(() => setCommandOpen(true), []);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandOpen((open) => !open);
      }
      if (event.key === "Escape") {
        setCommandOpen(false);
        setAssistantOpen(false);
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, []);

  const uiValue = useMemo(
    () => ({ openUpload, openAssistant, openCommand }),
    [openUpload, openAssistant, openCommand],
  );

  return (
    <UiProvider value={uiValue}>
      <a className="skip-link" href="#main-content">
        본문으로 건너뛰기
      </a>
      <div className="app-frame">
        <aside className="sidebar" aria-label="사이드바">
          <SidebarContent data={data} />
        </aside>

        {mobileOpen ? (
          <div className="mobile-nav-layer">
            <button
              type="button"
              className="mobile-nav-scrim"
              aria-label="메뉴 닫기"
              onClick={() => setMobileOpen(false)}
            />
            <aside className="mobile-sidebar" aria-label="모바일 메뉴">
              <div className="mobile-sidebar-head">
                <span className="sidebar-mobile-title">메뉴</span>
                <button
                  type="button"
                  className="icon-button icon-button-dark"
                  onClick={() => setMobileOpen(false)}
                  aria-label="메뉴 닫기"
                >
                  <X size={18} />
                </button>
              </div>
              <SidebarContent data={data} onNavigate={() => setMobileOpen(false)} />
            </aside>
          </div>
        ) : null}

        <div className="app-column">
          <header className="topbar">
            <div className="topbar-left">
              <button
                type="button"
                className="icon-button mobile-menu-button"
                onClick={() => setMobileOpen(true)}
                aria-label="메뉴 열기"
              >
                <Menu size={20} />
              </button>
              <div className="topbar-title">
                <span className="topbar-crumb">{data.state.business.name}</span>
                <span className="topbar-slash" aria-hidden="true">
                  /
                </span>
                <strong>{meta.title}</strong>
                <span className="topbar-hint">{meta.hint}</span>
              </div>
            </div>
            <div className="topbar-actions">
              <button
                type="button"
                className="command-trigger"
                onClick={openCommand}
                aria-label="빠른 이동 열기"
              >
                <Search size={16} aria-hidden="true" />
                <span>빠른 이동</span>
                <kbd>
                  <Command size={11} aria-hidden="true" /> K
                </kbd>
              </button>
              <button
                type="button"
                className="topbar-helper"
                onClick={openAssistant}
              >
                <Sparkles size={15} aria-hidden="true" />
                <span>준비 도우미</span>
              </button>
              <div className="deadline-chip" title="가장 가까운 신고 기한">
                <span className={clsx("deadline-dot", data.dueDays < 14 && "urgent")} />
                <span>
                  <small>부가세 기한</small>
                  <strong>{dueLabel(data.dueDays)}</strong>
                </span>
              </div>
              <button
                type="button"
                className="icon-button topbar-icon"
                aria-label="알림"
                onClick={() => setAssistantOpen(true)}
              >
                <BellRing size={18} />
              </button>
              <button
                type="button"
                className="icon-button topbar-icon topbar-help"
                aria-label="도움말"
                onClick={openAssistant}
              >
                <CircleHelp size={18} />
              </button>
            </div>
          </header>

          <main id="main-content" className="app-main" tabIndex={-1}>
            <Outlet />
          </main>
        </div>
      </div>

      {uploadOpen ? (
        <Suspense fallback={null}>
          <UploadModal
            open
            defaultKind={uploadKind}
            onClose={() => setUploadOpen(false)}
          />
        </Suspense>
      ) : null}
      {assistantOpen ? (
        <Suspense fallback={null}>
          <AssistantDrawer open onClose={() => setAssistantOpen(false)} />
        </Suspense>
      ) : null}
      {commandOpen ? (
        <Suspense fallback={null}>
          <CommandPalette
            open
            onClose={() => setCommandOpen(false)}
            onUpload={() => {
              setCommandOpen(false);
              openUpload();
            }}
            onAssistant={() => {
              setCommandOpen(false);
              openAssistant();
            }}
          />
        </Suspense>
      ) : null}
    </UiProvider>
  );
}
