import { createHash, randomUUID } from "node:crypto";
import {
  type Doc,
  type Entry,
  addEntries,
  entriesFromTable,
  extractDocument,
  ingestExtraction,
  ingestPersonal,
  ingestPersonalTable,
  parseTable,
  REFUND_CHECK,
  settlePeriod,
} from "@taxflow/tax-core";
import { type ReadResult, ReadError, readDocument, sniff } from "./read";
import { type Mode, type Workspace, saveOriginal, todayKst, withWorkspace } from "./store";

export interface UploadFile {
  name: string;
  buffer: Buffer;
}
export interface UploadResult {
  docId: string | null;
  name: string;
  status: Doc["status"] | "same";
  message: string;
}

const MAX_DOCS = 2_000;
const MAX_SHARED_DOCS = 60;

type Outcome = Pick<Doc, "type" | "status" | "message" | "fields" | "entryCount" | "duplicateCount"> & { unsure?: boolean };
const failure = (message: string): Outcome => ({ type: "unknown", status: "failed", message, fields: [], entryCount: 0, duplicateCount: 0 });

function apply(workspace: Workspace, read: ReadResult, name: string, docId: string): Outcome {
  const today = todayKst();
  const { business, personal } = workspace;
  if (read.kind === "pages") {
    const found = extractDocument(read.pages);
    return workspace.mode === "personal"
      ? ingestPersonal(personal, found, docId, today).doc
      : ingestExtraction(business, found, docId, today).doc;
  }
  const tables = read.sheets.flatMap((sheet) => parseTable(sheet, name, workspace.mode === "personal" ? "" : business.profile.bizNo) ?? []);
  if (tables.length === 0) {
    return failure("날짜와 금액이 있는 표를 찾지 못했어요. 홈택스나 카드사에서 받은 파일 그대로 올려 주세요.");
  }
  const issue = [...new Set(tables.flatMap(t => t.issue ? [t.issue] : []))].join(" ");
  if (issue && !tables.some(t => t.rows.length)) return failure(issue);
  if (workspace.mode === "personal") {
    if (issue) return failure(issue + " 표 전체를 반영하지 않았어요.");
    // 한 시트의 실패를 다른 시트의 성공으로 가리지 않는다. 같은 파일의 여러 연도를 한 번에 분리한다.
    const rows = tables.flatMap(table => table.rows);
    const years = new Set(rows.filter(row => row.direction === "purchase").map(row => Number(row.date.slice(0, 4))));
    if (!years.size) return failure("개인 지출 내역이 없어요.");
    const table = { ...tables[0]!, rows, skipped: tables.reduce((n, t) => n + t.skipped, 0) };
    const parts = [...years].map(year => ingestPersonalTable({ ...personal, year }, table, docId).doc);
    return {
      ...parts[0]!, message: parts.map(part => part.message).join(" · "),
      fields: parts.flatMap((part, i) => part.fields.map(field => ({ ...field, label: `${[...years][i]}년 ${field.label}` }))),
      entryCount: parts.reduce((n, part) => n + part.entryCount, 0),
    };
  }
  const entries: Entry[] = tables.flatMap((table) => entriesFromTable(business, table.rows, docId).map(entry => {
    if (entry.check === REFUND_CHECK) delete entry.check;
    if (table.unsure) entry.check ??= "매출·매입 방향이 불분명해요. 원본의 거래처와 거래 구분을 확인해 주세요.";
    if (entry.date > today) entry.check ??= "앞날의 날짜로 읽혔어요. 원본의 거래일을 확인해 주세요.";
    return entry;
  }));
  const { added, duplicates } = addEntries(business, entries);
  const skipped = tables.reduce((acc, table) => acc + table.skipped, 0);
  const pending = business.entries.filter((e) => e.check && e.docIds.includes(docId)).length;
  return {
    type: "table",
    status: pending || issue ? "check" : "done",
    message: [
      tables.map((table) => table.title).join(", "),
      pending ? `원본 확인 전 ${pending}건을 계산에서 제외했어요` : "",
      duplicates ? `이미 있던 ${duplicates}건은 한 번만 셈했어요` : "",
      issue,
      skipped ? `날짜나 금액이 없는 ${skipped}줄은 뺐어요` : "",
    ].filter(Boolean).join(" · "),
    fields: [],
    entryCount: added.length,
    duplicateCount: duplicates,
  };
}

/** 파일을 읽는 일(느림)은 동시에, 장부에 넣는 일(빠름)은 한 줄로 한다. */
export async function ingestFile(visitor: string | null, file: UploadFile, mode: Mode): Promise<UploadResult> {
  const name = file.name.normalize("NFC").replace(/[\\/\u0000-\u001f]/g, " ").slice(0, 160) || "이름 없는 파일";
  const sha256 = createHash("sha256").update(file.buffer).digest("hex");
  const bookOf = (workspace: Workspace) => (mode === "personal" ? workspace.personal : workspace.business);
  const known = await withWorkspace(visitor, (workspace) => {
    const { docs } = bookOf(workspace);
    if (docs.length >= (visitor ? MAX_SHARED_DOCS : MAX_DOCS)) return "full" as const;
    return docs.find((doc) => doc.sha256 === sha256 && doc.status !== "failed") ?? null;
  });
  if (known === "full") return { docId: null, name, status: "failed", message: "올릴 수 있는 파일 수를 넘었어요." };
  if (known) return { docId: known.id, name, status: "same", message: "이미 올린 파일이에요." };

  const docId = randomUUID();
  let read: ReadResult | null = null;
  let problem = "";
  try {
    read = await readDocument(file.buffer, name);
  } catch (error) {
    if (!(error instanceof ReadError)) console.error(error);
    problem = error instanceof ReadError ? error.message : "파일을 읽는 중에 문제가 생겼어요. 다시 올려 주세요.";
  }
  const saved = await withWorkspace(visitor, async (workspace) => {
    const book = bookOf(workspace);
    if (book.docs.some((doc) => doc.sha256 === sha256 && doc.status !== "failed")) return null;
    // 예시를 보다가 내 자료를 올리면 예시는 치운다.
    if (book.demo || workspace.mode !== mode) return "changed" as const;
    book.docs = book.docs.filter((doc) => doc.sha256 !== sha256);
    const outcome = read ? apply(workspace, read, name, docId) : failure(problem);
    const doc: Doc = {
      id: docId, name, ext: sniff(file.buffer, name), size: file.buffer.length, sha256, uploadedAt: new Date().toISOString(), ...outcome,
    };
    book.docs.unshift(doc);
    if (workspace.mode === "business" && doc.entryCount > 0 && workspace.business.entries.some(e => !e.check && e.docIds.includes(docId))) {
      settlePeriod(workspace.business);
    }
    await saveOriginal(visitor, docId, file.buffer);
    return doc;
  });
  if (saved === null) return { docId: null, name, status: "same", message: "이미 올린 파일이에요." };
  if (saved === "changed") return { docId: null, name, status: "failed", message: "장부가 바뀌어 저장하지 않았어요. 원래 장부에 다시 올려 주세요." };
  return { docId, name, status: saved.status, message: saved.message };
}
