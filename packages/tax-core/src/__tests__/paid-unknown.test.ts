import { expect, it } from "vitest";
import { calculatePersonal, createDemoPersonal, createPersonalBook } from "../index";

it("월급에서 뗀 세금을 모르면 더 낼 세금이라고 하지 않는다", () => {
  const book = createPersonalBook("2026-12-31");
  expect(calculatePersonal(book).paidUnknown, "소득을 모를 때").toBe(false);
  book.answers.job = "employee";
  book.answers.gross = 42_000_000;
  expect(calculatePersonal(book)).toMatchObject({ ready: true, paidUnknown: true });
  // 0원이라고 답한 것은 모르는 것과 다르다.
  book.answers.withheld = 0;
  expect(calculatePersonal(book).paidUnknown).toBe(false);
  // 원천징수영수증이나 급여명세서가 있으면 거기서 읽는다.
  expect(calculatePersonal(createDemoPersonal("2026-12-31")).paidUnknown).toBe(false);
});
