import { expect, it } from "vitest";
import { type Book, type Entry, buildQuestions, businessForms, calculateVat, createDemoBook, entriesFromTable, extractDocument, lettings, parseTable, patchEntry, paymentNotice, periodRange, simpleVat, addEntries, createBook } from "../index";
import { depositInterest } from "../rent";

const ME = "120-81-47521", SHOP = "220-81-62517";
const bill = (book: Book, over: Partial<Entry> = {}): Entry => ({ ...book.entries.find(e => e.direction === "sale")!, id: `b${book.entries.length}`, evidence: "tax_invoice", electronic: true,
  date: "2026-11-10", issuedOn: "2026-11-10", sentOn: "2026-11-11", supply: 1_000_000, vat: 100_000, total: 1_100_000, ...over });

it("지난해 매출을 모르면 전자세금계산서 공제를 넣지 않고 3억원 미만인지 한 번 묻는다", () => {
  const book = createDemoBook("2026-12-31");
  book.entries.push(bill(book), bill(book));
  const asked = () => buildQuestions(book).some(q => q.answerKey === "smallPriorSales");
  const credit = () => calculateVat(book).lines["58"]!.vat;
  expect([credit(), asked(), calculateVat(book).held]).toEqual([0, true, true]);
  expect(calculateVat(book).review.join()).toContain("2025년 매출이 3억원 미만인지");
  book.answers.smallPriorSales = true;
  expect([credit(), asked(), calculateVat(book).held]).toEqual([400, false, false]);
  book.answers.smallPriorSales = false;
  expect([credit(), asked(), calculateVat(book).held]).toEqual([0, false, false]);
  // 올해 연 가게는 지난해 매출이 없다 (시행령 제89조①2).
  book.answers.smallPriorSales = null;
  book.profile.openDate = "2026-03-02";
  expect([credit(), asked()]).toEqual([400, false]);
  // 지난해 매출을 올렸으면 묻지 않고 그 합계로 본다. 3억원부터는 받지 못한다.
  book.profile.openDate = "2024-03-02";
  book.entries.push(bill(book, { date: "2025-05-10", supply: 299_999_999, vat: 30_000_000, total: 329_999_999 }));
  expect([credit(), asked()]).toEqual([400, false]);
  book.entries.push(bill(book, { date: "2025-06-10", supply: 1, vat: 0, total: 1 }));
  expect([credit(), asked()]).toEqual([0, false]);
});

it("공제받을 전자세금계산서가 없거나 간이과세자면 지난해 매출을 묻지 않는다", () => {
  const book = createDemoBook("2026-12-31");
  expect(buildQuestions(book).some(q => q.answerKey === "smallPriorSales")).toBe(false);
  book.entries.push(bill(book));
  book.profile.taxpayer = "simplified";
  // 간이과세자는 지난해 공급대가가 1억400만원보다 적은 사람이라 3억원을 넘을 수 없다.
  expect(buildQuestions(book).some(q => q.answerKey === "smallPriorSales")).toBe(false);
  expect(simpleVat(book).review.join()).not.toContain("3억원");
});

it("2025년 보증금 이자도 연 3.1%로 셈하고, 이자율이 나오지 않은 2027년은 넣지 않는다", () => {
  const book = createBook("2026-01-10");
  Object.assign(book.profile, { taxpayer: "general", bizType: "부동산업", bizItem: "비주거용 건물 임대업", openDate: "2020-01-01" });
  book.tenants = [{ id: "a", name: "합성상회", no: "1208147521", floor: "1", unit: "", area: "33", deposit: 100_000_000, rent: 1_000_000 }];
  const at = (year: number, half: 1 | 2) => { book.period = { year, half }; return depositInterest(book, book.period); };
  // 1억원 × 3.1% × 184일 ÷ 365일
  expect([at(2025, 2).supply, at(2026, 2).supply]).toEqual([1_562_740, 1_562_740]);
  expect(at(2025, 1).supply).toBe(1_537_260); // 181일
  expect(at(2025, 2).ask).toBe("");
  expect(at(2027, 1)).toMatchObject({ supply: 0, ask: expect.stringContaining("2027년 이자율") });
  expect(at(2024, 2).supply).toBe(0);
  book.period = { year: 2025, half: 2 };
  expect(calculateVat(book).lines["4"]).toMatchObject({ supply: 1_562_740, vat: 156_274 });
  expect(lettings(book, book.period)[0]!.interest).toBe(1_562_740);
});

