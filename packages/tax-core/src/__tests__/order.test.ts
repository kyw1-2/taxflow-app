import { expect, it } from "vitest";
import {
  calculatePersonal, createPersonalBook, ingestPersonal, removePersonalDoc, type Extraction,
} from "../index";

const today = "2026-10-05";
const stub: Extraction = { type: "wage_statement", merchant: "합성", evidence: "etc", date: today, supply: 0, vat: 0, total: 0, hint: "" };
const wage = { payer: "예시회사", gross: 40000000, tax: 2000000, pension: 0, health: 0, employment: 0 };
function payroll(ids: string[]) {
  const book = createPersonalBook(today);
  const docs: Record<string, Extraction> = {
    a: { ...stub, pay: wage },
    b: { ...stub, pay: { ...wage, settledTax: 0, pension: 1000000 } },
    c: { ...stub, pay: { ...wage, settledTax: 150000, pension: 1000000 } },
    f: { ...stub, type: "freelance_statement", pay: { ...wage, gross: 1000000, tax: 30000 } },
  };
  for (const id of ids) ingestPersonal(book,docs[id]!,id,today);
  return book;
}

it("중복 급여의 결정세액 0원과 국민연금은 순서와 무관", () => {
  const book = payroll(["a","b","f"]);
  expect(calculatePersonal(book)).toMatchObject({ withheld: 30000, deductions: { pension: 1000000 } });
  expect(calculatePersonal(book)).toEqual(calculatePersonal(payroll(["f","b","a"])));
  removePersonalDoc(book,"b");
  expect(calculatePersonal(book)).toEqual(calculatePersonal(payroll(["a","f"])));
});

it("서로 다른 근로 결정세액은 원본 대조 후 사용", () => {
  const book = payroll(["b","c","f"]);
  expect(book.pays[0]?.check).toBeTruthy();
  expect(calculatePersonal(book)).toEqual(calculatePersonal(payroll(["c","b","f"])));
  removePersonalDoc(book,"c");
  expect(calculatePersonal(book)).toEqual(calculatePersonal(payroll(["b","f"])));
});
