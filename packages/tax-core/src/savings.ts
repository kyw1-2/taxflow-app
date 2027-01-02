import { type ReliefKind, cappedStartup, smallOffer, startupOffer, hiringCredit } from "./relief";
import { businessIncentive } from "./incentive";
import { letsProperty } from "./rent";
import { bookkeepingDuty, simpleRateOffer, standardRateOffer } from "./bookkeeping";
import { simpleVat, industries, needsConsumerAnswer, sector } from "./annual";
import { ACCOUNTS, isMeal } from "./accounts";
import { type Answers, type Book, type Entry, filingDay } from "./model";
import { payReport, withholding } from "./filings";
import { inPeriod, inYear, learnedKey } from "./ledger";
import { short, won } from "./parse";
import {
  PENSION_SAVINGS_CAP,
  PENSION_TOTAL_CAP,
  type Basis,
  childCutoff,
  dependentLimit,
  basis,
  cardIssueRule,
  incomeTaxOn,
  pensionRoom,
  yellowUmbrellaCap,
} from "./rates";
import { calculateIncome, calculateVat, closingConflicts, costOf, daysUntil, lossPeriods, priorSalesReview, RATE_YEAR, vatStatus } from "./tax";

export type SavingAction =
  | { type: "review" }
  | { type: "entries"; filter: string }
  | { type: "upload" }
  | { type: "answer"; key: string }
  | { type: "guide" };

export interface Saving {
  id: string;
  title: string;
  why: string;
  /** 줄어드는 세금. 조건을 확인해야 알 수 있으면 null */
  amount: number | null;
  /** 금액 대신 보여 줄 짧은 말 */
  hint?: string;
  /** todo: 지금 할 일, check: 조건 확인, done: 이미 반영 */
  state: "todo" | "check" | "done";
  action: SavingAction;
  steps: string[];
  basis: Basis[];
  deadline?: string;
}

const VAT = "부가가치세법";
const INCOME = "소득세법";
const SPECIAL = "조세특례제한법";

export interface Question {
  id: string;
  kind: "entry" | "answer";
  title: string;
  detail: string;
  /** 같은 가게의 거래가 몇 건인지 */
  count: number;
  amount: number;
  options: { label: string; value: string }[];
  entryId?: string;
  answerKey?: keyof Answers;
}

/** 한 번 누르면 끝나는 질문. 같은 가게는 한 번만 묻는다. */
export function buildQuestions(book: Book): Question[] {
  const groups = new Map<string, Entry[]>();
  for (const entry of book.entries) {
    if (!inYear(entry, book.period.year) || entry.direction !== "purchase" || entry.use !== "ask") continue;
    const key = learnedKey(entry) || entry.id;
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  const questions: Question[] = [...groups.values()]
    .map((entries) => {
      const first = entries.reduce((a, b) => (Math.abs(a.total) >= Math.abs(b.total) ? a : b));
      const total = entries.reduce((acc, entry) => acc + entry.total, 0);
      const meal = isMeal(first.account, first.reason);
      const detail = entries.length > 1 ? `${entries.length}건 · ${won(total)}` : `${first.date.slice(5).replace("-", "월 ")}일 · ${won(total)}`;
      return {
        id: `entry:${first.id}`,
        kind: "entry" as const,
        title: meal ? `${first.merchant}, 누구와 쓰셨어요?` : `${first.merchant}, 업무용인가요?`,
        detail,
        count: entries.length,
        amount: total,
        entryId: first.id,
        options: meal
          ? [
              { label: "거래처와", value: "entertain" },
              { label: "직원과", value: "welfare" },
              { label: "개인용", value: "personal" },
            ]
          : [
              { label: "업무용", value: "business" },
              { label: "개인용", value: "personal" },
            ],
      };
    })
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));

  const { answers } = book;
  const deductible = { profile: book.profile, answers: { ...answers, vehicle: "deductible" as const } };
  const vehicles = book.entries.filter(entry => inYear(entry, book.period.year) && entry.account === "vehicle"
    && vatStatus(entry, deductible).ok);
  if (book.profile.taxpayer !== "exempt" && answers.vehicle === null && vehicles.length > 0) {
    questions.unshift({
      id: "answer:vehicle",
      kind: "answer",
      answerKey: "vehicle",
      title: "주유·정비한 차는 어떤 차인가요?",
      detail: book.profile.taxpayer === "simplified" ? "차 종류에 따라 매입 공제가 달라져요." : "경차·화물차·9인승 이상이면 부가세를 돌려받아요.",
      count: vehicles.length,
      amount: vehicles.reduce((acc, entry) => acc + entry.total, 0),
      options: [
        { label: "일반 승용차", value: "passenger" },
        { label: "경차·화물차, 9인승 이상", value: "deductible" },
      ],
    });
  }
  if (book.profile.taxpayer === "general" && calculateVat(book).review.includes(priorSalesReview(book.period.year))) {
    questions.unshift({ id: "answer:smallPriorSales", kind: "answer", answerKey: "smallPriorSales",
      title: `${book.period.year - 1}년 매출이 3억원 미만인가요?`, detail: "부가세를 빼고 면세 매출까지 더한 금액이에요. 3억원 미만이면 전자세금계산서 한 장에 200원씩 부가세가 줄어요.",
      count: 1, amount: 0, options: [{ label: "네", value: "true" }, { label: "아니요", value: "false" }] });
  }
  const late = closingConflicts(book);
  if (late.length) questions.unshift({ id: "answer:afterClose", kind: "answer", answerKey: "afterClose",
    title: `폐업일 뒤 날짜의 거래 ${late.length}건은 폐업 전에 거래한 것인가요?`,
    detail: "증빙만 늦게 나온 거래면 이번 부가세에 넣고, 닫은 뒤의 거래면 부가세에서 빼요. 날짜가 틀렸으면 거래를 열어 고쳐 주세요.",
    count: late.length, amount: late.reduce((sum, entry) => sum + Math.abs(entry.total), 0),
    options: [{ label: "네, 넣어 주세요", value: "true" }, { label: "아니요, 빼 주세요", value: "false" }] });
  const industry = sector(book);
  if (book.profile.taxpayer === "simplified" && !industry.rate && !industry.mixed) {
    questions.unshift({ id: "answer:simpleIndustry", kind: "answer", answerKey: "simpleIndustry",
      title: "어떤 일을 하세요?", detail: "등록증의 업태와 종목에 맞게 골라 주세요.", count: 1, amount: 0,
      options: Object.entries(industries).map(([value, label]) => ({ value, label })) });
  } else if (needsConsumerAnswer(book)) {
    questions.unshift({
      id: "answer:consumerFacing",
      kind: "answer",
      answerKey: "consumerFacing",
      title: "카드 매출 공제 대상인가요?",
      detail: "식당·소매점 등 소비자 상대 대상 업종이고, 이 사업장의 직전 연도 공급가액이 10억원 이하여야 해요.",
      count: 1,
      amount: 0,
      options: [
        { label: "네", value: "true" },
        { label: "아니요", value: "false" },
      ],
    });
  }
  return questions;
}

