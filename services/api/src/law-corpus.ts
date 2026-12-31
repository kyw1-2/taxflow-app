import { readFile } from "node:fs/promises";
import path from "node:path";
import { withoutHistory } from "@taxflow/tax-core";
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

// 흔히 쓰는 말과 법에 적힌 말. 법 조문에는 왼쪽 말이 나오지 않는다.
const LEGAL_WORDS: [RegExp, string][] = [
  [/접대비/g, "기업업무추진비"], [/노란\s*우산(\s*공제)?/g, "공제부금"], [/간이\s*영수증|적격\s*증빙/g, "증명서류 수취"],
  [/차량\s*유지비|업무용\s*차(량|(?=\s|$))/g, "업무용승용차"], [/알바비|아르바이트비/g, "일용근로자"], [/식대|밥값/g, "식사대"], [/경조사비|축의금|부의금/g, "경조금"],
  [/실손\s*보험금|실비\s*보험금/g, "실손의료보험금"], [/(중도\s*)?퇴사/g, "중도 퇴직"], [/학원비/g, "학원 수강료"], [/전세\s*자금\s*대출|전세\s*대출/g, "주택임차자금 차입금"],
  [/주택\s*담보\s*대출/g, "장기주택저당차입금"], [/^\s*부모님?\s*$/g, "직계존속 공제"], [/부모님|(?<!한)부모(?=\s|$)/g, "직계존속"], [/결혼(?!식)/g, "혼인"],
];

/** "접대비"처럼 흔히 쓰는 말을 법에 적힌 말로 바꾼다. */
export function legalWords(query: string): string {
  return LEGAL_WORDS.reduce((text, [word, legal]) => text.replace(word, legal), query);
}

// 개인과 개인사업자가 쓰는 앱이라 법인세·관세보다 먼저 보여 준다.
const COMMON_LAWS = new Set(["소득세법", "부가가치세법", "조세특례제한법"]);

// 회사(법인)에만 쓰는 법. 찾는 말에 ‘법인’이 없으면 맨 뒤에 보여 준다.
const COMPANY_LAWS = new Set(["법인세법"]);
const KIND_SCORE = { law: 4, decree: 2, rule: 0 } as const;

function countOf(text: string, token: string): number {
  return text.split(token).length - 1;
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
  const start = Math.max(0, index - 30);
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
      if (COMMON_LAWS.has(document.baseTitle)) score += 10;
      score += KIND_SCORE[document.kind];
      // 제목에 없어도 그 말을 여러 번 다루는 조문이 있다(의료비 → 제59조의4 특별세액공제).
      const body = article.text.toLowerCase();
      score += Math.min(6, ...tokens.map((token) => countOf(body, token)));
      if (COMPANY_LAWS.has(document.baseTitle) && !query.includes("법인")) score -= 100;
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
        snippet: snippetAround(withoutHistory(article.text) || article.heading, tokens),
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
