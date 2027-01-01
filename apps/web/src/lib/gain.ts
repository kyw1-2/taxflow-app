import { calculatePersonal, calculateVat, type PersonalReturn, yearTax } from "@taxflow/tax-core";
import type { Box } from "./box";

/** 번 돈이 그대로인지 */
const samePay = (a: PersonalReturn, b: PersonalReturn) => a.gross === b.gross && a.freelance === b.freelance && a.other.gross === b.other.gross;

/** 좋아진 만큼. 예시 자료를 보던 중이면 비교할 값이 없다. */
export function gainOf(before: Box, after: Box): number {
  if (after.mode === "personal") {
    if (before.personal.demo || before.personal.year !== after.personal.year) return 0;
    // 소득이나 이미 낸 세금을 새로 안 것은 절세가 아니다. 같은 소득에서 줄어든 세금만 센다.
    const [old, now] = [calculatePersonal(before.personal), calculatePersonal(after.personal)];
    return old.ready && samePay(old, now) ? yearTax(old) - yearTax(now) : 0;
  }
  if (before.business.profile.taxpayer !== "general" || after.business.profile.taxpayer !== "general") return 0;
  const { period } = after.business;
  return before.business.demo ? 0 : calculateVat(before.business, period).payable - calculateVat(after.business, period).payable;
}

/** 파일을 이어서 올릴 때의 합. 도중에 소득이 바뀌면 앞에서 센 만큼은 더는 맞지 않아 다시 센다. */
export function addGain(total: number, before: Box, after: Box): number {
  if (after.mode === "personal") {
    const [old, now] = [calculatePersonal(before.personal), calculatePersonal(after.personal)];
    if (before.personal.year !== after.personal.year || !samePay(old, now)) return 0;
  }
  return total + gainOf(before, after);
}
