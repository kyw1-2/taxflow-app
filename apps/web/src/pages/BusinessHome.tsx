import { useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import clsx from "clsx";
import { closedBefore, filedAmount, filedNote, isFiled, periodRange, buildQuestions, buildSavings, businessFilings, calculateIncome, calculateVat, depositsToAsk, lastYearIncomeDue, type IncomeReturn, isChore, type Saving, lateBusiness, lateSales, paymentNotice, rateGain, needsCheck, VAT_CLOSING_REVIEW, vatClosingConflict, vatRefundBy } from "@taxflow/tax-core";
import { useBox } from "../lib/box";
import { about, comma, day, exact, won } from "../lib/format";
import { PeriodPicker } from "../ui/period";
import { Rolling } from "../ui/base";
import { HomeUploads } from "../ui/hometax";
import { Backing } from "../ui/materials";
import { Deadline, Left, Wetax } from "../ui/deadline";
import { LateNote } from "../ui/late";
import { type Ask, Questions, said } from "../ui/questions";
import { savingHint } from "../ui/savings";
import { savingLook, Tile } from "../ui/tile";
import { ReviewLinks } from "../ui/review";
import { ReviewNotice, UploadHero, UploadReportCard } from "../ui/upload";
import { CashButton, CashEntry } from "./FilesPage";

/** 판 돈의 부가세에서 빼는 금액이다. 음수면 거꾸로 더한다. */
const less = (value: number) => `${value > 0 ? "− " : value < 0 ? "+ " : ""}${comma(Math.abs(value))}원`;

const ENTRY_ANSWER: Record<string, object> = {
  business: { use: "business" },
  personal: { use: "personal" },
  entertain: { use: "business", account: "entertain" },
  welfare: { use: "business", account: "welfare" },
};

export function BusinessHome() {
  // 첫 거래를 저장해 홈 구성이 바뀌어도 이어 적던 창은 유지한다.
  const [writing, setWriting] = useState(false);
  return <>
    <Home onWrite={() => setWriting(true)} />
    {writing && <CashEntry onClose={() => setWriting(false)} />}
  </>;
}

function Home({ onWrite }: { onWrite: () => void }) {
  const { box, act } = useBox();
  const { hash } = useLocation();
  const { business: book, today } = box;
  const view = useMemo(() => ({
    filings: businessFilings(book, today), vat: book.profile.taxpayer === "general" && !closedBefore(book, periodRange(book.period).start) && !vatClosingConflict(book) ? calculateVat(book) : null,
    income: calculateIncome(book), gain: rateGain(book, calculateIncome(book)), questions: buildQuestions(book),
    savings: buildSavings(book, today).filter((saving) => saving.state !== "done" && saving.id !== "review"),
  }), [book, today]);

  const lastDue = lastYearIncomeDue(book, today), last = book.period.year - 1;
  const lastYear = lastDue && <p className="hero-note">{last}년 종합소득세는 {day(lastDue)}까지예요.
    <button type="button" className="text-link" onClick={() => void act("PATCH", "/api/period", { year: last, half: 2 })}>{last}년 보기</button></p>;

  const notice = paymentNotice(book, today);
  const bill = notice && <p className="hero-note">{notice.id === "income"
    ? `소득세 중간예납 고지서가 왔다면 ${day(notice.due)}까지 내세요. 상반기 소득세가 지난해의 30%보다 적으면 고지서 대신 신고해도 돼요.`
    : `부가세 고지서가 왔다면 ${day(notice.due)}까지 내세요. ${notice.less ? "올린 매출이 지난 반기의 3분의 1보다 적어요. 맞다면 고지서 대신 예정신고로 줄일 수 있어요." : "고지서를 올려 두면 다음 신고에서 빼 줘요."}`}</p>;

  if (hash !== "#questions" && !book.docs.length && !book.entries.length) {
    return (
      <div className="page empty">
        <UploadReportCard />
        <p role="heading" aria-level={1}><PeriodPicker /> 신고 자료</p>
        {bill}{lastYear}
        <UploadHero title="사업 자료 올리기" hint="영수증 사진, 카드 내역, 세금계산서, 사업자등록증을 함께 올려도 돼요." />
        <HomeUploads empty><CashButton onClick={onWrite} /></HomeUploads>
        <p className="empty-help">
          <button type="button" className="text-link" onClick={() => void act("POST", "/api/demo", { mode: "business" })}>예시 먼저 보기</button>
        </p>
      </div>
    );
  }

  const { filings, vat, income, gain, questions, savings } = view;
  const [first, ...rest] = filings;
  // 개업 전 연도에는 연간 서식이 없다. 다른 서식으로 조용히 넘어가지 않는다.
  if (!vat && filings.some(f => f.start > f.end)) return <div className="page">
    <UploadReportCard />
    <section className="card">
      <p><PeriodPicker /> 개업 전 연도예요.</p>
      <Link className="button quiet" to="/settings#period">신고 연도 변경</Link>
      <Link className="text-link" to="/settings#openDate">개업일 확인</Link>
    </section>
    <HomeUploads><CashButton onClick={onWrite} /></HomeUploads>
  </div>;
  const checks = [...new Set([...filings.flatMap(f => f.review), ...income.gifts.review])];
  const { end, due, amount } = first;
  const start = book.profile.openDate > first.start && book.profile.openDate <= end ? book.profile.openDate : first.start;
  const pending = book.entries.some(e => needsCheck(e) && (e.dateMissing || (e.date >= first.start && e.date <= end)));
  // 쓴 돈만 올린 장부의 환급액을 확정된 돈처럼 보이지 않는다.
  const unsold = amount !== null && !book.entries.some(e => e.direction === "sale" && (e.dateMissing || (e.date >= first.start && e.date <= end)));
  // 소득세를 신고할 때는 소득세 셈을 먼저 보여 준다. 끝난 부가세는 접어 둔다.
  const taxed = first.id === "income", past = taxed ? rest.find(f => f.id !== "income") : undefined;
  const late = amount === null ? null : lateBusiness(book, first.id, today), pastLate = past ? lateBusiness(book, past.id, today) : null;
  const annual = rest.find(f => f.id === "income");
  const incomePending = annual && book.entries.some(e => needsCheck(e) && (e.dateMissing || (e.date >= annual.start && e.date <= annual.end)));
  // 신고할 때가 됐고 답할 것이 없으면 다음 할 일은 신고 파일이다. 홈택스에 마지막 달 매출이 덜 나온 때는 재촉하지 않는다.
  const ripe = today > end && !lateSales(book, today) && amount !== null && !pending && !questions.length;
  const file = ripe && !box.shared && (first.id === "vat" || first.id === "vat-simple");
  // 신고를 마쳤다고 누르면 남은 신고로 넘어간다. 소득세는 신고가 열리는 5월부터 묻는다.
  const mark = (id: string, done: boolean) => void act("PATCH", "/api/filed", { id, done }, { undo: done ? "신고한 것으로 적었어요" : "되돌렸어요" });
  const unfile = (id: string) => <button type="button" className="text-link" onClick={() => mark(id, false)}>되돌리기</button>;
  const changed = (f: typeof first) => filedNote(filedAmount(book, f.id), f.amount, f.due, today);
  const filed = isFiled(book, first.id), news = changed(first);
  const canMark = !!news || !filed && today > end && (today <= due || !!late) && (first.id !== "income" || today >= `${book.period.year + 1}-05-01`);
  const deadlines = rest.map(f => <div key={f.id}>
    <dt>{vat && f.id === "income" ? "소득세 신고" : f.form ? <Link className="text-link" to={`/forms/${f.form}`}>{f.title}</Link> : f.title}</dt>
    <dd>{isFiled(book, f.id) ? <>신고했어요 {unfile(f.id)}</> : f.due < today ? `${day(f.due)} 마감` : <Deadline date={f.due} kind={f.id} />}</dd>
  </div>);
  // 개인지방소득세는 중간예납이 없어 홈에 보이는 낼 세금의 10%와 다를 수 있다. 회사와 강연료에서는 이미 뗐다.
  const localTax = Math.floor((income.finalTax + income.penalty - income.wage.tax - (income.other.joined ? income.other.tax : 0)) / 10);
  const local = isFiled(book, "income") && <p className="hero-note">{localTax > 0 ? `지방소득세 ${about(localTax)}도 위택스에서 따로 신고해야 끝나요.` : "지방소득세도 위택스에서 따로 신고해야 끝나요."} <Wetax /></p>;
  const refile = rest.map(f => changed(f) && <p key={f.id} className="hero-note"><b>{f.title}</b> {changed(f)} <button type="button" className="text-link" onClick={() => mark(f.id, true)}>다시 신고했어요</button></p>);
  const deposits: Ask[] = depositsToAsk(book, book.period).map(({ id, name }) => ({
    id: `deposit-${id}`, title: `${name || "이름을 안 적은 세입자"}에게 받은 보증금은 얼마예요?`, type: "money",
    detail: "부가세에 보증금의 이자를 더해야 해요. 세입자가 아니면 나중에 답하기를 눌러 주세요.",
    answer: (value) => act("PATCH", `/api/tenants/${encodeURIComponent(id)}`, { deposit: Number(value) }, { undo: "보증금을 적었어요" }),
  }));
  const asks: Ask[] = [...deposits, ...questions.map((question): Ask => ({
    id: question.id, title: question.title, detail: question.detail, type: "choice", options: question.options,
    answer: (value) => question.kind === "entry"
      ? act("PATCH", `/api/entries/${question.entryId}`, ENTRY_ANSWER[value]!, { undo: said(question.options, value) })
      : act("PATCH", "/api/answers", { [question.answerKey!]: value === "true" ? true : value === "false" ? false : value }, { undo: said(question.options, value) }),
  }))];
  const vatFacts = vat && <dl className="facts">
    <div><dt>판 돈에 붙은 부가세</dt><dd>{comma(vat.outputVat)}원</dd></div>
    {vat.gifts.count > 0 && <div><dt>그중 재고 사용·증여 매출세액</dt><dd>{comma(vat.gifts.vat)}원</dd></div>}
    <div><dt>쓴 돈에서 공제되는 부가세</dt><dd>{less(vat.inputVat)}</dd></div>
    <div><dt>전자신고 공제 <Link className="text-link" to="/settings">{day(vat.filingDate)} 신고 기준</Link></dt><dd>{less(vat.lines["57"]!.vat)}</dd></div>
    {vat.lines["58"]!.vat > 0 && <div><dt>전자세금계산서 발급 공제</dt><dd>{less(vat.lines["58"]!.vat)}</dd></div>}
    <div><dt>카드 매출 공제</dt><dd>{less(vat.lines["20"]!.vat)}</dd></div>
    <div><dt>미리 낸 부가세 (예정고지)</dt><dd>{less(vat.lines["24"]!.vat)}</dd></div>
    {vat.lines["29"]!.vat > 0 && <div><dt>늦은 세금계산서 가산세</dt><dd>{comma(vat.lines["29"]!.vat)}원</dd></div>}
    <div className="sum"><dt>{vat.payable >= 0 ? "예상 납부액" : "예상 환급액"}</dt><dd>{comma(Math.abs(vat.payable))}원</dd></div>
  </dl>;
  return (
    <div className="page home">
      <div className="col">
      <UploadReportCard />
      <section className="card hero">
        <p><PeriodPicker whole={taxed} /> {first.title.replace(/^[상하]반기 /, "")} {start.slice(5) === "01-01" && end.slice(5) === "12-31" ? null : <span>{day(start)}~{day(end)}</span>}</p>
        {amount === null ? <h1 className="hero-wait">{first.id === "income" ? "거래 자료를 올려 주세요" : first.id === "exempt-status" ? "부가세 없이 수입만 신고해요" : "부가세 계산에 확인이 필요해요"}</h1> :
          <h1><small>{pending && "확인 전 거래 제외 · "}{amount >= 0 ? "예상 납부액" : "예상 환급액"}</small>
            {first.id === "income" ? about(Math.abs(amount)) : <><b><Rolling value={Math.abs(amount)} /></b>원</>}
          </h1>}
        {first.id === "income" && amount !== null && exact(amount) && <p>신고서에는 {exact(Math.abs(amount))}으로 적혀요.</p>}
        {first.note && first.id !== "exempt-status" && <p>{first.note}</p>}
        {unsold && <p className="hero-note">판 돈 자료가 아직 없어요. 매출이 있으면 금액이 달라져요.</p>}
        {filings.some(f => f.review.includes(VAT_CLOSING_REVIEW)) && <p className="hero-note">{VAT_CLOSING_REVIEW}{" "}
          <Link className="text-link" to="/files">거래 확인</Link>{" · "}<Link className="text-link" to="/settings#closeDate">폐업일 확인</Link></p>}
        {amount === null && <ReviewLinks reasons={first.review} />}
        <ReviewNotice />
        {filed ? <><p>신고했어요 {unfile(first.id)}</p>{news && <p className="hero-note">{news}</p>}</> : <p className="hero-due"><Left date={due} today={today} /><Deadline date={due} kind={first.id} /></p>}
        <LateNote late={late} refund={(amount ?? 0) < 0} />
        {first.id === "vat" && (amount ?? 0) < 0 && !unsold && today <= due && <p className="hero-note">신고하면 {day(vatRefundBy(book))}까지 환급금이 들어와요.</p>}
        {!vat && rest.length > 0 && <dl className="facts">{deadlines}</dl>}
        {!vat && refile}
        {local}
        {bill}{lastYear}
        <Link to={(!vat || first.id === "income") && first.form ? `/forms/${first.form}` : "/forms"} className={clsx("button big wide", !ripe && "weak")}>{file && !filed ? "신고 파일 만들기" : "신고서 보기"}</Link>
        {canMark && <button type="button" className="text-link filed" onClick={() => mark(first.id, true)}>{news ? "다시 신고했어요" : "신고했어요"}</button>}
      </section>
      <Questions key={book.period.year} asks={asks} title="남은 질문" />
      <HomeUploads><CashButton onClick={onWrite} /></HomeUploads>
      </div>
      <div className="col">
      {(vat || annual?.amount != null || income.gifts.revenue > 0 || (taxed && amount !== null)) && <section className="card"><h2>이렇게 계산했어요</h2>
        {taxed && amount !== null && <IncomeFacts income={income} gain={gain} />}
        {!past && vatFacts}
        {(annual?.amount != null || income.gifts.revenue > 0 || (vat && rest.length > 0)) && <>
        {vat && <h3>다른 신고</h3>}
        <dl className="facts">
        {annual?.amount != null && <div><dt>{income.year}년 소득세 예상{incomePending && " (확인 전 거래 제외)"}</dt><dd>{annual.amount >= 0 ? "" : "환급 "}{about(Math.abs(annual.amount))}{exact(annual.amount) && <small>{exact(Math.abs(annual.amount))}</small>}</dd></div>}
        {income.gifts.revenue > 0 && <div><dt>재고 사용·증여 총수입 산입</dt><dd>{comma(income.gifts.revenue)}원</dd></div>}
        {vat && deadlines}
      </dl>
      {vat && refile}
      {past && vat && <details className="breakdown"><summary>{past.title} {vat.payable >= 0 ? "" : "환급 "}{comma(Math.abs(vat.payable))}원</summary>{vatFacts}</details>}
      {/* 부가세 기한을 막 놓친 사람에게만 알린다. 한 달이 지나면 대부분 이미 신고한 사람이다. */}
      {past && pastLate && pastLate.cut >= 50 && <LateNote late={pastLate} refund={(past.amount ?? 0) < 0} />}
      </>}</section>}

      <SavingLinks title="기한이 있는 일" list={savings.filter(isChore)} today={today} />
      <SavingLinks title={`${vat ? "세금" : "소득세"} 줄이는 방법`} list={savings.filter(saving => !isChore(saving)).slice(0, 3)} today={today} />
      <Backing reasons={checks}><ReviewLinks reasons={checks} /></Backing>
      </div>
    </div>
  );
}

function SavingLinks({ title, list, today }: { title: string; list: Saving[]; today: string }) {
  return list.length > 0 && (
    <section className="card">
      <h2>{title}</h2>
      <ul className="link-rows">
        {list.map((saving) => (
          <li key={saving.id}>
            <Link to={`/savings?open=${encodeURIComponent(saving.id)}`}>
              <Tile look={savingLook(saving)} />
              <span className="saving-title">{saving.title}{savingHint(saving, today)}</span>
              <ChevronRight size={20} aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function IncomeFacts({ income, gain }: { income: IncomeReturn; gain: number | null }) {
  const { wage, credits, relief, payable } = income;
  const added = income.ruralTax + income.penalty;
  return <dl className="facts">
    <div><dt>1년 매출</dt><dd>{comma(income.revenue)}원</dd></div>
    <div><dt>{income.simple ? income.simple.standard ? "인정되는 비용" : "업종 비율로 뺀 비용" : "쓴 돈 (비용)"}</dt><dd>{less(income.expenseTotal)}</dd></div>
    {income.carriedLoss > 0 && <div><dt>지난 손실</dt><dd>{less(income.carriedLoss)}</dd></div>}
    {wage.gross > 0 && <div><dt>직장 월급에서 더한 소득</dt><dd>{comma(wage.income - wage.offset)}원</dd></div>}
    <div><dt>소득공제</dt><dd>{less(income.deductions.total)}</dd></div>
    <div><dt>세율을 적용할 소득 <small>과세표준</small></dt><dd>{comma(income.base)}원</dd></div>
    <div><dt>세율로 계산한 세금 <small>산출세액</small></dt><dd>{comma(income.tax)}원</dd></div>
    {relief && relief.amount > 0 && <div><dt>세액감면</dt><dd>{less(relief.amount)}</dd></div>}
    <div><dt>세액공제</dt><dd>{less(credits.total)}</dd></div>
    {added > 0 && <div><dt>{income.penalty ? "가산세" : "농어촌특별세"}</dt><dd>{comma(added)}원</dd></div>}
    <div><dt>미리 낸 소득세</dt><dd>{less(income.prepaid)}</dd></div>
    <div className="sum"><dt>{payable >= 0 ? "예상 납부액" : "예상 환급액"}</dt><dd>{comma(Math.abs(payable))}원</dd></div>
    {gain !== null && <div><dt>장부로 신고할 때와 비교</dt><dd>{gain === 0 ? "같아요" : `${won(Math.abs(gain))} ${gain > 0 ? "적어요" : "많아요"}`}</dd></div>}
  </dl>;
}
