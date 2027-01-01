import { expect, test } from "vitest";
import { calculateIncome, calculatePersonal, createBook, createPersonalBook, type Entry, type PersonalBook } from "../index";

// 소득세법 시행령 제118조의3: 공제받지 못한 연금계좌 납입액은 다음 해 납입으로 돌릴 수 있다.
const personal = (gross: number, savings: number) => {
  const book = createPersonalBook("2026-12-31");
  Object.assign(book.answers, { job: "employee", gross, withheld: 0 });
  book.items.push({ id: "p", docIds: [], category: "pensionSavings", pay: null, date: "2026-12-31", name: "", amount: savings, source: "manual", reason: "" } as unknown as PersonalBook["items"][number]);
  return calculatePersonal(book).reviewReasons.find(reason => reason.includes("연금저축·IRP에 넣은"));
};
const business = (income: number, savings: number) => {
  const book = createBook("2026-12-31");
  book.profile.taxpayer = "exempt";
  book.entries = [{ id: "s", docIds: [], date: "2026-05-01", merchant: "합성", direction: "sale", evidence: "invoice", account: "sales",
    use: "business", reason: "", supply: income, vat: 0, total: income } as Entry];
  book.answers.pensionSavings = savings;
  return calculateIncome(book).review.find(reason => reason.includes("연금저축·IRP에 넣은"));
};

test("한도를 넘었거나 낼 세금이 없어 못 받은 연금 납입액은 다음 해로 돌릴 수 있다고 알린다", () => {
  for (const note of [personal, business]) {
    expect(note(60_000_000, 6_000_000)).toBeUndefined();
    expect(note(60_000_000, 10_000_000)).toContain("10,000,000원 중 4,000,000원은");
    expect(note(5_000_000, 3_000_000)).toMatch(/넣은 3,000,000원(은| 중 (?!3,000,000)[\d,]+원은) 이번에 공제받지 못했어요/);
  }
});
