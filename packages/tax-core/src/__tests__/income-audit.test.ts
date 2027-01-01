import { expect, it } from "vitest";
import { isBizNo } from "../../../../services/api/src/efile-income";
import { ownerBlock, ownerFile } from "../../../../services/api/src/efile-owner";
import {
  bankUse, buildSavings, calculateIncome, calculatePersonal, childIncentive, classify, coupleGain, createBook, createPersonalBook, latePersonal, lateIncome, openMonths,
  personalForms, personalSavings, rateGain, wageImport, type Book, type PersonalBook,
} from "../index";

/** 2.12에서 법령과 다시 대조한 소득세 규칙. 모두 지어낸 자료다. */
const valid = (nine: string) => Array.from({ length: 10 }, (_, d) => nine + d).find(isBizNo)!;
const shop = (year: number, rows: [direction: "sale" | "purchase", account: string, amount: number][], profile: Partial<Book["profile"]> = {}, answers: Partial<Book["answers"]> = {}): Book => {
  const book = createBook(`${year}-12-31`);
  Object.assign(book.profile, { taxpayer: "general", name: "가상공방", owner: "이예시", bizNo: valid("123456780"), address: "강원특별자치도 예시군 견본로 2", bizType: "제조업", bizItem: "목공예",
    industryCode: "202200", openDate: "2020-03-02", birth: "1995-03-01", mobile: "010-1234-5678" }, profile);
  Object.assign(book.answers, { dependents: 0, children: 0, selfFiling: true }, answers);
  book.entries = rows.map(([direction, account, supply], i) => ({ id: `e${i}`, docIds: ["d"], date: `${year}-02-10`, merchant: "가상거래처", merchantNo: valid("123456781"), direction,
    evidence: "tax_invoice", supply, vat: 0, total: supply, hint: "", account, use: "business", reason: "" }) as unknown as Book["entries"][number]);
  return book;
};

it("창업감면은 2025년부터 창업한 가게만 한 해 5억원까지다 (조특법 제6조⑬)", () => {
  const of = (openDate: string, sales = 2_000_000_000) => calculateIncome(shop(2026, [["sale", "sales", sales]], { openDate }, { relief: "startup" }));
  const before = of("2024-12-31"), after = of("2025-01-01");
  expect(before.tax).toBeGreaterThan(500_000_000);
  expect([before.relief, before.finalTax]).toEqual([{ kind: "startup", rate: 1, amount: before.tax }, 0]);
  expect(after.relief).toEqual({ kind: "startup", rate: 1, amount: 500_000_000 });
  expect(after.finalTax).toBe(after.tax - 500_000_000 - after.credits.total);
  // 한도보다 적은 세금은 전과 같다.
  const small = of("2025-01-01", 200_000_000);
  expect(small.relief!.amount).toBe(small.tax);
  const steps = (openDate: string) => buildSavings(shop(2026, [["sale", "sales", 200_000_000]], { openDate }), "2026-12-31").find(card => card.id === "startup")!.steps.join();
  expect([steps("2024-12-31").includes("5억원"), steps("2025-01-01").includes("5억원")]).toEqual([false, true]);
});

it("고용공제와 창업감면을 함께 못 받는 것은 2025년부터 창업한 가게다 (제127조④)", () => {
  const text = (openDate: string) => buildSavings(shop(2026, [["sale", "sales", 200_000_000], ["purchase", "payroll", 20_000_000]], { openDate }), "2026-12-31").find(card => card.id === "hiring")!.steps.join();
  expect(text("2025-01-01")).toContain("같은 해에 함께 받을 수 없어요");
  expect(text("2024-12-31")).toContain("같은 해에 함께 받을 수 있어요");
  // 특별세액감면을 받을 수 있는 업종에만 그 조합을 권한다.
  expect([text("2025-01-01").includes("특별세액감면과는 함께"), text("2024-12-31").includes("특별세액감면")]).toEqual([true, false]);
  const cook = shop(2026, [["sale", "sales", 200_000_000], ["purchase", "payroll", 20_000_000]], { openDate: "2025-01-01", bizType: "음식점업", bizItem: "한식", industryCode: "552101" });
  expect(buildSavings(cook, "2026-12-31").find(card => card.id === "hiring")!.steps.join()).not.toContain("특별세액감면");
});

