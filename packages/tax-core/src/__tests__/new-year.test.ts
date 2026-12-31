import { expect, test } from "vitest";
import { bundleHint, businessFilings, businessMaterialScope, changeProfile, createBook, createDemoBook, createPersonalBook, lastYearIncomeDue, lateSales, noticeAhead, selectPeriod, settlePeriod } from "../index";

const ids = (type: "general" | "simplified" | "exempt", today: string) => {
  const book = createDemoBook("2026-12-31");
  book.profile.taxpayer = type;
  return businessFilings(book, today).map(filing => filing.id);
};

test("해가 바뀌고 앞선 기한이 지나면 종합소득세가 먼저 나온다", () => {
  for (const [type, id, last, after] of [["general", "vat", "2027-01-25", "2027-01-26"], ["simplified", "vat-simple", "2027-01-25", "2027-01-26"],
    ["exempt", "exempt-status", "2027-02-10", "2027-02-11"]] as const) {
    expect(ids(type, "2026-12-31"), type).toEqual([id, "income"]);
    expect(ids(type, last), type).toEqual([id, "income"]);
    expect(ids(type, after), type).toEqual(["income", id]);
  }
});

test("같은 해의 상반기 기한이 지난 것만으로는 순서를 바꾸지 않는다", () => {
  const book = createDemoBook("2026-12-31");
  selectPeriod(book, { year: 2026, half: 1 });
  expect(businessFilings(book, "2026-08-20")[0]!.id).toBe("vat");
  expect(businessFilings(book, "2027-01-06")[0]!.id).toBe("vat");
  expect(businessFilings(book, "2027-01-26")[0]!.id).toBe("income");
});

test("올해 자료로 넘어간 뒤에도 지난해 종합소득세 기한을 알린다", () => {
  const book = createDemoBook("2026-12-31");
  delete book.autoPeriod;
  expect(lastYearIncomeDue(book, "2027-02-20")).toBeNull();
  selectPeriod(book, book.period, true);
  book.entries.push({ ...book.entries.find(entry => !entry.check)!, id: "new", date: "2027-02-15" });
  settlePeriod(book, "2027-02-20");
  expect(book.period).toEqual({ year: 2027, half: 1 });
  expect(lastYearIncomeDue(book, "2027-02-20")).toBe("2027-05-31");
  expect(lastYearIncomeDue(book, "2027-05-31")).toBe("2027-05-31");
  expect(lastYearIncomeDue(book, "2027-06-01")).toBeNull();
  book.entries = book.entries.filter(entry => entry.date.startsWith("2027"));
  expect(lastYearIncomeDue(book, "2027-02-20")).toBeNull();
});

test("간소화 자료가 열리는 날과 확정되는 날을 알린다", () => {
  expect(bundleHint(2026, "2026-12-31")).toBe("2027년 1월 15일부터 받을 수 있어요");
  expect(bundleHint(2026, "2027-01-14")).toBe("1월 15일부터 받을 수 있어요");
  expect(bundleHint(2026, "2027-01-15")).toBe("1월 20일부터 확정 자료가 나와요");
  expect(bundleHint(2026, "2027-01-20")).toBeUndefined();
  expect(bundleHint(2025, "2027-01-03")).toBeUndefined();
});

test("홈택스에 마지막 달 매출이 다 나오기 전에는 한 번 더 받으라고 한다", () => {
  const book = createDemoBook("2026-12-31");
  expect(lateSales(book, "2026-12-31")).toBeNull();
  expect(lateSales(book, "2027-01-03")).toBe("12월 카드 매출은 1월 15일쯤, 배달앱·간편결제처럼 대행사를 거친 매출은 17일쯤 홈택스에 다 나와요. 그 뒤에 한 번 더 받아 주세요.");
  expect(lateSales(book, "2027-01-15")).toMatch(/^배달앱·간편결제처럼 대행사를 거친 매출은 1월 17일쯤/);
  expect(lateSales(book, "2027-01-17")).toBeNull();
  selectPeriod(book, { year: 2026, half: 1 });
  expect(lateSales(book, "2026-07-02")).toMatch(/^6월 카드 매출은 7월 15일쯤/);
  book.profile.taxpayer = "exempt";
  expect(lateSales(book, "2026-07-02")).toBeNull();
  expect(lateSales(book, "2027-01-03")).toMatch(/^12월 카드 매출은/);
  for (const entry of book.entries) if (entry.direction === "sale") Object.assign(entry, { evidence: "invoice", electronic: true, sales: undefined });
  expect(lateSales(book, "2027-01-03")).toBeNull();
});

test("아무것도 올리지 않은 장부에도 지난해 종합소득세 기한을 알린다", () => {
  const book = createBook("2027-03-02");
  expect(lastYearIncomeDue(book, "2027-03-02")).toBe("2027-05-31");
  expect(lastYearIncomeDue(book, "2027-06-01")).toBeNull();
  book.profile.openDate = "2027-02-01";
  expect(lastYearIncomeDue(book, "2027-03-02")).toBeNull();
});

test("지난해 부가세 기한이 지나면 종합소득세에 쓸 한 해 자료를 받으라고 한다", () => {
  const book = createDemoBook("2026-12-31");
  expect(businessMaterialScope(book, "2027-01-25")).toMatchObject({ from: "2026-07-01", end: "2026-12-31" });
  expect(businessMaterialScope(book, "2027-01-26")).toMatchObject({ from: "2026-01-01", end: "2026-12-31" });
  selectPeriod(book, { year: 2026, half: 1 });
  expect(businessMaterialScope(book, "2026-08-10")).toMatchObject({ from: "2026-01-01", end: "2026-06-30" });
});

test("아직 오지 않은 고지서의 금액은 묻지 않는다", () => {
  const book = createBook("2027-02-01");
  expect(noticeAhead(book, "vatPrepaid", "2027-03-31")).toBe(true);
  expect(noticeAhead(book, "vatPrepaid", "2027-04-01")).toBe(false);
  expect(noticeAhead(book, "incomePrepaid", "2027-10-31")).toBe(true);
  expect(noticeAhead(book, "incomePrepaid", "2028-05-01")).toBe(false);
  expect(noticeAhead(book, "yellowUmbrella", "2027-02-01")).toBe(false);
  book.profile.taxpayer = "simplified";
  expect(noticeAhead(book, "vatPrepaid", "2027-06-30")).toBe(true);
});

test("2월 초에 면세사업자로 바꾼 빈 장부는 지난해 사업장현황을 연다", () => {
  const open = (today: string) => {
    const book = createBook(today);
    changeProfile(book, { taxpayer: "exempt" });
    settlePeriod(book, today);
    return book.period.year;
  };
  expect(open("2027-02-01")).toBe(2026);
  expect(open("2027-02-10")).toBe(2026);
  expect(open("2027-02-11")).toBe(2027);
});

test("5월 31일이 주말이면 다음 영업일까지 지난해 종합소득세를 연다", () => {
  expect(createPersonalBook("2026-06-01").year).toBe(2025);
  expect(createPersonalBook("2026-06-02").year).toBe(2026);
  expect(createPersonalBook("2027-06-01").year).toBe(2027);
});
