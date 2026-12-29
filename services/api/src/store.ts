import { randomBytes } from "node:crypto";
import { mkdir, open, readFile, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { type Book, type PersonalBook, createBook, createPersonalBook } from "@taxflow/tax-core";

export const REPO_ROOT = process.env.TAXFLOW_ROOT
  ? path.resolve(process.env.TAXFLOW_ROOT)
  : path.resolve(import.meta.dirname, "../../..");
const DATA_DIR = path.resolve(process.env.TAXFLOW_DATA_DIR ?? path.join(REPO_ROOT, ".data"));

/** 여러 사람이 같이 쓰는 서버. 켜면 방문자마다 보관함이 따로 생기고 하루 뒤 지워진다. */
export const SHARED = process.env.TAXFLOW_SHARED === "1";
const VISITORS = path.join(DATA_DIR, "visitors");
export const VISITOR_SECONDS = 24 * 60 * 60;
const VISITOR_TTL = VISITOR_SECONDS * 1000;
const MAX_VISITORS = 64;
const MAX_ORIGINALS_BYTES = 128 * 1024 * 1024;
const MAX_STATE_BYTES = 8 * 1024 * 1024;
export class CapacityError extends Error {}

export type Mode = "business" | "personal";

export interface Workspace {
  version: 2;
  mode: Mode | null;
  business: Book;
  personal: PersonalBook;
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
    if (names.length >= MAX_VISITORS) throw new CapacityError("지금은 보관함이 가득 찼어요. 잠시 뒤 다시 이용해 주세요.");
    await mkdir(dir, { mode: 0o700 });
    await syncDirectory(VISITORS);
  });
  admission = next.catch(() => undefined);
  return next;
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
  const parsed = JSON.parse(raw) as Workspace;
  if (parsed.version !== 2 || !Array.isArray(parsed.business?.docs) || !Array.isArray(parsed.personal?.docs)) {
    throw new Error("장부 형식을 확인할 수 없어요.");
  }
  return parsed;
}

async function syncDirectory(dir: string) {
  if (process.platform === "win32") return;
  const handle = await open(dir, "r");
  try { await handle.sync(); } finally { await handle.close(); }
}

const originalIds = (ws: Workspace) => new Set([...ws.business.docs, ...ws.personal.docs].map(d => d.id));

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
    if (Buffer.byteLength(data) > MAX_STATE_BYTES) throw new CapacityError("장부 용량을 넘었어요. 필요 없는 파일을 지워 주세요.");
    await reserve(visitor);
  } else await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.tmp`;
  try {
    await writeFile(temp, data, { encoding: "utf8", mode: 0o600, flush: true });
    await rename(temp, file);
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

export function loadWorkspace(visitor: string | null) {
  return queued(visitor, () => readWorkspace(visitor));
}

/** 같은 장부를 동시에 고치지 않도록 한 줄로 세운다. */
export function withWorkspace<T>(visitor: string | null, work: (workspace: Workspace) => Promise<T> | T): Promise<T> {
  return queued(visitor, async () => {
    const workspace = await readWorkspace(visitor);
    const before = originalIds(workspace);
    try {
      const result = await work(workspace);
      await saveWorkspace(visitor, workspace);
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

export async function saveOriginal(visitor: string | null, id: string, buffer: Buffer): Promise<void> {
  const dir = uploadsDir(visitor);
  if (visitor) {
    await reserve(visitor);
    let bytes = buffer.length;
    const names = await readdir(dir).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return [];
    });
    for (const name of names) bytes += (await stat(path.join(dir, name))).size;
    if (bytes > MAX_ORIGINALS_BYTES) throw new CapacityError("보관함 용량(128MB)을 넘었어요. 필요 없는 파일을 지워 주세요.");
  }
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(path.join(dir, id), buffer, { mode: 0o600, flag: "wx", flush: true });
  await syncDirectory(dir);
  await syncDirectory(dirOf(visitor));
}
export const readOriginal = (visitor: string | null, id: string) => readFile(path.join(uploadsDir(visitor), id));
export const deleteOriginal = (visitor: string | null, id: string) => rm(path.join(uploadsDir(visitor), id), { force: true });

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
