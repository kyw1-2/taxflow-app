import { expect, it } from "vitest";
import {
  bookkeepingDuty, buildSavings, businessFilings, businessForms, certifiedDuty, calculateIncome, calculateVat, createBook, incomeTaxOn, createPersonalBook, personalSavings, type Book, type Entry,
} from "../index";

const today = "2026-10-01";
function entry(supply: number, patch: Partial<Entry> = {}): Entry {
  const vat = Math.floor(supply / 10);
  return { id: "e", docIds: [], date: today, merchant: "합성", direction: "purchase", evidence: "card",
    account: "goods", use: "business", reason: "", supply, vat, total: supply + vat, ...patch };
}
function business(sales = 50_000_000) {
  const book = createBook(today);
  book.entries.push(entry(sales, { direction: "sale", account: "sales" }));
  return book;
}
const find = (book: Book, id: string) => buildSavings(book, today).find(s => s.id === id);
const burden = (book: Book) => calculateIncome(book).finalTax + calculateVat(book).payable;

it("전자신고 미선택·과거 신고일·실제 적용액", () => {
  const book = business();
  book.answers.selfFiling = false;
  expect(find(book, "efile")).toBeUndefined();
  book.answers.selfFiling = true;
  book.period.year = 2025;
  book.entries[0]!.date = "2025-12-01";
  expect(find(book, "efile")?.amount).toBe(20000);
  book.answers.selfFiling = false;
  const without = burden(book);
  book.answers.selfFiling = true;
  expect(find(book, "efile")?.amount).toBe(without - burden(book));
});

it("자녀 답변의 기본공제와 IRP 잔액의 끝수", () => {
  const book = business();
  const gain = (patch: Partial<Book["answers"]>) => calculateIncome(book).finalTax
    - calculateIncome({ ...book, answers: { ...book.answers, ...patch } }).finalTax;
  expect(find(book,"children")?.amount).toBe(gain({ children: 1 }));
  book.answers.children = 1;
  expect(find(book,"dependents")?.amount).toBe(gain({ dependents: 2 }));
  book.answers.pensionSavings = 6000000;
  book.answers.retirementPension = 2999999;
  expect(find(book,"pension")?.amount).toBe(gain({ retirementPension: 3000000 }));
  book.answers.retirementPension = 3000000;
  expect(find(book,"pension")).toBeUndefined();
});

it("증빙 전환은 비용 감소와 불공제까지 반영", () => {
  const book = business();
  const buy = entry(10000,{ evidence: "cash_receipt_personal" });
  book.entries.push(buy);
  const before = burden(book);
  const proposed = find(book,"cash-receipt-switch");
  buy.evidence = "cash_receipt";
  expect(proposed?.amount).toBe(before - burden(book));
  buy.evidence = "cash_receipt_personal";
  buy.vatBlocked = "불공제";
  expect(find(book,"cash-receipt-switch")).toBeUndefined();
});

it("업무용 전환은 한도와 실제 공제 여부로 계산", () => {
  const book = business();
  const buy = entry(10000,{ use: "ask", account: "vehicle" });
  book.entries.push(buy);
  const before = burden(book);
  const proposed = find(book,"review");
  buy.use = "business";
  expect(proposed?.amount).toBe(before - burden(book));
  buy.use = "ask";
  buy.account = "asset";
  buy.vatBlocked = "불공제";
  // 100만원 이하 장비는 산 해에 전부 비용이다 (소득세법 시행령 제67조④).
  expect(find(book,"review")?.amount).toBe(1_650);
});

it("미확인 증빙의 부가세는 임의 추산하지 않는다", () => {
  const book = business();
  book.entries.push(entry(11000,{ vatMissing: true, vat: 0, total: 11000 }));
  expect(find(book,"card-vat-missing")?.amount).toBeNull();
  book.entries.push(entry(44000,{ vat: 0, total: 44000, evidence: "simple_receipt" }));
  expect(find(book,"simple-receipt")?.amount).toBeNull();
});

it("결정세액 0원일 때 추가 소비를 권하지 않는다", () => {
  const book = createPersonalBook(today);
  book.answers.gross = 5000000;
  expect(personalSavings(book,today).filter(s => s.state !== "done")).toEqual([]);
});

it("선택한 연도보다 나중인 개업일로 창업감면을 권하지 않는다", () => {
  const book = business();
  book.profile.openDate = "2027-01-01";
  book.profile.address = "대전";
  expect(find(book,"startup")).toBeUndefined();
});

