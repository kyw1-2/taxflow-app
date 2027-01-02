import {type Doc,type PersonalBook,reconcilePersonalCards,reconcileReceiptReviews,reconcileReceiptCards,
  REFUND_CHECK,RECEIPT_CARD_COVERED,needsCheck,SALES_INCLUDED} from "@taxflow/tax-core";
type ReviewDoc=Doc & {rowIds?:string[];summary?:string;issue?:string};

/** Pure derived document states; never reads or writes the workspace file. */
export function refreshDocumentReview(docs: ReviewDoc[], rows: {docIds:string[];check?:string}[]) {
    const checks = new Map<string, string[]>(), included = new Map<string, number>();
    for (const row of rows) {
      if (row.check === SALES_INCLUDED) for (const id of row.docIds) included.set(id, (included.get(id) ?? 0) + 1);
      if (!needsCheck(row)) continue;
      for (const id of row.docIds) {
        if (!checks.has(id)) checks.set(id, []);
        checks.get(id)!.push(row.check!);
      }
    }
    for (const doc of docs) {
      if (!doc.summary) continue;
      const pending = checks.get(doc.id) ?? [];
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
  refreshDocumentReview(personal.docs,items);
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
