import { expect, it } from "vitest";
import { calculateIncome, calculateVat, cardSlips, createBook, simpleVat, type Book, type Entry, type Tenant } from "../index";

/**
 * 국세청이 2026-12-31에 낸 2026년 2기 확정 업종별 신고서 작성사례 (주요서식 작성요령/사례, 일반 6건과 간이 4건).
 * 자료의 금액만 옮겨 적고, 신고서에 적힌 값과 같은지 본다. 사례는 전자신고 공제를 넣지 않는다.
 */
const shop = (taxpayer: "general" | "simplified", bizType: string, bizItem: string, industryCode: string, prepaid: number, rows: Partial<Entry>[], tenants: Partial<Tenant>[] = []): Book => {
  const book = createBook("2026-12-31");
  Object.assign(book.profile, { taxpayer, bizType, bizItem, industryCode, openDate: "2020-01-01" });
  Object.assign(book.answers, { consumerFacing: true, selfFiling: false, vatPrepaid: prepaid, vehicle: "passenger" });
  book.entries = rows.map((row, i) => ({ id: `e${i}`, docIds: [], date: "2026-10-05", merchant: "합성", direction: "purchase", evidence: "tax_invoice", electronic: true, account: "goods",
    use: "business", reason: "", supply: 0, vat: 0, ...row, total: row.total ?? (row.supply ?? 0) + (row.vat ?? 0) }) as Entry);
  if (tenants.length) (book as { tenants?: unknown }).tenants = tenants.map((t, i) => ({ id: `t${i}`, name: "합성", no: "1208147521", unit: "", area: "50", ...t }));
  return book;
};
const sale = (supply: number, vat: number, evidence: Entry["evidence"] = "tax_invoice"): Partial<Entry> => ({ direction: "sale", account: "sales", evidence, supply, vat });
const gross = (total: number, evidence: Entry["evidence"] = "card"): Partial<Entry> => sale(Math.round(total / 1.1), total - Math.round(total / 1.1), evidence);
const buy = (supply: number, vat: number, over: Partial<Entry> = {}): Partial<Entry> => ({ supply, vat, ...over });
const card = { evidence: "card" as const, electronic: undefined };
const at = (book: Book, ...no: string[]) => { const { lines } = calculateVat(book); return no.map(key => [lines[key]!.supply, lines[key]!.vat]); };

it("일반 음식업: 의제매입은 계산서와 카드로 산 농산물을 모두 세고 (44)에도 카드 금액을 적는다", () => {
  const book = shop("general", "음식", "한식", "552101", 2_000_000, [gross(113_100_000), gross(45_300_000, "cash_receipt"), sale(11_000_000, 1_100_000, "etc"),
    buy(30_000_000, 3_000_000), buy(10_000_000, 1_000_000, { account: "asset" }), buy(1_500_000, 150_000, { ...card, account: "supplies" }), buy(5_400_000, 0, card), buy(27_000_000, 0, { evidence: "invoice" })]);
  expect(at(book, "3", "9", "10", "12", "46", "44", "15", "16", "18")).toEqual([[144_000_000, 14_400_000], [155_000_000, 15_500_000], [30_000_000, 3_000_000], [10_000_000, 1_000_000],
    [32_400_000, 2_675_229], [6_900_000, 150_000], [39_300_000, 2_825_229], [79_300_000, 6_825_229], [79_300_000, 6_825_229]]);
  expect([calculateVat(book).lines["20"]!.vat, calculateVat(book).payable]).toEqual([2_059_200, 4_615_571]);
  expect(cardSlips(book).total).toMatchObject({ supply: 6_900_000, vat: 150_000 });
});

it("일반 도소매업: 세금계산서와 겹친 카드 매출은 한 번만 센다", () => {
  const book = shop("general", "도소매", "가전제품", "523321", 1_500_000, [sale(90_000_000, 9_000_000), sale(10_000_000, 1_000_000, "card"), sale(4_000_000, 400_000, "cash_receipt"), sale(1_000_000, 100_000, "etc"),
    buy(60_000_000, 6_000_000), buy(15_000_000, 1_500_000, { account: "asset" }), buy(1_000_000, 100_000, { ...card, account: "supplies", registered: true }), buy(1_000_000, 100_000, { ...card, account: "ads" })]);
  expect(at(book, "9", "18")).toEqual([[105_000_000, 10_500_000], [77_000_000, 7_700_000]]);
  expect([calculateVat(book).lines["20"]!.vat, calculateVat(book).payable]).toEqual([200_200, 1_099_800]);
});

it("일반 부동산임대업: 보증금 이자를 세입자마다 날짜로 셈한다", () => {
  const book = shop("general", "부동산업", "임대", "701201", 2_200_000, [sale(50_000_000, 5_000_000), buy(6_000_000, 600_000, { account: "supplies" })], [
    { floor: "1", deposit: 40_000_000, rent: 4_000_000 }, { floor: "1", deposit: 30_000_000, rent: 3_000_000, from: "2026-07-01" },
    { floor: "2", deposit: 20_000_000, rent: 2_000_000, to: "2026-08-31" }, { floor: "2", deposit: 10_000_000, rent: 1_000_000, from: "2026-09-01" }]);
  expect(at(book, "4", "9")).toEqual([[1_302_849, 130_284], [51_302_849, 5_130_284]]);
  expect(calculateVat(book).payable).toBe(2_330_284);
});

