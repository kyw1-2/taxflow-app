import { expect, test } from "vitest";
import { ingestPersonalTable, personalSavings, type TableRow, bundleHint, businessFilings, businessMaterialScope, changeProfile, createBook, calculatePersonal, cardDeduction, createDemoBook, createDemoPersonal, createPersonalBook, personalForms, settledRefund, lastYearIncomeDue, lateSales, noticeAhead, selectPeriod, settlePeriod } from "../index";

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

test("회사 연말정산이 끝나면 더 돌려받을 돈과 직접 신고하는 길을 보여 준다", () => {
  const book = createDemoPersonal("2026-12-31");
  const result = calculatePersonal(book);
  expect(result.filing).toBe("year_end");
  expect(settledRefund(book, result, "2027-02-28")).toBeNull();
  // 결정세액을 모르면 회사에서 이미 받은 환급을 또 받을 돈처럼 말하지 않는다.
  expect(settledRefund(book, result, "2027-03-01")).toEqual({ stage: "wait", due: "2027-05-31", amount: null });
  book.pays[0]!.settledTax = result.finalTax + 120_000;
  expect(settledRefund(book, result, "2027-05-01")).toEqual({ stage: "file", due: "2027-05-31", amount: 120_000 });
  expect(settledRefund(book, result, "2027-06-01")).toEqual({ stage: "claim", due: "2032-03-10", amount: 120_000 });
  expect(settledRefund(book, result, "2032-03-11")).toBeNull();
  const [form] = personalForms(book, "2027-05-10");
  expect(form).toMatchObject({ id: "deduction", settled: "file", due: "2027-05-31", result: { label: "더 돌려받을 소득세", amount: 120_000 } });
  expect(form!.notes.join()).not.toContain("회사마다 내는 날");
  expect(personalForms(book, "2027-02-10")[0]).toMatchObject({ due: "2027-02-10", result: { label: expect.not.stringContaining("더 돌려받을") } });
  book.pays[0]!.settledTax = result.finalTax - 1;
  expect(settledRefund(book, result, "2027-05-01")!.amount).toBe(0);
});

test("2027년에 쓴 돈은 바뀐 카드공제와 월세 한도로 계산한다", () => {
  const usage = { card: 20_000_000, debit: 0, cash: 0, culture: 1_000_000, market: 0, transit: 2_000_000 };
  // 총급여 8천만원: 문화체육 30%가 새로 붙고 대중교통은 신용카드 15%로 내려간다.
  expect(cardDeduction(usage, 80_000_000, 0, 2026).deduction).toBe(150_000 + 800_000);
  expect(cardDeduction(usage, 80_000_000, 0, 2027).deduction).toBe(300_000 + 300_000);
  // 추가 한도는 300만/200만원에서 200만/100만원으로 줄었다.
  const market = { card: 40_000_000, debit: 0, cash: 0, culture: 0, market: 10_000_000, transit: 0 };
  expect([2026, 2027].map(year => cardDeduction(market, 60_000_000, 0, year).deduction)).toEqual([6_000_000, 5_000_000]);
  expect([2026, 2027].map(year => cardDeduction(market, 80_000_000, 0, year).deduction)).toEqual([4_500_000, 3_500_000]);

  const run = (year: number) => {
    const book = createPersonalBook(`${year + 1}-01-10`);
    book.year = year;
    Object.assign(book.answers, { gross: 60_000_000, noHouse: true, job: "employee" });
    const item = { date: `${year}-05-01`, reason: "", docIds: [], source: "receipt" as const };
    book.items.push({ ...item, id: "a", name: "월세", category: "rent", pay: null, amount: 15_000_000 },
      { ...item, id: "b", name: "지하철", category: "transit", pay: "debit", amount: 1_000_000 });
    return calculatePersonal(book);
  };
  expect([run(2026).bases.rent, run(2027).bases.rent]).toEqual([10_000_000, 14_000_000]);
  expect([run(2026).card.usage.transit, run(2027).card.usage.debit]).toEqual([1_000_000, 1_000_000]);
  expect(run(2027).card.usage.transit).toBe(0);
});

