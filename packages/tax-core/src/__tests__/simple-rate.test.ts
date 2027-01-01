import { expect, it } from "vitest";
import { type Entry, buildSavings, businessForms, calculateIncome, createBook, simpleRateOffer, standardRateOffer } from "../index";
import { expenseRate, standardRate } from "../expense-rates";
import { bookkeepingDuty, simpleCost, standardCost } from "../bookkeeping";
import { FREELANCE_CODES } from "../personal";

/** 한식당. sales는 "연-월": 금액 */
function shop(sales: Record<string, number>, over: Record<string, string> = {}) {
  const book = createBook("2026-12-31");
  Object.assign(book.profile, { name: "가게", bizNo: "1234567891", taxpayer: "general", bizType: "음식점업", bizItem: "한식", industryCode: "552101", openDate: "2020-01-01", address: "서울특별시 중구", ...over });
  book.entries = Object.entries(sales).map(([month, supply]): Entry => ({ id: month, docIds: [], date: `${month}-10`, merchant: "카드", direction: "sale", evidence: "card", supply, vat: supply / 10, total: supply * 1.1, account: "sales", reason: "", use: "business" }));
  return book;
}
const months = (year: number, each: number) => Object.fromEntries([...Array(12)].map((_, i) => [`${year}-${String(i + 1).padStart(2, "0")}`, each]));

it("고시의 단순경비율을 업종코드로 찾는다", () => {
  // 국세청 고시 제2026-14호 제3조
  expect(["525101", "552101", "552303", "930203"].map(expenseRate)).toEqual([[86, 86], [89.7, 89.7], [87.5, 87.5], [82.4, 82.4]]);
  expect([expenseRate("940926"), expenseRate("999999")]).toEqual([[64.4, 50.2], null]);
});

it("직전 연도 매출과 업종으로 대상자를 가린다", () => {
  const ok = (...args: Parameters<typeof shop>) => simpleRateOffer(shop(...args), 2026)?.sure;
  // 시행령 제143조④2 나목 3,600만원 미만
  expect([ok({ ...months(2025, 2_999_999), "2026-03": 50_000_000 }), ok({ ...months(2025, 3_000_000), "2026-03": 50_000_000 })]).toEqual([true, undefined]);
  // 새로 열었어도 올해 매출이 1억5천만원이면 안 된다
  expect([ok({ "2026-08": 149_999_999 }, { openDate: "2026-07-01" }), ok({ "2026-08": 150_000_000 }, { openDate: "2026-07-01" })]).toEqual([true, undefined]);
  // 지난해 자료가 없으면 대상일 수 있다고만 본다
  expect(ok({ "2026-08": 50_000_000 })).toBe(false);
  expect(ok({ "2026-08": 50_000_000 }, { bizType: "보건업", bizItem: "치과의원", industryCode: "851201", openDate: "2026-07-01" })).toBeUndefined();
});

it("940 인적용역은 전년 3,600만원과 당년 7,500만원을 따로 적용한다", () => {
  const profile = { taxpayer: "exempt", bizType: "서비스", bizItem: "작가", industryCode: "940100" };
  const offer = (prior: number, now: number) => {
    const book = shop({ "2025-03": prior, "2026-08": now }, profile);
    for (const row of book.entries) Object.assign(row, { vat: 0, total: row.supply });
    return simpleRateOffer(book, 2026);
  };
  const rate = offer(35_999_999, 74_999_999);
  expect(rate?.limit).toBe("3,600만원");
  expect(offer(36_000_000, 50_000_000)).toBeNull();
  expect(offer(30_000_000, 75_000_000)).toBeNull();
  expect(simpleCost(rate!, 50_000_000)).toBe(27_700_000);
});

it.each([
  ["도매 및 소매업", "상품 중개업", 150_000_000, "3,600만원"],
  ["건설업", "비주거용 건물 건설업", 300_000_000, "6천만원"],
  ["부동산업", "주거용 건물 개발 및 공급업", 150_000_000, "3,600만원"],
  ["부동산업", "비주거용 건물 개발 및 공급업", 300_000_000, "6천만원"],
  ["전기, 가스, 증기 및 공기조절 공급업", "전기 공급업", 150_000_000, "3,600만원"],
] as const)("단일 업종 %s/%s의 복식부기 및 단순경비율 경계", (bizType, bizItem, limit, cap) => {
  const sample = (last: number, now: number) => shop({ "2025-03": last, "2026-03": now }, { bizType, bizItem, industryCode: "" });
  expect(bookkeepingDuty(sample(limit, 1), 2026).kind).toBe("double");
  expect(bookkeepingDuty(sample(limit - 1, 1), 2026).kind).toBe("simple");
  expect(simpleRateOffer(sample(1, limit - 1), 2026)?.limit).toBe(cap);
  expect(simpleRateOffer(sample(1, limit), 2026)).toBeNull();
});

