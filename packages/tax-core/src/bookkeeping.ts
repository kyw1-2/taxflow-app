import type { Book } from "./model";
import { expenseRate, standardRate } from "./expense-rates";
import { inYear } from "./ledger";

/** 규모와 상관없이 복식부기를 써야 하는 전문직 (소득세법 시행령 제208조⑤ 단서, 제147조의2, 부가가치세법 시행령 제109조②7) */
export const PROFESSION = /변호사|심판변론인|변리사|법무사|회계사|세무사|경영지도|기술지도|감정평가|손해사정|통관|관세사|기술사|건축사|도선사|측량|노무사|의원|치과|한의|병원|약국|약사|수의|동물병원|(?:^|업|서비스|의료)의사업$/;
/** 시행령 제208조⑤2의 가·나·다목. 한 사업자가 여러 업종이면 가장 높은 기준과 낮은 기준을 함께 본다. */
const LIMITS: [number, RegExp][] = [
  [300_000_000, /도매|소매|통신판매|전자상거래|농업|임업|어업|축산|재배|광업|부동산매매/],
  [150_000_000, /제조|숙박|음식|커피|카페|주점|건설|공사|운수|운송|택배|화물|창고|정보통신|소프트웨어|프로그램|출판|방송|금융|보험|상품중개|폐기물|목욕|욕탕|(?:전기|가스|증기|공기조절)공급업/],
  [75_000_000, /부동산(?!매매|개발)|임대|전문서비스|과학|기술서비스|엔지니어링|사업시설|사업지원|교육|학원|보건|복지|예술|스포츠|여가|협회|단체|수리|미용|세탁|개인서비스|서비스/],
];
const NAMES: Record<number, string> = { 300_000_000: "3억원", 150_000_000: "1억5천만원", 75_000_000: "7,500만원" };
/** 같은 업종 묶음의 성실신고확인 기준 (시행령 제133조①). 별표 3의3의 사업서비스업은 5억원이다. */
const CERTIFIED: Record<number, [number, string]> = { 300_000_000: [1_500_000_000, "15억원"], 150_000_000: [750_000_000, "7억5천만원"], 75_000_000: [500_000_000, "5억원"] };

const trade = ({ profile }: Book) => (profile.bizType + profile.bizItem).replace(/\s/g, "");
function limitsOf(text: string) {
  // 시행령 제122조①·제208조⑤2: 단일 종목이 대분류의 예외인 경우.
  if (/^(?:건설업?|부동산업?)?비주거용건물(?:건설|개발및공급)업?$/.test(text)) return [300_000_000];
  if (/^(?:건설업?|부동산업?)?주거용건물개발및공급업?$|^(?:도매및소매업?|도소매업?|도매업?)?상품중개업?$/.test(text)) return [150_000_000];
  return LIMITS.filter(([, words]) => words.test(text)).map(([limit]) => limit);
}
const salesRows = (book: Book, year: number) => book.entries.filter(e => e.direction === "sale" && inYear(e, year));
const salesOf = (book: Book, year: number) => salesRows(book, year).reduce((n, e) => n + (book.profile.taxpayer === "general" ? e.supply : e.total), 0);

/** 그해 매출이 커서 세무사의 성실신고확인서를 함께 내는 사업자인지. 확인서를 내면 기한이 6월 30일이다 (소득세법 제70조의2). */
export function certifiedDuty(book: Book, year: number): { sure: boolean; note: string } | null {
  const text = trade(book), limits = PROFESSION.test(text) ? [75_000_000] : limitsOf(text);
  if (!limits.length) return null;
  const top = CERTIFIED[Math.max(...limits)]!, low = CERTIFIED[Math.min(...limits)]!, now = salesOf(book, year);
  if (now < low[0]) return null;
  const sure = now >= top[0];
  return { sure, note: `${year}년 매출이 ${(sure ? top : low)[1]} 이상이${sure ? "라" : "면 업종에 따라"} 세무사가 확인한 성실신고확인서를 함께 내야 해요. ` +
    `그러면 ${year + 1}년 6월 말까지 신고하고, 안 내면 가산세가 붙어요. 확인 비용의 60%는 120만원까지 세금에서 빼 줘요. 이 공제는 여기에 넣지 않았어요.` };
}

export interface BookkeepingDuty { kind: "double" | "maybe" | "simple"; note: string }

/** 장부를 복식부기로 써야 하는지. 의무자가 간편장부로 신고하면 신고하지 않은 것으로 본다 (소득세법 제70조④). */
export function bookkeepingDuty(book: Book, year: number): BookkeepingDuty {
  const { profile } = book, text = trade(book);
  const danger = "간편장부로 내면 신고하지 않은 것으로 봐서 가산세가 붙어요.";
  if (PROFESSION.test(text)) return { kind: "double", note: `매출과 상관없이 복식부기로 신고해야 하는 전문직이에요. ${danger} 여기 금액은 세무사에게 맡길 때 참고하세요.` };
  const limits = limitsOf(text);
  if (!limits.length) return { kind: "simple", note: "" };
  const top = Math.max(...limits), low = Math.min(...limits);
  const last = salesOf(book, year - 1), now = salesOf(book, year);
  // 그해 새로 연 가게는 간편장부 대상이다(제208조⑤1).
  if (!profile.openDate.startsWith(`${year}-`) && !(profile.openDate > `${year}-12-31`)) {
    if (last >= top) return { kind: "double", note: `${year - 1}년 매출이 ${NAMES[top]} 이상이라 ${year}년은 복식부기로 신고해야 해요. ${danger} 여기 금액은 세무사에게 맡길 때 참고하세요.` };
    // 지난해 자료가 없거나 몇 달치뿐이면 올해 매출로 단정하지 않고 확인만 권한다.
    const months = profile.openDate.startsWith(`${year - 1}-`) ? 13 - Number(profile.openDate.slice(5, 7)) : 12;
    const partial = new Set(salesRows(book, year - 1).map(e => e.date.slice(5, 7))).size < months;
    if (last >= low || (partial && now >= low)) return { kind: "maybe", note: `${year - 1}년 매출이 ${NAMES[low]} 이상이었다면 복식부기로 신고해야 해요. ${danger}` };
  }
  return { kind: "simple", note: now >= top ? `${year}년 매출이 ${NAMES[top]} 이상이라 ${year + 1}년 장부부터는 복식부기로 써야 해요.` : "" };
}

