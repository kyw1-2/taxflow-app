import type { DeductItem } from "./personal";
import { merchantKey } from "./parse";
import { approvalKey, type CardRecord } from "./table";

/** 확인되지 않은 중복을 실제 지출 또는 삭제로 확정하지 않는다. */
export const CARD_OVERLAP_CHECK = "카드표에 같은 거래로 보이는 자료가 겹쳐요. 카드·승인·원래 결제를 원본과 대조하고 실제 반영할 금액을 확인해 주세요.";
export const CARD_SOURCE_CHECK = "카드표 원본의 거래와 합계가 맞지 않아요. 원본을 다시 확인해 주세요.";

const numberKey = (raw?: string) => (raw ?? "").replace(/[^0-9]/g, "");
const cardKey = (raw?: string) => (raw ?? "").replace(/[^\d*xX●•＊]/g, "").replace(/\D/g, "*");
function approval(raw?: string) {
  return raw ? approvalKey(raw) : "";
}
type Occurrence = { item: DeductItem; row: CardRecord; doc: string; exact?: string; old: boolean; auth: string; tail: string; original: string };

function identity(row: CardRecord) {
  const normalized = merchantKey(row.merchant);
  const name = /^(이름없음|상호없음|미확인|알수없음)$/.test(normalized) ? "" : normalized;
  const no = numberKey(row.merchantNo);
  const card = cardKey(row.cardNo), tail = card.match(/\d{4}$/)?.[0] ?? "";
  const auth = approval(row.approvalNo), original = row.total < 0 ? approval(row.originalApprovalNo) : "";
  const merchant = no.length === 10 ? "id/" + no : name ? "name/" + name : "";
  const base = [row.date, row.total, row.direction];
  // 번호 하나가 우연히 같아도 합치지 않는다. 같은 마스킹과 가맹점 등 여러 근거를 요구한다.
  const strong = auth.length >= 6 && tail && card.length >= 8 && merchant;
  const exact = strong ? JSON.stringify([...base, merchant, card, auth, original]) : undefined;
  const labels = [...new Set([name && "name/" + name, no.length === 10 && "id/" + no])].filter((v): v is string => !!v);
  const broad = labels.map(label => JSON.stringify([...base, label]));
  // 카드나 승인번호가 다른 확실한 거래는 각각 남긴다. 마스킹/가맹점 식별 정보가 달라
  // 같은 승인으로 보이지만 정확히 같지 않은 경우에는 확인 전까지 합치지 않는다.
  const near = auth && tail ? [...labels,"card-and-approval"].map(label => JSON.stringify([...base,label,auth,tail])) : [];
  return { exact, broad, near, auth, tail, original };
}

/** 기존 백업에는 purchases만 있을 수 있다. 새 출처의 원래 합계를 따로 보존한다. */
export function validCardSource(item: Pick<DeductItem, "cardBaseAmount" | "purchases" | "docIds">): boolean {
  if (item.cardBaseAmount === undefined) return true;
  if (!Number.isSafeInteger(item.cardBaseAmount) || item.docIds.length !== 1 || !Array.isArray(item.purchases) || !item.purchases.length) return false;
  let sum = 0;
  for (const row of item.purchases) {
    if (!row || typeof row.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || typeof row.merchant !== "string" ||
        row.direction !== "purchase" || row.evidence !== "card" || !Number.isSafeInteger(row.total) || !row.total ||
        [row.cardNo,row.approvalNo,row.originalApprovalNo,row.merchantNo].some(v => v !== undefined && typeof v !== "string")) return false;
    sum += row.total;
    if (!Number.isSafeInteger(sum)) return false;
  }
  return sum === item.cardBaseAmount;
}

type Bucket = { docs: Set<string>; full: Set<string>; rows: Occurrence[] };
function into(index: Map<string,Bucket>, key: string, row: Occurrence) {
  let b = index.get(key);
  if (!b) { b = { docs: new Set(), full: new Set(), rows: [] }; index.set(key,b); }
  b.docs.add(row.doc);
  if (row.exact) b.full.add(row.exact);
  b.rows.push(row);
}