it("가게를 연 달수는 달력대로 세고 남는 날은 한 달로 친다 (소득세법 제35조③)", () => {
  for (const [openDate, closeDate, want] of [
    ["2020-01-01", "", 12], ["2020-01-01", "2026-03-15", 3], ["2020-01-01", "2026-03-31", 3], ["2020-01-01", "2026-01-01", 1], ["2026-02-08", "", 11], ["2026-03-31", "", 10], ["2026-12-31", "", 1],
    ["2026-02-20", "2026-03-19", 1], ["2026-02-20", "2026-03-20", 2], ["2026-05-10", "2026-05-20", 1], ["2020-01-01", "2027-02-01", 12], ["", undefined, 12],
  ] as const) expect([openDate, closeDate, openMonths({ openDate, closeDate }, 2026)]).toEqual([openDate, closeDate, want]);
  // 3월 15일에 닫았으면 3,600만원의 석 달치 900만원과 매출 1억원의 0.3%인 30만원까지다.
  const spent = (closeDate?: string) => calculateIncome(shop(2026, [["sale", "sales", 100_000_000], ["purchase", "entertain", 40_000_000]], { closeDate })).entertainOver;
  expect([spent(), spent("2026-03-15")]).toEqual([3_700_000, 30_700_000]);
});

const worker = (answers: Partial<PersonalBook["answers"]>, ...pays: [kind: "yearly" | "freelance" | "other", date: string, gross: number, tax: number, settledTax?: number][]): PersonalBook => {
  const book = createPersonalBook("2026-05-10");
  Object.assign(book.answers, { job: "both", freelanceCode: "940926", spouse: false, olderChildren: 0, youngerChildren: 0, parents: 0, siblings: 0 }, answers);
  book.pays = pays.map(([kind, date, gross, tax, settledTax], i) => ({ id: `p${i}`, docIds: [], kind, date, payer: `가상${i}`, payerNo: valid(`12345678${i}`), gross, tax, settledTax, pension: 0, health: 0, employment: 0 }));
  return book;
};

it("지난해 영수증이 4,800만원 이상이면 장부를 쓰지 않은 가산세를 예상 세금에 넣는다 (소득세법 제81조의5)", () => {
  const of = (last: number, code = "940926") => calculatePersonal(worker({ job: "freelancer", freelanceCode: code }, ["freelance", "2025-07-01", 50_000_000, 1_500_000], ["freelance", "2024-07-01", last, 0]));
  const below = of(47_999_999), over = of(48_000_000);
  expect([below.simpleOk, below.penalty, below.refund]).toEqual([false, 0, below.withheld - below.finalTax]);
  expect(below.reviewReasons.join()).toContain("넣지 않았어요");
  expect([over.finalTax, over.penalty, over.refund]).toEqual([below.finalTax, Math.floor(over.tax * 0.2), over.withheld - over.finalTax - over.penalty]);
  expect(over.reviewReasons.join()).toContain("예상 세금에 넣었어요");
  // 결정세액은 그대로 두고 줄을 따로 보인다.
  const lines = personalForms(worker({ job: "freelancer" }, ["freelance", "2025-07-01", 50_000_000, 1_500_000], ["freelance", "2024-07-01", 48_000_000, 0]))[0]!.lines;
  expect(lines.find(line => line.label.startsWith("장부를"))!.amount).toBe(over.penalty);
  expect(lines.at(-1)!.amount).toBe(-over.refund);
  // 회사가 연말정산해 주는 보험 모집 소득만 있으면 붙지 않고, 7,500만원부터는 붙는다.
  expect(of(60_000_000, "940906").penalty).toBe(0);
  expect(of(75_000_000, "940906").penalty).toBeGreaterThan(0);
});

it("월급이 섞여 있으면 산출세액 중 프리랜서 소득의 몫에만 가산세가 붙는다", () => {
  const r = calculatePersonal(worker({}, ["yearly", "2025-12-31", 40_000_000, 1_000_000, 900_000], ["freelance", "2025-07-01", 50_000_000, 1_500_000], ["freelance", "2024-07-01", 50_000_000, 0]));
  expect(r.penalty).toBe(Math.floor(r.tax * r.freelanceIncome / r.income * 0.2));
  expect(r.penalty).toBeLessThan(Math.floor(r.tax * 0.2));
});

it("무신고가산세와 장부 가산세는 큰 쪽 하나만 낸다 (국세기본법 제47조의2⑥)", () => {
  const r = calculatePersonal(worker({ job: "freelancer", lateFiling: true }, ["freelance", "2025-07-01", 50_000_000, 1_500_000], ["freelance", "2024-07-01", 48_000_000, 0]));
  const unpaid = r.finalTax - r.withheld;
  // 무신고가산세 20%가 장부 가산세보다 작아서 날마다 붙는 몫만 남는다. 6월 1일부터 10일이면 9일이다.
  expect(Math.floor(unpaid * 0.2)).toBeLessThan(r.penalty);
  expect(latePersonal(r, "2026-06-10")!.penalty).toBe(Math.floor(unpaid * 9 * 22 / 100_000));
});

