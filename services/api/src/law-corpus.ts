import { readFile } from "node:fs/promises";
import path from "node:path";
import { withoutHistory } from "@taxflow/tax-core";
import { REPO_ROOT } from "./store";
import { corpusLoader } from "./corpus-loader";
import { validatedLawCorpus } from "./reference-corpus";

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
export const loadLawCorpus = corpusLoader<LawCorpus>(async () =>
  validatedLawCorpus(JSON.parse(await readFile(CORPUS_PATH, "utf8"))));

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
  // 하지 않았거나 늦었을 때를 묻는 말은 가산세 조문으로 간다.
  [/(전자)?세금\s*계산서\s*(를\s*)?(안|못|늦게|지연|미발급)(\s.*|$)/g, "부가가치세 세금계산서 가산세"], [/현금\s*영수증\s*(을\s*)?(안|못)(\s.*|$)/g, "현금영수증 발급 가산세"],
  [/장부\s*(를\s*)?(안|못)(\s.*|$)|^\s*무기장(\s*가산세)?\s*$/g, "장부의 기록 불성실 가산세"], [/사업자\s*등록\s*(을\s*)?(안|못|늦게)(\s.*|$)/g, "사업자등록 가산세"],
  [/^\s*(세금\s*)?신고\s*(를\s*)?(안|못)(\s.*|$)|^\s*무신고\s*$/g, "무신고가산세"], [/^\s*(늦게\s*신고.*|신고\s*늦게.*|기한\s*후\s*신고)$/g, "기한 후 신고"],
  [/매입\s*세액\s*불공제/g, "공제하지 아니하는 매입세액"], [/경정\s*청구|세금\s*돌려\s*받\S*/g, "경정 등의 청구"], [/세금\s*나눠\s*내\S*/g, "분납"],
  [/부가(가치)?세\s*(확정\s*)?(신고|납부|내는)(\s.*|$)/g, "부가가치세 확정신고와 납부"], [/부가세/g, "부가가치세"], [/(종소세|종합\s*소득세)(\s*신고)?(\s*(기한|기간|언제))?\s*$/g, "종합소득과세표준 확정신고"],
  [/면세\s*사업자/g, "공급에 대한 면세"], [/예정\s*고지/g, "예정신고와 납부"], [/연말\s*정산\s*(을\s*)?(안|못)(\s.*|$)/g, "연말정산"],
  [/중소기업\s*청년(\s*(소득세\s*)?감면)?|^\s*청년\s*(소득세\s*)?감면\s*$/g, "중소기업 취업자 감면"], [/창업하면(\s*세금)?/g, "창업"],
  [/체크\s*카드/g, "직불카드"], [/월세\s*소득\s*공제/g, "월세 세액공제"], [/(대학(교)?\s*)?등록금/g, "교육비"], [/아이(?=\s|$)/g, "자녀"], [/출산\s*(세액)?\s*공제/g, "자녀세액공제 입양"],
  [/장애인\s*공제/g, "추가공제 장애인"], [/한\s*부모(\s*공제)?/g, "추가공제"], [/주담대/g, "장기주택저당차입금"], [/아이알피|irp/gi, "퇴직연금계좌"], [/출산\s*휴가/g, "출산전후휴가"],
  [/정치\s*후원금/g, "정치자금"], [/4대\s*보험(료)?/g, "사회보험료"], [/프리랜서|3\.3\s*%?/g, "원천징수대상 사업소득"], [/직원\s*(월급|급여)/g, "근로소득 원천징수"], [/월급/g, "급여"], [/건강\s*보험료/g, "특별소득공제 국민건강보험법"],
  [/권리금(\s*세금)?/g, "기타소득 영업권"], [/외상값|(못|안)\s*받은\s*돈|떼인\s*돈/g, "대손금"], [/적자/g, "결손금"], [/비트코인|코인/g, "가상자산"], [/집\s*팔\s*때|양도세/g, "양도소득"],
  [/^\s*(차량|자동차|기름값|주유비|주차비)\s*$/g, "업무용승용차"], [/^\s*(광고비|통신비|(휴대폰|전화|인터넷)\s*요금|택배비|(배달앱\s*)?수수료|상가\s*월세|비품|이자\s*비용)\s*$/g, "사업소득의 필요경비의 계산"],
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
const COMMON_LAWS = new Set(["소득세법", "부가가치세법", "조세특례제한법", "국세기본법"]);

