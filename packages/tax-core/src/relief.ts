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
/** 조특법 제6조③의 창업감면 업종일 수 있는지. 목록에 없는 것이 분명한 업종만 뺀다. */
export const startupFits = (profile: Pick<Profile, "bizType" | "bizItem">) => {
  const text = activity(profile);
  return STARTUP.test(text) || !(NOT_STARTUP.test(text) || lesson(text));
};
/** 조특법 제7조①1의 특별세액감면 업종일 수 있는지. 음식점업·이미용업은 목록에 없다. */
export const smallBusinessFits = (profile: Pick<Profile, "bizType" | "bizItem">) => {
  const text = activity(profile);
  return SMALL.test(text) || !(NOT_SMALL.test(text) || lesson(text));
};
