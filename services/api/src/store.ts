import { isDeepStrictEqual } from "node:util";
import { createHash, randomBytes } from "node:crypto";
import { constants, lstat, mkdir, open, readFile, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { type Book, type PersonalBook, createBook, createPersonalBook, refreshLearned } from "@taxflow/tax-core";
import { REPO_ROOT } from "./root";
import { OriginalBudget } from "./original-budget";
import {refreshDocumentReview,refreshPersonalReview} from "./review-state";
import {auditFrame,appendAudit,type ChangeEvent} from "./workflows/audit";
import {validateWorkflowBook} from "./workflows/validation";

export { REPO_ROOT };
export const DATA_DIR = path.resolve(process.env.TAXFLOW_DATA_DIR ?? path.join(REPO_ROOT, ".data"));

/** 여러 사람이 같이 쓰는 서버. 켜면 방문자마다 보관함이 따로 생기고 하루 뒤 지워진다. */
export const SHARED = process.env.TAXFLOW_SHARED === "1";
const VISITORS = path.join(DATA_DIR, "visitors");
export const VISITOR_SECONDS = 24 * 60 * 60;
const VISITOR_TTL = VISITOR_SECONDS * 1000;
const MAX_VISITORS = 500;
/** 자료 없이 버려진 보관함은 자리가 모자랄 때 한 시간 뒤부터 비운다. */
const EMPTY_TTL = 60 * 60 * 1000;
const MAX_TOTAL_BYTES = 16 * 1024 * 1024 * 1024;
const MAX_ORIGINALS_BYTES = 128 * 1024 * 1024;
const MAX_STATE_BYTES = 8 * 1024 * 1024;
export class WorkspaceError extends Error {}
export class CapacityError extends Error {}

export type Mode = "business" | "personal";

export interface Workspace {
  version: 2;
  mode: Mode | null;
  business: Book;
  personal: PersonalBook;
  /** 한 요청을 되돌리기 위한 직전 장부. 다음 변경이 저장되면 사라진다. */
  before?: Pick<Workspace, "business" | "personal"> & { mode?: Mode | null; actionId?: string };
}

export const todayKst = () => new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);

const fresh = (): Workspace => ({
  version: 2,
  mode: null,
  business: createBook(todayKst()),
  personal: createPersonalBook(todayKst()),
});

export const newVisitorId = () => randomBytes(24).toString("hex");
export const isVisitorId = (id: string | undefined): id is string => Boolean(id && /^[0-9a-f]{48}$/.test(id));

const dirOf = (visitor: string | null) => (visitor ? path.join(VISITORS, visitor) : DATA_DIR);
// ZIP responses read one immutable original at a time. Keep that snapshot's originals
// alive until its final byte or cancellation, without holding the visitor's write queue.
const readPins = new Map<string | null, Set<Set<string>>>();
const stateFile = (visitor: string | null) => path.join(dirOf(visitor), "workspace.json");
export const uploadsDir = (visitor: string | null) => path.join(dirOf(visitor), "originals");

// 폴더 개설만 직렬화한다. 다른 방문자의 자료 읽기나 저장을 기다리지 않는다.
let admission = Promise.resolve();
async function reserve(visitor: string) {
  const dir = dirOf(visitor);
  if (await stat(dir).catch(() => null)) return;
  const next = admission.then(async () => {
    await mkdir(VISITORS, { recursive: true, mode: 0o700 });
    const names = (await readdir(VISITORS)).filter(isVisitorId);
    if (names.includes(visitor)) return;
    if (names.length >= MAX_VISITORS && !(await reclaimEmpty(names))) throw new CapacityError("지금은 보관함이 가득 찼어요. 잠시 뒤 다시 이용해 주세요.");
    await mkdir(dir, { mode: 0o700 });
    await syncDirectory(VISITORS);
  });
  admission = next.catch(() => undefined);
  return next;
}

