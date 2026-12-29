import type { AccountCode, Evidence, Use } from "./model";

export interface Account {
  label: string;
  /** 총수입금액 및 필요경비명세서(별지 제74호 부표)의 어느 줄에 들어가는지 */
  line: string;
}

export const ACCOUNTS: Record<AccountCode, Account> = {
  goods: { label: "상품·재료 매입", line: "당기 상품매입액" },
  payroll: { label: "직원 급여", line: "급료" },
  tax: { label: "세금·공과금", line: "제세공과금" },
  rent: { label: "임차료", line: "임차료" },
  interest: { label: "대출 이자", line: "지급이자" },
  entertain: { label: "거래처 접대", line: "기업업무추진비" },
  donation: { label: "기부금", line: "기부금" },
  vehicle: { label: "차량 유지", line: "차량유지비" },
  fee: { label: "수수료·구독", line: "지급수수료" },
  supplies: { label: "소모품", line: "소모품비" },
  welfare: { label: "직원 복리후생", line: "복리후생비" },
  shipping: { label: "배송·운반", line: "운반비" },
  ads: { label: "광고·홍보", line: "광고선전비" },
  travel: { label: "출장·교통", line: "여비교통비" },
  comms: { label: "통신비", line: "기타" },
  utility: { label: "전기·수도·가스", line: "기타" },
  insurance: { label: "보험료", line: "기타" },
  books: { label: "도서·교육", line: "기타" },
  etc: { label: "기타 비용", line: "기타" },
  asset: { label: "장비·비품(100만원 초과)", line: "감가상각비" },
  sales: { label: "매출", line: "매출액" },
};

/** 비용으로 고를 수 있는 분류. 자주 쓰는 순서대로. */
export const EXPENSE_ACCOUNTS: AccountCode[] = [
  "supplies",
  "goods",
  "fee",
  "comms",
  "rent",
  "ads",
  "shipping",
  "travel",
  "vehicle",
  "entertain",
  "welfare",
  "utility",
  "books",
  "insurance",
  "payroll",
  "tax",
  "interest",
  "donation",
  "asset",
  "etc",
];

interface Keyword {
  account: AccountCode;
  words: RegExp;
  /** 업무용인지 물어봐야 하는 곳. 식당·마트처럼 가게 이름만으로는 알 수 없는 경우 */
  ask?: boolean;
}

/** 위에서부터 먼저 맞는 규칙을 쓴다. 좁은 말이 앞에 와야 한다. */
const KEYWORDS: Keyword[] = [
  { account: "comms", words: /SK\s?텔레콤|SKT|SK\s?브로드|KT(?!X|&)|케이티(?!엑스)|LG\s?U\+?|엘지\s?유플|유플러스|통신요금|인터넷요금|알뜰폰|헬로모바일/i },
  { account: "travel", words: /KTX|SRT|코레일|한국철도|고속버스|시외버스|티머니|택시|카카오\s?T\b|카카오모빌|대한항공|아시아나|제주항공|진에어|티웨이|에어부산|에어서울|항공|호텔|모텔|숙박|야놀자|여기어때|아고다|에어비앤비|AIRBNB|주차|통행료|하이패스|도로공사/i },
  { account: "vehicle", words: /주유|충전소|SK에너지|GS칼텍스|에쓰오일|S-?OIL|현대오일|오일뱅크|알뜰주유|정비|타이어|카센터|공임나라|세차|블루핸즈|오토큐|유류|휘발유|경유/i },
  { account: "shipping", words: /우체국|우편|택배|CJ대한통운|한진|롯데글로벌로지스|로젠|퀵서비스|퀵|DHL|FEDEX|UPS|화물|배송대행|부릉|바로고|생각대로/i },
  { account: "ads", words: /광고|네이버\s?검색|네이버\s?파워|카카오\s?모먼트|구글\s?애즈|GOOGLE\s?\*?\s?ADS|FACEBK|FACEBOOK|META\s?PLATFORMS|현수막|간판|전단|판촉|홍보/i },
  { account: "fee", words: /ADOBE|어도비|MICROSOFT|마이크로소프트|GITHUB|FIGMA|NOTION|노션|SLACK|ZOOM|OPENAI|CHATGPT|ANTHROPIC|CLAUDE|AWS|아마존웹|GOOGLE\s?\*|구글\s?클라우드|GOOGLE\s?CLOUD|카페24|가비아|호스팅|도메인|PG\s?수수료|수수료|세무|회계|법무|노무|변리|토스페이먼츠|이니시스|나이스페이|외주|디자인\s?용역|용역|구독|DROPBOX|CANVA|APPLE\.COM/i },
  { account: "utility", words: /한국전력|한전|전기요금|수도사업|상수도|수도요금|도시가스|가스요금|지역난방|관리비/i },
  { account: "rent", words: /임대료|임차료|월세|임대업|부동산임대|공유오피스|패스트파이브|위워크|WEWORK|스파크플러스|소호사무실|창고임대/i },
  { account: "insurance", words: /화재보험|손해보험|책임보험|자동차보험|고용보험|산재보험|삼성화재|현대해상|DB손해|KB손해|메리츠화재/i },
  { account: "books", words: /교보문고|영풍문고|알라딘|예스24|YES24|서점|도서|인프런|패스트캠퍼스|클래스101|강의|교육|세미나|학원/i },
  { account: "tax", words: /구청|시청|주민센터|등록면허세|자동차세|재산세|지방세|면허세|인지세/i },
  { account: "interest", words: /대출이자|이자납입|이자수납/i },
  { account: "donation", words: /기부|후원금|모금회|유니세프|굿네이버스|월드비전/i },
  { account: "entertain", words: /화환|경조|골프|유흥|주점/i, ask: true },
  { account: "supplies", words: /다이소|오피스디포|알파문구|문구|문방|사무용품|토너|잉크|프린트|복사지|드림디포|모닝글로리|철물|공구|인쇄|출력|제본|자재/i },
  { account: "supplies", words: /전자랜드|하이마트|컴퓨존|다나와|애플스토어|APPLE\s?STORE|삼성스토어|일렉트로마트|ELECTROMART|노트북|모니터|키보드|마우스/i },
  { account: "supplies", words: /쿠팡|COUPANG|네이버페이|11번가|G마켓|지마켓|옥션|SSG|위메프|티몬|알리익스프레스|ALIEXPRESS|AMAZON|아마존|이마트|홈플러스|롯데마트|코스트코|하나로마트|트레이더스|편의점|GS25|CU\b|씨유|세븐일레븐|이마트24|미니스톱|마트|슈퍼|올리브영/i, ask: true },
  { account: "welfare", words: /스타벅스|투썸|이디야|메가엠지씨|메가커피|컴포즈|빽다방|할리스|커피|카페|COFFEE|베이커리|파리바게|뚜레쥬르|던킨|배달의민족|배민|요기요|쿠팡이츠|식당|음식점|한식|중식|일식|분식|김밥|국밥|갈비|고기|치킨|피자|버거|맥도날드|롯데리아|써브웨이|횟집|초밥|스시|파스타|레스토랑|반점|냉면|칼국수|족발|보쌈|곱창|삼겹|순대|떡볶이|도시락|푸드|키친|맥주|호프|포차/i, ask: true },
];

