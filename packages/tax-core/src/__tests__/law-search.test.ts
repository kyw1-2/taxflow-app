import { describe, expect, it } from "vitest";
import { legalWords, searchLawCorpus } from "../../../../services/api/src/law-corpus";

describe("세법 찾기", () => {
  it.each([
    ["접대비", "소득세법 제35조"], ["노란우산", "조세특례제한법 제86조의3"], ["간이영수증", "소득세법 제81조의6"],
    ["차량 유지비", "소득세법 제33조의2"], ["인적공제", "소득세법"], ["월세 세액공제", "조세특례제한법 제95조의2"],
  ])("흔히 쓰는 말 %s로도 개인·사업자에게 필요한 조문을 찾는다", async (word, expected) => {
    const { results } = await searchLawCorpus(legalWords(word), { limit: 3 });
    expect(results.map(item => `${item.documentTitle} ${item.key}`).join(" / ")).toContain(expected);
  });

  it("법에 있는 말은 바꾸지 않는다", () => {
    expect(legalWords("기업업무추진비 한도")).toBe("기업업무추진비 한도");
  });
});