// 회사(법인)에만 쓰는 법. 찾는 말에 ‘법인’이 없으면 맨 뒤에 보여 준다.
const COMPANY_LAWS = new Set(["법인세법"]);
const KIND_SCORE = { law: 4, decree: 2, rule: 0 } as const;

// Scores cap occurrences at six. Stop searching as soon as additional matches cannot affect the ranking.
function countUpTo(text: string, token: string, cap: number): number {
  let from = 0, count = 0;
  while (count < cap) {
    const next = text.indexOf(token, from);
    if (next < 0) break;
    count++;
    from = next + token.length;
  }
  return count;
}

const titleOrder = new Intl.Collator("ko").compare;
const articleOrder = new Intl.Collator("ko", { numeric: true }).compare;
type Match = { document: CorpusDocument; article: CorpusArticle; score: number };
const compare = (a: Match, b: Match) => b.score - a.score ||
  titleOrder(a.document.title, b.document.title) || articleOrder(a.article.key, b.article.key);

function prepare(article: CorpusArticle) {
  const key = article.key.toLowerCase();
  return { key, compactKey: key.replace(/\s+/g, ""), heading: article.heading.toLowerCase(),
    title: article.title.toLowerCase(), body: article.text.toLowerCase() };
}
const normalized = new WeakMap<CorpusArticle, ReturnType<typeof prepare>>();
function searchable(article: CorpusArticle) {
  let fields = normalized.get(article);
  if (!fields) { fields = prepare(article); normalized.set(article, fields); }
  return fields;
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
  const best: Match[] = [];
  let total = 0;
  for (const document of corpus.documents) {
    if (options.lawId && document.lawId !== options.lawId) continue;
    const docTitle = `${document.title} ${document.baseTitle}`.toLowerCase();
    const lookups = tokens.map(token => ({ token, inDoc: docTitle.includes(token), base: document.baseTitle === `${token}법` }));
    const baseScore = KIND_SCORE[document.kind] + (COMMON_LAWS.has(document.baseTitle) ? 10 : 0)
      - (COMPANY_LAWS.has(document.baseTitle) && !query.includes("법인") ? 100 : 0);
    for (const article of document.articles) {
      const { key, compactKey, heading, title, body } = searchable(article);
      if (!lookups.every(({ token, inDoc }) => inDoc || key.includes(token) || heading.includes(token) || title.includes(token) || body.includes(token))) continue;
      total++;
      let score = baseScore, occurrences = 6;
      for (const { token, inDoc, base } of lookups) {
        score += compactKey === token ? 20 : base ? 21 : heading.includes(token) ? 9 : title.includes(token) ? 5 : inDoc ? 2 : 1;
        occurrences = countUpTo(body, token, occurrences);
      }
      score += occurrences;
      // Keep stable input order for exact ties. Only the returned rows need display snippets.
      const found = { document, article, score };
      if (best.length === limit && compare(found, best[limit - 1]!) >= 0) continue;
      const pos = best.findIndex(item => compare(found, item) < 0);
      best.splice(pos < 0 ? best.length : pos, 0, found);
      if (best.length > limit) best.pop();
    }
  }
  return { query, total, results: best.map(({ document, article, score }) => ({
    documentId: document.id, lawId: document.lawId, documentTitle: document.title, baseTitle: document.baseTitle,
    kind: document.kind, effectiveLabel: document.effectiveLabel, promulgationLabel: document.promulgationLabel,
    key: article.key, heading: article.heading, title: article.title,
    snippet: snippetAround(withoutHistory(article.text) || article.heading, tokens), score, sourceHash: document.sourceHash,
  })) };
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