it("결정세액을 모르면 어림한 환급이라고 알린다", () => {
  const known = worker({}, ["yearly", "2025-12-31", 40_000_000, 2_000_000, 900_000], ["freelance", "2025-07-01", 5_000_000, 150_000]);
  const unknown = worker({}, ["yearly", "2025-12-31", 40_000_000, 2_000_000], ["freelance", "2025-07-01", 5_000_000, 150_000]);
  expect([known, unknown].map(book => { const r = calculatePersonal(book); return [r.paidGuess, r.paidUnknown, r.withheld]; })).toEqual([[false, false, 1_050_000], [true, false, 2_150_000]]);
  expect([known, unknown].map(book => personalForms(book)[0]!.result!.label.includes("어림"))).toEqual([false, true]);
  // 월급만 있으면 회사가 정산하므로 뗀 세금이 맞다.
  expect(calculatePersonal(worker({ job: "employee" }, ["yearly", "2025-12-31", 40_000_000, 2_000_000])).paidGuess).toBe(false);
});

it("장려금 자격은 강연료·원고료 소득까지 더해 보고, 받을 금액에는 넣지 않는다 (조특법 시행령 제100조의3①7)", () => {
  const card = (gross: number, other: number) => {
    const book = worker({ job: "employee" }, ["yearly", "2025-12-31", gross, 0, 0], ...(other ? [["other", "2025-06-01", other, other * 0.08] as ["other", string, number, number]] : []));
    return personalSavings(book, "2026-05-10").find(saving => saving.id === "incentive");
  };
  // 혼자 사는 사람의 기준은 2,200만원 미만. 강연료 500만원은 비용 60%를 빼면 200만원이다.
  expect(card(19_000_000, 0)!.hint).toBe(card(19_000_000, 5_000_000)!.hint);
  expect([card(20_000_000, 0), card(20_000_000, 5_000_000)].map(Boolean)).toEqual([true, false]);
  expect(card(19_999_999, 5_000_000)).toBeDefined();
  expect(childIncentive("one", 30_000_000, 1)).toBeGreaterThan(0);
  const owner = (otherIncome: number | null) => buildSavings(shop(2026, [["sale", "sales", 50_000_000]], {}, { otherIncome }), "2027-05-10").some(saving => saving.id === "incentive");
  expect([owner(null), owner(1_999_999), owner(2_000_000)]).toEqual([true, true, false]);
});

it("통장의 지방세·재산세·자동차세는 바로 비용으로 넣지 않고 묻는다", () => {
  for (const name of ["지방세", "재산세", "자동차세", "주민세", "위택스"]) {
    const found = classify({ merchant: name, supply: 100_000, evidence: "etc" });
    expect([name, bankUse(name, "", 100_000), found.account, found.use]).toEqual([name, "cost", "tax", "ask"]);
  }
  expect(["지방소득세", "개인지방소득세", "위택스 지방소득세", "종합소득세"].map(name => bankUse(name, "", 100_000))).toEqual(["tax", "tax", "tax", "tax"]);
  expect(classify({ merchant: "서초구청 세무2과", supply: 100_000, evidence: "card" }).use).toBe("business");
});

it("맞벌이 비교는 그해의 국민연금 비율과 상한을 쓴다", () => {
  const gain = (year: number, spouse: number) => {
    const book = createPersonalBook(`${year}-12-31`);
    book.year = year;
    Object.assign(book.answers, { job: "employee", gross: 40_000_000, withheld: 0, spouse: false, olderChildren: 2, youngerChildren: 0 });
    return coupleGain(book, spouse);
  };
  for (const year of [2023, 2024, 2025, 2026, 2027, 2028]) expect(Number.isSafeInteger(gain(year, 100_000_000))).toBe(true);
});

