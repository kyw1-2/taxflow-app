import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { promisify, toUSVString } from "node:util";
import { gzip } from "node:zlib";
import fastifyMultipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import Fastify, { LogController, type FastifyError, type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { z } from "zod";
import { isIncluded,
  DEDUCT_CATEGORIES,
  EVIDENCE_LABEL,
  EXPENSE_ACCOUNTS,
  type DeductCategory,
  type Evidence,
  addManual, businessMaterials, personalMaterials, materialPeriod,
  changeAnswers, changeProfile,
  annualRange,
  businessFilings, formLineSources,
  calculatePersonal,
  CHORES, finishChore, markFiled,
  vatPeriod, viewedPeriod,
  createBook,
  selectPersonalYear,
  selectPeriod,
  settlePeriod,
  settlePersonalYear,
  createDemoBook,
  createDemoPersonal,
  createPersonalBook,
  flipDoc,
  isBizNo,
  formatBizNo,
  nextId,
  markPayEdits, updateEmployer,
  patchEntry,
  removeDoc,
  reconcileLedger,
  removePersonalDoc, reconcileReceiptCards, RECEIPT_CARD_CHECK,
  suggestedTenants,
} from "@taxflow/tax-core";
import { version } from "../package.json";
import { exemptFiling, exemptInput, invoiceFiling, invoiceInput } from "./efile-exempt";
import { BANKS, EfileError, buildEfile, efileBlock, efileView, forgetEfile, readEfile, saveEfileSettings } from "./efile";
import type { FormId } from "./forms-pdf";
import { downloadTask, HometaxError, hometaxView, keepLocked, loadHometax, receive, setHometax } from "./hometax";
import { buildIncomeEfile, forgetIncomeEfile, incomeView, isLate, readIncomeEfile, saveIncomeSettings } from "./efile-income";
import { buildOwnerEfile, ownerView } from "./efile-owner";
import { BridgeError, HOMETAX_INCOME, cancelPendingEfile, closeHometax, forgetHometaxWindow, uploadStep, uploadStuck, uploadToHometax } from "./hometax-bridge";
import { getArticle, getCorpusMetadata, legalWords, loadLawCorpus, searchLawCorpus } from "./law-corpus";
import { getNtsQaMetadata, loadNtsQa, searchNtsQa } from "./nts-qa";
import { closeOcr, ocrName } from "./read";
import {
  REPO_ROOT,
  VISITOR_SECONDS,
  CapacityError, WorkspaceError,
  SHARED,
  type Workspace, type UndoAction, type Mode,
  isVisitorId,
  loadWorkspace, pinWorkspace, expireUndo,
  setAside,
  newVisitorId,
  sweepVisitors,
  todayKst,
  withWorkspace,
} from "./store";
import { ArchiveError, FILE_BYTES } from "./archive";
import { backup, backupLimit, bundle, hasBookData, inheritLedger, readBackup, tenantSchema, readVerifiedOriginal, optionalPreview, verifyOriginalForPreview, preflightOriginals, OriginalIntegrityError } from "./transfer";
import { type UploadResult, ingestUpload, markRemoved, refreshTables } from "./upload";

import type { WorkflowContext } from "./workflows/context";
import { revision as workflowRevision,workflowState,revisionShape } from "./workflows/state";
import { registerFilingRoutes,filingData } from "./workflows/filing";
import { registerSettlementRoutes } from "./workflows/settlement";
import { auditData } from "./workflows/audit";
import { restorePlanToken,validRestorePlan,restoreImpact } from "./workflows/restore-plan";
import {taxPlanningView,applyTaxPlanningAction,compareTaxPlanning,TaxPlanningError} from "./workflows/tax-planning";
import {registerEvidenceRoutes} from "./workflows/evidence";
import {registerImportRoutes} from "./workflows/imports";
import {registerOcrRoutes} from "./workflows/ocr";

const WEB_DIST = process.env.TAXFLOW_WEB_DIST
  ? path.resolve(process.env.TAXFLOW_WEB_DIST)
  : path.join(REPO_ROOT, "apps/web/dist");
const VERSION = version;
const gzipAsync = promisify(gzip);
/** 화면의 "되돌리기"가 떠 있는 시간보다 길게 둔다. */
const UNDO_MS = 30_000;
const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

const money = z.number().int().min(0).max(1_000_000_000_000);
const tenantPatch = tenantSchema.omit({ id: true, from: true, to: true }).partial().extend({ from: z.iso.date().nullish(), to: z.iso.date().nullish() });
const signed = z.number().int().min(-1_000_000_000_000).max(1_000_000_000_000);
const text = z.string().trim().max(120);
const date = z.iso.date().regex(/^20/);
const count = z.number().int().min(0).max(20);
const modeSchema = z.object({ mode: z.enum(["business", "personal"]) });
const evidence = z.enum(Object.keys(EVIDENCE_LABEL) as [Evidence, ...Evidence[]]);

const entrySchema = z.object({
  gift: z.object({
    date, kind: z.enum(["private", "customer", "rental", "unknown"]), market: money, incomeValue: money,
    basis: text, deducted: z.boolean(), ordinary: z.boolean(), ownRisk: z.boolean(),
  }).nullable(),
  confirm: z.boolean(), date, merchant: text.min(1), supply: signed, vat: signed, evidence, electronic: z.boolean().nullable(), merchantNo: z.string().trim().max(20),
  account: z.enum(["sales", ...EXPENSE_ACCOUNTS]),
  use: z.enum(["business", "personal"]), direction: z.enum(["sale", "purchase"]), serves: z.enum(["shared", "taxed", "exempt"]),
}).partial();
const answersSchema = z.object({
  simpleVatPaid: money.nullable(), simpleIndustry: z.enum(["15", "20", "25", "30", "40"]), taxpayerChanged: z.boolean(),
  selfFiling: z.boolean(), children: count.nullable(), dependents: count.nullable(), elder: count.nullable(), disabled: count.nullable(), single: z.boolean().nullable(), woman: z.boolean().nullable(), newborn: count.nullable(), married: z.boolean().nullable(), pensionSavings: money.nullable(), retirementPension: money.nullable(),
  yellowUmbrella: money.nullable(), nationalPension: money.nullable(), healthInsurance: money.nullable(), incomePrepaid: money.nullable(), carriedLoss: money.nullable(),
  wageGross: money.nullable(), otherIncome: money.nullable(), otherTax: money.nullable(), wageTax: money.nullable(), wagePension: money.nullable(), wageHealth: money.nullable(), wageEmployment: money.nullable(), wageCard: money.nullable(), wageHousing: money.nullable(), wageCredits: money.nullable(),
  relief: z.enum(["startup", "small"]).nullable(), simpleRate: z.boolean().nullable(), standardRate: z.boolean().nullable(), faithful: z.boolean().nullable(), rentPaid: money.nullable(), medicalSelf: money.nullable(), medicalFamily: money.nullable(), educationChild: money.nullable(), educationUniv: money.nullable(),
  sharedCosts: z.boolean().nullable(), vatPrepaid: money.nullable(), smallPriorSales: z.boolean().nullable(), lateFiling: z.boolean().nullable(), consumerFacing: z.boolean().nullable(), afterClose: z.boolean().nullable(), vehicle: z.enum(["passenger", "deductible"]).nullable(),
}).partial();
const profileSchema = z.object({
  name: text, owner: text, bizNo: text, birth: text, openDate: text, closeDate: text, address: text, bizType: text, bizItem: text, industryCode: text,
  phone: text, mobile: text, email: text, taxOffice: text, taxpayer: z.enum(["general", "simplified", "exempt"]), payTax: z.enum(["month", "half"]),
}).partial();
const periodSchema = z.object({ year: z.number().int().min(2020).max(2035), half: z.union([z.literal(1), z.literal(2)]) });
const personalSchema = z.object({
  year: z.number().int().min(2020).max(2035),
  person: z.object({ birth: text, name: text, company: text, companyNo: text, mobile: text, address: text }).partial(),
  answers: z.object({
    selfFiling: z.boolean(), job: z.enum(["employee", "freelancer", "both", "other"]).nullable(), gross: money.nullable(), withheld: money.nullable(), freelanceNet: money.nullable(), freelanceNetRate: z.enum(["2.2","3.3","mixed"]).nullable(), otherNet: money.nullable(), otherJoin: z.boolean().nullable(), spouse: z.boolean().nullable(),
    olderChildren: count.nullable(), youngerChildren: count.nullable(), newborn: count.nullable(), parents: count.nullable(), seniors: count.nullable(),
    disabled: count.nullable(), married: z.boolean().nullable(), noHouse: z.boolean().nullable(), smallCompany: z.enum(["youth", "other", "no"]).nullable(),
    freelanceCode: z.string().regex(/^\d{6}$/).nullable(), bigFreelance: z.boolean().nullable(), freelanceCosts: money.nullable(),
    siblings: count.nullable(), elder: count.nullable(), single: z.boolean().nullable(), woman: z.boolean().nullable(), lateFiling: z.boolean().nullable(), spouseGross: money.nullable(),
    mortgage: z.enum(["both", "either", "plain", "short", "old", "no"]).nullable(),
  }).partial(),
}).partial();
const category = z.enum(DEDUCT_CATEGORIES as [DeductCategory, ...DeductCategory[]]);
const itemSchema = z.object({
  confirm: z.boolean(), category, pay: z.enum(["card", "debit", "cash"]).nullable(), date, name: text, amount: z.number().int().min(-1_000_000_000_000).max(1_000_000_000_000), keep: z.boolean(),
}).partial();
const paySchema = z.object({ confirm: z.boolean(), gross: money, cost: money, tax: money, settledTax: money, pension: money, health: money, employment: money, date, payer: text, payerNo: z.string().max(20).regex(/^[\d\s-]*$/) }).partial();

/** 화면에 그대로 보여줄 오류 */
class UserError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}
const parse = <T>(schema: z.ZodType<T>, body: unknown): T => {
  const result = schema.safeParse(body);
  if (!result.success) throw new UserError("입력한 값을 확인해 주세요.");
  return result.data;
};
function selectedMode({mode}: Workspace) {
  if (!mode) throw new UserError("먼저 개인인지 사업자인지 골라 주세요.",409);
  return mode;
}
const clean = <T extends object>(value: T) =>
  Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as Partial<T>;

