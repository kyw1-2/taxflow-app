import type { Book, Entry, Period } from "./model";
import { inPeriod } from "./ledger";
import { afterClosing } from "./model";

/** 과세유흥장소. 음식점업이지만 공제율은 2/102다. */
const CLUBS = new Set(["552201", "552202", "552203", "552204", "552206"]);
const FOOD = /음식|한식|일식|중식|분식|치킨|커피|카페|제과점|주점|식당/;
const FACTORY = /제조/;
const OTHER = /도매|소매|서비스|임대|건설|운수|숙박|농업|축산|어업/;
const LODGING = /숙박|호텔|모텔|여관|민박|펜션/;

export interface Deemed {
  /** 100분의 몇이 아니라 (100+up)분의 up */
  up: number;
  /** 한도를 매기기 전의 매입가액 */
  amount: number;
  /** 과세표준 × 한도율 */
  limit: number;
  percent: number;
  credit: number;
  base: number;
  invoices: Entry[];
  slips: Entry[];
}

const trade = (book: Book) => {
  const { industryCode, bizItem } = book.profile;
  // '숙박 및 음식점업'은 음식점도 쓰는 표준산업분류 이름이다.
  const bizType = book.profile.bizType.replace(/\s/g, "").replace("숙박및음식점업", LODGING.test(bizItem) ? "숙박" : "음식점업");
  const code = industryCode.replace(/\D/g, "");
  const text = `${bizType}/${bizItem}`;
  // 농산물을 그대로 되파는 매출이 섞이면 원재료만 골라낼 수 없다.
  if (OTHER.test(bizType) || (FOOD.test(text) && FACTORY.test(bizType))) return null;
  if (CLUBS.has(code) || /유흥주점/.test(text) || [bizType, bizItem].some(name => name.replace(/\s/g, "") === "과세유흥장소")) return "club";
  if (code) return code >= "552100" && code <= "553999" ? "food" : code >= "150000" && code <= "389999" ? "factory" : null;
  return FOOD.test(text) ? "food" : FACTORY.test(text) ? "factory" : null;
};

/** 면세로 산 원재료. 계산서와 부가세가 0원으로 찍힌 카드·현금영수증만 증명서류가 된다 (시행령 제84조⑤). */
export const exemptGoods = (book: Book, period: Period) => book.entries.filter(entry => inPeriod(entry, period) && !afterClosing(entry, book)
  && entry.direction === "purchase" && entry.use === "business" && entry.account === "goods"
  && (entry.evidence === "invoice" || (["card", "cash_receipt"].includes(entry.evidence) && entry.vat === 0 && !entry.vatMissing)));

/** 의제매입세액 (부가가치세법 제42조, 시행령 제84조). 업종이 분명하고 면세 매출이 없을 때만 셈한다. */
export function deemedInput(book: Book, period: Period, base: number, exemptSales: boolean): Deemed | null {
  if (book.profile.taxpayer !== "general" || base <= 0 || exemptSales) return null;
  const kind = trade(book);
  const goods = exemptGoods(book, period);
  const amount = goods.reduce((n, entry) => n + entry.supply, 0);
  if (!kind || amount <= 0) return null;
  const { year } = period;
  const small = base <= 200_000_000;
  // 9/109는 2028년까지(법률 제22149호), 높은 한도율은 2027년까지다.
  const up = kind === "food" ? (small && year <= 2028 ? 9 : 8)
    : kind === "factory" ? (/과자점|도정|제분|떡방앗간/.test(book.profile.bizItem) ? 6 : 4) : 2;
  const percent = year > 2027 ? (small ? 50 : 40)
    : kind === "factory" ? (small ? 65 : 55)
      : base <= 100_000_000 ? 75 : small ? 70 : 60;
  const limit = Math.floor(base * percent / 100);
  return { up, amount, limit, percent, base, credit: Math.floor(Math.min(limit, amount) * up / (100 + up)),
    invoices: goods.filter(entry => entry.evidence === "invoice"), slips: goods.filter(entry => entry.evidence !== "invoice") };
}
