import { describe, expect, it } from "vitest";
import { addEntries, amountsIn, businessForms, createBook, entriesFromTable, groupInvoices, sentLate, detectType, extractBundle, extractDocument, findDates, isBizNo, merchantKey, parseDate, parseTable, parseWon, tidyLine } from "../index";

/** 검증식에 맞는 가짜 번호 */
export function fakeBizNo(seed: string): string {
  for (let last = 0; last < 10; last += 1) if (isBizNo(`${seed}${last}`)) return `${seed.slice(0, 3)}-${seed.slice(3, 5)}-${seed.slice(5)}${last}`;
  throw new Error("no check digit");
}
const SHOP = fakeBizNo("220811111");
const ME = fakeBizNo("123456789");

describe("숫자와 날짜", () => {
  it("금액 표기를 정수 원으로 읽는다", () => {
    expect(parseWon("₩12,000원")).toBe(12000);
    expect(parseWon("(1,200)")).toBe(-1200);
    expect(parseWon("")).toBeNull();
  });
  it("OCR이 띄어 놓은 숫자를 붙인다", () => {
    expect(tidyLine("합계 12. 727")).toBe("합계 12,727");
    expect(tidyLine("합계 1, 234, 500")).toBe("합계 1,234,500");
    expect(findDates(tidyLine("2026. 12. 05"))).toEqual(["2026-12-05"]);
  });
  it("전화번호·날짜·사업자번호를 금액으로 읽지 않는다", () => {
    expect(amountsIn(`${SHOP} 02-123-4567 2026-07-03 12:33`)).toEqual([]);
  });
  it("여러 날짜 형식과 엑셀 일련번호를 읽는다", () => {
    for (const text of ["2026-07-03", "26/07/03", "2026년 7월 3일", "20260703", "2026.07.03 12:33:10"]) expect(parseDate(text)).toBe("2026-07-03");
    expect(parseDate(46206)).toBe("2026-07-03");
    expect(parseDate("2026-02-31")).toBeNull();
  });
  it("지점명이 달라도 같은 가게로 묶는다", () => {
    expect(merchantKey("(주)다이소 유성점")).toBe(merchantKey("다이소 강남역점"));
  });
});

describe("영수증 한 장", () => {
  it("카드 영수증에서 가게·날짜·부가세·승인번호를 읽는다", () => {
    const r = extractDocument([[
      "신용카드 매출전표", "행복문구 강남점", `사업자번호 ${SHOP}`, "TEL 02-555-1234", "거래일시 2026-07-03 14:22:31", "카드번호 1234-56**-****-7890",
      "승인번호 30211234", "복사용지 A4 2 14,000", "과세물품가액 12. 727", "부 가 세 1,273", "합 계 14,000",
    ]]);
    expect(r).toMatchObject({ type: "card_receipt", evidence: "card", merchant: "행복문구 강남점", merchantNo: SHOP, date: "2026-07-03", supply: 12727, vat: 1273, total: 14000, approvalNo: "30211234" });
    expect(r.check).toBeUndefined();
  });
  it("소득공제용과 지출증빙용 현금영수증을 가른다", () => {
    expect(extractDocument([["현금영수증(소득공제)", "모닝글로리", "합계 11,000"]]).evidence).toBe("cash_receipt_personal");
    expect(extractDocument([["현금영수증(지출증빙)", "모닝글로리", "합계 11,000"]]).evidence).toBe("cash_receipt");
  });
  it("부가세가 안 적힌 영수증은 부가세를 지어내지 않는다", () => {
    const r = extractDocument([["영수증", "행복철물", "2026-08-01", "합계 33,000"]]);
    expect(r).toMatchObject({ evidence: "simple_receipt", total: 33000, vat: 0, vatMissing: true });
  });
  it("면세 물건이 섞인 마트 영수증", () => {
    const r = extractDocument([["신용카드", "우리마트", "과세물품가액 10,000", "부가세 1,000", "면세물품가액 5,000", "합계 16,000"]]);
    expect(r).toMatchObject({ supply: 15000, vat: 1000, total: 16000 });
  });
  it("할인 금액이나 받은 현금을 합계로 착각하지 않는다", () => {
    const r = extractDocument([["신용카드", "가게", "할인합계 2,000", "합계 20,000", "부가세 1,818"]]);
    expect(r).toMatchObject({ total: 20000, vat: 1818 });
  });
  it("빈 사진은 실패로 알린다", () => {
    expect(detectType("")).toBe("unknown");
    expect(extractDocument([[]]).total).toBe(0);
  });
});