/** 단순경비율로 신고할 수 있는 직전 연도 매출 (시행령 제143조④2) */
const SIMPLE: Record<number, [number, string]> = { 300_000_000: [60_000_000, "6천만원"], 150_000_000: [36_000_000, "3,600만원"], 75_000_000: [24_000_000, "2,400만원"] };

export interface SimpleRate {
  name: "단순경비율" | "기준경비율";
  code: string; base: number; over: number;
  /** 기준경비율로 신고할 때의 비율 */
  standard: number;
  /** 올해 열었거나 지난해 매출이 기준보다 적은 것을 장부에서 확인했는지 */
  sure: boolean;
  /** 직전 연도 매출 기준 */
  limit: string;
  /** 장부를 쓰지 않은 가산세가 붙는지. 새로 열었거나 지난해 매출이 4,800만원 미만이면 없다 (법 제81조의5, 시행령 제132조④). */
  penalty: boolean;
}

/** 영수증 대신 업종 비율로 비용을 빼는 단순경비율 신고를 할 수 있는지 (시행령 제143조④·⑦). 업종코드가 없으면 code가 비어 있다. */
export function simpleRateOffer(book: Book, year: number): SimpleRate | null {
  const text = trade(book), code = book.profile.industryCode.replace(/\D/g, ""), rate = expenseRate(code);
  if (!text || PROFESSION.test(text) || (code && !rate) || rate?.[0] === 0) return null;
  // 여러 업종이면 가장 낮은 기준으로 본다.
  const limits = limitsOf(text);
  // 940 인적용역은 직전 연도에만 제143조④2나, 당년에는 제208조⑤2다 적용.
  const personal = /^940\d{3}$/.test(code) && book.profile.taxpayer === "exempt";
  const limit = personal || !limits.length ? 75_000_000 : Math.min(...limits);
  const [cap, name] = SIMPLE[personal ? 150_000_000 : limit]!;
  if (salesOf(book, year) >= limit) return null;
  const fresh = book.profile.openDate.startsWith(`${year}-`), last = salesOf(book, year - 1);
  if (!fresh && last >= cap) return null;
  const months = book.profile.openDate.startsWith(`${year - 1}-`) ? 13 - Number(book.profile.openDate.slice(5, 7)) : 12;
  const full = new Set(salesRows(book, year - 1).map(e => e.date.slice(5, 7))).size >= months;
  return { name: "단순경비율", standard: 0, code, base: rate?.[0] ?? 0, over: rate?.[1] ?? 0, sure: fresh || full, limit: name, penalty: !fresh && last >= 48_000_000 };
}

/** 단순경비율로 뺄 비용. 4천만원을 넘는 부분은 초과율을 쓴다 (고시 제4조). */
export const simpleCost = ({ base, over }: SimpleRate, revenue: number) =>
  Math.floor((Math.min(revenue, 40_000_000) * Math.round(base * 10) + Math.max(0, revenue - 40_000_000) * Math.round(over * 10)) / 1000);

/** 매출이 커서 단순경비율은 못 쓰지만 복식부기 의무자는 아닐 때의 기준경비율 신고 (시행령 제143조③1). 복식부기 의무자가 경비율로 내면 무신고로 봐서 권하지 않는다. */
export function standardRateOffer(book: Book, year: number): SimpleRate | null {
  const code = book.profile.industryCode.replace(/\D/g, ""), rate = expenseRate(code), standard = standardRate(code);
  const duty = bookkeepingDuty(book, year).kind;
  if (!trade(book) || duty === "double" || (code && !standard) || simpleRateOffer(book, year)) return null;
  const fresh = book.profile.openDate.startsWith(`${year}-`), last = salesOf(book, year - 1);
  const months = book.profile.openDate.startsWith(`${year - 1}-`) ? 13 - Number(book.profile.openDate.slice(5, 7)) : 12;
  const full = new Set(salesRows(book, year - 1).map(e => e.date.slice(5, 7))).size >= months;
  // 지난해 매출을 다 모르면 가산세가 붙는 쪽으로 셈한다.
  return { name: "기준경비율", code, base: rate?.[0] ?? 0, over: rate?.[1] ?? 0, standard: standard ?? 0, sure: duty === "simple", limit: "", penalty: !fresh && (last >= 48_000_000 || !full) };
}

/** 기준경비율로 뺄 비용. 소득은 2027년까지 단순경비율 소득의 2.8배를 넘지 않게 할 수 있다 (시행령 제143조③1 단서, 시행규칙 제67조). major는 매입비용·임차료·급여다. */
export function standardCost(rate: SimpleRate, revenue: number, major: number, year: number): number {
  const own = Math.min(revenue, Math.max(0, major) + Math.floor(revenue * Math.round(rate.standard * 10) / 1000));
  return year > 2027 ? own : Math.max(own, revenue - Math.floor((revenue - simpleCost(rate, revenue)) * 28 / 10));
}
