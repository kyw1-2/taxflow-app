import type { Evidence } from "./model";
import type { DeductCategory, DeductItem, PayMethod } from "./personal";
import { merchantKey } from "./parse";
import { approvalKey, sameCard } from "./table";

/** 개별 영수증의 원본 식별값. 날짜가 읽히지 않았으면 null로 남긴다. */
export interface ReceiptProof {
  docId: string;
  date: string | null;
  amount: number;
  category: DeductCategory;
  name: string;
  pay: PayMethod | null;
  evidence: Evidence;
  merchantNo?: string;
  approvalNo?: string;
  cardNo?: string;
}
export const RECEIPT_OVERLAP_CHECK = "같은 날짜·상호·금액의 영수증이 있지만 결제 식별자가 부족하거나 달라요. 같은 영수증인지 별도 거래인지 확인해 주세요.";
const nameKey=(value: string)=>{
  const key=merchantKey(value);
  return /^(이름없음|상호없음|미확인|알수없음)$/.test(key) ? "" : key;
};
const numberKey=(value?: string)=>(value ?? "").replace(/\D/g,"");
const authKey=(value?: string)=>value ? approvalKey(value) : "";

/** 원본 자체는 이미 보관한다. 대조용 기록에는 완전한 카드번호를 복제하지 않는다. */
export function receiptCardIdentity(raw?: string): string | undefined {
  const card=(raw ?? "").replace(/[^\d*xX●•＊]/g,"").replace(/\D/g,"*");
  if (!card || !/\d/.test(card)) return;
  if (card.length >= 12) return card.slice(0,6) + "*".repeat(card.length-10) + card.slice(-4);
  // 짧은 카드 끝 번호 표기는 끝 네 자리만 남긴다.
  return card.length > 4 ? "*".repeat(card.length-4)+card.slice(-4) : card;
}

type ReceiptBase=Pick<ReceiptProof,"date"|"amount"|"category"|"name"|"merchantNo"|"pay">;
const baseKeys=(proof: ReceiptBase)=>{
  if (!proof.date) return [];
  const prefix=[proof.date,proof.amount,proof.category];
  const name=nameKey(proof.name), no=numberKey(proof.merchantNo);
  return [name ? JSON.stringify([...prefix,"name",name]) : "", no.length===10 ? JSON.stringify([...prefix,"id",no]) : ""].filter(Boolean);
};

/** likely: 서로 어긋나는 것이 없다. 번호가 안 적힌 영수증을 두 번 찍은 경우로 보고 전처럼 한 건으로 센다. */
type Relation="same"|"likely"|"maybe"|"distinct"|"other";
function relation(a:ReceiptProof,b:ReceiptProof):Relation {
  const keys=baseKeys(a);
  if (!baseKeys(b).some(key=>keys.includes(key))) return "other";
  const an=numberKey(a.merchantNo),bn=numberKey(b.merchantNo);
  const x=authKey(a.approvalNo),y=authKey(b.approvalNo);
  if (x && y && x!==y) return "distinct";
  if (!sameCard(a.cardNo,b.cardNo)) return "distinct";
  // 서로 다른 명시 결제수단/사업자는 일반적으로 별건이다. 같은 승인번호까지 겹치면 잘못 읽었을 가능성도 있으므로 보류.
  const conflict=(an && bn && an!==bn) || (a.pay && b.pay && a.pay!==b.pay);
  if (conflict) return x && x===y ? "maybe" : "distinct";
  return x && x===y && x.length>=6 && a.evidence===b.evidence && a.pay===b.pay ? "same" : "likely";
}

const canMatch=(item:DeductItem)=>item.source==="receipt" && item.cardBaseAmount===undefined && !item.purchases &&
  (!item.check || item.check===RECEIPT_OVERLAP_CHECK);

function legacyBase(item:DeductItem):ReceiptBase|undefined {
  if (item.dateMissing || item.docIds.every(id=>item.receiptProofs?.some(proof=>proof.docId===id))) return;
  return {date:item.date,amount:item.amount,category:item.category,name:item.name,pay:item.pay};
}
function legacyPossible(proof:ReceiptProof,item:DeductItem) {
  const base=legacyBase(item);
  return base && (!base.pay || !proof.pay || base.pay===proof.pay) && baseKeys(base).some(key=>baseKeys(proof).includes(key));
}

export function receiptMatch(items:DeductItem[],proof:ReceiptProof): {twin?:DeductItem; ambiguous:boolean} {
  const exact:DeductItem[]=[], likely:DeductItem[]=[], possible:DeductItem[]=[];
  for (const item of items) {
    if (!canMatch(item)) continue;
    const comparisons=(item.receiptProofs ?? []).map(old=>relation(old,proof));
    if (comparisons.includes("same")) exact.push(item);
    else if (comparisons.includes("distinct")) continue;
    else if (comparisons.includes("maybe")) possible.push(item);
    else if (comparisons.includes("likely") || legacyPossible(proof,item)) likely.push(item);
  }
  // 번호가 없는 사본이 서로 다른 결제 여러 건에 맞으면 어느 쪽인지 묻는다.
  if (exact.length===1) return {twin:exact[0],ambiguous:false};
  if (!exact.length && likely.length===1 && !possible.length) return {twin:likely[0],ambiguous:false};
  return {ambiguous:exact.length+likely.length+possible.length>0};
}

/** 자료 삭제 후 보류를 재평가한다. 원본이 없어졌다면 기존 사용자가 고른 값은 건드리지 않고 중복 보류만 푼다. */
export function reconcileReceiptReviews(items:DeductItem[]) {
  const pending=items.filter(item=>item.check===RECEIPT_OVERLAP_CHECK && item.receiptProofs?.length);
  if (!pending.length) return;
  const index=new Map<string,Set<DeductItem>>();
  const put=(key:string,item:DeductItem)=>{
    const group=index.get(key) ?? new Set<DeductItem>();
    group.add(item); index.set(key,group);
  };
  for (const item of items) if (canMatch(item)) {
    for (const proof of item.receiptProofs ?? []) for (const key of baseKeys(proof)) put(key,item);
    const old=legacyBase(item);
    if (old) for (const key of baseKeys(old)) put(key,item);
  }
  for (const item of pending) {
    let overlaps=false;
    for(const proof of item.receiptProofs ?? []) {
      const candidates=new Set(baseKeys(proof).flatMap(key=>[...(index.get(key) ?? [])]));
      candidates.delete(item);
      for (const candidate of candidates) {
        if ((candidate.receiptProofs ?? []).some(other=>["same","likely","maybe"].includes(relation(other,proof))) || legacyPossible(proof,candidate)) {
          overlaps=true;break;
        }
      }
      if (overlaps) break;
    }
    if (!overlaps) delete item.check;
  }
}