const wait = (days: number) => (days < 0 ? "지난 기한" : days === 0 ? "오늘까지" : `${days}일 남음`);

export const CHORES = ["withholding", "pay-report", "business-account"] as const;
/** 세금을 줄이는 일이 아니라, 놓치면 가산세가 붙는 일 */
export const isChore = (saving: Saving) => FINED.has(saving.id);
const FINED = new Set<string>(CHORES);
const choreKey = (saving: Saving) => `${saving.id.split("-")[0]}-${saving.deadline}`;
/** 기한이 있는 일을 마쳤다고 적는다. 다음 기한에는 다시 알린다. */
export function finishChore(book: Book, id: string, today: string) {
  const chore = buildSavings(book, today).find(saving => saving.id === id && isChore(saving));
  if (chore) book.filed = { ...book.filed, [choreKey(chore)]: null };
}
// 농어촌특별세법 제2조·제5조①1. 비과세 목록(제4조, 시행령 제4조⑦)에 없는 조특법 공제에 붙는다.
const RURAL = "줄어든 세금의 20%는 농어촌특별세로 내요.";
/** 조특법 제128조②: 기한 후 신고에는 제6조·제7조·제96조의3이 없다. */
const ON_TIME = "신고 기한을 넘기면 받을 수 없어요.";

const owed = (income: ReturnType<typeof calculateIncome>) => income.finalTax + income.ruralTax + income.penalty + (income.other.joined ? 0 : income.other.tax);

