import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, mkdtemp, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { crc32, deflateRaw } from "node:zlib";
import {
  type Book, type Doc, type PersonalBook, DEDUCT_CATEGORIES, EVIDENCE_LABEL, EXPENSE_ACCOUNTS, appliedOf, businessForms, businessMaterials, createBook, createPersonalBook,
  personalForms, personalMaterials, personalQuestions, validCardSource,
} from "@taxflow/tax-core";
import { z } from "zod";
import { ArchiveError, type Member, members } from "./archive";
import { recoveryPositions } from "./row-recovery";
import {backupManifest} from "./workflows/restore-plan";
import {validateWorkflowBook} from "./workflows/validation";
import {columnMappingSchema} from "./workflows/import-mapping";
import {remapEvidenceState} from "./workflows/evidence";
import { type Mode, type Workspace, DATA_DIR, REPO_ROOT, syncDirectory, readRegular, readOriginal, originalFileSize, originalFingerprint, saveOriginal, todayKst } from "./store";
import { type CardItem, MAX_DOCS, MAX_SHARED_DOCS, refreshTables } from "./upload";

/** 받은 원본 크기 합계의 한도. 백업 하나를 메모리에 올려 읽을 수 있는 크기로 둔다. */
export const backupLimit = (visitor: string | null) => (visitor ? 160 : 1024) * 1024 * 1024;
const matches = (doc: Pick<Doc,"size"|"sha256">, data: Buffer) =>
  doc.size === data.length && createHash("sha256").update(data).digest("hex") === doc.sha256.toLowerCase();
const notBackup = "TaxFlow에서 받은 장부 백업이 아니에요.";
export class OriginalIntegrityError extends Error {}
const goodDigest=(doc:Pick<Doc,"sha256">)=>typeof doc.sha256==="string"&&/^[a-f0-9]{64}$/i.test(doc.sha256);
const originalProblem=(doc:Doc)=>new OriginalIntegrityError(`원본 '${doc.name}'이 없거나 저장 당시 내용과 맞지 않아요. 원본을 확인한 뒤 다시 이용해 주세요.`);

/** Check required source bytes as they are read. Do not create a restorable
 * looking archive from a file whose stored size/digest disagrees. A legacy
 * file with no digest can be inspected, but not advertised as verified backup. */
export async function readVerifiedOriginal(visitor:string|null, doc:Doc, requireDigest=false) {
  const data=await readOriginal(visitor,doc.id);
  if(data.length!==doc.size||goodDigest(doc)&&!matches(doc,data)||requireDigest&&!goodDigest(doc))throw originalProblem(doc);
  return data;
}
// A cheap preflight catches missing originals/size/metadata before ZIP headers.
// The byte hash is still verified once while streaming, not by a second full read.
export async function preflightOriginals(visitor:string|null,book:Book|PersonalBook,requireDigest:boolean) {
  const docs=book.docs.filter(doc=>!(book.demo&&!doc.size));
  for(let i=0;i<docs.length;i+=16)await Promise.all(docs.slice(i,i+16).map(async doc=>{
    let size:number;
    try {size=await originalFileSize(visitor,doc.id);}catch{throw originalProblem(doc);}
    if(size!==doc.size||requireDigest&&!goodDigest(doc))throw originalProblem(doc);
  }));
}
/** A displayable derivative must not conceal a broken required original. */
export async function verifyOriginalForPreview(visitor:string|null,doc:Doc) {
  try {
    if(!goodDigest(doc)){
      if(await originalFileSize(visitor,doc.id)!==doc.size)throw originalProblem(doc);
      return;
    }
    const fingerprint=await originalFingerprint(visitor,doc.id);
    if(fingerprint.size!==doc.size||fingerprint.sha256!==doc.sha256.toLowerCase())throw originalProblem(doc);
  }catch{throw originalProblem(doc);}
}
/** A preview is derived from an original, not a replacement for it. */
function validPreview(doc:Pick<Doc,"previewSize"|"previewSha256">,data:Buffer) {
  return doc.previewSize===undefined&&doc.previewSha256===undefined ||
    typeof doc.previewSha256==="string"&&doc.previewSize===data.length&&matches({size:doc.previewSize,sha256:doc.previewSha256},data);
}
function forgetPreview(doc:Pick<Doc,"previewId"|"previewSize"|"previewSha256">) {
  delete doc.previewId;delete doc.previewSize;delete doc.previewSha256;
}
export async function optionalPreview(visitor:string|null,doc:Doc) {
  if(!doc.previewId)return null;
  const data=await readOriginal(visitor,doc.previewId).catch(()=>null);
  return data&&validPreview(doc,data)?data:null;
}

