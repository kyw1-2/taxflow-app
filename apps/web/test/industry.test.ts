import { expect, it } from "vitest";
import { suggestIndustry } from "../src/lib/industry";

const codes = (type: string, item: string) => suggestIndustry(type, item).map(row => row.code);

it("등록증의 업태·종목에서 업종코드 후보를 낸다", () => {
  expect(codes("음식점업", "커피 전문점")).toEqual(["552303"]);
  expect(codes("음식점업", "한식 일반 음식점")).toContain("552101");
  expect(codes("소매업", "전자상거래 소매업")).toEqual(["525101"]);
  expect(codes("서비스업", "두발 미용업")).toEqual(["930203"]);
  expect(codes("소매업", "의류").length).toBe(2);
});
it("코드가 다른 도매·제조와 모르는 종목에는 내지 않는다", () => {
  expect(codes("도매업", "화장품")).toEqual([]);
  expect(codes("음식점업", "")).toEqual([]);
  expect(codes("소매업", "합성물건")).toEqual([]);
});
