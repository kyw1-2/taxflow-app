import { expect, it } from "vitest";
import { addEntries, calculateIncome, createBook, entriesFromTable, parseTable } from "../index";

const day = "2026-10-13";
it.each([
  ["달그물전자", "개인용 냉장고", 1_580_000, 0],
  ["연두선문구", "자녀 학용품", 15_000, 0],
  ["비단언덕호텔", "가족여행", 430_000, 0],
  ["연두선문구", "사무실 복사지", 15_000, 15_000],
  ["비단언덕호텔", "출장 숙박", 430_000, 430_000],
] as const)("카드 %s %s: 개인 지출과 업무 비용 구분", (name, memo, total, expense) => {
  const b = createBook(day);
  const table = parseTable([["이용일", "가맹점명", "메모", "이용금액"], [day, name, memo, total]], "카드이용내역.xlsx")!;
  addEntries(b, entriesFromTable(b, table.rows, "card"));
  expect(calculateIncome(b).expenseTotal).toBe(expense);
});

it.each([
  ["유리숲의원", "비급여 진료비", 0], ["둥근채", "자택 월세", 0], ["하늘창", "주택담보대출이자", 0],
  ["가상별", "직원 급여", 800_000], ["둥근채", "사무실 월세", 800_000], ["이미용실장", "직원 급여", 800_000],
] as const)("통장 %s %s: 급여·임대료와 가계비 구분", (name, memo, expense) => {
  const b = createBook(day);
  const table = parseTable([["거래일시", "수취인", "적요", "출금", "입금"], [day, name, memo, 800_000, 0]], "통장.xlsx")!;
  addEntries(b, entriesFromTable(b, table.rows, "bank"));
  expect(calculateIncome(b).expenseTotal).toBe(expense);
});