const compress = promisify(deflateRaw);
function header(signature: number, name: Buffer, data: { crc: number; size: number; packed?: number }, offset?: number) {
  const central = offset !== undefined;
  const out = Buffer.alloc(central ? 46 : 30);
  let at = out.writeUInt32LE(signature);
  if (central) at = out.writeUInt16LE(20, at);
  at = out.writeUInt16LE(20, at);
  at = out.writeUInt16LE(0x800, at); // UTF-8 이름
  at = out.writeUInt16LE(data.packed === undefined ? 0 : 8, at); // 사진과 PDF는 이미 압축돼 있어 그대로 담는다.
  at = out.writeUInt32LE(0x00210000, at); // 1980-01-01
  at = out.writeUInt32LE(data.crc, at);
  at = out.writeUInt32LE(data.packed ?? data.size, at);
  at = out.writeUInt32LE(data.size, at);
  out.writeUInt16LE(name.length, at);
  if (central) out.writeUInt32LE(offset, 42);
  return Buffer.concat([out, name]);
}

/** 원본을 한 개씩 읽어 흘려보낸다. 장부가 커도 메모리에 다 올리지 않는다. */
export async function* pack(files: AsyncIterable<{ name: string; data: Buffer }>, deflate = false) {
  const index: Buffer[] = [];
  let offset = 0;
  for await (const { name, data } of files) {
    const bytes = Buffer.from(name.normalize("NFC"));
    const body = deflate ? await compress(data, { level: 1 }) : data;
    const info = { crc: crc32(data), size: data.length, packed: deflate ? body.length : undefined };
    const local = header(0x04034b50, bytes, info);
    index.push(header(0x02014b50, bytes, info, offset));
    offset += local.length + body.length;
    yield local;
    yield body;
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
    yield { name:"manifest.json",data:Buffer.from(JSON.stringify(backupManifest(book,new Date().toISOString()))) };
    for (const doc of book.docs) {
      if(book.demo&&!doc.size)continue;
      const data=await readVerifiedOriginal(visitor,doc,true);
      yield {name:`originals/${doc.id} ${doc.name.replace(/[\\/\x00-\x1f]/g," ")}`,data};
      const preview=await optionalPreview(visitor,doc);
      if(preview)yield {name:`originals/${doc.previewId}`,data:preview};
    }
  }
  return pack(files());
}

