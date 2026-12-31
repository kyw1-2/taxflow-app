import { type ReactNode, useState } from "react";
import { useLocation } from "react-router-dom";
import { CheckCircle2, Circle } from "lucide-react";
import { isDeliveryApp, annualEvidence, bundleHint, businessMaterials, businessMaterialScope, lateSales, materialPeriod, personalMaterials, yearPays, type Material } from "@taxflow/tax-core";
import { type Box, useBox, useUndo } from "../lib/box";
import { day } from "../lib/format";
import { useUpload } from "../lib/upload";

export function materialTitle(m: Material) {
  return m.id === "purchases" ? "쓴 돈 자료" : m.title;
}

interface Wanted { title: string; done: boolean; hint?: string; optional?: true }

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
    return { period: `${personal.year}년`, list: show ? [{ title: "연말정산 간소화 PDF", done, hint: bundleHint(personal.year, today) }] : [] };
  }
  const { period, profile } = business;
  const scope = businessMaterialScope(business,today);
  if (!scope || scope.justOpened) return { period: "", list: [] };
  const { from, end, rows } = scope;
  const skipped = business.materialSkips?.[materialPeriod(business)] ?? [];
  const list: Wanted[] = [];
  const buys = rows.filter(e => e.direction === "purchase" && !e.check);
  const card = (registered: boolean) => buys.some(e => e.evidence === "card" && !!e.registered === registered);
  if (!skipped.includes("purchases")) list.push(
    { title: "사업용 신용카드", done: card(true) && !todo.some(m => m.id.startsWith("card-")) },
    { title: "카드사 이용내역", done: card(false), hint: "등록 안 한 카드" },
    { title: "통장 거래내역", done: buys.some(e => e.bank), hint: "월세·급여를 이체했다면", optional: true },
    { title: "현금영수증 매입", done: buys.some(e => annualEvidence(e,business) === "cash_receipt") },
    { title: "세금계산서 매입", done: buys.some(e => annualEvidence(e,business) === "tax_invoice" && e.electronic) });
  if (!skipped.includes("sales")) {
    const sales = rows.filter(e => e.direction === "sale");
    const invoice = profile.taxpayer === "exempt" ? "invoice" : "tax_invoice";
    // 계산서만 발급하거나 확인 중이면 카드·현금영수증을 재촉하지 않는다.
    // 앱 카드나 만나서 결제만으로 가게 단말기 자료까지 받았다고 하지 않는다.
    const received = sales.filter(e => !e.check);
    const storeCard = (e: typeof sales[number]) => annualEvidence(e,business) === "card" && !e.sales?.agency && !isDeliveryApp(e.sales);
    const receipt = (e: typeof sales[number]) => annualEvidence(e,business).startsWith("cash_receipt");
    const terminal = received.some(storeCard);
    const cash = received.some(receipt);
    const billed = received.some(e => annualEvidence(e,business) === invoice);
    const app = received.some(e => e.sales?.agency && e.sales.source !== "홈택스");
    const suggest = !sales.length || received.some(e => !annualEvidence(e,business).endsWith("invoice"));
    if (terminal || (suggest && !sales.some(storeCard))) list.push({ title: "카드 매출", done: terminal, hint: "배달앱은 따로" });
    if (cash || (suggest && !sales.some(receipt))) list.push({ title: "현금영수증 매출", done: cash });
    if (billed || (!sales.length && profile.taxpayer !== "simplified")) {
      list.push({ title: invoice === "invoice" ? "계산서 매출" : "세금계산서 매출", done: billed });
    }
    if (app && !todo.some(m => m.id === "apps")) list.push({ title: "앱 결제 매출", done: true });
  }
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
  return !todo.length && list.length > 0 && list.every(item => item.done || item.optional);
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
  const late = box.mode === "business" ? lateSales(box.business, box.today) : null;
  if (!todo.length && !receive?.list.length) return late && <p>{late}</p>;
  if (receive && allReceived(box)) {
    const got = receive.list.filter(item => item.done);
    return <><p className="wanted-all"><CheckCircle2 size={20} aria-hidden />{receive.period} · {got.length === 1 ? got[0]!.title : `자료 ${got.length}가지`} 받음</p>{late && <p>{late}</p>}</>;
  }
  return <section className={standalone ? "card materials" : "materials"} aria-label="신고 자료">
    <h2>받을 자료</h2>
    {late && <p>{late}</p>}
    {receive?.period && <div className="wanted"><p className="note">{receive.period}{box.mode === "business" && receive.list.some(m => !m.done) && " · 해당하는 것만 받으세요"}</p>
      {!!receive.list.length && <WantedList list={receive.list} />}</div>}
    {todo.map(m => <details key={m.id} className="more" id={`material-${m.id}`} open={hash === `#material-${m.id}`}>
      <summary>{materialTitle(m)}{m.state === "maybe" && <span className="tag warn">해당하면</span>}</summary>
      <div className="block">
        <p className="note">{m.why}</p>
        {m.how.includes("\n") ? <ul className="places">{m.how.split("\n").map(line => <li key={line}>{line}</li>)}</ul> : <p>{m.how}</p>}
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
