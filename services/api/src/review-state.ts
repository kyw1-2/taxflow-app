import {type Doc,type PersonalBook,type Entry,won,reconcilePersonalCards,reconcileReceiptReviews,reconcileReceiptCards,
  REFUND_CHECK,RECEIPT_CARD_COVERED,needsCheck,SALES_INCLUDED} from "@taxflow/tax-core";
type ReviewDoc=Doc & {rowIds?:string[];removed?:number[];summary?:string;issue?:string};

/** Pure derived document states; never reads or writes the workspace file. */
type ReviewRow = {docIds:string[];check?:string};
export function refreshDocumentReview(docs: ReviewDoc[], rows: Entry[]) {
  refreshReviews(docs, rows, true);
}

function refreshReviews(docs: ReviewDoc[], rows: (ReviewRow | Entry)[], business: boolean) {
    const singles = new Map<string, Entry>();
    const checks = new Map<string, string[]>(), included = new Map<string, number>();
    for (const row of rows) {
      if (business && "direction" in row) for (const id of row.docIds) singles.set(id, row);
      if (row.check === SALES_INCLUDED) for (const id of row.docIds) included.set(id, (included.get(id) ?? 0) + 1);
      if (!needsCheck(row)) continue;
      for (const id of row.docIds) {
        if (!checks.has(id)) checks.set(id, []);
        checks.get(id)!.push(row.check!);
      }
    }
    for (const doc of docs) {
      if (doc.status === "failed") continue;
      const pending = checks.get(doc.id) ?? [];
      if (business && doc.type !== "table" && doc.removed?.length && !singles.has(doc.id) && !doc.issue) {
        doc.status = "done"; doc.message = "연결된 거래를 삭제했어요."; continue;
      }
      if (!doc.summary) {
        // 단건 영수증에는 표의 summary가 없다. 원본에서 읽은 fields는 보존한다.
        if (!business || doc.type === "table") continue;
        const entry = singles.get(doc.id);
        if (!entry) continue;
        doc.status = pending.length || doc.issue ? "check" : "done";
        doc.message = doc.issue || pending[0] || entry.check || (doc.duplicateCount ? "이미 있는 거래라 원본만 연결했어요." : `${entry.merchant} ${won(entry.total)}`);
        continue;
      }
      doc.status = pending.length || doc.issue ? "check" : "done";
      const same = included.get(doc.id);
      doc.message = [doc.summary, doc.issue, same ? `다른 매출 자료와 겹친 ${same}건은 한 번만 셈했어요` : "",
        pending.length ? `확인 전 ${pending.length}건을 계산에서 제외했어요` : "",
        ...new Set(pending)].filter(Boolean).join(" · ");
    }
}

export function refreshPersonalReview(personal:PersonalBook) {
  const items=personal.items;
  for(const item of items)if(item.check===REFUND_CHECK)delete item.check;
  reconcilePersonalCards(items);
  reconcileReceiptReviews(items);
  reconcileReceiptCards(items);
  refreshReviews(personal.docs,items,false);
  const covered=new Set(personal.items.filter(item=>item.receiptCardCovered).flatMap(item=>item.docIds));
  for (const doc of personal.docs as ReviewDoc[]) if (covered.has(doc.id) && doc.summary) doc.message += " · "+RECEIPT_CARD_COVERED;
  const counts = new Map<string, number>();
  const cardDocs = new Set<string>();
  for (const item of personal.items) if (item.cardBaseAmount !== undefined) {
    for (const id of item.docIds) {
      cardDocs.add(id);
      counts.set(id,(counts.get(id) ?? 0) + (item.cardDuplicates ?? 0));
    }
  }
  for (const doc of personal.docs as ReviewDoc[]) if (cardDocs.has(doc.id) || doc.rowIds && doc.summary) {
    doc.duplicateCount = counts.get(doc.id) ?? 0;
    if (doc.duplicateCount) doc.message += ` · 다른 원본의 카드 거래 ${doc.duplicateCount}건과 겹쳐요(직접 확인한 금액은 그대로)`;
  }
}
