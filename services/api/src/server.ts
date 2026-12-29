import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import fastifyMultipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyReply,
} from "fastify";
import { z } from "zod";
import {
  LAW_CATALOG,
  RELEASE_CALENDAR,
  SEED_RULES,
  TAX_TYPES,
  UPDATE_PIPELINE,
  UPDATE_SOURCES,
  buildCaseSummary,
  getCatalogSummary,
  normalizePlanning,
  type CaseState,
  type DocumentKind,
  type ExportRecord,
  type FactRecord,
  type TransactionRecord,
} from "@taxflow/tax-core";
import { answerAssistant, getAiMode } from "./assistant";
import {
  CardStatementParseError,
  SAMPLE_CARD_STATEMENT_CSV,
  parseCardStatement,
  parseSampleCardStatement,
  type ParsedCardStatement,
} from "./documents";
import { getCorpusMetadata, searchLawCorpus } from "./law-corpus";
import { getNtsQaMetadata, searchNtsQa } from "./nts-qa";
import { buildOptimizationPayload } from "./optimization";
import {
  EXPORTS_DIR,
  REPO_ROOT,
  UPLOADS_DIR,
  ensureDataDirs,
  loadState,
  resetState,
  saveState,
} from "./store";
import { renderDocumentPack } from "./workbook";

const WEB_DIST = process.env.TAXFLOW_WEB_DIST
  ? path.resolve(process.env.TAXFLOW_WEB_DIST)
  : path.join(REPO_ROOT, "apps/web/dist");
const UPLOADABLE_KINDS = [
  "card_sales_statement",
  "cash_receipt_statement",
  "rent_evidence",
  "payroll_evidence",
  "insurance_evidence",
  "depreciation_evidence",
  "other",
] as const;

const uploadKindSchema = z.enum(UPLOADABLE_KINDS);
const assistantSchema = z.object({
  message: z.string().trim().min(1).max(500),
});
const factSchema = z.object({
  code: z.enum([
    "cash_receipt_sales_state",
    "depreciable_asset_state",
    "rent_expense_exists",
    "payroll_exists",
    "insurance_exists",
  ]),
  value: z.union([z.string(), z.boolean()]),
});
const planningSchema = z.object({
  taxYear: z
    .preprocess((value) => Number(value), z.union([z.literal(2026), z.literal(2027)]))
    .default(2026),
  pensionSavings: z.coerce.number().min(0).max(100_000_000),
  retirementPension: z.coerce.number().min(0).max(100_000_000),
  incomeBand: z.enum(["over45", "under45"]),
  youth: z.boolean().optional().default(false),
  birthOrder: z.enum(["none", "first", "second", "third"]).optional().default("none"),
  children: z.coerce.number().int().min(0).max(10),
  treatments: z
    .object({
      businessGift: z.object({
        enabled: z.boolean(),
        deemedSupply: z.boolean(),
        inputVatDeducted: z.boolean(),
        marketValue: z.coerce.number().min(0).max(100_000_000),
      }),
      buyerInvoice: z.object({
        enabled: z.boolean(),
        invoiceObtained: z.boolean(),
        withinWindow: z.boolean(),
        supplyAmount: z.coerce.number().min(0).max(100_000_000),
      }),
      vehicleCarryforward: z.object({
        enabled: z.boolean(),
        carryforwardAmount: z.coerce.number().min(0).max(100_000_000),
        stillBusinessUse: z.boolean(),
        specialInsurance: z.boolean(),
      }),
    })
    .optional(),
});

function sha256(buffer: Buffer | string): string {
  return createHash("sha256").update(buffer).digest("hex");
}