it.each(["심판변론인업", "의사업"])("신규 %s도 복식부기 의무이고 단순경비율 제외", bizItem => {
  const book = shop({ "2026-06": 1_000_000 }, { openDate: "2026-01-01", bizType: "서비스업", bizItem, industryCode: "" });
  expect(bookkeepingDuty(book, 2026).kind).toBe("double");
  expect(simpleRateOffer(book, 2026)).toBeNull();
});

it("영수증이 적은 새 가게는 단순경비율이 더 싸고, 고르면 신고서가 바뀐다", () => {
  const book = shop({ "2026-08": 60_000_000 }, { openDate: "2026-07-01" });
  const before = calculateIncome(book, 2026), offer = buildSavings(book, "2027-01-02").find(item => item.id === "simple-rate")!;
  expect(offer.state).toBe("todo");
  expect(businessForms(book).find(form => form.id === "income")!.notes[0]).toContain("단순경비율로 신고하면");
  book.answers.simpleRate = true;
  const after = calculateIncome(book, 2026);
  // 6,000만원 × 89.7% = 5,382만원
  expect(after).toMatchObject({ expenseTotal: 53_820_000, businessIncome: 6_180_000, penalty: 0 });
  expect(before.payable - after.payable).toBe(offer.amount);
  expect(buildSavings(book, "2027-01-02").find(item => item.id === "simple-rate")).toMatchObject({ state: "done", amount: offer.amount });
  const forms = businessForms(book);
  expect(forms.some(form => form.id === "ledger")).toBe(false);
  expect(forms.find(form => form.id === "income")!.title).toContain("단순경비율");
});

it("장부로만 받는 공제는 빠지고, 지난해 매출이 4,800만원 이상이면 가산세가 붙는다", () => {
  const book = shop({ ...months(2025, 4_500_000), "2026-03": 200_000_000 }, { bizType: "소매업", bizItem: "의류", industryCode: "523234" });
  Object.assign(book.answers, { simpleRate: true, carriedLoss: 5_000_000, faithful: true, medicalSelf: 9_000_000 });
  const r = calculateIncome(book, 2026);
  expect(r.simple).toMatchObject({ penalty: true, sure: true });
  expect([r.carriedLoss, r.credits.care, r.credits.standard]).toEqual([0, 0, 70_000]);
  expect(r.penalty).toBe(Math.floor(r.tax * 0.2));
  expect(r.payable).toBe(r.finalTax + r.penalty);
  book.answers.relief = "small";
  expect(calculateIncome(book, 2026).relief?.amount).toBeGreaterThan(0);
  book.answers.relief = "startup";
  expect(calculateIncome(book, 2026).relief).toBeNull();
});

it("추계 창업감면 배제는 신고일이 아닌 2027년 개시 과세연도부터다", () => {
  const book = shop({ "2026-08": 60_000_000, "2027-08": 60_000_000 }, { openDate: "2026-01-01", address: "대전광역시" });
  Object.assign(book.answers, { simpleRate: true, relief: "startup" });
  expect(calculateIncome(book, 2026).relief).toMatchObject({ kind: "startup", rate: 1, amount: 280_800 });
  book.period = { year: 2027, half: 2 };
  Object.assign(book.entries[0]!, { supply: 30_000_000, vat: 3_000_000, total: 33_000_000 });
  expect(calculateIncome(book, 2027)).toMatchObject({ simple: { code: "552101" }, relief: null });
});

it("업종코드가 없으면 코드를 고르게 하고, 자격을 잃으면 장부로 돌아간다", () => {
  const book = shop({ "2026-08": 60_000_000 }, { openDate: "2026-07-01", industryCode: "" });
  expect(buildSavings(book, "2027-01-02").find(item => item.id === "simple-rate")).toMatchObject({ amount: null, action: { key: "industryCode" } });
  book.answers.simpleRate = true;
  expect(calculateIncome(book, 2026).simple).toBeNull();
});