describe("다른 서류", () => {
  it("전자세금계산서에서 공급자와 받는 사람을 가른다", () => {
    const r = extractDocument([[
      "전자세금계산서", "승인번호 20260715-41000012-3456789a", `공급자 등록번호 ${SHOP} 공급받는자 등록번호 ${ME}`,
      "상호(법인명) 가온빌딩 성명 김가온 상호(법인명) 모퉁이 성명 이모퉁", "작성일자 공급가액 세액 수정사유", "2026/07/15 1,200,000 120,000", "월 일 품목 규격 수량 단가 공급가액 세액", "07 15 7월 임대료 1,200,000 120,000", "합계금액 1,320,000",
    ]]);
    expect(r).toMatchObject({ type: "tax_invoice", date: "2026-07-15", supply: 1200000, vat: 120000, total: 1320000 });
    expect(r.invoice).toMatchObject({ supplierNo: SHOP, buyerNo: ME, supplierName: "가온빌딩", buyerName: "모퉁이", electronic: true });
  });
  it("사업자등록증으로 사업자 정보를 채운다", () => {
    const r = extractDocument([[
      "사업자등록증", "(일반과세자)", `등록번호 : ${ME}`, "상호 : 모퉁이 스튜디오", "성명 : 홍 길 동 생년월일 : 1994 년 05 월 12 일",
      "개업연월일 : 2025 년 03 월 02 일", "사업장 소재지 : 대전광역시 유성구 예시로 12", "사업의 종류 : 업태 정보통신업 종목 소프트웨어 개발", "북대전세무서장",
    ]]);
    expect(r.registration).toMatchObject({
      bizNo: ME, name: "모퉁이 스튜디오", owner: "홍길동", birth: "1994-05-12", openDate: "2025-03-02",
      address: "대전광역시 유성구 예시로 12", bizType: "정보통신업", bizItem: "소프트웨어 개발", taxOffice: "북대전", taxpayer: "general",
    });
  });
  it("급여명세서와 3.3% 영수증", () => {
    expect(extractDocument([["2026년 7월 급여명세서", "회사명 (주)예시상사", "지급일 2026-07-25", "지급합계 3,800,000", "국민연금 171,000", "건강보험 134,710", "장기요양보험 17,440", "고용보험 34,200", "소득세 141,460", "지방소득세 14,140", "공제합계 512,950", "실지급액 3,287,050"]]).pay)
      .toMatchObject({ payer: "(주)예시상사", gross: 3800000, tax: 141460, pension: 171000, health: 152150, employment: 34200 });
    expect(extractDocument([["거주자의 사업소득 원천징수영수증", "법인명(상호) 예시미디어", "2026 07 1,000,000 3 30,000 3,000 33,000"]]).pay).toMatchObject({ gross: 1000000, tax: 30000 });
  });
  it("두 단으로 된 급여명세서", () => {
    const want = { gross: 3700000, tax: 112340, pension: 157500, health: 124070, employment: 31500 };
    expect(extractDocument([["2026년 11월 급여명세서", "회사명 (주)예시상사", "기본급 3,500,000 국민연금 157,500", "식대 200,000 건강보험 124,070", "고용보험 31,500", "소득세 112,340", "지급합계 3,700,000 공제합계 436,644"]]).pay).toMatchObject(want);
    expect(extractDocument([["2026년 11월 급여명세서", "회사명 (주)예시상사", "기본급 식대 지급합계", "3,500,000 200,000 3,700,000", "국민연금 건강보험 고용보험 소득세 지방소득세", "157,500 124,070 31,500 112,340 11,234"]]).pay).toMatchObject(want);
  });
  it("병원비와 노란우산", () => {
    expect(extractDocument([["진료비 계산서·영수증", "튼튼내과의원", "진료일 2026-08-02", "환자부담 총액 12,300"]])).toMatchObject({ type: "medical_receipt", amount: 12300 });
    expect(extractDocument([["노란우산 공제부금 납입증명서", "납입금액 합계 3,000,000"]])).toMatchObject({ type: "yellow_umbrella", amount: 3000000 });
  });
  it("간소화 자료를 쪽마다 나눠 담는다", () => {
    const items = extractBundle([
      ["2026년 귀속 소득·세액공제증명서류", "[의료비]", "인별합계금액 1,730,000"],
      ["2026년 귀속 소득·세액공제증명서류", "[신용카드]", "일반 11,200,000", "전통시장 480,000", "대중교통 620,000", "인별합계금액 12,300,000"],
      ["2026년 귀속 소득·세액공제증명서류", "[보장성 보험, 장애인전용보장성보험]", "인별합계금액 1,180,000"],
    ]);
    expect(Object.fromEntries(items.map((item) => [item.category, item.amount]))).toEqual({ medical: 1730000, card: 11200000, market: 480000, transit: 620000, insurance: 1180000 });
  });
});

