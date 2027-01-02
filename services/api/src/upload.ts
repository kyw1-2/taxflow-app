import { createHash, randomUUID } from "node:crypto";
import {
  type Doc,
  type Entry,
  type DeductItem,
  type TableRow,
  DOC_LABEL,
  createBook, createPersonalBook,
  bankPages,
  classifyPersonal,
  addEntries,
  entriesFromTable,
  extractDocument,
  ingestExtraction,
  ingestPersonal,
  ingestPersonalTable,
  personalTableEvidence,
  parseTable,
  REFUND_CHECK,
  settleManual,
  settlePeriod,
  settlePersonalYear,
} from "@taxflow/tax-core";
import { recoveryPositions } from "./row-recovery";
import {mapTable,parseNameFor,mappingDigest, formatFingerprint,type ColumnMapping,type TableRead} from "./workflows/import-mapping";
import {refreshPersonalReview,refreshDocumentReview} from "./review-state";
import { ArchiveError, FILE_BYTES, members } from "./archive";
import { type ReadResult, ReadError, BusyError, PasswordError, readDocument, sniff } from "./read";
import { CapacityError, type Mode, type Workspace, type UndoAction, loadWorkspace, saveOriginal, todayKst, withWorkspace } from "./store";

export interface UploadFile {
  /** 자동 수신은 복호화 후에도 거래 표인 경우에만 저장한다. */
  source?: "hometax" | "seller" | "card";
  retryMembers?: number[];
  byName?: boolean;
  password?: string;
  name: string;
  buffer: Buffer;
}
export interface UploadResult {
  docId: string | null;
  name: string;
  status: Doc["status"] | "same";
  message: string;
  /** password: 화면이 암호를 물어 같은 파일을 다시 보낸다. unreadable: 읽어 봤지만 못 쓰는 파일이라 다시 보내도 같다. */
  reason?: "password" | "unreadable";
}

export const MAX_DOCS = 2_000;
export const MAX_SHARED_DOCS = 60;

type TableInfo = { rowIds?: string[]; summary?: string; issue?: string };
type IndexedDoc = Doc & TableInfo & { removed?: number[]; importMapping?:ColumnMapping; importMappingHash?:string; importFormatFingerprint?:string };
type Linked = { id: string; docIds: string[] };

export function markRemoved(docs: IndexedDoc[], rows: Linked[], id: string) {
  const row = rows.find(r => r.id === id);
  for (const source of row?.docIds ?? []) {
    const doc = docs.find(d => d.id === source);
    if (!doc) continue;
    doc.rowIds ??= rows.filter(r => r.docIds.includes(source)).map(r => r.id);
    const removed=new Set(doc.removed ?? []);
    doc.rowIds.forEach((rowId,index)=>{if (rowId===id) removed.add(index);});
    if (removed.size) doc.removed=[...removed].sort((a,b)=>a-b);
  }
}

type Outcome = Pick<Doc, "type" | "status" | "message" | "fields" | "entryCount" | "duplicateCount" | "family"> & TableInfo & { unsure?: boolean };
const failure = (message: string): Outcome => ({ type: "unknown", status: "failed", message, fields: [], entryCount: 0, duplicateCount: 0 });

export type CardItem = DeductItem;

/** Recompute document review after a committed change. */
export function refreshTables(workspace: Workspace) {
  // 표와 마찬가지로 낱장 증빙도 원본 설명과 현재의 확인 사유를 분리한다. 옛 장부도 포함한다.
  for (const doc of workspace.business.docs as IndexedDoc[]) {
    if (!doc.summary && doc.status !== "failed" && (doc.entryCount || doc.duplicateCount) &&
        ["card_receipt","cash_receipt","simple_receipt","tax_invoice","invoice"].includes(doc.type)) {
      doc.summary = doc.status === "check" ? DOC_LABEL[doc.type] : doc.message;
    }
  }
  for (const doc of workspace.personal.docs as IndexedDoc[]) {
    if (!doc.summary && doc.type === "year_end_bundle" && doc.status !== "failed" && doc.entryCount) {
      doc.summary = doc.status === "check" ? DOC_LABEL[doc.type] : doc.message;
    }
  }
  refreshPersonalReview(workspace.personal);
  settleManual(workspace.business);
  refreshDocumentReview(workspace.business.docs,workspace.business.entries);
}

