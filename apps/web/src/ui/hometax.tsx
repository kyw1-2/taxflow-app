import { CheckCircle2, Circle, ExternalLink } from "lucide-react";
import { businessMaterials, periodRange, personalMaterials } from "@taxflow/tax-core";
import { useBox } from "../lib/box";
import { day } from "../lib/format";
import { useUpload } from "../lib/upload";

interface Wanted { title: string; done: boolean; hint?: string }

/** 이 기간에 받을 자료. 받은 것은 채운 동그라미로 보인다. */
function useWanted(): { period: string; list: Wanted[] } {
  const { box: { today, mode, business, personal } } = useBox();
  if (mode === "personal") {
    const bundle = personalMaterials(personal, today).find(m => m.id === "bundle");
    const items = personal.items.filter(i => i.source === "hometax" && i.date.startsWith(`${personal.year}-`));
    // 직업을 아직 답하지 않았어도 실제로 들어온 간소화 자료는 표시한다.
    const done = bundle ? bundle.state === "done" : !!items.length && items.every(i => !i.check);
    return { period: `${personal.year}년`, list: [{ title: "연말정산 간소화 PDF", done }] };
  }
  const { period, profile } = business;
  const { start, end } = profile.taxpayer === "general" ? periodRange(period)
    : { start: `${period.year}-01-01`, end: `${period.year}-12-31` };
  const from = profile.openDate > start && profile.openDate <= end ? profile.openDate : start;
  const rows = business.entries.filter(e => !e.check && e.use !== "personal" && e.date >= from && e.date <= end && e.date <= today);
  const has = (direction: "sale" | "purchase", evidence: "cash_receipt" | "tax_invoice") =>
    rows.some(e => e.direction === direction && e.evidence === evidence && (evidence !== "tax_invoice" || e.electronic));
  const card = (registered: boolean) => rows.some(e => e.direction === "purchase" && e.evidence === "card" && !!e.registered === registered);
  const gaps = businessMaterials(business, today).filter(m => m.id.startsWith("card-")).map(m => `${m.id.slice(5)}월`);
  return { period: `${period.year}년 ${day(from)}~${day(end)}`, list: [
    { title: "사업용 신용카드", done: card(true) && !gaps.length, hint: gaps.length ? `${gaps.join("·")} 확인` : undefined },
    { title: "카드사 이용내역", done: card(false), hint: "등록 안 한 카드" },
    { title: "현금영수증 매입", done: has("purchase", "cash_receipt") },
    { title: "현금영수증 매출", done: has("sale", "cash_receipt") },
    { title: "세금계산서 매입", done: has("purchase", "tax_invoice") },
    { title: "세금계산서 매출", done: has("sale", "tax_invoice") },
  ] };
}

function WantedList() {
  const { period, list } = useWanted();
  if (list.length > 1 && list.every(item => item.done)) return <p className="wanted-all"><CheckCircle2 size={20} aria-hidden />{period} 자료 {list.length}가지를 모두 받았어요</p>;
  return <div className="wanted">
    <p className="note">{period}에 받을 자료</p>
    <ul>{list.map(({ title, done, hint }) => <li key={title} className={done ? "done" : undefined}>
      {done ? <CheckCircle2 size={20} role="img" aria-label="받음" /> : <Circle size={20} aria-hidden />}
      <span>{title}{hint && !done && <small>{hint}</small>}</span>
    </li>)}</ul>
  </div>;
}

export function HometaxFolder({ settings = false }: { settings?: boolean }) {
  const { hometax } = useUpload();
  if (!hometax || (!settings && !hometax.problem)) return null;
  const { on, problem, folder, busy, configure } = hometax;
  return <section className={settings ? "card hometax-folder" : "block hometax-folder"}>
    {settings && <h2>홈택스·카드사 파일을 받는 폴더</h2>}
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

export function HometaxButton() {
  const { hometax } = useUpload();
  if (!hometax) return null;
  const { on, busy, configure } = hometax;
  const open = () => {
    window.open("https://hometax.go.kr", "_blank", "noopener,noreferrer");
    void configure(true);
  };
  return <button type="button" className="button weak" disabled={busy} onClick={open}>
    {on ? "홈택스 다시 열기" : "홈택스에서 받기"}<ExternalLink size={18} aria-hidden />
  </button>;
}

/** 내려받은 파일을 기다리는 중인지와, 이 기간에 받을 자료. */
export function HometaxPanel({ list = false }: { list?: boolean }) {
  const { box } = useBox();
  const { hometax } = useUpload();
  if (!hometax) return null;
  const { on, busy, configure, problem } = hometax;
  const file = box.mode === "personal" ? "홈택스 PDF나 카드사 엑셀을" : "홈택스나 카드사에서 엑셀로";
  return <section className={on && !problem ? "hometax on" : "hometax"} aria-label="홈택스 자료">
    {on && !problem ? <div className="hometax-state">
      <p role="status"><strong>{file} 내려받으면 바로 들어와요.</strong> <span>파일은 이 컴퓨터 밖으로 나가지 않아요.</span></p>
      <button type="button" className="button quiet" disabled={busy} onClick={() => void configure(false)}>끄기</button>
    </div> : !problem && <p className="note">
      {file} 내려받으면 바로 들어와요.{/Mac/.test(navigator.platform) && " 처음 한 번은 다운로드 폴더 접근을 허용해 주세요."}
    </p>}
    <HometaxFolder />
    {list && <WantedList />}
  </section>;
}
