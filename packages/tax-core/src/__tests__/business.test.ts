import { describe, expect, it } from "vitest";
import {
  type Book, type Extraction, addEntries, buildQuestions, buildSavings, businessForms, calculateIncome, calculateVat, classify, createBook, createDemoBook, daysUntil, defaultPeriod,
  entriesFromTable, extractDocument, groupInvoices, incomeTaxOn, ingestExtraction, patchEntry, recurringGaps, removeDoc, settlePeriod, vatStatus, type TableRow,
} from "../index";

const TODAY = "2026-12-10";
const row = (over: Partial<TableRow>): TableRow => ({ date: "2026-08-01", merchant: "다이소", direction: "purchase", evidence: "card", supply: 10_000, vat: 1_000, total: 11_000, hint: "", ...over });
const put = (book: Book, rows: TableRow[], doc = "d1") => addEntries(book, entriesFromTable(book, rows, doc));
const receipt = (lines: string[]): Extraction => extractDocument([lines]);

describe("과세기간", () => {
  it("1월에는 지난해 하반기를 신고한다", () => {
    expect(defaultPeriod("2027-01-10")).toEqual({ year: 2026, half: 2 });
    expect(defaultPeriod("2026-07-28")).toEqual({ year: 2026, half: 2 });
    expect(daysUntil("2026-12-31", "2026-12-29")).toBe(2);
  });
  it("7월에는 신고 기한까지 상반기를 신고한다", () => {
    expect(defaultPeriod("2026-07-01")).toEqual({ year: 2026, half: 1 });
    expect(defaultPeriod("2026-07-27")).toEqual({ year: 2026, half: 1 });
    // 7월에 쓴 영수증이 신고 중인 상반기를 밀어내지 않는다.
    const book = createBook("2026-07-10");
    put(book, [row({ date: "2026-05-01" }), row({ date: "2026-07-03", merchant: "합성문구" })]);
    settlePeriod(book, "2026-07-10");
    expect(book.period).toEqual({ year: 2026, half: 1 });
  });
  it("올린 자료의 기간으로 옮긴다", () => {
    const book = createBook(TODAY);
    put(book, [row({ date: "2026-03-01" })]);
    expect(settlePeriod(book)).toBe(true);
    expect(book.period).toEqual({ year: 2026, half: 1 });
  });
});

describe("자동 분류", () => {
  const of = (merchant: string, supply = 10_000) => classify({ merchant, supply, evidence: "card" });
  it("아는 가게는 바로, 식당·마트는 물어본다", () => {
    expect(of("KT 통신요금")).toMatchObject({ account: "comms", use: "business" });
    expect(of("KTX 서울-대전")).toMatchObject({ account: "travel", use: "business" });
    expect(of("봄날한식당")).toMatchObject({ account: "welfare", use: "ask" });
    expect(of("이마트 월평점")).toMatchObject({ use: "ask" });
    expect(of("튼튼치과")).toMatchObject({ use: "personal" });
    expect(of("알수없는곳")).toMatchObject({ use: "ask" });
  });
  it("100만원 넘는 장비는 자산, 컴퓨터는 바로 비용", () => {
    expect(of("커피머신 설비", 3_000_000).account).toBe("asset");
    expect(of("노트북 컴퓨존", 2_000_000).account).toBe("supplies");
  });
});

