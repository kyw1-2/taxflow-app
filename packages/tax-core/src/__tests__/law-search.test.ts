import { describe, expect, it } from "vitest";
import { legalWords, loadLawCorpus, searchLawCorpus } from "../../../../services/api/src/law-corpus";
import { searchNtsQa } from "../../../../services/api/src/nts-qa";
import { lawLines, splitWords, withoutHistory } from "../law-text";

describe("세법 찾기", () => {
  it.each([
    ["접대비", "소득세법 제35조"], ["노란우산", "조세특례제한법 제86조의3"], ["간이영수증", "소득세법 제81조의6"],
    ["차량 유지비", "소득세법 제33조의2"], ["인적공제", "소득세법"], ["월세 세액공제", "조세특례제한법 제95조의2"],
    ["식대", "소득세법 제12조"], ["경조사비", "소득세법 시행령 제83조"], ["의제매입", "부가가치세법 제42조"],
    ["의료비 세액공제", "소득세법 제59조의4"], ["신용카드 소득공제", "조세특례제한법 제126조의2"], ["교육비 세액공제", "소득세법 제59조의4"], ["연금저축", "소득세법 제59조의3"],
    ["부모님 공제", "소득세법 제50조"], ["부모님", "소득세법 제50조"], ["실손보험금", "소득세법 시행령 제118조의5"], ["중도 퇴사", "소득세법 제138조"], ["학원비", "소득세법 제59조의4"],
    ["전세대출", "소득세법 제52조"], ["주택담보대출", "소득세법 제52조"], ["결혼 세액공제", "조세특례제한법 제92조"],
    ["부가세 신고 기한", "부가가치세법 제49조"], ["부가세 환급", "부가가치세법 제59조"], ["종소세", "소득세법 제70조"], ["세금계산서 늦게", "부가가치세법 제60조"], ["권리금 세금", "소득세법 제21조"], ["면세사업자", "부가가치세법 제26조"],
    ["무기장", "소득세법 제81조의5"], ["신고 안 하면", "국세기본법 제47조의2"], ["기한후신고", "국세기본법 제45조의3"], ["경정청구", "국세기본법 제45조의2"], ["중소기업 청년", "조세특례제한법 제30조"],
    ["프리랜서", "소득세법 제144조"], ["못 받은 돈", "부가가치세법 제45조"], ["적자", "소득세법 제45조"], ["체크카드", "조세특례제한법 제126조의2"], ["IRP", "소득세법 제59조의3"], ["주담대", "소득세법 제52조"],
    ["한부모 공제", "소득세법 제51조"], ["장애인 공제", "소득세법 제51조"], ["출산 공제", "소득세법 제59조의2"], ["건강보험료", "소득세법 제52조"], ["광고비", "소득세법 시행령 제55조"], ["매입세액 불공제", "부가가치세법 제39조"],
  ])("흔히 쓰는 말 %s로도 개인·사업자에게 필요한 조문을 찾는다", async (word, expected) => {
    const { results } = await searchLawCorpus(legalWords(word), { limit: 3 });
    expect(results.map(item => `${item.documentTitle} ${item.key}`).join(" / ")).toContain(expected);
  });

  it("법에 있는 말은 바꾸지 않는다", () => {
    expect(legalWords("기업업무추진비 한도")).toBe("기업업무추진비 한도");
    expect(legalWords("매입세액 공제")).toBe("매입세액 공제");
  });

  it("회사(법인)에만 쓰는 법은 뒤에, ‘법인’으로 찾으면 제자리에 둔다", async () => {
    const titles = (await searchLawCorpus("기업업무추진비 한도", { limit: 12 })).results.map(item => item.baseTitle);
    expect(titles.indexOf("법인세법")).toBeGreaterThan(titles.lastIndexOf("소득세법"));
    const asked = (await searchLawCorpus("법인 업무용승용차", { limit: 12 })).results;
    expect(asked.find(item => item.baseTitle === "법인세법")?.score).toBeGreaterThan(0);
  });

  it("미리 보기에 고친 날짜를 넣지 않는다", async () => {
    const { results } = await searchLawCorpus("기업업무추진비", { limit: 12 });
    for (const item of results) expect(item.snippet).not.toMatch(/<개정|<신설|본조신설/);
  });

  it("한 낱말만 같은 국세청 답변은 내놓지 않는다", async () => {
    expect((await searchNtsQa("월세 세액공제")).results).toEqual([]);
    expect((await searchNtsQa("업무용승용차")).results[0]?.taxType).toBe("종합소득세");
  });
});

describe("조문 나누기", () => {
  it("항·호·목마다 나누고 날짜와 인용은 그대로 둔다", () => {
    expect(lawLines("① 다음과 같다. <개정 2018. 12. 31., 2022. 12. 31.> 1. 첫째 가. 제2호 나목 나. 2026. 7. 1. 전 2. 둘째 2의2. 덧붙임 ② 제1항 ⑤ 아님 [본조신설 2005. 3. 19")).toEqual([
      { level: 0, text: "① 다음과 같다." }, { level: 1, text: "1. 첫째" }, { level: 2, text: "가. 제2호 나목" }, { level: 2, text: "나. 2026. 7. 1. 전" },
      { level: 1, text: "2. 둘째" }, { level: 1, text: "2의2. 덧붙임" }, { level: 0, text: "② 제1항 ⑤ 아님" },
    ]);
  });

  it("‘하’ 다음 목과 그 아래 번호도 나눈다", async () => {
    const corpus = await loadLawCorpus();
    const text = corpus!.documents.find(item => item.title === "소득세법")!.articles.find(item => item.key === "제12조")!.text;
    const lines = lawLines(text);
    expect(lines.filter(line => line.level === 2).map(line => line.text.slice(0, 2))).toContain("러.");
    const meal = lines.find(line => line.text.includes("식사대"))!;
    expect(meal.text.length).toBeLessThan(200);
  });

  it("모든 조문에서 글자를 잃지 않는다", async () => {
    const corpus = await loadLawCorpus();
    const plain = (text: string) => text.replace(/\s/g, "");
    for (const document of corpus!.documents) for (const article of document.articles) {
      const joined = lawLines(article.text).map(line => line.text).join("");
      if (plain(joined) !== plain(withoutHistory(article.text))) throw new Error(`${document.title} ${article.key}`);
    }
  });

  it("찾은 말만 따로 나눈다", () => {
    expect(splitWords("월 20만원 이하의 식사대", ["식사대"])).toEqual(["월 20만원 이하의 ", "식사대", ""]);
    expect(splitWords("한도", ["(", "가"])).toEqual(["한도"]);
  });
});
