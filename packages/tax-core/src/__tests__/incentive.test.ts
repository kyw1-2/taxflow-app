import { expect, it } from "vitest";
import { buildSavings, childIncentive, createDemoBook, createPersonalBook, incentiveRate, personalSavings, workIncentive } from "../index";

it("근로장려금은 2026년 소득까지 옛 표, 2027년 소득부터 새 표로 센다", () => {
  expect(workIncentive(2026, "alone", 2_000_000)).toBe(825_000);
  expect(workIncentive(2026, "alone", 6_000_000)).toBe(1_650_000);
  expect(workIncentive(2026, "alone", 15_500_000)).toBe(825_000);
  expect(workIncentive(2026, "one", 23_000_000)).toBe(1_425_000);
  expect(workIncentive(2026, "two", 30_500_000)).toBe(1_650_000);
  expect(workIncentive(2026, "alone", 22_000_000)).toBe(0);
  expect(workIncentive(2027, "alone", 17_500_000)).toBe(900_000);
  expect(workIncentive(2027, "two", 35_000_000)).toBe(1_800_000);
  // 1만5천원보다 적으면 없고, 낮은 쪽은 10만원, 높은 쪽은 3만원까지 올려 준다.
  expect(workIncentive(2026, "alone", 30_000)).toBe(0);
  expect(workIncentive(2026, "alone", 100_000)).toBe(100_000);
  expect(workIncentive(2026, "alone", 21_800_000)).toBe(30_000);
});

it("자녀장려금은 한 명에 100만원부터 50만원까지 준다", () => {
  expect(childIncentive("one", 21_000_000, 2)).toBe(2_000_000);
  expect(childIncentive("one", 45_500_000, 1)).toBe(750_000);
  expect(childIncentive("two", 47_500_000, 2)).toBe(1_500_000);
  expect(childIncentive("one", 70_000_000, 1)).toBe(0);
  expect(childIncentive("alone", 10_000_000, 1)).toBe(0);
});

const worker = (gross: number, free = 0) => {
  const book = createPersonalBook("2026-12-31"); book.year = 2026;
  Object.assign(book.answers, { job: free ? "both" : "employee", gross, withheld: 0, freelanceNet: free || null, spouse: false, olderChildren: 0, youngerChildren: 0 });
  return book;
};
const card = (book: ReturnType<typeof worker>, today: string) => personalSavings(book, today).find(saving => saving.id === "incentive");

it("해가 끝난 뒤부터 늦은 신청이 끝날 때까지만 개인에게 알린다", () => {
  const book = worker(15_500_000);
  expect(card(book, "2026-12-31")).toBeUndefined();
  expect(card(book, "2027-01-01")).toMatchObject({ title: "근로장려금 신청하기", hint: "약 82만원", state: "check", amount: null });
  expect(card(book, "2027-01-01")!.steps.join()).toContain("3월 1일부터 15일");
  expect(card(book, "2027-05-10")).toMatchObject({ state: "todo", deadline: "2027-05-31" });
  expect(card(book, "2027-06-10")).toMatchObject({ hint: "약 78만원", deadline: "2027-11-30" });
  expect(card(book, "2027-12-01")).toBeUndefined();
  expect(card(worker(40_000_000), "2027-01-01")).toBeUndefined();
});

it("기본공제 배우자의 급여도 합쳐서 자녀장려금 기준을 본다", () => {
  const b = worker(59_000_000);
  b.year = 2027;
  Object.assign(b.answers, { spouse: true, spouseGross: 7_500_000, youngerChildren: 1 });
  b.pays.push({ id: "fee", docIds: [], date: "2027-12-31", kind: "other", payer: "가상", gross: 5_000_000,
    cost: 1_500_000, tax: 700000, pension: 0, health: 0, employment: 0 });
  expect(card(b, "2028-01-15")).toBeUndefined(); // 두 사람의 총소득이 정확히 7천만원
  b.answers.spouseGross = 7_499_999;
  expect(card(b, "2028-01-15")?.steps.join()).toMatch(/자녀.*100만원.*장애인/);
});

it("강연료가 있으면 근로소득만 있는 사람의 반기 신청을 권하지 않는다", () => {
  const b = worker(10_000_000);
  b.pays.push({ id: "fee", docIds: [], date: "2026-12-31", kind: "other", payer: "가상", gross: 5_000_000,
    cost: 1_500_000, tax: 700000, pension: 0, health: 0, employment: 0 });
  const tip = card(b, "2027-01-15")!;
  expect(tip.steps.join()).not.toContain("3월 1일");
  b.answers.gross = 0;
  b.answers.spouseGross = 10_000_000;
  expect(card(b, "2027-01-15")).toBeUndefined(); // 본인에게는 기타소득만 있다.
});

it.each([[2026, 32_000_000], [2027, 37_000_000]])("%i년 맞벌이 소득 한도: 두 사람 각각 300만원 이상이어야 한다", (year, oneLimit) => {
  const today = `${year + 1}-05-10`;
  const low = worker(2_999_999);
  low.year = year;
  low.answers.spouseGross = oneLimit - 2_999_999;
  // 가구 합계가 홑벌이 한도에 도달했으므로 한 사람의 소득만 300만원 넘으면 지급 대상 아님.
  expect(card(low, today)).toBeUndefined();
  const both = worker(3_000_000);
  both.year = year;
  both.answers.spouseGross = oneLimit - 3_000_000;
  expect(card(both, today)).toBeDefined();
  const reverse = worker(oneLimit - 2_999_999);
  reverse.year = year;
  reverse.answers.spouseGross = 2_999_999;
  expect(card(reverse, today)).toBeUndefined();
});

it("사업자는 업종마다 매출의 정해진 비율만 소득으로 친다", () => {
  const book = createDemoBook("2026-12-31"), rate = (bizType: string, bizItem: string, industryCode = "") =>
    incentiveRate({ profile: { ...book.profile, bizType, bizItem, industryCode } });
  expect(rate("소매업", "편의점")).toBe(25);
  expect(rate("음식점업", "한식")).toBe(40);
  expect(rate("음식점업", "커피", "552303")).toBe(40);
  expect(rate("음식점업", "호프", "552205")).toBe(55);
  expect(rate("도소매업", "의류")).toBe(25);
  expect(rate("전문서비스업", "세무사")).toBeNull();
  expect(rate("부동산업", "비주거용 건물 임대업")).toBeNull();
  book.entries = book.entries.filter(entry => entry.direction === "purchase");
  expect(buildSavings(book, "2027-01-01").some(saving => saving.id === "incentive")).toBe(false);
});