describe("장부", () => {
  it("영수증 사진과 홈택스 목록의 같은 거래는 한 번만 센다", () => {
    const book = createBook(TODAY);
    const first = ingestExtraction(book, receipt(["신용카드 매출전표", "다이소 유성점", "거래일시 2026-08-01 10:00", "승인번호 12345678", "합계 11,000"]), "photo", TODAY);
    expect(first.doc.entryCount).toBe(1);
    expect(book.entries[0]!.vatMissing).toBe(true);
    const { duplicates } = put(book, [row({ merchant: "다이소", approvalNo: "12345678", registered: true })], "file");
    expect(duplicates).toBe(1);
    expect(book.entries).toHaveLength(1);
    expect(book.entries[0]).toMatchObject({ vat: 1000, docIds: ["photo", "file"], registered: true });
    expect(book.entries[0]!.vatMissing).toBeUndefined();
  });
  it("한 파일 안의 똑같은 두 건은 둘 다 남긴다", () => {
    const book = createBook(TODAY);
    expect(put(book, [row({}), row({})]).added).toHaveLength(2);
    expect(put(book, [row({}), row({})], "again").duplicates).toBe(2);
  });
  it("한 번 고르면 같은 가게에 모두 적용하고 다음에도 기억한다", () => {
    const book = createBook(TODAY);
    put(book, [row({ merchant: "봄날식당" }), row({ merchant: "봄날식당", date: "2026-08-02", total: 22_000, supply: 20_000, vat: 2_000 })]);
    expect(buildQuestions(book)).toHaveLength(1);
    const result = patchEntry(book, book.entries[0]!.id, { account: "welfare", use: "business" })!;
    expect(result.also).toBe(1);
    expect(buildQuestions(book)).toHaveLength(0);
    put(book, [row({ merchant: "봄날식당", date: "2026-09-02" })], "d2");
    expect(book.entries[2]).toMatchObject({ use: "business", account: "welfare" });
  });
  it("자료를 지우면 그 자료에만 있던 거래도 사라진다", () => {
    const book = createBook(TODAY);
    put(book, [row({})], "a");
    put(book, [row({}), row({ date: "2026-08-09" })], "b");
    removeDoc(book, "b");
    expect(book.entries).toHaveLength(1);
  });
  it("귀속연도를 모르는 월급 자료는 넣지 않는다", () => {
    const book = createBook(TODAY);
    const { doc } = ingestExtraction(book, receipt(["근로소득 원천징수영수증", "총급여 30,000,000"]), "x", TODAY);
    expect(doc.status).toBe("failed");
    expect(doc.message).toContain("귀속연도");
    expect(book.answers.wageGross ?? null).toBeNull();
    expect(book.entries).toHaveLength(0);
  });
});

describe("부가세", () => {
  const book = createBook(TODAY);
  book.answers.consumerFacing = true;
  put(book, [
    row({ direction: "sale", merchant: "거래처", evidence: "tax_invoice", supply: 1_000_000, vat: 100_000, total: 1_100_000 }),
    row({ direction: "sale", merchant: "카드 매출", supply: 10_000_000, vat: 1_000_000, total: 11_000_000 }),
    row({ merchant: "가온빌딩", hint: "월세", evidence: "tax_invoice", supply: 1_200_000, vat: 120_000, total: 1_320_000 }),
    row({ merchant: "다이소" }),
    row({ merchant: "KTX", supply: 50_000, vat: 5_000, total: 55_000 }),
    row({ merchant: "화환나라", evidence: "tax_invoice", supply: 100_000, vat: 10_000, total: 110_000 }),
    row({ merchant: "행복문구", evidence: "simple_receipt", supply: 40_000, vat: 0, total: 40_000 }),
  ]);
  const vat = calculateVat(book);
  it("신고서 줄에 맞게 나눈다", () => {
    expect(vat.lines["1"]).toMatchObject({ supply: 1_000_000, vat: 100_000 });
    expect(vat.lines["3"]).toMatchObject({ supply: 10_000_000, vat: 1_000_000 });
    expect(vat.lines["10"]).toMatchObject({ supply: 1_300_000, vat: 130_000 });
    expect(vat.lines["15"]).toMatchObject({ supply: 10_000, vat: 1_000 });
    expect(vat.lines["17"]).toMatchObject({ supply: 100_000, vat: 10_000 });
    expect(vat.lines["18"]!.vat).toBe(121_000);
  });
  it("카드 발행 공제 1.3%와 전자신고 5천원을 뺀다", () => {
    expect(vat.lines["20"]!.vat).toBe(143_000);
    expect(vat.payable).toBe(1_100_000 - 121_000 - 143_000 - 5_000);
  });
  it("공제가 안 되는 이유를 알려준다", () => {
    expect(vatStatus(book.entries.find((e) => e.merchant === "KTX")!, book).ok).toBe(false);
    expect(vatStatus(book.entries.find((e) => e.merchant === "행복문구")!, book).why).toContain("간이영수증");
  });
  it("발행 공제는 낼 세금보다 커지지 않는다", () => {
    const small = createBook(TODAY);
    small.answers.consumerFacing = true;
    put(small, [row({ direction: "sale", supply: 1_000_000, vat: 100_000, total: 1_100_000 }), row({ evidence: "tax_invoice", supply: 990_000, vat: 99_000, total: 1_089_000 })]);
    expect(calculateVat(small).payable).toBe(-4_000);
  });
});