describe("표 파일", () => {
  it("홈택스 매입 세금계산서 목록", () => {
    const t = parseTable([
      ["매입 전자세금계산서 목록조회"], ["기간", "2026-07-01 ~ 2026-12-31"], [],
      ["작성일자", "승인번호", "발급일자", "공급자사업자등록번호", "상호", "공급받는자사업자등록번호", "상호", "합계금액", "공급가액", "세액", "품목명"],
      ["2026-07-15", "2026071541000012", "2026-07-15", SHOP, "가온빌딩", ME, "모퉁이", "1,320,000", "1,200,000", "120,000", "임대료"],
      ["2026-07-20", "2026072041000013", "2026-07-20", SHOP, "가온빌딩", ME, "모퉁이", "-110,000", "-100,000", "-10,000", "정산"],
    ], "매입전자세금계산서목록.xls", ME)!;
    expect(t.title).toBe("세금계산서 매입 2건");
    expect(t.rows[0]).toMatchObject({ direction: "purchase", merchant: "가온빌딩", merchantNo: SHOP, supply: 1200000, vat: 120000, evidence: "tax_invoice", electronic: true });
    expect(t.rows[1]!.total).toBe(-110000);
  });
  it("늦게 전송된 계산서는 전자분이 아니라 거래처별 명세에 적는다", () => {
    const head = ["작성일자", "승인번호", "발급일자", "전송일자", "공급자사업자등록번호", "상호", "공급받는자사업자등록번호", "상호", "합계금액", "공급가액", "세액"];
    const line = (date: string, sent: string, no: string) => [date, no, sent, sent, SHOP, "가온빌딩", ME, "모퉁이", 110_000, 100_000, 10_000];
    const book = createBook("2027-01-20");
    Object.assign(book, { period: { year: 2026, half: 2 } });
    Object.assign(book.profile, { bizNo: ME, taxpayer: "general" });
    const rows = parseTable([head, line("2026-12-31", "2027-01-11", "A"), line("2026-12-30", "2027-01-12", "B"), line("2026-11-30", "2026-12-20", "C")], "매입전자세금계산서목록.xls", ME)!.rows;
    addEntries(book, entriesFromTable(book, rows, "a"));
    expect(groupInvoices(book, "purchase")).toMatchObject({ electronic: [{ count: 2, supply: 200_000 }], paper: [{ count: 1, supply: 100_000 }] });
    expect(businessForms(book).find(f => f.id === "purchase-invoices")!.notes[0]).toContain("늦게 전송된 1장");
    // 상반기 거래는 7월 11일이 토요일이라 13일까지다.
    expect(["2026-07-13", "2026-07-14"].map(sentOn => sentLate({ ...book.entries[0]!, date: "2026-06-30", sentOn }, book))).toEqual([false, true]);
    book.profile.taxpayer = "simplified";
    expect(sentLate({ ...book.entries[0]!, date: "2026-06-30", sentOn: "2026-07-14" }, book)).toBe(false);
  });
  it("같은 파일도 내가 공급자면 매출이고 받는 쪽 이름을 쓴다", () => {
    const t = parseTable([
      ["작성일자", "공급자사업자등록번호", "상호", "공급받는자사업자등록번호", "상호", "합계금액", "공급가액", "세액"],
      ["2026-07-15", ME, "모퉁이", SHOP, "한빛기획", "880,000", "800,000", "80,000"],
    ], "세금계산서.xlsx", ME)!;
    expect(t.rows[0]).toMatchObject({ direction: "sale", merchant: "한빛기획", merchantNo: SHOP });
  });
  it("홈택스 사업용카드 파일의 공제 여부와 취소", () => {
    const t = parseTable([
      ["승인일시", "카드번호", "가맹점사업자번호", "가맹점명", "공급가액", "세액", "봉사료", "합계", "가맹점유형", "업종", "공제여부결정", "거래구분"],
      ["2026-07-03 12:00:00", "1234-****-****-5678", SHOP, "다이소", "10,000", "1,000", "0", "11,000", "일반", "생활용품", "공제", "승인"],
      ["2026-07-04 12:00:00", "1234-****-****-5678", SHOP, "택시", "9,091", "909", "0", "10,000", "일반", "운송", "불공제", "승인"],
      ["2026-07-05 12:00:00", "1234-****-****-5678", SHOP, "다이소", "10,000", "1,000", "0", "11,000", "일반", "생활용품", "공제", "취소"],
      ["합계", "", "", "", "", "", "", "32,000"],
    ], "사업용신용카드 사용내역.xls")!;
    expect(t.rows).toHaveLength(3);
    expect(t.rows[0]).toMatchObject({ registered: true, vat: 1000, evidence: "card" });
    expect(t.rows[1]!.vatBlocked).toBeTruthy();
    expect(t.rows[2]!.total).toBe(-11000);
    expect(t.skipped).toBe(0);
  });
  it("공제 여부가 있으면 파일 이름과 관계없이 산 돈으로 읽는다", () => {
    const t = parseTable([["승인일시", "카드번호", "가맹점사업자번호", "가맹점명", "공급가액", "세액", "합계", "공제여부결정"],
      ["2026-07-03 12:00:00", "1234-****-****-5678", SHOP, "다이소", "10,000", "1,000", "11,000", "공제"]], "7월.csv")!;
    expect(t).toMatchObject({ unsure: false });
    expect(t.rows[0]).toMatchObject({ direction: "purchase", registered: true });
  });
  it("부가세 열이 없는 카드사 파일", () => {
    const t = parseTable([["이용일자", "이용하신 곳", "이용금액"], ["2026.07.03", "스타벅스 강남", "11,000"]], "카드이용내역.csv")!;
    expect(t.rows[0]).toMatchObject({ total: 11000, vat: 0, vatMissing: true });
  });
  it("표가 아니면 null", () => {
    expect(parseTable([["안녕", "하세요"]], "x.xlsx")).toBeNull();
  });
});

