import { type FormEvent, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, CircleAlert, Plus, Search, Trash2 } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import clsx from "clsx";
import { toast } from "sonner";
import { vatPeriod, type DeductCategory, type DeductItem, type Doc, type Entry, type Pay,
  ACCOUNTS, DEDUCT_CATEGORIES, DEDUCT_LABEL, DOC_LABEL, EVIDENCE_LABEL, EXPENSE_ACCOUNTS, asksPay, isWage, itemLabel, itemStatus, otherCost, sellsExempt, servesOf, unconfirmedCulture, vatCredits, vatEntryStatuses,
  giftDecision, GIFT_SOURCE, RENTAL_CASE, CARD_OVERLAP_CHECK, RECEIPT_OVERLAP_CHECK, RECEIPT_CARD_CHECK,
  isIncluded, isSaleOverlap, needsCheck, SALES_INCLUDED, isDeliveryApp, annualRange, josa, periodOf,
} from "@taxflow/tax-core";
import { useUpload } from "../lib/upload";
import { useBox, useUndo } from "../lib/box";
import { entryFinder } from "../lib/find-entry";
import { comma, day, monthOf, toNumber, won } from "../lib/format";
import { homeCashMonths, inHomeCash } from "../lib/sales";
import { Field, MoneyForm, Segmented, Sheet, WonInput } from "../ui/base";
import { HometaxButton, HometaxPanel } from "../ui/hometax";
import { ACCOUNT_LOOK, deductLook, fileLook, PAY_LOOK, PERSONAL_USE, Tile } from "../ui/tile";
import { FileCorrection } from "../ui/review";
import { UploadButton, UploadReportCard } from "../ui/upload";

const PREVIEW = new Set(["jpg", "jpeg", "png", "webp", "gif", "bmp", "heic", "pdf"]);

const toAccount = (label: string) => `${label}${josa(label, "으로")} 바꿨어요`;

/** 묻지 않고 바로 지우고, 잘못 눌렀으면 되돌린다. */
function useDelete(onClose: () => void) {
  const { act } = useBox();
  const undo = useUndo();
  return async (url: string, label: string) => {
    onClose();
    if (!await act("DELETE", url)) return;
    undo(`${label} 지웠어요`);
  };
}

/** 올린 원본. 예시 자료와 표 파일은 그림이 없다. */
function Original({ docs }: { docs: Doc[] }) {
  return <>{docs.filter(item => item.size > 0).map(doc => {
    const url = `/api/documents/${doc.id}/file`;
    return <div key={doc.id}>
      <a className="text-link" href={url+"?original=1"} target="_blank" rel="noreferrer">원본 · {doc.name}</a>
      {doc.previewId&&<> · <a className="text-link" href={url} target="_blank" rel="noreferrer">미리보기</a></>}
      {PREVIEW.has(doc.ext) && <figure className="original">
        {doc.ext === "pdf" ? <iframe src={url} title={doc.previewId?doc.name+" 미리보기":doc.name} /> : <ZoomImage url={url} name={doc.previewId?doc.name+" 미리보기":doc.name} />}
      </figure>}
    </div>;
  })}</>;
}

function ZoomImage({ url, name }: { url: string; name: string }) {
  const zoom = useRef<HTMLDialogElement>(null);
  return <>
    <button type="button" aria-label={`${name} 크게 보기`} onClick={() => zoom.current?.showModal()}><img src={url} alt={`${name} 원본`} /></button>
    <dialog className="zoom" ref={zoom} aria-label="원본 확대" onCancel={e => e.stopPropagation()}>
      <button type="button" className="button quiet" onClick={() => zoom.current?.close()}>확대 닫기</button>
      <img src={url} alt={name} onClick={() => zoom.current?.close()} />
    </dialog>
  </>;
}

type ReviewRow = Entry | Pay | DeductItem;
const needsReview = (row: ReviewRow) => needsCheck(row) || ("use" in row && row.use === "ask");
const manualOnly = (entry: Entry) => entry.manual && !entry.docIds.length;
const onDelivery = (e: Entry) => isDeliveryApp(e.sales) && !e.sales?.agency && e.evidence === "card";
function saleMethod(e: Entry) {
  if (onDelivery(e)) return "만나서 결제 · 카드";
  if (e.sales?.source === "홈택스" && e.sales.agency) return "판매대행";
  return EVIDENCE_LABEL[e.evidence];
}

function overlapNote(e: Entry) {
  if (manualOnly(e)) {
    const kind = e.evidence === "card" ? "카드 " : e.evidence.startsWith("cash_receipt") ? "현금영수증 " : "";
    return `올린 ${kind}매출 중 같은 달 거래와 겹칠 수 있어요. 직접 적은 ${won(e.total)}은 계산에서 뺐어요.`;
  }
  if (onDelivery(e)) return `만나서 카드로 받은 ${won(e.total)}은 아직 뺐어요. 가게 단말기로 받았다면 카드 매출에 있는지 확인하세요.`;
  return `${saleMethod(e)} ${won(e.total)}은 같은 달 매출과 겹칠 수 있어 계산에서 뺐어요.`;
}

/** 처음 누른 행부터 한 바퀴. 저장 후 서버가 함께 정리한 행도 건너뛴다. */
function useReviews(rows: ReviewRow[], docs: Doc[]) {
  const [order, setOrder] = useState<{ ids: string[]; originalsFirst: boolean } | null>(null);
  const start = useCallback((row: ReviewRow) => {
    const index = rows.indexOf(row);
    const ids = [...rows.slice(index), ...rows.slice(0, index)].filter(needsReview).map(r => r.id);
    setOrder({ ids, originalsFirst: !!row.check });
  }, [rows]);
  const pending = new Map(order ? rows.filter(needsReview).map(r => [r.id, r] as const) : []);
  const ids = order?.ids.filter(id => pending.has(id)) ?? [];
  // 원본을 대조해도 업무용인지 모르는 거래는 다른 원본을 먼저 끝내고 묻는다.
  const next = order?.originalsFirst ? ids.find(id => pending.get(id)?.check) ?? ids[0] : ids[0];
  const row = pending.get(next);
  const close = () => setOrder(null);
  useEffect(() => {
    if (order && !row) { setOrder(null); toast.success("확인을 모두 마쳤어요"); }
  }, [order, row]);
  const sheet = !row ? null : "merchant" in row && !needsCheck(row)
    ? <EntrySheet key={row.id} entry={row} onClose={close} remaining={ids.length} />
    : <ReviewSheet key={row.id} row={row} docs={docs} onClose={close} remaining={ids.length} />;
  return { start, sheet };
}

