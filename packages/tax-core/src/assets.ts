import type { Book, Entry } from "./model";
import { inYear } from "./ledger";

/** 법인세법 시행규칙 별표 4: 정률법 내용연수 5년의 상각률 */
const RATE = 451;
/** 소득세법 시행령 제67조④: 거래단위별 100만원 이하는 산 해에 전액 비용 */
const SMALL = 1_000_000;
/** 땅은 상각하지 않고 건물은 20년·40년이라 5년 표를 쓸 수 없다. */
const PROPERTY = /건물|토지|상가|오피스텔|분양|부동산/;

export interface Depreciation {
  /** 올해 비용 */
  used: number;
  /** 다음 해로 넘어가는 금액 */
  left: number;
  /** 계산에서 뺀 부동산 */
  property: number;
}

/** 장비 하나의 해당 연도 상각비와 남은 금액 (소득세법 시행령 제62·67·71조). bought는 사업에 쓰기 시작한 날이다. */
export function assetCost(cost: number, bought: string, year: number, opening = false): { used: number; left: number } {
  const from = Number(bought.slice(0, 4));
  if (year < from) return { used: 0, left: 0 };
  const sign = Math.sign(cost), price = Math.abs(cost);
  if (price <= SMALL && !opening) return { used: year === from ? cost : 0, left: 0 };
  let left = price, used = 0;
  for (let at = from; at <= year; at += 1) {
    // 산 달부터 센다. 한 달이 안 되어도 한 달이다.
    const months = at === from ? 13 - Number(bought.slice(5, 7)) : 12;
    used = Math.floor(Math.floor(left * RATE / 1000) * months / 12);
    // 남은 금액이 취득가액의 5% 이하로 내려가는 해에 마저 넣는다.
    if ((left - used) * 20 <= price) used = left;
    left -= used;
  }
  return { used: sign * used || 0, left: sign * left || 0 };
}

export function depreciation(book: Book, year: number, costOf: (entry: Entry) => number): Depreciation {
  const total = { used: 0, left: 0, property: 0 };
  // 개업하면서 산 것은 100만원 이하여도 나눠 넣는다 (제67조④2). 개업한 달까지 산 것을 그렇게 본다.
  const opened = book.profile.openDate.slice(0, 7);
  for (const entry of book.entries) {
    if (entry.account !== "asset" || entry.direction !== "purchase" || entry.use !== "business") continue;
    const bought = Number(entry.date.slice(0, 4));
    if (!inYear(entry, bought) || bought > year) continue;
    const cost = costOf(entry);
    if (PROPERTY.test(entry.merchant)) {
      if (bought === year) total.property += cost;
      continue;
    }
    // 개업 전에 산 것은 사업에 쓴 달, 곧 개업한 달부터 센다 (제62조① 후단).
    const early = !!opened && entry.date.slice(0, 7) <= opened;
    const { used, left } = assetCost(cost, early ? book.profile.openDate : entry.date, year, early);
    total.used += used;
    total.left += left;
  }
  return total;
}