describe("소득세", () => {
  it("구간 경계에서 세액이 이어진다", () => {
    expect(incomeTaxOn(14_000_000)).toBe(840_000);
    expect(incomeTaxOn(50_000_000)).toBe(6_240_000);
    expect(incomeTaxOn(88_000_000)).toBe(15_360_000);
    expect(incomeTaxOn(150_000_000)).toBe(37_060_000);
    expect(incomeTaxOn(0)).toBe(0);
  });
  it("공제받는 부가세는 비용에서 빼고, 못 받으면 비용에 넣는다", () => {
    const book = createBook(TODAY);
    put(book, [row({ direction: "sale", supply: 30_000_000, vat: 3_000_000, total: 33_000_000 }), row({ merchant: "다이소" }), row({ merchant: "KTX", supply: 50_000, vat: 5_000, total: 55_000 })]);
    const income = calculateIncome(book);
    expect(income.expenseTotal).toBe(65_000);
    expect(income.income).toBe(29_935_000);
    expect(income.credits.child).toBe(0);
    book.answers.children = 3;
    expect(calculateIncome(book).credits.child).toBe(950_000);
  });
});

describe("절세 추천", () => {
  const book = createDemoBook("2026-12-29");
  const savings = buildSavings(book, "2026-12-29");
  const ids = savings.map((item) => item.id);
  it("자료에서 찾은 것과 연말까지 할 일을 큰 금액부터 권한다", () => {
    expect(ids).toEqual(expect.arrayContaining(["review", "cash-receipt-switch", "simple-receipt", "yellow-umbrella", "pension", "card-issue"]));
    const todo = savings.filter((item) => item.state === "todo" && item.amount !== null).map((item) => item.amount!);
    expect(todo).toEqual([...todo].sort((a, b) => b - a));
    for (const item of savings) expect(item.amount === null || item.amount > 0).toBe(true);
  });
  it("매달 나가던 통신비가 빠진 달을 찾는다", () => {
    expect(recurringGaps(book, "2026-12-29")).toMatchObject([{ merchant: "KT 통신요금", months: [11] }]);
  });
  it("창업감면과 중소기업감면은 하나만 권한다", () => {
    const relief = (bizType: string, bizItem: string, openDate = "2024-03-01", address = "대전광역시 유성구 예시로 12") => {
      const one = createDemoBook("2026-12-31"); Object.assign(one.profile, { bizType, bizItem, openDate, address });
      return buildSavings(one, "2026-12-29").filter(({ id }) => id === "startup" || id === "small-business").map(item => item.id);
    };
    expect(relief("음식점업", "한식")).toEqual(["startup"]);
    expect(relief("도매 및 소매업", "전자상거래 소매업")).toEqual(["startup"]);
    // 조특법 제6조③·제7조①에 없는 업종에는 권하지 않는다.
    for (const [type, item] of [["음식점업", "커피전문점"], ["부동산업", "비주거용 건물 임대업"], ["서비스업", "세무사업"]]) expect(relief(type!, item!)).toEqual([]);
    expect(relief("도매 및 소매업", "의류")).toEqual(["small-business"]);
    expect(relief("사업시설 관리, 사업 지원 및 임대 서비스업", "건축물 일반 청소업", "2015-03-01")).toEqual(["small-business"]);
    expect(relief("사업시설 관리, 사업 지원 및 임대 서비스업", "자동차 임대업")).toEqual([]);
    expect(relief("예술, 스포츠 및 여가관련 서비스업", "체력단련시설 운영업", "2015-03-01")).toEqual([]);
    expect(relief("음식점업", "한식", "2015-03-01")).toEqual([]);
    expect(relief("숙박 및 음식점업", "한식", "2015-03-01")).toEqual([]);
    expect(relief("숙박 및 음식점업", "한식")).toEqual(["startup"]);
    expect(relief("서비스업", "미용실", "2015-03-01")).toEqual([]);
  });
  it("매출이 1억400만원 이하면 청년이 아니어도 창업감면이 전액이다", () => {
    const tip = (scale: number) => {
      const one = createDemoBook("2026-12-31"); Object.assign(one.profile, { bizItem: "한식", birth: "1970-01-01", openDate: "2024-03-01" });
      for (const e of one.entries) if (e.direction === "sale") Object.assign(e, { supply: Math.round(e.supply * scale), vat: Math.round(e.vat * scale), total: Math.round(e.supply * scale) + Math.round(e.vat * scale) });
      const income = calculateIncome(one);
      return { small: income.revenue <= 104_000_000, amount: buildSavings(one, "2026-12-29").find(({ id }) => id === "startup")!.amount,
        full: Math.min(income.finalTax, income.ownTax), half: Math.min(income.finalTax, Math.floor(income.ownTax / 2)) };
    };
    const [low, high] = [0.4, 4].map(tip);
    expect(low).toMatchObject({ small: true, amount: low!.full });
    expect(high).toMatchObject({ small: false, amount: high!.half });
    expect(low!.full).toBeGreaterThan(low!.half);
  });
  it("절세액은 낼 세금을 넘지 않는다", () => {
    const { finalTax } = calculateIncome(book);
    for (const id of ["yellow-umbrella", "pension"]) expect(savings.find((item) => item.id === id)!.amount!).toBeLessThanOrEqual(finalTax);
  });
  it("빈 장부에는 추천이 없다", () => {
    expect(buildSavings(createBook(TODAY), TODAY)).toEqual([]);
  });
});

