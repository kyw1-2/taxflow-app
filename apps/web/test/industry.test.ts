import { expect, it } from "vitest";
import { everydayIndustry, suggestIndustry } from "../src/lib/industry";
import { findIndustry, INDUSTRIES, matchIndustry, searchIndustry } from "../src/lib/industry-names";
import { expenseRate } from "../../../packages/tax-core/src/expense-rates";

const codes = (type: string, item: string) => suggestIndustry(type, item).map(row => row.code);

it("등록증의 업태·종목에서 업종코드 후보를 낸다", () => {
  expect(codes("음식점업", "커피 전문점")).toEqual(["552303"]);
  expect(codes("음식점업", "한식 일반 음식점")).toContain("552101");
  expect(codes("소매업", "전자상거래 소매업")).toEqual(["525101"]);
  expect(codes("서비스업", "두발 미용업")).toEqual(["930203"]);
  expect(codes("소매업", "의류").length).toBe(2);
});
it("모르는 종목에는 내지 않는다", () => {
  expect(codes("음식점업", "")).toEqual([]);
  expect(codes("소매업", "합성물건")).toEqual([]);
});
it("자주 쓰는 업종에 없으면 고시의 이름에서 찾는다", () => {
  const all = (type: string, item: string) => suggestIndustry(type, item, matchIndustry).map(row => row.code);
  expect(all("도매업", "화장품")).toEqual(["513320"]);
  expect(all("제조업", "떡류 제조업")).toEqual(["154101"]);
  expect(all("부동산업", "비주거용 건물 임대업")).toEqual(["701201", "701202"]);
  expect(all("부동산업", "주거용 건물 임대업")).toEqual(["701102", "701101"]);
  expect(all("소매업", "합성물건")).toEqual([]);
  expect(searchIndustry("커피")[0]!.code).toBe("552303");
  expect(searchIndustry("x")).toEqual([]);
});
it("이름표와 경비율표의 업종이 같다", () => {
  expect(INDUSTRIES).toHaveLength(1542);
  expect(INDUSTRIES.filter(row => !expenseRate(row.code))).toEqual([]);
});
it("가게를 부르는 말로 업종을 찾는다", () => {
  for (const [word, code] of [["카페", "552303"], ["빵집", "552301"], ["중국집", "552102"], ["횟집", "552116"], ["옷가게", "523234"], ["필라테스", "809015"], ["카센터", "922202"], ["원룸", "701102"],
    ["유튜버", "940306"], ["동물병원", "852000"], ["키즈카페", "924902"], ["스터디카페", "923102"], ["여행사", "630600"], ["이삿짐", "630905"], ["식품제조", "154909"]])
    expect(findIndustry(word!)[0]?.code, word).toBe(code);
  expect(findIndustry("카")).toEqual([]);
  expect(findIndustry("없는업종말")).toEqual([]);
  const known = new Set(INDUSTRIES.map(row => row.code));
  for (const word of ["카페", "떡집", "공방", "농사", "고물상", "개발자", "이벤트", "영상제작"]) expect(everydayIndustry(word).every(row => known.has(row.code)), word).toBe(true);
});
