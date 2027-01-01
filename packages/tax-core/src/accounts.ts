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

interface Rule {
  account: AccountCode;
  /** 업무용인지 물어봐야 하는 곳. 식당·마트처럼 가게 이름만으로는 알 수 없는 경우 */
  ask?: true;
  /** 보통 개인 지출이라 처음부터 빼는 곳 */
  personal?: true;
  /** 카드로 내도 매입세액을 공제하지 않는 업종(부가세법 시행령 제88조 제5항) */
  noVat?: true;
  /** 여러 가게의 결제를 대신하는 이름. 한 가게로 묶지 않는다. */
  open?: true;
}

/** 아는 상표. 묶음마다 `|`로 다른 표기를 적고, 첫 표기가 대표 이름이다. */
const BRANDS: [Rule, string[]][] = [
  [{ account: "comms" }, ["SK\\s?텔레콤|SKT(?![A-Z])", "SK\\s?브로드밴드|SK\\s?브로드", "KT엠모바일", "(?<![A-Z])KT(?![A-Z&])|케이티(?!엑스)", "LG\\s?U\\+?(?![A-Z])|엘지\\s?유플러스|LG\\s?유플러스|유플러스", "헬로모바일"]],
  [{ account: "travel", noVat: true }, ["KTX", "SRT(?![A-Z])", "코레일(?!유통)|한국철도", "공항철도", "티머니", "캐시비|이비카드", "카카오\\s?T(?![A-Z])|카카오모빌리티|카카오모빌", "우버택시|UBER(?!\\s?\\*?\\s?EATS)", "대한항공", "아시아나항공|아시아나", "제주항공", "진에어", "티웨이항공|티웨이", "에어부산", "에어서울", "서울교통공사", "(?:부산|대구|인천|대전|광주)교통공사"]],
  [{ account: "travel" }, ["야놀자", "여기어때", "아고다|AGODA", "에어비앤비|AIRBNB", "호텔스닷컴|HOTELS\\.COM", "부킹닷컴|BOOKING\\.COM", "트립닷컴|TRIP\\.COM"]],
  [{ account: "vehicle" }, ["SK에너지", "GS칼텍스|지에스칼텍스", "에쓰오일|S-?OIL", "현대오일뱅크|오일뱅크|현대오일", "공임나라", "블루핸즈", "오토큐", "스피드메이트", "타이어뱅크", "아이파킹", "모두의\\s?주차장", "도로공사", "하이패스", "롯데렌터카|롯데렌탈", "SK렌터카"]],
  [{ account: "vehicle", ask: true }, ["쏘카", "그린카"]],
  [{ account: "shipping" }, ["우체국", "CJ대한통운|씨제이대한통운|대한통운", "한진택배|(?:^|\\s)한진(?=\\s|$)", "롯데글로벌로지스|롯데택배", "로젠택배|로젠", "(?<![A-Z])DHL(?![A-Z])", "FEDEX|페덱스", "(?<![A-Z])UPS(?![A-Z])", "부릉", "바로고", "생각대로"]],
  [{ account: "ads" }, ["네이버\\s?검색광고|네이버\\s?검색|네이버\\s?파워", "카카오\\s?모먼트", "구글\\s?애즈|GOOGLE\\s?\\*?\\s?ADS", "메타\\s?플랫폼스|META\\s?PLATFORMS|FACEBK|FACEBOOK", "당근\\s?비즈니스|당근마켓"]],
  [{ account: "fee" }, ["ADOBE|어도비", "MICROSOFT|마이크로소프트|MSFT", "GITHUB", "FIGMA", "NOTION(?![A-Z])|노션", "SLACK(?![A-Z])", "(?<![A-Z])ZOOM(?![A-Z])", "OPENAI|CHATGPT", "ANTHROPIC|CLAUDE(?![A-Z])", "(?<![A-Z])AWS(?![A-Z])|아마존웹|AMAZON\\s?WEB", "CURSOR(?![A-Z])", "VERCEL", "DIGITALOCEAN", "구글\\s?클라우드|GOOGLE\\s?\\*?\\s?CLOUD|GOOGLE\\s?\\*?\\s?(?:GSUITE|WORKSPACE)", "네이버\\s?클라우드|NAVER\\s?클라우드", "NHN\\s?클라우드", "카페24", "가비아", "아임웹", "토스페이먼츠\\s?수수료", "DROPBOX", "CANVA(?![A-Z])", "미리캔버스", "망고보드", "크몽", "(?:^|\\s)숨고(?=\\s|$)"]],
  [{ account: "fee", ask: true }, ["APPLE\\.COM", "GOOGLE\\s?PLAY|구글\\s?플레이", "GOOGLE\\s?\\*", "쿠팡\\s?로켓와우|쿠팡\\s?와우"]],
  [{ account: "utility" }, ["한국전력|한전(?![가-힣]*(?:식당|카페))"]],
  [{ account: "rent" }, ["패스트파이브", "위워크|WEWORK", "스파크플러스"]],
  [{ account: "insurance" }, ["삼성화재", "현대해상", "DB손해보험|DB손해", "KB손해보험|KB손해", "메리츠화재", "근로복지공단"]],
  [{ account: "books" }, ["교보문고", "영풍문고", "알라딘", "예스24|YES24", "인프런", "유데미|UDEMY", "패스트캠퍼스", "클래스101", "밀리의\\s?서재", "리디북스|(?:^|\\s)리디(?=\\s|$)"]],
  [{ account: "donation" }, ["유니세프", "굿네이버스", "월드비전"]],
  [{ account: "supplies" }, ["다이소", "오피스디포", "오피스넥스", "알파문구|알파문고", "드림디포", "모닝글로리", "전자랜드", "하이마트", "컴퓨존", "다나와", "애플스토어|APPLE\\s?STORE", "삼성스토어|삼성전자판매", "일렉트로마트|ELECTROMART", "비즈하우스", "비스타프린트", "성원애드피아"]],
  [{ account: "supplies", ask: true }, ["이마트24", "이마트", "노브랜드", "홈플러스", "롯데마트", "코스트코", "하나로마트", "트레이더스", "GS25|지에스25", "GS수퍼|GS슈퍼|GS더프레시", "(?<![A-Z])CU(?![A-Z])|씨유", "세븐일레븐|7-?ELEVEN", "미니스톱", "스토리웨이|코레일유통", "올리브영", "이케아|IKEA", "오늘의집", "현대백화점", "신세계백화점", "롯데백화점"]],
  [{ account: "supplies", ask: true, open: true }, ["쿠팡|COUPANG", "네이버\\s?페이|NAVER\\s?PAY", "카카오\\s?페이", "토스\\s?페이(?!먼츠)", "페이코|PAYCO", "KG\\s?이니시스|이니시스", "나이스\\s?페이먼츠|나이스\\s?페이", "토스페이먼츠", "NHN\\s?KCP|(?<![A-Z])KCP(?![A-Z])", "스마트스토어", "11번가", "G마켓|지마켓|GMARKET", "옥션", "(?<![A-Z])SSG(?![A-Z])", "위메프", "티몬", "알리익스프레스|ALIEXPRESS", "아마존|AMAZON", "SK\\s?스토아"]],
  [{ account: "welfare", ask: true }, ["스타벅스|STARBUCKS", "투썸플레이스|투썸", "이디야", "메가엠지씨|메가MGC|메가커피", "컴포즈커피|컴포즈", "빽다방", "할리스", "폴바셋", "매머드커피|매머드익스프레스", "(?:^|\\s)공차(?=코리아|\\s|$)", "노티드", "성심당", "파리바게뜨|파리바게", "뚜레쥬르", "던킨", "배달의민족|배민|우아한형제들", "요기요|위대한상상", "쿠팡\\s?이츠", "맥도날드", "롯데리아", "버거킹", "맘스터치", "써브웨이|서브웨이", "노브랜드버거", "(?<![A-Z])KFC(?![A-Z])", "(?<![A-Z])BBQ(?![A-Z])|비비큐", "교촌", "본죽", "김가네", "이삭토스트", "CJ푸드빌"]],
  [{ account: "etc", personal: true }, ["넷플릭스|NETFLIX", "왓챠", "티빙", "디즈니\\s?플러스|DISNEY\\s?PLUS", "쿠팡\\s?플레이", "유튜브\\s?프리미엄|YOUTUBE\\s?PREMIUM|GOOGLE\\s?\\*?\\s?YOUTUBE", "스포티파이|SPOTIFY", "(?:^|\\s)멜론(?=티켓|\\s|$)|MELON(?![A-Z])", "네이버\\s?플러스\\s?멤버십"]],
  [{ account: "etc", personal: true, noVat: true }, ["CGV", "메가박스", "롯데시네마"]],
];