async function reclaimEmpty(names: string[]) {
  let removed = 0;
  for (const name of names) {
    const dir = dirOf(name);
    const info = await stat(dir).catch(() => null);
    if (!info || queues.has(name) || readPins.has(name) || Date.now() - info.mtimeMs < EMPTY_TTL) continue;
    const empty = await queued(name, async () => {
      if (readPins.has(name)) return false;
      const files = await readdir(dir);
      if (files.some(file => file !== "workspace.json" && file !== "originals")) return false;
      if (files.includes("originals") && (await readdir(uploadsDir(name))).length) return false;
      if (files.includes("workspace.json")) {
        const ws = JSON.parse(await readFile(stateFile(name), "utf8"));
        if (!isDeepStrictEqual(ws, { ...fresh(), mode: ws.mode })) return false;
      }
      await rm(dir, { recursive: true, force: true });
      changed(name);
      return true;
    }).catch(() => false);
    if (empty) removed += 1;
  }
  return removed;
}

// Directory removal races are normal. Permission or I/O errors must not look like zero bytes.
async function bytesIn(dir: string) {
  const names = await readdir(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  let total = 0;
  // Bound simultaneous filesystem operations even for very old, busy workspaces.
  for (let i = 0; i < names.length; i += 16) {
    const batch = await Promise.all(names.slice(i, i + 16).map(async name => {
      try { return (await stat(path.join(dir, name))).size; }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0; throw error; }
    }));
    for (const size of batch) total += size;
  }
  return total;
}
const originalsBudget = new OriginalBudget(MAX_ORIGINALS_BYTES, MAX_TOTAL_BYTES,
  visitor => bytesIn(uploadsDir(visitor)), async () => (await readdir(VISITORS)).filter(isVisitorId));

