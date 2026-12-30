import { SALES_INCLUDED, type Entry } from "@taxflow/tax-core";

// 월 합계가 실제로 계산에 남아 있는 경우만 홈택스에 포함됐다고 표시한다.
export function homeCashMonths(rows: Entry[]) {
  return new Set(rows.filter(e => e.direction === "sale" && !e.check && !e.separateSale && e.use !== "personal" &&
    e.sales?.source === "홈택스" && e.sales.month && e.evidence === "cash_receipt").map(e => e.date.slice(0,7)));
}

export function inHomeCash(e: Entry, months: Set<string>) {
  return e.check === SALES_INCLUDED && e.evidence === "cash_receipt" && e.sales?.source !== "홈택스" && months.has(e.date.slice(0,7));
}
