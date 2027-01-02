import { createHash } from "node:crypto";
import { z } from "zod";
import { parseWon, currencyHeader, type Cell } from "@taxflow/tax-core";
import type { ReadResult } from "../read";
export type TableRead=Extract<ReadResult,{kind:"table"}>;
const col=z.number().int().min(0).max(511);
export const columnMappingSchema=z.object({
  version:z.literal(1),kind:z.enum(["purchase","sale","bank"]),sheet:z.number().int().min(0).max(99),
  headerRow:z.number().int().min(0).max(49999),date:col,merchant:col,
  total:col.optional(),deposit:col.optional(),withdrawal:col.optional(),
  supply:col.optional(),vat:col.optional(),approval:col.optional(),originalApproval:col.optional(),card:col.optional(),merchantNo:col.optional(),status:col.optional(),
  currency:col.optional(),unit:z.literal("KRW"),
}).superRefine((m,ctx)=>{
  if(m.kind==="bank"?(m.deposit===undefined||m.withdrawal===undefined||m.total!==undefined):(m.total===undefined||m.deposit!==undefined||m.withdrawal!==undefined))
    ctx.addIssue({code:"custom",message:"거래금액 또는 입금·출금 열을 선택해 주세요."});
  const fields=[m.date,m.merchant,m.total,m.deposit,m.withdrawal,m.supply,m.vat,m.approval,m.originalApproval,m.card,m.merchantNo,m.status,m.currency].filter(x=>x!==undefined);
  if(new Set(fields).size!==fields.length)ctx.addIssue({code:"custom",message:"서로 다른 원본 열을 선택해 주세요."});
});
export type ColumnMapping=z.infer<typeof columnMappingSchema>;
export const mappingDigest=(mapping?:ColumnMapping|null)=>createHash("sha256").update(JSON.stringify(mapping?columnMappingSchema.parse(mapping):null)).digest("hex");
/** Fingerprint of the selected source sheet/header, not user transactions.
 * A matching layout is a mapping suggestion only, never authorization or account identity. */
export function formatFingerprint(read:TableRead,mapping:ColumnMapping):string|null {
  const m=columnMappingSchema.parse(mapping),header=read.sheets[m.sheet]?.[m.headerRow],name=read.names[m.sheet];
  if(!header||name===undefined)return null;
  const schema=header.map(cell=>String(cell??"").normalize("NFC").trim());
  return createHash("sha256").update(JSON.stringify([m.kind,m.sheet,m.headerRow,name,schema])).digest("hex");
}
export const parseNameFor=(mapping:ColumnMapping)=>mapping.kind==="bank"?"통장 거래내역":mapping.kind==="sale"?"카드매출내역":"카드이용내역";
const units=/(천원|만원|백만원|포인트|외화|현지통화|달러|미화|유로|엔화|USD|EUR|JPY|CNY|GBP|HKD|TWD|CAD|AUD|\$|€|¥)/i;
const text=(value:Cell)=>String(value??"");
export function mapTable(read:TableRead,mapping:ColumnMapping):TableRead {
  const m=columnMappingSchema.parse(mapping),sheet=read.sheets[m.sheet],header=sheet?.[m.headerRow];
  if(!sheet||!header)throw new Error("선택한 시트나 머리글 행이 없어요.");
  const picked:Array<[number,string]>=m.kind==="bank"?[[m.date,"거래일자"],[m.merchant,"적요"],[m.deposit!,"입금"],[m.withdrawal!,"출금"]]
    :[[m.date,m.kind==="sale"?"매출일자":"이용일자"],[m.merchant,"가맹점명"],[m.total!,m.kind==="sale"?"매출금액":"이용금액"]];
  const more:[number|undefined,string][]=[[m.supply,"공급가액"],[m.vat,"부가세"],[m.approval,"승인번호"],[m.originalApproval,"원승인번호"],[m.card,"카드번호"],[m.merchantNo,"가맹점사업자번호"],[m.status,"거래구분"],[m.currency,"통화"]];
  for(const [i,label] of more)if(i!==undefined)picked.push([i,label]);
  if(picked.some(([i])=>i>=header.length))throw new Error("선택한 열이 머리글에 없어요.");
  const amountColumns=[m.total,m.deposit,m.withdrawal,m.supply,m.vat].filter((v):v is number=>v!==undefined);
  if(amountColumns.some(i=>units.test(text(header[i]))))throw new Error("외화·천원·포인트 표시는 원화 금액으로 임의 변환할 수 없어요.");
  if(sheet.slice(0,m.headerRow).some(row=>row.some(cell=>/(?:단위|통화)\s*[:：]?\s*(?:천원|만원|백만원|달러|USD|EUR|JPY|외화)/i.test(text(cell)))))
    throw new Error("원본 안내의 금액 단위가 원이 아니거나 불명확해요. 원화 자료를 사용해 주세요.");
  if(m.currency===undefined&&header.some(cell=>currencyHeader.test(text(cell).replace(/\s/g,""))))
    throw new Error("원본에 통화 열이 있어요. 통화 열도 매핑해 주세요.");
  // Use the same original cell values; the new header is an interpretation only.
  // Keep unrecognized cells, memo/subtotal markers and existing currency labels outside mapped columns.
  const originals=Array.from({length:header.length},(_,i)=>i).filter(i=>!picked.some(([p])=>p===i));
  const rows:Cell[][]=[[...picked.map(([_,label])=>label),...originals.map(i=>"원본열"+(i+1))]];
  for(const row of sheet.slice(m.headerRow+1))rows.push([...picked.map(([i])=>row[i]??""),...originals.map(i=>row[i]??"")]);
  return {kind:"table",sheets:[rows],names:[parseNameFor(m)]};
}
export function rawMappedTotal(read:TableRead,mapping:ColumnMapping) {
  const m=columnMappingSchema.parse(mapping),rows=read.sheets[m.sheet]?.slice(m.headerRow+1)??[];
  const cols=m.kind==="bank"?[m.deposit!,m.withdrawal!]:[m.total!];
  const sums=cols.map(col=>{
    let sum=0,invalid=0,empty=0;
    for(const row of rows) {
      if(text(row[col]).trim()===""){empty++;continue;}
      const value=parseWon(row[col]);
      if(value===null||!Number.isSafeInteger(value)||!Number.isSafeInteger(sum+value)){invalid++;continue;}
      sum+=value;
    }
    return {column:col,total:invalid?null:sum,invalid,empty};
  });
  return {rows:rows.length,sums,meaning:"선택 원본 열의 숫자 합계입니다. 소계·취소·중복 행이 포함될 수 있어 신고 합계가 아닙니다."};
}
