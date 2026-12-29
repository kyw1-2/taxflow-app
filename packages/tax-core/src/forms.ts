import { childCutoff } from "./rates";
import { ACCOUNTS } from "./accounts";
import { inPeriod } from "./ledger";
import type { Book, Entry } from "./model";
import { periodLabel, periodRange } from "./model";
import { type PersonalBook, calculatePersonal, itemStatus, personalQuestions } from "./personal";
import { won } from "./parse";
import { calculateIncome, calculateVat, incomeDue, vatDue, vatStatus } from "./tax";

export type FormId =
  | "vat"
  | "card-slips"
  | "sales-invoices"
  | "purchase-invoices"
  | "ledger"
  | "income"
  | "deduction"
  | "income-simple";

export interface FormLine {
  no: string;
  label: string;
  /** 금액 칸 */
  amount?: number;
  /** 세액 칸 */
  tax?: number;
  text?: string;
  strong?: boolean;
}

export interface Missing {
  key: string;
  label: string;
  /** profile·person: 글로 적는 칸, question: 한 번 누르면 되는 질문, answer: 금액 */
  kind: "profile" | "person" | "review" | "answer" | "upload";
  /** 없으면 없다고 누를 수 있는 것 */
  optional?: boolean;
}

export interface FormView {
  id: FormId;
  estimateOnly?: boolean;
  title: string;
  official: string;
  /** 어디에 내는지 */
  where: string;
  due: string;
  result: { label: string; amount: number } | null;
  lines: FormLine[];
  missing: Missing[];
  /** 따로 확인해야 하는 것 */
  notes: string[];
}

const keep = (lines: FormLine[]) =>
  lines.filter((line) => line.strong || line.text || (line.amount ?? 0) !== 0 || (line.tax ?? 0) !== 0);

export interface InvoiceParty {
  no: string;
  name: string;
  count: number;
  supply: number;
  vat: number;
}
export interface InvoiceSummary {
  electronic: InvoiceParty[];
  paper: InvoiceParty[];
}

/** 면세 계산서는 세금계산서합계표가 아니라 제21호서식 (89)·(90)에 적는다. */
export function exemptInvoices(book: Book) {
  const totals = { sale: 0, purchase: 0 };
  for (const entry of book.entries) {
    if (entry.evidence !== "invoice" || !inPeriod(entry, book.period) || entry.use === "personal") continue;
    totals[entry.direction] += entry.supply;
  }
  return totals;
}

/** 거래처별 세금계산서 합계 (별지 제38·39호) */
export function groupInvoices(book: Book, direction: Entry["direction"]): InvoiceSummary {
  const collect = (electronic: boolean): InvoiceParty[] => {
    const map = new Map<string, InvoiceParty>();
    for (const entry of book.entries) {
      if (entry.direction !== direction || entry.evidence !== "tax_invoice" || !inPeriod(entry, book.period)) continue;
      if (entry.use === "personal" || (entry.electronic !== false) !== electronic) continue;
      const key = entry.merchantNo || entry.merchant;
      const party = map.get(key) ?? { no: entry.merchantNo ?? "", name: entry.merchant, count: 0, supply: 0, vat: 0 };
      party.count += 1;
      party.supply += entry.supply;
      party.vat += entry.vat;
      map.set(key, party);
    }
    return [...map.values()].sort((a, b) => b.supply - a.supply);
  };
  return { electronic: collect(true), paper: collect(false) };
}

export interface SlipSum {
  count: number;
  supply: number;
  vat: number;
}
export interface SlipDetail extends SlipSum {
  cardNo: string;
  no: string;
  name: string;
}
export interface CardSlips {
  cash: SlipSum;
  registered: SlipSum;
  other: SlipSum;
  /** 홈택스에 등록하지 않은 카드는 가맹점별로 적어야 한다. */
  details: SlipDetail[];
  total: SlipSum;
}

