import { expect, it } from "vitest";
import { businessFilings, businessMaterialScope, createDemoBook, isFiled, lateBusiness, lateSales, markFiled } from "../index";

const shop = (half: 1 | 2 = 2) => { const book = createDemoBook("2026-12-31"); book.period = { year: 2026, half }; return book; };
const ids = (book: ReturnType<typeof shop>, today: string) => businessFilings(book, today).map(filing => filing.id);

it("부가세를 신고했다고 적으면 남은 소득세로 넘어가고, 되돌리면 돌아온다", () => {
  const book = shop();
  expect(ids(book, "2027-01-10")).toEqual(["vat", "income"]);
  markFiled(book, "vat", true);
  expect(ids(book, "2027-01-10")).toEqual(["income", "vat"]);
  expect(businessMaterialScope(book, "2027-01-10")!.from).toBe("2026-01-01");
  expect(lateSales(book, "2027-01-10")).toBeNull();
  markFiled(book, "vat", false);
  expect(ids(book, "2027-01-10")).toEqual(["vat", "income"]);
});

it("상반기를 마치면 하반기 장부로 넘어가고 상반기에는 표시가 남는다", () => {
  const book = shop(1);
  markFiled(book, "vat", true);
  expect(book.period).toEqual({ year: 2026, half: 2 });
  expect(isFiled(book, "vat")).toBe(false);
  book.period = { year: 2026, half: 1 };
  expect(isFiled(book, "vat")).toBe(true);
  // 해가 끝나지 않았으면 소득세를 앞세우지 않는다.
  expect(ids(book, "2026-07-20")).toEqual(["vat", "income"]);
});

it("신고한 것은 늦었다고 하지 않고, 금액도 바꾸지 않는다", () => {
  const book = shop(), before = businessFilings(book).map(filing => filing.amount);
  expect(lateBusiness(book, "income", "2027-06-10")).not.toBeNull();
  markFiled(book, "income", true);
  expect(lateBusiness(book, "income", "2027-06-10")).toBeNull();
  expect(ids(book, "2027-06-10")).toEqual(["income", "vat"]);
  expect(businessFilings(book).map(filing => filing.amount)).toEqual(before);
});
