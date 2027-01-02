import { it, expect } from "vitest";
import { gainOf } from "../../../../apps/web/src/lib/gain";
import { calculatePersonal, createPersonalBook } from "../index";

// upload.tsx는 부호 있는 gainOf의 합계가 1원 이상일 때만 문구를 표시한다.
function box(year, answers = {}) {
  const personal = createPersonalBook(`${year}-12-20`);
  Object.assign(personal.answers, { job: "employee", gross: 40_000_000, ...answers });
  return { mode: "personal", personal };
}

it.each([2025, 2026])("%i년: 같은 소득의 결정세액 감소만 양수, 증가하면 이전 절세액을 상쇄한다", year => {
  const before = box(year), after = box(year, { married: true, withheld: 900_000 });
  expect(gainOf(before, after)).toBe(500_000);
  expect(gainOf(after, before)).toBe(-500_000);
  expect(gainOf(before, before)).toBe(0);
  const low = box(year, { gross: 5_000_000 });
  expect(gainOf(low, box(year, { gross: 5_000_000, married: true }))).toBe(0);
});

it.each([2025, 2026])("%i년: 미상인 기납부세액이 밝혀지거나 환급액만 달라져도 절세가 아니다", year => {
  const both = { job: "both", freelanceNet: 9_670_000, freelanceNetRate: "3.3" };
  const old = box(year, both), paid = box(year, { ...both, withheld: 4_000_000 });
  expect(calculatePersonal(old.personal).paidUnknown).toBe(true);
  expect(calculatePersonal(paid.personal).refund).toBeGreaterThan(0);
  expect(gainOf(old, paid)).toBe(0);
  expect(gainOf(box(year, { ...both, withheld: 0 }), paid)).toBe(0);
});

it("월급·3.3% 중 한쪽이라도 바뀌거나 연도·예시가 바뀌면 세금이 줄어도 비교하지 않는다", () => {
  const both = { job: "both", freelanceNet: 9_670_000, freelanceNetRate: "3.3" };
  const before = box(2026, both);
  for (const after of [box(2026, { ...both, gross: 32_000_000 }), box(2026, { ...both, freelanceNet: 967_000 }),
    box(2025, { ...both, married: true })]) {
    expect(calculatePersonal(after.personal).finalTax).toBeLessThan(calculatePersonal(before.personal).finalTax);
    expect(gainOf(before, after)).toBe(0);
  }
  before.personal.demo = true;
  expect(gainOf(before, box(2026, { ...both, married: true }))).toBe(0);
});