async function expire(visitor: string, now: number, touch = false) {
  const dir = dirOf(visitor);
  const info = await stat(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (!info) return false;
  if (now - info.mtimeMs >= VISITOR_TTL && !readPins.has(visitor)) {
    await rm(dir, { recursive: true, force: true });
    changed(visitor);
    return true;
  }
  if (touch) await utimes(dir, new Date(now), new Date(now));
  return false;
}

type StateRecord=Record<string,unknown>;
const record=(value:unknown):value is StateRecord=>!!value&&typeof value==="object"&&!Array.isArray(value);
const yearNumber=(value:unknown)=>typeof value==="number"&&Number.isSafeInteger(value)&&value>=2000&&value<=2100;
const validMode=(mode:unknown)=>mode==null||mode==="business"||mode==="personal";
const records=(value:unknown)=>Array.isArray(value)&&value.every(row=>record(row)&&typeof row.id==="string");
/** Check only the structural envelope needed by every reader and writer.
 * Old optional tax answers and per-source metadata remain untouched. */
function validBookPair(value:unknown):boolean {
  if(!record(value)||!validMode(value.mode)||!record(value.business)||!record(value.personal))return false;
  const b=value.business,p=value.personal;
  return record(b.period)&&yearNumber(b.period.year)&&(b.period.half===1||b.period.half===2)
    &&record(b.profile)&&record(b.answers)&&record(b.learned)&&records(b.docs)&&records(b.entries)
    &&yearNumber(p.year)&&record(p.person)&&record(p.answers)&&records(p.docs)&&records(p.pays)&&records(p.items);
}
function validWorkspace(value:unknown):value is Workspace {
  if(!record(value)||value.version!==2||!validBookPair(value))return false;
  return value.before==null||record(value.before)&&validBookPair(value.before)
    &&(value.before.actionId===undefined||typeof value.before.actionId==="string");
}
// 신고 때의 금액은 그대로 두고, 금액이 같거나 없는 신고도 그 기간의 줄과 원본으로 대조한다.
// 예전 장부는 처음 읽은 내용을 첫 변경 전 기준으로 삼는다. 복원 때 바뀌는 내부 ID는 제외한다.
function refreshFiledLedger(book: Book) {
  const keys = Object.keys(book.filed ?? {}).filter(k => /^\d{4}-(1|2|simplified|exempt|income)$/.test(k));
  if (!keys.length) {
    delete book.filedLedger;
    return;
  }
  const groups = new Map(keys.map(k => [k, createHash("sha256")]));
  const sources = new Map(book.docs.map(d => [d.id, d.sha256 || d.id]));
  for (const e of book.entries) {
    const g = e.gift;
    const periods = new Set<string>();
    for (const date of g ? [e.date, g.date] : [e.date]) {
      const year = date.slice(0,4);
      for (const suffix of [date.slice(5,7) <= "06" ? "1" : "2", "income", "simplified", "exempt"]) {
        const key = year + "-" + suffix;
        if (groups.has(key)) periods.add(key);
      }
    }
    if (!periods.size) continue;
    const row = JSON.stringify([e.date,e.dateMissing,e.direction,e.merchant,e.merchantNo,e.supply,e.vat,e.total,e.use,
      e.account,e.evidence,e.electronic,e.sentOn,e.issuedOn,e.cardNo,e.registered,e.approvalNo,e.originalApprovalNo,
      e.partialRefund,e.vatBlocked,e.vatMissing,e.grossConfirmed,e.serves,e.donation,e.check,e.separateSale,
      g && [g.date,g.kind,g.market,g.incomeValue,g.basis,g.deducted,g.ordinary,g.ownRisk],
      e.docIds.map(id => sources.get(id) ?? id).sort()]);
    for (const key of periods) groups.get(key)!.update(row);
  }
  book.filedLedger = Object.fromEntries(keys.map(key => {
    const current = groups.get(key)!.digest("hex");
    const previous = book.filedLedger?.[key]?.digest;
    const digest = typeof previous === "string" && /^[a-f0-9]{64}$/.test(previous) ? previous : current;
    return [key, {digest, changed: digest !== current}];
  }));
}

async function readWorkspace(visitor: string | null, touch = true): Promise<Workspace> {
  if (visitor && await expire(visitor, Date.now(), touch)) return fresh();
  const file = stateFile(visitor);
  const raw = await readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (raw === null) return fresh();
  try {
    const parsed:unknown=JSON.parse(raw);
    if(!validWorkspace(parsed))throw new Error("unknown workspace");
    if(parsed.mode==null)parsed.mode=null;
    if(parsed.before===null)delete parsed.before;
    validateWorkflowBook(parsed.business);validateWorkflowBook(parsed.personal);
    if(parsed.before){validateWorkflowBook(parsed.before.business);validateWorkflowBook(parsed.before.personal);}
    refreshLearned(parsed.business);
    refreshFiledLedger(parsed.business);
    refreshDocumentReview(parsed.business.docs, parsed.business.entries);
    // Previous release ledgers may have receipt/card source proofs but no
    // derived cross-source status. Re-evaluate before any read/calculation,
    // without writing the original workspace or clearing its undo snapshot.
    if(parsed.personal.items.some(item=>item.receiptProofs!==undefined||item.receiptCardCovered||
        item.receiptCardReviewKey!==undefined||item.receiptCardApprovedKey!==undefined))refreshPersonalReview(parsed.personal);
    return parsed;
  } catch {
    throw new WorkspaceError("장부 파일을 읽지 못해 저장을 멈췄어요. 파일은 그대로 두었어요.");
  }
}

/** 읽지 못하는 장부를 지우지 않고 옆으로 옮긴다. 사용자가 고른 때만 부르며, 읽히는 장부는 건드리지 않는다. */
export function setAside(visitor: string | null) {
  return queued(visitor, async () => {
    try {
      await readWorkspace(visitor);
    } catch (error) {
      if (!(error instanceof WorkspaceError)) throw error;
      const file = stateFile(visitor);
      await rename(file, `${file}.broken-${Date.now()}-${randomBytes(6).toString("hex")}`);
      changed(visitor);
      await syncDirectory(dirOf(visitor));
    }
  });
}

export async function syncDirectory(dir: string) {
  if (process.platform === "win32") return;
  const handle = await open(dir, "r");
  try { await handle.sync(); } finally { await handle.close(); }
}

const originalIds = (ws: Workspace) => new Set([ws, ...(ws.before ? [ws.before] : [])].flatMap(({ business, personal }) => [...business.docs, ...personal.docs]).flatMap(d => d.previewId ? [d.id,d.previewId] : [d.id]));

// 장부가 확정된 뒤에만 참조되지 않는 원본을 지운다. 중단된 저장도 다음 저장 때 회수한다.
async function cleanup(visitor: string | null, keep: Set<string>) {
  const dir = dirOf(visitor);
  const names = await readdir(dir).catch(() => [] as string[]);
  for (const name of names) {
    if (/^workspace\.json\.\d+\.tmp$/.test(name)) await rm(path.join(dir,name), { force: true });
  }
  if (names.some(name => name.startsWith("workspace.json.broken-"))) return;
  for (const pins of readPins.get(visitor) ?? []) for (const id of pins) keep.add(id);
  const files = await readdir(uploadsDir(visitor)).catch(() => [] as string[]);
  for (const id of files) {
    if (/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id) && !keep.has(id)) await deleteOriginal(visitor,id);
  }
}

