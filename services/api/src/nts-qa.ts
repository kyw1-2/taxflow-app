import { readFile } from "node:fs/promises";
import path from "node:path";
import { REPO_ROOT } from "./store";

export interface NtsQaDocument {
  id: string;
  title: string;
  taxType: string;
  docNo: string;
  registeredAt: string;
  summary: string;
  answer: string;
  issueTags: string[];
  relatedLaws: string[];
  sourceUrl: string;
}

export interface NtsQaCorpus {
  qaVersion: string;
  syncedAt: string;
  source: string;
  sourceBaseUrl: string;
  scannedCount: number;
  documentCount: number;
  categoryCounts: Record<string, number>;
  documents: NtsQaDocument[];
}

export interface NtsQaMetadata {
  qaVersion: string;
  syncedAt: string;
  source: string;
  documentCount: number;
  scannedCount: number;
  categoryCounts: Record<string, number>;
}

export interface NtsQaSearchResult {
  id: string;
  title: string;
  taxType: string;
  docNo: string;
  registeredAt: string;
  summary: string;
  snippet: string;
  relatedLaws: string[];
  issueTags: string[];
  sourceUrl: string;
  score: number;
}

const QA_PATH = path.join(REPO_ROOT, "data", "nts-qa.json");
let qaPromise: Promise<NtsQaCorpus | null> | null = null;

export function loadNtsQa(): Promise<NtsQaCorpus | null> {
  if (!qaPromise) {
    qaPromise = readFile(QA_PATH, "utf8")
      .then((raw) => JSON.parse(raw) as NtsQaCorpus)
      .catch(() => null);
  }
  return qaPromise;
}

export async function getNtsQaMetadata(): Promise<NtsQaMetadata | null> {
  const qa = await loadNtsQa();
  if (!qa) return null;
  return {
    qaVersion: qa.qaVersion,
    syncedAt: qa.syncedAt,
    source: qa.source,
    documentCount: qa.documentCount,
    scannedCount: qa.scannedCount,
    categoryCounts: qa.categoryCounts,
  };
}

export function formatNtsDate(value: string): string {
  if (/^\d{8}$/.test(value)) {
    return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
  }
  return value;
}

export interface NtsQaTreatmentRef {
  docNo: string;
  title: string;
  registeredAt: string;
  summary: string;
  relatedLaws: string[];
  sourceUrl: string;
}

export async function getNtsQaByDocNo(
  docNo: string,
): Promise<NtsQaTreatmentRef | null> {
  const qa = await loadNtsQa();
  const doc = qa?.documents.find((item) => item.docNo === docNo);
  if (!doc) return null;
  return {
    docNo: doc.docNo,
    title: doc.title,
    registeredAt: formatNtsDate(doc.registeredAt),
    summary: doc.summary,
    relatedLaws: doc.relatedLaws,
    sourceUrl: doc.sourceUrl,
  };
}

export function snippet(text: string, tokens: string[]): string {
  const lower = text.toLowerCase();
  let index = -1;
  for (const token of tokens) {
    index = lower.indexOf(token);
    if (index >= 0) break;
  }
  if (index < 0) return text.slice(0, 260);
  const start = Math.max(0, index - 30);
  const end = Math.min(text.length, index + 230);
  return `${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`;
}

export async function searchNtsQa(
  query: string,
  options: { limit?: number; taxType?: string } = {},
): Promise<{ query: string; total: number; results: NtsQaSearchResult[] }> {
  const qa = await loadNtsQa();
  const tokens = query
    .toLowerCase()
    .replace(/[「」『』"'“”‘’()[\],.:]/g, " ")
    .split(/\s+/)
    .map((token) => token.trim())
    .filter(Boolean)
    .slice(0, 6);
  if (!qa || tokens.length === 0) {
    return { query, total: 0, results: [] };
  }
  const limit = Math.min(20, Math.max(1, options.limit ?? 6));
  const strictMatches: NtsQaSearchResult[] = [];
  const relaxedMatches: NtsQaSearchResult[] = [];
  for (const item of qa.documents) {
    if (options.taxType && item.taxType !== options.taxType) continue;
    const title = item.title.toLowerCase();
    const summary = item.summary.toLowerCase();
    const answer = item.answer.toLowerCase();
    const laws = item.relatedLaws.join(" ").toLowerCase();
    const haystack = `${title} ${summary} ${answer} ${laws} ${item.docNo} ${item.taxType}`;
    const allMatch = tokens.every((token) => haystack.includes(token));
    // 한 낱말만 같은 답변은 묻는 것과 상관없는 때가 많다. 셋 이상을 적었을 때 하나까지만 빠져도 된다.
    const missing = tokens.filter((token) => !haystack.includes(token)).length;
    if (missing > (tokens.length >= 3 ? 1 : 0)) continue;
    let score = 0;
    for (const token of tokens) {
      if (title.includes(token)) score += 8;
      if (laws.includes(token)) score += 5;
      if (summary.includes(token)) score += 3;
      if (answer.includes(token)) score += 2;
      if (item.taxType.toLowerCase().includes(token)) score += 2;
    }
    if (!allMatch) score -= 4;
    if (item.taxType === "법인세" && !query.includes("법인")) score -= 100;
    const result = {
      id: item.id,
      title: item.title,
      taxType: item.taxType,
      docNo: item.docNo,
      registeredAt: formatNtsDate(item.registeredAt),
      summary: item.summary,
      snippet: snippet(
        item.answer.length > 30 ? item.answer : item.summary,
        tokens,
      ),
      relatedLaws: item.relatedLaws,
      issueTags: item.issueTags,
      sourceUrl: item.sourceUrl,
      score,
    };
    if (allMatch) strictMatches.push(result);
    else relaxedMatches.push(result);
  }
  const matches = strictMatches.length > 0 ? strictMatches : relaxedMatches;
  matches.sort(
    (left, right) =>
      right.score - left.score ||
      right.registeredAt.localeCompare(left.registeredAt),
  );
  return { query, total: matches.length, results: matches.slice(0, limit) };
}
