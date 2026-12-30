import { expect, it } from "vitest";
import { businessMaterials, personalMaterials, createBook, createPersonalBook, type Entry } from "../index";
const today = "2026-12-10";
it("앞뒤 내역이 뚜렷한 카드 공백만 제안하고 개업 전·미래·신고분 제외", () => {
  const b = createBook(today);
  const list = () => businessMaterials(b, today);
  const gap = () => list().some(m => m.title.includes("9월") && m.state === "maybe");
  for (const month of ["08","10","11"]) {
    b.entries.push({ date: "2026-"+month+"-02", direction: "purchase", evidence: "card", total: 100 } as Entry);
  }
  expect(gap()).toBe(true);
  expect(list().length).toBeLessThanOrEqual(5);
  expect(businessMaterials(b,"2026-09-20").some(m=>m.title.includes("9월"))).toBe(false);
  b.profile.openDate = "2026-10-01";
  expect(gap()).toBe(false);
  b.vatFilingDates = {"2026-2":"2027-01-12"};
  expect(businessMaterials(b,"2027-01-13")).toEqual([]);
});
it("직업과 귀속연도에 맞는 지급 자료만 안내", () => {
  const b = createPersonalBook(today);
  b.year = 2025;
  b.answers.job = "freelancer";
  expect(personalMaterials(b,today).map(m=>m.id)).toEqual(["freelance"]);
  b.answers.job = "both";
  expect(personalMaterials(b,today).map(m=>m.id)).toEqual(expect.arrayContaining(["wages","freelance","bundle"]));
});