/** 업종을 나타내는 말. 우리말 상호는 업종이 끝에 오므로 여러 개가 맞으면 가장 뒤의 것을 쓴다. */
const TYPES: [Rule, string][] = [
  [{ account: "comms" }, "통신요금|인터넷요금|알뜰폰"],
  [{ account: "travel", noVat: true }, "고속버스|시외버스|시내버스|버스운송|버스터미널|리무진|버스(?=\\s|$)|택시|항공(?!대|고|우편|사진)|여객|철도"],
  [{ account: "travel" }, "호텔|모텔|숙박|펜션|게스트하우스"],
  [{ account: "vehicle" }, "주유|충전소|정비|타이어|카센터|세차|유류|휘발유|경유(?!지)|주차|통행료|렌터카|렌트카|자동차검사|전기차"],
  [{ account: "shipping" }, "우편|택배|퀵서비스|퀵배송|퀵(?=\\s|$)|화물|배송대행|용달"],
  [{ account: "ads" }, "광고|현수막|간판|전단|판촉|홍보"],
  [{ account: "fee" }, "호스팅|도메인|수수료|세무(?!서|\\d?과)|회계|법무|노무|변리|특허법인|외주|용역|구독"],
  [{ account: "utility" }, "전기요금|수도사업|상수도|수도요금|도시가스|가스요금|지역난방|관리비"],
  [{ account: "utility", ask: true }, "아파트\\s?관리비"],
  [{ account: "rent" }, "임대료|임차료|월세|임대업|부동산임대|공유오피스|소호사무실|창고임대"],
  [{ account: "rent", ask: true }, "스터디카페"],
  [{ account: "insurance" }, "화재보험|손해보험|책임보험|자동차보험|고용보험|산재보험"],
  [{ account: "books" }, "문고|서점|서적|도서|강의|교육|세미나"],
  [{ account: "books", ask: true }, "학원|교습소"],
  [{ account: "books", ask: true, noVat: true }, "운전학원|운전전문학원|무도학원|댄스학원"],
  [{ account: "tax" }, "[시군구도]청(?=\\s|$|세무|민원|재무|징수)|교육청|주민센터|등록면허세|면허세|인지세"],
  // 집과 내 차에 붙은 세금, 소득에 붙은 지방소득세는 비용이 아니다 (소득세법 제33조①1·5). 이름만으로는 알 수 없어 묻는다.
  [{ account: "tax", ask: true }, "지방세|재산세|자동차세|주민세|위택스|이택스|(?<![A-Z])E-?TAX(?![A-Z])"],
  [{ account: "interest" }, "대출\\s?이자|이자\\s?납입|이자\\s?수납"],
  [{ account: "donation" }, "기부|후원금|모금회"],
  [{ account: "entertain", ask: true }, "화환|경조|골프|유흥|주점|꽃집|꽃배달|플라워|화원"],
  [{ account: "supplies" }, "문구|문방|사무용품|토너|잉크|프린트|복사지|철물|공구|인쇄|출력|제본|자재|노트북|모니터|키보드|마우스|스마트폰|휴대폰"],
  [{ account: "supplies", ask: true }, "편의점|(?<!스)마트(?!료)|슈퍼|수퍼마켓|백화점|아울렛"],
  [{ account: "welfare", ask: true }, "커피|카페|COFFEE|CAFE|베이커리|제과|식당|식대|회식|음식점|한식|중식|일식|양식(?!장|업)|분식|김밥|국밥|갈비|고기|치킨|통닭|피자|버거(?!운|워)|횟집|초밥|스시|파스타|레스토랑|뷔페|반점|냉면|(?<!한)국수|해장국|족발|보쌈|곱창|삼겹|순대|떡볶이|도시락|토스트|푸드|키친|맥주|호프(?!만)|포차|정육|과일"],
  [{ account: "etc", personal: true }, "병원|(?<!주)의원(?!료|면직)|치과|한의원|약국|헬스(?!케어)|피트니스|휘트니스|필라테스|네일(?!아트재료)|피부과|피부관리|노래방|PC방|유치원|어린이집|빨래방"],
  [{ account: "etc", personal: true, noVat: true }, "동물병원|미용실|헤어(?!지)|이발|이용원|목욕|사우나|찜질|영화관|영화예매|시네마|놀이공원|입장권|공연"],
];

