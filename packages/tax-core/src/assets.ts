import type { Book, Entry } from "./model";
import { inYear } from "./ledger";
import { parseDate } from "./parse";

/** 법인세법 시행규칙 별표 4: 정률법 내용연수 5년의 상각률 */
const RATE = 451;
/** 소득세법 시행령 제67조④: 거래단위별 100만원 이하는 산 해에 전액 비용 */
const SMALL = 1_000_000;
/** 땅은 상각하지 않고 건물은 20년·40년이라 5년 표를 쓸 수 없다. */
const PROPERTY = /건물|토지|상가|오피스텔|분양|부동산/;

export interface Depreciation {
  /** 올해 비용 */
  used: number;
  /** 미상각잔액. 폐업연도에는 처분·개인전용 등의 확인 대상 */
  left: number;
  /** 계산에서 뺀 부동산 */
  property: number;
  /** 폐업일 이후의 취득 날짜가 적힌 자산(원본 확인 전 상각 제외) */
  afterClose: number;
}

/** 해당 연도 사업사용기간(양끝 포함). 시행령 §62① 후단: 월수는 역에 따라, 1월 미만은 1월. */
const usedMonths = (from: string, to: string) => from > to ? 0 :
  Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + (to.slice(8, 10) >= from.slice(8, 10) ? 1 : 0);

/** 장비 하나의 해당 연도 상각비와 남은 금액 (소득세법 시행령 제62·67·71조). bought는 사업에 쓰기 시작한 날이다.
 * 폐업일까지 최대 사용했다고 가정한 계산 한도다. 별도 처분일·실제 사용 이력과 신고한 상각비를 자동 추정하지 않는다. */
export function assetCost(cost: number, bought: string, year: number, opening = false, closedOn?: string): { used: number; left: number } {
  const from = Number(bought.slice(0, 4));
  const closed = closedOn && parseDate(closedOn) === closedOn ? closedOn : undefined;
  const closedYear = closed ? Number(closed.slice(0, 4)) : Infinity;
  if (year < from || (closed && bought > closed)) return { used: 0, left: 0 };
  const sign = Math.sign(cost), price = Math.abs(cost);
  if (price <= SMALL && !opening) return { used: year === from ? cost : 0, left: 0 };
  let left = price, used = 0;
  const through = Math.min(year, closedYear);
  for (let at = from; at <= through; at += 1) {
    if (!left) { used = 0; break; }
    const start = at === from ? bought : `${at}-01-01`;
    const end = at === closedYear ? closed! : `${at}-12-31`;
    const months = usedMonths(start, end);
    used = Math.floor(Math.floor(left * RATE / 1000) * months / 12);
    // 남은 금액이 취득가액의 5% 이하로 내려가는 해에 마저 넣는다.
    if (months > 0 && (left - used) * 20 <= price) used = left;
    left -= used;
  }
  return { used: year > through ? 0 : sign * used || 0, left: sign * left || 0 };
}

export function depreciation(book: Book, year: number, costOf: (entry: Entry) => number, onCost?: (e:Entry, major:null) => void): Depreciation {
  const total = { used: 0, left: 0, property: 0, afterClose: 0 };
  const closed = book.profile.closeDate && parseDate(book.profile.closeDate) === book.profile.closeDate ? book.profile.closeDate : undefined;
  // 개업하면서 산 것은 100만원 이하여도 나눠 넣는다 (제67조④2). 개업한 달까지 산 것을 그렇게 본다.
  const opened = book.profile.openDate.slice(0, 7);
  for (const entry of book.entries) {
    if (entry.account !== "asset" || entry.direction !== "purchase" || entry.use !== "business") continue;
    const bought = Number(entry.date.slice(0, 4));
    if (!inYear(entry, bought) || bought > year) continue;
    if (closed && entry.date > closed) {
      if (bought === year) total.afterClose++;
      continue;
    }
    if (closed && Number(closed.slice(0, 4)) < year) continue;
    const cost = costOf(entry);
    if (PROPERTY.test(entry.merchant)) {
      if (bought === year) total.property += cost;
      continue;
    }
    // 개업 전에 산 것은 사업에 쓴 달, 곧 개업한 달부터 센다 (제62조① 후단).
    const early = !!opened && entry.date.slice(0, 7) <= opened;
    const { used, left } = assetCost(cost, early ? book.profile.openDate : entry.date, year, early, closed);
    if (used) onCost?.(entry,null);
    total.used += used;
    total.left += left;
  }
  return total;
}
