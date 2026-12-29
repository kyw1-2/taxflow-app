import { useMemo, useState } from "react";
import { ChevronRight, CircleAlert, FileSpreadsheet, FileText, Image, Plus, Search, Trash2 } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import clsx from "clsx";
import {
  type DeductCategory, type DeductItem, type Doc, type Entry, type Pay,
  ACCOUNTS, DEDUCT_CATEGORIES, DEDUCT_LABEL, DOC_LABEL, EVIDENCE_LABEL, EXPENSE_ACCOUNTS, itemLabel, itemStatus, vatStatus,
} from "@taxflow/tax-core";
import { useBox } from "../lib/box";
import { comma, day, monthOf, toNumber, won } from "../lib/format";
import { Field, MoneyForm, Segmented, Sheet } from "../ui/base";
import { UploadButton, UploadReportCard } from "../ui/upload";

const PREVIEW = new Set(["jpg", "jpeg", "png", "webp", "gif", "bmp", "heic", "pdf"]);

/** 올린 원본. 예시 자료와 표 파일은 그림이 없다. */
function Original({ docs }: { docs: Doc[] }) {
  const doc = docs.find((item) => PREVIEW.has(item.ext) && item.size > 0);
  if (!doc) return null;
  const url = `/api/documents/${doc.id}/file`;
  return (
    <figure className="original">
      {doc.ext === "pdf" ? <iframe src={url} title={doc.name} /> : <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={`${doc.name} 원본`} /></a>}
    </figure>
  );
}

