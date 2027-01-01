import { expect, it } from "vitest";
import { sector } from "../annual";
import { eInvoiceDuty } from "../tax";
import { calculateVat, letsProperty, changeAnswers, buildSavings, settlePeriod, entriesFromTable, parseTable, addEntries, businessForms, exemptStatus, changeProfile, ledgerLines, buildQuestions, businessFilings, businessMaterials, calculateIncome, createBook, extractDocument,
  ingestExtraction, removeDoc, selectPeriod, simpleVat, type Book, type Entry } from "../index";

function store(taxpayer: Book["profile"]["taxpayer"] = "simplified", year = 2026) {
  const b = createBook("2026-08-01");
  b.period = { year, half: 2 };
  Object.assign(b.profile, { taxpayer, bizType: "소매업", openDate: "2018-01-01" });
  return b;
}
function row(total: number, patch: Partial<Entry> = {}): Entry {
  return { id: "row", date: "2026-02-04", docIds: ["sale"], merchant: "합성", account: "sales", use: "business",
    reason: "", direction: "sale", evidence: "etc", supply: total, vat: 0, total, ...patch };
}

it.each([[11_000_000_000, 68_000_000], [51_000_000_000, 146_300_000]])("매출 %i원의 기업업무추진비는 100억·500억 초과분을 구간별로 계산한다", (sales, cap) => {
  const b = store("general");
  b.entries = [row(sales * 11 / 10, { supply: sales, vat: sales / 10, evidence: "tax_invoice" }),
    row(150_000_000, { direction: "purchase", account: "entertain", evidence: "card" })];
  expect(calculateIncome(b).expenseTotal).toBe(cap);
  expect(businessFilings(b).find(f => f.id === "income")!.review.join()).toContain("중소기업");
});

it("소득 300만원에서 기본공제와 노란우산을 빼고 국민연금 50만원만 공제한다", () => {
  const b = store("exempt");
  b.entries = [row(3_000_000, { evidence: "invoice" })];
  b.answers.nationalPension = 1_500_000;
  b.answers.yellowUmbrella = 1_000_000;
  expect(calculateIncome(b).deductions).toMatchObject({ pension: 500_000, total: 3_000_000 });
});

it("사업장 계산에서 자동 안분·이월할 수 없는 금액을 신고별로 구분한다", () => {
  const b = store("general");
  b.profile.bizType = "음식점업";
  b.entries = [row(1_100_000, { supply: 1_000_000, vat: 100_000 }), row(1_000_000, { evidence: "invoice" }),
    row(1_090_000, { direction: "purchase", account: "goods", evidence: "invoice" }),
    row(2_200_000, { direction: "purchase", account: "goods", evidence: "tax_invoice", supply: 2_000_000, vat: 200_000 })];
  selectPeriod(b, { year: 2026, half: 1 });
  const [vat, income] = businessFilings(b);
  // 부가세를 내고 산 재료는 과세 장사에 쓴 것이라 나누지 않는다. 원재료 적격분은 별도 심사 전 자동 반영하지 않는다.
  expect(calculateVat(b).shared).toBeNull();
  expect(vat!.review.join()).toContain("의제매입");
  expect(income!.review.join()).toContain("결손금");
  b.profile.bizType = "부동산임대업";
  b.entries = [row(11_000_000, { supply: 10_000_000, vat: 1_000_000 })];
  b.answers.yellowUmbrella = 2_000_000;
  expect(businessFilings(b)[1]!.review.join()).toContain("노란우산");
});