export function buildSavings(book: Book, today: string): Saving[] {
  const list: Saving[] = [];
  const year = book.period.year;
  const income = calculateIncome(book, year);
  const vat = calculateVat(book);
  const { answers, profile } = book;
  const purchases = book.entries.filter((entry) => inYear(entry, year) && entry.direction === "purchase");
  const inScope = purchases.filter((entry) => inPeriod(entry, book.period));
  const answerGain = (patch: Partial<Answers>) =>
    owed(income) - owed(calculateIncome({ ...book, answers: { ...answers, ...patch } }));
  const general = profile.taxpayer === "general";
  const simple = profile.taxpayer === "simplified" ? simpleVat(book) : null;
  const vatChange = (changed: Book) => {
    if (general) return calculateVat(changed).payable - vat.payable;
    if (simple?.payable == null) return 0;
    return (simpleVat(changed).payable ?? simple.payable) - simple.payable;
  };
  // 매입세액을 돌려받으면 필요경비도 바뀐다. 홈에 표시한 반기 부가세와 연간 소득세를 함께 비교한다.
  const purchaseGain = (rows: Entry[], patch: Partial<Entry>) => {
    const targets = new Set(rows);
    const changed = { ...book, entries: book.entries.map(e => targets.has(e) ? { ...e, ...patch } : e) };
    return owed(income) - owed(calculateIncome(changed))
      - vatChange(changed);
  };

  const asks = purchases.filter(entry => entry.use === "ask");
  if (asks.length > 0) {
    list.push({
      id: "review",
      title: `${year}년 지출 ${asks.length}건 업무용인지 고르기`,
      why: !general ? "모두 업무용으로 골랐을 때 연간 세금 차이예요." : "식당·마트처럼 이름만으로 알 수 없는 지출이에요. 현재 분류 그대로 모두 업무용일 때의 연간 소득세와 이번 기 부가세 차액이에요.",
      amount: purchaseGain(asks, { use: "business" }),
      state: "todo",
      action: { type: "review" },
      steps: ["홈의 '남은 질문'에서 업무용인지 개인용인지 누르세요.", "한 번 고르면 같은 가게는 다음부터 자동으로 들어가요."],
      basis: [basis(INCOME, "제27조"), basis(VAT, "제38조")],
    });
  }

  if (general) {
    const personalCash = inScope.filter((entry) => entry.evidence === "cash_receipt_personal" && entry.use === "business");
    const swap = personalCash.length ? purchaseGain(personalCash, { evidence: "cash_receipt" }) : 0;
    if (swap > 0) {
      list.push({
        id: "cash-receipt-switch",
        title: `현금영수증 ${personalCash.length}건을 지출증빙용으로 바꾸기`,
        why: "소득공제용으로 끊어서 부가세를 못 돌려받고 있어요. 지출증빙용으로 바꿨을 때 소득세까지 반영한 차액이에요.",
        amount: swap,
        state: "todo",
        action: { type: "guide" },
        steps: ["홈택스 → 전자(세금)계산서·현금영수증 → 현금영수증 수정", "'소득공제용 → 지출증빙용으로 변경'을 고르세요.", "바꾼 뒤 자료 화면에서 증빙을 '현금영수증'으로 고치면 바로 반영돼요."],
        basis: [basis(VAT, "제46조")],
      });
    }

    const missing = inScope.filter((entry) => entry.vatMissing && entry.use === "business" && entry.evidence === "card" && !entry.vatBlocked && entry.account !== "entertain" && entry.account !== "vehicle");
    if (missing.length > 0) {
      list.push({
        id: "card-vat-missing",
        title: `카드 ${missing.length}건의 부가세 확인하기`,
        why: "카드사 내역에는 부가세가 안 적혀 있어요. 홈택스 사업용카드 파일을 올리면 부가세가 자동으로 채워져요.",
        amount: null,
        state: "todo",
        action: { type: "upload" },
        steps: ["홈택스 → 전자(세금)계산서·현금영수증·신용카드 → 사업용 신용카드 사용내역", "매입세액 공제 확인/변경에서 기간을 고르고 엑셀로 내려받으세요.", "그 파일을 여기에 올리면 끝이에요. 같은 거래는 한 번만 셈해요."],
        basis: [basis(VAT, "제46조")],
      });
    }

    const simple = inScope.filter((entry) => entry.evidence === "simple_receipt" && entry.use === "business" && entry.total > 30_000);
    if (simple.length > 0) {
      list.push({
        id: "simple-receipt",
        title: `간이영수증 ${simple.length}건을 카드·세금계산서로`,
        why: "3만원이 넘는데 간이영수증만 있으면 부가세를 못 돌려받고, 2% 가산세가 붙을 수 있어요.",
        amount: null,
        state: "todo",
        action: { type: "entries", filter: "simple_receipt" },
        steps: ["가게에 연락해 세금계산서나 지출증빙 현금영수증으로 다시 받아 주세요.", "다음부터는 사업자번호로 현금영수증을 받거나 카드로 결제하세요."],
        basis: [basis(INCOME, "제160조의2"), basis(INCOME, "제81조의6")],
      });
    }
  }

  const held = withholding(book, today);
  if (held) {
    const [, month, day] = held.due.split("-").map(Number), months = [...new Set([held.from, held.to])].map(each => Number(each.slice(5)));
    list.push({
      id: "withholding",
      title: `${month}월 ${day}일까지 급여에서 뗀 세금 내기`,
      why: `${months.join("~")}월에 급여 ${short(held.paid)}을 줬어요. 늦으면 뗀 세금의 3%에 하루씩 이자가 더 붙어요.`,
      amount: null,
      state: "todo",
      action: { type: "answer", key: "payTax" },
      hint: "자세히 보기",
      steps: ["홈택스에서 '원천징수이행상황신고서'를 찾아 내고, 뗀 소득세를 납부하세요. 뗀 세금이 0원이어도 신고해요.",
        "지방소득세는 뗀 소득세의 10%예요. 같은 날까지 위택스에 따로 내요.",
        "직원이 20명 이하면 세무서 승인을 받아 1월과 7월에 반년 치를 한 번에 낼 수 있어요. 7월부터 바꾸려면 6월에, 1월부터 바꾸려면 12월에 신청해요."],
      basis: [basis(INCOME, "제128조"), basis(`${INCOME} 시행령`, "제185조"), basis("국세기본법", "제47조의5"), basis("지방세법", "제103조의13")],
      deadline: held.due,
    });
  }

  const report = payReport(book, today);
  if (report) {
    const [, month, day] = report.due.split("-").map(Number), yearly = report.name === "지급명세서";
    list.push({
      id: "pay-report",
      title: `${month}월 ${day}일까지 급여 ${report.name} 내기`,
      why: report.closure
        ? `폐업으로 제출기한이 달라졌어요. ${report.from}~${report.to}의 장부 급여는 ${short(report.paid)}이에요. 상용근로소득 여부와 실제 지급일을 확인하세요.${report.afterClosure ? " 폐업일 이후 날짜의 급여도 별도 확인이 필요해요." : ""}`
        : `${yearly ? "지난해" : `${Number(report.from.slice(5, 7))}~${Number(report.to.slice(5, 7))}월`}에 급여 ${short(report.paid)}을 줬어요. 내지 않으면 가산세 ${won(report.penalty)}이 붙어요.`,
      amount: null,
      state: "todo",
      action: { type: "guide" },
      steps: [`홈택스에서 '${report.name}'를 찾아 근로소득으로 내세요.`,
        ...(report.closure ? ["실제 지급일·지급 의제, 일용직 여부, 정정 거래 및 이전 제출 내역을 확인하세요. 폐업을 이유로 간이 제출기한까지 지급명세서를 제출했다면 간이지급명세서 제출의무가 면제될 수 있어요."] : []),
        "원천징수 대상 사업소득과 일용직 급여의 명세서는 준 달의 다음 달 말일까지 매달 따로 내요."],
      basis: [basis(INCOME, yearly ? "제164조" : "제164조의3"), basis(INCOME, "제81조의11")],
      deadline: report.due,
    });
  }

  // 소득세법 제160조의5③: 복식부기 의무자가 된 해의 6월 말까지. 전문직은 가게를 연 다음 해다.
  const now = Number(today.slice(0, 4)), accountDue = filingDay(`${now}-06-30`);
  if (today <= accountDue && !profile.closeDate && bookkeepingDuty(book, now).kind === "double"
    && (bookkeepingDuty(book, now - 1).kind !== "double" || profile.openDate.startsWith(`${now - 1}-`))) {
    list.push({
      id: "business-account",
      title: `${Number(accountDue.slice(5, 7))}월 ${Number(accountDue.slice(8))}일까지 사업용 계좌 신고하기`,
      why: `${now}년부터 복식부기 대상이에요. 신고하지 않으면 거래한 돈의 0.2% 이상이 가산세로 붙고, 창업·중소기업 감면도 받지 못해요.`,
      amount: null,
      state: "todo",
      action: { type: "guide" },
      steps: ["홈택스에서 '사업용계좌'를 찾아 가게에서 쓰는 통장을 신고하세요.",
        "물건값과 급여, 임대료는 그 통장으로 주고받으세요. 다른 통장을 쓰면 그 금액의 0.2%가 가산세예요."],
      basis: [basis(INCOME, "제160조의5"), basis(INCOME, "제81조의8"), basis(SPECIAL, "제128조")],
      deadline: accountDue,
    });
  }

  for (const gap of recurringGaps(book, today)) {
    list.push({
      id: `gap:${gap.key}`,
      title: `${gap.merchant} ${gap.months.map((month) => `${month}월`).join("·")} 영수증 찾기`,
      why: `매달 나가던 ${ACCOUNTS[gap.account].label}인데 이 달만 없어요.`,
      amount: null,
      state: "todo",
      action: { type: "upload" },
      steps: ["빠진 달의 영수증이나 세금계산서를 올려 주세요."],
      basis: [basis(INCOME, "제27조")],
    });
  }

  if (vat.deemed && vat.deemed.credit > 0) {
    list.push({
      id: "deemed-input",
      title: "면세로 산 재료의 의제매입세액",
      why: `쌀·고기·채소처럼 부가세 없이 산 재료값을 ${vat.deemed.up}/${100 + vat.deemed.up}로 셈해 부가세에서 뺐어요.`,
      amount: vat.deemed.credit,
      state: "done",
      action: { type: "guide" },
      steps: ["계산서와 카드·현금영수증으로 산 것만 넣었어요.", `이번 기 매출의 ${vat.deemed.percent}%까지가 한도예요.`],
      basis: [basis(VAT, "제42조"), basis(`${VAT} 시행령`, "제84조")],
    });
  }

  if (general && vat.lines["20"]!.vat > 0) {
    const { rate, cap } = cardIssueRule(year);
    list.push({
      id: "card-issue",
      title: "카드·현금영수증 매출 세액공제",
      why: `소비자에게 카드로 받은 매출의 ${(rate * 100).toFixed(1)}%를 부가세에서 뺐어요. (연 ${won(cap)}까지)`,
      amount: vat.lines["20"]!.vat,
      state: "done",
      action: { type: "guide" },
      steps: ["신고서 (20)번 줄에 이미 들어 있어요."],
      basis: [basis(VAT, "제46조"), basis(`${VAT} 시행령`, "제88조")],
    });
  }

  // 급여가 나간 가게만. 추계로 신고하면 받지 못한다(조특법 제128조①).
  const hiring = income.finalTax > 0 && !income.simple && book.entries.some((entry) => entry.account === "payroll" && entry.direction === "purchase"
    && entry.use === "business" && !entry.check && !entry.dateMissing && entry.date.startsWith(`${year}-`)) ? hiringCredit(profile, year) : null;
  if (hiring) {
    list.push({
      id: "hiring",
      title: `${year}년에 직원이 늘었다면 고용 세액공제`,
      why: `지난해보다 직원이 늘면 한 명에 ${hiring.others}, 34세까지의 정규직이나 60세부터의 직원이면 ${hiring.young}을 종합소득세에서 빼 줘요.`,
      amount: null,
      hint: `한 명에 ${hiring.others}부터`,
      state: "check",
      action: { type: "guide" },
      steps: [
        "1년 이상 일하기로 계약하고 월급에서 세금이나 4대보험을 낸 직원만 세요. 사장님의 배우자와 가족은 빼요.",
        "한 달에 60시간보다 적게 일하는 직원도 빼요.",
        "늘어난 직원을 계속 두면 다음 해와 그다음 해에는 더 많이 빼 줘요.",
        // 제127조④ 단서: 2025년부터 창업했으면 창업 감면(제6조)을 받는 해에 이 공제를 받지 못한다. 그 전에 창업했으면 추가 감면(제6조⑦)과만 겹치지 않는다
        // (법률 제20617호 부칙 제2조). 특별세액감면(제7조)과는 함께 된다.
        ...(answers.relief === "startup" || startupOffer(profile, year, income.revenue) ? [!profile.openDate || cappedStartup(profile.openDate)
          ? `창업중소기업 세액감면과는 같은 해에 함께 받을 수 없어요. ${smallOffer(profile, year) ? "중소기업 특별세액감면과는 함께 받을 수 있으니, 둘을 더한 금액과 견줘서 " : ""}더 많이 줄여 주는 쪽을 고르세요.`
          : "2024년까지 창업했으니 창업중소기업 세액감면과 같은 해에 함께 받을 수 있어요. 직원이 늘어서 창업 감면을 더 받는 '추가 감면'과는 하나만 골라야 해요."] : []),
        RURAL,
        "종합소득세를 신고할 때 통합고용세액공제 신청서, 공제세액계산서, 상시근로자 명세서를 함께 내세요. 장부로 신고할 때만 돼요.",
      ],
      basis: [basis(SPECIAL, "제29조의8"), basis(`${SPECIAL} 시행령`, "제26조의8"), basis(SPECIAL, "제127조"), basis(SPECIAL, "제128조"), basis("농어촌특별세법", "제5조")],
    });
  }

  // 외상으로 파는 가게만. 카드와 현금영수증 매출은 못 받을 일이 드물다.
  if (general && book.entries.some((entry) => entry.direction === "sale" && entry.evidence === "tax_invoice" && !entry.check && entry.vat > 0)) {
    list.push({
      id: "bad-debt",
      title: "못 받은 외상값의 부가세 돌려받기",
      why: "세금계산서를 끊고 끝내 못 받은 돈은, 이미 낸 부가세를 매출세액에서 빼 줘요. 받을 돈의 110분의 10이에요.",
      amount: null,
      hint: "못 받은 110만원에 10만원",
      state: "check",
      action: { type: "guide" },
      steps: [
        "거래처가 파산·폐업했거나 부도 뒤 6개월이 지났다면 돼요. 받을 날이 2년 넘게 지난 중소기업의 외상값도 돼요. 가족처럼 특수한 사이의 거래는 빼요.",
        "물건을 넘긴 지 10년 안에 확정된 것만 돼요.",
        "홈택스 부가세 신고에서 (8) 대손세액 가감에 적고, 대손세액 공제신고서와 못 받은 것을 보여 주는 서류를 함께 내세요.",
        "나중에 돈을 받으면 그때 부가세를 다시 내요.",
      ],
      basis: [basis(VAT, "제45조"), basis(`${VAT} 시행령`, "제87조"), basis("법인세법 시행령", "제19조의2")],
    });
  }

  // 소득세법 제85조의2: 올해 손실로 지난해 소득세를 돌려받는다. 한 해가 끝나 손실이 정해지고, 신고 기한이 지나기 전에만 신청한다.
  if (income.loss > 0 && !income.simple && !letsProperty(book) && today > `${year}-12-31` && today <= income.due && !profile.openDate?.startsWith(`${year}-`)) {
    const last = calculateIncome(book, year - 1), share = last.tax > 0 ? last.ownTax / last.tax : 0;
    const back = Math.min(incomeTaxOn(last.base) - incomeTaxOn(Math.max(0, last.base - income.loss)), Math.floor(last.finalTax * share));
    if (!last.revenue || back > 0) list.push({
      id: "loss-back",
      title: `${year}년 손실로 ${year - 1}년 세금 돌려받기`,
      why: `${year}년 손실 ${short(income.loss)}을 지난해 소득에서 빼고, 지난해 낸 소득세를 돌려받는 제도예요.${last.revenue ? " 표시 금액은 여기 있는 지난해 장부로 어림했어요." : ""}`,
      amount: last.revenue ? back : null,
      ...(last.revenue ? {} : { hint: "지난해 낸 소득세까지" }),
      state: "check",
      action: { type: "guide" },
      steps: [
        `${Number(income.due.slice(5, 7))}월 ${Number(income.due.slice(8))}일까지 종합소득세를 신고하면서 결손금소급공제세액환급신청서를 함께 내세요. 지방소득세는 따로 신청하지 않아도 돌려받아요.`,
        `${year - 1}년 소득세도 기한 안에 신고했어야 해요. 올해는 경비율이 아니라 장부로 신고해야 해요.`,
        "돌려받는 데 쓴 손실은 다음 해 소득에서 또 빼지 못해요. 앞으로 소득이 훨씬 커질 것 같으면 넘기는 편이 나을 수 있어요.",
      ],
      basis: [basis(INCOME, "제85조의2"), basis(`${INCOME} 시행령`, "제149조의2"), basis(INCOME, "제45조"), basis("지방세법", "제101조")],
    });
  }

  // 조특법 제96조의3: 2028년까지. 복식부기 의무자는 경비율로 신고하면 받지 못한다(제128조①1).
  if (letsProperty(book) && income.finalTax > 0 && year >= 2020 && year <= 2028) {
    const rate = income.income > 100_000_000 ? 50 : 70;
    list.push({
      id: "rent-cut",
      title: "상가 임대료를 깎아 줬다면 세액공제",
      why: `소상공인 세입자에게 임대료를 깎아 주면, 깎아 준 돈의 ${rate}%를 종합소득세에서 빼 줘요.`,
      amount: null,
      hint: `깎아 준 100만원에 ${rate}만원`,
      state: "check",
      action: { type: "guide" },
      steps: [
        "2021년 6월 30일 전부터 계속 세 들어 장사한 소상공인이어야 해요. 가족처럼 특수한 사이는 빼요.",
        "그해와 다음 해 6월까지 임대료나 보증금을 깎기 전보다 올리면 안 돼요. 재계약이면 5%까지는 괜찮아요.",
        RURAL,
        `신고할 때 세액공제신청서, 임대차계약서, 깎아 주기로 한 약정서, 받은 기록, 소상공인확인서를 함께 내세요. ${ON_TIME}`,
      ],
      basis: [basis(SPECIAL, "제96조의3"), basis(`${SPECIAL} 시행령`, "제96조의3"), basis(SPECIAL, "제128조"), basis("농어촌특별세법", "제5조")],
    });
  }

  // 전액 감면으로 세금이 0원이 된 뒤에도 뺄 수 있어야 한다.
  if (income.finalTax > 0 || income.relief) list.push(...reductions(book, income, year));
  list.push(...simpleRate(book, income, year));
  list.push(...businessIncentive(book, income.revenue, income.credits.child, today));

  if (income.finalTax > 0) {
    const yearEnd = `${year}-12-31`;
    const left = daysUntil(yearEnd, today);
    // 월급을 뺀 사업소득으로 한도를 정하고, 최저한세 때문에 못 빼는 금액은 권하지 않는다.
    const usable = calculateIncome({ ...book, answers: { ...answers, yellowUmbrella: yellowUmbrellaCap(income.businessIncome, year) } }).deductions.yellowUmbrella;
    const room = Math.max(0, Math.floor((usable - (answers.yellowUmbrella ?? 0)) / 10_000) * 10_000);
    const cut = answerGain({ yellowUmbrella: (answers.yellowUmbrella ?? 0) + room });
    // 조특법 제86조의3①: 부동산임대업 소득에서는 빼지 못한다.
    if (room > 0 && cut > 0 && left >= 0 && !letsProperty(book)) {
      list.push({
        id: "yellow-umbrella",
        title: `노란우산 ${short(room)} 더 넣기`,
        why: "나중에 돌려받는 내 돈인데, 넣은 만큼 올해 소득에서 빠져요.",
        amount: cut,
        state: "todo",
        action: { type: "answer", key: "yellowUmbrella" },
        steps: [`12월 31일까지 넣은 돈만 인정돼요 (${wait(left)}).`, "이미 넣었다면 납입증명서를 올리거나 금액을 적어 주세요.", "중도 해지하면 세금을 다시 낼 수 있으니 여유 자금으로 넣으세요."],
        basis: [basis(SPECIAL, "제86조의3")],
        deadline: yearEnd,
      });
    }
    const savings = answers.pensionSavings ?? 0;
    const retirement = answers.retirementPension ?? 0;
    const more = pensionRoom(savings, retirement, income.finalTax, income.credits.pensionRate);
    const pensionCut = answerGain({ retirementPension: retirement + more });
    if (more > 0 && left >= 0) {
      list.push({
        id: "pension",
        title: `연금저축·IRP ${short(more)} 더 넣기`,
        why: `넣은 돈의 ${income.credits.pensionRate * 100}%를 세금에서 바로 빼 줘요.`,
        amount: pensionCut,
        state: "todo",
        action: { type: "answer", key: more + savings > PENSION_SAVINGS_CAP ? "retirementPension" : "pensionSavings" },
        steps: [`IRP에 ${short(more)} 더 넣은 경우예요. 올해 합계액을 적어 주세요.`, `연금저축은 ${short(PENSION_SAVINGS_CAP)}, IRP까지 합쳐 ${short(PENSION_TOTAL_CAP)}이 한도예요.`, `12월 31일까지 넣어야 해요 (${wait(left)}).`, "55세 이후 연금으로 받을 돈이라 중간에 빼면 불리해요."],
        basis: [basis(INCOME, "제59조의3")],
        deadline: yearEnd,
      });
    }
    if (left >= 0 && !income.gifted.hometown) {
      const gift: Entry = { id: "what-if", docIds: ["what-if"], date: yearEnd, merchant: "고향사랑기부", direction: "purchase", evidence: "etc",
        supply: 100_000, vat: 0, total: 100_000, account: "donation", use: "business", reason: "", donation: "hometown" };
      list.push({
        id: "hometown",
        title: "고향사랑기부 10만원",
        why: "지방소득세까지 합치면 거의 전액을 돌려받고, 답례품도 받아요.",
        amount: owed(income) - owed(calculateIncome({ ...book, entries: [...book.entries, gift] })),
        state: "todo",
        action: { type: "guide" },
        steps: [`12월 31일까지예요 (${wait(left)}). '고향사랑e음'에서 기부하고 영수증을 올려 주세요.`, "10만원을 넘는 금액은 세액공제 대신 비용으로 들어가요."],
        basis: [basis(SPECIAL, "제58조")],
        deadline: yearEnd,
      });
    }
    if (answers.healthInsurance === null && !income.simple) {
      list.push({
        id: "health-insurance",
        title: "내 건강보험료도 비용으로 넣기",
        why: "사업자 본인의 지역 건강보험료도 비용이 돼요. 많이들 빠뜨려요.",
        amount: null,
        state: "todo",
        action: { type: "answer", key: "healthInsurance" },
        steps: ["국민건강보험공단 → 보험료 납부확인서를 받아 올리거나, 올해 낸 금액을 적어 주세요."],
        basis: [basis(`${INCOME} 시행령`, "제55조")],
      });
    }
    if (answers.nationalPension === null) {
      list.push({
        id: "national-pension",
        title: "국민연금 낸 돈 전액 공제",
        why: "올해 낸 국민연금은 전부 소득에서 빠져요.",
        amount: null,
        state: "todo",
        action: { type: "answer", key: "nationalPension" },
        steps: ["국민연금공단 납부확인서를 올리거나, 올해 낸 금액을 적어 주세요."],
        basis: [basis(INCOME, "제51조의3")],
      });
    }
    if (answers.dependents === null && (answers.children ?? 0) < 20) {
      list.push({
        id: "dependents",
        title: "부양가족 1명마다 150만원 공제",
        why: `배우자, 20세 이하 자녀, 60세 이상 부모님이 해당돼요. 그 가족의 소득금액이 ${dependentLimit(year)} 이하여야 해요.`,
        amount: answerGain({ dependents: (answers.children ?? 0) + 1 }),
        state: "todo",
        action: { type: "answer", key: "dependents" },
        steps: ["자녀를 포함해 나를 뺀 가족 수를 적어 주세요. 이미 반영한 자녀 외에 1명 더 있을 때의 금액이에요."],
        basis: [basis(INCOME, "제50조")],
      });
    }
    if (answers.children === null && (answers.dependents ?? 1) > 0) {
      list.push({
        id: "children",
        title: "자녀 세액공제",
        why: `${childCutoff(year)}년 12월 31일까지 태어난 20세 이하 자녀가 있으면 세금을 바로 빼 줘요.`,
        amount: answerGain({ children: 1 }),
        state: "todo",
        action: { type: "answer", key: "children" },
        steps: ["기본공제 대상에 포함한 자녀와 손자녀만 세어 주세요.", answers.dependents === null ? "자녀 1명의 기본공제까지 포함한 차액이에요." : "기본공제 대상 중 자녀가 1명일 때의 차액이에요."],
        basis: [basis(INCOME, "제59조의2")],
      });
    }

    if (year >= 2024 && year <= 2026 && answers.newborn == null && answers.married == null) {
      list.push({
        id: "life-event",
        title: `${year}년에 결혼하거나 아이가 태어났나요?`,
        why: "혼인신고한 해에 50만원, 태어나거나 입양한 아이는 첫째 30만원, 둘째 50만원, 셋째부터 70만원을 세금에서 빼 줘요.",
        amount: null,
        state: "check",
        action: { type: "answer", key: "life" },
        steps: ["혼인공제는 평생 한 번이고, 부부가 각자 받을 수 있어요."],
        basis: [basis(INCOME, "제59조의2"), basis(SPECIAL, "제92조")],
      });
    }

    if ([answers.elder, answers.disabled, answers.single, answers.woman].every(value => value == null)) {
      list.push({
        id: "family-extra",
        title: "경로·장애인·한부모 추가 공제",
        why: "나와 공제받는 가족 중 70세 이상은 100만원, 장애인·중증환자는 200만원을 더 빼 줘요. 한부모는 100만원, 부녀자는 50만원이에요.",
        amount: null,
        state: "check",
        action: { type: "answer", key: "extra" },
        steps: ["암처럼 늘 치료가 필요한 중증환자도 병원에서 장애인증명서를 받으면 돼요.", "부녀자 공제는 종합소득금액이 3천만원 이하일 때만 돼요. 한부모와 겹치면 한부모만 받아요."],
        basis: [basis(INCOME, "제51조")],
      });
    }

    if (answers.faithful == null && year <= 2029) {
      list.push({
        id: "faithful",
        title: "사업자도 월세·의료비·교육비 공제",
        why: "2년 넘게 사업하며 장부와 사업용 계좌를 성실하게 쓴 사업자는 월세의 15~17%, 의료비와 교육비의 15%를 세금에서 빼요. 쓴 돈이 없어도 표준공제가 7만원에서 12만원이 돼요.",
        amount: answerGain({ faithful: true, rentPaid: answers.rentPaid ?? 6_000_000 }),
        state: "check",
        action: { type: "answer", key: "faithful" },
        steps: ["카드·현금영수증 가맹점이고, 장부로 신고하고, 사업용 계좌를 신고해 거래의 3분의 2 이상에 써야 해요.", "매출이 지난 3년 평균의 절반을 넘고 세금 체납이 없어야 해요. 성실신고확인서를 낸 사업자도 돼요.",
          `월세는 종합소득금액 7천만원 이하인 무주택 세대만, 한 해 ${year < 2027 ? "1,000" : "1,400"}만원까지예요.`, income.income > 70_000_000 ? "표시 금액은 표준공제만 늘 때예요. 의료비와 교육비를 적으면 다시 계산해요." : "표시 금액은 월세 50만원으로 어림했고, 공제액에 붙는 농어촌특별세 20%를 뺀 값이에요."],
        basis: [basis(SPECIAL, "제122조의3"), basis(INCOME, "제59조의4")],
      });
    }

    if (!income.simple && bookkeepingDuty(book, year).kind !== "double") list.push({
      id: "bookkeeping",
      title: "복식부기로 신고하면 세금 20% 공제",
      why: "간편장부 대상자가 복식부기로 신고하면 받는 혜택이에요. 최대 100만원이에요.",
      amount: Math.min(1_000_000, Math.floor(income.ownTax * 0.2), income.finalTax),
      state: "check",
      action: { type: "guide" },
      steps: ["세무사 기장료와 비교해 보세요. 기장료보다 공제가 크면 유리해요.", "업종별 매출 기준을 넘으면 복식부기가 의무라 이 공제는 없어요."],
      basis: [basis(INCOME, "제56조의2")],
    });
    const instant = purchases.filter(entry => entry.account === "asset" && entry.use === "business" && !entry.check && (!profile.closeDate || entry.date <= profile.closeDate));
    if (!income.simple && income.assets > 0 && instant.length) {
      list.push({
        id: "depreciation",
        title: `장비 ${instant.length}건, 한 번에 비용으로 넣을 수 있는지 보기`,
        why: `지금은 5년에 나눠 올해 ${won(income.expenses.asset ?? 0)}을 넣었어요. 컴퓨터·전화기·공구·가구·간판·전기기구라면 산 해에 전부 넣을 수 있어요.`,
        amount: purchaseGain(instant, { account: "supplies" }),
        state: "check",
        action: { type: "entries", filter: "asset" },
        steps: ["해당하는 물건이면 분류를 '소모품'으로 바꾸세요. 표시 금액은 모두 해당할 때예요.", "올해 이익이 적으면 나눠 넣는 편이 나을 수 있어요."],
        basis: [basis(`${INCOME} 시행령`, "제67조"), basis(`${INCOME} 시행령`, "제62조")],
      });
    }
    const last = answers.carriedLoss == null && !income.simple ? calculateIncome({ ...book, answers: { ...answers, simpleRate: null, standardRate: null } }, year - 1) : null;
    const loss = last?.loss ?? 0;
    if (last?.revenue && loss > 0) {
      list.push({
        id: "carried-loss",
        title: `지난해 손실 ${short(loss)} 빼기`,
        why: `${year - 1}년 장부에 손실이 있어요. 장부로 신고했다면 올해 소득에서 먼저 뺄 수 있어요.`,
        amount: answerGain({ carriedLoss: loss }),
        state: "check",
        action: { type: "answer", key: "carriedLoss" },
        steps: [`${year - 1}년 신고서의 이월결손금 중 아직 쓰지 않은 금액을 적어 주세요. ${lossPeriods}`, "경비율로 신고한 해에는 쓸 수 없어요."],
        basis: [basis(INCOME, "제45조")],
      });
    }
  }

  const vatEfile = simple ? (simple.exempt ? 0 : simple.filingCredit) : vat.lines["57"]!.vat;
  if (vatEfile || income.credits.efile) {
    const paper = { ...book, answers: { ...answers, selfFiling: false } };
    const saved = owed(calculateIncome(paper)) - owed(income)
      + vatChange(paper);
    const applied = [vatEfile && `부가세 ${won(vatEfile)}`, income.credits.efile && `소득세 ${won(income.credits.efile)}`].filter(Boolean);

    list.push({
      id: "efile",
      title: "홈택스로 직접 신고하면 자동 공제",
      why: `${applied.join(", ")}을 공제했어요. 표시 금액은 다른 공제와 한도까지 반영한 차액이에요.`,
      amount: saved,
      state: "done",
      action: { type: "guide" },
      steps: ["종이로 내면 받을 수 없어요."],
      basis: [basis(`${SPECIAL} 시행령`, "제104조의5")],
    });
  }

  const order = { todo: 0, check: 1, done: 2 };
  return list
    .filter((item) => (item.amount === null || item.amount > 0) && !(isChore(item) && book.filed?.[choreKey(item)] !== undefined))
    // 기한을 넘기면 가산세가 붙는 일이 먼저다.
    .sort((a, b) => order[a.state] - order[b.state] || Number(isChore(b)) - Number(isChore(a)) || (isChore(a) && isChore(b) ? a.deadline!.localeCompare(b.deadline!) : 0) || (b.amount ?? 1) - (a.amount ?? 1));
}

