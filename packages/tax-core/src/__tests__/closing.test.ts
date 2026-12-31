import { expect, it } from "vitest";
import { annualRange, businessFilings, businessForms, businessMaterialScope, calculateVat, createDemoBook, lateBusiness, simpleVat, vatPeriod } from "../index";
import { efileBlock } from "../../../../services/api/src/efile";

const shop = (closeDate: string, taxpayer: "general" | "simplified" | "exempt" = "general") => {
  const book = createDemoBook("2026-12-31");
  Object.assign(book.profile, { closeDate, taxpayer });
  book.entries = book.entries.filter(entry => !closeDate || entry.date <= closeDate);
  return book;
};

it("폐업하면 부가세는 폐업일까지 세고 다음 달 25일까지 신고한다", () => {
  expect(vatPeriod(shop("2026-10-15"))).toEqual({ start: "2026-07-01", end: "2026-10-15", due: "2026-11-25" });
  // 25일이 일요일이면 월요일까지다. 12월에 닫으면 다음 해 1월이다.
  expect(vatPeriod(shop("2026-09-30")).due).toBe("2026-10-26");
  expect(vatPeriod(shop("2026-12-05")).due).toBe("2027-01-25");
  const book = shop("2026-10-15"), vat = businessFilings(book).find(filing => filing.id === "vat")!;
  expect(vat).toMatchObject({ end: "2026-10-15", due: "2026-11-25" });
  expect(businessForms(book).find(form => form.id === "vat")!.due).toBe("2026-11-25");
  expect(calculateVat(book).review.join()).toContain("남은 재고와 장비");
  expect(lateBusiness(book, "vat", "2026-11-25")).toBeNull();
  expect(lateBusiness(book, "vat", "2026-11-26")).toMatchObject({ cut: 50 });
  expect(businessMaterialScope(book, "2026-11-01")!.end).toBe("2026-10-15");
  expect(efileBlock(book, "2026-11-01")).toContain("폐업");
});

it("닫은 뒤의 반기에는 부가세 신고가 없고 소득세만 남는다", () => {
  const book = shop("2026-05-20");
  expect(businessFilings(book).map(filing => filing.id)).toEqual(["income"]);
  expect(businessForms(book).some(form => form.id === "vat")).toBe(false);
  book.period = { year: 2026, half: 1 };
  expect(businessFilings(book)[0]).toMatchObject({ id: "vat", due: "2026-06-25" });
});

it("간이과세자는 한 해, 면세사업자는 다음 해 2월 10일 그대로다", () => {
  expect(annualRange(shop("2026-08-31", "simplified"))).toMatchObject({ end: "2026-08-31", due: "2026-09-25" });
  expect(annualRange(shop("2026-08-31", "exempt"))).toMatchObject({ end: "2026-08-31", due: "2027-02-10" });
  // 여덟 달 매출 3,300만원은 한 해로 치면 4,950만원이라 납부가 면제되지 않는다.
  const book = shop("2026-08-31", "simplified"), like = book.entries.find(entry => entry.direction === "sale")!;
  book.entries = [{ ...like, date: "2026-03-02", supply: 30_000_000, vat: 3_000_000, total: 33_000_000 }];
  expect(simpleVat(book).exempt).toBe(false);
  book.profile.closeDate = "";
  expect(simpleVat(book).exempt).toBe(true);
});

it("폐업일을 적지 않으면 그대로다", () => {
  expect(vatPeriod(shop(""))).toEqual({ start: "2026-07-01", end: "2026-12-31", due: "2027-01-25" });
});