it("등록증에 적힌 말로 상가 임대인을 알아본다", () => {
  const lets = (bizType: string, bizItem: string, industryCode = "") => {
    const b = createBook("2026-12-31"); Object.assign(b.profile, { bizType, bizItem, industryCode });
    return letsProperty(b);
  };
  for (const [type, item] of [["부동산업", "비주거용 건물 임대업"], ["부동산", "점포 임대"], ["부동산임대업", ""], ["부동산업", "상가"], ["음식점업, 부동산업", "한식, 비주거용 건물 임대업(점포, 자기땅)"]])
    expect(lets(type!, item!), `${type}/${item}`).toBe(true);
  for (const [type, item] of [["부동산업", "주거용 건물 임대업"], ["부동산업", "주택임대"], ["부동산업", "부동산 중개업"], ["임대업", "자동차 임대"], ["소매업", "의류"], ["서비스업", "정수기 임대"]])
    expect(lets(type!, item!), `${type}/${item}`).toBe(false);
  expect(lets("", "", "701201")).toBe(true);
});
it("표준산업분류 이름으로 적힌 업태도 종목으로 가린다", () => {
  const rate = (bizType: string, bizItem: string) => { const b = store(); Object.assign(b.profile, { bizType, bizItem }); return sector(b); };
  expect(rate("숙박 및 음식점업", "한식 일반 음식점업")).toEqual({ mixed: false, rate: "15" });
  expect(rate("숙박 및 음식점업", "펜션")).toEqual({ mixed: false, rate: "25" });
  expect(rate("협회 및 단체, 수리 및 기타 개인 서비스업", "자동차 종합 수리업").rate).toBe("30");
  expect(rate("부동산업", "부동산 중개 및 대리업").rate).toBe("40");
  expect(rate("서비스업", "스터디카페").rate).toBeUndefined();
});
it.each([["소매업", 15], ["소화물 전문 운송업", 20], ["숙박업", 25], ["정보통신업", 30], ["부동산임대업", 40],
["인물사진 촬영업", 30], ["전문·과학 및 기술서비스업", 40]] as const)("업종별 연간 공급대가 %s", (name, rate) => {
  const b = store();
  b.profile.bizType = name;
  b.entries.push(row(40_000_000), row(10_000_000, { date: "2026-08-01" }));
  expect(simpleVat(b).output).toBe(50_000 * rate);
  expect(businessFilings(b)[0]).toMatchObject({ id: "vat-simple", amount: 50_000 * rate - 5000, due: "2027-01-25" });
});

it("업종코드와 한 번의 업종 선택, 연도별 답변", () => {
  const b = store();
  b.profile.bizType = "";
  b.entries.push(row(50_000_000));
  const q = buildQuestions(b).filter(q => q.answerKey === "simpleIndustry");
  expect(q).toHaveLength(1);
  expect(q[0]!.options).toHaveLength(5);
  expect(simpleVat(b).payable).toBeNull();
  b.answers.simpleIndustry = "20";
  selectPeriod(b, { year: 2025, half: 1 });
  expect(b.answers.simpleIndustry).toBeUndefined();
  selectPeriod(b, { year: 2026, half: 1 });
  expect(simpleVat(b).output).toBe(1_000_000);
  delete b.answers.simpleIndustry;
  b.profile.industryCode = "525101";
  expect(simpleVat(b).output).toBe(750_000);
  expect(buildQuestions(b)).toHaveLength(0);
});

it("4,800만원 경계와 한 달 미만 개업, 면제여도 신고", () => {
  const b = store();
  b.entries = [row(47_999_999)];
  expect(simpleVat(b)).toMatchObject({ exempt: true, payable: 0 });
  b.entries = [row(48_000_000)];
  expect(simpleVat(b).payable).toBe(715_000);
  b.profile.openDate = "2026-12-31";
  b.entries = [row(4_000_000, { date: b.profile.openDate })];
  expect(simpleVat(b).payable).toBe(55_000);
  b.entries = [row(3_999_999, { date: b.profile.openDate })];
  expect(businessFilings(b)[0]).toMatchObject({ form: "vat-simple", amount: 0 });
});

it("매입 → 전자신고 → 발행 공제, 이미 낸 금액까지만 환급", () => {
  const b = store();
  const buy = { direction: "purchase", account: "goods", evidence: "tax_invoice", vat: 2_000_000, supply: 20_000_000 } as const;
  b.entries = [row(50_000_000, { evidence: "card" }), row(22_000_000, buy), row(22_000_000, { ...buy, vatBlocked: "불공제" }),
  row(40_000, { direction: "purchase", account: "tax", merchant: "납부한 부가가치세" })];
  b.answers.vatPrepaid = 500_000;
  expect(simpleVat(b)).toMatchObject({ purchaseCredit: 110_000, filingCredit: 5000, issueCredit: 635_000, payable: -500_000 });
  expect(calculateIncome(b)).toMatchObject({ revenue: 50_000_000, expenseTotal: 44_040_000 });
  b.entries.push(row(154_000_000, { ...buy, supply: 140_000_000, vat: 14_000_000 }));
  expect(simpleVat(b)).toMatchObject({ credits: 750_000, filingCredit: 0, issueCredit: 0, payable: -500_000 });
});

