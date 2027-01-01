import { expect, test } from "vitest";
import { buildSavings, createBook, finishChore, payReport, withholding, type Entry } from "../index";

const pay = (id: string, date: string, total = 2_000_000, patch: Partial<Entry> = {}): Entry => ({ id, docIds: [], date, direction: "purchase", merchant: "직원 급여", evidence: "none" as Entry["evidence"],
  electronic: false, account: "payroll", use: "business", reason: "", supply: total, vat: 0, total, ...patch });
const book = (...entries: Entry[]) => Object.assign(createBook("2026-12-31"), { entries });

test("급여가 있으면 그때 낼 명세서와 기한을 알린다", () => {
  const paid = book(pay("a", "2026-03-25"), pay("b", "2026-08-25"), pay("c", "2026-12-25"), pay("x", "2026-11-25", 9_000_000, { check: "확인" }), pay("y", "2026-11-25", 9_000_000, { use: "personal" }));
  // 2027-01-31은 일요일이라 2월 1일까지다.
  expect(payReport(paid, "2027-01-01")).toEqual({ name: "간이지급명세서", from: "2026-07-01", to: "2026-12-31", due: "2027-02-01", paid: 4_000_000, penalty: 10_000 });
  expect(payReport(paid, "2027-02-01")).toMatchObject({ name: "간이지급명세서" });
  expect(payReport(paid, "2027-02-02")).toEqual({ name: "지급명세서", from: "2026-01-01", to: "2026-12-31", due: "2027-03-10", paid: 6_000_000, penalty: 60_000 });
  expect(payReport(paid, "2026-07-15")).toMatchObject({ due: "2026-07-31", paid: 2_000_000 });
  for (const day of ["2026-06-30", "2026-08-01", "2026-12-31", "2027-03-11"]) expect(payReport(paid, day), day).toBeNull();
  expect(payReport(book(), "2027-01-15")).toBeNull();
  const tip = buildSavings(paid, "2027-01-15").find(saving => saving.id === "pay-report")!;
  expect(tip).toMatchObject({ title: "2월 1일까지 급여 간이지급명세서 내기", deadline: "2027-02-01", amount: null });
  expect(tip.why).toBe("7~12월에 급여 400만원을 줬어요. 내지 않으면 가산세 10,000원이 붙어요.");
});

test("지난달 급여가 있으면 이달 10일까지 낼 원천세를 알린다", () => {
  const paid = book(pay("a", "2026-12-25"), pay("b", "2027-02-28"), pay("x", "2027-01-25", 9_000_000, { check: "확인" }));
  // 2027-01-10은 일요일이라 11일까지다.
  expect(withholding(paid, "2027-01-01")).toEqual({ from: "2026-12", to: "2026-12", due: "2027-01-11", paid: 2_000_000 });
  expect(withholding(paid, "2027-01-12")).toBeNull();
  expect(withholding(paid, "2027-02-05")).toBeNull();
  expect(withholding(paid, "2027-03-10")).toMatchObject({ from: "2027-02", to: "2027-02", due: "2027-03-10" });
  const tip = buildSavings(paid, "2027-01-05").find(saving => saving.id === "withholding")!;
  expect(tip).toMatchObject({ title: "1월 11일까지 급여에서 뗀 세금 내기", deadline: "2027-01-11", amount: null });
  expect(tip.why).toBe("12월에 급여 200만원을 줬어요. 늦으면 뗀 세금의 3%에 하루씩 이자가 더 붙어요.");
});

test("반년에 한 번 내는 가게에는 1월과 7월에만 반년 치를 알린다", () => {
  const paid = book(pay("a", "2026-06-25"), pay("b", "2026-08-25"), pay("c", "2026-12-25"), pay("d", "2027-02-25"));
  paid.profile.payTax = "half";
  expect(withholding(paid, "2027-01-05")).toEqual({ from: "2026-07", to: "2026-12", due: "2027-01-11", paid: 4_000_000 });
  expect(withholding(paid, "2027-03-05")).toBeNull();
  expect(withholding(paid, "2027-07-12")).toEqual({ from: "2027-01", to: "2027-06", due: "2027-07-12", paid: 2_000_000 });
  expect(buildSavings(paid, "2027-01-05").find(saving => saving.id === "withholding")!.why).toContain("7~12월에 급여 400만원");
});

test("마쳤다고 적은 일은 그 기한만 사라진다", () => {
  const paid = book(pay("a", "2026-12-25"), pay("b", "2027-01-25"));
  const ids = (day: string) => buildSavings(paid, day).filter(saving => saving.deadline).map(saving => saving.id);
  expect(ids("2027-01-05")).toEqual(expect.arrayContaining(["withholding", "pay-report"]));
  finishChore(paid, "withholding", "2027-01-05");
  expect(ids("2027-01-05")).not.toContain("withholding");
  expect(ids("2027-01-05")).toContain("pay-report");
  expect(ids("2027-02-05")).toContain("withholding");
});
