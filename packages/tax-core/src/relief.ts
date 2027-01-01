import type { Profile } from "./model";

/** 업태에 적히는 표준산업분류 이름에는 하지 않는 일의 이름도 들어 있어 뺀다. */
const activity = ({ bizType, bizItem }: Pick<Profile, "bizType" | "bizItem">) => (bizType + "/" + bizItem).replace(/[\sㆍ·,]/g, "")
  .replace("사업시설관리사업지원및임대서비스업", "사업시설관리").replace("예술스포츠및여가관련서비스업", "예술여가").replace("숙박및음식점업", /숙박|여관|호텔|모텔|민박|펜션|게스트하우스/.test(bizItem) ? "숙박업" : "음식점업");
const PROFESSION = "변호사|변리사|법무사|회계사|세무사|수의|동물병원|행정사|건축사|보험|대부|금융|세탁|목욕|마사지|예식|장례|노래방|노래연습|PC방|피시방|오락|당구";
/** 커피전문점은 표준산업분류에서 음식점업이 아니라 비알코올 음료점업이다 (서면-2017-상속증여-0204, 조심 2023전7677). */
const DRINKS = "주점|커피|카페|찻집|다방|음료점";
const LESSON = /학원|교습|과외|교육/, JOB_LESSON = /직업|기술|미용|요리|조리|컴퓨터|코딩|디자인/;

const NOT_STARTUP = new RegExp(`부동산|임대|${DRINKS}|도매|소매|중개|숙박|모텔|고시원|${PROFESSION}|의원|병원|치과|한의|약국|보건|택시|버스|여객|애견|반려|애완|재배|축산|어업|자영예술`);
const STARTUP = /통신판매|전자상거래|온라인|인터넷|쇼핑몰|관광숙박|제조|건설|공사|한식|분식|양식|일식|중식|제과|치킨|피자|김밥|국수|구내식당|뷔페/;
const NOT_SMALL = new RegExp(`부동산|임대|음식|식당|${DRINKS}|숙박|모텔|고시원|${PROFESSION}|이용업|이용원|이발|미용|네일|경영컨설팅|애견|반려|애완|체력단련|헬스|필라테스|요가|스포츠|볼링|수영|골프`);
const SMALL = /도매|소매|통신판매|전자상거래|쇼핑몰|관광숙박|제조|건설|공사/;

const lesson = (text: string) => LESSON.test(text) && !JOB_LESSON.test(text);
const excludedBoth = /비디오물감상실운영|가상자산(?:매매|중개)|자영예술가/;
// 조특령 제5조⑦: 중개·임대 중에서도 물류산업으로 열거된 업종.
const logistics = /화물운송(?:중개|대리)|파렛트임대업?$/;
/** 조특법 제6조③의 창업감면 업종일 수 있는지. 목록에 없는 것이 분명한 업종만 뺀다. */
export const startupFits = (profile: Pick<Profile, "bizType" | "bizItem">) => {
  const text = activity(profile);
  if (excludedBoth.test(text) || /뉴스제공업/.test(text)) return false;
  if (logistics.test(text)) return true;
  return STARTUP.test(text) || !(NOT_STARTUP.test(text) || lesson(text));
};
/** 조특법 제7조①1의 특별세액감면 업종일 수 있는지. 음식점업·이미용업은 목록에 없다. */
export const smallBusinessFits = (profile: Pick<Profile, "bizType" | "bizItem">) => {
  const text = activity(profile);
  if (excludedBoth.test(text) || /독서실운영업/.test(text)) return false;
  if (logistics.test(text)) return true;
  return SMALL.test(text) || !(NOT_SMALL.test(text) || lesson(text));
};

export type ReliefKind = "startup" | "small";
export interface ReliefOffer { kind: ReliefKind; rate: number; young: boolean; /** 매출이 작아 나이와 상관없이 받는다 (제6조⑥) */ tiny: boolean; /** 주소로 지역을 확실히 가렸는지 */ sure: boolean }

/** 수도권정비계획법 시행령 별표 1의 과밀억제권역. 인천·남양주·시흥은 동에 따라 갈려 과밀로 보고 확인을 권한다. */
const CROWDED = /^(서울|의정부|구리시|하남시|고양시|수원시|성남시|안양시|부천시|광명시|과천시|의왕시|군포시)/;
const PARTLY = /^(인천|남양주|시흥)/;
const OUTER = /^(동두천시|안산시|오산시|평택시|파주시|용인시|포천시|양주시|김포시|화성시|안성시|이천시|양평군|여주시)/;
const METRO = /서울|인천|경기/;
/** 수도권의 인구감소지역. 2026년에 창업하면 지방과 같은 비율이다. */
const SHRINKING = /^\s*(?:(?:인천(?:광역시|시)?|경기도?)\s*)?(강화군|옹진군|가평군|연천군)/;
/** 우편번호나 나라 이름이 앞에 붙은 주소도 있다. */
const placed = (address: string) => address.replace(/^[^가-힣]+/, "").replace(/^대한민국\s*/, "");
export function regionOf(address: string): { region: "crowded" | "metro" | "local"; sure: boolean } {
  address = placed(address);
  const city = address.trim().replace(/^경기도?\s*/, "");
  if (SHRINKING.test(address)) return { region: "metro", sure: true };
  if (/^남양주시\s*(호평|평내|금곡|일패|이패|삼패|가운|수석|지금|도농)동(?:\s|$)/.test(city)) return { region: "crowded", sure: true };
  if (/^남양주시\s*(별내동|[가-힣]+[읍면])(?:\s|$)/.test(city)) return { region: "metro", sure: true };
  if (PARTLY.test(city)) return { region: "crowded", sure: false };
  if (CROWDED.test(city)) return { region: "crowded", sure: true };
  return { region: /^\s*경기/.test(address) || OUTER.test(city) ? "metro" : "local", sure: address.trim() !== "" };
}