/** 원본을 분할하지 않는다. 여러 달에 걸친 명세서와 날짜를 알 수 없는 문서는 따로 둔다. */
export function bundle(visitor: string | null, book: Book | PersonalBook, reports: { name: string; data: Buffer }[]) {
  const links = new Map<string, { folders: Set<string>; count: number; title?: string }>();
  for (const row of "entries" in book ? book.entries : [...book.items, ...book.pays]) {
    const annual = ("source" in row && row.source === "hometax") || ("kind" in row && row.kind === "yearly");
    const dated = !row.dateMissing && /^20\d\d-\d\d-\d\d$/.test(row.date);
    const purchases = "category" in row ? (row as CardItem).purchases : undefined;
    const aggregate = ("sales" in row && row.sales?.month) || ("category" in row && !purchases && /^(?:카드 내역|통장 이체) \d+건$/.test(row.name));
    const who = "merchant" in row ? row.merchant : "payer" in row ? row.payer : purchases?.[0]?.merchant || row.name;
    const amount = "total" in row ? row.total : "gross" in row ? row.gross : row.amount;
    for (const id of row.docIds) {
      const link = links.get(id) ?? { folders: new Set<string>(), count: 0, title: undefined };
      link.count += purchases?.length || 1;
      for (const p of purchases ?? []) {
        if (/^20\d\d-\d\d-\d\d$/.test(p.date)) link.folders.add(p.date.slice(0, 7));
      }
      if (dated) link.folders.add(annual ? row.date.slice(0, 4) + "년 연간" : row.date.slice(0, 7));
      if (dated && !annual && !aggregate && !row.check && who && who !== "이름 없음" && Number.isSafeInteger(amount)) {
        link.title = [row.date, who, amount.toLocaleString("ko-KR") + "원"].join(" ");
      }
      links.set(id, link);
    }
  }
  const used = new Set<string>();
  const clean = (s: string) => s.normalize("NFC").replace(/[\\/:*?"<>|\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ").replace(/^[. ]+|[. ]+$/g, "");
  function unique(folder: string, title: string, ext: string) {
    let stem = clean(title) || "자료";
    if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(stem)) stem = "_" + stem;
    if (Buffer.byteLength(stem) > 210) stem = [...stem].slice(0, 32).join("") + "…" + [...stem].slice(-18).join("");
    for (let i = 1; ; i++) {
      const name = folder + "/" + stem + (i === 1 ? "" : " (" + i + ")") + ext;
      const key = name.normalize("NFC").toLowerCase();
      if (used.has(key)) continue;
      used.add(key);
      return name;
    }
  }
  async function* files() {
    yield* reports;
    for (const doc of book.docs) {
      if (book.demo && !doc.size) continue;
      const link = links.get(doc.id);
      const folders = [...(link?.folders ?? [])];
      const folder = folders.length > 1 ? "여러 달" : folders[0] ??
        (Number.isInteger(appliedOf(doc)[0]?.year) ? appliedOf(doc)[0]!.year + "년 연간" : "기타");
      const original = clean(doc.name);
      const ext = original.match(/\.[a-z0-9]{1,10}$/i)?.[0] ?? "";
      const title = link?.count === 1 && doc.entryCount <= 1 && !doc.duplicateCount && doc.status === "done"
        ? link.title : undefined;
      const name = unique(folder, title || original.slice(0, original.length - ext.length), ext);
      yield { name, data: await readVerifiedOriginal(visitor,doc) };
    }
  }
  return pack(files());
}

