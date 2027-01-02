import { useRef, useState } from "react";
import { ExternalLink, Search } from "lucide-react";
import { toast } from "sonner";
import { call, useBox } from "../lib/box";
import { ArticleSheet, articleTitle, Marked } from "../ui/savings";

interface Law { documentTitle: string; key: string; heading: string; snippet: string }
interface Answer { id: string; title: string; docNo: string; registeredAt: string; snippet: string; sourceUrl: string }

interface Found { law: Law[]; qa: Answer[]; legal?: string; unavailable?: ("law"|"qa")[] }

// 개인과 사업자가 찾는 말이 다르다. 시험(law-search.test.ts)에서 모두 맞는 조문을 찾는다.
const EXAMPLES = {
  personal: ["월세 세액공제", "의료비 세액공제", "신용카드 소득공제", "교육비 세액공제", "연금저축", "부모님 공제"],
  business: ["접대비", "차량 유지비", "월세 세액공제", "인적공제", "간이영수증", "노란우산"],
};

export function LawPage() {
  const mode = useBox().box.mode === "personal" ? "personal" : "business";
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const [open, setOpen] = useState<Law | null>(null);
  const [asked, setAsked] = useState("");
  const latest = useRef(0);
  const search = (text: string) => {
    const q = text.trim();
    if (!q) return;
    setQuery(q);
    // 먼저 찾은 말의 늦은 답이 나중에 찾은 말의 결과를 덮지 않는다.
    const turn = ++latest.current;
    call<Found>("GET", `/api/law?${new URLSearchParams({ q })}`).then(result => { if (turn === latest.current) { setFound(result); setAsked(q); } },
      (error: Error) => { if (turn === latest.current) toast.error(error.message); });
  };
  const words = found ? (found.legal ?? asked).split(/\s+/) : [];
  const unavailable=found?.unavailable??[];
  const none = found && !unavailable.length && found.law.length + found.qa.length === 0;
  return (
    <div className="page">
      <header className="page-head"><h1>세법 조문과 국세청 답변 찾기</h1></header>
      <form className="inline-form law-search" onSubmit={event => { event.preventDefault(); search(query); }} role="search">
        <label className="search"><Search size={20} aria-hidden /><input type="search" aria-label="찾을 말" placeholder={mode === "personal" ? "예: 안경 의료비" : "예: 접대비 매입세액"} value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        <button className="button" type="submit">찾기</button>
      </form>
      {found?.legal && !none && <p role="status">법에 적힌 말로 바꿔 찾았어요: {found.legal}</p>}
      {unavailable.length > 0 && <p role="status">{unavailable.map(source=>source==="law"?"법령 자료":"국세청 답변 자료").join("·")}를 읽지 못했어요. 읽힌 자료만 표시해요. <button type="button" className="chip" onClick={()=>search(asked)}>다시 찾기</button></p>}
      {none && <p role="status">‘{asked}’에 맞는 내용이 없어요. 낱말을 줄이거나 아래 말로 찾아 보세요.</p>}
      {(!found || none) && <div className="chips wrap" role="group" aria-label="자주 찾는 말">
        {EXAMPLES[mode].map(text => <button type="button" className="chip" key={text} onClick={() => search(text)}>{text}</button>)}
      </div>}
      {found && found.law.length > 0 && (
        <section className="card">
          <h2>법 조문</h2>
          <ul className="results">
            {found.law.map((item) => <li key={`${item.documentTitle}${item.key}`}><button type="button" onClick={() => setOpen(item)}><b>{articleTitle(item.documentTitle, item.key, item.heading)}</b><span><Marked text={item.snippet} words={words} /></span></button></li>)}
          </ul>
        </section>
      )}
      {found && found.qa.length > 0 && (
        <section className="card">
          <h2>국세청 답변</h2>
          <ul className="results">
            {found.qa.map((item) => <li key={item.id}><a href={item.sourceUrl} target="_blank" rel="noreferrer"><b>{item.title} <ExternalLink size={15} aria-hidden /></b><span><Marked text={item.snippet} words={words} /></span><small>{item.docNo} · {item.registeredAt}</small></a></li>)}
          </ul>
        </section>
      )}
      {open && <ArticleSheet law={open.documentTitle} article={open.key} words={words} onClose={() => setOpen(null)} />}
    </div>
  );
}