/** 창업한 날의 만 나이. 병역 기간은 등록증에 없어 빼지 못한다. */
function ageAt(birth: string, day: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}/.test(birth) || !/^\d{4}-\d{2}-\d{2}/.test(day)) return null;
  return Number(day.slice(0, 4)) - Number(birth.slice(0, 4)) - (day.slice(5) < birth.slice(5) ? 1 : 0);
}

/** 창업중소기업 세액감면 (조특법 제6조①·⑥). 창업한 해부터 다섯 해, 2027년까지 창업한 사업자. */
export function startupOffer(profile: Profile, year: number, revenue: number): ReliefOffer | null {
  const { openDate, address } = profile, opened = Number(openDate.slice(0, 4)) || 0;
  if (!opened || opened > year || year - opened > 4 || opened > 2027 || !startupFits(profile)) return null;
  const age = ageAt(profile.birth, openDate), young = age !== null && age >= 15 && age <= 34;
  // 법률 제21223호 부칙 제2조: 2026년 개시 과세연도부터 8천만원에서 1억400만원으로 인상.
  const months = opened === year ? 13 - Number(openDate.slice(5, 7)) : 12;
  const tiny = !young && revenue > 0 && revenue * 12 <= (year >= 2026 ? 104_000_000 : 80_000_000) * months;
  const { region, sure } = regionOf(address), high = young || tiny;
  const shrinking = SHRINKING.test(placed(address));
  const rate = region === "crowded" ? (high ? 0.5 : 0)
    : region === "local" || opened <= 2025 || (shrinking && opened === 2026) ? (high ? 1 : 0.5) : high ? 0.75 : 0.25;
  // 2027년 창업부터 지방은 권역에 따라 50~70%다. 권역은 시행령이 정해 가장 낮은 비율로 둔다 (법률 제22152호).
  const zoned = opened === 2027 && (shrinking || (region === "local" && !high));
  return rate ? { kind: "startup", rate, young, tiny, sure: sure && !zoned } : null;
}

const TRADE = /도매|소매|통신판매|전자상거래|의료(?!기기|용품|장비)|의원|병원|치과|한의|약국/;
/** 중소기업 특별세액감면의 소기업 비율 (조특법 제7조①2). 2028년에 끝나는 과세연도까지. */
export function smallOffer(profile: Profile, year: number): ReliefOffer | null {
  if (!profile.bizType || !profile.address || year > 2028 || !smallBusinessFits(profile)) return null;
  const text = activity(profile);
  const regional = regionOf(profile.address).region === "local" ? 0.3 : 0.2;
  const rate = TRADE.test(text) ? 0.1 : /통관대리/.test(text) ? regional / 2 : regional;
  return { kind: "small", rate, young: false, tiny: false, sure: true };
}
export const reliefOffer = (profile: Profile, kind: ReliefKind, year: number, revenue: number) =>
  kind === "startup" ? startupOffer(profile, year, revenue) : smallOffer(profile, year);
/** 2025년부터 창업한 사업자의 감면은 한 해 5억원까지고, 그 전에 창업했으면 한도가 없다 (제6조⑬, 법률 제20617호 부칙 제2조). */
export const cappedStartup = (openDate: string) => openDate >= "2025-01-01";
/** 한 해에 깎아 주는 세금의 한도. 특별세액감면은 1억원이다 (제7조①3). */
export const reliefCap = (kind: ReliefKind, openDate: string) => kind === "small" ? 100_000_000 : cappedStartup(openDate) ? 500_000_000 : Infinity;
export const RELIEF_LABEL: Record<ReliefKind, string> = { startup: "창업중소기업 세액감면", small: "중소기업 특별세액감면" };

/** 통합고용세액공제 첫해 한 사람 몫, 만원 (조특법 제29조의8①, 중소기업). 2026~2028년 소득에 쓴다. */
export function hiringCredit(profile: Pick<Profile, "bizType" | "bizItem" | "address">, year: number): { others: string; young: string } | null {
  // 여관·유흥주점 같은 소비성서비스업은 뺀다 (시행령 제29조③).
  const text = activity(profile);
  if (year < 2026 || year > 2028 || /여관|모텔|유흥|단란/.test(text) || (/호텔/.test(text) && !/관광/.test(text))) return null;
  const { address } = profile;
  if (!address.trim()) return { others: "400만~700만원", young: "700만~1,000만원" };
  return METRO.test(address) ? { others: "400만원", young: "700만원" } : { others: "700만원", young: "1,000만원" };
}