function suspect(row: ReviewRow) {
  const why = row.check ?? "";
  if (row.dateMissing || /귀속연도|거래일|날짜/.test(why)) return "date";
  if ("merchant" in row) {
    if (!row.merchant || /거래처/.test(why)) return "merchant";
    if (/구분|방향/.test(why)) return "direction";
    return /부가세/.test(why) && !/합계|공급가액/.test(why) ? "vat" : "supply";
  }
  return "gross" in row ? /소득세/.test(why) ? "tax" : "gross" : "amount";
}

/** 검토 중인 값은 한 번에 저장해야 일부만 수정된 채 계산되는 일이 없다. */
function ReviewSheet({ row, docs, onClose, remaining }: { row: ReviewRow; docs: Doc[]; onClose: () => void; remaining: number }) {
  const { act } = useBox();
  const remove = useDelete(onClose);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [supply, setSupply] = useState("supply" in row ? row.supply : 0);
  const [vat, setVat] = useState("vat" in row ? row.vat : 0);
  const name = "merchant" in row ? row.merchant : "payer" in row ? row.payer : row.name;
  const overlap = "merchant" in row && isSaleOverlap(row);
  const agency = "merchant" in row && row.sales?.source === "홈택스" && row.sales.agency && row.check?.includes("배달앱");
  const url = `/api/${"merchant" in row ? "entries" : "payer" in row ? "pays" : "items"}/${row.id}`;
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    // 서로 다른 결정세액을 읽은 경우 빈칸과 실제 0원을 구분한다.
    if (form.get("settledTax") === "") form.delete("settledTax");
    const body = Object.fromEntries(form.entries());
    const values = Object.fromEntries(Object.entries(body).map(([key, value]) =>
      [key, ["date", "direction", "merchant"].includes(key) ? value : Number(String(value).replaceAll(",", ""))]));
    if ("supply" in row && (!supply || (vat && (Math.sign(supply) !== Math.sign(vat) || Math.abs(vat) > Math.abs(supply) / 10 + 1)))) {
      setError("부가세를 뺀 금액과 부가세의 부호, 금액을 확인해 주세요.");
      return;
    }
    if ("gross" in row && Number(values.tax) > Number(values.gross)) {
      setError("이미 낸 소득세가 급여보다 커요.");
      return;
    }
    setBusy(true);
    if (!await act("PATCH", url, { ...values, confirm: true })) setError("저장하지 못했어요. 값을 확인한 뒤 다시 시도해 주세요.");
    setBusy(false);
  };
  const number = (key: string, label: string, value: number, change?: (next: number) => void, term?: string) =>
    <label className="field"><span>{label} (원){term && <small> {term}</small>}</span>
      <WonInput name={key} value={value} signed={!!change} zero={!["gross", "amount", "supply"].includes(key)} onValue={change} />
    </label>;
  const date = <label className="field"><span>{"gross" in row ? "소득 귀속일" : "sales" in row && row.sales?.month ? "월 합계 기준일" : "거래일"}</span>
    <input type="date" name="date" defaultValue={row.dateMissing ? "" : row.date} required />
  </label>;
  return (
    <Sheet title={name || "원본 확인"} onClose={onClose} remaining={remaining} focus={overlap || agency ? undefined : `[name="${suspect(row)}"]`}>
      <p className="alert"><CircleAlert size={20} aria-hidden />{overlap ? overlapNote(row) : agency
        ? `판매대행 ${won(row.total)}은 앱 매출과 겹칠 수 있어요. 같은 매출이면 앱 내역만 남기세요.` : row.check}</p>
      <div className="review-pair">
      <aside><Original docs={docs.filter((doc) => row.docIds.includes(doc.id))} /></aside>
      <form onSubmit={save} className="review-form" onKeyDown={e => {
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !busy) { e.preventDefault(); e.currentTarget.requestSubmit(); }
      }}>
        {"merchant" in row ? <div className="review-fields">
          {date}
          <label className="field"><span>거래처</span><input name="merchant" defaultValue={row.merchant} required /></label>
        </div> : date}
        {"merchant" in row ? <>
          <label className="field"><span>거래 구분</span>
            <select name="direction" defaultValue={row.direction}><option value="purchase">매입 · 쓴 돈</option><option value="sale">매출 · 판 돈</option></select>
          </label>
          <div className="review-fields">
            {number("supply", "부가세 뺀 금액", row.supply, setSupply, "공급가액 등")}
            {number("vat", "부가세", row.vat, setVat)}
          </div>
          <p className="review-total">합계 <strong>{won(supply + vat)}</strong></p>
        </> : "gross" in row ? <>
          {number("gross", "세전 금액", row.gross)}
          {number("tax", "이미 낸 소득세 · 지방소득세 제외", row.tax, undefined, "기납부 소득세")}
          {row.settledTax !== undefined ? number("settledTax", "연말정산 결정세액 · 소득세", row.settledTax)
            : row.details?.some(d => d.settledTax !== undefined) && <label className="field">
              <span>연말정산 결정세액 · 소득세 (원)</span>
              <input name="settledTax" inputMode="numeric" pattern="[0-9]+" placeholder="원본에서 확인" />
              <small>비우면 합쳐서 신고할 때 급여에서 뗀 세금으로 어림해요.</small>
            </label>}
          {number("pension", "국민연금", row.pension)}
          {number("health", "건강보험", row.health)}
          {number("employment", "고용보험", row.employment)}
        </> : number("amount", "금액", row.amount)}
        {!overlap && !agency && <p className="note">확인하면 계산에 넣어요. 분류와 공제 요건은 따로 확인하세요.</p>}
        {error && <p role="alert" className="alert">{error}</p>}
        <button type="submit" className="button" disabled={busy} aria-keyshortcuts="Control+Enter Meta+Enter">{overlap ? "따로 판 돈이에요 · 계산에 넣기" : agency ? "대행 합계로 계산하기" : "원본과 대조했어요"}</button>
        <button type="button" className="button danger" disabled={busy} onClick={() => void remove(url, "이 내역을")}>{overlap || agency ? "같은 거래예요 · 이 줄 지우기" : "이 내역 지우기"}</button>
      </form>
      </div>
    </Sheet>
  );
}