it("간이 발행공제 잔여세액이 없으면 소비자 상대 여부로 보류하지 않는다", () => {
  const b = store();
  b.profile.bizType = "정보통신업";
  b.entries = [row(55_000_000, { evidence: "card" }), row(330_000_000, {
    direction: "purchase", evidence: "tax_invoice", account: "asset", supply: 300_000_000, vat: 30_000_000,
  })];
  // 55,000,000 × 30% × 10% = 330,000,000 × 0.5% = 1,650,000
  expect(simpleVat(b)).toMatchObject({ payable: 0, purchaseCredit: 1_650_000, issueCredit: 0 });
  expect(buildQuestions(b).some(q => q.answerKey === "consumerFacing")).toBe(false);
  b.entries.pop();
  expect(simpleVat(b).payable).toBeNull();
  expect(buildQuestions(b).some(q => q.answerKey === "consumerFacing")).toBe(true);
});

it("간이 예정신고 세액 미확인은 발행공제 잔여세액 0원이 아니다", () => {
  const b = store();
  b.profile.bizType = "정보통신업";
  b.entries = [row(55_000_000, { evidence: "card" }),
    row(11_000_000, { evidence: "tax_invoice", supply: 10_000_000, vat: 1_000_000 })];
  // 6,600만 × 30% × 10% = 198만. (26) 확인 전에도 발행공제 대상 여부가 필요하다.
  expect(simpleVat(b).review.join()).toContain("7월에 신고한 세금");
  expect(buildQuestions(b).some(q => q.answerKey === "consumerFacing")).toBe(true);
});

it("예정부과 고지는 반기를 바꿔도 한 번만, 원본 삭제 시 해제", () => {
  const b = store();
  b.entries = [row(70_000_000)];
  const x = extractDocument([["부가가치세 예정부과 고지서", "2026년 귀속", "예정부과세액 500,000원"]]);
  const { doc } = ingestExtraction(b, x, "d", "2026-07-01");
  expect(doc.status).toBe("done");
  b.docs.push({ ...doc, id: "d", name: "합성", ext: "pdf", sha256: "", size: 1, uploadedAt: "" });
  selectPeriod(b, { year: 2026, half: 1 });
  expect(simpleVat(b).payable).toBe(545_000);
  removeDoc(b, "d");
  selectPeriod(b, { year: 2026, half: 2 });
  expect(simpleVat(b).payable).toBe(1_045_000);
});

it("7월 발급 기준 변경과 상반기 예정신고, 전환·겸업은 보류", () => {
  const b = store();
  b.entries = [row(48_000_000, { date: "2024-01-01" }), row(30_000_000, { date: "2025-01-01" }),
  row(50_000_000, { evidence: "tax_invoice", supply: 45_454_545, vat: 4_545_455 })];
  expect(simpleVat(b).notes.join(" ")).toMatch(/상반기에는 세금계산서를 발급하는/);
  expect(simpleVat(b).review.join(" ")).toContain("7월에 신고한 세금");
  b.entries.push(row(80_000_000, { date: "2025-02-01" }));
  expect(simpleVat(b).payable).toBeNull();
  b.entries.pop();
  b.profile.bizType = "제조업 및 소매업";
  expect(simpleVat(b).payable).toBeNull();
});

it("간이·면세 자료는 연간, 일반은 반기", () => {
  for (const type of ["simplified", "exempt", "general"] as const) {
    const b = store(type);
    b.entries.push(row(100));
    expect(businessMaterials(b, "2027-01-01").find(m => m.id === "sales")?.state).toBe(type === "general" ? "maybe" : "done");
  }
});


it("국세청 학원 작성 예시 2021년 수입 4,130만원·적격증명 320만원", () => {
  const b = store("exempt", 2021);
  b.profile.bizType = "학원";
  b.entries = [row(36_000_000, { date: "2021-01-01", evidence: "card" }),
  row(5_300_000, { date: "2021-12-31", evidence: "cash_receipt" }),
  row(1_000_000, { date: "2021-04-01", evidence: "invoice", electronic: false, direction: "purchase", account: "goods" }),
  row(2_200_000, { date: "2021-07-01", evidence: "tax_invoice", electronic: false, direction: "purchase", account: "goods", supply: 2_000_000, vat: 200_000 })];
  expect(exemptStatus(b)).toMatchObject({ total: 41_300_000, card: 36_000_000, cash: 5_300_000, proof: 3_200_000, paper: 1_000_000, taxPaper: 2_200_000 });
  const forms = businessForms(b);
  expect(forms[0]).toMatchObject({ id: "exempt-status", due: "2022-02-10", result: { amount: 41_300_000 } });
  expect(forms.find(f => f.id === "exempt-purchases")?.result?.amount).toBe(1_000_000);
  expect(forms.find(f => f.id === "purchase-invoices")?.lines.at(-1)).toMatchObject({ amount: 2_000_000, tax: 200_000 });
  expect(calculateIncome(b)).toMatchObject({ revenue: 41_300_000, expenseTotal: 3_200_000 });
});

