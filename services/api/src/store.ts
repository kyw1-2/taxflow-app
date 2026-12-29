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
const VISITOR_TTL = 24 * 60 * 60 * 1000;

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

export async function loadWorkspace(visitor: string | null): Promise<Workspace> {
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
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.tmp`;
  try {
    await writeFile(temp, JSON.stringify(workspace), { encoding: "utf8", mode: 0o600, flush: true });
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true }).catch(() => undefined);
  }
  await syncDirectory(dirOf(visitor));
}

const queues = new Map<string, Promise<unknown>>();

/** 같은 장부를 동시에 고치지 않도록 한 줄로 세운다. */
export function withWorkspace<T>(visitor: string | null, work: (workspace: Workspace) => Promise<T> | T): Promise<T> {
  const key = visitor ?? "local";
  const run = (queues.get(key) ?? Promise.resolve()).catch(() => undefined).then(async () => {
    const workspace = await loadWorkspace(visitor);
    const before = originalIds(workspace);
    try {
      const result = await work(workspace);
      await saveWorkspace(visitor, workspace);
      await cleanup(visitor, originalIds(workspace)).catch(() => undefined);
      return result;
    } catch (error) {
      // rename 이후 디렉터리 동기화 실패라면 두 세대 모두 보존한다.
      const current = await loadWorkspace(visitor).catch(() => null);
      if (current) {
        for (const id of originalIds(current)) before.add(id);
        await cleanup(visitor, before).catch(() => undefined);
      }
      throw error;
    }
  });
  queues.set(key, run);
  const clear = () => {
    if (queues.get(key) === run) queues.delete(key);
  };
  run.then(clear, clear);
  return run;
}

export async function saveOriginal(visitor: string | null, id: string, buffer: Buffer): Promise<void> {
  const dir = uploadsDir(visitor);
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
    const dir = path.join(VISITORS, name);
    const info = await stat(dir).catch(() => null);
    if (info && now - info.mtimeMs > VISITOR_TTL) {
      await rm(dir, { recursive: true, force: true });
      removed += 1;
    }
  }
  return removed;
}