function daysUntil(date: string): number {
  const todayKst = new Date(Date.now() + 9 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
  const today = Date.parse(`${todayKst}T00:00:00Z`);
  const target = Date.parse(`${date}T00:00:00Z`);
  return Math.ceil((target - today) / 86_400_000);
}

async function bootstrapPayload(state: CaseState) {
  return {
    state,
    summary: buildCaseSummary(state),
    catalog: {
      summary: getCatalogSummary(),
      taxTypes: TAX_TYPES,
      laws: LAW_CATALOG,
      sources: UPDATE_SOURCES,
      pipeline: UPDATE_PIPELINE,
      calendar: RELEASE_CALENDAR,
      seedRules: SEED_RULES,
    },
    aiMode: getAiMode(),
    corpus: await getCorpusMetadata(),
    qa: await getNtsQaMetadata(),
    dueDays: daysUntil(state.filing.dueDate),
    serverTime: new Date().toISOString(),
  };
}

function setConfirmedFact(
  state: CaseState,
  code: string,
  value: FactRecord["value"],
  valueType: FactRecord["valueType"],
  source: string,
): void {
  const next: FactRecord = {
    code,
    value,
    valueType,
    status: "confirmed",
    source,
    updatedAt: new Date().toISOString(),
  };
  const index = state.facts.findIndex((fact) => fact.code === code);
  if (index >= 0) state.facts[index] = next;
  else state.facts.push(next);
}

function appendCardStatement(
  state: CaseState,
  parsed: ParsedCardStatement,
  document: {
    id: string;
    name: string;
    uploadedAt: string;
    size: number;
    sha256: string;
    sourceLabel: string;
  },
): void {
  state.documents.push({
    id: document.id,
    name: document.name,
    kind: "card_sales_statement",
    status: "confirmed",
    source: "upload",
    uploadedAt: document.uploadedAt,
    size: document.size,
    sha256: document.sha256,
    summary: `${parsed.rowCount}건 · 공급가액 ${parsed.supplyTotal.toLocaleString("ko-KR")}원`,
  });

  parsed.rows.forEach((row, index) => {
    const transaction: TransactionRecord = {
      id: `tx_${randomUUID().slice(0, 10)}`,
      date: row.date,
      counterparty: row.merchant,
      direction: "sale",
      kind: "card_sale",
      evidenceType: "카드매출",
      supplyAmount: row.supplyAmount,
      vatAmount: row.vatAmount,
      totalAmount: row.totalAmount,
      confirmed: true,
      source: `${document.sourceLabel} · ${index + 2}행`,
    };
    state.transactions.push(transaction);
  });

  setConfirmedFact(
    state,
    "card_sales_supply",
    parsed.supplyTotal,
    "won",
    `${document.name} 합계`,
  );
  setConfirmedFact(
    state,
    "card_sales_vat",
    parsed.vatTotal,
    "won",
    `${document.name} 합계`,
  );
}

function findCaseMismatch(caseId: string, state: CaseState): boolean {
  return caseId !== state.caseId;
}

function unsupportedFileKind(reply: FastifyReply) {
  return reply.code(422).send({
    error: "UNSUPPORTED_FILE",
    message: "PDF, 이미지, CSV, XLSX 문서를 올려주세요.",
  });
}

export async function buildServer(): Promise<FastifyInstance> {
  await ensureDataDirs();
  const app = Fastify({ logger: false, bodyLimit: 2 * 1024 * 1024 });
  await app.register(fastifyMultipart, {
    limits: { fileSize: 25 * 1024 * 1024, files: 1 },
  });

  app.addHook("onSend", async (_request, reply, payload) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Referrer-Policy", "no-referrer");
    reply.header("X-Frame-Options", "DENY");
    return payload;
  });

  app.get("/api/health", async () => ({
    ok: true,
    name: "taxflow-api",
    baseVersion: getCatalogSummary().baseVersion,
    now: new Date().toISOString(),
  }));

  app.get("/api/bootstrap", async () => {
    const state = await loadState();
    return await bootstrapPayload(state);
  });

  app.get("/api/law-corpus", async (request, reply) => {
    const query = z
      .object({
        query: z.string().trim().max(120).optional(),
        lawId: z.string().trim().max(80).optional(),
        limit: z.coerce.number().int().min(1).max(20).optional(),
      })
      .safeParse(request.query);
    if (!query.success) {
      return reply.code(400).send({
        error: "INVALID_QUERY",
        message: "검색어를 확인해 주세요.",
      });
    }
    const [metadata, result] = await Promise.all([
      getCorpusMetadata(),
      searchLawCorpus(query.data.query ?? "", {
        lawId: query.data.lawId,
        limit: query.data.limit,
      }),
    ]);
    return { metadata, ...result };
  });

  app.get("/api/nts-qa", async (request, reply) => {
    const query = z
      .object({
        query: z.string().trim().max(120).optional(),
        taxType: z.string().trim().max(40).optional(),
        limit: z.coerce.number().int().min(1).max(20).optional(),
      })
      .safeParse(request.query);
    if (!query.success) {
      return reply.code(400).send({
        error: "INVALID_QUERY",
        message: "검색어를 확인해 주세요.",
      });
    }
    const [metadata, result] = await Promise.all([
      getNtsQaMetadata(),
      searchNtsQa(query.data.query ?? "", {
        taxType: query.data.taxType,
        limit: query.data.limit,
      }),
    ]);
    return { metadata, ...result };
  });

  app.get("/api/optimization", async () => {
    const state = await loadState();
    return buildOptimizationPayload(state);
  });

  app.post("/api/cases/:caseId/planning", async (request, reply) => {
    const state = await loadState();
    const { caseId } = request.params as { caseId: string };
    if (findCaseMismatch(caseId, state)) {
      return reply.code(404).send({ error: "CASE_NOT_FOUND" });
    }
    const parsed = planningSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: "INVALID_PLANNING",
        message: "납입액·소득구간·자녀 수를 확인해 주세요.",
      });
    }
    state.planning = normalizePlanning(parsed.data);
    await saveState(state);
    return buildOptimizationPayload(state);
  });

  app.get("/api/sample/card-statement.csv", async (_request, reply) => {
    reply.header("Content-Type", "text/csv; charset=utf-8");
    reply.header(
      "Content-Disposition",
      'attachment; filename="taxflow_sample_card_statement.csv"',
    );
    return SAMPLE_CARD_STATEMENT_CSV;
  });

  app.post("/api/cases/:caseId/sample-card", async (request, reply) => {
    const state = await loadState();
    const { caseId } = request.params as { caseId: string };
    if (findCaseMismatch(caseId, state)) {
      return reply.code(404).send({ error: "CASE_NOT_FOUND" });
    }
    const already = state.documents.some(
      (document) =>
        document.kind === "card_sales_statement" &&
        document.status === "confirmed",
    );
    if (!already) {
      const parsed = parseSampleCardStatement();
      const now = new Date().toISOString();
      const id = `doc_${randomUUID().slice(0, 8)}`;
      const name = "샘플_2026_2기_카드매출_명세.csv";
      const bytes = Buffer.from(SAMPLE_CARD_STATEMENT_CSV, "utf8");
      const stored = path.join(UPLOADS_DIR, `${id}.csv`);
      await writeFile(stored, bytes);
      appendCardStatement(state, parsed, {
        id,
        name,
        uploadedAt: now,
        size: bytes.byteLength,
        sha256: sha256(bytes),
        sourceLabel: name,
      });
      await saveState(state);
    }
    return await bootstrapPayload(await loadState());
  });

  app.post("/api/cases/:caseId/documents", async (request, reply) => {
    const state = await loadState();
    const { caseId } = request.params as { caseId: string };
    if (findCaseMismatch(caseId, state)) {
      return reply.code(404).send({ error: "CASE_NOT_FOUND" });
    }
    const query = uploadKindSchema.safeParse(
      (request.query as { kind?: string } | undefined)?.kind,
    );
    if (!query.success) {
      return reply.code(400).send({
        error: "INVALID_DOCUMENT_KIND",
        message: "문서 종류를 선택해 주세요.",
      });
    }
    const kind: DocumentKind = query.data;
    let part: Awaited<ReturnType<typeof request.file>> | null = null;
    try {
      part = await request.file();
    } catch (error) {
      if ((error as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE") {
        return reply.code(413).send({
          error: "FILE_TOO_LARGE",
          message: "파일은 25MB 이하로 올려주세요.",
        });
      }
      return reply.code(400).send({
        error: "FILE_REQUIRED",
        message: "업로드할 파일을 선택해 주세요.",
      });
    }
    if (!part) {
      return reply.code(400).send({
        error: "FILE_REQUIRED",
        message: "업로드할 파일을 선택해 주세요.",
      });
    }
    const originalName = part.filename?.trim() || "증빙파일";
    const extension = path.extname(originalName).toLowerCase();
    if (
      kind === "card_sales_statement" &&
      ![".csv", ".xlsx"].includes(extension)
    ) {
      return reply.code(422).send({
        error: "CARD_STATEMENT_FORMAT",
        message:
          "카드매출 명세는 .csv 또는 .xlsx 파일로 올려주세요. 샘플 CSV를 참고할 수 있어요.",
      });
    }
    if (
      kind !== "card_sales_statement" &&
      ![".pdf", ".png", ".jpg", ".jpeg", ".xlsx", ".csv", ".docx", ".hwp", ".hwpx"].includes(
        extension,
      )
    ) {
      return unsupportedFileKind(reply);
    }
    let buffer: Buffer;
    try {
      buffer = await part.toBuffer();
    } catch {
      return reply.code(413).send({
        error: "FILE_TOO_LARGE",
        message: "파일은 25MB 이하로 올려주세요.",
      });
    }
    if (buffer.byteLength === 0) {
      return reply.code(422).send({
        error: "EMPTY_FILE",
        message: "비어 있는 파일은 업로드할 수 없습니다.",
      });
    }

    let parsed: ParsedCardStatement | null = null;
    if (kind === "card_sales_statement") {
      try {
        parsed = await parseCardStatement(buffer, originalName);
      } catch (error) {
        const message =
          error instanceof CardStatementParseError
            ? error.message
            : "카드매출 명세를 해석하지 못했습니다.";
        return reply.code(422).send({
          error: "CARD_STATEMENT_PARSE_FAILED",
          message,
        });
      }
    }

    const now = new Date().toISOString();
    const id = `doc_${randomUUID().slice(0, 8)}`;
    const safeName =
      originalName.replace(/[^\p{L}\p{N}._()\- ]/gu, "_").slice(0, 120) ||
      "증빙파일";
    const storedPath = path.join(UPLOADS_DIR, `${id}${extension}`);
    await writeFile(storedPath, buffer);
    const fileSha = sha256(buffer);

    if (kind === "card_sales_statement" && parsed) {
      appendCardStatement(state, parsed, {
        id,
        name: safeName,
        uploadedAt: now,
        size: buffer.byteLength,
        sha256: fileSha,
        sourceLabel: safeName,
      });
    } else {
      state.documents.push({
        id,
        name: safeName,
        kind,
        status: "confirmed",
        source: "upload",
        uploadedAt: now,
        size: buffer.byteLength,
        sha256: fileSha,
        summary: "업로드 확인",
      });
      if (kind === "cash_receipt_statement") {
        setConfirmedFact(
          state,
          "cash_receipt_sales_state",
          "issued",
          "enum",
          "현금영수증 매출 명세 업로드",
        );
      }
    }
    await saveState(state);
    return await bootstrapPayload(await loadState());
  });

  app.post("/api/cases/:caseId/facts", async (request, reply) => {
    const state = await loadState();
    const { caseId } = request.params as { caseId: string };
    if (findCaseMismatch(caseId, state)) {
      return reply.code(404).send({ error: "CASE_NOT_FOUND" });
    }
    const parsed = factSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: "INVALID_FACT",
        message: "확인할 항목과 값이 올바르지 않습니다.",
      });
    }
    const { code, value } = parsed.data;
    if (
      (code === "cash_receipt_sales_state" ||
        code === "depreciable_asset_state") &&
      value !== "none"
    ) {
      return reply.code(400).send({ error: "INVALID_FACT_VALUE" });
    }
    if (
      ["rent_expense_exists", "payroll_exists", "insurance_exists"].includes(
        code,
      ) &&
      value !== false
    ) {
      return reply.code(400).send({ error: "INVALID_FACT_VALUE" });
    }
    setConfirmedFact(
      state,
      code,
      value,
      typeof value === "boolean" ? "boolean" : "enum",
      "사용자 확인",
    );
    await saveState(state);
    return await bootstrapPayload(await loadState());
  });

  app.post("/api/cases/:caseId/render", async (request, reply) => {
    const state = await loadState();
    const { caseId } = request.params as { caseId: string };
    if (findCaseMismatch(caseId, state)) {
      return reply.code(404).send({ error: "CASE_NOT_FOUND" });
    }
    const summary = buildCaseSummary(state);
    const buffer = await renderDocumentPack(state, summary);
    const id = `exp_${randomUUID().slice(0, 8)}`;
    const stored = path.join(EXPORTS_DIR, `${id}.xlsx`);
    await writeFile(stored, buffer);
    const safeBusiness = state.business.name.replace(
      /[^\p{L}\p{N}_-]/gu,
      "",
    );
    const fileName = `TaxFlow_${safeBusiness}_${state.filing.periodStart.replaceAll("-", "")}_${state.filing.periodEnd.replaceAll("-", "")}.xlsx`;
    const record: ExportRecord = {
      id,
      fileName,
      createdAt: new Date().toISOString(),
      sha256: sha256(buffer),
      size: buffer.byteLength,
      status:
        summary.readiness.status === "review_ready" ? "final" : "review",
      satisfiedCount: summary.readiness.satisfied,
      totalCount: summary.readiness.total,
      blockingCount: summary.readiness.p0Blockers,
    };
    state.exports.unshift(record);
    state.exports = state.exports.slice(0, 20);
    await saveState(state);
    return {
      ...(await bootstrapPayload(await loadState())),
      exportId: id,
    };
  });

  app.get("/api/exports/:exportId/download", async (request, reply) => {
    const state = await loadState();
    const { exportId } = request.params as { exportId: string };
    const record = state.exports.find((item) => item.id === exportId);
    if (!record) {
      return reply.code(404).send({ error: "EXPORT_NOT_FOUND" });
    }
    const filePath = path.join(EXPORTS_DIR, `${exportId}.xlsx`);
    if (!existsSync(filePath)) {
      return reply.code(404).send({ error: "EXPORT_FILE_NOT_FOUND" });
    }
    const buffer = await readFile(filePath);
    const encoded = encodeURIComponent(record.fileName);
    reply.header(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    reply.header(
      "Content-Disposition",
      `attachment; filename="taxflow-document-pack.xlsx"; filename*=UTF-8''${encoded}`,
    );
    reply.header("Content-Length", buffer.byteLength);
    return reply.send(buffer);
  });

  app.post("/api/assistant", async (request, reply) => {
    const parsed = assistantSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: "INVALID_MESSAGE",
        message: "질문을 한 문장으로 입력해 주세요.",
      });
    }
    const state = await loadState();
    const summary = buildCaseSummary(state);
    return answerAssistant(parsed.data.message, state, summary);
  });

  app.post("/api/demo/reset", async () => {
    const state = await resetState();
    return await bootstrapPayload(state);
  });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    request.log.error(error);
    const message =
      error.code === "FST_REQ_FILE_TOO_LARGE"
        ? "파일은 25MB 이하로 올려주세요."
        : "요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.";
    const status = error.code === "FST_REQ_FILE_TOO_LARGE" ? 413 : 500;
    return reply.code(status).send({ error: "REQUEST_FAILED", message });
  });

  if (existsSync(WEB_DIST)) {
    await app.register(fastifyStatic, {
      root: WEB_DIST,
      prefix: "/",
      wildcard: false,
      cacheControl: false,
      setHeaders(response, filePath) {
        const immutableAsset = filePath.includes(
          `${path.sep}assets${path.sep}`,
        );
        response.setHeader(
          "Cache-Control",
          immutableAsset
            ? "public, max-age=31536000, immutable"
            : "no-cache",
        );
      },
    });
    app.setNotFoundHandler(async (request, reply) => {
      const url = request.raw.url ?? "/";
      if (url.startsWith("/api/") || url.startsWith("/assets/")) {
        return reply.code(404).send({ error: "NOT_FOUND" });
      }
      const html = await readFile(path.join(WEB_DIST, "index.html"), "utf8");
      return reply
        .header("Cache-Control", "no-cache")
        .type("text/html; charset=utf-8")
        .send(html);
    });
  }

  return app;
}

async function start(): Promise<void> {
  const app = await buildServer();
  const port = Number(process.env.PORT ?? 8787);
  const host = process.env.HOST ?? "127.0.0.1";
  await app.listen({ port, host });
  console.log(`TaxFlow API · http://${host}:${port}`);
  console.log(
    `Static web · ${existsSync(WEB_DIST) ? "serving apps/web/dist" : "Vite dev server expected on :5173"}`,
  );
}

if (process.env.TAXFLOW_NO_AUTOSTART !== "1") {
  start().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
