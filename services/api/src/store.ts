import { isDeepStrictEqual } from "node:util";
import { randomBytes } from "node:crypto";
import { constants, lstat, mkdir, open, readFile, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { type Book, type PersonalBook, createBook, createPersonalBook, refreshLearned } from "@taxflow/tax-core";
import { REPO_ROOT } from "./root";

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
    if (!info || queues.has(name) || Date.now() - info.mtimeMs < EMPTY_TTL) continue;
    const empty = await queued(name, async () => {
      const files = await readdir(dir);
      if (files.some(file => file !== "workspace.json" && file !== "originals")) return false;
      if (files.includes("originals") && (await readdir(uploadsDir(name))).length) return false;
      if (files.includes("workspace.json")) {
        const ws = JSON.parse(await readFile(stateFile(name), "utf8"));
        if (!isDeepStrictEqual(ws, { ...fresh(), mode: ws.mode })) return false;
      }
      await rm(dir, { recursive: true, force: true });
      revision++;
      return true;
    }).catch(() => false);
    if (empty) removed += 1;
  }
  return removed;
}

async function bytesIn(dir: string) {
  let bytes = 0;
  // 다른 보관함의 정리와 겹쳐 사라진 파일만 제외한다.
  const missing = (error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  };
  for (const name of await readdir(dir).catch(missing) ?? []) {
    bytes += (await stat(path.join(dir, name)).catch(missing))?.size ?? 0;
  }
  return bytes;
}

async function expire(visitor: string, now: number, touch = false) {
  const dir = dirOf(visitor);
  const info = await stat(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (!info) return false;
  if (now - info.mtimeMs >= VISITOR_TTL) {
    await rm(dir, { recursive: true, force: true });
    revision++;
    return true;
  }
  if (touch) await utimes(dir, new Date(now), new Date(now));
  return false;
}

async function readWorkspace(visitor: string | null): Promise<Workspace> {
  if (visitor && await expire(visitor, Date.now(), true)) return fresh();
  const file = stateFile(visitor);
  const raw = await readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (raw === null) return fresh();
  try {
    const parsed = JSON.parse(raw) as Workspace;
    if (parsed.version !== 2 || (parsed.mode != null && parsed.mode !== "personal" && parsed.mode !== "business") ||
        !Array.isArray(parsed.business?.docs) || !Array.isArray(parsed.business?.entries) ||
        !Array.isArray(parsed.personal?.docs) || !Array.isArray(parsed.personal?.pays) || !Array.isArray(parsed.personal?.items)) {
      throw new Error("unknown workspace");
    }
    refreshLearned(parsed.business);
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
      await rename(file, `${file}.broken-${Date.now()}`);
      revision++;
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
    revision++;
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
let revision = 0;
const snapshots = new WeakMap<UndoAction, { visitor: string | null; revision: number; workspace: Workspace }>();
export function loadWorkspace(visitor: string | null, request?: UndoAction) {
  return queued(visitor, async () => {
    const saved = request && snapshots.get(request);
    if (saved && saved.visitor === visitor && saved.revision === revision) return saved.workspace;
    const workspace = await readWorkspace(visitor);
    if (request) {
      delete workspace.before;
      snapshots.set(request, { visitor, revision, workspace });
    }
    return workspace;
  });
}

export interface UndoAction { id: string; cancelled?: boolean; saved(): void }

/** 같은 장부를 동시에 고치지 않도록 한 줄로 세운다. 되돌릴 장부는 이번 변경에만 넘기고 비운다. */
export function withWorkspace<T>(visitor: string | null, work: (workspace: Workspace, before: Workspace["before"]) => Promise<T> | T, action?: UndoAction, committed?: () => void): Promise<T> {
  return queued(visitor, async () => {
    const snapshot = action && snapshots.get(action);
    if (action) snapshots.delete(action);
    const workspace = await readWorkspace(visitor);
    const before = originalIds(workspace);
    const undo = workspace.before;
    delete workspace.before;
    try {
      // 업로드 앞에서 따로 읽은 장부를 재사용한다. 다른 프로세스가 쓴 변경도 저장 직전의 값과 대조한다.
      const previous = !action || undo?.actionId === action.id ? undefined
        : snapshot && snapshot.visitor === visitor && snapshot.revision === revision && isDeepStrictEqual(snapshot.workspace, workspace)
          ? snapshot.workspace : structuredClone(workspace);
      const result = await work(workspace, undo);
      if (action) {
        if (previous && isDeepStrictEqual(previous,workspace)) return result;
        workspace.before = previous
          ? {business:previous.business,personal:previous.personal,mode:previous.mode,actionId:action.id}
          : undo;
      }
      await saveWorkspace(visitor, workspace);
      if (snapshot && action) {
        const {before: _undo, ...active} = workspace;
        snapshots.set(action, { visitor, revision, workspace:active });
      }
      committed?.();
      action?.saved();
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
  if (!visitor) return write();
  await reserve(visitor);
  const next = originalWrites.then(async () => {
    let total = 0;
    for (const name of (await readdir(VISITORS)).filter(isVisitorId)) if (name !== visitor) total += await bytesIn(uploadsDir(name));
    const bytes = buffer.length + await bytesIn(dir);
    if (total + bytes > MAX_TOTAL_BYTES) throw new CapacityError("지금은 보관함이 가득 찼어요. 잠시 뒤 다시 이용해 주세요.");
    if (bytes > MAX_ORIGINALS_BYTES) throw new CapacityError("보관함 용량(128MB)을 넘었어요. 필요 없는 파일을 지워 주세요.");
    await write();
  });
  originalWrites = next.catch(() => undefined);
  return next;
}
export const readOriginal = async (visitor: string | null, id: string) => readRegular(originalPath(visitor,id));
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