it("복식부기 의무자를 업종과 지난해 매출로 가린다", () => {
  const duty = (bizType: string, sales: Record<number, number>, openDate = "2015-01-01", bizItem = "") => {
    const book = business();
    Object.assign(book.profile, { bizType, bizItem, openDate });
    const like = book.entries[0]!;
    book.entries = Object.entries(sales).map(([year, supply]) => ({ ...like, id: year, date: `${year}-08-01`, direction: "sale", account: "sales", supply, vat: 0, total: supply, check: undefined }));
    return bookkeepingDuty(book, 2026);
  };
  // 소득세법 시행령 제208조⑤2 나목 1억5천만원, 다목 7,500만원, 가목 3억원
  expect(duty("음식점업", { 2025: 150_000_000, 2026: 10 }).kind).toBe("double");
  expect(duty("음식점업", { 2025: 149_999_999, 2026: 10 }).kind).toBe("simple");
  expect(duty("부동산업", { 2025: 75_000_000 }, undefined, "비주거용 건물 임대업").kind).toBe("double");
  expect(duty("도매 및 소매업", { 2025: 200_000_000 }).kind).toBe("simple");
  expect(duty("음식점업", { 2025: 100_000_000 }, undefined, "커피전문점").kind).toBe("simple");
  // 여러 업종이면 높은 기준을 넘어야 확실하다.
  expect(duty("소매업, 서비스업", { 2025: 200_000_000 }).kind).toBe("maybe");
  // 지난해 자료가 없으면 확인만 권하고, 올해 연 가게는 간편장부다.
  expect(duty("음식점업", { 2026: 200_000_000 }).kind).toBe("maybe");
  const full = business(); full.profile.bizType = "음식점업"; full.profile.openDate = "2015-01-01";
  full.entries = [...Array(12)].map((_, i) => ({ ...full.entries[0]!, id: `m${i}`, date: `2025-${String(i + 1).padStart(2, "0")}-10`, supply: 10_000_000 }));
  full.entries.push({ ...full.entries[0]!, id: "now", date: "2026-08-01", supply: 160_000_000 });
  // 지난해 열두 달이 다 있고 기준 아래면 묻지 않고, 다음 해만 알린다.
  expect(bookkeepingDuty(full, 2026)).toMatchObject({ kind: "simple", note: expect.stringContaining("2027년") });
  expect(calculateIncome(full, 2026).review.join()).not.toContain("복식부기");
  expect(duty("음식점업", { 2026: 200_000_000 }, "2026-03-01")).toMatchObject({ kind: "simple", note: expect.stringContaining("2027년 장부부터") });
  expect(duty("서비스업", { 2026: 10 }, "2026-03-01", "세무사업").kind).toBe("double");
});

it("매출이 큰 사업자에게 성실신고확인서와 6월 말 기한을 알린다", () => {
  const shop = (bizType: string, supply: number, bizItem = "") => {
    const book = business();
    Object.assign(book.profile, { bizType, bizItem, openDate: "2015-01-01" });
    book.entries = [{ ...book.entries[0]!, id: "big", date: "2026-08-01", direction: "sale", account: "sales", supply, vat: 0, total: supply, check: undefined }];
    return book;
  };
  const sure = (...args: Parameters<typeof shop>) => certifiedDuty(shop(...args), 2026)?.sure;
  // 소득세법 시행령 제133조①: 도소매 15억원, 음식점 7억5천만원, 서비스업 5억원
  expect([sure("도매 및 소매업", 1_499_999_999), sure("도매 및 소매업", 1_500_000_000)]).toEqual([undefined, true]);
  expect([sure("음식점업", 749_999_999, "한식"), sure("음식점업", 750_000_000, "한식")]).toEqual([undefined, true]);
  expect([sure("보건업", 499_999_999, "치과의원"), sure("보건업", 500_000_000, "치과의원")]).toEqual([undefined, true]);
  expect(sure("소매업, 서비스업", 600_000_000)).toBe(false);
  const book = shop("음식점업", 800_000_000, "한식");
  expect(calculateIncome(book, 2026).review.join()).toContain("성실신고확인서");
  expect(businessForms(book).find(form => form.id === "income")!.due).toBe("2027-06-30");
  expect(businessFilings(book).find(item => item.id === "income")!.due).toBe("2027-06-30");
  expect(businessFilings(shop("음식점업", 700_000_000, "한식")).find(item => item.id === "income")!.due).toBe("2027-05-31");
});

