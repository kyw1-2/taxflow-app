import { expect, test } from "vitest";
import { buildSavings, createBook, createPersonalBook, personalSavings, type Entry, type PersonalBook, type Saving } from "../index";

const today = "2026-11-01";
const offer = (list: Saving[], id: string) => list.find(item => item.id === id);
const shop = (income: number, wageGross: number | null = null) => {
  const book = createBook(today);
  book.profile.taxpayer = "exempt";
  book.entries = [{ id: "s", docIds: [], date: "2026-05-01", merchant: "합성", direction: "sale", evidence: "invoice", account: "sales",
    use: "business", reason: "", supply: income, vat: 0, total: income } as Entry];
  book.answers.wageGross = wageGross;
  return book;
};
const free = (gross: number) => {
  const book = createPersonalBook(today);
  Object.assign(book.answers, { job: "freelancer", freelanceCode: "940909", bigFreelance: false });
  book.pays.push({ id: "f", docIds: [], kind: "freelance", date: "2026-10-31", payer: "합성", gross, tax: 0, pension: 0, health: 0, employment: 0 } as unknown as PersonalBook["pays"][number]);
  return book;
};

test("연금은 세금을 0원으로 만드는 데까지만 더 넣으라고 권한다", () => {
  const small = offer(buildSavings(shop(5_000_000), today), "pension")!;
  // 산출세액 21만원 − 표준세액공제 7만원 − 전자신고 1만원 = 13만원, 13만원 ÷ 15% = 87만원(만원 단위 올림)
  expect(small).toMatchObject({ title: "연금저축·IRP 87만원 더 넣기", amount: 130_000 });
  expect(offer(buildSavings(shop(80_000_000), today), "pension")!.title).toBe("연금저축·IRP 900만원 더 넣기");
});

test("노란우산 한도는 월급을 뺀 사업소득으로 정하고, 소득보다 많이 권하지 않는다", () => {
  // 사업소득 3,000만원이면 600만원. 월급까지 더한 소득이면 400만원이 된다.
  expect(offer(buildSavings(shop(30_000_000, 60_000_000), today), "yellow-umbrella")!.title).toBe("노란우산 600만원 더 넣기");
  expect(offer(buildSavings(shop(2_000_000, 60_000_000), today), "yellow-umbrella")!.title).toBe("노란우산 200만원 더 넣기");
});

test("3.3% 프리랜서에게도 노란우산을 권한다", () => {
  const tip = offer(personalSavings(free(60_000_000), today), "yellow-umbrella")!;
  expect(tip.title).toBe("노란우산 600만원 더 넣기");
  expect(tip.amount).toBeGreaterThan(0);
  const paid = free(60_000_000);
  paid.items.push({ id: "y", docIds: [], category: "yellowUmbrella", pay: null, date: "2026-05-01", name: "", amount: 6_000_000, source: "manual", reason: "" } as unknown as PersonalBook["items"][number]);
  expect(offer(personalSavings(paid, today), "yellow-umbrella")).toBeUndefined();
  const employee = createPersonalBook(today);
  Object.assign(employee.answers, { job: "employee", gross: 60_000_000, withheld: 0 });
  expect(offer(personalSavings(employee, today), "yellow-umbrella")).toBeUndefined();
});