it.each([true, false])("계산서 우선과 삭제 복원, 계산서 먼저 %s", first => {
  const b = store("exempt");
  const invoice = row(400, { id: "i", docIds: ["i"], evidence: "invoice", electronic: false });
  const slip = row(400, { id: "c", docIds: ["c"], evidence: "card" });
  for (const r of first ? [invoice, slip] : [slip, invoice]) addEntries(b, [r]);
  b.entries.push(row(100), row(200, { evidence: "cash_receipt_personal" }));
  expect(exemptStatus(b)).toMatchObject({ total: 700, invoice: 400, card: 0, cash: 200, other: 100 });
  expect(businessForms(b).find(f => f.id === "exempt-sales")?.result?.amount).toBe(400);
  removeDoc(b, "i");
  expect(exemptStatus(b)).toMatchObject({ total: 700, invoice: 0, card: 400 });
});

it.each(["general", "simplified", "exempt"] as const)("신고 목록·신고서·장부와 두 반기 합계 %s", type => {
  const b = store(type);
  b.entries = [row(55_000_000, { supply: 50_000_000, vat: 5_000_000 }), row(11_000_000, { date: "2026-11-03", supply: 10_000_000, vat: 1_000_000 })];
  const [first, income] = businessFilings(b);
  const forms = businessForms(b);
  expect(forms[0]?.id).toBe(first!.form);
  expect(first?.id).toBe(type === "general" ? "vat" : type === "simplified" ? "vat-simple" : "exempt-status");
  expect(forms[0]?.due).toBe(first?.due);
  expect(forms[0]?.result?.amount).toBe(type === "exempt" ? 66_000_000 : first!.amount);
  expect(income?.amount).toBe(calculateIncome(b).payable);
  expect(calculateIncome(b).revenue).toBe(type === "general" ? 60_000_000 : 66_000_000);
});

it("2027년 발행공제 연장과 법정 한도, 2028년 기본율", () => {
  for (const year of [2026, 2027, 2028]) {
    const b = store("simplified", year);
    b.entries = [row(800_000_000, { evidence: "cash_receipt", date: year + "-05-01" })];
    expect(simpleVat(b).issueCredit).toBe(year < 2028 ? 10_000_000 : 5_000_000);
  }
});
it.each([["552101", 15], ["222102", 20], ["551007", 25], ["452106", 30], ["701201", 40]] as const)("국세청 업종코드 %s", (code, rate) => {
  const b = store();
  Object.assign(b.profile, { industryCode: code, bizType: "" });
  b.entries = [row(50_000_000)];
  expect(simpleVat(b).output).toBe(rate * 50_000);
});
it("일반과 간이 사이에 예정액을 옮기지 않는다", () => {
  const b = store("general");
  b.answers.vatPrepaid = 330_000;
  changeProfile(b, { taxpayer: "simplified" });
  expect(b.answers.vatPrepaid).toBeNull();
  b.answers.vatPrepaid = 100_000;
  selectPeriod(b, { year: 2026, half: 1 });
  changeProfile(b, { taxpayer: "general" });
  expect(b.answers.vatPrepaid).toBeNull();
  selectPeriod(b, { year: 2026, half: 2 });
  expect(b.answers.vatPrepaid).toBe(330_000);
  changeProfile(b, { taxpayer: "simplified" });
  expect(b.answers.vatPrepaid).toBe(100_000);
});

it("간이 실제 납부분만 제세공과금에 반영하고 고지액은 경비에서 제외", () => {
  const b = store();
  b.answers.vatPrepaid = 510_000;
  b.answers.simpleVatPaid = 210_000;
  expect(calculateIncome(b).expenses.tax).toBe(210_000);
  expect(ledgerLines(b).rows.find(r => r.label === "제세공과금")?.amount).toBe(210_000);
  b.profile.taxpayer = "general";
  expect(calculateIncome(b).expenseTotal).toBe(0);
});