function InventoryForm({ entry }: { entry: Entry }) {
  const { act, box } = useBox();
  const gift = entry.gift;
  const decision = giftDecision(box.business, entry);
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void act("PATCH", `/api/entries/${entry.id}`, { gift: {
      kind: data.get("kind"), date: data.get("date"), market: Number(data.get("market")), incomeValue: Number(data.get("incomeValue")),
      basis: data.get("basis"), deducted: data.has("deducted"), ordinary: data.has("ordinary"), ownRisk: data.has("ownRisk"),
    } }, "사용·증여 사실을 기록했어요");
  };
  return <details className="more">
    <summary>매입한 재고를 가사 사용·무상 증여했나요?</summary>
    <p className="note">한 매입에 한 번만 기록하세요. 별도 매출로 중복 입력하지 마세요. 확인한 법령 판본에 따라 부가세는 2026년 4~12월, 소득세는 7~12월 사용·증여분만 계산해요.</p>
    <form className="review-form" onSubmit={save} key={JSON.stringify(gift)}>
      <label className="field"><span>사용 유형</span><select name="kind" defaultValue={gift?.kind ?? "unknown"}>
        <option value="unknown">확인 중</option><option value="private">사업자 본인 가사 소비</option>
        <option value="customer">일반 고객 무상 증여</option><option value="rental">렌탈 가입 모집 수탁자 사은품</option>
      </select></label>
      <label className="field"><span>실제 사용·증여일</span><input type="date" required min={entry.date} max={box.today} name="date" defaultValue={gift?.date} /></label>
      <label className="field"><span>시가 · 부가세 제외 (원)</span><input type="number" name="market" min="0" max="1000000000000" defaultValue={gift?.market} /></label>
      <label className="field"><span>소득세용 소비·지급 당시 가액 (원)</span><input type="number" name="incomeValue" min="0" max="1000000000000" defaultValue={gift?.incomeValue} /></label>
      <label className="field"><span>시가·가액 근거 (비교 거래 등)</span><input name="basis" maxLength={120} defaultValue={gift?.basis} /></label>
      <label><input name="deducted" type="checkbox" defaultChecked={gift?.deducted} /> 과세사업용으로 취득해 매입세액을 공제받았어요.</label>
      <label><input name="ordinary" type="checkbox" defaultChecked={gift?.ordinary} /> 일반 과세 재고이며 주된 거래 대가에 포함되지 않았고, 견본품·재난물품·마일리지·감가상각자산 등 예외가 없어요.</label>
      <label><input name="ownRisk" type="checkbox" defaultChecked={gift?.ownRisk} /> 렌탈 모집인인 경우: 지급 의무·비용 보전 없이 자기 책임과 계산으로 구입·지급하고 렌탈료에 포함하지 않았어요.</label>
      <button className="button" type="submit">사용·증여 기록 저장</button>
      {gift && <button className="text-link" type="button" onClick={() => void act("PATCH", `/api/entries/${entry.id}`, { gift: null })}>사용·증여 기록 해제</button>}
    </form>
    {decision && <p role="status">{!decision.supply && "검토 필요 · "}{decision.why} · 매출세액 {won(decision.vat)} · 총수입 산입 {won(decision.revenue)} {decision.incomeReview}</p>}
    <p className="note">부가가치세법 제10·29·30조, 소득세법 제25조②<br />{[GIFT_SOURCE, RENTAL_CASE].map(ref => <a className="text-link" key={ref.url} href={ref.url} target="_blank" rel="noreferrer">{ref.name} </a>)}</p>
  </details>;
}

function EntrySheet({ entry, onClose, remaining }: { entry: Entry; onClose: () => void; remaining?: number }) {
  const { box, act } = useBox();
  const remove = useDelete(onClose);
  const { business: book } = box;
  const status = book.profile.taxpayer === "general" ? vatEntryStatuses(book)(entry) : null;
  const credit = status?.ok ? vatCredits(book)(entry) ?? 0 : 0;
  const otherYear = !entry.date.startsWith(`${book.period.year}-`);
  const patch = (body: object) => act("PATCH", `/api/entries/${entry.id}`, body);
  const sale = entry.direction === "sale";
  const invoice = entry.evidence === "invoice" || entry.evidence === "tax_invoice";
  const medium = invoice && entry.electronic !== undefined ? entry.electronic ? ":electronic" : ":paper" : "";
  return (
    <Sheet title={entry.merchant} onClose={onClose} remaining={remaining} focus={remaining ? ".segmented button" : undefined}>
      <div className="review-pair">
      <aside><Original docs={book.docs.filter((doc) => entry.docIds.includes(doc.id))} /></aside>
      <div className="review-form">
      <p className="sheet-amount">{won(entry.total)}</p>
      <p className="note">{entry.check === SALES_INCLUDED && inHomeCash(entry, homeCashMonths(book.entries))
        ? `${monthOf(entry.date)} 홈택스 현금영수증 합계에 들어 있어 다시 더하지 않았어요.` : entry.check ?? entry.reason}</p>
      {isIncluded(entry) && entry.direction === "purchase" && <button type="button" className="button weak" onClick={() => void patch({ confirm: true })}>따로 산 거래예요</button>}
      {!sale && (
        <>
          <Segmented label="누가 쓴 돈인가요" value={entry.use === "ask" ? null : entry.use} onChange={(use) => void act("PATCH", `/api/entries/${entry.id}`, { use }, { undo: use === "business" ? "업무용으로 넣었어요" : "개인용으로 뺐어요" })} options={[{ value: "business", label: "업무용" }, { value: "personal", label: "개인용" }]} />
          <label className="field">
            <span>무엇에 쓴 돈인가요</span>
            <select value={entry.account} onChange={(event) => void act("PATCH", `/api/entries/${entry.id}`, { account: event.target.value },
              { undo: toAccount(ACCOUNTS[event.target.value as Entry["account"]].label) })}>
              {EXPENSE_ACCOUNTS.map((code) => <option key={code} value={code}>{ACCOUNTS[code].label}</option>)}
            </select>
          </label>
          {entry.vat !== 0 && entry.use === "business" && entry.account !== "entertain" && !entry.vatBlocked && !isIncluded(entry) && (entry.serves || sellsExempt(book)) &&
            <Segmented label="무엇을 파는 데 쓴 돈인가요" value={status?.serves ?? servesOf(entry, book)} onChange={(serves) => void patch({ serves })}
              options={[{ value: "shared", label: "과세·면세 함께" }, { value: "taxed", label: "과세 상품만" }, { value: "exempt", label: "면세 상품만" }]} />}
          {status && !isIncluded(entry) && <p className={clsx("vat-line", status.ok && "ok")}>
            {otherYear ? <Link className="text-link" to="/settings#period">다른 연도예요. 신고 연도 변경</Link> : status.ok ? credit === entry.vat ? `매입세액 ${won(entry.vat)} 공제 추정` : `매입세액 ${won(entry.vat)} 중 ${won(credit)} 공제 추정` : status.why}
            {!otherYear && status.why.startsWith("차 종류") && <Link className="text-link" to="/settings#vehicle"> 차 종류 고르기</Link>}
          </p>}
        </>
      )}
      {(entry.gift || (status && !sale && entry.account === "goods")) && <InventoryForm entry={entry} />}
      <details className="more">
        <summary>{manualOnly(entry) ? "직접 적은 값 고치기" : "읽은 값 고치기"}</summary>
        <Field label="거래처" value={entry.merchant} onSave={(merchant) => patch({ merchant })} />
        {invoice && <Field label="거래처 사업자등록번호" placeholder="숫자 10자리" value={entry.merchantNo ?? ""} onSave={(merchantNo) => patch({ merchantNo })} />}
        <Field label="날짜" type="date" value={entry.date} onSave={(date) => patch({ date })} />
        <Field label="부가세 뺀 금액" hint="공급가액" money value={comma(entry.supply)} onSave={(value) => patch({ supply: toNumber(value) })} />
        <Field label="부가세" money value={comma(entry.vat)} onSave={(value) => patch({ vat: toNumber(value) })} />
        <label className="field">
          <span>증빙</span>
          <select value={entry.evidence + medium} onChange={(event) => {
            const [evidence, kind] = event.target.value.split(":");
            void patch({ ...(entry.evidence !== evidence && { evidence }), electronic: kind ? kind === "electronic" : null });
          }}>
            {Object.entries(EVIDENCE_LABEL).flatMap(([value, label]) => [
              <option key={value} value={value}>{label}</option>,
              ...(value.endsWith("invoice") ? [
                <option key={value+":electronic"} value={value+":electronic"}>{label} · 전자</option>,
                <option key={value+":paper"} value={value+":paper"}>{label} · 종이</option>,
              ] : []),
            ])}
          </select>
        </label>
        <Segmented label="판 돈인가요, 쓴 돈인가요" value={entry.direction} onChange={(direction) => void patch({ direction })} options={[{ value: "purchase", label: "쓴 돈" }, { value: "sale", label: "판 돈" }]} />
      </details>
      <button type="button" className="button danger" onClick={() => void remove(`/api/entries/${entry.id}`, "거래를")}><Trash2 size={18} aria-hidden /> 이 거래 지우기</button>
      </div>
      </div>
    </Sheet>
  );
}

