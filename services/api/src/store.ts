import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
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
  if (!existsSync(file)) return fresh();
  try {
    const parsed = JSON.parse(await readFile(file, "utf8")) as Workspace;
    if (parsed.version !== 2 || !parsed.business || !parsed.personal) throw new Error("unknown version");
    return parsed;
  } catch (error) {
    // 읽지 못한 장부를 덮어쓰지 않도록 옆으로 옮겨 둔다.
    await rename(file, `${file}.broken-${Date.now()}`);
    console.error("장부 파일을 읽지 못해 옆에 보관했습니다.", error);
    return fresh();
  }
}

export async function saveWorkspace(visitor: string | null, workspace: Workspace): Promise<void> {
  const file = stateFile(visitor);
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, JSON.stringify(workspace), { encoding: "utf8", mode: 0o600 });
  await rename(temp, file);
  if (visitor) await utimes(dirOf(visitor), new Date(), new Date());
}

const queues = new Map<string, Promise<unknown>>();

/** 같은 장부를 동시에 고치지 않도록 한 줄로 세운다. */
export function withWorkspace<T>(visitor: string | null, work: (workspace: Workspace) => Promise<T> | T): Promise<T> {
  const key = visitor ?? "local";
  const run = (queues.get(key) ?? Promise.resolve()).catch(() => undefined).then(async () => {
    const workspace = await loadWorkspace(visitor);
    const result = await work(workspace);
    await saveWorkspace(visitor, workspace);
    return result;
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
  await writeFile(path.join(dir, id), buffer, { mode: 0o600 });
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