it("총액만 있는 카드매출은 등록증 업로드 순서와 관계없이 연간 신고에 반영", () => {
  for (const type of ["simplified", "exempt"] as const) for (const first of [true, false]) {
    const b = store(first ? type : "general");
    const table = parseTable([["승인일", "가맹점", "합계"], ["2026-02-13", "합성", 55_000_000]], "카드매출.csv")!;
    addEntries(b, entriesFromTable(b, table.rows, "d"));
    if (!first) changeProfile(b, { taxpayer: type });
    expect(calculateIncome(b).revenue).toBe(55_000_000);
    expect(type === "exempt" ? exemptStatus(b).card : simpleVat(b).slips).toBe(55_000_000);
    changeProfile(b, { taxpayer: "general" });
    expect(calculateIncome(b).revenue).toBe(0);
    expect(b.entries[0]?.check).toBeTruthy();
  }
});

it("전자 여부가 빠져도 계산서 총합은 같고 전자·종이 구분은 보류", () => {
  const b = store("exempt");
  b.entries = [row(80_000, { evidence: "invoice" })];
  const f = businessForms(b).find(f => f.id === "exempt-sales");
  expect(f?.result?.amount).toBe(80_000);
  expect(f?.lines[0]?.no).toBe("미확인");
  expect(f?.notes.join(" ")).toContain("전자");
});

it("면세사업장의 세금계산서 매출은 기타 매출로 채우지 않는다", () => {
  const b = store("exempt");
  b.entries = [row(110_000, { evidence: "tax_invoice", supply: 100_000, vat: 10_000 })];
  expect(businessForms(b)[0]).toMatchObject({ estimateOnly: true, result: null });
  expect(businessFilings(b)[0]?.review.join(" ")).toContain("세금계산서");
});

it("면제자의 예정부과 고지만으로 환급을 확정하지 않는다", () => {
  const b = store();
  b.entries = [row(30_000_000)];
  const x = extractDocument([["부가가치세 예정부과 고지서", "2026년 귀속", "예정부과세액 500,000원"]]);
  const { doc } = ingestExtraction(b, x, "d", "2026-07-01");
  b.docs.push({ ...doc, id: "d", name: "합성", ext: "pdf", sha256: "", size: 1, uploadedAt: "" });
  expect(simpleVat(b).payable).toBeNull();
  expect(simpleVat(b).review.join(" ")).toContain("7월에 낸 금액");
  changeAnswers(b, { vatPrepaid: 500_000 });
  expect(simpleVat(b).payable).toBe(-500_000);
});
it("개업일이 없어도 어느 달에 시작했든 면제라면 보류하지 않는다", () => {
  const b = store();
  b.profile.openDate = "";
  b.entries = [row(10_000_000)];
  expect(simpleVat(b).payable).toBe(0);
  b.entries[0]!.date = "2026-12-01";
  expect(simpleVat(b).payable).toBeNull();
});
it("예정신고 세액은 한 번만 빼고 토요일 신고기한은 월요일로", () => {
  const b = store();
  b.entries = [row(55_000_000, { evidence: "tax_invoice", supply: 50_000_000, vat: 5_000_000 })];
  b.answers.vatPrepaid = 200_000;
  expect(simpleVat(b).payable).toBe(620_000);
  expect(simpleVat(b).notes.join(" ")).toContain("2026-07-27");
});
it("전자신고 절세액은 연간 신고를 종이로 다시 계산한 차액", () => {
  const b = store();
  b.entries = [row(60_000_000)];
  const cash = buildSavings(b, "2026-12-30").find(s => s.id === "efile");
  const before = calculateIncome(b).finalTax + simpleVat(b).payable!;
  b.answers.selfFiling = false;
  expect(cash?.amount).toBe(calculateIncome(b).finalTax + simpleVat(b).payable! - before);
});
it("2월 10일까지 면세사업자는 올해 매출이 들어와도 전년도 신고를 먼저 보여 준다", () => {
  const b = store("exempt");
  b.entries = [row(50_000_000), row(2_000_000, { date: "2027-01-03" })];
  settlePeriod(b, "2027-02-09");
  expect(b.period.year).toBe(2026);
});

