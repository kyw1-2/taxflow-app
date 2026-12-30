import { type FormEvent, useState } from "react";
import { ExternalLink, Search } from "lucide-react";
import { toast } from "sonner";
import { call } from "../lib/box";
import { ArticleSheet, articleTitle } from "../ui/savings";

interface Law { documentTitle: string; key: string; heading: string; snippet: string }
interface Answer { id: string; title: string; docNo: string; registeredAt: string; snippet: string; sourceUrl: string }

export function LawPage() {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ law: Law[]; qa: Answer[] } | null>(null);
  const [open, setOpen] = useState<Law | null>(null);
  const search = (event: FormEvent) => {
    event.preventDefault();
    if (!query.trim()) return;
    call<{ law: Law[]; qa: Answer[] }>("GET", `/api/law?${new URLSearchParams({ q: query })}`).then(setFound, (error: Error) => toast.error(error.message));
  };
  return (
    <div className="page">
      <header className="page-head"><h1>세법 조문과 국세청 답변 찾기</h1></header>
      <form className="inline-form" onSubmit={search} role="search">
        <label className="search"><Search size={20} aria-hidden /><input type="search" aria-label="찾을 말" placeholder="예: 접대비 매입세액" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        <button className="button" type="submit">찾기</button>
      </form>
      {found && found.law.length + found.qa.length === 0 && <p className="nothing">맞는 내용이 없어요. 낱말을 줄여서 다시 찾아 보세요.</p>}
      {found && found.law.length > 0 && (
        <section className="card">
          <h2>법 조문</h2>
          <ul className="results">
            {found.law.map((item) => <li key={`${item.documentTitle}${item.key}`}><button type="button" onClick={() => setOpen(item)}><b>{articleTitle(item.documentTitle, item.key, item.heading)}</b><span>{item.snippet}</span></button></li>)}
          </ul>
        </section>
      )}
      {found && found.qa.length > 0 && (
        <section className="card">
          <h2>국세청 답변</h2>
          <ul className="results">
            {found.qa.map((item) => <li key={item.id}><a href={item.sourceUrl} target="_blank" rel="noreferrer"><b>{item.title} <ExternalLink size={15} aria-hidden /></b><span>{item.snippet}</span><small>{item.docNo} · {item.registeredAt}</small></a></li>)}
          </ul>
        </section>
      )}
      {open && <ArticleSheet law={open.documentTitle} article={open.key} onClose={() => setOpen(null)} />}
    </div>
  );
}
