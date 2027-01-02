import type { Evidence } from "./model";
import type { DeductCategory, DeductItem, PayMethod } from "./personal";
import { merchantKey } from "./parse";
import { approvalKey, sameCard } from "./table";
import { evidenceFingerprint } from "./evidence-fingerprint";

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
  (!item.check || item.check===RECEIPT_OVERLAP_CHECK || item.check===RECEIPT_CARD_CHECK);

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

/** 카드 사용표와 개별 영수증은 서로 다른 원본이다. 자동으로 원본을 지우지 않는다. */
export const RECEIPT_CARD_CHECK = "카드 사용표와 같은 결제로 보이는 영수증이 있어요. 원본과 계산된 사용액을 확인해 주세요.";
export const RECEIPT_CARD_COVERED = "확인된 카드 사용표의 같은 거래에 이미 들어 있어 한 번만 셈했어요. 영수증 원본은 보존했어요.";
export const BUSINESS_CARD_REASON = "카드 내역에 사업용으로 표시되어 개인 사용액에서 뺐어요.";

type CandidateRow={group:DeductItem;proof:ReceiptProof};
type CrossMatch={rows:CandidateRow[];fit:Fit};
const crossBase=(proof:ReceiptProof)=>baseKeys({...proof,category:"usage"});
const broadKey=(base:string)=>base+"/*";
const authBucket=(base:string,auth:string)=>base+"/"+JSON.stringify(auth);
// 날짜·가게와 충분한 길이의 승인번호가 모두 같으면 금액 오독도 대조한다.
const approvalKeys=(proof:ReceiptProof,auth:string)=>
  crossBase(auth.length<6 ? proof : {...proof,amount:0}).map(base=>authBucket(base,auth));
const proofFact=(proof:ReceiptProof)=>[proof.date,proof.amount,proof.category,nameKey(proof.name),numberKey(proof.merchantNo),
  proof.pay,proof.evidence,authKey(proof.approvalNo),receiptCardIdentity(proof.cardNo)];
/** 카드로 냈을 때 카드 사용액에도 함께 들어가는 별도 공제. 영수증의 공제는 살리고 카드 사용액만 표의 것 하나로 센다. */
const BOTH:DeductCategory[]=["medicalSelf","medicalFamily","glasses","postnatal","uniform"];
/** 영수증 자체가 카드 사용액으로 들어가는 분류 */
const SPENT:DeductCategory[]=["usage","culture","market","transit"];
type Fit="same"|"paid"|"apart"|"ask";
function fit(receipt:DeductItem,row:CandidateRow,agrees:boolean):Fit {
  const {group,proof}=row;
  const own=!SPENT.includes(receipt.category), spent=SPENT.includes(group.category);
  // 교육비, 기부금처럼 카드 사용액에 더하지 않는 영수증은 카드표의 사용액과 두 번 세지지 않는다.
  if (own && spent && !BOTH.includes(receipt.category)) return "apart";
  const settled=agrees && group.cardBaseAmount!==undefined && !group.amountEdited && !group.cardReviewed && !group.cardClassEdited &&
    !group.check && !!group.keep===!!receipt.keep && (!proof.pay || !receipt.pay || proof.pay===receipt.pay) &&
    proof.date?.slice(0,4)===receipt.date.slice(0,4);
  if (!settled) return "ask";
  if (group.category===receipt.category) return "same";
  if (group.category==="none" && group.reason===BUSINESS_CARD_REASON && !own) return "same";
  return own && group.category==="usage" ? "paid" : "ask";
}
const MAX_CANDIDATES=128;

/**
 * 같은 실제 카드 결제는 계산에서 한 번만 반영한다. 범위를 확정할 수 없는
 * 영수증/표는 사용자 확인 전까지 보류하고, 어느 원본도 없애지 않는다.
 */
