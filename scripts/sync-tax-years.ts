#!/usr/bin/env tsx
/**
 * 2026·2027년 시행 소득세법/부가가치세법의 공식 시행본을 국가법령정보센터에서 직접 조회해
 * 연도별 계산 규칙의 근거를 버전 고정 JSON으로 남긴다.
 */
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import * as cheerio from "cheerio";

const BASE = "https://www.law.go.kr";
const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.join(ROOT, "data", "tax-year-versions.json");
const HEADERS = {
  "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131 Safari/537.36 TaxFlowYearVerify/1.0",
};

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const clean = (value: string) => value.replace(/\s+/g, " ").trim();

async function fetchVersion(
  title: string,
  lsiSeq: string,
  efYd: string,
): Promise<any | null> {
  const body = new URLSearchParams({
    lsiSeq,
    efYd,
    efYn: "Y",
    chrClsCd: "010202",
    nwJoYnInfo: "Y",
    ancYnChk: "0",
    netPrivateYn: "N",
  }).toString();
  const response = await fetch(`${BASE}/LSW/lsInfoR.do`, {
    method: "POST",
    headers: HEADERS,
    body,
    signal: AbortSignal.timeout(60_000),
  });
  const html = await response.text();
  const $ = cheerio.load(html);
  const articles: Record<string, string> = {};
  $("div.lawcon").each((_, element) => {
    const container = $(element);
    const heading = clean(container.find("label").first().text());
    const match = heading.match(/^제\d+조(?:의\d+)?/);
    if (match) articles[match[0]] = clean(container.text());
  });
  if (Object.keys(articles).length === 0) return null;
  const metaText = $(".subTit").first().text() || $(".btnBotPop").first().text() || html;
  const meta = clean(metaText).match(/\[시행\s*([^\]]+)\]\s*\[([^\]]+)\]/);
  return {
    title,
    lsiSeq,
    requestedEffectiveDate: efYd,
    available: true,
    effectiveLabel: meta?.[1] ?? "",
    promulgationLabel: meta?.[2] ?? "",
    sourceUrl: `${BASE}/${encodeURIComponent("법령")}/${encodeURIComponent(title)}`,
    sourceHash: sha(html),
    articleCount: Object.keys(articles).length,
    articles,
  };
}

async function main() {
  const income2026 = await fetchVersion("소득세법", "280405", "20260101");
  const income2027 = await fetchVersion("소득세법", "280405", "20270101");
  const vat2026 = await fetchVersion("부가가치세법", "276117", "20260102");
  const vat2027 = await fetchVersion("부가가치세법", "276117", "20270101");
  if (!income2026 || !income2027 || !vat2026) {
    throw new Error("공식 시행본을 확인하지 못했습니다.");
  }
  const child2026 = income2026.articles["제59조의2"] ?? "";
  const child2027 = income2027.articles["제59조의2"] ?? "";
  const pension2026 = income2026.articles["제59조의3"] ?? "";
  const pension2027 = income2027.articles["제59조의3"] ?? "";
  const vatRate2026 = vat2026.articles["제30조"] ?? "";

  const checks = {
    income2026ChildAge8: child2026.includes("8세 이상"),
    income2026BirthAdoptionCredit:
      child2026.includes("출산하거나 입양 신고한 공제대상자녀") &&
      child2026.includes("첫째인 경우: 연 30만원") &&
      child2026.includes("둘째인 경우: 연 50만원") &&
      child2026.includes("셋째 이상인 경우: 연 70만원"),
    income2026NoYouthRetirement:
      !pension2026.includes("청년의 연금계좌 납입액 중 퇴직연금계좌"),
    income2027ChildAge13: child2027.includes("13세 이상"),
    income2027BirthAdoptionDeleted: child2027.includes("③ 삭제"),
    income2027YouthRetirement15:
      pension2027.includes("청년의 연금계좌 납입액 중 퇴직연금계좌 납입액에 대해서는 100분의 15") &&
      pension2027.includes("100분의 12"),
    income2027IsaConversion:
      pension2027.includes("생산적금융 개인종합자산관리계좌") &&
      pension2027.includes("전환금액"),
    vat2026Rate10: vatRate2026.includes("10퍼센트"),
    vat2027VersionNotPublished: vat2027 === null,
  };
  const failed = Object.entries(checks).filter(([, value]) => !value).map(([key]) => key);
  if (failed.length > 0) {
    throw new Error(`공식 시행본 검증 실패: ${failed.join(", ")}`);
  }

  const pick = (text: string, max = 2200) => text.slice(0, max);
  const output = {
    verifiedAt: "2026-12-29",
    source: "국가법령정보센터 공식 시행본 직접 조회",
    sourceBaseUrl: BASE,
    notes: [
      "소득세법은 같은 법률번호에서 시행일별 본문을 조회할 수 있어 2026. 1. 1. 시행본과 2027. 1. 1. 시행본을 각각 직접 확인했다.",
      "2027년 청년의 범위를 정하는 소득세법 시행령 시행본은 2026-12-29 기준 공식 조회되지 않았다. 계산기에서는 청년 요건 충족을 사용자 가정으로 받고 UI에 미확인을 표시한다.",
      "부가가치세법 2027. 1. 1. 시행본은 2026-12-29 조회 기준 확인되지 않았다. 가산세율 등 부가세 계산은 2026. 1. 2. 시행본 제30조의 10%를 사용하며 2027년 개정 여부를 릴리스 후 재확인 대상으로 표시한다.",
      "ISA 만기 전환금 특례는 2027년 소득세법에 신설되지만 계산기에 포함하지 않는다.",
    ],
    rules: {
      2026: {
        incomeTax: {
          ...income2026,
          articles: {
            "제59조의2": pick(child2026),
            "제59조의3": pick(pension2026),
          },
          effectiveLabel: income2026.effectiveLabel,
        },
        vat: {
          ...vat2026,
          articles: { "제30조": pick(vatRate2026, 500) },
        },
      },
      2027: {
        incomeTax: {
          ...income2027,
          articles: {
            "제59조의2": pick(child2027),
            "제59조의3": pick(pension2027),
          },
        },
        vat: {
          ...(vat2027 ?? {
            title: "부가가치세법",
            lsiSeq: "276117",
            requestedEffectiveDate: "20270101",
            available: false,
            sourceUrl: `${BASE}/${encodeURIComponent("법령")}/${encodeURIComponent("부가가치세법")}`,
          }),
          status: "2027년 시행본 미확인 · 2026. 1. 2. 시행본 적용",
        },
      },
    },
    checks,
  };
  await mkdir(path.dirname(OUT), { recursive: true });
  await writeFile(OUT, `${JSON.stringify(output, null, 2)}\n`, "utf8");
  console.log(
    `Verified official versions: income tax 2026/2027, VAT 2026; VAT 2027 published=${Boolean(vat2027)}`,
  );
  console.log(`checks passed: ${Object.keys(checks).length}; saved ${OUT}`);
}

await main();