describe("신고서", () => {
  const book = createDemoBook("2026-12-29");
  it("화면 줄과 계산이 같고 빠진 것을 알려준다", () => {
    const forms = businessForms(book);
    expect(forms.map((form) => form.id)).toEqual(["vat", "card-slips", "sales-invoices", "purchase-invoices", "ledger", "income"]);
    const vat = calculateVat(book);
    expect(forms[0]!.lines.find((line) => line.no === "30")!.tax).toBe(vat.payable);
    expect(forms[0]!.missing.some((item) => item.key === "review")).toBe(true);
    const slips = forms[1]!.lines.find((line) => line.no === "4")!;
    expect(slips.tax).toBe(vat.lines["15"]!.vat);
  });
  it("세금계산서 합계표가 신고서 (1)·(10)과 맞는다", () => {
    const { electronic } = groupInvoices(book, "sale");
    expect(electronic.reduce((acc, party) => acc + party.supply, 0)).toBe(calculateVat(book).lines["1"]!.supply);
  });
  it("간이과세자에게는 일반과세자 신고서를 내주지 않는다", () => {
    const simple = createDemoBook("2026-12-29");
    simple.profile.taxpayer = "simplified";
    expect(businessForms(simple).some((form) => form.id === "vat")).toBe(false);
  });
});

it("사업자 소득세도 경로·장애인·한부모·부녀자 추가공제를 받는다", () => {
  const book = createDemoBook("2026-12-31");
  book.answers = { ...book.answers, dependents: 2, children: 0 };
  const extra = (patch: Partial<typeof book.answers>) => calculateIncome({ ...book, answers: { ...book.answers, ...patch } });
  const none = extra({});
  const all = extra({ elder: 1, disabled: 9, single: true, woman: true });
  // 100만 + 200만 × 3명(나와 가족 둘) + 한부모 100만. 부녀자는 겹쳐서 빠진다.
  expect(all.deductions).toMatchObject({ extra: 8_000_000, extras: { disabled: 3, single: true, woman: false } });
  expect(all.base).toBe(none.base - 8_000_000);
  expect(extra({ single: true, dependents: 0 }).deductions.extra).toBe(0);
  expect(none.income).toBeGreaterThan(30_000_000);
  expect(extra({ woman: true }).deductions.extra).toBe(0);
});