/**
 * 한 파일 안의 동일한 행도 각각 남긴다. 서로 다른 원본에서 같은 확인된 거래를
 * 발견하면 occurrence별로 한 번만 센다. 원본을 제거하면 남은 자료가 다시 담당한다.
 * 모든 파일·행 쌍을 만들거나 복제 장부의 수동 편집을 덮어쓰지 않는다.
 */
export function reconcilePersonalCards(items: DeductItem[]) {
  const exact = new Map<string, Map<string, Occurrence[]>>();
  const broad = new Map<string,Bucket>(), near = new Map<string,Bucket>();
  // 옛 묶음에는 마지막 거래일만 남아 있다. 그 뒤에 쓴 새 자료와는 겹칠 수 없다.
  const legacyGroups = new Map<string,string>();
  const legacy = (item: DeductItem) => { const key = groupKey(item), until = legacyGroups.get(key); if (!until || until < item.date) legacyGroups.set(key,item.date); };
  const groupKey = (item: DeductItem) => JSON.stringify([item.date.slice(0,4),item.category,item.pay]);
  const pending = new Set<DeductItem>();
  const totals = new Map<DeductItem,number>();
  const overlaps = new Map<DeductItem,number>();
  const invalid = new Set<DeductItem>();
  for (const item of items) {
    const old = item.cardBaseAmount === undefined;
    if (old && item.source !== "receipt") continue;
    if (old && (!Array.isArray(item.purchases) || !item.purchases.length)) {
      // 예전 그룹에 행이 없으면 어느 월이 포함됐는지 확인할 수 없다.
      if (/^카드 내역 \d+건$|^학원비 \d+건$/.test(item.name) && item.pay !== null) legacy(item);
      continue;
    }
    if (!old) {
      if (!validCardSource(item)) { invalid.add(item); continue; }
      if (item.check === CARD_OVERLAP_CHECK || item.check === CARD_SOURCE_CHECK) delete item.check;
      totals.set(item,item.cardBaseAmount!);
      overlaps.set(item,0);
      // 수동 확인 값은 같은 새 자료의 복사가 와도 자동 변경하지 않는다.
    }
    if (!item.docIds.length) continue;
    if (old && item.purchases && item.purchases.reduce((sum,row)=>sum+(typeof row?.total==="number"?row.total:0),0) !== item.amount)
      legacy(item);
    for (const row of item.purchases ?? []) {
      if (!row || typeof row.date !== "string" || typeof row.merchant !== "string" || row.evidence !== "card" || !Number.isSafeInteger(row.total) ||
          [row.cardNo,row.approvalNo,row.originalApprovalNo,row.merchantNo].some(v => v !== undefined && typeof v !== "string")) {
        if (old) legacy(item);
        continue;
      }
      const id = identity(row);
      const occurrence: Occurrence = {item,row,doc:item.docIds[0]!,exact:id.exact,old,auth:id.auth,tail:id.tail,original:id.original};
      for (const key of id.broad) into(broad,key,occurrence);
      for (const key of id.near) into(near,key,occurrence);
      // 옛 합계는 근거를 다시 올리지 않고 임의 수정하지 않는다.
      if (!id.exact || old) continue;
      let docs = exact.get(id.exact);
      if (!docs) { docs = new Map(); exact.set(id.exact,docs); }
      let occurrences = docs.get(occurrence.doc);
      if (!occurrences) { occurrences = []; docs.set(occurrence.doc,occurrences); }
      occurrences.push(occurrence);
    }
  }

  const hold = (o: Occurrence) => { if (!o.old) pending.add(o.item); };
  for (const b of broad.values()) {
    if (b.docs.size < 2) continue;
    // 누락값은 가능한 모든 값과 비교하되, 서로 다른 승인/카드 뒷번호가 확실하면 분리한다.
    const groups = new Map<string, Set<string>>(), oldGroups = new Map<string, Set<string>>();
    const keys = (o: Occurrence) => [...new Set([o.auth,""])].flatMap(a => [...new Set([o.tail,""])].map(t=>JSON.stringify([a,t])));
    for (const o of b.rows) for (const k of keys(o)) {
      let docs=groups.get(k);
      if (!docs) { docs=new Set(); groups.set(k,docs); }
      docs.add(o.doc);
      if (o.old) {
        let old=oldGroups.get(k);
        if (!old) { old=new Set(); oldGroups.set(k,old); }
        old.add(o.doc);
      }
    }
    // 명시된 승인/카드와 누락값이 모두 가능한 검색 키로 본다. 특정 값이 다른 완전한 행은 비교하지 않는다.
    for (const o of b.rows) {
      const k=JSON.stringify([o.auth,o.tail]);
      const possible=groups.get(k);
      const old=oldGroups.get(k);
      const another = (docs?: Set<string>) => !!docs && (docs.size > 1 || !docs.has(o.doc));
      if (another(old) || (!o.exact && another(possible))) hold(o);
    }
  }
  for (const b of near.values()) {
    if (b.docs.size < 2 || b.full.size < 2 && b.rows.every(o => o.exact)) continue;
    // 원승인 번호가 명확히 다른 취소는 별건이다. 어느 한쪽에서 빠졌거나 마스킹/상호 식별이 다르면 확인.
    const byOriginal=new Map<string,Occurrence[]>();
    for(const o of b.rows) {
      let group=byOriginal.get(o.original);
      if(!group) {group=[];byOriginal.set(o.original,group);}
      group.push(o);
    }
    if (byOriginal.has("") && byOriginal.size > 1) {
      for (const o of b.rows) hold(o);
    } else for(const group of byOriginal.values()) {
      if (new Set(group.map(o=>o.doc)).size > 1 &&
          (new Set(group.map(o=>o.exact)).size > 1 || group.some(o=>!o.exact))) for (const o of group) hold(o);
    }
  }
  for (const item of totals.keys()) {
    const until = legacyGroups.get(groupKey(item));
    if (until && item.purchases!.some(row => row.date <= until)) pending.add(item);
  }

  // 입력의 원본별 순서대로 occurrence를 배정한다. 한 원본의 반복 거래는 최대 개수만큼 남긴다.
  for (const docs of exact.values()) {
    if (docs.size < 2) continue;
    const slots: Occurrence[][] = [];
    for (const rows of docs.values()) rows.forEach((row,i)=>(slots[i] ??= []).push(row));
    for (const alternatives of slots) {
      if (alternatives.length < 2) continue;
      // 먼저 들어온 원본의 occurrence가 대표다. 나중 파일의 추가 사용액을 사용자가
      // 편집했다고 해서 이전 원본의 같은 거래까지 갑자기 누락시키지 않는다.
      const owner = alternatives[0]!;
      const key = (o: Occurrence) => JSON.stringify([o.item.category,o.item.pay,o.item.date.slice(0,4)]);
      const conflict = alternatives.some(o => key(o) !== key(owner));
      if (conflict) {
        // 분류가 상충하면 실제 반영할 합계를 사용자가 확인해야 한다. 직접 확인 금액은 유지.
        for (const o of alternatives) hold(o);
        continue;
      }
      for (const o of alternatives) {
        if (o === owner) continue;
        totals.set(o.item, totals.get(o.item)! - o.row.total);
        overlaps.set(o.item,overlaps.get(o.item)! + 1);
      }
    }
  }
  for (const [item,total] of totals) {
    item.cardDuplicates = overlaps.get(item) || undefined;
    const uncertain = pending.has(item);
    if (!Number.isSafeInteger(total)) { invalid.add(item); continue; }
    item.cardComputedAmount = total;
    item.cardUncertain = uncertain || undefined;
    const reviewed = !!item.cardReviewed && item.cardApprovedBase === total && !!item.cardApprovedUncertain === uncertain;
    // 수동 편집은 그대로 보존한다. 다만 원본 삭제/추가로 담당 범위가 바뀌면 이전 확인을 신뢰하지 않는다.
    if (!item.amountEdited) item.amount = uncertain ? item.cardBaseAmount! : total;
    if ((uncertain || item.amountEdited) && !reviewed) item.check ??= CARD_OVERLAP_CHECK;
  }
  for (const item of invalid) item.check ??= CARD_SOURCE_CHECK;
}