export function reconcileReceiptCards(items:DeductItem[]) {
  for (const item of items) {
    if (item.receiptCardCovered) delete item.receiptCardCovered;
    if (item.receiptCardPaid) delete item.receiptCardPaid;
    if (item.receiptCardReviewKey) delete item.receiptCardReviewKey;
    if (item.check===RECEIPT_CARD_CHECK) delete item.check;
    if (!item.receiptProofs?.some(p=>p.evidence==="card")) delete item.receiptCardApprovedKey;
  }
  const receipts=items.filter(item=>item.source==="receipt" && item.cardBaseAmount===undefined && item.receiptProofs?.some(p=>p.evidence==="card"));
  if (!receipts.length) return;
  const index=new Map<string,CandidateRow[]>();
  function put(key:string,row:CandidateRow) {
    const bucket=index.get(key);
    if (bucket) bucket.push(row); else index.set(key,[row]);
  }
  for (const group of items) for (const row of group.purchases ?? []) {
    if (!row || row.evidence!=="card" || row.direction!=="purchase" || !Number.isSafeInteger(row.total) ||
        row.total<=0 || typeof row.date!=="string" || typeof row.merchant!=="string") continue;
    const proof:ReceiptProof={docId:"",date:row.date,amount:row.total,category:group.category,name:row.merchant,pay:group.pay,
      evidence:row.evidence,merchantNo:row.merchantNo,approvalNo:row.approvalNo,cardNo:receiptCardIdentity(row.cardNo)};
    const candidate={group,proof};
    const auth=authKey(proof.approvalNo);
    for (const base of crossBase(proof)) put(broadKey(base),candidate);
    for (const key of approvalKeys(proof,auth)) put(key,candidate);
  }

  const matches=new Map<DeductItem,CrossMatch>();
  const competing=new Map<CandidateRow,Set<DeductItem>>();
  for (const receipt of receipts) {
    if (receipt.check) continue;
    const seen=new Map<CandidateRow,boolean>();
    let overflow=false;
    for (const proof of receipt.receiptProofs ?? []) {
      if (proof.evidence!=="card" || !proof.date) continue;
      const auth=authKey(proof.approvalNo);
      const keys=auth ? [...approvalKeys(proof,auth),...approvalKeys(proof,"")] : crossBase(proof).map(broadKey);
      const found=new Set<CandidateRow>();
      for (const key of keys) {
        const bucket=index.get(key) ?? [];
        // 파일이 지나치게 모호하면 전체 후보를 무한히 만들어 계산하지 않는다.
        if (bucket.length>MAX_CANDIDATES) {overflow=true;break;}
        for (const candidate of bucket) found.add(candidate);
      }
      if (overflow || found.size>MAX_CANDIDATES) {overflow=true;break;}
      for (const candidate of found) {
        if (proof.amount!==candidate.proof.amount) {
          if (sameCard(proof.cardNo,candidate.proof.cardNo)) seen.set(candidate,false);
          continue;
        }
        // 분류가 달라도 같은 결제일 수 있다. 먼저 결제 자체의 근거만 대조한다.
        const match=relation({...proof,category:"usage"},{...candidate.proof,category:"usage"});
        if (match==="distinct" || match==="other") continue;
        seen.set(candidate,(seen.get(candidate) ?? true) && match!=="maybe");
      }
      if (seen.size>MAX_CANDIDATES) {overflow=true;break;}
    }
    if (!seen.size && !overflow) {delete receipt.receiptCardApprovedKey;continue;}
    const judged=[...seen].map(([row,agrees])=>({row,fit:fit(receipt,row,agrees)})).filter(one=>one.fit!=="apart");
    if (!judged.length && !overflow) {delete receipt.receiptCardApprovedKey;continue;}
    const rows=judged.map(one=>one.row), fits=new Set(judged.map(one=>one.fit));
    // 사용자가 금액이나 분류를 고친 영수증은 원본과 같은 결제인지 단정하지 않는다.
    const untouched=receipt.docIds.every(id=>receipt.receiptProofs?.some(proof=>proof.docId===id)) &&
      (receipt.receiptProofs ?? []).some(p=>p.amount===receipt.amount && p.date===receipt.date);
    const verdict:Fit=!overflow && untouched && fits.size===1 ? [...fits][0]! : "ask";
    // 원본 ID를 넣지 않아 ZIP에서 번호를 다시 매겨도 같은 확인을 유지한다. 거래·범위가 달라지면 다시 확인한다.
    const key=overflow ? undefined : evidenceFingerprint(JSON.stringify([
      [receipt.amount,receipt.date,receipt.category,receipt.pay,nameKey(receipt.name),!!receipt.keep],
      (receipt.receiptProofs ?? []).map(p=>JSON.stringify(proofFact(p))).sort(),
      rows.map(({group,proof})=>JSON.stringify([proofFact(proof),group.cardBaseAmount,group.cardComputedAmount,
        group.amount,!!group.amountEdited,!!group.cardReviewed,!!group.cardClassEdited,!!group.keep,group.check ?? ""])).sort(),
    ]));
    receipt.receiptCardReviewKey=key;
    if (key && key===receipt.receiptCardApprovedKey) continue;
    if (receipt.receiptCardApprovedKey !== key) delete receipt.receiptCardApprovedKey;
    matches.set(receipt,{rows,fit:verdict});
    for (const row of rows) {
      const group=competing.get(row) ?? new Set<DeductItem>();
      group.add(receipt);competing.set(row,group);
    }
  }
  for (const [item,match] of matches) {
    const alone=match.rows.every(row=>competing.get(row)?.size===1);
    if (alone && match.fit==="same") item.receiptCardCovered=true;
    else if (alone && match.fit==="paid") item.receiptCardPaid=true;
    else item.check=RECEIPT_CARD_CHECK;
  }
}