type Show = "all" | "review" | "deduct" | "blocked" | "purchase" | "sale" | "simple_receipt" | "asset";
const vatFilter = (show: Show) => show === "deduct" || show === "blocked";
const SHOWS: { value: Show; label: string }[] = [
  { value: "all", label: "전체" }, { value: "review", label: "확인할 것" }, { value: "deduct", label: "부가세 공제" }, { value: "blocked", label: "공제 안 됨" },
  { value: "purchase", label: "쓴 돈" }, { value: "sale", label: "판 돈" },
];
const STEP = 100;

/** 화면 아래에 가까워지면 다음 묶음을 그린다. 키보드로도 계속 펼칠 수 있다. */
function MoreRows({ left, more }: { left: number; more: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!window.IntersectionObserver) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) more();
    }, { rootMargin: "400px 0px" });
    observer.observe(button.current!);
    return () => observer.disconnect();
  }, [more]);
  return <button type="button" ref={button} className="button quiet wide" onClick={more}>
    {Math.min(left, STEP)}건 더 보기 · {left}건 남음
  </button>;
}

export function CashButton({ onClick }: { onClick: () => void }) {
  return <button type="button" className="button quiet" onClick={onClick}><Plus size={18} aria-hidden />거래 직접 적기</button>;
}

export function CashEntry({ onClose }: { onClose: () => void }) {
  const { box, act } = useBox();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState({ count: 0, total: 0, date: "" });
  // 끝난 기간을 신고하는 중이면(기한 전) 오늘이 아니라 그 기간의 마지막 날부터 적는다. 1월에 적은 12월 매출이 다음 신고로 넘어가지 않게 한다.
  const { period, profile } = box.business;
  const range = profile.taxpayer === "general" ? vatPeriod(box.business) : annualRange(box.business);
  const first = range.end < box.today && box.today <= range.due ? range.end : box.today;
  const outside = saved.date && (saved.date < (profile.taxpayer === "general" ? range.start : `${period.year}-01-01`) || saved.date > range.end) ? periodOf(saved.date) : null;
  const overlaps = box.business.entries.filter(e => manualOnly(e) && isSaleOverlap(e)).length;
  const entry = useRef<HTMLFormElement>(null);
  // 저장하는 동안 잠근 칸이 다시 열린 뒤에 초점을 옮긴다.
  useEffect(() => {
    if (saved.count && !busy) entry.current?.querySelector<HTMLInputElement>("[name=total]")?.focus();
  }, [saved.count, busy]);
  // 며칠치 매출을 이어 적을 때 달력을 다시 열지 않는다. 오늘 뒤로는 넘어가지 않는다.
  const step = (days: number) => {
    const date = entry.current!.querySelector<HTMLInputElement>("[name=date]")!;
    if (!date.value) date.value = first;
    else if (days > 0) date.stepUp();
    else date.stepDown();
    entry.current!.querySelector<HTMLInputElement>("[name=total]")!.focus();
  };
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const amount = form.querySelector<HTMLInputElement>("[name=total]")!;
    const total = Number(amount.value.replaceAll(",", ""));
    const data = new FormData(form);
    setBusy(true);
    const ok = await act("POST", "/api/entries", {
      direction: data.get("direction"), evidence: data.get("evidence"), date: data.get("date"),
      merchant: String(data.get("merchant")).trim(), total,
    });
    setBusy(false);
    if (ok) {
      setSaved({ count: saved.count + 1, total, date: String(data.get("date")) });
      amount.value = "";
      form.querySelector<HTMLInputElement>("[name=merchant]")!.value = "";
    }
  };
  return <Sheet title="거래 직접 적기" onClose={onClose} focus="[name=total]">
    <form ref={entry} onSubmit={save}><fieldset className="review-form" disabled={busy}>
      <label className="field"><span>금액 (원)</span><WonInput name="total" /></label>
      <div className="entry-kind">
        <label className="field"><span>구분</span><select name="direction" defaultValue="sale">
          <option value="sale">판 돈</option><option value="purchase">쓴 돈</option>
        </select></label>
        <label className="field"><span>증빙</span><select name="evidence" defaultValue="etc">
          {Object.entries(EVIDENCE_LABEL).map(([key, label]) => <option value={key} key={key}>{key === "etc" ? "현금 · 기타" : label}</option>)}
        </select></label>
      </div>
      <label className="field"><span>거래일</span><input type="date" name="date" required defaultValue={first} max={box.today} /></label>
      <div className="day-step">
        <button type="button" className="button quiet" onClick={() => step(-1)}>하루 전</button>
        <button type="button" className="button quiet" onClick={() => step(1)}>다음 날</button>
      </div>
      <label className="field"><span>거래처 (선택)</span><input name="merchant" maxLength={120} autoComplete="off" placeholder="예: 하루 현금 매출" /></label>
      <button type="submit" className="button big" disabled={busy}>저장</button>
      {saved.count > 0 && <p role="status" className="vat-line ok">{won(saved.total)} 저장했어요 · 총 {saved.count}건</p>}
      {outside && <p className="alert">{outside.year}년{profile.taxpayer === "general" ? (outside.half === 1 ? " 상반기" : " 하반기") : ""} 신고에 들어가요. 지금 보는 신고에는 넣지 않았어요.</p>}
      {saved.count > 0 && overlaps > 0 && <p role="status" className="alert">올린 매출과 겹칠 수 있는 {overlaps}건은 계산에서 뺐어요. <Link className="text-link" to="/files?show=review" onClick={onClose}>확인할 거래 보기</Link></p>}
    </fieldset></form>
  </Sheet>;
}