/** 신용카드매출전표등 수령명세서(별지 제16호) */
export function cardSlips(book: Book): CardSlips {
  const rows = book.entries.filter(
    (entry) => (entry.evidence === "card" || entry.evidence === "cash_receipt") && inPeriod(entry, book.period) && vatStatus(entry, book).ok,
  );
  const sum = (entries: Entry[]): SlipSum => ({
    count: entries.length,
    supply: entries.reduce((acc, entry) => acc + entry.supply, 0),
    vat: entries.reduce((acc, entry) => acc + entry.vat, 0),
  });
  const other = rows.filter((entry) => entry.evidence === "card" && !entry.registered);
  const groups = new Map<string, SlipDetail>();
  for (const entry of other) {
    const cardNo = entry.cardNo ?? "";
    const key = `${cardNo}|${entry.merchantNo ?? entry.merchant}`;
    const detail = groups.get(key) ?? { cardNo, no: entry.merchantNo ?? "", name: entry.merchant, count: 0, supply: 0, vat: 0 };
    detail.count += 1;
    detail.supply += entry.supply;
    detail.vat += entry.vat;
    groups.set(key, detail);
  }
  return {
    cash: sum(rows.filter((entry) => entry.evidence === "cash_receipt")),
    registered: sum(rows.filter((entry) => entry.evidence === "card" && entry.registered)),
    other: sum(other),
    details: [...groups.values()].sort((a, b) => b.supply - a.supply),
    total: sum(rows),
  };
}

/** 총수입금액 및 필요경비명세서의 줄 이름 → 금액 */
export function ledgerLines(book: Book): { revenue: number; rows: { label: string; amount: number }[]; total: number; goods: number } {
  const income = calculateIncome(book);
  const sums = new Map<string, number>();
  for (const [code, amount] of Object.entries(income.expenses)) {
    const { line } = ACCOUNTS[code as keyof typeof ACCOUNTS];
    sums.set(line, (sums.get(line) ?? 0) + amount);
  }
  const order = [
    "당기 상품매입액", "급료", "제세공과금", "임차료", "지급이자", "기업업무추진비", "기부금", "감가상각비", "차량유지비",
    "지급수수료", "소모품비", "복리후생비", "운반비", "광고선전비", "여비교통비", "기타",
  ];
  const rows = order.map((label) => ({ label, amount: sums.get(label) ?? 0 }));
  return { revenue: income.revenue, rows, total: rows.reduce((acc, row) => acc + row.amount, 0), goods: rows[0]!.amount };
}

const PROFILE_LABEL = { bizNo: "사업자등록번호", name: "상호", owner: "대표자 이름", address: "사업장 주소", bizType: "업태", bizItem: "종목" } as const;