type Sheet = Extract<ReadResult, { kind: "table" }>;
function transactionTables(read: Sheet, name: string, own: string, { source, byName }: Pick<UploadFile, "source" | "byName"> = {}) {
  const unread: string[] = [];
  const from = new Map<ReturnType<typeof parseTable>, number>();
  let tables = read.sheets.flatMap((sheet, i) => {
    const table = parseTable(sheet, name + " " + read.names[i], own);
    if (!table) {
      if (read.sheets.length < 2) return [];
      const header = sheet.findIndex(row => {
        const labels = row.map(c => String(c ?? "").replace(/\s/g, ""));
        return labels.some(c => /^(?:이용|사용|승인|거래|매출|작성|공급|결제|매입)?(?:일시|일자|일|날짜|연월일|년월)$/.test(c)) &&
          labels.some(c => /금액|공급가액|출금|입금|실매출|승인액|이용액/.test(c));
      });
      if (header >= 0 && sheet.some((r, at) => at > header && r.some(c => /\d/.test(String(c))))) {
        unread.push(read.names[i] ?? String(i + 1));
      }
      return [];
    }
    if (source === "seller" && !table.rows.some(r => r.sales && r.sales.source !== "매출표")) return [];
    if (source === "card" && !table.rows.length) return [];
    // 브라우저가 주소를 남기지 않은 경우 파일 이름이 매출 증빙이 되지 않게 한다.
    if (byName && !table.rows.some(r => r.approvalNo || r.cardNo || r.merchantNo || r.sales?.month || r.registered) &&
        !sheet.some(row => {
          const cells = row.map(v => String(v ?? "").replace(/\s/g, ""));
          return cells.includes("공급가액") && (cells.includes("부가세") || cells.includes("세액")) ||
            cells.some(s => /^(이용|승인|사용)(일자?|일시)$/.test(s)) && cells.some(s => /^(이용|승인|사용)금액/.test(s));
        })) return [];
    from.set(table, i);
    return [table];
  });
  // 숨긴 시트는 보이는 시트의 옛 사본이거나 계산용일 때가 많다. 보이는 표가 있으면 말하고 뺀다.
  const hidden = tables.filter(table => read.hidden?.includes(from.get(table)!) && (table.rows.length || table.deposits?.count));
  const shown = tables.filter(table => !read.hidden?.includes(from.get(table)!));
  if (hidden.length && shown.some(table => table.rows.length || table.deposits?.count)) {
    tables = shown;
    const message = hidden.map(table => read.names[from.get(table)!]).join(", ") + " 시트는 숨겨져 있어 넣지 않았어요. 넣으려면 시트를 보이게 한 뒤 다시 올려 주세요.";
    tables[0]!.issue = [tables[0]!.issue, message].filter(Boolean).join(" ");
  }
  if (unread.length && tables.length) {
    const message = unread.join(", ") + " 시트는 읽지 못했어요. 날짜와 금액을 확인해 주세요.";
    tables[0]!.issue = [tables[0]!.issue, message].filter(Boolean).join(" ");
  }
  return tables;
}

/** 통장 내역에서 넣지 않은 돈을 이유별로 알린다. */
function bankFields(rows: TableRow[], deposits: { count: number; total: number }) {
  const line = (label: string, count: number, total: number) => count ? [{ label, value: `${count}건 ${total.toLocaleString("ko-KR")}원` }] : [];
  const of = (use: TableRow["bank"], label: string) => {
    const group = rows.filter(row => row.bank === use);
    return line(label, group.length, group.reduce((sum, row) => sum + row.total, 0));
  };
  return [
    ...of("cost", "비용으로 본 이체"), ...of("card", "카드 결제 (카드 내역에서 셈해요)"),
    ...of("tax", "세금·연금·건강보험 (납부확인서로 올려 주세요)"), ...of("own", "내 계좌·대출 원금·현금 인출"),
    ...of("person", "이름만 있는 이체 (비용이면 직접 적어 주세요)"),
    ...line("입금 (현금 매출이면 직접 적어 주세요)", deposits.count, deposits.total),
  ];
}