it("고시의 기준경비율은 단순경비율과 같은 업종을 모두 담는다", () => {
  expect(["525101", "552101", "523234", "940303", "011000", "999999"].map(standardRate)).toEqual([11.4, 9.7, 9.4, 10, 0, null]);
  for (const item of FREELANCE_CODES) expect(standardRate(item.code)).toBe(item.standard);
});

it("단순경비율을 못 쓰는 가게는 기준경비율과 견주고, 재료값·임차료·급여는 증빙대로 뺀다", () => {
  const book = shop({ ...months(2025, 8_000_000), ...months(2026, 10_000_000) });
  const buy = (account: Entry["account"], supply: number, merchant = "거래처"): Entry => ({ ...book.entries[0]!, id: `${account}-${merchant}`, date: "2026-05-10", merchant, direction: "purchase", evidence: "card", supply, vat: supply / 10, total: supply * 1.1, account });
  book.entries.push(buy("goods", 20_000_000), buy("rent", 12_000_000), buy("payroll", 10_000_000), buy("fee", 3_000_000), buy("vehicle", 1_000_000, "GS칼텍스"), buy("vehicle", 500_000, "블루핸즈"));
  const offer = standardRateOffer(book, 2026)!;
  expect([simpleRateOffer(book, 2026), offer.standard, offer.sure, offer.penalty]).toEqual([null, 9.7, true, true]);
  const card = () => buildSavings(book, "2027-01-02").find(item => item.id === "simple-rate");
  const before = calculateIncome(book, 2026), tip = card()!;
  expect(tip).toMatchObject({ title: "기준경비율로 신고하기", state: "todo", action: { key: "standardRate" } });
  book.answers.standardRate = true;
  const after = calculateIncome(book, 2026);
  expect(after.simple!.major).toEqual({ goods: 21_100_000, rent: 12_000_000, payroll: 10_000_000 });
  // 단순경비율 소득 1억2천만원 × 10.3% = 1,236만원의 2.8배가 소득의 끝이다.
  expect(after.businessIncome).toBe(34_608_000);
  expect(after.penalty).toBe(Math.floor(after.tax * 0.2));
  expect(before.payable - after.payable).toBe(tip.amount);
  expect(businessForms(book).find(form => form.id === "income")!.title).toContain("기준경비율");
  // 2.8배 한도는 2027년 소득까지다.
  const rate = offer, own = 43_000_000 + 11_640_000;
  expect([2027, 2028].map(year => standardCost(rate, 120_000_000, 43_000_000, year))).toEqual([120_000_000 - 34_608_000, own]);
});

it("외주가공비는 제조·건설업에서만, 운반비는 운송업에서만 따로 뺀다", () => {
  const major = (bizType: string, account: Entry["account"], merchant: string) => {
    const book = shop({ ...months(2025, 8_000_000), ...months(2026, 10_000_000) }, { bizType, bizItem: "" });
    book.entries.push({ ...book.entries[0]!, id: "x", date: "2026-05-10", merchant, direction: "purchase", evidence: "tax_invoice", supply: 1_000_000, vat: 100_000, total: 1_100_000, account });
    book.answers.standardRate = true;
    return calculateIncome(book, 2026).simple?.major.goods;
  };
  expect([major("제조업", "fee", "합성외주가공"), major("음식점업", "fee", "합성외주가공"), major("제조업", "fee", "세무 수수료")]).toEqual([1_000_000, 0, 0]);
  expect([major("운수업", "shipping", "합성화물"), major("제조업", "shipping", "합성화물")]).toEqual([1_000_000, 0]);
});

it("복식부기 의무자에게는 기준경비율을 권하지 않고, 지난해를 다 모르면 확인할 것으로 둔다", () => {
  expect(standardRateOffer(shop({ ...months(2025, 15_000_000), "2026-03": 1_000_000 }), 2026)).toBeNull();
  expect(standardRateOffer(shop({ "2026-03": 200_000_000 }), 2026)).toMatchObject({ sure: false, penalty: true });
  expect(standardRateOffer(shop({ "2026-08": 200_000_000 }, { openDate: "2026-07-01" }), 2026)).toMatchObject({ sure: true, penalty: false });
});
