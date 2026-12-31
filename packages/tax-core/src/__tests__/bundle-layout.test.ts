import { expect, test } from "vitest";
import { extractBundle, extractDocument } from "../index";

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

const holder = ["■ 계약자 인적사항", "성 명 주 민 등 록 번 호", "김가상 900302-*******", "■ 보장성보험(장애인전용보장성보험)납입내역", "(단위:원)", "종류 상 호 보험종류 납입금액 계"];
const title = "보장성 보험, 장애인전용보장성보험";
const more = ["가상손해보험 (무)가상운전자보험5", "보장성 202-81-48*** 20260000001 900302-******* 김가상 720,000", "1. 공제 대상 : 기본공제대상자 중 장애인을 피보험자로 하는 보험", "-1-"];

test("여러 쪽으로 이어진 보험은 마지막 쪽 합계로 읽고 종류를 나눈다", () => {
  const last = page(title, ...holder, "장애인보장성 가상생명 스마트가상보험1701", "104-91-36*** 320171000000 580125-******* 이가상 1,320,000", "인별합계금액 2,040,000");
  const rent = page("월세액", "인별합계금액 6,000,000");
  expect(read(page(title, ...holder, ...more), last, rent)).toEqual({ insurance: 720_000, insuranceDisabled: 1_320_000, rent: 6_000_000 });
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