/** 경비율로 신고하기로 했을 때 장부로 신고하는 것보다 적은 세금. 음수면 장부가 더 적다. 장부를 고른 해에는 null. */
export function rateGain(book: Book, income: ReturnType<typeof calculateIncome>): number | null {
  return income.simple ? owed(calculateIncome({ ...book, answers: { ...book.answers, simpleRate: false, standardRate: false } }, income.year)) - owed(income) : null;
}

/** 영수증이 적으면 장부보다 경비율 신고가 쌀 수 있다. 두 방법을 모두 셈해 더 적을 때만 권한다. */
function simpleRate(book: Book, income: ReturnType<typeof calculateIncome>, year: number): Saving[] {
  const offer = simpleRateOffer(book, year) ?? standardRateOffer(book, year), applied = !!income.simple;
  if (!offer || !income.revenue || (!applied && !income.finalTax)) return [];
  const cost = (on: boolean) => owed(calculateIncome({ ...book, answers: { ...book.answers, simpleRate: on, standardRate: on } }, year));
  const { standard, name } = offer, key = standard ? "standardRate" : "simpleRate";
  const last = standard ? `${year - 1}년 매출이 커서 복식부기를 써야 하는 가게는 쓸 수 없어요.` : `${year - 1}년 매출이 ${offer.limit}보다 적었거나 ${year}년에 새로 연 가게만 쓸 수 있어요. 가게가 둘이면 매출을 더해요.`;
  const lose = `${year >= 2027 ? "창업 감면과 지난" : "지난"} 손실은 장부로 신고할 때만 빼 줘요. 표시 금액에는 이 차이도 들어 있어요.`;
  if (!offer.code) return [{
    id: "simple-rate", title: `영수증이 적다면 ${name} 신고`, state: "check", amount: null, hint: "업종코드를 고르면 계산돼요",
    why: standard ? "재료값·임차료·급여는 증빙대로 빼고, 나머지는 업종마다 정해진 비율로 빼는 신고예요." : "영수증 대신 업종마다 정해진 비율로 비용을 빼는 신고예요.", action: { type: "answer", key: "industryCode" },
    steps: [last], basis: [basis(`${INCOME} 시행령`, "제143조")],
  }];
  const amount = rateGain(book, income) ?? owed(income) - cost(true);
  return [{
    id: "simple-rate", title: applied ? `${name} ${standard || offer.base}%로 신고` : `${name}로 신고하기`, state: applied ? "done" : offer.sure ? "todo" : "check",
    // 더 비싸져도 고른 것은 남겨 다시 뺄 수 있게 한다.
    amount: applied && amount <= 0 ? null : amount, ...(applied && amount <= 0 ? { hint: "지금은 장부로 신고하는 편이 나아요" } : {}),
    why: `${standard ? `재료값·임차료·급여는 증빙대로 빼고, 나머지 비용은 매출의 ${standard}%로 빼요.` : `영수증 대신 매출의 ${offer.base}%를 비용으로 빼요.`} 지금 모은 영수증으로 신고하는 것과 견준 금액이에요.`,
    action: { type: "answer", key },
    steps: [...(offer.sure ? [] : [last]), ...(standard ? ["홈택스 신고서의 '추계소득금액계산서'에 재료값·임차료·급여를 나눠 적어요. 숫자는 신고서 화면에 있어요."] : []), lose, `비율은 ${RATE_YEAR}년 것이에요.${year === RATE_YEAR ? "" : ` ${year}년 비율은 ${year + 1}년 3월 말에 나와요.`}`,
      ...(offer.penalty ? [`${year - 1}년 매출이 4,800만원 이상이${standard ? "면" : "라"} 장부를 쓰지 않은 가산세 20%가 붙어요. 표시 금액은 가산세까지 뺀 값이에요.`] : [])],
    basis: [basis(`${INCOME} 시행령`, "제143조"), basis(INCOME, "제81조의5")],
  }];
}