it("못 받은 외상값 안내는 세금계산서로 파는 일반과세자에게만", () => {
  const book = business();
  expect(find(book, "bad-debt")).toBeUndefined();
  book.entries[0]!.evidence = "tax_invoice";
  expect(find(book, "bad-debt")).toMatchObject({ amount: null, state: "check" });
  book.profile.taxpayer = "simplified";
  expect(find(book, "bad-debt")).toBeUndefined();
});

it("고용 세액공제 안내는 급여가 나간 해에만, 지역에 맞는 금액으로", () => {
  const book = business(200_000_000);
  expect(find(book, "hiring")).toBeUndefined();
  book.entries.push(entry(20_000_000, { id: "p", account: "payroll", vat: 0, total: 20_000_000 }));
  expect(find(book, "hiring")!.why).toContain("400만~700만원");
  book.profile.address = "대전광역시 유성구";
  expect(find(book, "hiring")!.hint).toBe("한 명에 700만원부터");
  book.profile.address = "경기도 수원시";
  expect(find(book, "hiring")!.why).toContain("한 명에 400만원, 34세까지의 정규직이나 60세부터의 직원이면 700만원");
  expect(find(book, "hiring")!.steps!.join()).not.toContain("창업중소기업");
  book.answers.relief = "startup";
  expect(find(book, "hiring")!.steps!.join()).toContain("창업중소기업 세액감면과는 같은 해에 함께 받을 수 없어요");
  book.profile.bizItem = "유흥주점";
  expect(find(book, "hiring")).toBeUndefined();
});

it("올해 손실은 지난해 소득세를 돌려받는 데 쓸 수 있다고 신고 기한까지만 알린다", () => {
  const book = business(10_000_000);
  book.entries.push(entry(40_000_000, { id: "cost", account: "supplies", vat: 0, total: 40_000_000 }));
  const card = (today: string) => buildSavings(book, today).find(item => item.id === "loss-back");
  expect(calculateIncome(book).loss).toBe(30_000_000);
  expect(card("2026-12-20")).toBeUndefined();
  expect(card("2027-05-10")).toMatchObject({ amount: null, state: "check" });
  expect(card("2027-06-10")).toBeUndefined();
  // 지난해 장부가 있으면 산출세액의 차이만큼, 낸 세금을 한도로 셈한다 (시행령 제149조의2②).
  book.entries.push(entry(60_000_000, { id: "last", direction: "sale", account: "sales", date: "2025-08-01", vat: 6_000_000, total: 66_000_000 }));
  const last = calculateIncome(book, 2025);
  expect(card("2027-05-10")!.amount).toBe(Math.min(last.finalTax, incomeTaxOn(last.base) - incomeTaxOn(last.base - 30_000_000)));
  book.profile.openDate = "2026-02-01";
  expect(card("2027-05-10")).toBeUndefined();
});

it("상가 임대인에게만 임대료를 깎아 준 공제를 알린다", () => {
  const book = business(80_000_000);
  expect(find(book, "rent-cut")).toBeUndefined();
  book.profile.bizType = "부동산업"; book.profile.bizItem = "비주거용 건물 임대업";
  expect(find(book, "rent-cut")!.hint).toBe("깎아 준 100만원에 70만원");
  expect(find(book, "loss-back")).toBeUndefined();
});

it("올해 처음 복식부기 대상이 되면 6월 말까지 사업용 계좌를 신고하라고 가장 먼저 알린다", () => {
  const book = business(400_000_000); // 2026년 매출. 업종 기준은 3억원이다.
  Object.assign(book.profile, { bizType: "도매 및 소매업", bizItem: "의류", openDate: "2020-01-01" });
  const list = (today: string) => buildSavings(book, today);
  expect(bookkeepingDuty(book, 2027).kind).toBe("double");
  expect(list("2027-02-01")[0]).toMatchObject({ id: "business-account", deadline: "2027-06-30", title: "6월 30일까지 사업용 계좌 신고하기" });
  expect(list("2027-07-01").some(item => item.id === "business-account")).toBe(false);
  expect(list("2026-05-01").some(item => item.id === "business-account")).toBe(false);
  // 그 전해에도 대상이었다면 이미 신고했을 때다.
  book.entries.push(entry(400_000_000, { id: "y25", direction: "sale", account: "sales", date: "2025-05-01" }));
  expect(list("2027-02-01").some(item => item.id === "business-account")).toBe(false);
  expect(list("2026-05-01")[0]!.id).toBe("business-account");
});
