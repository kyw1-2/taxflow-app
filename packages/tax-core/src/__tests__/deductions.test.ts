import { describe, expect, it } from "vitest";
import {
  type Book, type Entry, assetCost, buildSavings, businessForms, calculateIncome, calculateVat, createBook, extractDocument, ingestExtraction,
} from "../index";

let id = 0;
const buy = (patch: Partial<Entry> & Pick<Entry, "total">): Entry => ({ id: `d${++id}`, docIds: ["doc"], date: "2026-03-10", merchant: "가게", direction: "purchase",
  evidence: "etc", supply: patch.total, vat: 0, account: "supplies", use: "business", reason: "", ...patch });
const sell = (supply: number, date = "2026-03-10"): Entry => buy({ total: supply * 1.1, supply, vat: supply / 10, date, direction: "sale", evidence: "tax_invoice", account: "sales", merchant: "손님" });
const shop = (...entries: Entry[]): Book => {
  const book = createBook("2026-06-30");
  Object.assign(book.profile, { openDate: "2020-01-01", bizType: "음식점업", bizItem: "한식" });
  book.answers.selfFiling = false;
  book.entries = entries;
  return book;
};

describe("사업자 기부금", () => {
  it("정치자금·고향사랑은 10만원까지 세액공제, 나머지는 비용", () => {
    const book = shop(sell(60_000_000),
      buy({ total: 300_000, account: "donation", merchant: "홍길동후원회", donation: "political" }),
      buy({ total: 60_000, account: "donation", merchant: "고향사랑기부금" }));
    const r = calculateIncome(book);
    expect(r.gifted).toEqual({ political: 100_000, hometown: 60_000 });
    expect(r.credits).toMatchObject({ political: 90_909, hometown: 54_545 });
    expect([r.expenses.donation, r.expenseTotal, r.donationOver]).toEqual([200_000, 200_000, 0]);
    expect(r.finalTax).toBe(r.tax - r.credits.total);
  });
  it("일반기부금은 기부 전 소득의 30%까지만 비용", () => {
    const book = shop(sell(10_000_000), buy({ total: 5_000_000, account: "donation", merchant: "복지재단" }));
    book.answers.carriedLoss = 2_000_000;
    // (1000만 - 이월결손금 200만) × 30% = 240만
    expect(calculateIncome(book)).toMatchObject({ donationOver: 2_600_000, expenseTotal: 2_400_000, carriedLoss: 2_000_000, income: 5_600_000 });
    const ledger = businessForms(book).find(form => form.id === "ledger")!;
    const at = (no: string) => ledger.lines.find(line => line.no === no)?.amount;
    expect(at("13")! - at("18")! + at("20")!).toBe(at("22"));
  });
  it("영수증에서 종류를 읽는다", () => {
    const book = shop();
    const found = extractDocument([["기부금 영수증", "기부처 전라남도 고향사랑기부금", "기부일자 2026-03-02", "기부금액 100,000원", "합계 100,000원"]]);
    expect(found.type).toBe("donation_receipt");
    expect(ingestExtraction(book, found, "doc1", "2026-06-30").entries[0]).toMatchObject({ account: "donation", donation: "hometown", total: 100_000 });
  });
});