export function businessForms(book: Book): FormView[] {
  const vat = calculateVat(book);
  const income = calculateIncome(book);
  const { profile } = book;
  const year = book.period.year;
  const at = (no: string) => vat.lines[no]!;
  const identity: Missing[] = (Object.keys(PROFILE_LABEL) as (keyof typeof PROFILE_LABEL)[])
    .filter((key) => !profile[key])
    .map((key) => ({ key, label: PROFILE_LABEL[key], kind: "profile" as const }));
  const asks = book.entries.filter((entry) => entry.use === "ask" && inPeriod(entry, book.period)).length;
  const review: Missing[] = asks ? [{ key: "review", label: `업무용인지 고를 지출 ${asks}건`, kind: "review" }] : [];
  const sales = vat.gifts.count > 0 || book.entries.some((entry) => entry.direction === "sale" && inPeriod(entry, book.period));
  const noSales: Missing[] = sales ? [] : [{ key: "sales", label: "매출 자료(카드 매출, 세금계산서)", kind: "upload" }];
  const forms: FormView[] = [];

  const range = periodRange(book.period);
  if (profile.taxpayer === "general" && (!profile.openDate || profile.openDate <= range.end)) {
    const exempt = exemptInvoices(book);
    forms.push({
      id: "vat",
      title: "부가가치세 신고서",
      official: "부가가치세법 시행규칙 별지 제21호서식",
      where: "홈택스 → 세금신고 → 부가가치세 → 정기신고(확정)",
      due: vatDue(book.period),
      result: { label: vat.payable >= 0 ? "낼 부가세" : "돌려받을 부가세", amount: Math.abs(vat.payable) },
      lines: keep([
        { no: "1", label: "세금계산서로 판 돈", amount: at("1").supply, tax: at("1").vat },
        { no: "3", label: "카드·현금영수증으로 판 돈", amount: at("3").supply, tax: at("3").vat },
        { no: "4", label: vat.gifts.count ? "기타 매출 (재고 사용·증여 포함)" : "그 밖에 판 돈", amount: at("4").supply, tax: at("4").vat },
        { no: "5", label: "영세율 세금계산서", amount: at("5").supply, tax: 0 },
        { no: "9", label: "판 돈 합계", amount: at("9").supply, tax: at("9").vat, strong: true },
        { no: "10", label: "세금계산서로 산 것", amount: at("10").supply, tax: at("10").vat },
        { no: "12", label: "세금계산서로 산 장비", amount: at("12").supply, tax: at("12").vat },
        { no: "15", label: "카드·현금영수증으로 산 것", amount: at("15").supply, tax: at("15").vat },
        { no: "16", label: "공제 전 매입 합계", amount: at("16").supply, tax: at("16").vat, strong: true },
        { no: "17", label: "공제 못 받는 것", amount: at("17").supply, tax: at("17").vat },
        { no: "18", label: "공제받는 매입 합계", amount: at("18").supply, tax: at("18").vat, strong: true },
        { no: "다", label: "매출세액에서 매입세액을 뺀 금액", tax: at("net").vat },
        { no: "19", label: "전자신고 공제", tax: at("19").vat },
        { no: "20", label: "카드 매출 공제", amount: at("20").supply, tax: at("20").vat },
        { no: "21", label: "경감·공제 합계", tax: at("21").vat },
        { no: "24", label: "이미 낸 예정고지", tax: at("24").vat },
        { no: "30", label: vat.payable >= 0 ? "낼 세금" : "돌려받을 세금", tax: vat.payable, strong: true },
        ...["44", "45", "52", "53", "56", "57", "63"].map((no, i) => ({ no,
          label: ["카드 등 일반 매입", "카드 등 장비 매입", "카드 등 매입 합계", "공제받지 못할 매입", "공제받지 못할 매입 합계", "전자신고 공제 명세", "그 밖의 공제 합계"][i]!,
          amount: i < 5 ? at(no).supply : undefined, tax: at(no).vat })),
        { no: "89", label: "면세 계산서 발급액", amount: exempt.sale },
        { no: "90", label: "면세 계산서 수취액", amount: exempt.purchase },
      ]),
      missing: [...identity, ...noSales, ...review, ...(book.answers.vatPrepaid === null ? [{ key: "vatPrepaid", label: `${year}년 ${book.period.half === 1 ? 4 : 10}월에 고지서로 낸 부가세`, kind: "answer" as const, optional: true }] : [])],
      notes: [`${periodLabel(book.period)} (${book.period.half === 1 ? "1~6월" : "7~12월"}) 확정신고 · 전자신고 공제 판단일 ${vat.filingDate} (조특령 제104조의5).`,
        ...(vat.gifts.count ? [`(4) 중 재고 사용·증여 시가 ${won(vat.gifts.supply)}, 세액 ${won(vat.gifts.vat)}. 부가가치세법 제10·29조, 서면-2024-부가-4931.`] : []),
        ...(exempt.sale ? ["면세 계산서 외의 매출까지 확인해 면세사업 수입금액(85~88)을 업종별로 적어 주세요."] : []),
        ...vat.review.map(reason => `검토 필요: ${reason}`)],
    });

    const slips = cardSlips(book);
    if (slips.total.count > 0) {
      forms.push({
        id: "card-slips",
        title: "카드·현금영수증 수령명세서",
        official: "부가가치세법 시행규칙 별지 제16호서식(1)",
        where: "부가가치세 신고서와 함께 제출",
        due: vatDue(book.period),
        result: { label: "돌려받는 부가세", amount: slips.total.vat },
        lines: keep([
          { no: "5", label: `현금영수증 ${slips.cash.count}건`, amount: slips.cash.supply, tax: slips.cash.vat },
          { no: "7", label: `홈택스 등록 카드 ${slips.registered.count}건`, amount: slips.registered.supply, tax: slips.registered.vat },
          { no: "8", label: `그 밖의 카드 ${slips.other.count}건`, amount: slips.other.supply, tax: slips.other.vat },
          { no: "4", label: `합계 ${slips.total.count}건`, amount: slips.total.supply, tax: slips.total.vat, strong: true },
        ]),
        missing: identity,
        notes: slips.details.length ? ["등록하지 않은 카드는 카드번호를 직접 적어야 해요. 영수증에는 번호가 가려져 있어요."] : [],
      });
    }
    for (const [direction, id, title, official] of [
      ["sale", "sales-invoices", "매출처별 세금계산서합계표", "부가가치세법 시행규칙 별지 제38호서식(1)"],
      ["purchase", "purchase-invoices", "매입처별 세금계산서합계표", "부가가치세법 시행규칙 별지 제39호서식(1)"],
    ] as const) {
      const { electronic, paper } = groupInvoices(book, direction);
      if (electronic.length + paper.length === 0) continue;
      const total = [...electronic, ...paper];
      forms.push({
        id, title, official,
        where: "부가가치세 신고서와 함께 제출",
        due: vatDue(book.period),
        result: { label: "공급가액 합계", amount: total.reduce((acc, party) => acc + party.supply, 0) },
        lines: [
          ...electronic.map(party => ({ no: "전자", label: `${party.name} ${party.count}장`, amount: party.supply, tax: party.vat })),
          ...paper.map((party, index) => ({ no: String(index + 1), label: `${party.name} ${party.count}장`, amount: party.supply, tax: party.vat })),
          { no: "계", label: `거래처 ${total.length}곳`, amount: total.reduce((acc, party) => acc + party.supply, 0), tax: total.reduce((acc, party) => acc + party.vat, 0), strong: true },
        ],
        missing: identity,
        notes: electronic.length ? ["전자세금계산서는 합계만 적으면 돼요."] : [],
      });
    }
  }

  if (profile.openDate > `${year}-12-31`) return forms;
  const ledger = ledgerLines(book);
  const balance = income.revenue - income.expenseTotal;
  const yearAsks = book.entries.filter((entry) => !entry.check && entry.use === "ask" && entry.date.startsWith(`${year}-`)).length;
  const yearReview: Missing[] = yearAsks ? [{ key: "review", label: `업무용인지 고를 지출 ${yearAsks}건`, kind: "review" }] : [];
  forms.push({
    id: "ledger",
    title: "간편장부 소득금액계산서·비용명세서",
    official: "소득세법 시행규칙 별지 제74호서식과 부표",
    where: "종합소득세 신고서와 함께 제출",
    due: incomeDue(year),
    result: { label: balance < 0 ? "사업 손실" : "사업으로 번 돈", amount: Math.abs(balance) },
    lines: keep([
      { no: "13", label: "판 돈 합계", amount: ledger.revenue, strong: true },
      ...ledger.rows.map((row, i) => ({ no: String(i === 0 ? 15 : 24 + i), label: row.label, amount: row.amount })),
      { no: "41", label: "부표 비용 합계", amount: ledger.total, strong: true },
      { no: "16", label: "한도를 넘은 접대비", amount: income.entertainOver },
      { no: "18", label: "인정된 비용", amount: income.expenseTotal },
      { no: "22", label: "남은 돈(소득금액)", amount: balance, strong: true },
    ]),
    missing: [...identity, ...yearReview],
    notes: income.assets ? [`장비 ${won(income.assets)}은 감가상각비를 직접 계산해 넣어야 해요.`] : [],
  });

  const { answers } = book;
  const ask = (key: keyof typeof answers, label: string): Missing[] =>
    answers[key] === null ? [{ key, label, kind: "answer", optional: true }] : [];
  const { deductions, credits } = income;
  forms.push({
    id: "income",
    title: "종합소득세 신고서",
    official: "소득세법 시행규칙 별지 제40호서식(1)",
    where: "홈택스 → 세금신고 → 종합소득세 → 일반 신고",
    due: incomeDue(year),
    result: { label: income.payable >= 0 ? "낼 소득세" : "돌려받을 소득세", amount: Math.abs(income.payable) },
    lines: keep([
      { no: "19", label: "종합소득금액", amount: income.income, strong: true },
      { no: "", label: `기본공제 ${deductions.people}명`, amount: deductions.basic },
      { no: "", label: "국민연금", amount: deductions.pension },
      { no: "", label: "노란우산", amount: deductions.yellowUmbrella },
      { no: "20", label: "소득공제 합계", amount: deductions.total },
      { no: "21", label: "과세표준", amount: income.base },
      { no: "22", label: "세율", text: `${Math.round(income.rate * 100)}%` },
      { no: "23", label: "산출세액", amount: income.tax, strong: true },
      { no: "", label: "자녀 세액공제", amount: credits.child },
      { no: "", label: "연금계좌 세액공제", amount: credits.pensionAccount },
      { no: "", label: "표준 세액공제", amount: credits.standard },
      { no: "", label: "전자신고 공제", amount: credits.efile },
      { no: "25", label: "세액공제 합계", amount: credits.total },
      { no: "31", label: "이미 낸 세금을 빼기 전 금액", amount: income.finalTax },
      { no: "32", label: "이미 낸 세금(중간예납)", amount: income.prepaid },
      { no: "37", label: income.payable >= 0 ? "낼 세금" : "돌려받을 세금", amount: income.payable, strong: true },
    ]),
    missing: [
      ...identity, ...yearReview,
      ...ask("dependents", "부양가족 수(나 빼고)"), ...ask("children", `${childCutoff(year)}년까지 태어난 기본공제 대상 자녀 수`),
      ...ask("nationalPension", "올해 낸 국민연금"), ...ask("healthInsurance", "올해 낸 건강보험료"),
      ...ask("yellowUmbrella", "올해 낸 노란우산"), ...ask("pensionSavings", "올해 넣은 연금저축"), ...ask("incomePrepaid", "11월에 낸 중간예납"),
    ],
    notes: ["지방소득세(소득세의 10%)는 위택스에서 따로 신고해요."],
  });
  for (const form of forms) {
    const annual = form.id === "income" || form.id === "ledger";
    if (annual) {
      if (balance < 0) form.notes.push("장부에는 손실을 음수로 적고, 세금 계산에는 소득을 0원으로 넣었어요. 결손금 신고와 이월 여부를 확인해 주세요.");
      if (income.gifts.revenue) form.notes.push(`소득세법 제25조②에 따라 총수입에 재고 소비·지급 가액 ${won(income.gifts.revenue)}을 포함했어요.`);
      form.notes.push(...income.gifts.review.map(reason => `검토 필요: ${reason}`));
    }
    const pending = book.entries.filter(e => e.check && (e.dateMissing || (annual ? e.date.startsWith(`${year}-`) : e.date >= range.start && e.date <= range.end))).length;
    if (pending) form.missing.unshift({ kind: "review", key: "ocr", label: `원본 확인 전 계산에서 제외한 거래 ${pending}건` });
  }
  return forms;
}