it("사업자도 기한이 지난 뒤 돌려받는 신고는 기한 후 파일로 만든다", () => {
  const settings = { idNo: "9503011234567", hometaxId: "example01", home: "강원특별자치도 예시군 가상로 1", family: {} };
  const JULY = "2026-07-10", MAY = "2026-05-20";
  const make = (answers: Partial<Book["answers"]>) => shop(2025, [["sale", "sales", 40_000_000], ["purchase", "goods", 15_000_000]], {}, { incomePrepaid: 3_000_000, pensionSavings: 0, retirementPension: 0, yellowUmbrella: 0,
    nationalPension: 0, healthInsurance: 0, vatPrepaid: 0, vehicle: "deductible", ...answers });
  const book = make({});
  expect([ownerBlock(book, MAY), ownerBlock(book, JULY)]).toEqual([null, null]);
  expect(() => ownerFile(book, settings, JULY)).toThrow("아직 신고하지 않은 해인지");
  const late = make({ lateFiling: true }), file = ownerFile(late, settings, JULY), lines = file.bytes.toString("latin1").split("\r\n");
  expect([file.filename, lines[0]!.slice(22, 28)]).toEqual(["20260710.C110700.04", "100103"]);
  // 늦으면 전자신고 공제 1만원이 없다.
  expect([calculateIncome(book).credits.efile, calculateIncome(late).credits.efile, file.payable - ownerFile(book, settings, MAY).payable]).toEqual([10_000, 0, 10_000]);
  // 낼 세금이 있으면 가산세를 셈해야 해서 만들지 않는다. 감면으로 0원이 된 세금도 늦으면 되살아난다.
  expect(ownerBlock(make({ incomePrepaid: 0 }), JULY)).toContain("가산세");
  const startup = make({ incomePrepaid: 0, relief: "startup" });
  Object.assign(startup.profile, { openDate: "2024-03-02" });
  expect(calculateIncome(startup).finalTax).toBe(0);
  expect(ownerBlock(startup, JULY)).toContain("가산세");
  Object.assign(startup.answers, { lateFiling: true });
  expect(calculateIncome(startup).relief).toBeNull();
  expect(lateIncome(startup, calculateIncome(startup), JULY)!.lost).toBeUndefined();
});

it("개인 장부의 그해 월급을 사업자의 직장 월급 칸으로 옮긴다", () => {
  const book = worker({ job: "employee", noHouse: true }, ["yearly", "2025-12-31", 40_000_000, 2_000_000, 900_000]);
  Object.assign(book.pays[0]!, { pension: 1_800_000, health: 1_500_000, employment: 360_000 });
  const item = (category: string, amount: number, pay: string | null = null) => book.items.push({ id: category, docIds: [], category, pay, date: "2025-06-01", name: "가상", amount, source: "manual", reason: "" } as never);
  item("usage", 20_000_000, "card");
  item("insurance", 1_000_000);
  item("medicalSelf", 3_000_000);
  const r = calculatePersonal(book), moved = wageImport(book, 2025)!;
  expect(moved.unsettled).toBe(false);
  expect(Object.fromEntries(moved.rows.map(row => [row.key, row.amount]))).toEqual({ wageGross: 40_000_000, wageTax: 900_000, wagePension: 1_800_000, wageHealth: 1_500_000, wageEmployment: 360_000,
    wageCard: r.deductions.card, wageCredits: r.credits.insurance + r.credits.medical });
  expect(r.deductions.card).toBe(1_500_000);
  // 프리랜서 수입이 있어도 회사가 정산한 몫만 옮기고, 개인 장부는 그대로다.
  const before = structuredClone(book);
  before.pays.push({ ...book.pays[0]!, id: "f", kind: "freelance", payer: "가상9", gross: 10_000_000, tax: 300_000 });
  const copy = structuredClone(before);
  expect(wageImport(before, 2025)!.rows).toEqual(moved.rows);
  expect(before).toEqual(copy);
  // 결정세액을 모르면 그 칸은 비워 두게 하고, 다른 해나 명세서 몇 달 치로는 옮기지 않는다.
  delete book.pays[0]!.settledTax;
  expect(wageImport(book, 2025)).toMatchObject({ unsettled: true });
  expect(wageImport(book, 2025)!.rows.some(row => row.key === "wageTax")).toBe(false);
  expect(wageImport(book, 2024)).toBeNull();
  book.pays[0]!.kind = "payslip";
  expect(wageImport(book, 2025)).toBeNull();
});

it("경비율을 고른 해에는 장부로 신고할 때와의 차이를 알려 준다", () => {
  const book = shop(2026, [["sale", "sales", 30_000_000], ["purchase", "goods", 3_000_000]], {}, { simpleRate: true }), income = calculateIncome(book);
  expect(income.simple).not.toBeNull();
  const books = calculateIncome({ ...book, answers: { ...book.answers, simpleRate: false } });
  expect(rateGain(book, income)).toBe(books.payable - income.payable);
  expect(rateGain(book, books)).toBeNull();
});