function EntrySheet({ entry, onClose }: { entry: Entry; onClose: () => void }) {
  const { box, act } = useBox();
  const { business: book } = box;
  const status = vatStatus(entry, book);
  const patch = (body: object) => act("PATCH", `/api/entries/${entry.id}`, body);
  const sale = entry.direction === "sale";
  return (
    <Sheet title={entry.merchant} onClose={onClose}>
      <p className="sheet-amount">{won(entry.total)}</p>
      <p className="note">{entry.reason}</p>
      {entry.check && <p className="alert"><CircleAlert size={18} aria-hidden />{entry.check}</p>}
      {!sale && (
        <>
          <Segmented label="누가 쓴 돈인가요" value={entry.use === "ask" ? null : entry.use} onChange={(use) => void patch({ use })} options={[{ value: "business", label: "업무용" }, { value: "personal", label: "개인용" }]} />
          <label className="field">
            <span>무엇에 쓴 돈인가요</span>
            <select value={entry.account} onChange={(event) => void patch({ account: event.target.value })}>
              {EXPENSE_ACCOUNTS.map((code) => <option key={code} value={code}>{ACCOUNTS[code].label}</option>)}
            </select>
          </label>
          <p className={clsx("vat-line", status.ok && "ok")}>
            {status.ok ? `부가세 ${won(entry.vat)}을 돌려받아요.` : status.why}
          </p>
        </>
      )}
      <Original docs={book.docs.filter((doc) => entry.docIds.includes(doc.id))} />
      <details className="more">
        <summary>읽은 값 고치기</summary>
        <Field label="거래처" value={entry.merchant} onSave={(merchant) => patch({ merchant })} />
        <Field label="날짜" type="date" value={entry.date} onSave={(date) => patch({ date })} />
        <Field label="공급가액" money value={comma(entry.supply)} onSave={(value) => patch({ supply: toNumber(value) })} />
        <Field label="부가세" money value={comma(entry.vat)} onSave={(value) => patch({ vat: toNumber(value) })} />
        <label className="field">
          <span>증빙</span>
          <select value={entry.evidence} onChange={(event) => void patch({ evidence: event.target.value })}>
            {Object.entries(EVIDENCE_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <Segmented label="판 돈인가요, 쓴 돈인가요" value={entry.direction} onChange={(direction) => void patch({ direction })} options={[{ value: "purchase", label: "쓴 돈" }, { value: "sale", label: "판 돈" }]} />
      </details>
      <button type="button" className="button danger" onClick={() => { onClose(); void act("DELETE", `/api/entries/${entry.id}`, undefined, "거래를 지웠어요"); }}><Trash2 size={18} aria-hidden /> 이 거래 지우기</button>
    </Sheet>
  );
}

type Show = "all" | "review" | "deduct" | "blocked" | "sale" | "simple_receipt" | "asset";
const SHOWS: { value: Show; label: string }[] = [
  { value: "all", label: "전체" }, { value: "review", label: "확인할 것" }, { value: "deduct", label: "부가세 공제" }, { value: "blocked", label: "공제 안 됨" }, { value: "sale", label: "판 돈" },
];
const STEP = 100;

function Entries() {
  const { box } = useBox();
  const { business: book } = box;
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(STEP);
  const [openId, setOpenId] = useState<string | null>(null);
  const show = (params.get("show") ?? "all") as Show;
  const list = useMemo(() => {
    const word = query.trim().toLowerCase();
    return book.entries
      .filter((entry) => {
        if (word && !`${entry.merchant} ${ACCOUNTS[entry.account].label} ${entry.total}`.toLowerCase().includes(word.replaceAll(",", ""))) return false;
        if (show === "review") return entry.use === "ask" || Boolean(entry.check);
        if (show === "sale") return entry.direction === "sale";
        if (show === "deduct") return vatStatus(entry, book).ok;
        if (show === "blocked") return entry.direction === "purchase" && !vatStatus(entry, book).ok;
        if (show === "simple_receipt") return entry.evidence === "simple_receipt";
        if (show === "asset") return entry.account === "asset";
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [book, query, show]);
  const groups = new Map<string, Entry[]>();
  for (const entry of list.slice(0, limit)) groups.set(monthOf(entry.date), [...(groups.get(monthOf(entry.date)) ?? []), entry]);
  const open = book.entries.find((entry) => entry.id === openId);
  const extra = show === "simple_receipt" ? "간이영수증" : show === "asset" ? "장비·비품" : null;
  return (
    <>
      <div className="filters">
        <label className="search"><Search size={20} aria-hidden /><input type="search" aria-label="거래 찾기" placeholder="가게 이름이나 금액" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        <div className="chips" role="group" aria-label="골라 보기">
          {extra && <button type="button" className="chip" aria-pressed>{extra}</button>}
          {SHOWS.map((item) => (
            <button key={item.value} type="button" className="chip" aria-pressed={show === item.value} onClick={() => { setLimit(STEP); setParams(item.value === "all" ? {} : { show: item.value }, { replace: true }); }}>{item.label}</button>
          ))}
        </div>
      </div>
      {list.length === 0 && <p className="nothing">{book.entries.length === 0 ? "아직 거래가 없어요. 영수증을 올려 주세요." : "여기에 맞는 거래가 없어요."}</p>}
      {[...groups].map(([month, entries]) => (
        <section className="month" key={month}>
          <h2>{month}</h2>
          <ul className="rows">
            {entries.map((entry) => {
              const status = vatStatus(entry, book);
              return (
                <li key={entry.id}>
                  <button type="button" onClick={() => setOpenId(entry.id)}>
                    <span className="row-main"><b>{entry.merchant}</b><span>{day(entry.date)} · {entry.use === "personal" ? "개인" : ACCOUNTS[entry.account].label}</span></span>
                    <span className="row-side">
                      <b className={entry.direction === "sale" ? "plus" : undefined}>{entry.direction === "sale" ? "+" : ""}{won(entry.total)}</b>
                      {entry.use === "ask" || entry.check ? <span className="tag warn">확인해 주세요</span> : entry.direction === "sale" ? null : <span className={status.ok ? "ok" : undefined}>{status.ok ? `부가세 ${won(entry.vat)} 공제` : "부가세 공제 안 됨"}</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {list.length > limit && <button type="button" className="button quiet wide" onClick={() => setLimit(limit + STEP)}>{list.length - limit}건 더 보기</button>}
      {open && <EntrySheet entry={open} onClose={() => setOpenId(null)} />}
    </>
  );
}

function ItemSheet({ item, onClose }: { item: DeductItem; onClose: () => void }) {
  const { box, act } = useBox();
  const { personal: book } = box;
  const status = itemStatus(item, book);
  const patch = (body: object) => act("PATCH", `/api/items/${item.id}`, body);
  return (
    <Sheet title={item.name || itemLabel(item)} onClose={onClose}>
      <p className="sheet-amount">{won(item.amount)}</p>
      <p className={clsx("vat-line", status.ok && "ok")}>{status.why}</p>
      {!status.ok && item.category !== "none" && item.date.startsWith(String(book.year)) && (
        <button type="button" className="button" onClick={() => void patch({ keep: true })}>간소화 자료에 없어요. 넣어 주세요</button>
      )}
      <label className="field">
        <span>공제 종류</span>
        <select value={item.category} onChange={(event) => void patch({ category: event.target.value })}>
          {DEDUCT_CATEGORIES.map((category) => <option key={category} value={category}>{DEDUCT_LABEL[category]}</option>)}
        </select>
      </label>
      <Segmented label="무엇으로 냈나요" value={item.pay} onChange={(pay) => void patch({ pay })} options={[{ value: "card", label: "신용카드" }, { value: "debit", label: "체크카드" }, { value: "cash", label: "현금영수증" }]} />
      <Field label="금액" money value={comma(item.amount)} onSave={(value) => patch({ amount: toNumber(value) })} />
      <Field label="날짜" type="date" value={item.date} onSave={(date) => patch({ date })} />
      <Original docs={book.docs.filter((doc) => item.docIds.includes(doc.id))} />
      <button type="button" className="button danger" onClick={() => { onClose(); void act("DELETE", `/api/items/${item.id}`, undefined, "항목을 지웠어요"); }}><Trash2 size={18} aria-hidden /> 이 항목 지우기</button>
    </Sheet>
  );
}

function PaySheet({ pay, onClose }: { pay: Pay; onClose: () => void }) {
  const { act } = useBox();
  const money = (key: "gross" | "tax" | "pension" | "health" | "employment", label: string) =>
    <Field label={label} money value={comma(pay[key])} onSave={(value) => act("PATCH", `/api/pays/${pay.id}`, { [key]: toNumber(value) })} />;
  return (
    <Sheet title={pay.payer || "급여 자료"} onClose={onClose}>
      {money("gross", pay.kind === "freelance" ? "받은 돈(떼기 전)" : "총급여(세전)")}
      {money("tax", "뗀 소득세")}
      {pay.kind !== "freelance" && <>{money("pension", "국민연금")}{money("health", "건강보험(장기요양 포함)")}{money("employment", "고용보험")}</>}
      <button type="button" className="button danger" onClick={() => { onClose(); void act("DELETE", `/api/pays/${pay.id}`, undefined, "급여 자료를 지웠어요"); }}><Trash2 size={18} aria-hidden /> 이 자료 지우기</button>
    </Sheet>
  );
}

const WRITABLE: DeductCategory[] = ["rent", "pensionSavings", "retirementPension", "housingSavings", "insurance", "medicalSelf", "medicalFamily", "glasses", "educationSelf", "educationChild", "educationUniv", "uniform", "donation", "political", "hometown", "medicalRefund", "yellowUmbrella"];
function WriteSheet({ onClose }: { onClose: () => void }) {
  const { act } = useBox();
  const [category, setCategory] = useState<DeductCategory>("rent");
  return (
    <Sheet title="금액 직접 적기" onClose={onClose}>
      <label className="field">
        <span>무엇에 낸 돈인가요</span>
        <select value={category} onChange={(event) => setCategory(event.target.value as DeductCategory)}>
          {WRITABLE.map((item) => <option key={item} value={item}>{DEDUCT_LABEL[item]}</option>)}
        </select>
      </label>
      <MoneyForm label="올해 낸 금액" button="넣기" onSave={async (amount) => { if (await act("POST", "/api/items", { category, amount }, "계산에 넣었어요")) onClose(); }} />
      <p className="note">1년 동안 낸 돈을 모두 더해 주세요.</p>
    </Sheet>
  );
}

const PAY_KIND = { payslip: "급여명세서", yearly: "원천징수영수증", freelance: "3.3% 소득" };
function PersonalItems() {
  const { box } = useBox();
  const { personal: book } = box;
  const [open, setOpen] = useState<{ type: "item" | "pay"; id: string } | "write" | null>(null);
  const item = open !== null && open !== "write" && open.type === "item" ? book.items.find((other) => other.id === open.id) : undefined;
  const pay = open !== null && open !== "write" && open.type === "pay" ? book.pays.find((other) => other.id === open.id) : undefined;
  return (
    <>
      {book.pays.length > 0 && (
        <section className="month">
          <h2>받은 돈</h2>
          <ul className="rows">
            {[...book.pays].sort((a, b) => b.date.localeCompare(a.date)).map((row) => (
              <li key={row.id}>
                <button type="button" onClick={() => setOpen({ type: "pay", id: row.id })}>
                  <span className="row-main"><b>{row.payer || PAY_KIND[row.kind]}</b><span>{PAY_KIND[row.kind]}{row.kind === "payslip" ? ` · ${Number(row.date.slice(5, 7))}월` : ""}</span></span>
                  <span className="row-side"><b>{won(row.gross)}</b><span>뗀 소득세 {won(row.tax)}</span></span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="month">
        <h2>공제받을 것</h2>
        {book.items.length === 0 && <p className="nothing">간소화 PDF나 영수증을 올리면 여기에 정리돼요.</p>}
        <ul className="rows">
          {[...book.items].sort((a, b) => Number(itemStatus(b, book).ok) - Number(itemStatus(a, book).ok) || b.amount - a.amount).map((row) => {
            const status = itemStatus(row, book);
            return (
              <li key={row.id} className={status.ok ? undefined : "off"}>
                <button type="button" onClick={() => setOpen({ type: "item", id: row.id })}>
                  <span className="row-main"><b>{row.category === "none" ? row.name : itemLabel(row)}</b><span>{row.source === "receipt" ? `${row.name} · ${day(row.date)}` : row.name}</span></span>
                  <span className="row-side"><b>{won(row.amount)}</b>{row.check ? <span className="tag warn">확인해 주세요</span> : <span className={status.ok ? "ok" : undefined}>{status.ok ? "계산에 넣음" : "뺐어요"}</span>}</span>
                </button>
              </li>
            );
          })}
        </ul>
        <button type="button" className="button quiet wide" onClick={() => setOpen("write")}><Plus size={18} aria-hidden /> 금액 직접 적기</button>
      </section>
      {item && <ItemSheet item={item} onClose={() => setOpen(null)} />}
      {pay && <PaySheet pay={pay} onClose={() => setOpen(null)} />}
      {open === "write" && <WriteSheet onClose={() => setOpen(null)} />}
    </>
  );
}

function DocSheet({ doc, onClose }: { doc: Doc; onClose: () => void }) {
  const { act } = useBox();
  return (
    <Sheet title={doc.name} onClose={onClose}>
      <p className={clsx("vat-line", doc.status !== "failed" && "ok")}>{doc.message}</p>
      {doc.fields.length > 0 && <dl className="read">{doc.fields.map((field) => <div key={field.label}><dt>{field.label}</dt><dd>{field.value}</dd></div>)}</dl>}
      <Original docs={[doc]} />
      {doc.size > 0 && <a className="button quiet" href={`/api/documents/${doc.id}/file`} target="_blank" rel="noreferrer">원본 열기</a>}
      <button type="button" className="button danger" onClick={() => { onClose(); void act("DELETE", `/api/documents/${doc.id}`, undefined, "파일과 거기서 읽은 내용을 지웠어요"); }}><Trash2 size={18} aria-hidden /> 파일과 읽은 내용 지우기</button>
    </Sheet>
  );
}

const iconOf = (ext: string) => (["xlsx", "xls", "csv"].includes(ext) ? FileSpreadsheet : ext === "pdf" ? FileText : Image);
function Docs({ docs }: { docs: Doc[] }) {
  const { act } = useBox();
  const [openId, setOpenId] = useState<string | null>(null);
  const open = docs.find((doc) => doc.id === openId);
  if (docs.length === 0) return <p className="nothing">아직 올린 파일이 없어요.</p>;
  return (
    <>
      <ul className="rows docs">
        {[...docs].sort((a, b) => Number(b.status === "failed") - Number(a.status === "failed")).map((doc) => {
          const Icon = iconOf(doc.ext);
          return (
            <li key={doc.id}>
              <button type="button" onClick={() => setOpenId(doc.id)}>
                <Icon size={24} strokeWidth={1.7} aria-hidden />
                <span className="row-main"><b>{doc.name}</b><span className={doc.status === "failed" ? "bad" : undefined}>{doc.status === "failed" ? "" : `${DOC_LABEL[doc.type]} · `}{doc.message}</span></span>
                <ChevronRight size={20} aria-hidden />
              </button>
              {doc.unsure && (
                <div className="unsure">
                  <span>이 목록은 쓴 돈인가요, 판 돈인가요?</span>
                  <button type="button" className="button choice" onClick={() => void act("POST", `/api/documents/${doc.id}/sure`)}>쓴 돈</button>
                  <button type="button" className="button choice" onClick={() => void act("POST", `/api/documents/${doc.id}/flip`, undefined, "판 돈으로 바꿨어요")}>판 돈</button>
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
  const personal = box.mode === "personal";
  const docs = personal ? box.personal.docs : box.business.docs;
  const wait = docs.some((doc) => doc.unsure || doc.status === "failed");
  const [tab, setTab] = useState<"read" | "docs">("read");
  return (
    <div className="page">
      <header className="page-head"><h1>자료</h1></header>
      <UploadButton />
      <UploadReportCard />
      <Segmented label="보기" value={tab} onChange={setTab} options={[{ value: "read", label: personal ? "정리된 내용" : "거래" }, { value: "docs", label: `올린 파일 ${docs.length}${wait ? " · 확인 필요" : ""}` }]} />
      {tab === "docs" ? <Docs docs={docs} /> : personal ? <PersonalItems /> : <Entries />}
    </div>
  );
}
