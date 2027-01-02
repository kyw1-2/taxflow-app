import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { z } from "zod";
import { parseTable, viewedPeriod, itemStatus, type Entry, type Pay, type DeductItem } from "@taxflow/tax-core";
import { FILE_BYTES } from "../archive";
import { readDocument, sniff, ReadError } from "../read";
import { type Workspace, saveOriginal, todayKst } from "../store";
import { stageTableImport, MAX_DOCS, MAX_SHARED_DOCS } from "../upload";
import type { EvidenceContext } from "./evidence";
import { columnMappingSchema, mappingDigest, formatFingerprint, rawMappedTotal, mapTable, parseNameFor, type ColumnMapping,type TableRead } from "./import-mapping";
export { columnMappingSchema } from "./import-mapping";
const parserVersion="taxflow-import-map-1";
const signing=randomBytes(32);
const hash=(value:string|Buffer)=>createHash("sha256").update(value).digest("hex");
const sign=(value:string)=>createHmac("sha256",signing).update(value).digest("hex");
const text=(value:unknown)=>String(value??"");
const ttl=10*60_000;
const tokenSchema=z.object({fileHash:z.string(),mappingHash:z.string(),name:z.string(),revision:z.string(),scope:z.string(),
  expiresAt:z.number().int(),parserVersion:z.literal(parserVersion),day:z.string(),projection:z.string()});