const PERSONAL = /병원|의원|치과|한의원|약국|헬스|피트니스|필라테스|미용실|헤어|네일|피부|영화|CGV|메가박스|롯데시네마|넷플릭스|NETFLIX|왓챠|티빙|멜론|노래방|PC방|유치원|어린이집/i;

/** 면세·공제 배제 업종. 카드로 결제해도 매입세액을 공제하지 않는다(부가세법 시행령 제88조 제5항). */
const NO_VAT_CREDIT = /KTX|SRT|코레일|한국철도|고속버스|시외버스|티머니|택시|카카오\s?T\b|카카오모빌|항공|진에어|티웨이|에어부산|에어서울|미용실|헤어|이발|목욕|사우나|찜질|영화|CGV|메가박스|롯데시네마|놀이공원|입장권|공연/i;

export const isVatExcludedMerchant = (text: string) => NO_VAT_CREDIT.test(text);

/** 100만원이 넘어도 바로 비용으로 넣을 수 있는 것: 컴퓨터·전화기·공구 등(소득세법 시행령 제67조 제7항) */
const INSTANT_EXPENSE = /노트북|컴퓨터|데스크톱|PC|맥북|MACBOOK|IMAC|아이맥|모니터|프린터|휴대폰|휴대전화|스마트폰|아이폰|갤럭시|전화기|주변기기|공구|간판/i;
const DURABLE = /노트북|컴퓨터|데스크톱|PC|맥북|MACBOOK|IMAC|아이맥|모니터|프린터|카메라|가구|책상|의자|에어컨|냉장고|커피머신|기계|장비|오븐|설비|인테리어|차량구입|전자랜드|하이마트|컴퓨존|애플스토어|APPLE\s?STORE|삼성스토어|일렉트로마트/i;

const ASSET_LIMIT = 1_000_000;

export interface Classification {
  account: AccountCode;
  use: Use;
  reason: string;
}

export interface ClassifyInput {
  merchant: string;
  /** 품목, 업종, 비고 등 가게 이름 말고도 단서가 되는 글 */
  hint?: string;
  supply: number;
  evidence: Evidence;
}

export function classify({ merchant, hint = "", supply, evidence }: ClassifyInput): Classification {
  const text = `${merchant} ${hint}`;
  if (supply > ASSET_LIMIT && DURABLE.test(text) && !INSTANT_EXPENSE.test(text)) {
    return {
      account: "asset",
      use: "business",
      reason: "100만원이 넘는 장비라 여러 해에 나눠 비용으로 넣어요.",
    };
  }
  if (PERSONAL.test(text) && evidence !== "tax_invoice") {
    const hit = text.match(PERSONAL)?.[0] ?? "";
    return { account: "etc", use: "personal", reason: `'${hit}'은 보통 개인 지출이라 뺐어요.` };
  }
  for (const rule of KEYWORDS) {
    const hit = text.match(rule.words)?.[0]?.trim();
    if (!hit) continue;
    const label = ACCOUNTS[rule.account].label;
    // 세금계산서를 받았다면 이미 사업용으로 산 것이다.
    const ask = rule.ask === true && evidence !== "tax_invoice" && evidence !== "invoice";
    return {
      account: rule.account,
      use: ask ? "ask" : "business",
      reason: ask ? `'${hit}'에서 쓴 돈은 업무용인지 확인이 필요해요.` : `'${hit}' → ${label}`,
    };
  }
  if (evidence === "tax_invoice" || evidence === "invoice") {
    return { account: "goods", use: "business", reason: "세금계산서를 받은 매입이에요." };
  }
  return { account: "etc", use: "ask", reason: "처음 보는 가게라 업무용인지 확인이 필요해요." };
}

export const isMeal = (account: AccountCode, reason: string) =>
  account === "welfare" && reason.includes("업무용인지");
