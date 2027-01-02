import type {FastifyInstance} from "fastify";
import {z} from "zod";
import {extractDocument,parseDate,parseWon,type Doc} from "@taxflow/tax-core";
import {type ReadResult,type LineLocation,readDocument,ReadError,PasswordError,ocrName} from "../read";
import {readVerifiedOriginal,optionalPreview} from "../transfer";
import type {Workspace} from "../store";
import type {EvidenceContext} from "./evidence";
import {TAX_OCR_GLOSSARY} from "./ocr-labels";
const compact=(s:string)=>s.normalize("NFKC").replace(/\s/g,"");
const maskExcerpt=(s:string)=>s.replace(/\b\d{6}-\d{7}\b/g,"******-*******").replace(/\b\d{4}[-\s]\d{4,6}[-\s]\d{4,6}(?:[-\s]\d{4})?\b/g,"****-****-****-****").slice(0,280);
type Location={page?:number;line?:number;sheet?:string;cell?:string;row?:number;column?:number;bounds?:LineLocation["bounds"];excerpt:string};
type EvidenceField={label:string;original:string;candidateCurrent?:string;locations:Location[];matchCount:number;status:"candidate"|"ambiguous"|"unknown";confidence:"미측정";parserVersion:string};
const parserVersion="taxflow-evidence-location-1";
function hits(value:string,raw:string) {
  if(!value.trim()||value==="미확인"||!raw.trim())return false;
  const date=parseDate(value);
  // Candidate matching only, never feed these guesses into the calculation.
  if(date&&/^\d{4}[-./]/.test(value))return raw.includes(value)||raw.split(/\s+/).some(word=>parseDate(word)===date);
  const amount=parseWon(value);
  if(amount!==null){
    const tokens=raw.match(/(?:^|[^0-9,])([+−△▲-]?\d{1,3}(?:,\d{3})+|[+−△▲-]?\d+)(?=원|\s|$|[^0-9,.])/g)??[];
    return parseWon(raw)===amount||tokens.some(token=>parseWon(token.replace(/^[^\d+−△▲-]+/,""))===amount);
  }
  const clean=compact(value);return clean.length>=2&&compact(raw).includes(clean);
}
const safeValue=(value:string)=>maskExcerpt(value);
function columnLabel(column:number) {
  let value=column+1,out="";while(value>0){value--;out=String.fromCharCode(65+value%26)+out;value=Math.floor(value/26);}return out;
}
const maxLocations=12;
export function locateEvidence(read:ReadResult,fields:readonly {label:string;value:string;candidateCurrent?:string}[]):EvidenceField[] {
  const result:EvidenceField[]=fields.slice(0,40).map(f=>({label:safeValue(f.label),original:safeValue(f.value),
    candidateCurrent:f.candidateCurrent===undefined?undefined:safeValue(f.candidateCurrent),locations:[],matchCount:0,status:"unknown",confidence:"미측정",parserVersion}));
  function add(raw:string,location:Omit<Location,"excerpt">) {
    for(let i=0;i<result.length;i++)if(hits(fields[i]!.value,raw)){
      const f=result[i]!;f.matchCount++;
      if(f.locations.length<maxLocations)f.locations.push({...location,excerpt:maskExcerpt(raw)});
    }
  }
  if(read.kind==="pages") {
    read.pages.forEach((page,p)=>page.forEach((line,l)=>{
      const bounds=read.lineLocations?.[p]?.[l]?.bounds;
      add(line,{page:p+1,line:l+1,...(bounds?{bounds}:{})});
    }));
  } else {
    read.sheets.forEach((sheet,s)=>{
      const origin=read.sheetOrigins?.[s];
      sheet.forEach((row,r)=>row.forEach((cell,c)=>{
        const raw=String(cell??"");if(!raw)return;
        add(raw,{sheet:read.names[s],row:r+1,column:c+1,...(origin?{cell:columnLabel(origin.column+c)+(origin.row+r+1)}:{})});
      }));
    });
  }
  for(const field of result)field.status=field.matchCount===0?"unknown":field.matchCount===1?"candidate":"ambiguous";
  return result;
}
function evidenceFields(ws:Workspace,doc:Doc,read:ReadResult) {
  const fields=doc.fields.map(f=>({...f,candidateCurrent:undefined as string|undefined}));
  // A source with no saved extraction fields can still be inspected as a fresh proposal.
  // The stored document remains unchanged.
  if(!fields.length&&read.kind==="pages"){
    const extracted=extractDocument(read.pages);
    if(extracted.date)fields.push({label:"추출 날짜 (새 후보)",value:extracted.date,candidateCurrent:undefined});
    if(extracted.merchant)fields.push({label:"추출 거래처 (새 후보)",value:extracted.merchant,candidateCurrent:undefined});
    if(Number.isSafeInteger(extracted.total)&&extracted.total)fields.push({label:"추출 합계 (새 후보)",value:String(extracted.total),candidateCurrent:undefined});
  }
  // Only attach a current amount/date when this source points to exactly one ledger row.
  const rows=ws.mode==="business"?ws.business.entries:[...ws.personal.items,...ws.personal.pays];
  const linked=rows.filter(row=>row.docIds.includes(doc.id));
  if(linked.length===1) {
    const row=linked[0]!;
    for(const f of fields) {
      if(/날짜|일자|귀속일/.test(f.label))f.candidateCurrent=row.date;
      else if(/공급가액/.test(f.label)&&"supply" in row)f.candidateCurrent=String(row.supply);
      else if(/부가세|부가가치세|^세액$/.test(f.label)&&"vat" in row)f.candidateCurrent=String(row.vat);
      else if(/합계|금액|총액/.test(f.label)&&!/세액|공급|세금|세액공제/.test(f.label)) {
        if("total" in row)f.candidateCurrent=String(row.total);
        else if("amount" in row)f.candidateCurrent=String(row.amount);
      }
    }
  }
  return fields;
}
export function registerOcrRoutes(app:FastifyInstance,ctx:EvidenceContext) {
  app.get("/api/ocr/glossary",(_request,reply)=>{
    reply.header("Cache-Control","no-store");
    return {terms:TAX_OCR_GLOSSARY,version:parserVersion,policy:"공개 세무 라벨만 사용하고 개인 이름·주민번호·가맹점·금액은 학습 어휘에 넣지 않아요."};
  });
  app.get("/api/ocr/:docId",async(request,reply)=>{
    reply.header("Cache-Control","no-store");
    const params=z.object({docId:z.string().regex(/^[\w-]{1,80}$/)}).safeParse(request.params);
    if(!params.success)ctx.fail("원본 번호가 맞지 않아요.");
    let doc:Doc|undefined;
    const pin=await ctx.pin(request,reply,ws=>{
      if(!ws.mode)ctx.fail("장부를 선택해 주세요.",409);
      doc=ws[ws.mode].docs.find(d=>d.id===params.data.docId);
      if(!doc)ctx.fail("원본을 찾지 못했어요.",404);
      return doc.previewId?[doc.id,doc.previewId]:[doc.id];
    });
    try{
      const visitor=ctx.visitor(request,reply),source=await readVerifiedOriginal(visitor,doc!,true);
      let read:ReadResult,derived=false;
      try {read=await readDocument(source,doc!.name,{owner:(visitor??"local")+"/ocr-evidence"});}
      catch(error){
        if(!(error instanceof PasswordError)||!doc!.previewId)throw error;
        const preview=await optionalPreview(visitor,doc!);if(!preview)throw error;
        read=await readDocument(preview,doc!.name,{owner:(visitor??"local")+"/ocr-evidence"});derived=true;
      }
      return {revision:ctx.revision(pin.workspace),docId:doc!.id,name:doc!.name,sha256:doc!.sha256,
        sourceKind:read.kind==="table"?"표 원본":derived?"원본에서 생성한 미리보기":"원본 다시 읽기",engine:read.kind==="table"?"Spreadsheet parser":ocrName,
        fields:locateEvidence(read,evidenceFields(pin.workspace,doc!,read)),
        coverage:{pages:read.kind==="pages"?read.pages.length:null,sheets:read.kind==="table"?read.names:null},
        glossary:TAX_OCR_GLOSSARY,notice:"일치하는 문자열의 위치 후보입니다. 인식 신뢰도는 미측정이며 법적 금액이나 실제 거래를 확정하지 않아요."};
    } catch(error){if(error instanceof ReadError)ctx.fail(error.message,422);throw error;}
    finally{await pin.release();}
  });
}
