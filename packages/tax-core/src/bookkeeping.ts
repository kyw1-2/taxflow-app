import type { Book } from "./model";
import { inYear } from "./ledger";

/** 규모와 상관없이 복식부기를 써야 하는 전문직 (소득세법 시행령 제208조⑤ 단서, 제147조의2, 부가가치세법 시행령 제109조②7) */
const PROFESSION = /변호사|변리사|법무사|회계사|세무사|경영지도|기술지도|감정평가|손해사정|통관|관세사|기술사|건축사|도선사|측량|노무사|의원|치과|한의|병원|약국|약사|수의|동물병원/;
/** 시행령 제208조⑤2의 가·나·다목. 한 사업자가 여러 업종이면 가장 높은 기준과 낮은 기준을 함께 본다. */
const LIMITS: [number, RegExp][] = [
  [300_000_000, /도매|소매|통신판매|전자상거래|농업|임업|어업|축산|재배|광업|부동산매매/],
  [150_000_000, /제조|숙박|음식|커피|카페|주점|건설|공사|운수|운송|택배|화물|창고|정보통신|소프트웨어|프로그램|출판|방송|금융|보험|상품중개|폐기물|목욕|욕탕/],
  [75_000_000, /부동산(?!매매|개발)|임대|전문서비스|과학|기술서비스|엔지니어링|사업시설|사업지원|교육|학원|보건|복지|예술|스포츠|여가|협회|단체|수리|미용|세탁|개인서비스|서비스/],
];
const NAMES: Record<number, string> = { 300_000_000: "3억원", 150_000_000: "1억5천만원", 75_000_000: "7,500만원" };

export interface BookkeepingDuty { kind: "double" | "maybe" | "simple"; note: string }

/** 장부를 복식부기로 써야 하는지. 의무자가 간편장부로 신고하면 신고하지 않은 것으로 본다 (소득세법 제70조④). */
export function bookkeepingDuty(book: Book, year: number): BookkeepingDuty {
  const { profile } = book, text = (profile.bizType + profile.bizItem).replace(/\s/g, "");
  const danger = "간편장부로 내면 신고하지 않은 것으로 봐서 가산세가 붙어요.";
  if (PROFESSION.test(text)) return { kind: "double", note: `매출과 상관없이 복식부기로 신고해야 하는 전문직이에요. ${danger} 여기 금액은 세무사에게 맡길 때 참고하세요.` };
  const limits = LIMITS.filter(([, words]) => words.test(text)).map(([limit]) => limit);
  if (!limits.length) return { kind: "simple", note: "" };
  const top = Math.max(...limits), low = Math.min(...limits);
  const rows = (of: number) => book.entries.filter(e => e.direction === "sale" && inYear(e, of));
  const sales = (of: number) => rows(of).reduce((n, e) => n + (profile.taxpayer === "general" ? e.supply : e.total), 0);
  const last = sales(year - 1), now = sales(year);
  // 그해 새로 연 가게는 간편장부 대상이다(제208조⑤1).
  if (!profile.openDate.startsWith(`${year}-`) && !(profile.openDate > `${year}-12-31`)) {
    if (last >= top) return { kind: "double", note: `${year - 1}년 매출이 ${NAMES[top]} 이상이라 ${year}년은 복식부기로 신고해야 해요. ${danger} 여기 금액은 세무사에게 맡길 때 참고하세요.` };
    // 지난해 자료가 없거나 몇 달치뿐이면 올해 매출로 단정하지 않고 확인만 권한다.
    const months = profile.openDate.startsWith(`${year - 1}-`) ? 13 - Number(profile.openDate.slice(5, 7)) : 12;
    const partial = new Set(rows(year - 1).map(e => e.date.slice(5, 7))).size < months;
    if (last >= low || (partial && now >= low)) return { kind: "maybe", note: `${year - 1}년 매출이 ${NAMES[low]} 이상이었다면 복식부기로 신고해야 해요. ${danger}` };
  }
  return { kind: "simple", note: now >= top ? `올해 매출이 ${NAMES[top]} 이상이라 ${year + 1}년 장부부터는 복식부기로 써야 해요.` : "" };
}
