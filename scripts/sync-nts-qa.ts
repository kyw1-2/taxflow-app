#!/usr/bin/env tsx
/**
 * 국세법령정보시스템의 최근 질의회신 목록과 상세 회신을 수집해 버전 고정 JSON으로 저장한다.
 * 공식 사이트의 공개 조회 기능만 사용하며, 각 문서의 원문 URL·문서번호·생산일자를 보존한다.
 */

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const BASE = "https://taxlaw.nts.go.kr";
const ACTION_URL = `${BASE}/action.do`;
const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.join(ROOT, "data", "nts-qa.json");
const HEADERS = {
  "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131 Safari/537.36 TaxFlowNtsSync/1.0",
  Referer: `${BASE}/qt/USEQTA001M.do?ntstDcmClCd=02`,
};

const ALLOWED_TAX_TYPES = new Set([
  "부가가치세",
  "종합소득세",
  "조세특례",
  "법인세",
  "국세기본",
  "국세징수",
  "기타",
]);

interface NtsItem {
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
  wnkey: string;
}

function clean(value: unknown): string {
  return String(value ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function post(actionId: string, paramData: unknown): Promise<any> {
  const body = new URLSearchParams({
    actionId,
    paramData: JSON.stringify(paramData),
  }).toString();
  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(ACTION_URL, {
        method: "POST",
        headers: HEADERS,
        body,
        signal: AbortSignal.timeout(45_000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = (await response.json()) as {
        status: string;
        data: Record<string, any>;
      };
      if (data.status !== "SUCCESS") {
        throw new Error(`NTS status ${data.status}`);
      }
      return data.data;
    } catch (error) {
      lastError = error;
      await sleep(600 * attempt);
    }
  }
  throw lastError instanceof Error ? lastError : new Error("NTS request failed");
}

async function main() {
  const listParamBase = {
    schDtBase: "DCM_RGT_DTM",
    bltnStrtDt: "",
    bltnEndDt: "",
    collectionName: "question,question_gr",
    dcmClCdCtl: ["001_02"],
    exclVcbCtl: [],
    icldVcbCtl: [],
    ntstTlawClCdList: [],
    sortField: "DCM_RGT_DTM/DESC",
    dcsThanRsltClCtl: [],
    qstnPrdcOrgnClCtl: ["01", "02", "03", "06"],
  };
  const items: NtsItem[] = [];
  let scanned = 0;
  let categoryCounts: Record<string, number> = {};

  for (const startCount of [1, 51, 101]) {
    const data = await post("ASIPDI002PR01", {
      ...listParamBase,
      startCount,
      viewCount: 50,
    });
    const result = data.ASIPDI002PR01;
    const wnkey = clean(result.wnSessionUuid?.[0]?.wnSessionUuid);
    for (const row of result.body ?? []) {
      const dcm = row.dcm ?? {};
      scanned += 1;
      const taxType = clean(dcm.NTST_TLAW_CL_NM);
      categoryCounts[taxType] = (categoryCounts[taxType] ?? 0) + 1;
      if (!ALLOWED_TAX_TYPES.has(taxType)) continue;
      const id = clean(dcm.DOC_ID ?? dcm.RFRN_QUT_NTST_DCM_ID);
      if (!id || !wnkey) continue;
      items.push({
        id,
        title: clean(dcm.TTL),
        taxType,
        docNo: clean(dcm.DOCU_NO_STR1 ?? dcm.NTST_DCM_DSCM_CNTN),
        registeredAt: clean(dcm.NTST_DCM_RGT_DT),
        summary: clean(dcm.GIST_CNTN ?? dcm.CNTN),
        answer: "",
        issueTags: [],
        relatedLaws: [],
        sourceUrl: `${BASE}/qt/USEQTA002P.do?ntstDcmId=${id}`,
        wnkey,
      });
    }
    console.log(`list ${startCount}-${startCount + 49}: total ${scanned}, selected ${items.length}`);
    await sleep(350);
  }

  let detailDone = 0;
  const detailed: NtsItem[] = [];
  for (const item of items) {
    detailDone += 1;
    process.stdout.write(`[${detailDone}/${items.length}] ${item.docNo || item.id} ... `);
    try {
      const data = await post("ASIQTB002PR01", {
        dcmDVO: { ntstDcmId: item.id, wnkey: item.wnkey },
      });
      const detail = data.ASIQTB002PR01?.dcmDVO ?? {};
      const relatedLaws = (data.ASIQTB002PR01?.dcmRltnStttList ?? [])
        .map((row: any) => clean(row.ntstTextNm))
        .filter(Boolean);
      const issueTags = clean(detail.ntstDcmMatrCntn)
        .split(/[;,]/)
        .map((tag) => tag.trim())
        .filter(Boolean);
      detailed.push({
        ...item,
        title: clean(detail.ntstDcmTtl) || item.title,
        docNo: clean(detail.ntstDcmDscmCntn) || item.docNo,
        registeredAt: clean(detail.ntstDcmRgtDt) || item.registeredAt,
        summary: clean(detail.ntstDcmGistCntn) || item.summary,
        answer:
          clean(detail.ntstDcmCntn) ||
          clean(detail.ntstDcmRplyCntn) ||
          item.summary,
        relatedLaws,
        issueTags,
        sourceUrl: `${BASE}/qt/USEQTA002P.do?ntstDcmId=${item.id}`,
        wnkey: "",
      });
      console.log("OK");
    } catch (error) {
      console.log(`ERR ${error instanceof Error ? error.message : String(error)}`);
      detailed.push({ ...item, wnkey: "" });
    }
    await sleep(280);
  }

  const now = new Date();
  const kstDate = new Date(now.getTime() + 9 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
  const qa = {
    qaVersion: `nts-qa-${kstDate}`,
    syncedAt: now.toISOString(),
    source: "국세법령정보시스템 세법해석례 질의회신",
    sourceBaseUrl: BASE,
    scannedCount: scanned,
    documentCount: detailed.length,
    categoryCounts,
    documents: detailed,
  };
  await mkdir(path.dirname(OUT), { recursive: true });
  await writeFile(OUT, `${JSON.stringify(qa, null, 2)}\n`, "utf8");
  console.log(
    `Saved ${detailed.length} Q&As from ${scanned} scanned recent documents (${(JSON.stringify(qa).length / 1024).toFixed(0)} KB) -> ${OUT}`,
  );
}

await main();
