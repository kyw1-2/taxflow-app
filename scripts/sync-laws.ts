#!/usr/bin/env tsx
/**
 * 국가법령정보센터의 공개 법령 본문을 수집해 하나의 버전 고정 코퍼스로 저장한다.
 * 공식 Open API 키가 없어도 공개 웹페이지를 순서대로 조회하며,
 * 각 문서의 lsiSeq·시행일·공포정보·원문 HTML 해시를 함께 보존한다.
 */

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import * as cheerio from "cheerio";

const BASE = "https://www.law.go.kr";
const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.join(ROOT, "data", "law-corpus.json");
// 받을 법의 목록은 지금 자료에서 읽는다. 못 받은 법은 지난 본문을 그대로 둔다.
const before: { documents: CorpusDocument[] } = JSON.parse(await readFile(OUT, "utf8"));
const LAW_CATALOG = [...new Map(before.documents.map(({ lawId, baseTitle }) => [lawId, { id: lawId, title: baseTitle }])).values()];
const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131 Safari/537.36 TaxFlowLawSync/1.0",
  "Accept-Language": "ko-KR,ko;q=0.9",
};

interface CorpusArticle {
  key: string;
  heading: string;
  title: string;
  text: string;
}

interface CorpusDocument {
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

interface SyncError {
  title: string;
  message: string;
}

function clean(text: string): string {
  return text.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchText(url: string, init?: RequestInit): Promise<string> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        ...init,
        headers: { ...HEADERS, ...(init?.headers ?? {}) },
        signal: AbortSignal.timeout(45_000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const buffer = await response.arrayBuffer();
      return new TextDecoder("utf-8").decode(buffer);
    } catch (error) {
      lastError = error;
      await sleep(700 * attempt);
    }
  }
  throw lastError instanceof Error ? lastError : new Error("fetch failed");
}

function directUrl(title: string): string {
  return `${BASE}/${encodeURIComponent("법령")}/${encodeURIComponent(title)}`;
}

async function loadDocument(
  lawId: string,
  baseTitle: string,
  kind: CorpusDocument["kind"],
): Promise<CorpusDocument | null> {
  const title =
    kind === "law"
      ? baseTitle
      : kind === "decree"
        ? `${baseTitle} 시행령`
        : `${baseTitle} 시행규칙`;
  const url = directUrl(title);
  const html = await fetchText(url);
  const $ = cheerio.load(html);
  const foundTitle = clean($("input#lsNm").attr("value") ?? $("input#lsNm").val() ?? "");
  if (!foundTitle || foundTitle !== title) {
    return null;
  }
  const lsiSeq = clean($("input#lsiSeq").val()?.toString() ?? "");
  if (!lsiSeq) return null;
  const ancYd = clean($("input#ancYd").val()?.toString() ?? "");
  const ancNo = clean($("input#ancNo").val()?.toString() ?? "");
  const efYd = clean($("input[name=efYd]").first().val()?.toString() ?? "");
  const chrClsCd = clean($("input#lsBdyChrCls").val()?.toString() ?? "");
  const lsId = clean(
    $("input#lsId").val()?.toString() ??
      html.match(/lsId\s*=\s*["'](\d+)["']/)?.[1] ??
      "",
  );
  const metaText = clean($(".subTit").first().text() || $(".btnBotPop").first().text());
  const meta = metaText.match(/\[시행\s*([^\]]+)\]\s*\[([^\]]+)\]/);

  const params = new URLSearchParams({
    lsiSeq,
    efYd,
    ancYd,
    ancNo,
    chrClsCd,
    lsNm: title,
    target: "law",
    ...(lsId ? { lsId } : {}),
  });
  const bodyHtml = await fetchText(`${BASE}/LSW/lsInfoR.do`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" },
    body: params.toString(),
  });
  const $body = cheerio.load(bodyHtml);
  const articles: CorpusArticle[] = [];
  $body("div.lawcon").each((_, element) => {
    const container = $body(element);
    const heading = clean(container.find("label").first().text());
    const match = heading.match(/^제\d+조(?:의\d+)?/);
    if (!match) return;
    const key = match[0].replace(/\s+/g, "");
    const titleMatch = heading.match(/^제\d+조(?:의\d+)?\s*\((.+)\)$/);
    const fullText = container
      .find("p")
      .map((__, p) => clean($body(p).text()))
      .get()
      .filter(Boolean)
      .join(" ");
    const text = clean(fullText.replace(heading, ""));
    articles.push({
      key,
      heading,
      title: titleMatch?.[1] ?? "",
      text,
    });
  });
  if (articles.length === 0) return null;
  return {
    id: `${lawId}:${kind}`,
    lawId,
    baseTitle,
    title,
    kind,
    lsiSeq,
    lsId,
    effectiveLabel: meta ? clean(meta[1]) : "",
    promulgationLabel: meta ? clean(meta[2]) : "",
    fetchedUrl: url,
    sourceHash: sha256(`${html}\n${bodyHtml}`),
    articleCount: articles.length,
    articles,
  };
}

async function main() {
  const documents: CorpusDocument[] = [];
  const errors: SyncError[] = [];
  let attempted = 0;
  const total = LAW_CATALOG.length * 3;
  for (const law of LAW_CATALOG) {
    for (const kind of ["law", "decree", "rule"] as const) {
      attempted += 1;
      const label =
        kind === "law" ? law.title : `${law.title} ${kind === "decree" ? "시행령" : "시행규칙"}`;
      process.stdout.write(`[${attempted}/${total}] ${label} ... `);
      try {
        const document = await loadDocument(law.id, law.title, kind);
        if (document) {
          documents.push(document);
          console.log(`OK (${document.articleCount} articles, ${document.effectiveLabel || "시행일 미상"})`);
        } else {
          const old = before.documents.filter((item) => item.lawId === law.id && item.kind === kind);
          documents.push(...old);
          if (old.length) errors.push({ title: label, message: "본문을 읽지 못해 지난 것을 둠" });
          console.log("skip");
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push({ title: label, message });
        documents.push(...before.documents.filter((old) => old.lawId === law.id && old.kind === kind));
        console.log(`ERR ${message}`);
      }
      await sleep(350);
    }
  }
  const now = new Date();
  const kstDate = new Date(now.getTime() + 9 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
  const corpus = {
    corpusVersion: `kr-law-${kstDate}`,
    syncedAt: now.toISOString(),
    source: "국가법령정보센터 공개 법령 본문 (law.go.kr)",
    sourceBaseUrl: BASE,
    requestedDocuments: total,
    documentCount: documents.length,
    lawCount: new Set(documents.map((document) => document.lawId)).size,
    baseLawCount: documents.filter((document) => document.kind === "law").length,
    decreeCount: documents.filter((document) => document.kind === "decree").length,
    ruleCount: documents.filter((document) => document.kind === "rule").length,
    articleCount: documents.reduce((sum, document) => sum + document.articleCount, 0),
    documents,
    errors,
  };
  await mkdir(path.dirname(OUT), { recursive: true });
  await writeFile(OUT, `${JSON.stringify(corpus, null, 2)}\n`, "utf8");
  console.log(
    `\nSaved ${documents.length}/${total} documents, ${corpus.articleCount} articles, ${(JSON.stringify(corpus).length / 1024 / 1024).toFixed(1)} MB -> ${OUT}`,
  );
  if (errors.length > 0) {
    console.log(`Errors: ${errors.length}`);
  }
}

await main();