function MonthSum({ sum }: { sum?: { sale: number; purchase: number } }) {
  if (!sum) return null;
  return <p>{[sum.sale && `판 돈 ${won(sum.sale)}`, sum.purchase && `업무에 쓴 돈 ${won(sum.purchase)}`].filter(Boolean).map(text => <span key={text as string}>{text}</span>)}</p>;
}

/** 찾은 거래의 합계. 판 돈과 쓴 돈은 섞지 않는다. */
function foundSum(list: Entry[]) {
  const sum = (direction: Entry["direction"]) => list.reduce((all, entry) => entry.direction === direction ? all + entry.total : all, 0);
  const sale = sum("sale"), purchase = sum("purchase");
  return [sale && `판 돈 ${won(sale)}`, purchase && `쓴 돈 ${won(purchase)}`].filter(Boolean).join(" · ") || won(0);
}

function Entries() {
  const { box } = useBox();
  const { business: book } = box;
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const [month, setMonth] = useState("");
  const [limit, setLimit] = useState(STEP);
  const [openId, setOpenId] = useState<string | null>(null);
  const general = book.profile.taxpayer === "general";
  const filters = SHOWS.filter(item => general ? item.value !== "purchase" : !vatFilter(item.value));
  const source = params.get("doc");
  const requested = (params.get("show") ?? "all") as Show;
  // 이전 유형에서 열어 둔 링크로 돌아와도 숨긴 필터를 적용하지 않는다.
  const show = filters.some(item => item.value === requested) || requested === "simple_receipt" || requested === "asset" ? requested : "all";
  const ordered = useMemo(() => {
    const status = vatEntryStatuses(book);
    return book.entries
      .filter((entry) => {
        if (source) return entry.docIds.includes(source);
        if (show === "review") return needsReview(entry);
        if (show !== "all" && !entry.date.startsWith(`${book.period.year}-`)) return false;
        if (show === "sale" || show === "purchase") return entry.direction === show;
        if (show === "deduct") return status(entry).ok;
        if (show === "blocked") return entry.direction === "purchase" && !status(entry).ok;
        if (show === "simple_receipt") return entry.evidence === "simple_receipt";
        if (show === "asset") return entry.account === "asset";
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [book, show, source]);
  // 고른 달의 거래가 걸러져 없어지면 전체로 돌아간다.
  const monthList = useMemo(() => [...new Set(ordered.filter(e => !e.dateMissing).map(e => e.date.slice(0, 7)))], [ordered]);
  const only = monthList.includes(month) ? month : "";
  const word = query.trim();
  const matches = useMemo(() => entryFinder(word), [word]);
  const list = useMemo(() => !matches && !only ? ordered : ordered.filter(entry =>
    (!only || (!entry.dateMissing && entry.date.startsWith(only))) && (!matches || matches(entry))), [ordered, matches, only]);
  const open = openId && book.entries.find((entry) => entry.id === openId);
  const { start, sheet } = useReviews(list, book.docs);
  const more = useCallback(() => setLimit(n => n + STEP), []);
  const choose = useCallback((entry: Entry) => needsReview(entry) ? start(entry) : setOpenId(entry.id), [start]);
  const months = useMemo(() => {
    const cash = homeCashMonths(book.entries);
    const groups = new Map<string, Entry[]>();
    const sums = new Map<string, { sale: number; purchase: number }>();
    const monthOfEntry = (entry: Entry) => entry.dateMissing ? "거래일 미확인" : monthOf(entry.date);
    // 계산에 들어간 거래만 더한다. 확인 전이거나 겹치거나 개인용인 줄은 뺀다.
    for (const entry of list) {
      if (entry.check || (entry.direction === "purchase" && entry.use !== "business")) continue;
      const sum = sums.get(monthOfEntry(entry)) ?? { sale: 0, purchase: 0 };
      sum[entry.direction] += entry.total;
      sums.set(monthOfEntry(entry), sum);
    }
    for (const entry of list.slice(0, limit)) {
      const month = monthOfEntry(entry);
      const group = groups.get(month);
      if (group) group.push(entry);
      else groups.set(month, [entry]);
    }
    const credits = vatCredits(book);
    return [...groups].map(([month, entries]) => <section className="card month" key={month}>
      <header>
        <h2>{month}</h2>
        <MonthSum sum={sums.get(month)} />
      </header>
      <ul className="rows">
        {entries.map(entry => <EntryRow key={entry.id} entry={entry} year={book.period.year} inCash={inHomeCash(entry,cash)}
          credit={general ? credits(entry) : undefined} choose={choose} />)}
      </ul>
    </section>);
  }, [book, general, list, limit, choose]);
  const reviews = useMemo(() => book.entries.filter(needsReview).length, [book]);
  const reset = () => { setQuery(""); setMonth(""); setLimit(STEP); setParams({}, { replace: true }); };
  const extra = source ? "선택한 파일" : show === "simple_receipt" ? "간이영수증" : show === "asset" ? "장비·비품" : null;
  return (
    <>
      {book.entries.length > 0 && <div className="filters">
        <div className="find">
          <label className="search"><Search size={20} aria-hidden /><input type="search" aria-label="거래 찾기" placeholder="거래처, 금액, 날짜" value={query} onChange={(event) => { setQuery(event.target.value); setLimit(STEP); }} /></label>
          {monthList.length > 1 && <select className="year" aria-label="볼 달" value={only} onChange={(event) => { setMonth(event.target.value); setLimit(STEP); }}>
            <option value="">모든 달</option>
            {monthList.map(value => <option key={value} value={value}>{monthOf(value)}</option>)}
          </select>}
        </div>
        <div className="chips wrap" role="group" aria-label="골라 보기">
          {extra && <button type="button" className="chip" aria-pressed>{extra}</button>}
          {filters.map((item) => (
            <button key={item.value} type="button" className="chip" aria-pressed={!source && show === item.value} onClick={() => { setLimit(STEP); setParams(item.value === "all" ? {} : { show: item.value }, { replace: true }); }}>{item.label}{item.value === "review" && reviews > 0 && <b className="count">{reviews}</b>}</button>
          ))}
        </div>
      </div>}
      {list.length === 0 && (book.entries.length === 0 ? <p className="nothing">아직 거래가 없어요. 영수증을 올려 주세요.</p>
        : <div className="nothing">
          <p>{word ? `‘${query.trim()}’에 맞는 거래가 없어요.` : show === "review" && !source ? "확인할 거래가 없어요." : "여기에 맞는 거래가 없어요."}</p>
          {(word || only || show !== "all" || source) && <button type="button" className="button quiet" onClick={reset}>모든 거래 보기</button>}
        </div>)}
      {word && list.length > 0 && <p className="found" role="status">{list.length}건 · {foundSum(list)}</p>}
      {show === "review" && !source && list.length > 1 && <div className="card continue">
        <button type="button" className="button big wide" onClick={() => start(list[0]!)}>{list.length}건 이어서 확인하기</button>
        <p className="note">같은 거래처는 한 번만 고르면 돼요.</p>
      </div>}
      {months}
      {list.length > limit && <MoreRows left={list.length - limit} more={more} />}
      {open && <EntrySheet entry={open} onClose={() => setOpenId(null)} />}
      {sheet}
    </>
  );
}

const EntryRow = memo(function EntryRow({ entry, year, inCash, credit, choose }: {
  entry: Entry; year: number; inCash: boolean; /** 공제하는 부가세. 공제되지 않으면 null */ credit?: number | null; choose: (entry: Entry) => void;
}) {
  const sale = entry.direction === "sale";
  const plus = sale && !entry.check && entry.total > 0;
  const when = entry.dateMissing ? "날짜 미확인" : entry.sales?.month ? "월 합계" : day(entry.date);
  const label = entry.use === "personal" ? "개인용" : sale && entry.sales ? saleMethod(entry) : ACCOUNTS[entry.account].label;
  return <li>
    <button type="button" className={isIncluded(entry) ? "off" : undefined} onClick={() => choose(entry)}>
      <Tile look={entry.use === "personal" ? PERSONAL_USE : ACCOUNT_LOOK[entry.account]} />
      <span className="row-main"><b>{entry.merchant}</b><span>{when} · <span className="whole">{label}</span></span></span>
      <span className="row-side">
        <b className={plus ? "plus" : undefined}>{plus ? "+" : ""}{won(entry.total)}</b>
        {needsReview(entry) ? <span className="tag warn">{isSaleOverlap(entry) ? "중복 확인" : entry.check ? "원본 확인" : "용도 확인"}</span>
          : entry.check ? <span>{inCash ? "홈택스에 이미 포함" : "이미 포함"}</span>
          : !entry.date.startsWith(`${year}-`) ? <span>다른 연도 · 제외</span>
          : !sale && credit !== undefined && <span className={credit !== null ? "ok" : undefined}>{credit !== null ? `공제 ${won(credit)}` : "공제 안 됨"}</span>}
      </span>
    </button>
  </li>;
});

function ItemSheet({ item, onClose }: { item: DeductItem; onClose: () => void }) {
  const { box, act } = useBox();
  const remove = useDelete(onClose);
  const { personal: book } = box;
  const status = itemStatus(item, book);
  const patch = (body: object) => act("PATCH", `/api/items/${item.id}`, body);
  return (
    <Sheet title={item.source === "hometax" ? itemLabel(item) : item.name || itemLabel(item)} onClose={onClose}>
      <p className="sheet-amount">{won(item.amount)}</p>
      <p className={clsx("vat-line", status.ok && "ok")}>{status.why}</p>
      {item.cardBaseAmount !== undefined && item.cardDuplicates ? <p>원본 {won(item.cardBaseAmount)} · 다른 원본과 겹친 거래 {item.cardDuplicates}건</p> : null}
      {item.check === CARD_OVERLAP_CHECK && <>
        <p>원본 두 곳을 확인하고 이미 넣은 거래는 빼고 이 항목의 실제 추가 사용액을 적어 주세요.</p>
        <button type="button" className="button" onClick={() => void patch({confirm:true,date:item.date,amount:item.amount})}>이 금액을 실제 반영액으로 확인</button>
      </>}
      {item.check === RECEIPT_OVERLAP_CHECK && <>
        <p>같은 영수증의 사본이면 이 항목만 지워 주세요. 별도 결제라면 두 원본을 대조한 뒤 확인해 주세요.</p>
        <button type="button" className="button" onClick={() => void patch({confirm:true,date:item.date,amount:item.amount})}>별도 거래임을 확인</button>
      </>}
      {(item.check === RECEIPT_CARD_CHECK || item.receiptCardCovered) && <>
        <p>카드 사용표와 영수증 원본을 확인해 주세요. 같은 결제는 한 번만 반영해야 해요.</p>
        {item.receiptCardReviewKey ? <button type="button" className="button" onClick={() => void patch({confirm:true,date:item.date,amount:item.amount})}>카드표에 없는 별도 거래임을 확인</button> : <p>대조할 거래가 너무 많아요. 승인번호·카드 식별자가 표시된 원본으로 확인해 주세요.</p>}
      </>}
      {!status.ok && itemStatus({ ...item, keep: true }, book).ok && (
        <button type="button" className="button" onClick={() => void patch({ keep: true })}>간소화 자료에 없어요. 넣어 주세요</button>
      )}
      <label className="field">
        <span>공제 종류</span>
        <select value={item.category} onChange={(event) => void patch({ category: event.target.value })}>
          {DEDUCT_CATEGORIES.map((category) => <option key={category} value={category}>{DEDUCT_LABEL[category]}</option>)}
        </select>
      </label>
      {asksPay(item) && <Segmented label="무엇으로 냈나요" value={unconfirmedCulture(item) ? null : item.pay} onChange={(pay) => void patch({ pay })} options={[{ value: "card", label: "신용카드" }, { value: "debit", label: "체크카드" }, { value: "cash", label: "현금영수증" }]} />}
      <Field label={item.cardBaseAmount !== undefined && item.cardBaseAmount < 0 ? "환불액" : "금액"} money value={comma(item.cardBaseAmount !== undefined && item.cardBaseAmount < 0 ? Math.abs(item.amount) : item.amount)} onSave={(value) => patch({ amount: (item.cardBaseAmount !== undefined && item.cardBaseAmount < 0 ? -1 : 1) * toNumber(value) })} />
      <Field label="날짜" type="date" value={item.date} onSave={(date) => patch({ date })} />
      <Original docs={book.docs.filter((doc) => item.docIds.includes(doc.id))} />
      <button type="button" className="button danger" onClick={() => void remove(`/api/items/${item.id}`, "공제 항목을")}><Trash2 size={18} aria-hidden /> 이 항목 지우기</button>
    </Sheet>
  );
}

function PaySheet({ pay, onClose }: { pay: Pay; onClose: () => void }) {
  const { act, box } = useBox();
  const remove = useDelete(onClose);
  const money = (key: "gross" | "tax" | "pension" | "health" | "employment", label: string) =>
    <Field label={label} money value={comma(pay[key])} onSave={(value) => act("PATCH", `/api/pays/${pay.id}`, { [key]: toNumber(value) })} />;
  return (
    <Sheet title={pay.payer || "급여 자료"} onClose={onClose}>
      <Field label="소득 귀속일" type="date" value={pay.date} onSave={(date) => act("PATCH", `/api/pays/${pay.id}`, { date })} />
      {money("gross", isWage(pay) ? "세전 총급여" : "세전 금액")}
      {pay.kind === "other" && <Field label="필요경비" money value={comma(otherCost(pay))} hint="영수증에 적힌 금액이에요. 강연료와 원고료는 60%예요."
        onSave={(value) => act("PATCH", `/api/pays/${pay.id}`, { cost: toNumber(value) })} />}
      {money("tax", "이미 낸 소득세 · 지방소득세 제외")}
      {pay.kind === "yearly" && <Field label="연말정산 결정세액 · 소득세" money value={pay.settledTax === undefined ? "" : comma(pay.settledTax)}
        hint="사업소득과 합산할 때 써요. 비어 있으면 급여에서 뗀 소득세로 어림해요."
        onSave={(value) => act("PATCH", `/api/pays/${pay.id}`, { settledTax: toNumber(value) })} />}
      {isWage(pay) && <>{money("pension", "국민연금")}{money("health", "건강보험(장기요양 포함)")}{money("employment", "고용보험")}</>}
      <Original docs={box.personal.docs.filter((doc) => pay.docIds.includes(doc.id))} />
      <button type="button" className="button danger" onClick={() => void remove(`/api/pays/${pay.id}`, "소득 자료를")}><Trash2 size={18} aria-hidden /> 이 자료 지우기</button>
    </Sheet>
  );
}

const WRITABLE: DeductCategory[] = ["rent", "pensionSavings", "retirementPension", "housingSavings", "personalPension", "youthFund", "employeeStock", "growthFund", "leaseLoan", "mortgage", "insurance", "insuranceDisabled", "medicalSelf", "medicalFamily", "infertility", "postnatal", "glasses", "educationSelf", "educationChild", "educationUniv", "uniform", "educationSpecial", "donation", "political", "hometown", "medicalRefund", "yellowUmbrella"];
function WriteSheet({ onClose }: { onClose: () => void }) {
  const { act, box } = useBox();
  const [category, setCategory] = useState<DeductCategory>("rent");
  return (
    <Sheet title="금액 직접 적기" onClose={onClose}>
      <label className="field">
        <span>무엇에 낸 돈인가요</span>
        <select value={category} onChange={(event) => setCategory(event.target.value as DeductCategory)}>
          {WRITABLE.map((item) => <option key={item} value={item}>{DEDUCT_LABEL[item]}</option>)}
        </select>
      </label>
      <p className="note">{box.personal.year}년에 낸 금액을 모두 더해 주세요.</p>
      <MoneyForm label="연간 합계" button="저장" onSave={async (amount) => { if (await act("POST", "/api/items", { category, amount }, "계산에 넣었어요")) onClose(); }} />
    </Sheet>
  );
}

const PAY_KIND = { payslip: "급여명세서", yearly: "원천징수영수증", freelance: "사업소득", other: "강연료·원고료" };
function PersonalItems() {
  const { box } = useBox();
  const { personal: book } = box;
  const [params, setParams] = useSearchParams();
  const review = params.get("show") === "review";
  const { pays, items, rows, statuses } = useMemo(() => {
    const pays = book.pays.filter(pay => !review || pay.check).sort((a, b) => b.date.localeCompare(a.date));
    const items = book.items.filter(item => !review || item.check);
    // 공제 여부는 다른 영수증과 비교하므로 정렬할 때마다 다시 계산하지 않는다.
    const statuses = new Map(items.map(item => [item, itemStatus(item, book)]));
    items.sort((a, b) => Number(statuses.get(b)!.ok) - Number(statuses.get(a)!.ok) || b.amount - a.amount);
    return { pays, items, rows: [...pays, ...items], statuses };
  }, [book, review]);
  const { start, sheet } = useReviews(rows, book.docs);
  const [open, setOpen] = useState<{ type: "item" | "pay"; id: string } | "write" | null>(null);
  const item = open !== null && open !== "write" && open.type === "item" ? book.items.find((other) => other.id === open.id) : undefined;
  const pay = open !== null && open !== "write" && open.type === "pay" ? book.pays.find((other) => other.id === open.id) : undefined;
  const deductions = useMemo(() => items.map(row => {
    const status = statuses.get(row)!;
    return <li key={row.id} className={status.ok || row.check ? undefined : "off"}>
      <button type="button" onClick={() => row.check ? start(row) : setOpen({ type: "item", id: row.id })}>
        <Tile look={deductLook(row.category)} />
        <span className="row-main"><b>{row.category === "none" ? row.name : itemLabel(row)}</b><span>{row.source === "receipt" ? `${row.name} · ${row.dateMissing ? "날짜 미확인" : day(row.date)}` : row.name}</span></span>
        <span className="row-side"><b>{won(row.amount)}</b>{row.check ? <span className="tag warn">원본 확인</span> : !status.ok && <span>계산에서 제외</span>}</span>
      </button>
    </li>;
  }), [items, statuses, start]);
  const counted = items.filter(row => statuses.get(row)!.ok).length;
  return (
    <>
      {(review || rows.some(row => row.check)) && <div className="chips wrap" role="group" aria-label="골라 보기">
        <button type="button" className="chip" aria-pressed={!review} onClick={() => setParams({})}>전체</button>
        <button type="button" className="chip" aria-pressed={review} onClick={() => setParams({ show: "review" })}>원본 확인</button>
      </div>}
      {review && !pays.length && !items.length && <p className="nothing">확인할 자료가 없어요.</p>}
      {pays.length > 0 && (
        <section className="card month">
          <h2>받은 돈</h2>
          <ul className="rows">
            {pays.map((row) => (
              <li key={row.id}>
                <button type="button" onClick={() => row.check ? start(row) : setOpen({ type: "pay", id: row.id })}>
                  <Tile look={PAY_LOOK} />
                  <span className="row-main"><b>{row.payer || PAY_KIND[row.kind]}</b><span>{PAY_KIND[row.kind]} · <span className="whole">{row.dateMissing ? "귀속일 미확인" : monthOf(row.date)}</span></span></span>
                  <span className="row-side"><b>{won(row.gross)}</b>{row.check ? <span className="tag warn">원본 확인</span> : !row.date.startsWith(String(book.year)) ? <span>다른 연도 · 제외</span> : <span>낸 소득세 {won(row.tax)}</span>}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {(!review || items.length > 0) && <section className="card month">
        <header><h2>공제받을 것</h2>{items.length > 0 && <p>{counted === items.length ? `${items.length}가지 모두 계산에 넣었어요` : `${items.length}가지 중 ${counted}가지를 계산에 넣었어요`}</p>}</header>
        {book.items.length === 0 && <p className="nothing">간소화 PDF나 영수증을 올리면 여기에 정리돼요.</p>}
        <ul className="rows">{deductions}</ul>
        <button type="button" className="button quiet wide" onClick={() => setOpen("write")}><Plus size={18} aria-hidden /> 금액 직접 적기</button>
      </section>}
      {item && <ItemSheet item={item} onClose={() => setOpen(null)} />}
      {pay && <PaySheet pay={pay} onClose={() => setOpen(null)} />}
      {sheet}
      {open === "write" && <WriteSheet onClose={() => setOpen(null)} />}
    </>
  );
}

function DocSheet({ doc, onClose }: { doc: Doc; onClose: () => void }) {
  const remove = useDelete(onClose);
  return (
    <Sheet title={doc.name} onClose={onClose}>
      <p className="note">처음 읽은 값이에요. 수정한 값은 정리된 내역에서 확인하세요.</p>
      <p className={clsx("vat-line", doc.status === "done" && "ok")}>{doc.message} <FileCorrection doc={doc} /></p>
      {doc.fields.length > 0 && <dl className="read">{doc.fields.map((field) => <div key={field.label}><dt>{field.label}</dt><dd>{field.value}</dd></div>)}</dl>}
      <Original docs={[doc]} />
      <button type="button" className="button danger" onClick={() => void remove(`/api/documents/${doc.id}`, "파일과 읽은 내용을")}><Trash2 size={18} aria-hidden /> 파일과 읽은 내용 지우기</button>
    </Sheet>
  );
}

function Docs({ docs }: { docs: Doc[] }) {
  const { act, box } = useBox();
  const linked = new Set<string>(), flippable = new Set<string>();
  if (box.mode === "business" && docs.some(d => d.unsure)) {
    for (const row of box.business.entries) for (const id of row.docIds) {
      linked.add(id);
      if (!row.edited && row.docIds.length === 1) flippable.add(id);
    }
  }
  const [openId, setOpenId] = useState<string | null>(null);
  const open = docs.find((doc) => doc.id === openId);
  if (docs.length === 0) return <p className="nothing">아직 올린 파일이 없어요.</p>;
  return (
    <>
      <ul className="card rows docs">
        {[...docs].sort((a, b) => Number(b.status === "failed") - Number(a.status === "failed")).map((doc) => {
          return (
            <li key={doc.id}>
              <button type="button" onClick={() => setOpenId(doc.id)}>
                <Tile look={fileLook(doc.ext)} />
                <span className="row-main"><b>{doc.name}</b><span className={doc.status === "failed" ? "bad" : undefined}>{doc.status === "failed" ? "" : `${DOC_LABEL[doc.type]} · `}{doc.message}</span></span>
                <ChevronRight size={20} aria-hidden />
              </button>
              {doc.unsure && (
                <div className="unsure">
                  <span>{flippable.has(doc.id) ? "이 목록은 쓴 돈인가요, 판 돈인가요?" : "고치거나 합친 거래는 하나씩 확인해 주세요."}</span>
                  <button type="button" className="button choice" onClick={() => void act("POST", `/api/documents/${doc.id}/sure`)}>{flippable.has(doc.id) ? "쓴 돈" : "확인했어요"}</button>
                  {flippable.has(doc.id) ? <button type="button" className="button choice" onClick={() => void act("POST", `/api/documents/${doc.id}/flip`, undefined, "판 돈으로 바꿨어요")}>판 돈</button>
                    : linked.has(doc.id) && <Link className="text-link" to={"/files?doc="+encodeURIComponent(doc.id)}>이 파일의 거래 확인</Link>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {open && <DocSheet doc={open} onClose={() => setOpenId(null)} />}
    </>
  );
}

export function FilesPage() {
  const { box } = useBox();
  const [writing, setWriting] = useState(false);
  const personal = box.mode === "personal";
  const docs = personal ? box.personal.docs : box.business.docs;
  const wait = docs.some((doc) => doc.unsure || doc.status === "failed");
  const [params, setParams] = useSearchParams();
  const tab = params.get("show") === "docs" ? "docs" : "read";
  return (
    <div className="page">
      <header className="page-head"><h1>자료</h1></header>
      <section className="card">
        <div className="file-actions">
          <UploadButton />
          <HometaxButton />
          {!personal && <CashButton onClick={() => setWriting(true)} />}
        </div>
        <HometaxPanel />
        <Link className="text-link" to="/workflow/evidence">증빙·가져오기 작업대</Link>
      </section>
      {!personal && writing && <CashEntry onClose={() => setWriting(false)} />}
      <UploadReportCard />
      <Segmented label="보기" value={tab} onChange={(next) => setParams(next === "docs" ? { show: "docs" } : {})} options={[{ value: "read", label: personal ? "정리된 내용" : "거래" }, { value: "docs", label: `올린 파일 ${docs.length}${wait ? " · 확인 필요" : ""}` }]} />
      {tab === "docs" ? <Docs docs={docs} /> : personal ? <PersonalItems /> : <Entries />}
    </div>
  );
}