type Token=z.infer<typeof tokenSchema>;
function makeToken(value:Token) {
  const content=Buffer.from(JSON.stringify(value)).toString("base64url");
  return content+"."+sign(content);
}
function parseToken(token:string):Token|null {
  if(token.length>4096)return null;
  const [content,mac,...rest]=token.split(".");
  if(!content||!mac||rest.length||!/^[0-9a-f]{64}$/.test(mac))return null;
  if(!timingSafeEqual(Buffer.from(mac,"hex"),Buffer.from(sign(content),"hex")))return null;
  try{return tokenSchema.parse(JSON.parse(Buffer.from(content,"base64url").toString("utf8")));}catch{return null;}
}
type ImportFile={name:string;buffer:Buffer;mapping?:ColumnMapping;token?:string};
async function multipart(request:FastifyRequest,ctx:EvidenceContext):Promise<ImportFile> {
  let name="",buffer:Buffer|undefined,mapping:ColumnMapping|undefined,token:string|undefined;
  for await(const part of request.parts({limits:{fileSize:FILE_BYTES+1,files:2,fields:4,fieldSize:8192}})) {
    if(part.type==="field") {
      if(part.fieldname==="mapping") {
        if(part.valueTruncated||typeof part.value!=="string"||mapping!==undefined)ctx.fail("열 매핑 형식이 맞지 않아요.");
        try{mapping=columnMappingSchema.parse(JSON.parse(part.value));}catch{ctx.fail("열 매핑을 다시 선택해 주세요.");}
      } else if(part.fieldname==="token") {
        if(typeof part.value!=="string"||part.valueTruncated||token!==undefined)ctx.fail("가져오기 승인 번호가 맞지 않아요.");
        token=part.value;
      }
      continue;
    }
    if(part.fieldname!=="file"||buffer){part.file.resume();ctx.fail("가져올 표를 하나만 골라 주세요.");}
    name=part.filename.normalize("NFC").replace(/[\\/\u0000-\u001f]/g," ").slice(0,160);
    buffer=await part.toBuffer();
    if(part.file.truncated||buffer.length>FILE_BYTES)ctx.fail("파일 하나는 25MB까지 올릴 수 있어요.",413);
  }
  if(!name||!buffer||request.raw.complete===false||request.raw.aborted)ctx.fail("파일 전송이 끝나지 않았어요. 원본을 다시 골라 주세요.");
  return {name,buffer,mapping,token};
}
async function readTable(file:ImportFile,owner:string,ctx:EvidenceContext) {
  try {
    const read=await readDocument(file.buffer,file.name,{owner});
    if(read.kind!=="table")ctx.fail("여기서는 CSV·TSV·엑셀 표만 미리 볼 수 있어요. 사진/PDF는 기존 자료 등록으로 올려 주세요.");
    return read;
  }catch(error) {
    if(error instanceof ReadError)ctx.fail(error.message);
    throw error;
  }
}
function sum(values:number[]) {
  let n=0;for(const v of values){if(!Number.isSafeInteger(v)||!Number.isSafeInteger(n+v))return null;n+=v;}return n;
}
function totals(ws:Workspace) {
  if(ws.mode==="business"){
    const rows=ws.business.entries.filter(r=>r.date.startsWith(String(ws.business.period.year)));
    return {rows:rows.length,held:rows.filter(r=>r.check).length,
      sales:sum(rows.filter(r=>r.direction==="sale"&&!r.check).map(r=>r.total)),
      purchase:sum(rows.filter(r=>r.direction==="purchase"&&!r.check&&r.use==="business").map(r=>r.total))};
  }
  const items=ws.personal.items.filter(i=>i.date.startsWith(String(ws.personal.year)));
  const pays=ws.personal.pays.filter(i=>i.date.startsWith(String(ws.personal.year)));
  return {rows:items.length+pays.length,held:[...items,...pays].filter(r=>r.check).length,
    income:sum(pays.filter(p=>!p.check).map(p=>p.gross)),spending:sum(items.filter(i=>itemStatus(i,ws.personal).ok).map(i=>i.amount))};
}
function parserSummary(ws:Workspace,read:TableRead,file:ImportFile) {
  const mapped=file.mapping?mapTable(read,file.mapping):read;
  const tables=mapped.sheets.map((s,i)=>({name:mapped.names[i],table:parseTable(s,(file.mapping?parseNameFor(file.mapping):file.name)+" "+mapped.names[i],ws.mode==="business"?ws.business.profile.bizNo:"")}));
  return tables.map(({name,table})=>({name,readable:!!table,rows:table?.rows.length??0,skipped:table?.skipped??null,held:table?.rows.filter(r=>r.check).length??null,
    voided:table?.voided??null,purchases:table?sum(table.rows.filter(r=>r.direction==="purchase").map(r=>r.total)):null,
    sales:table?sum(table.rows.filter(r=>r.direction==="sale").map(r=>r.total)):null,
    deposits:table?.deposits??null,issue:table?.issue??null,unsure:table?.unsure??null}));
}
function projection(ws:Workspace,file:ImportFile,read:TableRead,limit:number) {
  const before=totals(ws),draft=structuredClone(ws);
  const doc=stageTableImport(draft,{name:file.name,size:file.buffer.length,sha256:hash(file.buffer),ext:sniff(file.buffer,file.name)},read,
    "preview-"+randomUUID(),file.mapping,limit);
  return {before,after:totals(draft),periodBefore:viewedPeriod(ws),periodAfter:viewedPeriod(draft),
    result:{status:doc.status,message:doc.message,entries:doc.entryCount,duplicates:doc.duplicateCount},
    sheets:parserSummary(ws,read,file),rawTotals:file.mapping?rawMappedTotal(read,file.mapping):null,
    mappingHash:mappingDigest(file.mapping),formatFingerprint:file.mapping?formatFingerprint(read,file.mapping):null};
}
function previousMappings(ws:Workspace,read:TableRead) {
  const found=new Map<string,{mapping:ColumnMapping;fingerprint:string;previousName:string}>();
  if(!ws.mode)return [];
  for(const raw of ws[ws.mode].docs){
    const doc=raw as typeof raw&{importMapping?:ColumnMapping;importMappingHash?:string;importFormatFingerprint?:string};
    if(!doc.importMapping||!doc.importFormatFingerprint||found.size>=20)continue;
    const parsed=columnMappingSchema.safeParse(doc.importMapping);
    if(!parsed.success||mappingDigest(parsed.data)!==doc.importMappingHash||formatFingerprint(read,parsed.data)!==doc.importFormatFingerprint)continue;
    if(!found.has(doc.importMappingHash))found.set(doc.importMappingHash,{mapping:parsed.data,fingerprint:doc.importFormatFingerprint,previousName:doc.name});
  }
  return [...found.values()];
}
function samples(read:TableRead,mapping?:ColumnMapping) {
  return read.sheets.map((rows,index)=>{
    const width=rows.reduce((n,r)=>Math.max(n,r.length),0),at=index===mapping?.sheet?mapping.headerRow:0;
    // Show a bounded portion of the authorized uploaded original, not unrelated workspace data.
    return {index,name:read.names[index],rows:rows.length,columns:width,startRow:at,
      sample:rows.slice(at,at+10).map(row=>row.slice(0,64).map(v=>text(v).slice(0,180))),
      labels:(rows[at]??[]).map(v=>text(v).slice(0,120))};
  });
}
export function registerImportRoutes(app:FastifyInstance,ctx:EvidenceContext) {
  app.post("/api/imports/preview",async(request,reply)=>{
    reply.header("Cache-Control","no-store");
    const ws=await ctx.read(request,reply),revision=ctx.revision(ws);
    const file=await multipart(request,ctx),visitor=ctx.visitor(request,reply);
    const read=await readTable(file,(visitor??"local")+"/import-preview",ctx);
    const base={revision,fileHash:hash(file.buffer),mappingHash:mappingDigest(file.mapping),parserVersion,
      sourceWindow:{selected:file.mapping?.sheet??null,sheets:read.names},samples:samples(read,file.mapping),previousMappings:previousMappings(ws,read)};
    if(ws.mode&&ws[ws.mode].docs.some(doc=>doc.sha256===base.fileHash))return {...base,canApply:false,error:"이미 있는 원본이에요. 기존 자료에서 확인하거나 필요한 경우 먼저 정리해 주세요."};
    try {
      const result=projection(ws,file,read,visitor?MAX_SHARED_DOCS:MAX_DOCS),expiresAt=Date.now()+ttl;
      return {...base,canApply:true,expiresAt,projection:result,token:makeToken({fileHash:base.fileHash,mappingHash:base.mappingHash,
        name:file.name,revision,scope:sign(visitor??"local"),expiresAt,parserVersion,day:todayKst(),projection:hash(JSON.stringify(result))})};
    } catch(error) {return {...base,canApply:false,error:error instanceof Error?error.message:"이 표는 지금 반영할 수 없어요."};}
  });
  app.post("/api/imports/apply",async(request,reply)=>{
    const file=await multipart(request,ctx),visitor=ctx.visitor(request,reply);
    const token=file.token?parseToken(file.token):null;
    if(!token||token.expiresAt<Date.now()||token.day!==todayKst()||token.scope!==sign(visitor??"local")||
        token.fileHash!==hash(file.buffer)||token.mappingHash!==mappingDigest(file.mapping)||token.name!==file.name)
      ctx.fail("파일이나 매핑 또는 미리보기 시간이 달라졌어요. 다시 검사해 주세요.",409);
    const ws=await ctx.read(request,reply);
    const currentDoc=ws.mode&&ws[ws.mode].docs.find(doc=>doc.sha256===token.fileHash&&
      ((doc as typeof doc&{importMappingHash?:string}).importMappingHash??mappingDigest())===token.mappingHash);
    if(currentDoc)return ctx.write(request,reply,ctx.revision(ws),()=>{}); // idempotent duplicate: no second write or original
    if(ctx.revision(ws)!==token.revision)ctx.fail("미리보기 이후 장부가 바뀌었어요. 다시 검사해 주세요.",409);
    const read=await readTable(file,(visitor??"local")+"/import-apply",ctx);
    return ctx.write(request,reply,token.revision,async locked=>{
      const result=projection(locked,file,read,visitor?MAX_SHARED_DOCS:MAX_DOCS);
      if(hash(JSON.stringify(result))!==token.projection)ctx.fail("미리보기와 계산 결과가 달라요. 다시 검사해 주세요.",409);
      const doc=stageTableImport(locked,{name:file.name,size:file.buffer.length,sha256:token.fileHash,ext:sniff(file.buffer,file.name)},
        read,randomUUID(),file.mapping,visitor?MAX_SHARED_DOCS:MAX_DOCS);
      await saveOriginal(visitor,doc.id,file.buffer);
    });
  });
}