function apply(workspace: Workspace, read: ReadResult, name: string, docId: string, checked?: ReturnType<typeof transactionTables>): Outcome {
  const today = todayKst();
  const { business, personal } = workspace;
  const statement = read.kind === "pages" ? bankPages(read.pages) : null;
  if (statement) read = { kind: "table", sheets: [statement], names: [""] };
  if (read.kind === "pages") {
    const found = extractDocument(read.pages);
    if (workspace.mode !== "personal") return ingestExtraction(business, found, docId, today).doc;
    const {doc,itemIds} = ingestPersonal(personal, found, docId, today);
    // 이미 있던 간소화 항목에 원본만 연결하면 장부 순서와 이번 파일의 순서가 다르다.
    return found.bundle && itemIds.length ? {...doc,rowIds:itemIds} : doc;
  }
  const tables = checked ?? transactionTables(read, name, workspace.mode === "personal" ? "" : business.profile.bizNo);
  if (tables.length === 0) {
    return failure(`거래일과 금액을 찾지 못했어요. ${workspace.mode === "personal" ? "카드 이용내역이나 통장 거래내역" : "카드 이용내역, 통장 거래내역이나 부가세 신고 자료"} 엑셀을 올려 주세요.`);
  }
  const issue = [...new Set(tables.flatMap(t => t.issue ? [t.issue] : []))].join(" ");
  if (issue && !tables.some(t => t.rows.length)) return failure(issue);
  if (workspace.mode === "personal") {
    // 한 시트의 실패를 다른 시트의 성공으로 가리지 않는다. 같은 파일의 여러 연도를 한 번에 분리한다.
    const all = tables.flatMap(table => table.rows);
    const rows = all.filter(personalTableEvidence);
    const invoices = all.length - rows.length;
    if (invoices && !rows.length) return failure("계산서 목록은 사업자용 자료예요. 사업자 장부에서 올려 주세요.");
    const pending = rows.find(r => r.check && r.check !== REFUND_CHECK);
    const skipped = tables.reduce((n,t) => n + t.skipped - (t.explained ?? 0), 0);
    if (pending || skipped) return failure((pending?.check ?? `읽지 못한 행이 ${skipped}건 있어요.`) + " 표 전체를 반영하지 않았어요.");
    const deductible = (row: TableRow) => !row.bank || row.bank !== "card" && classifyPersonal(`${row.merchant} ${row.hint}`, row.evidence).category !== "none";
    const unused = rows.filter(row => !deductible(row)).length;
    const groups = new Map<string, TableRow[]>();
    let purchasesCount = 0;
    for (const row of rows) {
      if (row.direction !== "purchase" || !deductible(row)) continue;
      const year = Number(row.date.slice(0,4));
      purchasesCount++;
      const picked = classifyPersonal(`${row.merchant} ${row.hint}`, row.evidence, row.debit, row.date, row.cardPurpose);
      const key = picked.sportsCandidate || (row.evidence === "card" && row.total < 0)
        ? "single" + groups.size : [year, picked.category, picked.pay].join("/");
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(row);
    }
    if (!purchasesCount) return failure(unused ? "통장에서 월세나 병원비처럼 공제되는 이체를 찾지 못했어요. 카드로 쓴 돈은 카드 내역으로 올려 주세요." : "개인 지출 내역이 없어요.");
    const staged: CardItem[] = [];
    const parts = [...groups.values()].map(group => {
      const year = Number(group[0]!.date.slice(0,4));
      const table = { ...tables[0]!, skipped: 0, rows: group.map(r => ({ ...r, check: undefined })) };
      const part = ingestPersonalTable({ ...personal, year, items: staged }, table, docId, true);
      return { ...part.doc, year };
    });
    const failed = parts.find(p => p.status === "failed");
    if (failed) return failure(failed.message);
    personal.items.push(...staged);
    return {
      ...parts[0]!, status: issue ? "check" : "done",
      summary: `개인 지출 ${purchasesCount}건을 공제 종류별로 나눴어요.${unused ? ` 공제와 상관없는 이체 ${unused}건은 뺐어요.` : ""}${invoices ? ` 사업자용 계산서 ${invoices}건은 뺐어요.` : ""}`, issue,
      fields: parts.flatMap(part => part.fields.map(field => ({ ...field, label: `${part.year}년 ${field.label}` }))),
      entryCount: parts.reduce((n, part) => n + part.entryCount, 0),
      rowIds: staged.map(item=>item.id),
    };
  }
  const ownerTransfer = (row: TableRow) => row.bank === "cost" && row.merchant === business.profile.owner;
  const bankCost = (row: TableRow) => row.bank === "cost" && !ownerTransfer(row);
  const entries: Entry[] = tables.flatMap((table, sheet) => {
    const rows = table.rows.filter(row => !row.bank || bankCost(row));
    return entriesFromTable(business, rows, docId).map((entry,index) => {
      const purpose = rows[index]!.cardPurpose;
      if (purpose) {
        entry.use = purpose;
        entry.reason = purpose === "business" ? "카드 내역에 사업용으로 표시된 거래예요." : "카드 내역에 개인 지출로 표시되어 사업 비용에서 뺐어요.";
      }
      if (entry.sales) entry.sales.sheet = sheet;
      if (entry.check === REFUND_CHECK) delete entry.check;
      if (table.unsure) entry.check ??= "매출·매입 방향이 불분명해요. 원본의 거래처와 거래 구분을 확인해 주세요.";
      if (entry.date > today) entry.check ??= "앞날의 날짜로 읽혔어요. 원본의 거래일을 확인해 주세요.";
      return entry;
    });
  });
  const { added, duplicates, rowIds } = addEntries(business, entries);
  const skipped = tables.reduce((acc, table) => acc + table.skipped - (table.explained ?? 0), 0);
  const voided = tables.reduce((acc, table) => acc + (table.voided ?? 0), 0);
  const summary = [
    tables.map(table => table.deposits ? `통장에서 비용 ${table.rows.filter(bankCost).length}건을 찾았어요` : table.title).join(", "),
    duplicates ? `이미 있던 ${duplicates}건은 한 번만 셈했어요` : "",
    skipped ? `읽지 못한 ${skipped}줄은 뺐어요` : "",
    voided ? `취소된 결제 ${voided}건은 넣지 않았어요` : "",
  ].filter(Boolean).join(" · ");
  const banks = tables.filter(table => table.deposits);
  const bankRows = banks.flatMap(table => table.rows);
  const excluded = bankRows.filter(ownerTransfer);
  return {
    type: "table", status: "done", summary, message: summary, issue,
    fields: banks.length ? [...bankFields(bankRows.filter(row => !ownerTransfer(row)), {
      count: banks.reduce((sum, table) => sum + table.deposits!.count, 0), total: banks.reduce((sum, table) => sum + table.deposits!.total, 0),
    }), ...excluded.length ? [{ label: "대표자와 이름이 같은 이체 (비용에서 제외)", value: `${excluded.length}건` }] : []] : [],
    entryCount: added.length,
    duplicateCount: duplicates,
    rowIds: duplicates ? rowIds : undefined,
  };
}