// RFC 9110 §12.5.3: an explicitly named coding takes precedence over '*', including q=0.
function acceptsGzip(header: string | undefined): boolean {
  let gzip: number | undefined, wildcard: number | undefined;
  for (const item of (header ?? "").split(",")) {
    const [coding, ...parameters] = item.trim().toLowerCase().split(/\s*;\s*/);
    if (coding !== "gzip" && coding !== "*") continue;
    const q = parameters.length === 0 ? 1 : parameters.length === 1 && /^q=(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(parameters[0]!)
      ? Number(parameters[0]!.slice(2)) : 0;
    if (coding === "gzip") gzip = q;
    else wildcard = q;
  }
  return (gzip ?? wildcard ?? 0) > 0;
}

export async function buildServer(): Promise<FastifyInstance> {
  const app = Fastify({ logController: new LogController({ disableRequestLogging: true }), logger: { level: process.env.LOG_LEVEL ?? "warn" }, bodyLimit: 1024 * 1024, requestTimeout: SHARED ? 180_000 : 0, trustProxy: SHARED ? "127.0.0.1" : false });
  await app.register(fastifyMultipart, { throwFileSizeLimit: false, limits: { fileSize: FILE_BYTES + 1, files: 50, fieldSize: 1024, fields: 4 } });
  app.addHook("onClose", closeOcr);
  app.addHook("onClose", closeHometax);
  if (!SHARED) await loadHometax();

  app.addHook("onRequest", async (request, reply) => {
    reply.headers({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY",
      "Permissions-Policy": "geolocation=(), microphone=()",
      "Content-Security-Policy":
        "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; frame-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    });
    // Ledger values, errors, document titles and even search queries may
    // describe private financial matters; no API response belongs in a shared cache.
    if (request.url.startsWith("/api/")) reply.header("Cache-Control","no-store");
    const host = request.headers.host ?? "";
    // 내 컴퓨터에서만 쓰는 서버를 다른 웹페이지가 몰래 부르지 못하게 한다.
    if (!SHARED && !LOOPBACK.test(host) && LOOPBACK.test(process.env.HOST ?? "127.0.0.1")) {
      return reply.code(403).send({ message: "허용되지 않은 주소예요." });
    }
    const { origin } = request.headers;
    if (origin && request.method !== "GET" && request.method !== "HEAD") {
      const target = `${request.protocol}://${host}`;
      if (!URL.canParse(target) || origin !== new URL(target).origin) return reply.code(403).send({ message: "허용되지 않은 요청이에요." });
    }
  });

  // 받기 링크나 PDF 미리보기가 실패하면 앱 대신 {"message": …} 글자만 남는다. 까닭과 돌아갈 길을 보여 준다.
  app.addHook("onSend", async (request, reply, payload) => {
    if (reply.statusCode < 400 || typeof payload !== "string" || !/^(document|iframe)$/.test(String(request.headers["sec-fetch-dest"]))
      || !String(reply.getHeader("content-type")).startsWith("application/json")) return payload;
    const message = String((JSON.parse(payload) as { message?: string }).message ?? "처리하지 못했어요.").replace(/[&<>"]/g, sign => `&#${sign.charCodeAt(0)};`);
    reply.removeHeader("content-length");
    reply.headers({ "Content-Type": "text/html; charset=utf-8", "Content-Disposition": "inline", "X-Frame-Options": "SAMEORIGIN", "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'" });
    return `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><title>TaxFlow</title>
<body style="font:17px/1.6 system-ui,sans-serif;max-width:28rem;margin:20vh auto 0;padding:0 24px"><p role="alert">${message}</p><p><a href="/" target="_top">TaxFlow로 돌아가기</a></p>`;
  });

  // 인터넷으로 쓰는 서버에서는 장부 전체가 버튼마다 오간다. 압축해서 보낸다.
  if (SHARED) app.addHook("onSend", async (request, reply, payload) => {
    if (typeof payload !== "string" || payload.length < 2048 || !String(reply.getHeader("content-type")).startsWith("application/json")) return payload;
    reply.header("Vary","Accept-Encoding");
    if (!acceptsGzip(request.headers["accept-encoding"])) return payload;
    const body = await gzipAsync(payload);
    reply.headers({ "Content-Encoding": "gzip", "Content-Length": body.length });
    return body;
  });

  /** 같이 쓰는 서버에서는 쿠키로 보관함을 나눈다. 내 컴퓨터에서는 항상 하나다. */
  const visitorOf = (request: FastifyRequest, reply: FastifyReply): string | null => {
    if (!SHARED) return null;
    const found = request.headers.cookie?.match(/(?:^|;\s*)tf_box=([0-9a-f]{48})(?:;|$)/)?.[1];
    if (!isVisitorId(found) && request.routeOptions.url !== "/api/state") {
      throw new UserError("보관함 연결이 끊겼어요. 새로고침한 뒤 다시 이용해 주세요.", 401);
    }
    const id = found ?? newVisitorId();
    const secure = request.protocol === "https" ? "; Secure" : "";
    reply.header("Set-Cookie", `tf_box=${id}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${VISITOR_SECONDS}${secure}`);
    request.headers.cookie = `tf_box=${id}`;
    return id;
  };
  const view = ({ before: _before, ...workspace }: Workspace) => ({ ...workspace, today: todayKst(), shared: SHARED, appVersion: VERSION,
    hometax: SHARED ? null : hometaxView() });
  // 같은 묶음의 저장이 끝날 때마다 만료를 연장한다. 이전 타이머가 새 작업을 지우지 않게 한다.
  const undoing = new Map<string | null, NodeJS.Timeout>();
  app.addHook("onClose", () => undoing.forEach(timer => clearTimeout(timer)));
  const uploading = new Map<UndoAction, string | null>();
  const actionFor = (visitor: string | null, reply: FastifyReply): UndoAction => {
    const id = randomUUID();
    return { id, saved(undoAvailable) {
      if (!SHARED) cancelPendingEfile();
      clearTimeout(undoing.get(visitor));
      undoing.delete(visitor);
      // 다른 탭의 저장이 중간에 끼면 일부 파일만 취소하는 번호를 내보내지 않는다.
      if (!undoAvailable) {reply.removeHeader("X-TaxFlow-Undo");return;}
      reply.header("X-TaxFlow-Undo", id);
      const expire = () => {
        // 파일을 여러 개 읽는 동안에는 지우지 않는다. 먼저 저장한 파일까지 한 번에 되돌려야 한다.
        if ([...uploading.keys()].some(action => action.id === id)) { undoing.set(visitor,setTimeout(expire,UNDO_MS).unref()); return; }
        undoing.delete(visitor);
        void expireUndo(visitor,id).catch(() => app.log.error("되돌리기 정리 실패"));
      };
      undoing.set(visitor,setTimeout(expire,UNDO_MS).unref());
    }};
  };
  // 탭마다 보던 장부가 다를 수 있다. 이전 클라이언트는 기존 요청 모양도 그대로 허용한다.
  const checkMode = (request: FastifyRequest, workspace: Workspace) => {
    // 내려받기 링크는 머리글을 달 수 없어 주소에 장부를 적는다.
    const shown = request.headers["x-taxflow-mode"] ?? (request.query as { book?: string } | undefined)?.book;
    if (shown && shown !== workspace.mode) throw new UserError("다른 탭에서 장부가 바뀌었어요. 새로고침해 주세요.", 409);
    const period = request.headers["x-taxflow-period"] ?? (request.query as { period?: string } | undefined)?.period;
    if (period && period !== viewedPeriod(workspace)) throw new UserError("다른 탭에서 신고 기간이 바뀌었어요. 새로고침해 주세요.", 409);
    return workspace;
  };
  const scoped = (mode: Mode, work: Work): Work => (ws,before) => {
    if (ws.mode !== mode) throw new UserError("다른 장부가 열려 있어요. 새로고침해 주세요.",409);
    return work(ws,before);
  };
  type Work = (workspace: Workspace, before: Workspace["before"]) => Promise<void> | void;
  const change = (request: FastifyRequest, reply: FastifyReply, work: Work, remember = false) => {
    const visitor = visitorOf(request, reply);
    const action = remember ? actionFor(visitor, reply) : undefined;
    let replaced = false;
    const save = () => withWorkspace(visitor, async (workspace, before) => {
      checkMode(request, workspace);
      const { mode, business, personal } = workspace;
      const period = viewedPeriod(workspace);
      await work(workspace, before);
      replaced = mode !== workspace.mode || period !== viewedPeriod(workspace) || business !== workspace.business || personal !== workspace.personal;
      refreshTables(workspace);
      return view(workspace);
    }, action, () => {
      if (!SHARED && !action) cancelPendingEfile();
      if (!replaced) return;
      for (const [pending, owner] of uploading) if (owner === visitor) pending.cancelled = true;
    },["/api/clear","/api/demo"].includes(request.routeOptions.url??"")?"reset":
      request.routeOptions.url==="/api/restore"?"restore":request.routeOptions.url==="/api/undo"?"undo":
      request.routeOptions.url?.startsWith("/api/workflows")||request.routeOptions.url?.startsWith("/api/filing-snapshots")||
      request.routeOptions.url?.startsWith("/api/reconcile")||request.routeOptions.url?.startsWith("/api/imports")?"workflow":"edit");
    const replace = ["/api/mode", "/api/clear", "/api/demo", "/api/restore", "/api/undo"].includes(request.routeOptions.url ?? "");
    return !SHARED && replace ? downloadTask(save) : save();
  };
  const undoable = (request: FastifyRequest, reply: FastifyReply, work: Work) => change(request,reply,work,true);
  const idOf = (request: FastifyRequest) => (request.params as { id: string }).id;

  const workflowContext:WorkflowContext={
    visitor:visitorOf,revision:workflowRevision,
    fail(message,status=400):never{throw new UserError(message,status);},
    async read(request,reply){const ws=checkMode(request,await loadWorkspace(visitorOf(request,reply)));selectedMode(ws);return ws;},
    write(request,reply,revision,work){
      return undoable(request,reply,async ws=>{
        selectedMode(ws);
        if(workflowRevision(ws)!==revision)throw new UserError("장부나 확인 범위가 바뀌었어요. 최신 자료를 다시 확인해 주세요.",409);
        await work(ws);
      });
    },
    pin(request,reply,select){
      return pinWorkspace(visitorOf(request,reply),ws=>{checkMode(request,ws);selectedMode(ws);return select(ws);});
    }
  };
  registerFilingRoutes(app,workflowContext);
  registerSettlementRoutes(app,workflowContext);
  registerEvidenceRoutes(app,workflowContext);
  registerImportRoutes(app,workflowContext);
  registerOcrRoutes(app,workflowContext);
  app.get("/api/workflows/tax-planning",async(request,reply)=>{
    const ws=await workflowContext.read(request,reply),book=ws[selectedMode(ws)];
    const query=parse(z.object({lineKey:z.string().min(1).max(2048).optional(),revision:revisionShape.optional()}),request.query);
    const revision=workflowRevision(ws);
    const view=taxPlanningView(ws,book.workflow?.planning,filingData(book).snapshots,todayKst());
    if (query.lineKey === undefined) return {...view,revision};
    if (ws.mode !== "business" || query.revision && query.revision !== revision)
      throw new UserError("장부가 바뀌었어요. 최신 신고서에서 다시 확인해 주세요.",409);
    const form=view.trace.forms.find(f=>f.lines.some(l=>l.key===query.lineKey));
    if (!form) throw new UserError("현재 신고서에 없는 칸이에요.",404);
    const index=form.lines.findIndex(l=>l.key===query.lineKey), line=form.lines[index]!;
    const source=formLineSources(ws.business,form.id,line,index);
    const rows=source.rows.map(e=>({id:e.id,date:e.date,supply:e.supply,vat:e.vat,total:e.total,
      allocatedVat:source.allocated?.(e),docIds:e.docIds}));
    const ids=new Set([...rows.flatMap(r=>r.docIds),...source.applied.map(d=>d.id)]);
    const documents=ws.business.docs.filter(d=>ids.has(d.id)).map(d=>({id:d.id,label:d.name,
      original:`/api/documents/${encodeURIComponent(d.id)}/file?original=1&book=business&period=${viewedPeriod(ws)}`}));
    const kind=source.allocated ? "allocated-vat" : source.direct ? "direct" : rows.length ? "calculation" : "no-ledger-rows";
    return {revision,form:form.id,line,kind,rows,documents};
  });
  app.post("/api/workflows/tax-planning/action",async(request,reply)=>{
    const body=parse(z.strictObject({revision:revisionShape,action:z.unknown()}),request.body);
    return workflowContext.write(request,reply,body.revision,ws=>{
      const book=ws[selectedMode(ws)];
      workflowState(book).planning=applyTaxPlanningAction(ws,book.workflow?.planning,body.action,filingData(book).snapshots);
    });
  });
  app.post("/api/workflows/tax-planning/scenario",async(request,reply)=>{
    const body=parse(z.strictObject({revision:revisionShape,scenario:z.unknown()}),request.body);
    const ws=await workflowContext.read(request,reply),book=ws[selectedMode(ws)];
    if(workflowRevision(ws)!==body.revision)throw new UserError("장부가 바뀌었어요. 가정을 다시 확인해 주세요.",409);
    return compareTaxPlanning(ws,body.scenario,book.workflow?.planning,filingData(book).snapshots,todayKst());
  });
  app.get("/api/workflows/history",async(request,reply)=>{
    const ws=await workflowContext.read(request,reply);
    return auditData(ws[selectedMode(ws)]);
  });

  app.get("/api/health", async () => {
    const [law, qa] = await Promise.all([getCorpusMetadata(), getNtsQaMetadata()]);
    return { ok: true, version: VERSION, ocr: ocrName, lawDocuments: law?.documentCount ?? 0, qaDocuments: qa?.documentCount ?? 0, lawAvailable:!!law,qaAvailable:!!qa };
  });
  app.get("/api/state", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    return view(await loadWorkspace(visitorOf(request, reply)));
  });
  app.post("/api/set-aside", async (request, reply) => {
    const visitor = visitorOf(request, reply);
    await setAside(visitor);
    return view(await loadWorkspace(visitor));
  });

  app.post("/api/mode", (request, reply) =>
    change(request, reply, (workspace) => { workspace.mode = parse(modeSchema, request.body).mode; }));

  app.post("/api/documents", async (request, reply) => {
    const visitor = visitorOf(request, reply);
    const action = actionFor(visitor, reply);
    const results: UploadResult[] = [];
    uploading.set(action, visitor);
    // 한 요청은 한 번에 한 파일만 읽어 다른 방문자의 처리 공간을 남긴다.
    try {
      const mode = selectedMode(checkMode(request, await loadWorkspace(visitor, action)));
      let password: string | undefined;
      let zipped = false;
      for await (const part of request.parts()) {
        if (part.type === "field") {
          if (part.fieldname === "password" && typeof part.value === "string" && !part.valueTruncated) password = part.value;
          continue;
        }
        const name = part.filename;
        const buffer = await part.toBuffer();
        if (part.file.truncated || buffer.length > FILE_BYTES) {
          results.push({ docId: null, name, status: "failed", reason: "unreadable", message: "파일 하나는 25MB까지 올릴 수 있어요." });
          continue;
        }
        const zip = /\.zip$/i.test(name);
        if (zipped || (zip && results.length)) {
          results.push({ docId:null, name, status:"failed", message:"ZIP은 한 번에 하나씩 올려 주세요." });
          continue;
        }
        zipped = zip;
        results.push(...await ingestUpload(visitor, { name, buffer, password }, mode, action));
      }
    } catch (error) {
      if (!results.length) throw error;
      results.push({ docId: null, name: "남은 파일", status: "failed",
        message: (error as FastifyError).code === "FST_FILES_LIMIT" ? "한 번에 50개까지 올릴 수 있어요." : "나머지 파일을 받지 못했어요. 빠진 파일만 다시 올려 주세요." });
    } finally { uploading.delete(action); }
    if (results.length === 0) throw new UserError("올린 파일이 없어요.");
    const state=await loadWorkspace(visitor,action);
    if (!action.currentUndo) reply.removeHeader("X-TaxFlow-Undo");
    return { results, state: view(state) };
  });

  /** 홈택스·카드사에서 받기. 이 컴퓨터의 다운로드 폴더를 보므로 여러 사람이 쓰는 서버에서는 열지 않는다. */
  const ownComputer = () => { if (SHARED) throw new UserError("내 컴퓨터에 설치한 TaxFlow에서만 쓸 수 있어요.", 404); };
  app.put("/api/hometax", async (request, reply) => {
    ownComputer();
    await downloadTask(() => setHometax(parse(z.object({ on: z.boolean(), folder: z.string().trim().min(1).max(1000).optional() }), request.body)));
    return view(await loadWorkspace(visitorOf(request, reply)));
  });
  // 화면이 켜져 있는 동안 몇 초마다 부른다. 새 파일이 없으면 장부를 보내지 않는다.
  app.post("/api/hometax/receive", async (request, reply) => {
    ownComputer();
    const visitor = visitorOf(request, reply);
    const { password } = parse(z.object({ password: z.string().max(100).optional() }), request.body ?? {});
    return downloadTask(async () => {
      const action = actionFor(visitor, reply);
      uploading.set(action,visitor);
      try {
        const { mode } = checkMode(request, await loadWorkspace(visitor, action));
        if (!mode) return { results: [], state: null };
        const results: UploadResult[] = [];
        for await (const file of receive(mode, password !== undefined)) {
          const rows = await ingestUpload(visitor, { ...file, password }, mode, action);
          keepLocked(file, mode, rows);
          results.push(...rows);
        }
        const state=results.length ? view(await loadWorkspace(visitor,action)) : null;
        if (!action.currentUndo) reply.removeHeader("X-TaxFlow-Undo");
        return { results, state };
      } finally {uploading.delete(action);}
    });
  });

  /* 부가세 전자신고 파일. 장부로 만들어 내려받거나 홈택스 창에 넣는다. 로그인·검증·제출은 사용자가 한다. */
  const count = z.number().int().min(0).max(99_999);
  const checkFilingBook = async (mode: Mode, book: Workspace[Mode], today: string) => {
    const current = await loadWorkspace(null);
    if (today !== todayKst()) throw new UserError("날짜가 바뀌었어요. 파일을 다시 만들어 주세요.",409);
    if (current.mode !== mode || JSON.stringify(current[mode]) !== JSON.stringify(book)) {
      throw new UserError("장부가 바뀌었어요. 신고 파일을 다시 만들어 주세요.", 409);
    }
  };
  const efileSchema = z.object({
    ownerIdNo: z.string().max(20), hometaxId: z.string().trim().min(1).max(20).regex(/^[\x21-\x7e]+$/),
    premises: z.object({ owned: z.boolean(), tables: count, chairs: count, employees: count }),
    bank: z.string().refine(code => code in BANKS), account: z.string().max(30).regex(/^[\d\s-]*$/),
  }).partial();
  const efile = async <T>(request: FastifyRequest, reply: FastifyReply, work: (book: Workspace["business"]) => Promise<T>): Promise<T> => {
    ownComputer();
    const { business, mode } = checkMode(request, await loadWorkspace(visitorOf(request, reply)));
    if (mode !== "business") throw new UserError("사업자 장부에서만 쓸 수 있어요.", 409);
    try { return await work(business); } catch (error) {
      if (error instanceof EfileError || error instanceof BridgeError) throw new UserError(error.message);
      throw error;
    }
  };
  // 자료실 1282 Ⅰ.8. 암호화 전환용 원본은 서버에 남기거나 브라우저에 자동으로 넣지 않는다.
  app.get("/api/efile-exempt", (request, reply) => efile(request, reply, async book => exemptFiling(book).view));
  app.post("/api/efile-exempt", (request, reply) => efile(request, reply, async book => {
    const today = todayKst();
    const {view, file} = exemptFiling(book, parse(exemptInput, request.body), today);
    reply.header("Cache-Control","no-store");
    if (!file) return reply.code(422).send(view);
    await checkFilingBook("business", book, today);
    return reply.header("Content-Type","application/octet-stream")
      .header("Content-Disposition",'attachment; filename="' + file.filename + '"').send(file.bytes);
  }));

  app.get("/api/efile-exempt/invoices", (request, reply) => efile(request, reply, async book => invoiceFiling(book).view));
  app.post("/api/efile-exempt/invoices", (request, reply) => efile(request, reply, async book => {
    const today = todayKst();
    const {view, file} = invoiceFiling(book, parse(invoiceInput, request.body), today);
    reply.header("Cache-Control","no-store");
    if (!file) return reply.code(422).send(view);
    await checkFilingBook("business", book, today);
    return reply.header("Content-Type","application/octet-stream")
      .header("Content-Disposition",'attachment; filename="' + file.filename + '"').send(file.bytes);
  }));

  const efileState = async (book: Workspace["business"]) => ({ ...await efileView(book), step: uploadStep(), stuck: uploadStuck() });
  app.get("/api/efile", (request, reply) => efile(request, reply, efileState));
  // 같은 날의 파일명은 같다. 다른 탭의 요청도 창에서 선택 중인 파일을 바꾸지 못하게 한다.
  app.post("/api/efile", (request, reply) => downloadTask(() => efile(request, reply, async book => {
    if (["login", "menu", "attached"].includes(uploadStep()))
      throw new UserError("앞서 연 홈택스 창이 있어요. 다시 만들려면 그 창을 닫아 주세요.", 409);
    const { send, ...settings } = parse(efileSchema.extend({ send: z.boolean() }), request.body);
    if (Object.keys(settings).length) await saveEfileSettings(settings);
    const today = todayKst();
    const { filename, path: file, payable, notes } = await buildEfile(book, today);
    await checkFilingBook("business", book, today);
    // 창을 열지 못해도 만든 파일은 받을 수 있어야 한다.
    const problem = send ? await uploadToHometax(file).then(() => null, (error: unknown) => {
      if (error instanceof BridgeError) return error.message;
      throw error;
    }) : null;
    return { ...await efileState(book), made: { filename, payable, notes, problem } };
  })));
  app.delete("/api/efile", (request, reply) => downloadTask(() => efile(request, reply, async book => {
    await forgetHometaxWindow();
    await forgetEfile();
    return efileState(book);
  })));
  app.get("/api/efile/:name", (request, reply) => efile(request, reply, async book => {
    const { name } = request.params as { name: string };
    const data = name.slice(0, 10) === book.profile.bizNo.replace(/\D/g, "") ? await readEfile(name, book) : null;
    if (!data || efileBlock(book)) throw new UserError("신고 파일을 다시 만들어 주세요.", 404);
    return reply.header("Content-Type", "application/octet-stream").header("Content-Disposition", `attachment; filename="${name}"`)
      .header("Cache-Control", "no-store").send(data);
  }));

  /* 개인 종합소득세 전자신고 파일. 부가세와 같은 방식이고 홈택스 창은 하나를 함께 쓴다. */
  const idNo = z.string().max(20).regex(/^[\d\s-]*$/), short = z.string().trim().max(60);
  const incomeEfileSchema = z.object({
    idNo, hometaxId: z.string().trim().min(1).max(20).regex(/^[\x21-\x7e]+$/), disabled: z.boolean(),
    bank: z.string().refine(code => code === "" || code in BANKS), account: z.string().max(30).regex(/^[\d\s-]*$/),
    home: z.string().trim().max(120),
    family: z.record(z.string().regex(/^(spouse|child|parent|sibling|owner)-\d{1,2}$/), z.object({ name: short, idNo, inlaw: z.boolean(), disabled: z.boolean(),
      relation: z.enum(["spouse", "child", "parent", "sibling"]) }).partial()),
    donees: z.record(z.string().max(80), z.object({ name: short, no: z.string().max(20), religious: z.boolean() }).partial()),
  }).partial();
  const personalEfile = async <T>(request: FastifyRequest, reply: FastifyReply, work: (book: Workspace["personal"]) => Promise<T>): Promise<T> => {
    ownComputer();
    const { personal, mode } = checkMode(request, await loadWorkspace(visitorOf(request, reply)));
    if (mode !== "personal") throw new UserError("개인 장부에서만 쓸 수 있어요.", 409);
    try { return await work(personal); } catch (error) {
      if (error instanceof EfileError || error instanceof BridgeError) throw new UserError(error.message);
      throw error;
    }
  };
  const incomeState = async (book: Workspace["personal"]) => ({ ...await incomeView(book), banks: BANKS, step: uploadStep(), stuck: uploadStuck() });
  app.get("/api/efile-income", (request, reply) => personalEfile(request, reply, incomeState));
  const sendIncome = async (request: FastifyRequest, mode: Mode, book: Workspace[Mode], build: (today: string) => ReturnType<typeof buildIncomeEfile>) => {
    if (["login", "menu", "attached"].includes(uploadStep()))
      throw new UserError("앞서 연 홈택스 창이 있어요. 다시 만들려면 그 창을 닫아 주세요.", 409);
    const { send, ...settings } = parse(incomeEfileSchema.extend({ send: z.boolean() }), request.body);
    if (Object.keys(settings).length) await saveIncomeSettings(settings);
    const today = todayKst();
    const { filename, path: file, payable, notes } = await build(today);
    await checkFilingBook(mode, book, today);
    const problem = send ? await uploadToHometax(file, HOMETAX_INCOME).then(() => null, (error: unknown) => {
      if (error instanceof BridgeError) return error.message;
      throw error;
    }) : null;
    return { filename, payable, notes, problem };
  };
  app.post("/api/efile-income", (request, reply) => downloadTask(() => personalEfile(request, reply, async book => {
    const made = await sendIncome(request, "personal", book, today => buildIncomeEfile(book, today));
    return { ...await incomeState(book), made };
  })));
  app.delete("/api/efile-income", (request, reply) => downloadTask(() => personalEfile(request, reply, async book => {
    await forgetHometaxWindow();
    await forgetIncomeEfile();
    return incomeState(book);
  })));
  app.get("/api/efile-income/:name", (request, reply) => personalEfile(request, reply, async book => {
    const { name } = request.params as { name: string };
    const data = await readIncomeEfile(name, book);
    if (!data || isLate(book.year, todayKst()) !== name.endsWith(".04")) throw new UserError("신고 파일을 다시 만들어 주세요.", 404);
    return reply.header("Content-Type", "application/octet-stream").header("Content-Disposition", `attachment; filename="${name}"`)
      .header("Cache-Control", "no-store").send(data);
  }));

  /* 사업자의 종합소득세 파일. 주민등록번호와 홈택스 창은 개인 장부와 함께 쓴다. */
  const ownerState = async (book: Workspace["business"]) => ({ ...await ownerView(book), banks: BANKS, step: uploadStep(), stuck: uploadStuck() });
  app.get("/api/efile-owner", (request, reply) => efile(request, reply, ownerState));
  app.post("/api/efile-owner", (request, reply) => downloadTask(() => efile(request, reply, async book => {
    const made = await sendIncome(request, "business", book, today => buildOwnerEfile(book, today));
    return { ...await ownerState(book), made };
  })));
  app.delete("/api/efile-owner", (request, reply) => downloadTask(() => efile(request, reply, async book => {
    await forgetHometaxWindow();
    await forgetIncomeEfile();
    return ownerState(book);
  })));
  app.get("/api/efile-owner/:name", (request, reply) => efile(request, reply, async book => {
    const { name } = request.params as { name: string };
    const data = await readIncomeEfile(name, book);
    if (!data || isLate(book.period.year, todayKst()) !== name.endsWith(".04") || (await ownerView(book)).block) throw new UserError("신고 파일을 다시 만들어 주세요.", 404);
    return reply.header("Content-Type", "application/octet-stream").header("Content-Disposition", `attachment; filename="${name}"`)
      .header("Cache-Control", "no-store").send(data);
  }));

  app.get("/api/documents/:id/file", async (request, reply) => {
    const visitor = visitorOf(request, reply);
    let doc: Workspace[Mode]["docs"][number] | undefined;
    const pin = await pinWorkspace(visitor, workspace => {
      checkMode(request,workspace);
      doc = workspace[selectedMode(workspace)].docs.find(item => item.id === idOf(request));
      if (!doc) throw new UserError("원본을 찾지 못했어요.",404);
      return doc.previewId ? [doc.id,doc.previewId] : [doc.id];
    });
    const found = doc!;
    try {
      const raw=(request.query as {original?:string}|undefined)?.original==="1";
      const preview=raw ? null : await optionalPreview(visitor,found);
      let buffer=preview;
      if(preview)await verifyOriginalForPreview(visitor,found);
      if(!buffer){
        try {buffer=await readVerifiedOriginal(visitor,found);}
        catch(error){
          if(error instanceof OriginalIntegrityError)throw error;
          throw new UserError("원본을 읽지 못했어요. 예시 자료이거나 파일이 없어요.",404);
        }
      }
      const inline: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", bmp: "image/bmp", heic: "image/heic", pdf: "application/pdf" };
      const type = inline[found.ext];
      const filename = encodeURIComponent(toUSVString(found.name)).replace(/['()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase());
      return reply
        .header("X-TaxFlow-Document-View",preview?"preview":"original")
        .header("Content-Type", type ?? "application/octet-stream")
        .header("Content-Disposition", `${type ? "inline" : "attachment"}; filename*=UTF-8''${filename}`)
        .header("X-Frame-Options", "SAMEORIGIN")
        .header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'")
        .header("Cache-Control", "no-store")
        .send(buffer);
    } finally { await pin.release().catch(() => app.log.error("원본 읽기 정리 실패")); }
  });
  app.delete("/api/documents/:id", (request, reply) =>
    undoable(request, reply, (workspace) => {
      if (selectedMode(workspace) === "business") removeDoc(workspace.business, idOf(request));
      else removePersonalDoc(workspace.personal, idOf(request));
    }));
  app.post("/api/documents/:id/flip", (request, reply) =>
    change(request, reply, scoped("business", ({ business }) => {
      if (!flipDoc(business, idOf(request))) throw new UserError("직접 고쳤거나 다른 자료와 합친 거래예요. 거래를 열어 하나씩 바꿔 주세요.");
      const doc = business.docs.find((item) => item.id === idOf(request));
      if (doc) delete doc.unsure;
    })));
  app.post("/api/documents/:id/sure", (request, reply) =>
    change(request, reply, scoped("business", ({ business }) => {
      const doc = business.docs.find((item) => item.id === idOf(request));
      if (doc) delete doc.unsure;
    })));

  /** 원본이 없는 거래. 하루치나 한 달치 현금 매출을 한 줄로 적는다. */
  app.post("/api/entries", (request, reply) =>
    undoable(request, reply, (workspace) => {
      if (workspace.mode !== "business") throw new UserError("사업자 장부에서 적어 주세요.",409);
      const body = parse(z.object({ direction: z.enum(["sale", "purchase"]), date, merchant: text.default(""), total: money.min(1), evidence }), request.body);
      if (body.date > todayKst()) throw new UserError("오늘까지의 날짜를 골라 주세요.");
      if (workspace.business.demo) workspace.business = createBook(todayKst());
      const { business } = workspace;
      addManual(business, body);
      settlePeriod(business, todayKst());
    }));
  app.patch("/api/entries/:id", (request, reply) =>
    undoable(request, reply, scoped("business", ({ business }) => {
      const patch = clean(parse(entrySchema, request.body)) as Parameters<typeof patchEntry>[2];
      const original = business.entries.find((e) => e.id === idOf(request));
      if (patch.merchantNo) {
        if (!isBizNo(patch.merchantNo)) throw new UserError("없는 사업자등록번호예요. 원본의 숫자 10자리를 확인해 주세요.");
        patch.merchantNo = formatBizNo(patch.merchantNo);
      }
      if (original) {
        const { supply, vat, date, direction, merchant } = { ...original, ...patch };
        if (original.check && !(isIncluded(original) && original.direction === "purchase") && patch.confirm && (!patch.date || !patch.direction || !patch.merchant || !patch.supply || patch.vat === undefined)) {
          throw new UserError("원본의 날짜·거래처·구분·금액을 함께 확인해 주세요.");
        }
        if ((!original.check || patch.confirm) && (!merchant || !supply || (patch.date && date > todayKst()) ||
            (vat && (Math.sign(vat) !== Math.sign(supply) || Math.abs(vat) > Math.abs(supply) / 10 + 1)))) {
          throw new UserError("날짜·공급가액·부가세를 확인해 주세요.");
        }
        if (patch.gift && (direction !== "purchase" || patch.gift.date < date || patch.gift.date > todayKst())) {
          throw new UserError("매입일 이후 실제 사용·증여일을 입력해 주세요.");
        }
      }
      const done = patchEntry(business, idOf(request), patch);
      if (!done) throw new UserError("이미 지워진 거래예요.", 404);
      if (done.also) reply.header("X-TaxFlow-Also", done.also);
      if (patch.confirm) settlePeriod(business, todayKst());
    })));
  app.delete("/api/entries/:id", (request, reply) =>
    undoable(request, reply, scoped("business", ({ business }) => {
      markRemoved(business.docs, business.entries, idOf(request));
      business.entries = business.entries.filter((entry) => entry.id !== idOf(request));
      reconcileLedger(business);
    })));
  app.patch("/api/answers", (request, reply) =>
    undoable(request, reply, scoped("business", ({ business }) => { changeAnswers(business, clean(parse(answersSchema, request.body))); })));
  // 바뀐 칸만 받는다. 목록을 통째로 받으면 빠르게 이어 적은 칸이 앞의 칸을 지운다.
  app.patch("/api/tenants/:id", (request, reply) => undoable(request, reply, scoped("business", ({ business }) => {
    const id = idOf(request), list = business.tenants ?? [];
    const patch = parse(tenantPatch, request.body);
    const row = list.find(t => t.id === id) ?? suggestedTenants(business, business.period).find(t => t.id === id)
      ?? { id, name: "", no: "", floor: "", unit: "", area: "", deposit: null, rent: null };
    const next = parse(tenantSchema, { ...row, ...patch, from: patch.from === null ? undefined : patch.from ?? row.from, to: patch.to === null ? undefined : patch.to ?? row.to });
    if (next.from && next.to && next.to < next.from) throw new UserError("나간 날이 들어온 날보다 빨라요.");
    if (!list.includes(row) && list.length >= 300) throw new UserError("세입자는 300곳까지 적을 수 있어요.");
    business.tenants = list.includes(row) ? list.map(t => t === row ? next : t) : [...list, next];
  })));
  app.delete("/api/tenants/:id", (request, reply) => undoable(request, reply, scoped("business", ({ business }) => {
    business.tenants = (business.tenants ?? []).filter(t => t.id !== idOf(request));
  })));
  app.patch("/api/vat-filing-date", (request, reply) =>
    change(request, reply, scoped("business", ({ business }) => {
      const body = parse(periodSchema.extend({ date: date.nullable() }), request.body);
      const annual = business.profile.taxpayer === "simplified";
      if (body.date && body.date <= (annual ? annualRange({ ...business, period: body }) : vatPeriod(business, body)).end) throw new UserError("해당 반기가 끝난 뒤의 신고일을 입력해 주세요.");
      const key = body.year + "-" + (annual ? "simplified" : body.half);
      business.vatFilingDates ??= {};
      if (body.date) business.vatFilingDates[key] = body.date;
      else delete business.vatFilingDates[key];
    })));
  app.patch("/api/filed", (request, reply) => undoable(request, reply, (ws, before) => {
    const { id, done } = parse(z.object({ id: z.enum(["vat", "vat-simple", "exempt-status", "income", "personal", ...CHORES]), done: z.boolean() }), request.body);
    return scoped(id === "personal" ? "personal" : "business", ({ business, personal }) => {
      if (CHORES.some(chore => chore === id)) return finishChore(business, id, todayKst());
      if (id !== "personal") {
        const filing = businessFilings(business).find(f => f.id === id);
        if (!filing) throw new UserError("현재 사업자 유형이나 신고 기간과 맞지 않아요. 새로고침해 주세요.",409);
        return markFiled(business, id, done, filing.amount);
      }
      const { [personal.year]: _, ...rest } = personal.filed ?? {};
      personal.filed = done ? { ...rest, [personal.year]: -calculatePersonal(personal).refund } : rest;
    })(ws, before);
  }));
  app.patch("/api/profile", (request, reply) =>
    change(request, reply, scoped("business", ({ business }) => {
      const patch = clean(parse(profileSchema, request.body));
      if (patch.bizNo) {
        if (!isBizNo(patch.bizNo)) throw new UserError("사업자등록번호가 맞지 않아요. 숫자 10자리를 확인해 주세요.");
        patch.bizNo = formatBizNo(patch.bizNo);
      }
      const { openDate, closeDate } = { ...business.profile, ...patch };
      if ((patch.closeDate || patch.openDate) && closeDate && openDate > closeDate) throw new UserError("폐업일이 개업일보다 빨라요. 날짜를 확인해 주세요.");
      changeProfile(business, patch);
      if (patch.taxpayer) settlePeriod(business, todayKst());
    })));
  app.patch("/api/period", (request, reply) =>
    change(request, reply, scoped("business", ({ business }) => { selectPeriod(business, parse(periodSchema, request.body)); })));

  app.patch("/api/personal", (request, reply) =>
    undoable(request, reply, ({ personal,mode }) => {
      if (mode !== "personal") throw new UserError("개인 장부에서 답해 주세요.",409);
      const patch = parse(personalSchema, request.body);
      if (patch.year) {
        selectPersonalYear(personal, patch.year);
        personal.autoYear = false;
      }
      if (patch.person?.company !== undefined || patch.person?.companyNo !== undefined) {
        for (const pay of personal.pays) if (pay.date.startsWith(personal.year + "-")) delete pay.employerSource;
      }
      Object.assign(personal.person, clean(patch.person ?? {}));
      Object.assign(personal.answers, clean(patch.answers ?? {}));
    }));
  app.patch("/api/pays/:id", (request, reply) =>
    change(request, reply, scoped("personal", ({ personal }) => {
      const pay = personal.pays.find((item) => item.id === idOf(request));
      if (!pay) throw new UserError("이미 지워진 자료예요.", 404);
      const { confirm, ...values } = parse(paySchema, request.body);
      if (confirm && pay.check && (!values.date || !values.gross || values.tax === undefined)) throw new UserError("귀속일과 급여·소득세를 원본에서 확인해 주세요.");
      const next = { ...pay, ...clean(values) };
      if (!next.gross || next.tax + next.health + next.pension + next.employment > next.gross || (next.settledTax ?? 0) > next.gross || (next.cost ?? 0) > next.gross) {
        throw new UserError("급여와 세금·보험료 합계를 확인해 주세요.");
      }
      markPayEdits(pay, clean(values));
      Object.assign(pay, clean(values));
      if (confirm) {
        delete pay.check;
        delete pay.dateMissing;
        settlePersonalYear(personal, todayKst());
      }
    })));
  app.delete("/api/pays/:id", (request, reply) =>
    undoable(request, reply, scoped("personal", ({ personal }) => {
      markRemoved(personal.docs, personal.pays, idOf(request));
      const prior = personal.pays.find(item => item.id === idOf(request) && item.employerSource);
      personal.pays = personal.pays.filter((item) => item.id !== idOf(request));
      if (prior) updateEmployer(personal, Number(prior.date.slice(0,4)), prior);
    })));
  /** 직접 적은 금액. 같은 종류를 다시 적으면 바꿔 넣는다. */
  app.post("/api/items", (request, reply) =>
    change(request, reply, scoped("personal", ({ personal }) => {
      const body = parse(z.object({ category, amount: money }), request.body);
      personal.items = personal.items.filter((item) => !(item.source === "manual" && item.date.startsWith(String(personal.year)) && item.category === body.category));
      if (body.amount > 0) {
        personal.items.push({ id: nextId("i"), docIds: [], ...body, pay: null, date: `${personal.year}-12-31`, name: "직접 적은 금액", source: "manual", reason: "직접 적은 금액이에요." });
      }
    })));
  app.patch("/api/items/:id", (request, reply) =>
    change(request, reply, scoped("personal", ({ personal }) => {
      const item = personal.items.find((other) => other.id === idOf(request));
      if (!item) throw new UserError("이미 지워진 항목이에요.", 404);
      const { confirm, ...values } = parse(itemSchema, request.body);
      if(confirm&&item.check===RECEIPT_CARD_CHECK&&!item.receiptCardReviewKey)
        throw new UserError("겹치는 원본이 너무 많아 확정할 수 없어요. 해당 거래와 원본을 좁혀 다시 확인해 주세요.",409);
      if (values.amount !== undefined && values.amount < 0 && (item.cardBaseAmount === undefined || item.cardBaseAmount >= 0))
        throw new UserError("환불인 카드표 항목만 음수 금액을 입력할 수 있어요.");
      if (confirm && item.check && (!values.date || (item.cardBaseAmount === undefined ? !values.amount : values.amount === undefined)))
        throw new UserError("거래일과 금액을 원본에서 확인해 주세요.");
      if (item.cardBaseAmount !== undefined) {
        if (values.amount !== undefined && (values.amount !== item.amount || confirm)) {
          item.amountEdited = true;
          if (confirm || !item.check) {
            item.cardReviewed = true;
            item.cardApprovedBase = item.cardComputedAmount ?? item.amount;
            item.cardApprovedUncertain = !!item.cardUncertain;
          } else {
            // 금액을 입력하는 것과 보류된 자료를 확인하는 것은 별개의 동작이다.
            delete item.cardReviewed;
          }
        }
        if (values.category !== undefined && values.category !== item.category || values.pay !== undefined && values.pay !== item.pay ||
            values.date !== undefined && values.date !== item.date) item.cardClassEdited = true;
        if (confirm) item.cardReviewed = true;
      }
      const reviewingCardReceipt = !!(confirm && item.receiptCardReviewKey);
      Object.assign(item, clean(values));
      if (values.pay !== undefined) item.payConfirmed = !!values.pay;
      if (item.source === "hometax" && values.amount !== undefined) item.amountEdited = true;
      if (confirm) {
        delete item.check;
        delete item.dateMissing;
        if (reviewingCardReceipt) {
          // 같은 요청에서 금액/날짜까지 수정했으면 수정 뒤 원본 범위로 확인을 결합한다.
          reconcileReceiptCards(personal.items);
          if (item.receiptCardReviewKey) item.receiptCardApprovedKey = item.receiptCardReviewKey;
        }
      }
    })));
  app.delete("/api/items/:id", (request, reply) =>
    undoable(request, reply, scoped("personal", ({ personal }) => {
      markRemoved(personal.docs, personal.items, idOf(request));
      personal.items = personal.items.filter((item) => item.id !== idOf(request));
    })));

  app.post("/api/materials/:id/skip", (request, reply) =>
    undoable(request, reply, (workspace) => {
      const book = workspace[selectedMode(workspace)];
      const list = "period" in book ? businessMaterials(book, todayKst()) : personalMaterials(book, todayKst());
      const id = idOf(request);
      if (!list.some(m => m.id === id && m.skippable)) throw new UserError("자료 목록이 바뀌었어요.", 409);
      book.materialSkips ??= {};
      (book.materialSkips[materialPeriod(book)] ??= []).push(id);
    }));

  app.post("/api/undo", (request, reply) =>
    change(request, reply, (workspace, before) => {
      const expected = request.headers["x-taxflow-undo"];
      if (!before || (expected && before.actionId !== expected)) throw new UserError("그 뒤에 바뀐 내용이 있어 되돌리지 못했어요.", 409);
      const {actionId: _actionId,...previous} = before;
      Object.assign(workspace, previous);
    }));

  app.post("/api/demo", (request, reply) =>
    change(request, reply, (workspace) => {
      const { mode } = parse(modeSchema, request.body);
      const book = mode === "personal" ? workspace.personal : workspace.business;
      if (!book.demo && hasBookData(book)) throw new UserError("내 자료가 있어서 예시를 열지 않았어요.", 409);
      workspace.mode = mode;
      if (mode === "personal") workspace.personal = createDemoPersonal(todayKst());
      else workspace.business = createDemoBook(todayKst());
    }));
  /** 지금 보고 있는 쪽(개인 또는 사업자)만 비운다. */
  app.post("/api/clear", (request, reply) =>
    change(request, reply, async (workspace) => {
      const { mode } = parse(modeSchema, request.body);
      // 장부를 지우면 신고 파일에 쓰려고 적은 주민등록번호도 남기지 않는다.
      if (!SHARED) { await forgetHometaxWindow(); await (mode === "business" ? forgetEfile() : forgetIncomeEfile()); }

      if (mode === "personal") workspace.personal = createPersonalBook(todayKst());
      else workspace.business = createBook(todayKst());
    }));

  // Acquire the pin before rendering reports or starting the streamed ZIP.
  const pinBook = (request: FastifyRequest, visitor: string | null) =>
    pinWorkspace(visitor, workspace => {
      checkMode(request,workspace);
      const book=workspace[selectedMode(workspace)];
      return book.docs.flatMap(d => d.previewId ? [d.id,d.previewId] : [d.id]);
    });
  const releasePin = (pin: Awaited<ReturnType<typeof pinWorkspace>>) =>
    pin.release().catch(() => app.log.error("내려받기 원본 정리 실패"));
  function streamBook(reply: FastifyReply, pin: Awaited<ReturnType<typeof pinWorkspace>>, chunks: AsyncIterable<Buffer>) {
    const stream=Readable.from(chunks,{objectMode:false});
    stream.once("close", () => {void releasePin(pin);});
    // The generator might never be started when the requester disconnects.
    reply.raw.once("close", () => {stream.destroy();});
    if (reply.raw.destroyed) stream.destroy();
    return reply.send(stream);
  }
  app.get("/api/bundle.zip", async (request, reply) => {
    const visitor = visitorOf(request, reply);
    const pin=await pinBook(request,visitor);
    try {
      const workspace=pin.workspace;
      const mode = selectedMode(workspace);
      const book = workspace[mode];
      // 기존 ZIP 스트림의 32비트 오프셋 범위를 지킨다.
      if (book.docs.reduce((n, d) => n + d.size, 0) > 3 * 1024 ** 3) throw new UserError("원본이 너무 많아 한 파일로 묶지 못했어요.", 413);
      await preflightOriginals(visitor,book,false);
      const { renderExcel } = await import("./excel");
      const { renderAllForms } = await import("./forms-pdf");
      const excel = await renderExcel(workspace);
      const reports = [{ name: excel.name, data: excel.buffer }];
      const forms = await recentPdf("all", workspace, today => renderAllForms(workspace,today));
      if (forms) reports.push({ name: forms.name, data: Buffer.from(forms.bytes) });
      const name = (mode === "personal" ? "개인" : "사업자") + " 세무 자료 " + todayKst() + ".zip";
      reply.header("Content-Type", "application/zip")
        .header("Content-Disposition", `attachment; filename="taxflow-bundle.zip"; filename*=UTF-8''${encodeURIComponent(name)}`)
        .header("Cache-Control", "no-store");
      return streamBook(reply,pin,bundle(visitor,book,reports));
    } catch (error) {await releasePin(pin);throw error;}
  });

  app.get("/api/backup.zip", async (request, reply) => {
    const visitor = visitorOf(request, reply);
    const pin=await pinBook(request,visitor);
    try {
      const workspace=pin.workspace;
      const mode = selectedMode(workspace);
      if (workspace[mode].docs.reduce((sum, doc) => sum + doc.size, 0) > backupLimit(visitor) * 0.9) {
        throw new UserError("원본이 너무 커서 한 파일로 묶지 못했어요. .data 폴더를 통째로 복사해 주세요.", 413);
      }
      await preflightOriginals(visitor,workspace[mode],true);
      const name = `TaxFlow ${mode === "personal" ? "개인" : "사업자"} 장부 ${todayKst()}.zip`;
      reply.header("Content-Type", "application/zip")
        .header("Content-Disposition", `attachment; filename="taxflow-backup.zip"; filename*=UTF-8''${encodeURIComponent(name)}`)
        .header("Cache-Control", "no-store");
      return streamBook(reply,pin,backup(visitor,workspace,mode));
    } catch (error) {await releasePin(pin);throw error;}
  });
  // 방문자당 하나, 공유 서버에서는 다른 방문자를 위해 한 자리 더 둔다.
  const restoring = new Set<string | null>();
  async function receiveBackup(request:FastifyRequest,limit:number){
    let data:Buffer|undefined,plan:string|undefined;
    for await(const part of request.parts({limits:{fileSize:limit+1,files:2,fields:2,fieldSize:1024}})){
      if(part.type==="field"){
        if(part.fieldname==="plan"&&typeof part.value==="string"&&!part.valueTruncated&&!plan)plan=part.value;
        else throw new UserError("백업 확인 정보를 읽지 못했어요.");
        continue;
      }
      if(part.fieldname!=="file"||data){part.file.resume();throw new UserError("백업 파일을 하나만 골라 주세요.");}
      data=await part.toBuffer();
      if(part.file.truncated||data.length>limit)throw new UserError(`백업 파일은 ${limit / 1024 / 1024}MB까지 넣을 수 있어요.`,413);
    }
    if(!data||request.raw.complete===false||request.raw.aborted)throw new UserError("백업 파일을 끝까지 받지 못했어요. 다시 골라 주세요.");
    return {data,plan};
  }
  app.post("/api/workflows/restore-preview",async(request,reply)=>{
    const visitor=visitorOf(request,reply);
    if(restoring.has(visitor)||restoring.size>=2)throw new UserError("다른 백업을 검사하는 중이에요. 잠시 뒤 다시 해 주세요.",503);
    restoring.add(visitor);
    try{
      const initial=await workflowContext.read(request,reply),limit=backupLimit(visitor);
      const {data,plan}=await receiveBackup(request,limit);
      if(plan)throw new UserError("검사할 백업만 보내 주세요.");
      const found=await readBackup(data,limit);
      const proof=await found.verify();
      const current=await workflowContext.read(request,reply);
      if(!isDeepStrictEqual(initial,current))throw new UserError("검사 중 장부가 바뀌었어요. 다시 확인해 주세요.",409);
      return {...restorePlanToken(visitor,initial,data),checkedAt:new Date().toISOString(),verification:proof,
        selectedMode:found.mode,impact:restoreImpact(initial,found.books)};
    }catch(error){if(error instanceof ArchiveError)throw new UserError(error.message);throw error;}
    finally{restoring.delete(visitor);}
  });
  app.post("/api/restore", async (request, reply) => {
    const visitor = visitorOf(request, reply);
    if (restoring.has(visitor) || restoring.size >= 2) throw new UserError("다른 백업을 넣는 중이에요. 잠시 뒤 다시 해 주세요.", 503);
    restoring.add(visitor);
    try {
      const initial = checkMode(request,await loadWorkspace(visitor));
      delete initial.before;
      const limit = backupLimit(visitor);
      const {data,plan}=await receiveBackup(request,limit);
      if(plan&&!validRestorePlan(plan,visitor,initial,data))throw new UserError("백업 또는 장부가 바뀌었거나 검사 시간이 지났어요. 다시 검사해 주세요.",409);
      const found = await readBackup(data, limit);
      return await undoable(request, reply, async (workspace) => {
        if (!isDeepStrictEqual(initial,workspace)||plan&&!validRestorePlan(plan,visitor,workspace,data))
          throw new UserError("백업을 읽는 동안 장부가 바뀌었어요. 최신 장부를 확인하고 다시 넣어 주세요.",409);
        await found.save(visitor);
        Object.assign(workspace, found.books, { mode: found.mode });
      });
    } catch (error) {
      if (error instanceof ArchiveError) throw new UserError(error.message);
      throw error;
    } finally { restoring.delete(visitor); }
  });

  app.get("/api/forms.pdf", async (request, reply) => {
    const { renderAllForms } = await import("./forms-pdf");
    const workspace = checkMode(request, await loadWorkspace(visitorOf(request, reply)));
    const all = await recentPdf("all", workspace, today => renderAllForms(workspace,today));
    if (!all) throw new UserError("아직 만들 신고서가 없어요.", 404);
    const download = (request.query as { download?: string }).download === "1";
    return reply
      .header("Content-Type", "application/pdf")
      .header("Content-Disposition", `${download ? "attachment" : "inline"}; filename="taxflow-forms.pdf"; filename*=UTF-8''${encodeURIComponent(all.name)}`)
      .header("X-Frame-Options", "SAMEORIGIN")
      .header("Content-Security-Policy", "frame-ancestors 'self'")
      .header("Cache-Control", "no-store")
      .send(Buffer.from(all.bytes));
  });
  // 내 컴퓨터에서 미리보기·내려받기·묶음 중 마지막 PDF 하나만 공유한다. 장부는 매번 다시 읽고 검사한다.
  let recent: { key: string; name: string; bytes: Uint8Array; timer: NodeJS.Timeout } | undefined;
  const discard = () => {
    clearTimeout(recent?.timer);
    recent = undefined;
  };
  type Pdf = {name:string;bytes:Uint8Array} | null;
  let renderGeneration=0;
  const generating=new Map<string,Promise<Pdf>>();
  app.addHook("onClose", async () => {renderGeneration++;generating.clear();discard();});
  async function recentPdf(id: FormId | "all", workspace: Workspace,
    render: (today: string) => Promise<{name: string; bytes: Uint8Array} | null>) {
    const today = todayKst();
    if (SHARED || !workspace.mode) return render(today);
    const key = [id, today, workspace.mode, createHash("sha256").update(JSON.stringify(workspace[workspace.mode])).digest("hex")].join("/");
    if (recent?.key === key) return recent;
    const pending=generating.get(key);
    if (pending) return pending;
    discard();
    const generation=++renderGeneration;
    const work=Promise.resolve().then(()=>render(today)).then(result=>{
      if (generation === renderGeneration && result && result.bytes.length <= 4 * 1024 * 1024) {
        discard();
        recent={...result,key,timer:setTimeout(discard,30_000).unref()};
      }
      return result;
    }).finally(()=>{if(generating.get(key)===work)generating.delete(key);});
    // Only the local single-user instance shares results. Shared visitors stay isolated.
    generating.set(key,work);
    return work;
  }
  app.get("/api/forms/:id", async (request, reply) => {
    const id = idOf(request).replace(/\.pdf$/, "") as FormId;
    const { FORM_FILES, renderForm } = await import("./forms-pdf");
    if (!Object.hasOwn(FORM_FILES, id)) throw new UserError("없는 서식이에요.", 404);
    const workspace = checkMode(request, await loadWorkspace(visitorOf(request, reply)));
    const result = await recentPdf(id, workspace, today => renderForm(id, workspace, today));
    if (!result) throw new UserError("없는 서식이에요.", 404);
    const { name, bytes } = result;
    const download = (request.query as { download?: string }).download === "1";
    return reply
      .header("Content-Type", "application/pdf")
      .header("Content-Disposition", `${download ? "attachment" : "inline"}; filename="${id}.pdf"; filename*=UTF-8''${encodeURIComponent(name)}`)
      .header("X-Frame-Options", "SAMEORIGIN")
      .header("Content-Security-Policy", "frame-ancestors 'self'")
      .header("Cache-Control", "no-store")
      .send(Buffer.from(bytes));
  });
  app.get("/api/export.xlsx", async (request, reply) => {
    const { renderExcel } = await import("./excel");
    const { name, buffer } = await renderExcel(checkMode(request, await loadWorkspace(visitorOf(request, reply))));
    return reply
      .header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("Content-Disposition", `attachment; filename="taxflow.xlsx"; filename*=UTF-8''${encodeURIComponent(name)}`)
      .header("Cache-Control", "no-store")
      .send(buffer);
  });

  app.get("/api/law", async (request) => {
    const { q = "" } = parse(z.object({ q: z.string().optional() }), request.query);
    const query = q.trim().slice(0, 100);
    if (!query) return { law: [], qa: [] };
    const legal = legalWords(query);
    const [lawCorpus,qaCorpus] = await Promise.all([loadLawCorpus(),loadNtsQa()]);
    const [law,qa] = await Promise.all([
      lawCorpus ? searchLawCorpus(legal,{limit:12}) : null,
      qaCorpus ? searchNtsQa(legal,{limit:8}) : null,
    ]);
    const unavailable=[...(!lawCorpus?["law"]:[]),...(!qaCorpus?["qa"]:[])];
    return { law:law?.results??[], qa:qa?.results??[], ...(unavailable.length?{unavailable}:{}), ...(legal!==query&&{legal}) };
  });
  app.get("/api/article", async (request) => {
    const { law = "", article = "" } = request.query as { law?: string; article?: string };
    if (!await loadLawCorpus()) throw new UserError("법령 자료를 읽지 못했어요. 잠시 뒤 다시 시도해 주세요.",503);
    const found = await getArticle(law, article);
    if (!found) throw new UserError("조문을 찾지 못했어요.", 404);
    return found;
  });

  app.setErrorHandler((error: FastifyError | UserError, request, reply) => {
    if (error instanceof WorkspaceError) return reply.code(409).send({ message: error.message, unreadable: true });
    if (error instanceof CapacityError) return reply.code(507).send({ message: error.message });
    if (error instanceof OriginalIntegrityError) return reply.code(409).send({ message: error.message });
    if (error instanceof HometaxError) return reply.code(409).send({ message: error.message });
    if (error instanceof TaxPlanningError) return reply.code(error.status).send({message:error.message});
    if (error instanceof UserError) return reply.code(error.status).send({ message: error.message });
    const code = (error as FastifyError).code;
    if (code === "FST_REQ_FILE_TOO_LARGE") return reply.code(413).send({ message: "파일 하나는 25MB까지 올릴 수 있어요." });
    if (code === "FST_FILES_LIMIT") return reply.code(413).send({ message: "한 번에 50개까지 올릴 수 있어요." });
    request.log.error({ route: request.routeOptions.url, method: request.method }, "요청 처리 실패");
    const status = (error as FastifyError).statusCode;
    return reply.code(status && status < 500 ? status : 500).send({ message: "처리하지 못했어요. 잠시 뒤 다시 해 주세요." });
  });

  if (existsSync(WEB_DIST)) {
    await app.register(fastifyStatic, {
      root: WEB_DIST,
      wildcard: false,
      cacheControl: false,
      preCompressed: true,
      setHeaders(response, filePath) {
        response.setHeader("Vary", "Accept-Encoding");
        response.setHeader("Cache-Control", filePath.includes(`${path.sep}assets${path.sep}`) ? "public, max-age=31536000, immutable" : "no-cache");
      },
    });
    app.setNotFoundHandler(async (request, reply) => {
      const url = request.raw.url ?? "/";
      if (url.startsWith("/api/") || url.startsWith("/assets/")) return reply.code(404).send({ message: "없는 주소예요." });
      return reply.header("Cache-Control", "no-cache").type("text/html; charset=utf-8").send(await readFile(path.join(WEB_DIST, "index.html"), "utf8"));
    });
  }
  return app;
}

async function start(): Promise<void> {
  if (!SHARED) {
    const from = await inheritLedger().catch(() => {
      throw new Error("예전 장부를 다 복사하지 못했어요. 예전 앱을 닫고 원본과 저장 공간을 확인한 뒤 다시 켜 주세요.");
    });
    if (from) console.log(`${from}의 장부를 복사해 이어서 써요. 예전 폴더는 그대로 있어요.`);
  }
  const app = await buildServer();
  const port = Number(process.env.PORT ?? 8787);
  const host = process.env.HOST ?? "127.0.0.1";
  await app.listen({ port, host });
  if (SHARED) {
    void sweepVisitors().catch(() => undefined);
    setInterval(() => void sweepVisitors().catch(() => undefined), 3_600_000).unref();
  }
  console.log(`TaxFlow ${VERSION} · http://${host}:${port}`);
}

if (process.env.TAXFLOW_NO_AUTOSTART !== "1") {
  start().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
