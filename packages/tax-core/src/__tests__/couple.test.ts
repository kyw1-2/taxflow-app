import { expect, test } from "vitest";
import { coupleGain, createPersonalBook, personalSavings, type PersonalBook } from "../index";

const worker = (gross: number, kids = 2): PersonalBook => {
  const book = createPersonalBook("2026-12-31");
  Object.assign(book.answers, { job: "employee", gross, withheld: 3_000_000, spouse: false, single: false, olderChildren: kids, youngerChildren: 0 });
  return book;
};
const couple = (book: PersonalBook) => personalSavings(book, "2027-01-10").find(saving => saving.id === "couple");

test("자녀 공제를 부부 중 누가 받을지 두 사람 세금을 더해 견준다", () => {
  const low = worker(40_000_000), high = worker(100_000_000);
  const gain = coupleGain(low, 100_000_000);
  // 나: 300만원 × 15% + 자녀 55만원 = 100만원. 배우자: 300만원 × 24% + 55만원 = 127만원.
  expect(gain).toBe(270_000);
  expect(coupleGain(high, 40_000_000)).toBeLessThan(0);
  low.answers.spouseGross = 100_000_000;
  expect(couple(low)).toMatchObject({ amount: gain, title: "자녀 공제는 배우자가 받는 게 나아요" });
  high.answers.spouseGross = 40_000_000;
  expect(couple(high)).toMatchObject({ amount: null, hint: "이대로 두세요" });
});

test("배우자가 따로 벌고 자녀가 있을 때만 묻는다", () => {
  expect(couple(worker(50_000_000))).toMatchObject({ amount: null, hint: "연봉을 적으면 계산돼요" });
  expect(couple(worker(50_000_000, 0))).toBeUndefined();
  for (const answers of [{ spouse: true }, { single: true }, { single: null }]) {
    const book = worker(50_000_000);
    Object.assign(book.answers, answers);
    expect(couple(book)).toBeUndefined();
  }
});