/** 창업감면과 중소기업특별감면은 같이 못 받으므로 더 큰 하나만 권한다 (조특법 제127조⑤). 고르면 신고서에 들어간다. */
function reductions(book: Book, income: ReturnType<typeof calculateIncome>, year: number): Saving[] {
  const { profile, answers } = book;
  const cost = (relief: ReliefKind | null) => { const r = calculateIncome({ ...book, answers: { ...answers, relief } }, year); return owed(r); };
  const chosen = income.relief?.kind;
  const without = chosen ? cost(null) : owed(income);
  return [startupOffer(profile, year, income.revenue), smallOffer(profile, year)].flatMap((offer): Saving[] => {
    if (!offer || (chosen && chosen !== offer.kind)) return [];
    const applied = chosen === offer.kind, percent = offer.rate * 100;
    const amount = without - cost(offer.kind);
    if (offer.kind === "startup") return [{
      id: "startup",
      title: applied ? `창업 감면 ${percent}%` : offer.young ? "청년 창업 감면 받기" : "창업 감면 받기",
      why: `${offer.tiny ? `한 해 매출이 ${year >= 2026 ? "1억400만원" : "8천만원"} 이하라 나이와 상관없어요. ` : ""}창업하고 5년 동안 소득세의 ${percent}%${offer.sure ? "를" : " 이상을"} 깎아 주는 제도예요.`,
      amount,
      state: applied ? "done" : "check",
      action: { type: "answer", key: "relief:startup" },
      steps: ["음식점·제조·정보통신·미용·통신판매업 등 대상 업종이어야 해요. 카페·주점·일반 소매·임대업은 안 돼요.", "가게를 그대로 넘겨받았거나 같은 업종을 다시 시작한 경우는 안 돼요.",
        ...(offer.young || offer.tiny ? [] : ["만 34세 이하에 창업했다면 더 받아요. 군 복무 기간은 나이에서 빼 줘요."]),
        ...(cappedStartup(profile.openDate) ? ["2025년부터 창업한 가게는 한 해에 5억원까지 깎아 줘요."] : []), `신고할 때 '세액감면신청서'를 같이 내세요. ${ON_TIME}`],
      basis: [basis(SPECIAL, "제6조"), basis(`${SPECIAL} 시행령`, "제5조")],
    }];
    return [{
      id: "small-business",
      title: `중소기업 특별세액감면 ${percent}%`,
      why: `${profile.bizType.split(/[,\s]/)[0]} · ${/서울|인천|경기/.test(profile.address) ? "수도권" : "비수도권"} 소기업 기준이에요. 대상 업종이면 매년 받을 수 있어요.`,
      amount,
      state: applied ? "done" : "check",
      action: { type: "answer", key: "relief:small" },
      steps: ["업종 목록에 내 업종이 있는지 확인하세요. 도소매·제조·건설·소프트웨어는 들어 있고, 음식점·카페·미용실·임대업은 없어요.", `신고할 때 '세액감면신청서'를 같이 내세요. ${ON_TIME}`],
      basis: [basis(SPECIAL, "제7조")],
    }];
  }).sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0)).slice(0, 1);
}