it("폐업한 일반 임대업은 간주임대료를 폐업일까지, 이미 닫은 반기는 0으로 계산한다", () => {
  const book = createBook("2026-12-31");
  Object.assign(book.profile, { taxpayer: "general", bizType: "부동산업", bizItem: "비주거용 건물 임대업", openDate: "2020-01-01", closeDate: "2026-10-15" });
  book.period = { year: 2026, half: 2 };
  book.answers.selfFiling = false;
  book.tenants = [{ id: "a", name: "합성", no: "", floor: "", unit: "", area: "33", deposit: 100_000_000, rent: 1_000_000 }];
  // 7/1~10/15는 양끝 포함 107일. 반기 184일을 쓰면 안 된다.
  const expected = Math.round(100_000_000 * 31 * 107 / 365_000);
  expect(depositInterest(book, book.period)).toMatchObject({ supply: expected, vat: Math.floor(expected / 10), ask: "" });
  expect(calculateVat(book).lines["4"]).toMatchObject({ supply: expected, vat: Math.floor(expected / 10) });
  expect(businessForms(book).find(f => f.id === "vat")?.lines.find(l => l.no === "4")?.amount).toBe(expected);
  expect(depositInterest(book, { year: 2026, half: 1 }).supply).toBe(1_537_260);
  expect(lettings(book, { year: 2027, half: 1 })).toEqual([]);
  expect(depositInterest(book, { year: 2027, half: 1 })).toMatchObject({ supply: 0, ask: "" });
});

it("간이 임대업 간주임대료 계산은 화면에서 고른 해가 아닌 요청된 귀속연도를 따른다", () => {
  const book = createBook("2026-12-31");
  Object.assign(book.profile, { taxpayer: "simplified", bizType: "부동산업", bizItem: "비주거용 건물 임대업", openDate: "2025-01-01", closeDate: "2026-01-31" });
  book.period = { year: 2026, half: 2 };
  book.tenants = [{ id: "a", name: "합성", no: "", floor: "", unit: "", area: "33", deposit: 100_000_000, rent: 1_000_000 }];
  expect(depositInterest(book, { year: 2025, half: 2 }).supply).toBe(3_100_000);
  expect(depositInterest(book, book.period).supply).toBe(Math.round(100_000_000 * 31 * 31 / 365_000));
  expect(book.period).toEqual({ year: 2026, half: 2 });
});

it("예정신고로 줄일 수 있는지는 면세 매출을 빼고 견준다", () => {
  const book = createDemoBook("2026-12-31"), like = book.entries.find(e => e.direction === "sale")!;
  const sale = (date: string, supply: number, over: Partial<Entry> = {}) => ({ ...like, id: date + supply, date, supply, vat: supply / 10, total: supply * 1.1, ...over });
  const free = { evidence: "invoice" as const, vat: 0 };
  book.profile.openDate = "";
  book.period = { year: 2027, half: 1 };
  book.entries = [sale("2026-08-03", 30_000_000), sale("2026-09-03", 60_000_000, free), sale("2027-02-03", 12_000_000)];
  // 과세만 보면 1,200만 × 3 > 3,000만이다. 면세까지 더하면 3분의 1보다 적어 보였다.
  expect(paymentNotice(book, "2027-04-01")).toMatchObject({ id: "vat", less: false });
  book.entries[2] = sale("2027-02-03", 9_999_999);
  book.entries.push(sale("2027-02-05", 50_000_000, free));
  expect(paymentNotice(book, "2027-04-01")).toMatchObject({ id: "vat", less: true });
  // 면세로만 팔았으면 부가세 고지서는 오지 않고, 소득세 중간예납은 그대로 알린다.
  book.entries = [sale("2026-08-03", 30_000_000, free)];
  expect(paymentNotice(book, "2027-04-01")).toBeNull();
  expect(paymentNotice(book, "2027-11-10")).toMatchObject({ id: "income" });
});

