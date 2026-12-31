import { expect, test } from "vitest";
import { createPersonalBook, extractBundle, extractDocument, familyHint, ingestPersonal } from "../index";

// 국세청 안내문과 공인회계사회 시험지에 실린 간소화 서식의 줄 모양. 이름과 금액은 지어냈다.
const page = (title: string, ...rows: string[]) => ["2026년 귀속 소득(세액)공제증명서류 : 기본(지출처별)내역", `[${title}]`, "(조회기간 : 2026년 01 ~ 12월)", ...rows];
const read = (...pages: string[][]) => Object.fromEntries(extractBundle(pages).map(({ category, amount }) => [category, amount]));
const patient = ["■ 환자 인적사항", "성 명 주 민 등 록 번 호", "김가상 900302-*******", "■ 의료비 지출내역 (단위: 원)", "사업자번호 상 호 종류 납입금액 계"];

test("의료비 합계 네 줄에서 안경과 산후조리원을 나눈다", () => {
  expect(read(page("의료비", ...patient, "109-08-97*** 가상안과 일반 300,000", "109-21-13*** 가상안경 안경 750,000", "의료비 인별합계금액 300,000", "안경구입비 인별합계금액 750,000", "산후조리원 인별합계금액", "인별합계금액 1,050,000")))
    .toEqual({ medical: 300_000, glasses: 500_000 });
  expect(read(page("의료비", ...patient, "의료비 인별합계금액 300,000", "안경구입비 인별합계금액 0", "산후조리원 인별합계금액 2,500,000", "인별합계금액 2,800,000")))
    .toEqual({ medical: 300_000, postnatal: 2_500_000 });
  expect(read(page("의료비", "의료비 인별합계금액 300,000", "안경구입비 인별합계금액 750,000", "인별합계금액 300,000"))).toEqual({});
});

test("의료비는 환자 생년월일로 한도가 있는 가족을 나눈다", () => {
  const of = (born: string, amount: string) => page("의료비", "■ 환자 인적사항", `김가상 ${born}-*******`, `인별합계금액 ${amount}`);
  const pension = page("국민연금보험료", "■ 가입자 인적사항", "김가상 850101-*******", "인별합계금액 1,000,000");
  // 배우자 쪽이 먼저 나와도 연금을 낸 사람이 근로자다. 어린이와 65세 이상은 한도가 없다.
  expect(read(of("860202", "9,000,000"), of("850101", "100,000"), of("200505", "20,000"), of("610303", "3,000"), of("120404", "500,000"), pension))
    .toMatchObject({ medical: 123_000, medicalFamily: 9_500_000 });
  // 6세 이하는 1월 1일에, 65세는 12월 31일에 센다.
  expect(read(of("850101", "1,000"), of("190101", "10,000"), of("190102", "200,000"), of("611231", "3,000,000"), of("620101", "40,000,000")))
    .toEqual({ medical: 3_201_000, medicalFamily: 40_010_000 });
  expect(read(of("120404", "500,000"))).toEqual({ medicalFamily: 500_000 });
  expect(read(of("860202", "9,000,000"))).toEqual({ medical: 9_000_000 });
});

test("간소화에 나온 자녀와 부모님 수를 알려 주고, 답은 대신하지 않는다", () => {
  const of = (born: string) => page("의료비", "■ 환자 인적사항", `김가상 ${born}-*******`, "인별합계금액 1,000");
  // 근로자(1985), 배우자, 형제(2005), 자녀 둘, 부모님 한 분
  const found = extractDocument([of("850101"), of("860202"), of("950202"), of("150505"), of("200505"), of("200505"), of("560303")]);
  expect(found.bundleFamily).toEqual(["1956-03-03", "2015-05-05", "2020-05-05"]);
  const book = createPersonalBook("2026-12-31");
  const { doc } = ingestPersonal(book, found, "d1", "2026-12-31");
  book.docs.push({ ...doc, id: "d1", name: "간소화.pdf", ext: "pdf", size: 1, sha256: "x", uploadedAt: "" });
  expect(familyHint(book)).toEqual({ olderChildren: 1, youngerChildren: 1, parents: 1 });
  expect(book.answers).toMatchObject({ olderChildren: null, youngerChildren: null, parents: null });
  book.docs = [];
  expect(familyHint(book)).toEqual({});
});