export async function saveWorkspace(visitor: string | null, workspace: Workspace): Promise<void> {
  const file = stateFile(visitor);
  const data = JSON.stringify(workspace);
  if (visitor) {
    // 직전 장부도 같은 용량 검사를 거쳤다. 되돌리기 사본 때문에 정상 입력을 버리지 않는다.
    const active = workspace.before ? JSON.stringify({...workspace,before:undefined}) : data;
    if (Buffer.byteLength(active) > MAX_STATE_BYTES || Buffer.byteLength(data) > 2*MAX_STATE_BYTES+256) {
      throw new CapacityError("장부 용량을 넘었어요. 필요 없는 파일을 지워 주세요.");
    }
    await reserve(visitor);
  } else await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.tmp`;
  try {
    await writeFile(temp, data, { encoding: "utf8", mode: 0o600, flush: true });
    await rename(temp, file);
    changed(visitor);
  } finally {
    await rm(temp, { force: true }).catch(() => undefined);
  }
  await syncDirectory(dirOf(visitor));
}

const queues = new Map<string, Promise<unknown>>();

function queued<T>(visitor: string | null, action: () => Promise<T>): Promise<T> {
  const key = visitor ?? "local";
  const run = (queues.get(key) ?? Promise.resolve()).catch(() => undefined).then(action);
  queues.set(key, run);
  const clear = () => {
    if (queues.get(key) === run) queues.delete(key);
  };
  run.then(clear, clear);
  return run;
}

// 한 요청 안의 읽기 전용 조회만 재사용한다. 저장 전에는 항상 디스크에서 다시 읽는다.
// 방문자 A의 저장으로 B의 업로드 캐시까지 무효화하지 않는다. 번호는 재개설 때도 재사용하지 않는다.
let sequence = 0;
const revisions = new Map<string | null, number>();
const revision = (visitor: string | null) => revisions.get(visitor) ?? 0;
const changed = (visitor: string | null) => revisions.set(visitor, ++sequence);
const snapshots = new WeakMap<UndoAction, { visitor: string | null; revision: number; workspace: Workspace; undoId?:string }>();
// A multipart upload can have several committed segments. Once a different
// request interrupts that group, a later segment must not recreate its undo.
const actionCommits = new WeakMap<UndoAction,{visitor:string|null;intact:boolean}>();
export function loadWorkspace(visitor: string | null, request?: UndoAction) {
  return queued(visitor, async () => {
    const saved = request && snapshots.get(request);
    if (saved && saved.visitor === visitor && saved.revision === revision(visitor)) {
      request!.currentUndo=saved.undoId===request!.id;
      return saved.workspace;
    }
    const workspace = await readWorkspace(visitor);
    if (request) {
      const undoId=workspace.before?.actionId;
      delete workspace.before;
      request.currentUndo=undoId===request.id;
      snapshots.set(request, { visitor, revision: revision(visitor), workspace, undoId });
    }
    return workspace;
  });
}

/** Register the read snapshot under the same queue as writes and cleanup. */
export function pinWorkspace(visitor: string | null, select: (workspace: Workspace) => Iterable<string>) {
  return queued(visitor, async () => {
    const workspace = await readWorkspace(visitor);
    const ids = new Set(select(workspace));
    const pinnedRevision=revision(visitor);
    const pins = readPins.get(visitor) ?? new Set<Set<string>>();
    pins.add(ids); readPins.set(visitor,pins);
    let release: Promise<void> | undefined;
    return {workspace, release: () => release ??= queued(visitor, async () => {
      pins.delete(ids);
      if (pins.size === 0) readPins.delete(visitor);
      // Never extend the life of a shared workspace only because its download finished.
      // Without a save/removal there is nothing new to collect. Avoid scanning
      // the entire original directory when the user only views a document.
      if (pinnedRevision === revision(visitor)) return;
      const current = await readWorkspace(visitor,false);
      await cleanup(visitor, originalIds(current));
    })};
  });
}

export interface UndoAction { id: string; cancelled?: boolean; currentUndo?:boolean; saved(undoAvailable:boolean): void }

/** 같은 장부를 동시에 고치지 않도록 한 줄로 세운다. 되돌릴 장부는 이번 변경에만 넘기고 비운다. */
export function withWorkspace<T>(visitor: string | null, work: (workspace: Workspace, before: Workspace["before"]) => Promise<T> | T, action?: UndoAction, committed?: () => void, auditKind:ChangeEvent["kind"] | "reset"="edit"): Promise<T> {
  return queued(visitor, async () => {
    const snapshot = action && snapshots.get(action);
    if (action) snapshots.delete(action);
    const workspace = await readWorkspace(visitor);
    const before = originalIds(workspace);
    const undo = workspace.before;
    delete workspace.before;
    try {
      // 업로드 앞에서 따로 읽은 장부를 재사용한다. 다른 프로세스가 쓴 변경도 저장 직전의 값과 대조한다.
      const previous = !action ? undefined
        : snapshot && snapshot.visitor === visitor && snapshot.revision === revision(visitor) && isDeepStrictEqual(snapshot.workspace, workspace)
          ? snapshot.workspace : structuredClone(workspace);
      const frames=auditKind==="reset"?null:{business:auditFrame(workspace.business),personal:auditFrame(workspace.personal)};
      const result = await work(workspace, undo);
      refreshFiledLedger(workspace.business);
      if(frames){for(const mode of ["business","personal"] as const)appendAudit(workspace[mode],frames[mode],mode,auditKind as ChangeEvent["kind"]);}
      if (action && previous) {
        if (isDeepStrictEqual(previous,workspace)) {
          action.currentUndo=undo?.actionId===action.id;
          snapshots.set(action,{visitor,revision:revision(visitor),workspace:previous,undoId:undo?.actionId});
          return result;
        }
        const history=actionCommits.get(action);
        // Keep the first before-image only while all writes belong to this
        // request. An intervening save (or expiry) makes a whole-group undo unsafe.
        const intact=!history || history.visitor===visitor && history.intact && undo?.actionId===action.id;
        workspace.before=intact ? (history ? undo : {business:previous.business,personal:previous.personal,mode:previous.mode,actionId:action.id}) : undefined;
      }
      await saveWorkspace(visitor, workspace);
      if (action) {
        const {before: savedUndo, ...active} = workspace;
        const undoId=savedUndo?.actionId;
        action.currentUndo=undoId===action.id;
        actionCommits.set(action,{visitor,intact:action.currentUndo});
        if (snapshot) snapshots.set(action,{visitor,revision:revision(visitor),workspace:active,undoId});
      }
      committed?.();
      if (action) action.saved(!!action.currentUndo);
      await cleanup(visitor, originalIds(workspace)).catch(() => undefined);
      return result;
    } catch (error) {
      // rename 이후 디렉터리 동기화 실패라면 두 세대 모두 보존한다.
      const current = await readWorkspace(visitor).catch(() => null);
      if (current) {
        for (const id of originalIds(current)) before.add(id);
        await cleanup(visitor, before).catch(() => undefined);
      }
      throw error;
    }
  });
}

/** A delayed timer must neither revive an expired box nor touch a newer undo generation. */
export function expireUndo(visitor: string | null, id: string) {
  return queued(visitor, async () => {
    const workspace = await readWorkspace(visitor,false);
    if (workspace.before?.actionId !== id) return;
    delete workspace.before;
    await saveWorkspace(visitor,workspace);
    await cleanup(visitor,originalIds(workspace));
  });
}

// 복원 시 다시 매긴 번호와 예전 장부의 단일 파일 이름만 허용한다.
function originalPath(visitor: string | null, id: string) {
  if ((visitor !== null && !isVisitorId(visitor)) || typeof id !== "string" || !/^[\w-]{1,80}$/.test(id)) {
    throw new Error("잘못된 원본 번호예요.");
  }
  return path.join(uploadsDir(visitor),id);
}

// 전체 한도는 방문자별 장부 대기열을 넘어 공유된다. 용량 확인부터 파일 쓰기까지 한 줄로 세운다.
let originalWrites = Promise.resolve();
export async function saveOriginal(visitor: string | null, id: string, buffer: Buffer): Promise<void> {
  const file = originalPath(visitor,id);
  const dir = uploadsDir(visitor);
  const write = async () => {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await writeFile(file, buffer, { mode: 0o600, flag: "wx", flush: true });
    await syncDirectory(dir);
    await syncDirectory(dirOf(visitor));
  };
  if (visitor) {
    await reserve(visitor);
    const saved = await originalsBudget.write(visitor, buffer.length, write);
    if (saved === "visitor-full") throw new CapacityError("보관함 용량(128MB)을 넘었어요. 필요 없는 파일을 지워 주세요.");
    if (saved === "all-full") throw new CapacityError("지금은 보관함이 가득 찼어요. 잠시 뒤 다시 이용해 주세요.");
  } else await write();
}
export const readOriginal = async (visitor: string | null, id: string) => readRegular(originalPath(visitor,id));
export async function originalFileSize(visitor:string|null,id:string) {
  const info=await lstat(originalPath(visitor,id));
  if(!info.isFile())throw new Error("일반 파일이 아니에요.");
  return info.size;
}
/** Verify an underlying original before displaying a derived copy, without
 * allocating a second full-size document buffer. */
export async function originalFingerprint(visitor:string|null,id:string) {
  const name=originalPath(visitor,id);
  if(!(await lstat(name)).isFile())throw new Error("일반 파일이 아니에요.");
  const file=await open(name,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
  try {
    if(!(await file.stat()).isFile())throw new Error("일반 파일이 아니에요.");
    const hash=createHash("sha256");
    let size=0;
    for await(const chunk of file.createReadStream({autoClose:false})){
      size+=(chunk as Buffer).length;hash.update(chunk as Buffer);
    }
    return {size,sha256:hash.digest("hex")};
  }finally{await file.close();}
}
export async function readRegular(name: string) {
  if (!(await lstat(name)).isFile()) throw new Error("일반 파일이 아니에요.");
  const file = await open(name,constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try { return await file.readFile(); } finally { await file.close(); }
}
export const deleteOriginal = async (visitor: string | null, id: string) => rm(originalPath(visitor,id), { force: true });

/** 하루 지난 방문자 보관함을 지운다. */
export async function sweepVisitors(now = Date.now()): Promise<number> {
  if (!SHARED) return 0;
  let removed = 0;
  for (const name of await readdir(VISITORS).catch(() => [] as string[])) {
    if (!isVisitorId(name)) continue;
    if (queues.has(name)) continue;
    if (await queued(name, () => expire(name, now))) removed += 1;
  }
  return removed;
}