it.each(["작성일자", "작성 연월일", "공급일자", "공급 연월일", "공급일"])("홈택스 목록의 날짜 칸이 '%s'여도 그날로 읽는다", title => {
  const t = parseTable([
    [title, "승인번호", "발급일자", "전송일자", "공급자사업자등록번호", "상호", "공급받는자사업자등록번호", "상호", "합계금액", "공급가액", "세액"],
    ["2027-07-15", "A", "2027-08-02", "2027-08-03", SHOP, "가온빌딩", ME, "모퉁이", 110_000, 100_000, 10_000],
  ], "매입전자세금계산서목록.xls", ME)!;
  expect(t.rows).toHaveLength(1);
  expect(t.rows[0]).toMatchObject({ date: "2027-07-15", issuedOn: "2027-08-02", sentOn: "2027-08-03", supply: 100_000, vat: 10_000 });
});

it("두 날짜 칸이 함께 있고 서로 다르면 확인을 받는다", () => {
  const rows = (made: string) => parseTable([
    ["작성일자", "공급일자", "공급자사업자등록번호", "상호", "공급받는자사업자등록번호", "상호", "합계금액", "공급가액", "세액"],
    [made, "2027-07-15", SHOP, "가온빌딩", ME, "모퉁이", 110_000, 100_000, 10_000],
  ], "매입전자세금계산서목록.xls", ME)!.rows[0]!;
  expect(rows("2027-07-15").check).toBeUndefined();
  expect(rows("2027-07-20").check).toBeTruthy();
});

it("종이 세금계산서의 '공급 연월일'도 거래일로 읽고, '공급일반'은 날짜 칸으로 보지 않는다", () => {
  const invoice = (head: string) => extractDocument([["전자세금계산서", `등록번호 ${SHOP} 등록번호 ${ME}`, "공급자 공급받는자",
    "상호(법인명) 가온빌딩 성명 김가온 상호(법인명) 모퉁이 성명 이모퉁", head, "2027/07/15 1,200,000 120,000",
    "월 일 품목 규격 수량 단가 공급가액 세액", "07 15 7월 임대료 1,200,000 120,000", "합계금액 1,320,000"]]);
  for (const head of ["작성일자 공급가액 세액 수정사유", "공급일자 공급가액 세액 수정사유", "공급 연월일 공급가액 세액 수정사유"])
    expect(invoice(head)).toMatchObject({ date: "2027-07-15", supply: 1_200_000, vat: 120_000, total: 1_320_000 });
});

it("직접 적은 거래처 번호는 원본을 다시 맞춰도 남고, 금액은 고친 것으로 보지 않는다", () => {
  const book = createBook("2027-01-10");
  Object.assign(book, { period: { year: 2026, half: 2 } });
  Object.assign(book.profile, { bizNo: ME, taxpayer: "general" });
  const list = (id: string) => entriesFromTable(book, parseTable([
    ["작성일자", "승인번호", "공급자사업자등록번호", "상호", "공급받는자사업자등록번호", "상호", "합계금액", "공급가액", "세액"],
    ["2026-07-15", "A1", "220-81-62518", "가온빌딩", ME, "모퉁이", 110_000, 100_000, 10_000]], "매입전자세금계산서목록.xls", ME)!.rows, id);
  addEntries(book, list("a"));
  const [entry] = book.entries;
  expect(entry!.merchantNo).toBeUndefined(); // 없는 번호는 읽지 않은 것으로 둔다.
  patchEntry(book, entry!.id, { merchantNo: SHOP });
  expect(book.entries[0]).toMatchObject({ merchantNo: SHOP, merchantNoEdited: true });
  expect([book.entries[0]!.edited, book.entries[0]!.amountEdited]).toEqual([undefined, undefined]);
  addEntries(book, list("b"));
  expect(book.entries).toHaveLength(1);
  expect(book.entries[0]!.merchantNo).toBe(SHOP);
  expect(periodRange(book.period).end).toBe("2026-12-31");
});