test("카드 내역의 어린이 학원비를 따로 묶어 교육비로도 권하고, 2026년부터는 초등 2학년까지라고 알린다", () => {
  const year = (value: number) => {
    const book = createPersonalBook(`${value}-12-31`);
    Object.assign(book.answers, { job: "employee", gross: 50_000_000, withheld: 3_000_000, youngerChildren: 1 });
    return book;
  };
  const row = (merchant: string, total: number) => ({ date: "2026-05-02", merchant, hint: "", supply: total, vat: 0, total, direction: "purchase", evidence: "card" }) as TableRow;
  const book = year(2026);
  ingestPersonalTable(book, { rows: [row("한빛피아노학원", 150_000), row("튼튼태권도", 130_000), row("서울운전학원", 700_000), row("합성마트", 40_000)], skipped: 0 } as never, "d");
  expect(book.items.map(item => [item.name, item.amount])).toEqual([["학원비 2건", 280_000], ["카드 내역 2건", 740_000]]);
  const tip = (b: typeof book) => personalSavings(b, "2027-01-05").find(item => item.id === "academy");
  // 특별공제가 표준세액공제 13만원보다 적으면 학원비를 더해도 줄어드는 세금이 없어 권하지 않는다.
  expect(tip(book)).toBeUndefined();
  const give = (b: typeof book) => { b.items.push({ id: "g", docIds: [], date: `${b.year}-12-31`, category: "donation", pay: null, amount: 1_000_000, source: "manual", name: "", reason: "" }); return b; };
  give(book);
  expect(tip(book)).toMatchObject({ title: "어린 자녀 학원비 28만원을 교육비로도 넣기", amount: 42_000 });
  expect(tip(book)!.why).toContain("초등 2학년");
  expect(tip(give(year(2025)))!.why).not.toContain("초등 2학년");
  book.items.push({ id: "m", docIds: [], date: "2026-12-31", category: "educationChild", pay: null, amount: 280_000, source: "manual", name: "", reason: "" });
  expect(tip(book)).toBeUndefined();
});

test("산후조리원은 출산 한 번에 200만원까지 의료비로 세고, 간소화 의료비가 있으면 영수증을 겹쳐 세지 않는다", () => {
  const book = createPersonalBook("2026-12-31");
  Object.assign(book.answers, { job: "employee", gross: 50_000_000, withheld: 3_000_000, newborn: 1 });
  const add = (category: "postnatal" | "medicalSelf" | "donation", amount: number, source: "receipt" | "hometax" | "manual") =>
    book.items.push({ id: String(book.items.length), docIds: [], date: "2026-05-01", category, pay: source === "receipt" ? "card" : null, amount, source, name: "", reason: "" });
  add("donation", 1_000_000, "manual");
  // 연봉 5천만원의 3%인 150만원을 넘는 50만원의 15%
  expect(personalSavings(book, "2027-01-05").find(item => item.id === "postnatal")).toMatchObject({ amount: 75_000 });
  ingestPersonalTable(book, { rows: [{ date: "2026-05-02", merchant: "햇살산후조리원", hint: "", supply: 3_500_000, vat: 0, total: 3_500_000, direction: "purchase", evidence: "card" } as TableRow], skipped: 0 } as never, "d");
  const result = calculatePersonal(book);
  expect(result).toMatchObject({ sums: { postnatal: 3_500_000 }, credits: { medical: 75_000 }, card: { total: 3_500_000 } });
  expect(result.reviewReasons.join()).toContain("출산 한 번에 200만원");
  add("medicalSelf", 1_800_000, "hometax");
  expect(calculatePersonal(book)).toMatchObject({ credits: { medical: 45_000 } });
});