const holder = ["■ 계약자 인적사항", "성 명 주 민 등 록 번 호", "김가상 900302-*******", "■ 보장성보험(장애인전용보장성보험)납입내역", "(단위:원)", "종류 상 호 보험종류 납입금액 계"];
const title = "보장성 보험, 장애인전용보장성보험";
const more = ["가상손해보험 (무)가상운전자보험5", "보장성 202-81-48*** 20260000001 900302-******* 김가상 720,000", "1. 공제 대상 : 기본공제대상자 중 장애인을 피보험자로 하는 보험", "-1-"];

test("여러 쪽으로 이어진 보험은 마지막 쪽 합계로 읽고 종류를 나눈다", () => {
  const last = page(title, ...holder, "장애인보장성 가상생명 스마트가상보험1701", "104-91-36*** 320171000000 580125-******* 이가상 1,320,000", "인별합계금액 2,040,000");
  const rent = page("월세액", "인별합계금액 6,000,000");
  expect(read(page(title, ...holder, ...more), last, rent)).toEqual({ insurance: 720_000, insuranceDisabled: 1_320_000, rent: 6_000_000 });
  // PDF 표에서 세로로 가운데 맞춘 금액은 종류와 증권번호 사이에 혼자 한 줄로 나온다.
  expect(read(page(title, ...holder, "보장성 가상손해보험 (무)가상운전자보험5", "720,000", "202-81-48*** 20260000001 850101-******* 김가상",
    "장애인보장성 가상생명 스마트가상보험1701", "1,320,000", "104-91-36*** 320171000000 580125-******* 이가상", "인별합계금액 2,040,000"))).toEqual({ insurance: 720_000, insuranceDisabled: 1_320_000 });
  // 합계가 끝내 없으면 일부만 담지 않는다.
  expect(read(page(title, ...holder, ...more), rent)).toEqual({});
  expect(read(rent, page(title, ...holder, ...more))).toEqual({});
});

test("카드는 집계표나 카드사별 줄에서 종류를 나누고, 맞지 않으면 전부 일반으로 둔다", () => {
  expect(read(page("신용카드", "■ 신용카드 등 사용내역 집계", "일반 전통시장 대중교통 도서·공연 등 합계금액", "5,000,000 - 120,000 30,000 5,150,000")))
    .toEqual({ card: 5_000_000, transit: 120_000, culture: 30_000 });
  const rows = ["129-86-37*** (주)가상카드 일반 10,520", "129-86-37*** (주)가상카드 대중교통 47,870", "101-86-61*** 가상은행 일반 19,200"];
  expect(read(page("직불카드 등", ...rows, "인별합계금액 77,590"))).toEqual({ debit: 29_720, transit: 47_870 });
  expect(read(page("직불카드 등", ...rows, "인별합계금액 80,000"))).toEqual({ debit: 80_000 });
  expect(read(page("현금영수증", "일반거래 234,500", "전통시장거래 70,100", "대중교통거래 15,400", "도서, 공연비등거래 16,020", "인별합계금액 336,020")))
    .toEqual({ cash: 234_500, market: 70_100, transit: 15_400, culture: 16_020 });
});

test("기부금은 공제대상 금액만, 종류별로 읽는다", () => {
  expect(read(page("기부금", "사업자번호 단체명 기부유형 기부금액 합계 공제대상 기부금액 기부장려금 신청금액",
    "130-82-51349 가상정당 정치자금기부금 200,000 200,000 0", "130-82-51350 가상재단 일반기부금 1,000,000 700,000 300,000", "인별합계금액 1,200,000 900,000 300,000")))
    .toEqual({ political: 200_000, donation: 700_000 });
  expect(extractDocument([page("기부금", "인별합계금액 700,000")])).toMatchObject({ type: "year_end_bundle", taxYear: 2026, bundle: [{ category: "donation", amount: 700_000 }] });
});