const brandRules = BRANDS.flatMap(([rule, names]) => names.map((name) => ({
  rule, words: new RegExp(name, "gi"), key: name.split("|")[0]!.replace(/\(\?[^)]*\)|\\[a-z]\??|[^\p{L}\p{N}]/giu, "").toLowerCase(),
})));
const typeRules = TYPES.map(([rule, words]) => ({ rule, words: new RegExp(`(?:${words})(?!\\s?(?:앞|옆|뒤|역|사거리|입구)(?:[가-힣\\s]|$))`, "gi") }));

const CORP = /\((?:주|유|사|재)\)|㈜|주식회사|유한회사/g;
/** 이름 자체가 업종인 '점'. 나머지 '○○점'은 지점 이름이다. */
const SHOP = /(?:음식|전문|할인|백화|면세|서|편의|반|정육|수리|주|제과|문구|안경|판매|양복|수선|철물|건재|잡화)점$/;
const stripBranch = (name: string) => {
  const cut = name.match(/^(.*\S)\s+\S{1,10}점$/);
  return cut && !SHOP.test(name) ? cut[1]! : name;
};

interface Pick { rule: Rule; text: string; end: number; brand?: string }

// 장부를 그릴 때마다 같은 이름을 수천 번 묻는다. 규칙 백여 개를 다시 돌리지 않는다.
const picked = new Map<string, Pick | undefined>();
function pick(raw: string, noPersonal = false): Pick | undefined {
  const key = (noPersonal ? "1" : "0") + raw;
  if (picked.has(key)) return picked.get(key);
  if (picked.size > 20_000) picked.clear();
  const found = search(raw, noPersonal);
  picked.set(key, found);
  return found;
}