function shortName(name: string) {
  if (name.length <= 160) return name;
  const ext = name.match(/\.[a-z0-9]{1,10}$/i)?.[0] ?? "";
  return name.slice(0, 160 - ext.length).replace(/[\ud800-\udbff]$/, "") + ext;
}

/** Read-only projection and approved commit share the same parser/entry logic.
 * Call with a cloned workspace for preview, or with the locked workspace for commit. */
export function stageTableImport(ws:Workspace, file:{name:string;size:number;sha256:string;ext:string}, read:TableRead, docId:string,
    mapping?:ColumnMapping, limit=MAX_DOCS):IndexedDoc {
  if(!ws.mode)throw new Error("먼저 사용할 장부를 선택해 주세요.");
  const mode=ws.mode,book=ws[mode];
  if(book.demo)throw new Error("예시 장부 대신 내 자료로 시작한 뒤 가져와 주세요.");
  if(mapping?.kind==="sale"&&mode==="personal")throw new Error("개인 장부에는 매출표를 넣지 않아요.");
  if(book.docs.some(doc=>doc.sha256===file.sha256))throw new Error("이미 같은 원본이 있어요. 삭제할 원본인지 확인해 주세요.");
  if(book.docs.length>=limit)throw new CapacityError("올릴 수 있는 파일 수를 넘었어요.");
  const mapped=mapping?mapTable(read,mapping):read;
  const name=file.name.normalize("NFC").replace(/[\\/\u0000-\u001f]/g," ").slice(0,160)||"이름 없는 파일";
  const outcome=apply(ws,mapped,mapping?parseNameFor(mapping):name,docId);
  // An unreadable or entirely invalid table must not become an approved import.
  if(outcome.status==="failed")throw new ReadError(outcome.message);
  const doc:IndexedDoc={id:docId,name,ext:file.ext,size:file.size,sha256:file.sha256,uploadedAt:new Date().toISOString(),
    ...outcome,...(mapping?{importMapping:mapping,importMappingHash:mappingDigest(mapping),importFormatFingerprint:formatFingerprint(read,mapping)??undefined}:{})};
  book.docs.unshift(doc);
  refreshTables(ws);
  if(mode==="business"&&doc.entryCount>0&&ws.business.entries.some(e=>!e.check&&e.docIds.includes(docId)))settlePeriod(ws.business,todayKst());
  if(mode==="personal"&&doc.entryCount>0)settlePersonalYear(ws.personal,todayKst());
  return doc;
}