describe("감가상각", () => {
  it("정률법 5년, 산 달부터 세고 5% 이하로 남으면 마저 넣는다", () => {
    const years = [2026, 2027, 2028, 2029, 2030, 2031].map(year => assetCost(10_000_000, "2026-01-05", year));
    expect(years.map(({ used }) => used)).toEqual([4_510_000, 2_475_990, 1_359_318, 746_266, 908_426, 0]);
    expect(assetCost(10_000_000, "2026-07-31", 2026)).toEqual({ used: 2_255_000, left: 7_745_000 });
    expect(assetCost(-10_000_000, "2026-07-31", 2026)).toEqual({ used: -2_255_000, left: -7_745_000 });
    expect(assetCost(900_000, "2026-07-31", 2026)).toEqual({ used: 900_000, left: 0 });
    expect(assetCost(900_000, "2026-07-31", 2026, true).left).toBeGreaterThan(0);
  });
  it("개업 전에 산 장비는 개업한 달부터 센다", () => {
    const book = shop(sell(60_000_000), buy({ total: 10_000_000, account: "asset", date: "2026-01-05", merchant: "주방설비" }));
    book.profile.openDate = "2026-03-20";
    expect(calculateIncome(book).expenses.asset).toBe(Math.floor(4_510_000 * 10 / 12));
    book.entries.at(-1)!.date = "2025-12-20";
    expect(calculateIncome(book).expenses.asset).toBe(Math.floor(4_510_000 * 10 / 12));
  });
  it("폐업 월할의 짧은 날짜 경계와 거래단위 즉시 비용 예외를 구분한다", () => {
    const bought = "2026-07-31", closed = "2026-08-01";
    expect(assetCost(10_000_000, bought, 2026, false, closed)).toEqual({ used: 375_833, left: 9_624_167 });
    expect(assetCost(-10_000_000, bought, 2026, false, closed)).toEqual({ used: -375_833, left: -9_624_167 });
    expect(assetCost(10_000_000, bought, 2027, false, closed)).toEqual({ used: 0, left: 9_624_167 });
    expect(assetCost(900_000, bought, 2026, false, closed)).toEqual({ used: 900_000, left: 0 });
    expect(assetCost(900_000, "2026-08-02", 2026, false, closed)).toEqual({ used: 0, left: 0 });
  });
  it("폐업한 해에는 비품의 실제 사업사용기간까지만 월할 상각한다", () => {
    const book = shop(sell(60_000_000), buy({ total: 10_000_000, account: "asset", date: "2026-01-05", merchant: "합성장비" }));
    book.profile.closeDate = "2026-04-04"; // 1월 5일부터 4월 4일까지 정확히 3개월
    const r = calculateIncome(book);
    expect(r.expenses.asset).toBe(Math.floor(4_510_000 * 3 / 12));
    expect(r.assets).toBe(10_000_000 - Math.floor(4_510_000 * 3 / 12));
    expect(r.review.join()).toContain("폐업");
    const following = calculateIncome(book, 2027);
    expect(following.expenses.asset ?? 0).toBe(0);
    expect(following.assets).toBe(0);
  });

  it("전년 취득 비품은 폐업연도만 월할하고 폐업 후 날짜의 취득은 자동추가하지 않는다", () => {
    const asset = buy({ total: 10_000_000, account: "asset", date: "2025-01-05", merchant: "합성장비" });
    const late = buy({ total: 2_000_000, account: "asset", date: "2026-06-01", merchant: "원본대조장비" });
    const book = shop(sell(60_000_000), asset, late);
    book.profile.closeDate = "2026-05-31";
    const r = calculateIncome(book);
    const previous = 10_000_000 - 4_510_000;
    const limit = Math.floor(Math.floor(previous * 451 / 1000) * 5 / 12);
    expect(r.expenses.asset).toBe(limit);
    expect(r.assets).toBe(previous - limit);
    expect(r.review.join()).toContain("폐업일 이후");
    expect(book.entries.at(-1)).toEqual(late);
  });

  it("지난해 산 장비도 이어서 비용에 넣고 건물은 뺀다", () => {
    const book = shop(sell(60_000_000), buy({ total: 10_000_000, account: "asset", date: "2025-01-05", merchant: "주방설비" }),
      buy({ total: 90_000_000, account: "asset", merchant: "상가 분양" }));
    const r = calculateIncome(book);
    expect([r.expenses.asset, r.expenseTotal, r.assets]).toEqual([2_475_990, 2_475_990, 3_014_010]);
    expect(r.review.join()).toContain("건물·토지 취득액 90,000,000원");
  });
});

it("이월결손금은 올해 사업소득까지만 뺀다", () => {
  const book = shop(sell(30_000_000));
  book.answers.carriedLoss = 12_000_000;
  expect(calculateIncome(book)).toMatchObject({ carriedLoss: 12_000_000, income: 18_000_000 });
  book.answers.carriedLoss = 50_000_000;
  expect(calculateIncome(book)).toMatchObject({ carriedLoss: 30_000_000, income: 0, finalTax: 0 });
  const next = shop(sell(30_000_000), sell(1_000_000, "2025-03-10"), buy({ total: 4_000_000, date: "2025-03-11" }));
  expect(buildSavings(next, "2026-06-30").find(item => item.id === "carried-loss")).toMatchObject({ action: { key: "carriedLoss" } });
});

it("이월결손금 안내는 2019년까지의 10년과 2020년부터의 15년을 구분한다", () => {
  const b = shop(sell(30_000_000), sell(1_000_000, "2025-03-10"), buy({ total: 4_000_000, date: "2025-03-11" }));
  const periods = /2019년.*10년.*2020년.*15년/;
  expect(buildSavings(b, "2026-06-30").find(item => item.id === "carried-loss")?.steps.join()).toMatch(periods);
  b.answers.carriedLoss = 3_000_000;
  expect(calculateIncome(b).review.join()).toMatch(periods);
});

it.each([2025, 2026])("%i년 사업자: 이월결손금 뒤에 남은 한도만 초과 기부금에 쓰고 주거용 임대 예외를 구분한다", year => {
  const date = `${year}-04-30`;
  const b = shop(sell(5_000_000, date), ...(["political", "hometown"] as const).map(donation =>
    buy({ total: 500_000, account: "donation", date, donation })));
  b.period = { year, half: 1 };
  b.answers.carriedLoss = 4_700_000;
  const r = calculateIncome(b);
  expect(r).toMatchObject({ income: 0, expenseTotal: 300_000, donationOver: 500_000, carriedLoss: 4_700_000,
    gifted: { political: 100_000, hometown: 100_000 }, credits: { political: 0, hometown: 0 } });
  expect(r.review.join()).toContain("주거용");
});

