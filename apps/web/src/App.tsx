import { FileText, FolderOpen, House, PiggyBank, Settings, Layers } from "lucide-react";
import { useEffect,lazy,Suspense } from "react";
import { Link, NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { toast } from "sonner";
import { Segmented } from "./ui/base";
import { type Mode, useBox } from "./lib/box";
import { useUpload } from "./lib/upload";
import { BusinessHome } from "./pages/BusinessHome";
import { FilesPage } from "./pages/FilesPage";
import { FormsPage } from "./pages/FormsPage";
import { LawPage } from "./pages/LawPage";
import { PersonalHome } from "./pages/PersonalHome";
import { SavingsPage } from "./pages/SavingsPage";
import { SettingsPage } from "./pages/SettingsPage";
const WorkflowHub=lazy(()=>import("./pages/workflows/WorkflowHub").then(m=>({default:m.WorkflowHub})));
import { StartPage } from "./pages/StartPage";

const HOME = { to: "/", label: "홈", icon: House };
const FILES = { to: "/files", label: "자료", icon: FolderOpen };
const FORMS = { to: "/forms", label: "신고서", icon: FileText };
const WORKFLOW = {to:"/workflow",label:"작업대",icon:Layers};
const SAVINGS = { to: "/savings", label: "절세", icon: PiggyBank };
// 개인은 절세 목록을 홈에서 바로 본다.
const TABS = { business: [HOME, FILES, SAVINGS, FORMS, WORKFLOW], personal: [HOME, FILES, FORMS, WORKFLOW] };

export function App() {
  const { box, act } = useBox();
  const { dismissManual, busy } = useUpload();
  const { pathname, hash, search } = useLocation();
  useEffect(() => {
    const target = hash && document.getElementById(hash.slice(1));
    if (target) {
      (target.querySelector<HTMLElement>("summary, h2, button") ?? target).focus({ preventScroll: true });
      target.scrollIntoView({ block: "start" });
    } else if (pathname !== "/files" || !document.activeElement?.closest(".filters, .segmented, .chips")) {
      window.scrollTo(0, 0);
      if (pathname === "/files") {
        const show = new URLSearchParams(search).get("show");
        if (show === "docs" || show === "review") document.querySelector<HTMLElement>(".rows button")?.focus();
      }
    }
  }, [pathname, hash, search]);

  const { mode } = box;
  if (!mode) return <StartPage />;
  const tabs = TABS[mode];
  const book = mode === "personal" ? box.personal : box.business;
  const change = (next: Mode) => {
    if (busy) toast("파일을 다 읽은 뒤 장부를 바꿀게요.");
    else dismissManual();
    void act("POST", "/api/mode", { mode: next });
  };
  return (
    <>
      <a className="skip" href="#main">본문으로 가기</a>
      <header className="top">
        <div className="top-in">
          <Link to="/" className="logo" aria-label="TaxFlow 홈"><img src="/favicon.svg" alt="" width={28} height={28} /><span>TaxFlow</span></Link>
          <nav className="tabs" aria-label="메뉴">
            {tabs.map(({ to, label, icon: Icon }) => (
              <NavLink key={to} to={to} end={to === "/"}><Icon size={22} aria-hidden /><span>{label}</span></NavLink>
            ))}
          </nav>
          <Segmented<Mode> label="누구의 세금인가요" value={mode} onChange={change} options={[{ value: "personal", label: "개인" }, { value: "business", label: "사업자" }]} />
          <NavLink to="/settings" className="icon-button" aria-label="설정"><Settings size={22} /></NavLink>
        </div>
      </header>
      {box.shared && !book.demo && <div className="demo-bar"><span>체험 서버 · 개인정보를 가린 예시 파일만 올려 주세요.</span></div>}
      {book.demo && (
        <div className="demo-bar">
          <span>지어낸 예시 자료를 보고 있어요.</span>
          <button type="button" className="text-link" onClick={() => void act("POST", "/api/clear", { mode })}>내 자료로 시작하기</button>
        </div>
      )}
      <main id="main" key={mode}>
        <Routes>
          <Route path="/" element={mode === "personal" ? <PersonalHome /> : <BusinessHome />} />
          <Route path="/files" element={<FilesPage />} />
          <Route path="/savings" element={mode === "personal" ? <Navigate to="/" replace /> : <SavingsPage />} />
          <Route path="/forms/:id?" element={<FormsPage />} />
          <Route path="/workflow/:part?" element={<Suspense fallback={<div className="page"><p role="status">작업대를 여는 중…</p></div>}><WorkflowHub /></Suspense>} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/law" element={<LawPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </>
  );
}