/** 파일을 읽는 일(느림)은 동시에, 장부에 넣는 일(빠름)은 한 줄로 한다. */
async function ingestFile(visitor: string | null, file: UploadFile, mode: Mode, action: UndoAction): Promise<UploadResult | null> {
  const name = shortName(file.name.normalize("NFC").replace(/[\\/\u0000-\u001f]/g, " ")) || "이름 없는 파일";
  const sha256 = createHash("sha256").update(file.buffer).digest("hex");
  const current = await loadWorkspace(visitor, action);
  const changed = {docId:null,name,status:"failed" as const,message:"장부가 바뀌어 저장하지 않았어요. 원래 장부에 다시 올려 주세요."};
  if (action.cancelled || current.mode !== mode) return changed;
  const { demo, docs } = current[mode];
  const findPrior = (rows: IndexedDoc[]) => rows.find(doc=>doc.sha256===sha256 && doc.status!=="failed");
  const full = {docId:null,name,status:"failed" as const,message:"올릴 수 있는 파일 수를 넘었어요."};
  const limit = visitor ? MAX_SHARED_DOCS : MAX_DOCS;
  const passwords = new Set<string>();
  if (!demo) {
    const known = findPrior(docs);
    if (known && (file.source || !known.removed?.length)) return {docId:known.id,name,status:"same",message:"이미 올린 파일이에요."};
    if (!known && docs.length>=limit) return full;
    const birth = (mode==="business" ? current.business.profile.birth : current.personal.person.birth)?.replace(/\D/g,"");
    if (birth?.length===8) passwords.add(birth.slice(2)).add(birth);
    if (birth?.length===6) passwords.add(birth);
    const bizNo = mode==="business" ? current.business.profile.bizNo.replace(/\D/g,"") : "";
    if (bizNo.length===10) passwords.add(bizNo);
  }
  if (file.password) passwords.add(file.password);

  const docId = randomUUID();
  let read: ReadResult | null = null;
  let problem = "", unexpected = false;
  try {
    read = await readDocument(file.buffer, name, { owner: (visitor ?? "local") + "/" + mode, passwords: [...passwords] });
  } catch (error) {
    if (error instanceof BusyError) return { docId:null,name,status:"failed",message:error.message };
    if (error instanceof PasswordError) return { docId: null, name, status: "failed", reason:"password",
      message: file.password ? "암호가 맞지 않아요" : "파일 암호를 입력해 주세요." };
    unexpected = !(error instanceof ReadError);
    problem = error instanceof ReadError ? error.message : "파일을 읽는 중에 문제가 생겼어요. 다시 올려 주세요.";
  }
  const tableOnly = file.source === "seller" || file.source === "card";
  if (tableOnly && read?.kind !== "table") return null;
  if (file.byName && (!read || (read.kind === "pages" && extractDocument(read.pages).type === "unknown"))) return null;
  const saved = await withWorkspace(visitor, async (workspace) => {
    const tables = (tableOnly || file.byName) && read?.kind === "table"
      ? transactionTables(read, name, mode === "personal" ? "" : workspace.business.profile.bizNo, file) : undefined;
    if (tables && !tables.some(t => t.rows.some(r => mode === "business" || r.direction === "purchase"))) return "ignored" as const;
    if (action.cancelled || workspace.mode !== mode || (workspace[mode].demo && !demo)) return "changed" as const;
    // 읽기에 성공하기 전에 예시나 직전 작업의 복원본을 지우지 않는다.
    if (workspace[mode].demo) {
      if (!read) return {id:null,...failure(problem)};
      if (mode === "business") workspace.business = createBook(todayKst());
      else workspace.personal = createPersonalBook(todayKst());
    }
    const book = workspace[mode];
    const prior = findPrior(book.docs);
    if (prior) {
      if (!prior.removed?.length) return null;
      const active = mode === "business" ? workspace.business.entries : [...workspace.personal.items,...workspace.personal.pays];
      const positions=recoveryPositions(prior,new Map(active.map(row=>[row.id,row])));
      if (!positions?.length || !prior.rowIds)
        return { id: prior.id, ...failure("원본의 삭제 위치가 맞지 않아 복원하지 않았어요. 장부와 원본을 확인해 주세요.") };
      if (!read) return { id: prior.id, ...failure(problem) };
      if (mode === "personal" && prior.type !== "table") {
        const mismatch = {id:prior.id,...failure("원본의 항목과 삭제 위치가 맞지 않아 복원하지 않았어요.")};
        if (read.kind !== "pages" || prior.type === "lease") return mismatch;
        const found = extractDocument(read.pages);
        const personal = workspace.personal, today = todayKst();
        if (found.type !== prior.type || (found.bundle?.length ?? 1) !== prior.rowIds.length) return mismatch;
        if (found.bundle) {
          // 예전 장부에는 원본 대신 장부 순서가 남기도 한다. 남은 항목을 덮어쓰지 않는다.
          const probe = createPersonalBook(today);
          ingestPersonal(probe,found,prior.id,today);
          const remaining = new Map(personal.items.filter(i=>i.docIds.includes(prior.id)).map(i=>[i.id,i]));
          if (probe.items.length !== prior.rowIds.length || prior.rowIds.some((id,index)=>{
            const saved=remaining.get(id), original=probe.items[index]!;
            return saved && (saved.category!==original.category || saved.pay!==original.pay);
          })) return mismatch;
          found.bundle = positions.map(i=>found.bundle![i]!);
        }
        // 삭제 뒤 다른 원본이 같은 거래를 먼저 되살렸을 수 있어 최초 입력과 똑같이 대조한다.
        const restored = ingestPersonal(personal,found,prior.id,today);
        if (restored.doc.status === "failed") return {id:prior.id,...restored.doc};
        const linked = found.bundle ? restored.itemIds :
          (found.pay ? personal.pays : personal.items).filter(row=>row.docIds.includes(prior.id)).map(row=>row.id);
        const ids = prior.rowIds;
        if (linked.length !== positions.length) throw new ReadError(mismatch.message);
        positions.forEach((position,i)=>{ids[position]=linked[i]!;});
        delete prior.removed;
        refreshTables(workspace);
        return {...prior,message:`삭제한 ${positions.length}건을 다시 넣었어요.`};
      }
      // 원본만 다시 읽고 삭제한 위치의 거래만 복원한다. 다른 행의 수동 수정은 유지한다.
      const isolated = {
        ...workspace,
        business: { ...workspace.business, entries: [], docs: [] } as Workspace["business"],
        personal: { ...workspace.personal, items: [], pays: [], docs: [] } as Workspace["personal"],
      };
      if(prior.importMapping&&prior.importFormatFingerprint&&
        (read.kind!=="table"||formatFingerprint(read,prior.importMapping)!==prior.importFormatFingerprint))
        return {id:prior.id,...failure("기존 열 해석의 머리글과 다시 읽은 원본이 맞지 않아요. 거래를 복원하지 않았어요.")};
      const mapped=prior.importMapping ? (read.kind==="table" ? mapTable(read,prior.importMapping) : null) : read;
      if(!mapped) return {id:prior.id,...failure("이전 열 매핑과 원본 형식이 달라졌어요.")};
      const outcome = apply(isolated, mapped, prior.importMapping ? parseNameFor(prior.importMapping) : prior.name, prior.id);
      const { items, pays } = isolated.personal;
      const rows = mode === "business" ? isolated.business.entries : [...items, ...pays];
      if (outcome.status === "failed" || rows.length !== prior.rowIds.length) {
        return { id: prior.id, ...failure("원본의 줄 수가 달라 복원하지 않았어요. 원본을 확인해 주세요.") };
      }
      const removed = new Set(positions);
      const selected = (_: Linked, i: number) => removed.has(i);
      if (mode === "business") {
        const restored = addEntries(workspace.business, isolated.business.entries.filter(selected));
        let n = 0;
        prior.rowIds = prior.rowIds.map((id,i) => removed.has(i) ? restored.rowIds[n++]! : id);
      } else {
        workspace.personal.items.push(...items.filter(selected));
        workspace.personal.pays.push(...pays.filter(selected));
        prior.rowIds = prior.rowIds.map((id,i) => removed.has(i) ? rows[i]!.id : id);
      }
      refreshTables(workspace);
      delete prior.removed;
      return { ...prior, message: `삭제한 ${removed.size}건을 다시 넣었어요.` };
    }
    book.docs = book.docs.filter((doc) => doc.sha256 !== sha256);
    if (book.docs.length >= limit) return "full" as const;
    const outcome = read ? apply(workspace, read, name, docId, tables) : failure(problem);
    const doc: Doc = {
      id: docId, name, ext: sniff(file.buffer, name), size: file.buffer.length, sha256, uploadedAt: new Date().toISOString(), ...outcome,
    };
    book.docs.unshift(doc);
    refreshTables(workspace);
    if (workspace.mode === "business" && doc.entryCount > 0 && workspace.business.entries.some(e => !e.check && e.docIds.includes(docId))) {
      settlePeriod(workspace.business, todayKst());
    }
    if (workspace.mode === "personal" && doc.entryCount > 0 && settlePersonalYear(workspace.personal, todayKst())) {
      doc.message = `${[outcome.summary, outcome.issue].filter(Boolean).map(text => text + " ").join("")}${workspace.personal.year}년 자료라 소득 연도를 ${workspace.personal.year}년으로 맞췄어요.`;
    }
    await saveOriginal(visitor, docId, file.buffer);
    if (read?.kind === "pages" && read.preview) {
      doc.previewId=randomUUID();
      doc.previewSize=read.preview.length;
      doc.previewSha256=createHash("sha256").update(read.preview).digest("hex");
      await saveOriginal(visitor,doc.previewId,read.preview);
    }
    return doc;
  }, action);
  if (saved === "ignored") return null;
  if (saved === null) return { docId: null, name, status: "same", message: "이미 올린 파일이에요." };
  if (saved === "changed") return changed;
  if (saved === "full") return full;
  return { docId: saved.id, name, status: saved.status, message: saved.message, ...(saved.status === "failed" && !unexpected ? { reason: "unreadable" as const } : {}) };
}