it("40% 업종도 공식 (9)와 업종명세 (58)~(62)에 적는다", () => {
  const b = store("simplified");
  b.profile.bizType = "";
  b.profile.industryCode = "701201";
  b.answers.consumerFacing = true;
  b.entries = [row(50_000_000, { evidence: "card" })];
  const form = businessForms(b).find(f => f.id === "vat-simple")!;
  expect(form.lines.find(l => l.no === "9")).toMatchObject({ label: "공급대가 × 40% × 10%", amount: 50_000_000, tax: 2_000_000 });
  expect(form.lines.find(l => l.no === "62")).toMatchObject({ label: "업종별 합계", amount: 50_000_000 });
  expect(form.lines.some(l => l.no === "10" || l.no === "63" || l.no === "67")).toBe(false);
});

it("간이 발급공제는 발급일이 아니라 2023년 7월 1일 공급분부터다", () => {
  const b = store("simplified", 2023);
  b.answers.vatPrepaid = 0;
  b.entries = [row(48_000_000, { date: "2021-10-01" }), row(48_000_000, { date: "2022-10-01" }),
    row(50_000_000, { date: "2023-08-01" }), ...["2023-06-30", "2023-07-01"].map(date => row(1_100_000, {
      id: date, date, supply: 1_000_000, vat: 100_000, evidence: "tax_invoice", electronic: true,
      issuedOn: "2023-07-03", sentOn: "2023-07-04" }))];
  expect(simpleVat(b)).toMatchObject({ sent: 1, invoiceCredit: 200 });
});

it("간이 발급공제로 잔액이 없어지면 카드 대상 질문 없이 (24)를 한도로 한다", () => {
  const b = store();
  b.answers.simpleIndustry = "15";
  b.profile.bizType = "";
  b.entries = [row(48_000_000, { date: "2025-01-01" }), row(46_900_000, { date: "2026-10-01", evidence: "card" }),
    row(1_100_000, { date: "2026-09-10", evidence: "tax_invoice", electronic: true, supply: 1_000_000, vat: 100_000,
      issuedOn: "2026-10-12", sentOn: "2026-10-13" }),
    row(142_980_000, { direction: "purchase", account: "goods", evidence: "tax_invoice", supply: 129_981_818, vat: 12_998_182 })];
  expect(simpleVat(b)).toMatchObject({ output: 720_000, purchaseCredit: 714_900, filingCredit: 5_000,
    invoiceCredit: 100, issueCredit: 0, credits: 720_000, payable: 0, consumerNeeded: false });
});

it("간이 발급공제 5,001건은 연 100만원까지, 2028년 발급은 제외한다", () => {
  const b = store("simplified", 2027);
  const bill = row(11_000, { date: "2027-12-20", evidence: "tax_invoice", electronic: true,
    issuedOn: "2027-12-31", sentOn: "2027-12-31", supply: 10_000, vat: 1_000 });
  b.entries = [row(48_000_000, { date: "2026-01-01" }), row(20_000_000, { date: "2027-07-01" }),
    ...Array.from({ length: 5001 }, (_, i) => ({ ...bill, id: String(i) })),
    { ...bill, issuedOn: "2028-01-03", sentOn: "2028-01-03" }];
  expect(simpleVat(b)).toMatchObject({ sent: 5001, invoiceCredit: 1_000_000 });
});

it("간이 상반기 발급이라도 직전 연도 면세 포함 확정 공급가액이 3억원이면 공제하지 않는다", () => {
  const b = store();
  b.answers.vatPrepaid = 0;
  b.entries = [row(50_000_000, { date: "2024-01-01" }), row(300_000_000, { date: "2025-01-01", evidence: "invoice" }),
    row(1, { date: "2025-05-01", check: "미확인" }), row(50_000_000, { date: "2026-08-01" }),
    row(1_100_000, { date: "2026-03-10", supply: 1_000_000, vat: 100_000, evidence: "tax_invoice", electronic: true,
      issuedOn: "2026-03-10", sentOn: "2026-03-11" })];
  expect(simpleVat(b).invoiceCredit).toBe(0);
});

