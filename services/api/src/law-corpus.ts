import { readFile } from "node:fs/promises";
import path from "node:path";
import { REPO_ROOT } from "./store";

export interface CorpusArticle {
  key: string;
  heading: string;
  title: string;
  text: string;
}

export interface CorpusDocument {
  id: string;
  lawId: string;
  baseTitle: string;
  title: string;
  kind: "law" | "decree" | "rule";
  lsiSeq: string;
  lsId: string;
  effectiveLabel: string;
  promulgationLabel: string;
  fetchedUrl: string;
  sourceHash: string;
  articleCount: number;
  articles: CorpusArticle[];
}

export interface LawCorpus {
  corpusVersion: string;
  syncedAt: string;
  source: string;
  sourceBaseUrl: string;
  requestedDocuments: number;
  documentCount: number;
  lawCount: number;
  baseLawCount: number;
  decreeCount: number;
  ruleCount: number;
  articleCount: number;
  documents: CorpusDocument[];
  errors: Array<{ title: string; message: string }>;
}

export interface CorpusDocumentSummary {
  id: string;
  lawId: string;
  title: string;
  baseTitle: string;
  kind: CorpusDocument["kind"];
  effectiveLabel: string;
  promulgationLabel: string;
  articleCount: number;
}

export interface CorpusMetadata {
  corpusVersion: string;
  syncedAt: string;
  source: string;
  sourceBaseUrl: string;
  documentCount: number;
  lawCount: number;
  baseLawCount: number;
  decreeCount: number;
  ruleCount: number;
  articleCount: number;
  documents: CorpusDocumentSummary[];
}

export interface CorpusSearchResult {
  documentId: string;
  lawId: string;
  documentTitle: string;
  baseTitle: string;
  kind: CorpusDocument["kind"];
  effectiveLabel: string;
  promulgationLabel: string;
  key: string;
  heading: string;
  title: string;
  snippet: string;
  score: number;
  sourceHash: string;
}

const CORPUS_PATH = path.join(REPO_ROOT, "data", "law-corpus.json");
let corpusPromise: Promise<LawCorpus | null> | null = null;

export function loadLawCorpus(): Promise<LawCorpus | null> {
  if (!corpusPromise) {
    corpusPromise = readFile(CORPUS_PATH, "utf8")
      .then((raw) => JSON.parse(raw) as LawCorpus)
      .catch(() => null);
  }
  return corpusPromise;
}

export async function getCorpusMetadata(): Promise<CorpusMetadata | null> {
  const corpus = await loadLawCorpus();
  if (!corpus) return null;
  return {
    corpusVersion: corpus.corpusVersion,
    syncedAt: corpus.syncedAt,
    source: corpus.source,
    sourceBaseUrl: corpus.sourceBaseUrl,
    documentCount: corpus.documentCount,
    lawCount: corpus.lawCount,
    baseLawCount: corpus.baseLawCount,
    decreeCount: corpus.decreeCount,
    ruleCount: corpus.ruleCount,
    articleCount: corpus.articleCount,
    documents: corpus.documents.map((document) => ({
      id: document.id,
      lawId: document.lawId,
      title: document.title,
      baseTitle: document.baseTitle,
      kind: document.kind,
      effectiveLabel: document.effectiveLabel,
      promulgationLabel: document.promulgationLabel,
      articleCount: document.articleCount,
    })),
  };
}

function cleanQuery(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[「」『』"'“”‘’()[\],.:]/g, " ")
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 1)
    .slice(0, 6);
}

function snippetAround(text: string, tokens: string[]): string {
  const lower = text.toLowerCase();
  let index = -1;
  for (const token of tokens) {
    index = lower.indexOf(token);
    if (index >= 0) break;
  }
  if (index < 0) return text.slice(0, 240);
  const start = Math.max(0, index - 90);
  const end = Math.min(text.length, index + 230);
  return `${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`;
}

export async function searchLawCorpus(
  query: string,
  options: { limit?: number; lawId?: string } = {},
): Promise<{ query: string; total: number; results: CorpusSearchResult[] }> {
  const corpus = await loadLawCorpus();
  const tokens = cleanQuery(query);
  if (!corpus || tokens.length === 0) {
    return { query, total: 0, results: [] };
  }
  const limit = Math.min(20, Math.max(1, options.limit ?? 8));
  const matches: CorpusSearchResult[] = [];

  for (const document of corpus.documents) {
    if (options.lawId && document.lawId !== options.lawId) continue;
    const documentHaystack = `${document.title} ${document.baseTitle}`.toLowerCase();
    for (const article of document.articles) {
      const articleHaystack =
        `${article.key} ${article.heading} ${article.title} ${article.text}`.toLowerCase();
      const haystack = `${documentHaystack} ${articleHaystack}`;
      if (!tokens.every((token) => haystack.includes(token))) continue;
      let score = 0;
      for (const token of tokens) {
        if (article.key.toLowerCase().replace(/\s+/g, "") === token) score += 20;
        else if (article.heading.toLowerCase().includes(token)) score += 9;
        else if (article.title.toLowerCase().includes(token)) score += 5;
        else if (documentHaystack.includes(token)) score += 2;
        else score += 1;
      }
      matches.push({
        documentId: document.id,
        lawId: document.lawId,
        documentTitle: document.title,
        baseTitle: document.baseTitle,
        kind: document.kind,
        effectiveLabel: document.effectiveLabel,
        promulgationLabel: document.promulgationLabel,
        key: article.key,
        heading: article.heading,
        title: article.title,
        snippet: snippetAround(article.text || article.heading, tokens),
        score,
        sourceHash: document.sourceHash,
      });
    }
  }

  matches.sort(
    (left, right) =>
      right.score - left.score ||
      left.documentTitle.localeCompare(right.documentTitle, "ko") ||
      left.key.localeCompare(right.key, "ko", { numeric: true }),
  );
  return { query, total: matches.length, results: matches.slice(0, limit) };
}

/** "소득세법", "제59조의3" 으로 조문 하나를 찾는다. */
export async function getArticle(title: string, key: string) {
  const corpus = await loadLawCorpus();
  const document = corpus?.documents.find((item) => item.title === title);
  const article = document?.articles.find((item) => item.key === key);
  if (!document || !article) return null;
  return {
    law: title,
    article: key,
    heading: article.heading,
    text: article.text,
    effective: document.effectiveLabel,
    url: `https://www.law.go.kr/법령/${encodeURIComponent(title.replace(/\s/g, ""))}/${encodeURIComponent(key)}`,
  };
}
