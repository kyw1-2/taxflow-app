import { randomUUID } from "node:crypto";
import { copyFile, constants, mkdir, readFile, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { crc32 } from "node:zlib";
import {
  type Book, type Doc, type PersonalBook, EVIDENCE_LABEL, EXPENSE_ACCOUNTS, businessForms, businessMaterials, createBook, createPersonalBook,
  personalForms, personalMaterials, personalQuestions,
} from "@taxflow/tax-core";
import { z } from "zod";
import { ArchiveError, type Member, members } from "./archive";
import { type Mode, type Workspace, DATA_DIR, REPO_ROOT, readOriginal, saveOriginal, todayKst } from "./store";
import { refreshTables } from "./upload";

/** 받은 원본 크기 합계의 한도. 백업 하나를 메모리에 올려 읽을 수 있는 크기로 둔다. */
export const backupLimit = (visitor: string | null) => (visitor ? 160 : 1024) * 1024 * 1024;
const notBackup = "TaxFlow에서 받은 장부 백업이 아니에요.";

function header(signature: number, name: Buffer, data: { crc: number; size: number }, offset?: number) {
  const central = offset !== undefined;
  const out = Buffer.alloc(central ? 46 : 30);
  let at = out.writeUInt32LE(signature);
  if (central) at = out.writeUInt16LE(20, at);
  at = out.writeUInt16LE(20, at);
  at = out.writeUInt16LE(0x800, at); // UTF-8 이름
  at = out.writeUInt16LE(0, at); // 사진과 PDF는 이미 압축돼 있어 그대로 담는다.
  at = out.writeUInt32LE(0x00210000, at); // 1980-01-01
  at = out.writeUInt32LE(data.crc, at);
  at = out.writeUInt32LE(data.size, at);
  at = out.writeUInt32LE(data.size, at);
  out.writeUInt16LE(name.length, at);
  if (central) out.writeUInt32LE(offset, 42);
  return Buffer.concat([out, name]);
}

/** 원본을 한 개씩 읽어 흘려보낸다. 장부가 커도 메모리에 다 올리지 않는다. */
async function* pack(files: AsyncIterable<{ name: string; data: Buffer }>) {
  const index: Buffer[] = [];
  let offset = 0;
  for await (const { name, data } of files) {
    const bytes = Buffer.from(name.normalize("NFC"));
    const info = { crc: crc32(data), size: data.length };
    const local = header(0x04034b50, bytes, info);
    index.push(header(0x02014b50, bytes, info, offset));
    offset += local.length + data.length;
    yield local;
    yield data;
  }
  const central = Buffer.concat(index);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(index.length, 8);
  end.writeUInt16LE(index.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  yield central;
  yield end;
}

/** 지금 보는 쪽(개인 또는 사업자)의 장부와 원본. */
export function backup(visitor: string | null, workspace: Workspace, mode: Mode) {
  const book = workspace[mode];
  async function* files() {
    yield { name: "workspace.json", data: Buffer.from(JSON.stringify({ version: 2, mode, [mode]: book })) };
    for (const doc of book.docs) {
      for (const [id, label] of [[doc.id, ` ${doc.name}`], [doc.previewId, ""]] as const) {
        const data = id && await readOriginal(visitor, id).catch(() => null);
        if (data) yield { name: `originals/${id}${label}`, data };
      }
    }
  }
  return pack(files());
}

const key = z.string().regex(/^[\w-]{1,80}$/);
const amount = z.number().refine(Number.isSafeInteger);
const line = { id: key, docIds: z.array(key).max(200), date: z.string().max(10), reason: z.string().optional(), check: z.string().optional() };
const docs = z.array(z.looseObject({
  id: key, previewId: key.optional(), name: z.string().max(400), ext: z.string().max(20), size: z.number(), sha256: z.string(), type: z.string(),
  status: z.enum(["done", "check", "failed"]), message: z.string(), entryCount: z.number(), duplicateCount: z.number(),
  fields: z.array(z.object({ label: z.string(), value: z.string() })),
})).max(2_000);
const year = z.number().int().min(2000).max(2100);
const businessSchema = z.looseObject({
  period: z.object({ year, half: z.union([z.literal(1), z.literal(2)]) }), docs,
  profile: z.looseObject({}), answers: z.looseObject({}), learned: z.record(z.string(), z.looseObject({})),
  entries: z.array(z.looseObject({
    ...line, merchant: z.string(), direction: z.enum(["sale", "purchase"]), evidence: z.enum(Object.keys(EVIDENCE_LABEL)),
    supply: amount, vat: amount, total: amount, account: z.enum(["sales", ...EXPENSE_ACCOUNTS]), use: z.enum(["business", "personal", "ask"]),
  })).max(200_000),
});
const personalSchema = z.looseObject({
  year, docs, person: z.looseObject({}), answers: z.looseObject({}),
  pays: z.array(z.looseObject({ ...line, gross: amount, tax: amount })).max(20_000),
  items: z.array(z.looseObject({ ...line, name: z.string(), category: z.string(), amount })).max(200_000),
});
const fileSchema = z.looseObject({
  version: z.literal(2), mode: z.enum(["business", "personal"]).nullish(), business: businessSchema.optional(), personal: personalSchema.optional(),
});

/** 백업이나 예전 `.data` 폴더를 묶은 ZIP에서 장부를 읽는다. 끝까지 읽히고 계산까지 돼야 돌려준다. */
export async function readBackup(data: Buffer, limit: number) {
  const files = members(data, limit);
  const state = files.filter(file => file.name.split("/").at(-1) === "workspace.json").sort((a, b) => a.name.length - b.name.length)[0];
  if (!state) throw new ArchiveError(notBackup);
  const base = state.name.slice(0, -"workspace.json".length);
  let parsed: z.infer<typeof fileSchema>;
  try { parsed = fileSchema.parse(JSON.parse((await state.read()).toString("utf8"))); } catch { throw new ArchiveError(notBackup); }

  // 아이디는 파일 이름이 되므로 받은 값을 쓰지 않고 새로 매긴다.
  const ids = new Map<string, string>();
  const all = [...parsed.business?.docs ?? [], ...parsed.personal?.docs ?? []];
  for (const doc of all) for (const id of [doc.id, doc.previewId]) if (id) ids.set(id, randomUUID());
  const renamed = JSON.parse(JSON.stringify({ business: parsed.business, personal: parsed.personal }), (_key, value) =>
    typeof value === "string" ? ids.get(value) ?? value : value) as { business?: Book; personal?: PersonalBook };
  const today = todayKst();
  const next: Partial<Pick<Workspace, "business" | "personal">> = {};
  // 예전 폴더에는 두 장부가 같이 있다. 쓰지 않은 빈 쪽은 지금 장부를 지우지 않게 뺀다.
  if (renamed.business && (parsed.mode === "business" || renamed.business.docs.length || renamed.business.entries.length)) {
    const empty = createBook(today);
    next.business = { ...empty, ...renamed.business, profile: { ...empty.profile, ...renamed.business.profile }, answers: { ...empty.answers, ...renamed.business.answers } };
  }
  if (renamed.personal && (parsed.mode === "personal" || renamed.personal.docs.length || renamed.personal.items.length || renamed.personal.pays.length)) {
    const empty = createPersonalBook(today);
    next.personal = { ...empty, ...renamed.personal, person: { ...empty.person, ...renamed.personal.person }, answers: { ...empty.answers, ...renamed.personal.answers } };
  }
  const mode = parsed.mode && next[parsed.mode] ? parsed.mode : next.business ? "business" as const : "personal" as const;
  if (!next[mode]) throw new ArchiveError("백업에 장부가 없어요.");
  try {
    refreshTables({ version: 2, mode, business: next.business ?? createBook(today), personal: next.personal ?? createPersonalBook(today) });
    if (next.business) { businessForms(next.business); businessMaterials(next.business, today); }
    if (next.personal) { personalForms(next.personal); personalQuestions(next.personal); personalMaterials(next.personal, today); }
  } catch { throw new ArchiveError(notBackup); }
  const originals = files.flatMap((file): [string, Member][] => {
    const id = file.name.startsWith(`${base}originals/`) ? ids.get(file.name.slice(base.length + 10).split(" ")[0]!) : undefined;
    return id ? [[id, file]] : [];
  });
  return {
    mode, books: next,
    /** 장부를 바꾸기 전에 원본을 모두 저장한다. 하나라도 깨졌으면 여기서 멈춘다. */
    async save(visitor: string | null) {
      for (const [id, file] of originals) await saveOriginal(visitor, id, await file.read());
      const saved = new Set(originals.map(([id]) => id));
      const books: { docs: Doc[] }[] = [next.business, next.personal].filter(book => book !== undefined);
      for (const doc of books.flatMap(book => book.docs)) if (doc.previewId && !saved.has(doc.previewId)) delete doc.previewId;
    },
  };
}

const RELEASE = /^taxflow-\d+(?:\.\d+)+(?: \d+)?$/;
const text = (file: string) => readFile(file, "utf8").catch(() => null);

/**
 * 새 버전을 처음 켰는데 옆에 예전 버전 폴더가 있으면 가장 최근에 쓴 장부를 복사해 이어 쓴다.
 * 예전 폴더는 읽기만 한다. 다 복사한 뒤 이름을 바꾸므로 중간에 멈추면 다음에 처음부터 다시 한다.
 */
export async function inheritLedger(root = REPO_ROOT, dir = DATA_DIR): Promise<string | null> {
  if (dir !== path.join(root, ".data") || !RELEASE.test(path.basename(root))) return null;
  if ((await readdir(dir).catch(() => [])).length) return null;
  const parent = path.dirname(root);
  const found: { from: string; name: string; at: number }[] = [];
  for (const name of await readdir(parent).catch(() => [] as string[])) {
    if (name === path.basename(root) || !RELEASE.test(name)) continue;
    const from = path.join(parent, name, ".data");
    const info = await stat(path.join(from, "workspace.json")).catch(() => null);
    if (info?.isFile()) found.push({ from, name, at: info.mtimeMs });
  }
  const latest = found.sort((a, b) => b.at - a.at)[0];
  if (!latest) return null;
  const draft = `${dir}.part`;
  const source = path.join(latest.from, "workspace.json");
  try {
    for (let tries = 0; tries < 3; tries += 1) {
      await rm(draft, { recursive: true, force: true });
      await mkdir(path.join(draft, "originals"), { recursive: true, mode: 0o700 });
      const before = await text(source);
      if (before === null || (JSON.parse(before) as Workspace).version !== 2) return null;
      await copyFile(source, path.join(draft, "workspace.json"));
      for (const id of await readdir(path.join(latest.from, "originals")).catch(() => [] as string[])) {
        await copyFile(path.join(latest.from, "originals", id), path.join(draft, "originals", id), constants.COPYFILE_FICLONE).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error;
        });
      }
      // 예전 앱이 아직 켜져 있어 그사이 장부가 바뀌었으면 다시 복사한다.
      if (await text(source) !== before || await text(path.join(draft, "workspace.json")) !== before) continue;
      await rename(draft, dir);
      return latest.name;
    }
    return null;
  } finally {
    await rm(draft, { recursive: true, force: true }).catch(() => undefined);
  }
}
