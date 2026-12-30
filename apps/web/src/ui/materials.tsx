import { type ReactNode, useState } from "react";
import { useLocation } from "react-router-dom";
import { CheckCircle2, Circle } from "lucide-react";
import { annualEvidence, businessMaterials, materialPeriod, periodRange, personalMaterials, yearPays, type Material } from "@taxflow/tax-core";
import { type Box, useBox, useUndo } from "../lib/box";
import { day } from "../lib/format";
import { useUpload } from "../lib/upload";

export function materialTitle(m: Material) {
  return m.id === "purchases" ? "쓴 돈 자료" : m.title;
}

interface Wanted { title: string; done: boolean; hint?: string }

function wanted({ mode, business, personal, today }: Box, todo: Material[]): { period: string; list: Wanted[] } {
  if (mode === "personal") {
    const items = personal.items.filter(i => i.source === "hometax" && i.date.startsWith(`${personal.year}-`));
    const done = !!items.length && items.every(i => !i.check);
    const skipped = personal.materialSkips?.[materialPeriod(personal)]?.includes("bundle");
    const { job, gross } = personal.answers;
    const pays = yearPays(personal);
    const onlyFreelance = !gross && (job === "freelancer" || (!job && pays.length > 0)) && pays.every(p => p.kind === "freelance");
    // 받은 자료는 표시하되, 급여 없이 3.3% 소득만 있으면 연말정산 자료를 요청하지 않는다.
    const show = !skipped && !todo.some(m => m.id === "bundle") && (done || (!items.length && !onlyFreelance));
    return { period: `${personal.year}년`, list: show ? [{ title: "연말정산 간소화 PDF", done }] : [] };
  }
  const { period, profile } = business;
  const { start, end } = profile.taxpayer === "general" ? periodRange(period)
    : { start: `${period.year}-01-01`, end: `${period.year}-12-31` };
  const from = profile.openDate > start ? profile.openDate : start;
  const filed = business.vatFilingDates?.[materialPeriod(business)];
  if (from > end || from > today || (filed && filed <= today)) return { period: "", list: [] };
  const rows = business.entries.filter(e => !e.check && e.use !== "personal" && e.date >= from && e.date <= end && e.date <= today);
  const has = (direction: "sale" | "purchase", evidence: "cash_receipt" | "tax_invoice" | "invoice") =>
    rows.some(e => e.direction === direction && annualEvidence(e, business) === evidence && (evidence === "cash_receipt" || e.electronic));
  const card = (registered: boolean) => rows.some(e => e.direction === "purchase" && e.evidence === "card" && !!e.registered === registered);
  const skipped = business.materialSkips?.[materialPeriod(business)] ?? [];
  const list: Wanted[] = [];
  if (!skipped.includes("purchases")) list.push(
    { title: "사업용 신용카드", done: card(true) && !todo.some(m => m.id.startsWith("card-")) },
    { title: "카드사 이용내역", done: card(false), hint: "등록 안 한 카드" },
    { title: "현금영수증 매입", done: has("purchase", "cash_receipt") },
    { title: "세금계산서 매입", done: has("purchase", "tax_invoice") });
  if (!skipped.includes("sales")) list.push(
    { title: "카드 매출", done: rows.some(e => e.direction === "sale" && e.evidence === "card"), hint: "배달앱은 따로" },
    { title: "현금영수증 매출", done: has("sale", "cash_receipt") },
    profile.taxpayer === "exempt" ? { title: "계산서 매출", done: has("sale", "invoice") }
      : { title: "세금계산서 매출", done: has("sale", "tax_invoice") });
  return { period: `${period.year}년 ${day(from)}~${day(end)}`, list };
}

function WantedList({ list }: { list: Wanted[] }) {
  const left = list.filter(item => !item.done);
  return <ul>{[...left, ...list.filter(item => item.done)].map(({ title, done, hint }) => <li key={title} className={done ? "done" : undefined}>
    {done ? <CheckCircle2 size={20} role="img" aria-label="받음" /> : <Circle size={20} aria-hidden />}
    <span>{title}{hint && !done && <small>{hint}</small>}</span>
  </li>)}</ul>;
}

/** 이 기간에 받을 자료를 모두 받았는지. 다 받았으면 받는 방법을 다시 설명하지 않는다. */
export function allReceived(box: Box) {
  const todo = (box.mode === "personal" ? personalMaterials(box.personal, box.today) : businessMaterials(box.business, box.today)).filter(m => m.state !== "done");
  const { list } = wanted(box, todo);
  return !todo.length && list.length > 0 && list.every(item => item.done);
}

export function Materials({ standalone = false }: { standalone?: boolean }) {
  const { box, act } = useBox();
  const { hash } = useLocation();
  const { busy, pick, hometax } = useUpload();
  const undo = useUndo();
  const [saving, setSaving] = useState(false);
  const list = box.mode === "personal" ? personalMaterials(box.personal, box.today) : businessMaterials(box.business, box.today);
  const todo = list.filter(m => m.state !== "done");
  const receive = hometax && wanted(box, todo);
  const skip = async (m: Material) => {
    setSaving(true);
    if (await act("POST", `/api/materials/${encodeURIComponent(m.id)}/skip`)) undo(`${materialTitle(m)} 항목을 뺐어요`);
    setSaving(false);
  };
  if (!todo.length && !receive?.list.length) return null;
  if (receive && allReceived(box)) {
    return <p className="wanted-all"><CheckCircle2 size={20} aria-hidden />{receive.period} · {receive.list.length > 1 ? `자료 ${receive.list.length}가지` : receive.list[0]!.title} 받음</p>;
  }
  return <section className={standalone ? "card materials" : "materials"} aria-label="신고 자료">
    <h2>받을 자료</h2>
    {receive && <div className="wanted"><p className="note">{receive.period}</p>
      {!!receive.list.length && <WantedList list={receive.list} />}</div>}
    {todo.map(m => <details key={m.id} className="more" id={`material-${m.id}`} open={hash === `#material-${m.id}`}>
      <summary>{materialTitle(m)}{m.state === "maybe" && <span className="tag warn">해당하면</span>}</summary>
      <div className="block">
        <p className="note">{m.why}</p><p>{m.how}</p>
        <div className="form-actions">
          <button type="button" className="button weak" disabled={!!busy} onClick={pick}>자료 올리기</button>
          {m.skippable && <button type="button" className="button quiet" disabled={saving || !!busy} onClick={() => void skip(m)}>해당 없음</button>}
        </div>
      </div>
    </details>)}
  </section>;
}

/** 이미 끝난 자료와 계산 근거는 할 일보다 아래에 접어 둔다. */
export function Backing({ reasons, children }: { reasons: string[]; children?: ReactNode }) {
  const { box } = useBox();
  const list = box.mode === "personal" ? personalMaterials(box.personal, box.today) : businessMaterials(box.business, box.today);
  const done = list.filter(m => m.state === "done");
  if (!done.length && !reasons.length) return null;
  return <div className="card backing">
    {reasons.length > 0 && <details className="more"><summary>확인할 계산 근거 {reasons.length}건</summary>
      <ul className="notes">{reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>{children}</details>}
    {done.length > 0 && <details className="more"><summary>준비한 자료 {done.length}개</summary>
      <ul className="notes">{done.map(m => <li key={m.id}>✓ {m.title}</li>)}</ul></details>}
  </div>;
}
