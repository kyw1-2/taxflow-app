import { ExternalLink } from "lucide-react";
import { businessMaterials, periodRange, personalMaterials } from "@taxflow/tax-core";
import { useBox } from "../lib/box";
import { day } from "../lib/format";
import { useUpload } from "../lib/upload";

function Received({ done }: { done: boolean }) {
  return done ? <strong> ✓ 받음</strong> : null;
}

function DownloadList() {
  const { box: { today, mode, business, personal } } = useBox();
  if (mode === "personal") {
    const bundle = personalMaterials(personal, today).find(m => m.id === "bundle");
    const items = personal.items.filter(i => i.source === "hometax" && i.date.startsWith(`${personal.year}-`));
    // 직업을 아직 답하지 않았어도 실제로 들어온 간소화 자료는 표시한다.
    const done = bundle ? bundle.state === "done" : !!items.length && items.every(i => !i.check);
    return <p>{personal.year}년 연말정산 간소화 PDF<Received done={done} /></p>;
  }
  const { period, profile } = business;
  const { start, end } = profile.taxpayer === "general" ? periodRange(period)
    : { start: `${period.year}-01-01`, end: `${period.year}-12-31` };
  const from = profile.openDate > start && profile.openDate <= end ? profile.openDate : start;
  const materials = businessMaterials(business, today);
  const rows = business.entries.filter(e => !e.check && e.use !== "personal" && e.date >= from && e.date <= end && e.date <= today);
  // '판 돈 자료' 하나로 매출 두 종류를 모두 받았다고 표시하지 않는다.
  const has = (direction: "sale" | "purchase", evidence: "cash_receipt" | "tax_invoice") =>
    rows.some(e => e.direction === direction && e.evidence === evidence && (evidence !== "tax_invoice" || e.electronic));
  const cards = materials.some(m => m.id === "cards" && m.state === "done");
  const gaps = materials.filter(m => m.id.startsWith("card-")).map(m => `${m.id.slice(5)}월`);
  return <div>
    <p>{period.year}년 {day(from)}~{day(end)}</p>
    <ul>
      <li>사업용 신용카드 사용내역<Received done={cards && !gaps.length} />{gaps.length > 0 && ` · ${gaps.join(", ")} 확인`}</li>
      <li>홈택스에 등록하지 않은 카드는 카드사 이용내역</li>
      <li>현금영수증 매입<Received done={has("purchase", "cash_receipt")} /> · 매출<Received done={has("sale", "cash_receipt")} /></li>
      <li>전자세금계산서 목록: 매입<Received done={has("purchase", "tax_invoice")} /> · 매출<Received done={has("sale", "tax_invoice")} /></li>
    </ul>
  </div>;
}

export function HometaxFolder({ settings = false }: { settings?: boolean }) {
  const { hometax } = useUpload();
  if (!hometax || (!settings && !hometax.problem)) return null;
  const { on, problem, folder, busy, configure } = hometax;
  return <section className="block hometax-folder">
    {settings && <h2>홈택스에서 받기</h2>}
    {problem && <p role="alert">{problem}</p>}
    <form className="inline-form" onSubmit={event => {
      event.preventDefault();
      const path = String(new FormData(event.currentTarget).get("folder")).trim();
      if (path) void configure(on || !!problem, path);
    }}>
      <label className="field"><span>브라우저 다운로드 폴더</span>
        <input key={folder} name="folder" defaultValue={folder} autoComplete="off" required maxLength={1000} />
      </label>
      <button className="button quiet" disabled={busy} type="submit">{problem ? "다시 받기" : "폴더 바꾸기"}</button>
    </form>
  </section>;
}

export function HometaxImport() {
  const { box } = useBox();
  const { hometax } = useUpload();
  if (!hometax) return null;
  const { on, busy, configure, problem } = hometax;
  const open = () => {
    window.open("https://hometax.go.kr", "_blank", "noopener,noreferrer");
    void configure(true);
  };
  return <section className="block hometax" aria-label="홈택스 자료">
    {on && !problem && <strong role="status">홈택스{box.mode === "personal" ? " PDF나 카드사 엑셀을" : "나 카드사에서 엑셀로"} 내려받으면 여기에 바로 들어와요.</strong>}
    <div className="form-actions">
      <button type="button" className="button quiet" disabled={busy} onClick={open}>
        {on ? "홈택스 다시 열기" : "홈택스에서 받기"}<ExternalLink size={18} aria-hidden />
      </button>
      {on && <button type="button" className="button quiet" disabled={busy} onClick={() => void configure(false)}>끄기</button>}
    </div>
    <HometaxFolder />
    <DownloadList />
    <div className="note">
      {!on && /Mac/.test(navigator.platform) && <p>처음엔 터미널의 다운로드 폴더 접근을 허용해 주세요.</p>}
      <p>내려받은 파일은 이 컴퓨터 밖으로 나가지 않아요.</p>
    </div>
  </section>;
}