/** 상표는 가장 긴 것("쿠팡"보다 "쿠팡이츠"), 업종은 가장 뒤의 것("구청앞식당"은 식당)을 고른다. */
function search(raw: string, noPersonal: boolean): Pick | undefined {
  const name = raw.replace(CORP, " ").trim();
  let best: Pick | undefined;
  for (const { rule, words, key } of brandRules) {
    if (noPersonal && rule.personal) continue;
    for (const hit of name.matchAll(words)) {
      const text = hit[0].trim();
      if (!best || text.length > best.text.length) best = { rule, text, end: hit.index + hit[0].length, brand: key };
    }
  }
  if (best) return best;
  const short = stripBranch(name);
  const hits: (Pick & { start: number })[] = [];
  for (const { rule, words } of typeRules) {
    if (noPersonal && rule.personal) continue;
    for (const hit of short.matchAll(words)) {
      const text = hit[0].trim(), end = hit.index + hit[0].length;
      hits.push({ rule, text, start: hit.index, end });
    }
  }
  // '광고기획'의 '고기'처럼 앞말에 걸친 우연한 글자는 업종이 아니다.
  const words = hits.filter(a => !hits.some(b => b.start < a.start && b.end > a.start && b.end < a.end));
  return words.sort((a, b) => b.end - a.end || b.text.length - a.text.length)[0];
}

/** 영수증 사진은 전표 글 전체가 넘어온다. 결제망 이름이나 안내 문구가 섞이므로 상표는 보지 않고 가장 위의 업종만 본다. */
const LONG_HINT = 40;
function fromReceipt(text: string): Pick | undefined {
  let best: (Pick & { start: number }) | undefined;
  for (const { rule, words } of typeRules) {
    if (rule.personal || ["fee", "ads", "tax", "comms"].includes(rule.account)) continue;
    const hit = words.exec(text);
    words.lastIndex = 0;
    if (hit && (!best || hit.index < best.start)) best = { rule, text: hit[0].trim(), start: hit.index, end: hit.index + hit[0].length };
  }
  return best;
}