it("일반 화물운수업·제조업·건설업: 낼 세금이 같다", () => {
  const truck = shop("general", "운수업", "화물", "602301", 1_200_000, [sale(40_000_000, 4_000_000), buy(1_400_000, 140_000, { account: "supplies" }), buy(14_100_000, 1_410_000, { ...card, account: "supplies" })]);
  expect(calculateVat(truck).payable).toBe(1_250_000);
  // 직수출 2천만원은 앱이 받는 증빙에 없어 뺐다. 세액은 0원이라 낼 세금은 그대로다.
  const maker = shop("general", "제조", "가전제품", "293001", 1_000_000, [sale(138_000_000, 13_800_000), sale(10_000_000, 0), buy(110_000_000, 11_000_000), buy(10_000_000, 1_000_000, { account: "asset" }),
    buy(10_000_000, 1_000_000, { account: "vehicle" }), buy(1_500_000, 150_000, { ...card, account: "supplies" })]);
  expect(at(maker, "5", "10", "17", "18")).toEqual([[10_000_000, 0], [120_000_000, 12_000_000], [10_000_000, 1_000_000], [121_500_000, 12_150_000]]);
  expect(calculateVat(maker).payable).toBe(650_000);
  const builder = shop("general", "건설", "신축판매", "451102", 6_000_000, [sale(300_000_000, 30_000_000), sale(100_000_000, 0, "invoice"), buy(118_500_000, 11_850_000), buy(40_000_000, 4_000_000, { serves: "exempt" }),
    buy(41_500_000, 4_150_000, { account: "supplies" }), buy(10_000_000, 1_000_000, { account: "asset", serves: "taxed" }), buy(1_500_000, 150_000, { ...card, account: "ads", serves: "taxed" })]);
  expect(at(builder, "10", "12", "15", "16", "53", "54", "17", "18")).toEqual([[200_000_000, 20_000_000], [10_000_000, 1_000_000], [1_500_000, 150_000], [211_500_000, 21_150_000],
    [40_000_000, 4_000_000], [10_375_000, 1_037_500], [50_375_000, 5_037_500], [161_125_000, 16_112_500]]);
  expect(calculateVat(builder).payable).toBe(7_887_500);
  // 공제받지 못한 부가세는 비용으로 옮겨 간다. 과세에만 쓴 비용은 그대로다.
  expect(calculateIncome(builder).expenses).toMatchObject({ goods: 118_500_000 + 44_000_000, supplies: 41_500_000 + 1_037_500, ads: 1_500_000 });
});

it("간이과세 4개 업종: 과세표준·공제·낼 세금이 같다", () => {
  const retail = simpleVat(shop("simplified", "소매", "잡화", "523131", 100_000, [gross(40_000_000), gross(6_000_000, "cash_receipt"), gross(14_000_000, "etc"), buy(19_000_000, 1_900_000), buy(1_000_000, 100_000, { ...card, registered: true, account: "supplies" })]));
  expect([retail.total, retail.output, retail.purchases, retail.purchaseCredit, retail.issueCredit, retail.payable]).toEqual([60_000_000, 900_000, 22_000_000, 110_000, 598_000, 92_000]);
  const food = simpleVat(shop("simplified", "음식", "한식", "552101", 150_000, [gross(40_000_000), gross(6_000_000, "cash_receipt"), gross(18_000_000, "etc"), buy(12_000_000, 1_200_000), buy(1_000_000, 100_000, { ...card, registered: true, account: "supplies" }),
    buy(3_000_000, 0, card), buy(2_000_000, 0, { evidence: "invoice" })]));
  expect([food.total, food.output, food.purchases, food.purchaseCredit, food.issueCredit, food.payable]).toEqual([64_000_000, 960_000, 14_300_000, 71_500, 598_000, 140_500]);
  const rent = simpleVat(shop("simplified", "부동산업", "임대", "701201", 500_000, [sale(48_600_000, 0, "etc"), buy(12_000_000, 1_200_000, { account: "supplies" })], [
    { floor: "1", deposit: 50_000_000, rent: 1_500_000 }, { floor: "1", deposit: 40_000_000, rent: 1_400_000, from: "2026-01-01" },
    { floor: "1", deposit: 20_000_000, rent: 1_200_000, to: "2026-06-30" }, { floor: "1", deposit: 10_000_000, rent: 1_100_000, from: "2026-07-01" }]));
  expect([rent.depositInterest, rent.total, rent.output, rent.purchaseCredit, rent.payable]).toEqual([3_253_726, 51_853_726, 2_074_149, 66_000, 1_508_149]);
  const truck = simpleVat(shop("simplified", "운수업", "화물", "602301", 200_000, [sale(55_000_000, 5_500_000), buy(1_500_000, 150_000, { account: "supplies" }), buy(12_100_000, 1_210_000, { ...card, account: "supplies" })]));
  expect([truck.total, truck.output, truck.purchases, truck.purchaseCredit, truck.payable]).toEqual([60_500_000, 1_815_000, 14_960_000, 74_800, 1_540_200]);
});