it("간이과세자도 제때 보낸 전자세금계산서 한 장에 200원을 공제받는다", () => {
  const invoice = (id: string, patch: Partial<Entry> = {}) => row(1_100_000, { id, date: "2026-09-04", supply: 1_000_000, vat: 100_000,
    evidence: "tax_invoice", electronic: true, issuedOn: "2026-09-04", sentOn: "2026-09-05", ...patch });
  const b = store();
  b.answers.vatPrepaid = 0;
  b.entries = [row(60_000_000, { id: "last", date: "2025-03-02" }), row(60_000_000, { id: "sale", date: "2026-08-04" }),
    invoice("a"), invoice("b", { issuedOn: "2026-10-02", sentOn: "2026-10-05" }), // 토요일 다음 월요일
    invoice("late", { sentOn: "2026-09-08" }), invoice("paper", { electronic: false }), invoice("unread", { sentOn: undefined })];
  const v = simpleVat(b);
  expect([v.sent, v.invoiceCredit]).toEqual([2, 400]);
  expect(v.notes.join()).toContain("전자세금계산서 2장");
  expect(v.payable).toBe(v.output - v.filingCredit - 400);
  expect(businessForms(b).find(f => f.id === "vat-simple")!.lines.find(l => l.no === "20")!.tax).toBe(400);
  // 올해 연 가게와 지난해 매출이 4,800만원보다 적은 가게는 세금계산서를 발급하지 않는다(제36조①2)
  b.profile.openDate = "2026-02-01";
  expect(simpleVat(b).invoiceCredit).toBe(0);
  b.profile.openDate = "2018-01-01";
  b.entries[0]!.total = 40_000_000;
  expect(simpleVat(b).invoiceCredit).toBe(0);
});

it("간이과세자가 늦게 발급한 세금계산서는 납부가 면제돼도 공급가액의 1%를 가산세로 낸다", () => {
  const b = store();
  b.answers.vatPrepaid = 0;
  b.entries = [row(60_000_000, { id: "last", date: "2025-03-02" }),
    row(1_100_000, { id: "late", date: "2026-08-04", supply: 1_000_000, vat: 100_000, evidence: "tax_invoice", electronic: true, issuedOn: "2026-09-11", sentOn: "2026-09-11" }),
    row(1_100_000, { id: "fine", date: "2026-08-04", supply: 1_000_000, vat: 100_000, evidence: "tax_invoice", electronic: true, issuedOn: "2026-09-10", sentOn: "2026-09-10" })];
  expect(simpleVat(b)).toMatchObject({ exempt: true, payable: 10_000, late: { count: 1, vat: 10_000 } });
  const form = businessForms(b).find(f => f.id === "vat-simple")!;
  expect(form.result).toEqual({ label: "낼 부가세", amount: 10_000 });
  expect(form.lines.find(l => l.no === "28")!.tax).toBe(10_000);
  b.entries.push(row(60_000_000, { id: "sale", date: "2026-08-04" }));
  const v = simpleVat(b);
  expect(v.payable).toBe(v.output - v.credits + 10_000);
  const lines = businessForms(b).find(f => f.id === "vat-simple")!.lines;
  expect(["20", "24", "28", "29"].map(no => lines.find(l => l.no === no)?.tax)).toEqual([400, 5_400, 10_000, 937_600]);
});

it.each([[2020, 300_000_000], [2021, 200_000_000], [2022, 100_000_000], [2023, 80_000_000]] as const)("의무발급 %i년 면세 포함 경계와 종전 의무 종료", (year, threshold) => {
  const b = store("general");
  const told = (date: string) => eInvoiceDuty(b, [row(1_100_000, { date, evidence: "tax_invoice", supply: 1_000_000, vat: 100_000, electronic: false })], "2027-01-25");
  b.entries = [row(threshold - 1, { date: `${year}-02-01` })];
  expect(told(`${year + 1}-07-01`)).toHaveLength(0);
  b.entries.push(row(1, { date: `${year}-12-31`, evidence: "invoice" }));
  expect(told(`${year + 1}-06-30`)).toHaveLength(0);
  expect(told(`${year + 1}-07-01`).join()).toContain("10,000원");
  expect(told(`${year + 2}-06-30`)).toHaveLength(1);
  expect(told(`${year + 2}-07-01`)).toHaveLength(year >= 2022 ? 1 : 0);
});