/** 파일 하나를 넣는다. ZIP이면 안의 파일을 하나씩 넣는다. */
export async function ingestUpload(visitor: string | null, file: UploadFile, mode: Mode, action: UndoAction): Promise<UploadResult[]> {
  const { name, buffer, password } = file;
  const failed = (name: string, message: string): UploadResult => ({ docId: null, name, status: "failed", message });
  if (buffer.length > FILE_BYTES) return [failed(name, "파일 하나는 25MB까지 올릴 수 있어요.")];
  const results: UploadResult[] = [];
  try {
    if (!/\.zip$/i.test(name)) {
      const row = await ingestFile(visitor, file, mode, action);
      return row ? [row] : [];
    }
    for (const [index, member] of members(buffer).entries()) {
      if (file.retryMembers && !file.retryMembers.includes(index)) continue;
      const inner = shortName(member.name.split("/").at(-1)!);
      try {
        if (/\.zip$/i.test(inner)) throw new ArchiveError("안쪽 ZIP은 따로 올려 주세요.");
        const row = await ingestFile(visitor, { name: inner, buffer: await member.read(), password, source: file.source, byName: file.byName }, mode, action);
        if (row) results.push(row);
        else results.push(failed(inner, "거래 내역을 확인할 수 없어 넣지 않았어요."));
      } catch (error) {
        results.push(failed(inner, error instanceof ArchiveError || error instanceof CapacityError ? error.message : "파일을 읽지 못했어요. 파일이 열리는지 확인한 뒤 다시 올려 주세요."));
      }
    }
  } catch (error) {
    if (!(error instanceof ArchiveError || error instanceof CapacityError)) console.error("upload failed");
    results.push(failed(name, error instanceof ArchiveError || error instanceof CapacityError
      ? error.message : "파일을 저장하지 못했어요. 저장 공간을 확인해 주세요."));
  }
  return results;
}