interface Gap {
  key: string;
  merchant: string;
  account: Entry["account"];
  months: number[];
  supply: number;
  vat: number;
}

/** 석 달 넘게 매달 나가던 비용이 중간에 빠졌는지 찾는다. 아직 오지 않은 달은 세지 않는다. */
export function recurringGaps(book: Book, today: string): Gap[] {
  const monthly = new Set(["rent", "comms", "utility", "fee", "insurance"]);
  const groups = new Map<string, Entry[]>();
  for (const entry of book.entries) {
    if (entry.direction !== "purchase" || entry.use !== "business" || !monthly.has(entry.account)) continue;
    if (!inPeriod(entry, book.period) || entry.total <= 0) continue;
    const key = learnedKey(entry);
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  const gaps: Gap[] = [];
  const thisMonth = Number(today.slice(5, 7));
  const last = today.startsWith(String(book.period.year)) ? thisMonth - 1 : 12;
  for (const [key, entries] of groups) {
    const months = new Set(entries.map((entry) => Number(entry.date.slice(5, 7))));
    if (months.size < 3) continue;
    const first = Math.min(...months);
    const until = Math.max(Math.max(...months), Math.min(last, book.period.half === 1 ? 6 : 12));
    const missing: number[] = [];
    for (let month = first; month <= until; month += 1) if (!months.has(month)) missing.push(month);
    if (missing.length === 0 || missing.length > 2) continue;
    const recent = entries[entries.length - 1]!;
    gaps.push({
      key,
      merchant: recent.merchant,
      account: recent.account,
      months: missing,
      supply: Math.round(entries.reduce((acc, entry) => acc + costOf(entry, book), 0) / entries.length),
      vat: Math.round(entries.reduce((acc, entry) => acc + (vatStatus(entry, book).ok ? entry.vat : 0), 0) / entries.length),
    });
  }
  return gaps;
}