const key = z.string().regex(/^[\w-]{1,80}$/);
const amount = z.number().refine(Number.isSafeInteger);
const materialSkips = z.record(z.string(),z.array(key)).optional();
const value = z.number().int().nonnegative().nullable();
// 신고한 세금은 돌려받는 해에 음수다.
const filed = z.record(z.string().max(20), z.number().int().nullable()).optional();
const yes = z.boolean().nullable();
const businessAnswers = z.looseObject({
  simpleVatPaid: value, simpleIndustry: z.enum(["15", "20", "25", "30", "40"]), taxpayerChanged: z.boolean(),
  selfFiling:yes,children:value,dependents:value,elder:value,disabled:value,single:yes,woman:yes,newborn:value,married:yes,pensionSavings:value,retirementPension:value,
  yellowUmbrella:value,nationalPension:value,healthInsurance:value,incomePrepaid:value,carriedLoss:value,vatPrepaid:value,
  wageGross:value,otherIncome:value,otherTax:value,wageTax:value,wagePension:value,wageHealth:value,wageEmployment:value,wageCard:value,wageHousing:value,wageCredits:value,
  relief:z.enum(["startup","small"]).nullable(),simpleRate:yes,standardRate:yes,faithful:yes,rentPaid:value,medicalSelf:value,medicalFamily:value,educationChild:value,educationUniv:value,
  sharedCosts:yes,smallPriorSales:yes,lateFiling:yes,consumerFacing:yes,afterClose:yes,vehicle:z.enum(["passenger","deductible"]).nullable(),
}).partial();
const personalAnswers = z.looseObject({
  selfFiling:yes,job:z.enum(["employee","freelancer","both","other"]).nullable(),gross:value,withheld:value,freelanceNet:value,freelanceNetRate:z.enum(["2.2","3.3","mixed"]).nullable(),otherNet:value,otherJoin:yes,
  spouse:yes,olderChildren:value,youngerChildren:value,newborn:value,parents:value,seniors:value,
  disabled:value,married:yes,noHouse:yes,smallCompany:z.enum(["youth","other","no"]).nullable(),
  freelanceCode:z.string().nullable(),bigFreelance:yes,freelanceCosts:value,siblings:value,elder:value,single:yes,woman:yes,lateFiling:yes,spouseGross:value,
  mortgage:z.enum(["both","either","plain","short","old","no"]).nullable(),
}).partial();
const line = { id: key, docIds: z.array(key).max(200), date: z.string().max(10), reason: z.string().optional(), check: z.string().optional() };
const docs = z.array(z.looseObject({
  id: key,importMapping:columnMappingSchema.optional(),importMappingHash:z.string().regex(/^[a-f0-9]{64}$/).optional(),importFormatFingerprint:z.string().regex(/^[a-f0-9]{64}$/).optional(),previewId: key.optional(),previewSize:z.number().int().nonnegative().optional(),previewSha256:z.string().regex(/^[a-f0-9]{64}$/i).optional(), name: z.string().max(400).regex(/^[^\\/\x00-\x1f]+$/), ext: z.string().max(20), size: z.number().int().nonnegative(), sha256: z.string(), type: z.string(),
  status: z.enum(["done", "check", "failed"]), message: z.string(), entryCount: z.number(), duplicateCount: z.number(),
  fields: z.array(z.object({ label: z.string(), value: z.string() })),
  rowIds:z.array(key).optional(),removed:z.array(z.number().int().nonnegative()).optional(),
  family: z.object({ year: z.number().int(), born: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(50) }).optional(),
})).max(MAX_DOCS);
const year = z.number().int().min(2000).max(2100);
const written = (max: number) => z.string().trim().max(max);
export const tenantSchema = z.object({
  id: z.string().min(1).max(40),
  name: written(30), no: z.string().regex(/^(\d{10})?$/), floor: z.string().regex(/^[BML\d,-]{0,10}$/), unit: written(10), area: z.string().regex(/^(\d{1,7}(\.\d{1,2})?)?$/),
  deposit: z.number().int().min(0).max(1_000_000_000_000).nullable(), rent: z.number().int().min(0).max(1_000_000_000_000).nullable(),
  from: z.iso.date().optional(), to: z.iso.date().optional(),
});
const tenantsSchema = z.array(tenantSchema).max(300);
const entryDate = z.iso.date();
const businessSchema = z.looseObject({
  period: z.object({ year, half: z.union([z.literal(1), z.literal(2)]) }), docs,
  version:z.literal(2).optional(), demo:z.boolean().optional(), materialSkips,
  profile: z.object({taxpayer:z.enum(["general","exempt","simplified"]).optional(),payTax:z.enum(["month","half"]).optional()}).catchall(z.string()),
  answers:businessAnswers, pastAnswers:z.record(z.string(),businessAnswers).optional(),
  pastVat:z.record(z.string(),value).optional(), vatFilingDates:z.record(z.string(),z.iso.date()).optional(), filed, tenants:tenantsSchema.optional(),
  learned: z.record(z.string(), z.looseObject({})),
  entries: z.array(z.looseObject({
    ...line, merchant: z.string(), direction: z.enum(["sale", "purchase"]), evidence: z.enum(Object.keys(EVIDENCE_LABEL)),
    supply: amount, vat: amount, total: amount, account: z.enum(["sales", ...EXPENSE_ACCOUNTS]), use: z.enum(["business", "personal", "ask"]),
    serves: z.enum(["shared", "taxed", "exempt"]).optional(),
    dateEdited:z.literal(true).optional(),
    sources:z.array(z.looseObject({docId:z.union([key,z.literal("")]),date:z.iso.date().optional()})).optional(),
  }).refine(e => !!e.check || (e.supply + e.vat === e.total && entryDate.safeParse(e.date).success))).max(200_000),
});
// Legacy purchases already existed; retain them while validating typed source rows.
const cardSourceRow = z.looseObject({
  date:z.string().max(10),direction:z.enum(["sale","purchase"]),evidence:z.enum(["tax_invoice","invoice","card","cash_receipt","cash_receipt_personal","simple_receipt","etc"]),
  merchant:z.string(),total:amount,merchantNo:z.string().optional(),approvalNo:z.string().optional(),
  originalApprovalNo:z.string().optional(),cardNo:z.string().optional(),partialRefund:z.boolean().optional(),
});
const cardSourceFields = {
  purchases:z.array(cardSourceRow).max(200_000).optional(),cardBaseAmount:amount.optional(),
  cardComputedAmount:amount.optional(),cardApprovedBase:amount.optional(),
  cardUncertain:z.boolean().optional(),cardApprovedUncertain:z.boolean().optional(),
  cardDuplicates:z.number().int().nonnegative().optional(),
  cardReviewed:z.literal(true).optional(),cardClassEdited:z.literal(true).optional(),
};
const receiptProof=z.looseObject({
  docId:key,date:z.iso.date().nullable(),amount:amount.refine(value=>value>0),category:z.enum(DEDUCT_CATEGORIES),
  name:z.string(),pay:z.enum(["card","debit","cash"]).nullable(),evidence:z.enum(Object.keys(EVIDENCE_LABEL)),
  merchantNo:z.string().optional(),approvalNo:z.string().optional(),
  // New receipt metadata retains only the short or masked card identity, never a full number.
  cardNo:z.string().regex(/^[0-9*]+$/).refine(value=>value.length<=4||value.includes("*")).optional(),
});
const personalSchema = z.looseObject({
  version:z.literal(2).optional(), demo:z.boolean().optional(), materialSkips,
  year, docs, person: z.record(z.string(),z.string()), answers:personalAnswers,
  pastAnswers:z.record(z.string(),personalAnswers).optional(), filed,
  pays: z.array(z.looseObject({ ...line, kind:z.enum(["yearly","freelance","payslip","other"]), payer:z.string(), payerNo:z.string().optional(), paidOn:z.iso.date().optional(), withholdingNote:z.string().max(250).optional(), gross: amount, cost: amount.optional(), tax: amount, settledTax:amount.optional(), pension:amount, health:amount, employment:amount })).max(20_000),
  items: z.array(z.looseObject({ ...line, ...cardSourceFields, name: z.string(), category: z.enum(DEDUCT_CATEGORIES), amount,
    receiptProofs:z.array(receiptProof).min(1).max(200).optional(),
    receiptCardCovered:z.literal(true).optional(),
    receiptCardPaid:z.literal(true).optional(),
    receiptCardReviewKey:z.string().regex(/^sha256:[0-9a-f]{64}$/).optional(),
    receiptCardApprovedKey:z.string().regex(/^sha256:[0-9a-f]{64}$/).optional(),
  })).max(200_000),
});
const fileSchema = z.looseObject({
  version: z.literal(2), mode: z.enum(["business", "personal"]).nullish(), business: businessSchema.optional(), personal: personalSchema.optional(),
});

