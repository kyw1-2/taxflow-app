import { type Book, type Entry, type Period, periodRange } from "./model";
import { parseDate, won } from "./parse";
import { vatStatus } from "./tax";

export const GIFT_SOURCE = {
  name: "국세청 서면-2024-부가-4931 (2026.11.04.)",
  url: "https://taxlaw.nts.go.kr/qt/USEQTA002P.do?ntstDcmId=200000000000024175",
};
export const RENTAL_CASE = {
  name: "서울행정법원 2024구합53918 (2025.06.27.)",
  url: "https://taxlaw.nts.go.kr/pd/USEPDA002P.do?ntstDcmId=200000000000017767",
};

// 회신일은 시행일이 아니다. 시행령 제28조④ 표의 사용일·증여일을 기준으로 한다.
// 적용 구간은 대조한 판본의 범위이며 법률 자체의 일몰을 뜻하지 않는다.
export function giftDecision(book: Book, entry: Entry) {
  const gift = entry.gift;
  if (!gift) return null;
  const hold = (why: string) => ({ supply: 0, vat: 0, revenue: 0, why, incomeReview: why });
  if (parseDate(gift.date) !== gift.date || parseDate(entry.date) !== entry.date || gift.date < entry.date)
    return hold("취득일과 실제 사용·증여일을 대조하세요.");
  if (gift.date < "2026-04-01" || gift.date > "2026-12-31") return hold("해당 공급일의 법령 판본을 확인하세요.");
  if (entry.direction !== "purchase" || entry.account !== "goods" || entry.use !== "business" || entry.check || entry.vat <= 0 ||
      book.profile.taxpayer !== "general" || !vatStatus(entry, book).ok || !gift.deducted) return hold("과세사업용 재고의 당초 매입세액 공제 사실을 확인하세요.");
  if (gift.kind === "rental" && !gift.ownRisk)
    return hold("렌탈 가입 사은품을 본인 책임·계산으로 구입해 무상 지급했는지, 렌탈료에 포함됐는지 확인하세요.");
  if (!gift.ordinary || !["customer", "private", "rental"].includes(gift.kind))
    return hold("주된 거래에 포함된 대가, 견본품·재난물품·마일리지, 감가상각자산 등 예외를 확인하세요.");
  if (!gift.basis.trim() || !Number.isSafeInteger(gift.market) || gift.market <= 0)
    return hold("부가세를 제외한 시가와 비교 거래 근거를 확인하세요.");
  const revenue = gift.date >= "2026-07-01" && Number.isSafeInteger(gift.incomeValue) && gift.incomeValue > 0 ? gift.incomeValue : 0;
  return {
    supply: gift.market, vat: Math.floor(gift.market / 10), revenue,
    why: `당초 매입공제 유지 · ${gift.date} 기타 과세표준 ${won(gift.market)} × 10%`,
    incomeReview: !revenue ? "소득세법 제25조② 적용 판본과 소비·지급 당시 가액 확인 전 수입 산입 보류" :
      gift.kind !== "private" ? "고객 증여 관련 광고선전비·기업업무추진비 구분 및 비용 조정 검토" : "",
  };
}

export function giftAdjustment(book: Book, period: Period) {
  const result = { supply: 0, vat: 0, count: 0, review: [] as string[] };
  const { start, end } = periodRange(period);
  for (const entry of book.entries) {
    if (!entry.gift || entry.gift.date < start || entry.gift.date > end) continue;
    const decision = giftDecision(book, entry)!;
    if (!decision.supply) result.review.push(`${entry.merchant} · ${decision.why}`);
    else {
      result.supply += decision.supply;
      result.vat += decision.vat;
      result.count++;
    }
  }
  return result;
}

export function giftIncome(book: Book, year: number) {
  const result = { revenue: 0, review: [] as string[] };
  for (const entry of book.entries) {
    if (!entry.gift?.date.startsWith(`${year}-`)) continue;
    const decision = giftDecision(book, entry)!;
    result.revenue += decision.revenue;
    if (decision.incomeReview) result.review.push(`${entry.merchant} · ${decision.incomeReview}`);
    if (!entry.date.startsWith(`${year}-`)) result.review.push(`${entry.merchant} · 전기 이월재고의 원가와 중복 비용 검토`);
  }
  return result;
}