export function personalForms(book: PersonalBook): FormView[] {
  const result = calculatePersonal(book);
  const { sums, credits, deductions, year } = result;
  const { person } = book;
  const pending = [...book.pays, ...book.items].filter((item) => item.check && (item.dateMissing || item.date.startsWith(`${year}-`))).length;
  const reviews = result.reviewReasons.map(reason => `검토 필요: ${reason}`);
  const open: Missing[] = [
    ...(pending ? [{ kind: "review" as const, key: "ocr", label: `원본 확인 전 계산에서 제외한 자료 ${pending}건` }] : []),
    ...(person.name ? [] : [{ key: "name", label: "이름", kind: "person" as const }]),
    ...(result.ready ? [] : [{ key: "income", label: "급여명세서나 원천징수영수증", kind: "upload" as const }]),
    ...(personalQuestions(book).length ? [{ key: "review", label: `답하지 않은 질문 ${personalQuestions(book).length}개`, kind: "review" as const }] : []),
  ];
  const refund = { label: result.refund >= 0 ? "돌려받을 소득세" : "더 낼 소득세", amount: Math.abs(result.refund) };
  const of = (key: keyof typeof sums) => sums[key] ?? 0;
  const itemLines: FormLine[] = [
    { no: "", label: `기본공제 ${result.people}명`, amount: deductions.basic },
    { no: "", label: "70세 이상·장애인 추가공제", amount: deductions.extra },
    { no: "", label: "국민연금", amount: deductions.pension },
    { no: "", label: "건강·고용보험", amount: deductions.health },
    { no: "", label: "주택청약저축", amount: of("housingSavings"), tax: deductions.housing },
    { no: "", label: "카드·현금영수증", amount: result.card.total, tax: deductions.card },
    { no: "", label: "자녀", tax: credits.child },
    { no: "", label: "출산·입양", tax: credits.birth },
    { no: "", label: "혼인", tax: credits.marriage },
    { no: "", label: "연금저축·IRP", amount: of("pensionSavings") + of("retirementPension"), tax: credits.pension },
    { no: "", label: "보장성 보험료", amount: of("insurance"), tax: credits.insurance },
    { no: "", label: "의료비", amount: of("medicalSelf") + of("medicalFamily") + Math.min(of("glasses"), 500_000 * result.people), tax: credits.medical },
    { no: "", label: "교육비", amount: of("educationSelf") + of("educationChild") + of("educationUniv") + of("uniform"), tax: credits.education },
    { no: "", label: "기부금", amount: of("donation"), tax: credits.donation },
    { no: "", label: "정치후원금", amount: of("political"), tax: credits.political },
    { no: "", label: "고향사랑기부", amount: of("hometown"), tax: credits.hometown },
    { no: "", label: "월세", amount: of("rent"), tax: credits.rent },
  ];

  if (result.filing === "year_end") {
    return [{
      id: "deduction",
      title: "소득·세액 공제신고서",
      official: "소득세법 시행규칙 별지 제37호서식(1)",
      where: "회사에 내거나 홈택스 편리한 연말정산에 입력",
      due: `${year + 1}-02-10`,
      result: result.ready ? refund : null,
      lines: keep(itemLines),
      missing: open,
      notes: [
        ...reviews,
        "기본·추가공제와 자녀·출산·혼인 공제는 신고서 첫 쪽에 금액 대신 인원이나 표시로 들어가요.",
        ...(credits.standard ? ["표준세액공제를 적용했어요. 특별공제 대신 표준공제를 선택했는지 회사에 알려 주세요."] : []),
        ...(of("pensionSavings") || of("retirementPension") || of("housingSavings") ? ["저축 명세서에는 금융회사와 계좌별 금액을 직접 적어 주세요."] : []),
        ...(of("rent") ? ["월세 명세서에는 계약별 주소와 지급액을 직접 적어 주세요."] : []),
        "회사마다 내는 날이 달라요. 보통 1월 말~2월 초예요.",
        "주민등록번호는 출력한 뒤 직접 적어 주세요. 업로드 원본에는 남아 있어요.",
      ],
    }];
  }
  return [{
    id: "income-simple",
    estimateOnly: !result.simpleOk,
    title: result.simpleOk ? "종합소득세 신고서(단순경비율)" : "종합소득세 예상 계산",
    official: "소득세법 시행규칙 별지 제40호서식(4)",
    where: result.simpleOk ? "홈택스 → 세금신고 → 종합소득세 → 모두채움/단순경비율 신고" : "장부 또는 기준경비율로 신고할지 확인해 주세요.",
    due: incomeDue(year),
    result: result.ready ? refund : null,
    lines: keep([
      { no: "76", label: "프리랜서 수입 합계", amount: result.freelance },
      { no: "78", label: "자동으로 인정되는 비용 합계", amount: result.freelanceExpense },
      { no: "88", label: "월급에서 계산한 소득", amount: result.wageIncome },
      { no: "13", label: "종합소득금액", amount: result.income, strong: true },
      { no: "14", label: "소득공제 합계", amount: deductions.total },
      { no: "31", label: "과세표준", amount: result.base },
      { no: "32", label: "세율", text: `${Math.round(result.rate * 100)}%` },
      { no: "33", label: "산출세액", amount: result.tax, strong: true },
      { no: "참고", label: "산출세액 중 근로소득분", amount: result.wageTax },
      { no: "100", label: "중소기업 취업자 감면", amount: result.reduction },
      { no: "35", label: "근로소득자 감면 합계", amount: result.reduction },
      { no: "36", label: "세액공제 합계", amount: credits.total },
      { no: "48", label: "결정세액", amount: result.finalTax, strong: true },
      { no: "60", label: "이미 뗀 세금", amount: result.withheld },
      { no: "63", label: refund.label, amount: result.finalTax - result.withheld, strong: true },
    ]),
    missing: open,
    notes: [
      ...(result.simpleOk ? [] : ["단순경비율을 쓸 수 없는 수입이라 '사업자' 모드에서 비용 영수증을 모아 장부로 신고하는 편이 유리해요."]),
      ...reviews,
      ...((of("political") > 100_000 || of("hometown") > 100_000) ? ["사업자의 정치·고향사랑기부금은 종류별 10만원까지만 세액공제했어요. 초과분의 필요경비 처리는 별도로 확인하세요."] : []),
      ...(year > 2025 ? [`${year}년 경비율은 아직 고시 전이라 2025년 비율로 어림했어요.`] : []),
      "주민등록번호는 출력한 뒤 직접 적어 주세요. 업로드 원본에는 남아 있어요.",
    ],
  }];
}

/** 신고서에 실제로 들어간 항목만 (출력·엑셀용) */
export const countedItems = (book: PersonalBook) => book.items.filter((item) => itemStatus(item, book).ok);