it("공개 조회표의 거래처·세금·이용일", () => {
  const date = "2026-02-03";
  expect(parseTable([
    ["작성일자","공급자사업자등록번호","상호","공급받는자사업자등록번호","상호1","합계금액","세액"],
    [date, ME,"판매", SHOP,"구매",11000,1000]], "전자세금계산서 매출.xlsx",ME)?.rows[0]?.merchant).toBe("구매");
  expect(parseTable([["승인일자","가맹점사업자","가맹점명","합계","공제여부결정"],
    [date,SHOP,"가게",11000,"불공제"]],"사업용신용카드 매입.xlsx")?.rows[0]?.merchantNo).toBe(SHOP);
  for (const side of ["매입","매출"]) {
    expect(parseTable([["거래일시","공급사업자","거래구분","합계금액","세액"],
      [date,"가게","승인",11000,1000]],"현금영수증 "+side+".xlsx")?.rows[0]).toMatchObject({
        direction: side === "매입" ? "purchase" : "sale", merchant: "가게", evidence: "cash_receipt" });
  }
  expect(parseTable([["카드No.","이용일시","이용가맹점(매출표보기)","거래상태","승인금액","결제일자","세금(VAT)"],
    ["****1234",date,"가게","승인",11000,"2026-03-01",1000]], "카드사용내역.csv")?.rows[0])
    .toMatchObject({ cardNo: "****1234", date, merchant: "가게", vat: 1000, check: undefined });
});