it.each([2025, 2026])("%i년 사업자: 즉시상각 경계와 개업 예외, 업종별 의제매입 한도", year => {
  const date = `${year}-12-31`;
  expect(assetCost(1_000_000, date, year).used).toBe(1_000_000);
  expect(assetCost(1_000_000, date, year, true).used).toBe(37_583);
  expect(assetCost(1_000_001, date, year).used).toBe(37_583);
  for (const [sales, food, factory] of [[100_000_000, 75, 65], [100_000_010, 70, 65], [200_000_000, 70, 65], [200_000_010, 60, 55]] as const) {
    const b = shop(sell(sales, date), buy({ total: sales, account: "goods", evidence: "invoice", date }));
    b.period = { year, half: 2 };
    expect(calculateVat(b).deemed?.limit).toBe(Math.floor(sales * food / 100));
    Object.assign(b.profile, { bizType: "제조업", bizItem: "김치" });
    expect(calculateVat(b).deemed?.limit).toBe(Math.floor(sales * factory / 100));
    b.profile.taxpayer = "simplified";
    expect(calculateVat(b).deemed).toBeNull();
  }
});

describe("의제매입", () => {
  const rice = (total: number, patch: Partial<Entry> = {}) => buy({ total, account: "goods", evidence: "invoice", merchant: "농산", ...patch });
  it.each([2025, 2026, 2027])("%i년 제42조 표: 과세유흥장소는 개인 음식점 우대율에서 제외한다", year => {
    const date = `${year}-12-31`;
    const b = shop(sell(10_000_000, date), rice(1_020_000, { date }));
    b.period = { year, half: 2 };
    b.profile.bizItem = "과세유흥장소";
    expect(calculateVat(b).deemed).toMatchObject({ up: 2, credit: 20_000 });
    b.profile.bizItem = "한식";
    expect(calculateVat(b).deemed).toMatchObject({ up: 9, credit: 84_220 });
    Object.assign(b.profile, { bizType: "제조업", bizItem: "도정업" });
    expect(calculateVat(b).deemed).toMatchObject({ up: 6, credit: 57_735 });
  });
  it("개인 음식점 9/109와 한도, 소득세 재료값 차감", () => {
    const book = shop(sell(50_000_000), rice(10_900_000), rice(1_090_000, { evidence: "card", merchant: "정육점" }));
    book.period = { year: 2026, half: 1 };
    const vat = calculateVat(book);
    expect(vat.deemed).toMatchObject({ up: 9, percent: 75, amount: 11_990_000, credit: 990_000 });
    expect([vat.lines["46"], vat.lines["15"], vat.inputVat]).toMatchObject([{ supply: 11_990_000, vat: 990_000 }, { vat: 990_000 }, 990_000]);
    expect(calculateIncome(book).expenses.goods).toBe(11_000_000);
    // 과세표준 1000만 × 75% 한도
    expect(calculateVat(shopHalf(sell(10_000_000), rice(10_900_000))).deemed!.credit).toBe(Math.floor(7_500_000 * 9 / 109));
    expect(calculateVat(shopHalf(sell(300_000_000), rice(10_800_000))).deemed).toMatchObject({ up: 8, percent: 60, credit: 800_000 });
  });
  it("업종이 섞였거나 면세 매출이 있으면 넣지 않고 알린다", () => {
    const mixed = shopHalf(sell(50_000_000), rice(1_090_000));
    mixed.profile.bizType = "음식점업, 소매업";
    expect(calculateVat(mixed)).toMatchObject({ deemed: null, inputVat: 0, review: [expect.stringContaining("업종이 분명하지 않아")] });
    const exempt = shopHalf(sell(50_000_000), rice(1_090_000), buy({ total: 100_000, direction: "sale", evidence: "invoice", account: "sales" }));
    expect(calculateVat(exempt).deemed).toBeNull();
    expect(calculateVat(exempt).review.join()).toContain("89,820원까지"); // 시행규칙 제56조④의 비율
    const maker = shopHalf(sell(50_000_000), rice(1_040_000));
    Object.assign(maker.profile, { bizType: "제조업", bizItem: "김치" });
    expect(calculateVat(maker).deemed).toMatchObject({ up: 4, percent: 65, credit: 40_000 });
  });
  const shopHalf = (...entries: Entry[]) => Object.assign(shop(...entries), { period: { year: 2026, half: 1 as const } });
});