it("의무발급 지연발급과 종이·전송 가산세를 중복하지 않고 기한 후 전송은 0.5%다", () => {
  const b = store("general");
  const bill = (electronic: boolean, issuedOn: string, sentOn?: string) => row(1_100_000, { date: "2026-08-01", supply: 1_000_000, vat: 100_000, evidence: "tax_invoice", electronic, issuedOn, sentOn });
  b.entries = [row(80_000_000, { date: "2025-01-01" }), bill(false, "2026-09-11"), bill(true, "2026-09-11", "2026-09-25"),
    bill(true, "2026-08-03", "2027-01-26"), bill(true, "2026-08-03", "2027-01-25"), bill(true, "2026-08-03")];
  const vat = calculateVat(b);
  expect(vat.lines["29"]!.vat).toBe(20_000);
  const notes = vat.notes.filter(n => n.includes("세무서 통지"));
  expect(notes.map(n => n.match(/가산세 ([\d,]+)원/)?.[1])).toEqual(["3,000", "5,000"]);
  expect(notes.join()).toContain("다음 다음 달 1일");
});

it("종이로 발급했거나 늦게 전송한 세금계산서는 의무발급 대상일 때만 가산세를 알려 준다", () => {
  const b = store("general");
  const bill = (id: string, patch: Partial<Entry>) => row(11_000_000, { id, date: "2026-08-04", supply: 10_000_000, vat: 1_000_000, evidence: "tax_invoice", ...patch });
  b.entries = [row(88_000_000, { id: "last", date: "2025-03-02", supply: 80_000_000, vat: 8_000_000 }), bill("paper", { electronic: false }),
    bill("tardy", { electronic: true, issuedOn: "2026-08-04", sentOn: "2026-08-06" }), bill("ok", { electronic: true, issuedOn: "2026-08-07", sentOn: "2026-08-10" }),
    bill("spring", { date: "2026-06-04", electronic: false })];
  const told = () => calculateVat(b).notes.filter(n => n.includes("세무서 통지")).map(n => n.match(/가산세 ([\d,]+)원/)![1]);
  expect(told()).toEqual(["100,000", "30,000"]);
  expect(calculateVat(b).lines["29"]!.vat).toBe(0);
  selectPeriod(b, { year: 2026, half: 1 }); // 의무는 다음 해 7월부터
  expect(told()).toEqual([]);
  selectPeriod(b, { year: 2026, half: 2 });
  b.entries[0]!.supply = 79_999_999;
  expect(told()).toEqual([]);
});

it("등록증의 업종이 분명하면 카드 매출 공제 대상을 묻지 않는다", () => {
  const ask = (bizType: string, bizItem: string, answer: boolean | null = null) => {
    const b = store("general");
    Object.assign(b.profile, { bizType, bizItem, industryCode: "" });
    b.answers.consumerFacing = answer;
    b.entries = [row(11_000_000, { date: "2026-08-04", supply: 10_000_000, vat: 1_000_000, evidence: "card" })];
    return [calculateVat(b).lines["20"]!.vat, buildQuestions(b).some(q => q.id === "answer:consumerFacing")];
  };
  for (const [type, item] of [["음식점업", "커피전문점"], ["숙박 및 음식점업", "한식"], ["도매 및 소매업", "의류 소매업"], ["서비스업", "미용업"], ["소매업", "전자상거래"]])
    expect(ask(type!, item!), `${type}/${item}`).toEqual([143_000, false]);
  for (const [type, item] of [["도매 및 소매업", "의류 도매업"], ["도매 및 소매업", "의류"], ["제조업", "음식료품"], ["도매업", "음식료품"], ["소매업", "휴대폰 도매"], ["제조", "세탁비누"], ["제조업", "음식점용 목재가구"], ["도매", "이미용기구"], ["서비스", "산업용세탁"], ["서비스업", "스터디카페"], ["서비스업", "소프트웨어"]])
    expect(ask(type!, item!), `${type}/${item}`).toEqual([0, true]);
  expect(ask("음식점업", "한식", false)).toEqual([0, false]); // 직접 고른 답이 먼저다
});

it("업태가 분명하면 종목의 용도 이름 때문에 업종이 섞였다고 하지 않는다", () => {
  const rate = (bizType: string, bizItem: string) => { const b = store(); Object.assign(b.profile, { bizType, bizItem, industryCode: "" }); return sector(b); };
  expect(rate("소매업", "농업용 기계장비")).toEqual({ mixed: false, rate: "15" });
  expect(rate("제조", "주방용 및 음식점용 목재가구")).toEqual({ mixed: false, rate: "20" });
  expect(rate("건설업", "제조업 및 유사산업용 건물")).toEqual({ mixed: false, rate: "30" });
  expect(rate("제조업", "빵 제조, 소매").mixed).toBe(true);
  expect(rate("제조업, 소매업", "떡").mixed).toBe(true);
});