export const hasBookData = (book: Book | PersonalBook) =>
  !!book.workflow || book.docs.length || Object.values(book.answers).some(v=>v!=null) ||
  Object.values(book.pastAnswers ?? {}).some(a=>Object.values(a).some(v=>v!=null)) ||
  Object.keys(book.materialSkips ?? {}).length ||
  ("entries" in book ? book.entries.length || Object.entries(book.profile).some(([k,v])=>k==="taxpayer" ? v!=="general" : !!v) ||
    Object.keys(book.vatFilingDates ?? {}).length || !!Object.keys(book.filed ?? {}).length || !!book.tenants?.length || Object.values(book.pastVat ?? {}).some(v=>v!=null) || Object.keys(book.learned).length :
    book.items.length || book.pays.length || !!Object.keys(book.filed ?? {}).length || Object.values(book.person).some(Boolean) ||
    Object.values(book.pastEmployers ?? {}).some(p=>p.company || p.companyNo));

/** 백업이나 예전 `.data` 폴더를 묶은 ZIP에서 장부를 읽는다. 끝까지 읽히고 계산까지 돼야 돌려준다. */
export async function readBackup(data: Buffer, limit: number) {
  const files = members(data, limit);
  const states = files.filter(file => file.name.split("/").at(-1) === "workspace.json");
  const state = states[0];
  if (!state || states.length !== 1 || files.some(file=>file.name.split("/").includes("visitors"))) throw new ArchiveError(notBackup);
  const base = state.name.slice(0, -"workspace.json".length);
  let parsed: z.infer<typeof fileSchema>;
  try {
    parsed = fileSchema.parse(JSON.parse((await state.read()).toString("utf8"), (key,value) => {
      if (["__proto__","prototype","constructor"].includes(key)) throw new ArchiveError(notBackup);
      return value;
    }));
  } catch { throw new ArchiveError(notBackup); }

  // An optional new manifest describes the actual archived book; legacy
  // backups without it are still accepted. Never trust manifest alone.
  try {
    const manifests=files.filter(file=>file.name===base+"manifest.json");
    if(manifests.length>1)throw new Error(notBackup);
    if(manifests.length){
      if(manifests[0]!.size>2*1024*1024)throw new Error(notBackup);
      const m=JSON.parse((await manifests[0]!.read()).toString("utf8"));
      const b=parsed.mode?parsed[parsed.mode]:undefined;
      if(!b||typeof m.generatedAt!=="string"||JSON.stringify(m)!==JSON.stringify(backupManifest(b as unknown as Book|PersonalBook,m.generatedAt)))throw new Error(notBackup);
    }
    for(const b of [parsed.business,parsed.personal])if(b)validateWorkflowBook(b as unknown as Book|PersonalBook);
  }catch{throw new ArchiveError(notBackup);}
  // 수정과 삭제는 행 번호로 대상을 고른다. 번호가 겹친 줄은 버리지 않고 새 번호를 준다.
  for (const rows of [parsed.business?.entries, parsed.business?.tenants, parsed.personal?.pays, parsed.personal?.items]) {
    const seen = new Set<string>();
    for (const row of rows ?? []) {
      if (seen.has(row.id)) row.id = randomUUID();
      seen.add(row.id);
    }
  }

  // 아이디는 파일 이름이 되므로 받은 값을 쓰지 않고 새로 매긴다.
  const ids = new Map<string, string>();
  const renamed = parsed as unknown as { business?: Book; personal?: PersonalBook };
  if (renamed.personal?.items.some(item => item.cardBaseAmount !== undefined
    ? item.source !== "receipt" || !validCardSource(item)
    : item.cardReviewed !== undefined || item.cardComputedAmount !== undefined || item.cardApprovedBase !== undefined
      || item.cardUncertain !== undefined || item.cardApprovedUncertain !== undefined || item.cardDuplicates !== undefined
      || item.cardClassEdited !== undefined)) {
    throw new ArchiveError("카드 원본의 거래·합계가 맞지 않아요. 기존 장부는 그대로 두었어요.");
  }

  if(renamed.personal?.items.some(item=>!item.receiptProofs?.length&&
    (item.receiptCardCovered!==undefined||item.receiptCardPaid!==undefined||item.receiptCardReviewKey!==undefined||item.receiptCardApprovedKey!==undefined)))throw new ArchiveError(notBackup);
  const expected = new Map<string,Doc>();
  // 먼저 양쪽 번호를 모두 알아야 사업자 거래에서 개인 원본을 가리킨 경우도 걸러진다.
  const books = [renamed.business, renamed.personal];
  for (const book of books) {
    for (const doc of book?.docs ?? []) {
      for (const old of [doc.id, doc.previewId]) {
        if (!old) continue;
        if (ids.has(old)) throw new ArchiveError(notBackup);
        ids.set(old, randomUUID());
      }
    }
  }
  for (const b of books) {
    if (!b) continue;
    const local = new Map<string,string>();
    for (const doc of b.docs) {
      const old = doc.id;
      doc.id = ids.get(old)!;
      local.set(old,doc.id);
      if (doc.previewId) doc.previewId = ids.get(doc.previewId)!;
      if (!b.demo || doc.size) expected.set(doc.id,doc);
    }
    // 상호, 회사명, 거래 번호 등 우연히 원본 번호와 같은 문자열은 바꾸지 않는다. 다른 장부의 원본을 가리키면 거절한다.
    const reference = (old: string) => {
      if (ids.has(old) && !local.has(old)) throw new ArchiveError(notBackup);
      return local.get(old) ?? old;
    };
    const rows = "entries" in b ? b.entries : [...b.pays,...b.items];
    for (const row of rows) {
      const receipt = "category" in row ? row.receiptProofs : undefined;
      if ("category" in row && receipt && (row.source !== "receipt" || row.cardBaseAmount !== undefined || row.bundleAmounts
        || new Set(receipt.map(s => s.docId)).size !== receipt.length || receipt.some(s => !row.docIds.includes(s.docId)))) throw new ArchiveError(notBackup);
      row.docIds = row.docIds.map(reference);
      const groups = "direction" in row ? [row.sources] : "kind" in row ? [row.details] : [row.bundleAmounts,row.receiptProofs];
      for (const group of groups) {
        if (group === undefined) continue;
        if (!Array.isArray(group)) throw new ArchiveError(notBackup);
        for (const s of group) {
          if (typeof s?.docId !== "string") throw new ArchiveError(notBackup);
          s.docId = reference(s.docId);
        }
      }
    }
    if(b.workflow?.evidence!==undefined){
      const history=remapEvidenceState(b.workflow.evidence,old=>local.get(old));
      const docs=new Map(b.docs.map(doc=>[doc.id,doc]));
      // A historical removed or altered source remains a missing reference,
      // never remapped to a different document or another visitor.
      for(const decision of history.decisions)for(const source of decision.sourceRefs){
        const doc=source.docId?docs.get(source.docId):undefined;
        if(!doc||doc.sha256!==source.sha256)source.docId=null;
      }
      b.workflow.evidence=history;
    }
    // 삭제 위치가 어긋난 옛 백업도 장부는 살린다. 어느 줄을 지웠는지 모르니 같은 파일을 다시 올려도 줄을 되살리지 않는다.
    const rowsById = new Map(rows.map(row => [row.id,row]));
    for (const doc of b.docs as (Doc & {rowIds?:string[];removed?:number[]})[]) {
      const removed = recoveryPositions(doc,rowsById);
      if (removed?.length) doc.removed = removed;
      else delete doc.removed;
    }
  }
  const today = todayKst();
  const next: Partial<Pick<Workspace, "business" | "personal">> = {};
  // 예전 폴더에는 두 장부가 같이 있다. 쓰지 않은 빈 쪽은 지금 장부를 지우지 않게 뺀다.
  if (renamed.business && (parsed.mode === "business" || hasBookData(renamed.business))) {
    const empty = createBook(today);
    next.business = { ...empty, ...renamed.business, profile: { ...empty.profile, ...renamed.business.profile }, answers: { ...empty.answers, ...renamed.business.answers } };
  }
  if (renamed.personal && (parsed.mode === "personal" || hasBookData(renamed.personal))) {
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
  const originals = new Map<string,Member>();
  for (const file of files) {
    if (!file.name.startsWith(base+"originals/")) continue;
    const leaf = file.name.slice(base.length+10);
    if (leaf.includes("/")) throw new ArchiveError(notBackup);
    const id = ids.get(leaf.split(" ")[0]!);
    if (!id) continue; // 예전 폴더의 삭제 대기 원본
    if (originals.has(id)) throw new ArchiveError(notBackup);
    originals.set(id,file);
  }
  for (const [id,doc] of expected) if (originals.get(id)?.size !== doc.size) throw new ArchiveError(notBackup);
  return {
    mode, books: next,
    async verify(){
      let required=0,missingPreview=0,verifiedPreview=0,legacyPreview=0;
      for(const [id,doc] of expected){
        const item=originals.get(id);
        if(!item||!matches(doc,await item.read()))throw new ArchiveError("원본 내용과 저장된 해시가 맞지 않아요.");
        required++;
        if(doc.previewId){
          const derivative=await originals.get(doc.previewId)?.read().catch(()=>null);
          if(!derivative||!validPreview(doc,derivative))missingPreview++;
          else if(!doc.previewSha256)legacyPreview++;
          else verifiedPreview++;
        }
      }
      return {required,missingPreview,verifiedPreview,legacyPreview};
    },
    async save(visitor: string | null) {
      if (visitor && [next.business,next.personal].some(b=>b && b.docs.length>MAX_SHARED_DOCS)) {
        throw new ArchiveError("보관함에 넣을 수 있는 파일 수를 넘었어요.");
      }
      const previews=new Map([...expected.values()].flatMap(doc=>doc.previewId?[[doc.previewId,doc] as const]:[]));
      for (const [id,file] of originals) {
        const doc=expected.get(id);
        if(doc){
          const data=await file.read();
          if(!matches(doc,data))throw new ArchiveError(notBackup);
          await saveOriginal(visitor,id,data);
        }else{
          const owner=previews.get(id);
          if(!owner)continue;
          const data=await file.read().catch(()=>null);
          if(!data||!validPreview(owner,data)){forgetPreview(owner);continue;}
          await saveOriginal(visitor,id,data);
        }
      }
      for(const doc of expected.values())if(!doc.previewId||!originals.has(doc.previewId))forgetPreview(doc);
    },
  };
}

const RELEASE = /^taxflow-\d+(?:\.\d+)+(?: \d+)?$/;
const infoOf = (file: string) => lstat(file).catch((error: NodeJS.ErrnoException) => {
  if (error.code === "ENOENT") return null;
  throw error;
});

/**
 * 새 버전을 처음 켰는데 옆에 예전 버전 폴더가 있으면 가장 최근에 쓴 장부를 복사해 이어 쓴다.
 * 예전 폴더는 읽기만 한다. 다 복사한 뒤 이름을 바꾸므로 중간에 멈추면 다음에 처음부터 다시 한다.
 */
export async function inheritLedger(root = REPO_ROOT, dir = DATA_DIR): Promise<string | null> {
  if (dir !== path.join(root, ".data") || !RELEASE.test(path.basename(root))) return null;
  const current = await infoOf(dir);
  if (current && (!current.isDirectory() || (await readdir(dir)).length)) return null;
  const parent = path.dirname(root);
  const found: { from: string; name: string; at: number }[] = [];
  for (const name of await readdir(parent).catch(() => [] as string[])) {
    if (name === path.basename(root) || !RELEASE.test(name)) continue;
    const from = path.join(parent, name, ".data");
    if (!(await infoOf(path.join(parent,name)))?.isDirectory() || !(await infoOf(from))?.isDirectory()) continue;
    const info = await infoOf(path.join(from, "workspace.json"));
    if (info?.isFile()) found.push({ from, name, at: info.mtimeMs });
  }
  const latest = found.sort((a, b) => b.at - a.at)[0];
  if (!latest) return null;
  const source = path.join(latest.from,"workspace.json");
  // 복사 중단 후 남은 임시 폴더는 입력으로 쓰지 않는다. 동시에 켠 앱과 작업 공간을 공유하지 않는다.
  await mkdir(root,{recursive:true});
  await rm(dir+".part",{recursive:true,force:true});
  for (const name of await readdir(root)) {
    const pid = name.match(/^\.data\.part-(\d+)-[a-zA-Z0-9]{6}$/)?.[1];
    if (!pid) continue;
    try { process.kill(Number(pid),0); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code==="ESRCH") await rm(path.join(root,name),{recursive:true,force:true});
    }
  }
  for (let retry=0; retry<3; retry++) {
    const before = await readRegular(source);
    const draft = await mkdtemp(dir+".part-"+process.pid+"-");
    try {
      const parsed = fileSchema.parse(JSON.parse(before.toString("utf8")));
      for(const b of [parsed.business,parsed.personal])if(b)validateWorkflowBook(b as unknown as Book|PersonalBook);
      if (!parsed.business || !parsed.personal) throw new Error(notBackup);
      const dest = path.join(draft,"originals");
      await mkdir(dest,{mode:0o700});
      const origin = path.join(latest.from,"originals");
      const originalDir = await infoOf(origin);
      if (originalDir && !originalDir.isDirectory()) throw new Error(notBackup);
      for (const book of [parsed.business,parsed.personal]) {
        for (const doc of book.docs) {
          if (book.demo && !doc.size) continue;
          const data=await readRegular(path.join(origin,doc.id));
          if(!matches(doc,data))throw new Error(notBackup);
          await writeFile(path.join(dest,doc.id),data,{flag:"wx",mode:0o600,flush:true});
          if(doc.previewId){
            const preview=await readRegular(path.join(origin,doc.previewId)).catch(()=>null);
            if(preview&&validPreview(doc,preview))await writeFile(path.join(dest,doc.previewId),preview,{flag:"wx",mode:0o600,flush:true});
            else forgetPreview(doc);
          }
        }
      }
      await syncDirectory(dest);
      // 삭제 직전의 임시 복원본은 새 앱으로 옮기지 않는다.
      const {before: _undo,...snapshot} = parsed;
      await writeFile(path.join(draft,"workspace.json"),JSON.stringify(snapshot),{mode:0o600,flush:true});
      await syncDirectory(draft);
      if (!(await readRegular(source)).equals(before)) continue;
      try { await rename(draft,dir); }
      catch (error) {
        if ((await infoOf(path.join(dir,"workspace.json")))?.isFile()) return null;
        throw error;
      }
      await syncDirectory(root);
      return latest.name;
    } catch (error) {
      if ((await readRegular(source)).equals(before)) throw error;
    } finally {
      await rm(draft,{recursive:true,force:true});
    }
  }
  throw new Error("복사하는 동안 장부가 계속 바뀌었어요.");
}
