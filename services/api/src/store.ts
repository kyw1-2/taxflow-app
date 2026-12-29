import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  createDemoState,
  type CaseState,
} from "@taxflow/tax-core";

export const REPO_ROOT = process.env.TAXFLOW_ROOT
  ? path.resolve(process.env.TAXFLOW_ROOT)
  : path.resolve(import.meta.dirname, "../../..");
export const DATA_DIR =
  process.env.TAXFLOW_DATA_DIR ?? path.join(REPO_ROOT, ".data");
export const EXPORTS_DIR = path.join(DATA_DIR, "exports");
export const UPLOADS_DIR = path.join(DATA_DIR, "uploads");
const STATE_FILE = path.join(DATA_DIR, "state.json");

let cache: CaseState | null = null;

export async function ensureDataDirs(): Promise<void> {
  await mkdir(EXPORTS_DIR, { recursive: true });
  await mkdir(UPLOADS_DIR, { recursive: true });
}

async function persist(state: CaseState): Promise<void> {
  await ensureDataDirs();
  const temp = `${STATE_FILE}.${process.pid}.tmp`;
  await writeFile(temp, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  await rename(temp, STATE_FILE);
  cache = structuredClone(state);
}

export async function loadState(): Promise<CaseState> {
  if (cache) return structuredClone(cache);
  if (!existsSync(STATE_FILE)) {
    const seeded = createDemoState();
    await persist(seeded);
    return structuredClone(seeded);
  }
  try {
    const raw = await readFile(STATE_FILE, "utf8");
    const parsed = JSON.parse(raw) as CaseState;
    if (!parsed.caseId || !parsed.filing || !Array.isArray(parsed.facts)) {
      throw new Error("invalid state");
    }
    cache = parsed;
    return structuredClone(parsed);
  } catch {
    const seeded = createDemoState();
    await persist(seeded);
    return structuredClone(seeded);
  }
}

export async function saveState(state: CaseState): Promise<void> {
  state.updatedAt = new Date().toISOString();
  await persist(state);
}

export async function clearGeneratedFiles(): Promise<void> {
  await ensureDataDirs();
  for (const directory of [EXPORTS_DIR, UPLOADS_DIR]) {
    const entries = await readdir(directory).catch(() => []);
    await Promise.all(
      entries.map((entry) =>
        rm(path.join(directory, entry), { force: true, recursive: true }),
      ),
    );
  }
}

export async function resetState(): Promise<CaseState> {
  await clearGeneratedFiles();
  const seeded = createDemoState();
  await persist(seeded);
  return structuredClone(seeded);
}

export function getStateFilePath(): string {
  return STATE_FILE;
}