export const isVatExcludedMerchant = (merchant: string) => pick(merchant)?.rule.noVat === true;

/** 지점과 표기가 달라도 같은 상표면 같은 이름. 결제대행처럼 여러 가게를 대신하는 이름은 묶지 않는다. */
export function brandKey(name: string): string | undefined {
  const found = pick(name);
  return found?.brand && !found.rule.open ? found.brand : undefined;
}

/** 이름 앞쪽의 말보다 뒤에 식당·마트 같은 업종이 있으면 그 말은 위치나 이름일 뿐이다. */
export function namesAnotherShop(name: string, word: string): boolean {
  const found = pick(name);
  return !!found && ["welfare", "supplies", "entertain"].includes(found.rule.account) &&
    name.replace(CORP, " ").trim().lastIndexOf(word) + word.length < found.end;
}

/** 100만원이 넘어도 바로 비용으로 넣을 수 있는 것: 컴퓨터·전화기·공구·가구 등(소득세법 시행령 제67조 제7항) */
const INSTANT_EXPENSE = /노트북|컴퓨터|데스크톱|PC|맥북|MACBOOK|IMAC|아이맥|모니터|프린터|휴대폰|휴대전화|스마트폰|아이폰|갤럭시|전화기|주변기기|공구|간판|가구|책상|의자/i;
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

export const HOUSEHOLD = "가계 지출로 보여 사업 비용에서 뺐어요.";

export function classify({ merchant, hint = "", supply, evidence }: ClassifyInput): Classification {
  const text = `${merchant} ${hint}`;
  const household = text.match(/개인용(?!\s*(?:컴퓨터|PC))|개인지출|가족\s*여행|자녀\s*(?:학용품|학원비|용돈)|자택\s*(?:월세|관리비)|비급여\s*(?:진료|치료)/i);
  if (household || (evidence === "etc" && /주택담보대출/.test(text) && !/사업용|사업자금/.test(text))) {
    return { account: "etc", use: "personal", reason: HOUSEHOLD };
  }
  if (supply > ASSET_LIMIT && DURABLE.test(text) && !INSTANT_EXPENSE.test(text)) {
    return {
      account: "asset",
      use: "business",
      reason: "100만원이 넘는 장비라 여러 해에 나눠 비용으로 넣어요.",
    };
  }
  // 세금계산서를 받았다면 이미 사업용으로 산 것이다.
  const bought = evidence === "tax_invoice";
  const named = pick(merchant, bought);
  // 상표를 모르거나 무엇이든 파는 곳이면 자료에 적힌 품목·업종이 더 정확하다.
  const found = named?.brand && !named.rule.ask ? named : (hint && hint.length <= LONG_HINT && pick(hint, bought)) || named || (hint ? fromReceipt(hint) : undefined);
  if (found?.rule.personal) {
    return { account: "etc", use: "personal", reason: `'${found.text}'에 쓴 돈은 보통 개인 지출이라 뺐어요.` };
  }
  if (found) {
    const { rule, text: hit } = found;
    const label = ACCOUNTS[rule.account].label;
    const ask = rule.ask === true && evidence !== "tax_invoice" && evidence !== "invoice";
    return {
      account: rule.account,
      use: ask ? "ask" : "business",
      reason: ask ? rule.account === "tax" ? `'${hit}'는 사업에 쓰는 차나 건물에 붙은 것만 비용이에요. 집이나 내 소득에 붙은 세금이면 개인으로 골라 주세요.` : `'${hit}'에서 쓴 돈은 업무용인지 확인이 필요해요.` : `'${hit}' → ${label}`,
    };
  }
  if (evidence === "tax_invoice" || evidence === "invoice") {
    return { account: "goods", use: "business", reason: "세금계산서를 받은 매입이에요." };
  }
  return { account: "etc", use: "ask", reason: "처음 보는 가게라 업무용인지 확인이 필요해요." };
}

export const isMeal = (account: AccountCode, reason: string) =>
  account === "welfare" && reason.includes("업무용인지");
