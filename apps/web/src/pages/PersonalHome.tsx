import { useMemo } from "react";
import { Link, useLocation } from "react-router-dom";
import clsx from "clsx";
import { RATE_NOTICE, calculatePersonal, filedNote, freelanceTaxName, incomeDue, latePersonal, personalQuestions, personalSavings, settledRefund, yearPays } from "@taxflow/tax-core";
import { useBox } from "../lib/box";
import { personalYears, won } from "../lib/format";
import { Rolling } from "../ui/base";
import { HomeUploads } from "../ui/hometax";
import { Backing } from "../ui/materials";
import { Deadline, Left, Wetax } from "../ui/deadline";
import { LateNote } from "../ui/late";
import { type Ask, Questions, said } from "../ui/questions";
import { SavingGroups, SavingList } from "../ui/savings";
import { FamilyAnswers, FamilyCard } from "../ui/family";
import { IncomeCorrection, ReviewLinks } from "../ui/review";
import { ReviewNotice, UploadHero, UploadReportCard } from "../ui/upload";

export function PersonalHome() {
  const { box, act } = useBox();
  const { hash } = useLocation();
  const { personal: book, today } = box;
  const { result, questions, savings } = useMemo(() => {
    const result = calculatePersonal(book);
    return { result, questions: personalQuestions(book, result), savings: personalSavings(book, today) };
  }, [book, today]);
  const yearPicker = <select className="year" aria-label="소득 연도" value={book.year}
    onChange={e => void act("PATCH", "/api/personal", { year: Number(e.target.value) })}>
    {personalYears(today, book.year).map(year => <option key={year} value={year}>{year}년</option>)}
  </select>;

  // 신고서에서 질문으로 바로 왔다면 급여 자료가 없어도 가족 등 남은 질문을 열어 둔다.
  if (hash !== "#questions" && book.docs.length === 0 && !book.items.length && !result.ready && !result.freelanceNetHeld) {
    return (
      <div className="page empty">
        <UploadReportCard />
        <p role="heading" aria-level={1}>{yearPicker} 소득 자료</p>
        <UploadHero title="소득·공제 자료 올리기" hint={book.answers.job === "freelancer"
          ? "3.3% 소득은 사업소득 원천징수영수증을 올려 주세요."
          : book.answers.job === "both" ? "급여명세서, 원천징수영수증, 3.3% 사업소득 원천징수영수증, 간소화 PDF"
          : "급여명세서, 원천징수영수증, 간소화 PDF, 병원·안경 영수증"} />
        <Questions key={book.year} asks={questions.filter((item) => item.key === "job" || item.key === "gross" || item.key === "freelanceNet").map((item) => toAsk(item))} title="질문" />
        <IncomeCorrection />
        <HomeUploads empty />
        <p className="empty-help">
          <button type="button" className="text-link" onClick={() => void act("POST", "/api/demo", { mode: "personal" })}>예시 먼저 보기</button>
        </p>
      </div>
    );
  }

  function toAsk(question: (typeof questions)[number]): Ask {
    return {
      ...question, id: question.key,
      answer: (value) => {
        const typed = value === "true" ? true : value === "false" ? false
          : question.key === "newborn" ? Number(value) : value;
        return act("PATCH", "/api/personal", { answers: { [question.key]: typed } },
          { undo: question.type === "choice" ? said(question.options, value) : "답을 저장했어요" });
      },
    };
  }

  const open = savings.filter((saving) => saving.state !== "done");
  const done = savings.filter((saving) => saving.state === "done");
  const may = result.filing === "income_tax";
  const settled = settledRefund(book, result, today), left = settled?.amount ?? null;
  const back = result.refund >= 0;
  const yearly = yearPays(book).some(p => p.kind === "yearly");
  const multipleJobs = yearPays(book).filter(p => p.kind === "yearly").length > 1;
  const mixed = (result.freelance > 0 || result.other.joined) && result.gross > 0;
  const pending = [...book.pays, ...book.items].some(row => row.check && (row.dateMissing || row.date.startsWith(`${book.year}-`)));
  // 공제 자료가 하나도 없는 '더 낼 세금'은 정해진 돈처럼 보이지 않게 한다.
  const bare = result.gross > 0 && !back && !settled && !result.paidUnknown && !book.items.some(row => row.date.startsWith(`${book.year}-`))
    && !book.materialSkips?.[String(book.year)]?.includes("bundle");
  // 바로 아래에서 묻고 있는 내용을 금액 옆에서 또 알리지 않는다.
  const asking = questions.some(q => q.key === "freelanceCode" || q.key === "bigFreelance");
  // 2025년 단순경비율 신고만 파일로 넘길 수 있다. 답할 것이 남았으면 질문이 먼저다.
  const file = may && !box.shared && !result.freelanceGuess && !(result.other.joined && result.other.guess) && result.simpleOk && result.year === 2025;
  // 종합소득세는 5월에 열린다. 신고했다고 적으면 남은 날과 늦은 신고 안내를 거둔다.
  const was = book.filed?.[book.year], filed = was !== undefined, news = filedNote(was, -result.refund, settled?.due ?? incomeDue(book.year), today), late = filed ? null : latePersonal(result, today);
  const canMark = !!news || result.ready && !filed && today >= `${book.year + 1}-05-01` && (settled ? settled.stage !== "wait" : may && (today <= incomeDue(book.year) || !!late));
  const mark = (done: boolean) => void act("PATCH", "/api/filed", { id: "personal", done }, { undo: done ? "신고한 것으로 적었어요" : "되돌렸어요" });
  const family = questions.find(q => q.group === "family");
  const asks = questions.filter(q => !q.group || q === family).map(q => q === family
    ? { id: "family", card: <FamilyCard /> } : toAsk(q));
  return (
    <div className="page home">
      <div className="col">
      <UploadReportCard />
      <section className="card hero">
        <p>{yearPicker} {may ? "종합소득세" : "연말정산"}</p>
        {result.ready ? (
          <>
            <h1><small>{pending && "확인 전 자료 제외 · "}{result.paidGuess && left === null && "결정세액 확인 전 · "}{left !== null ? "더 돌려받을 소득세" : result.paidUnknown ? "예상 1년 소득세" : back ? "예상 환급액" : "예상 추가 납부액"}</small><b><Rolling value={left ?? (result.paidUnknown ? result.finalTax : Math.abs(result.refund))} /></b>원</h1>
            {result.paidUnknown && left === null && <p className="hero-note">월급에서 이미 뗀 세금을 빼기 전이에요. <Link className="text-link" to="/settings#withheld">뗀 세금 적기</Link></p>}
            {result.paidGuess && left === null && <p className="hero-note">회사에서 정산을 끝낸 소득세를 몰라 월급에서 뗀 세금으로 어림했어요. 연말정산에서 돌려받았다면 {back ? "환급이 이보다 적거나 더 내야 해요" : "이보다 더 내야 해요"}. <Link className="text-link" to={yearly ? "/files" : "/settings#withheld"}>결정세액 적기</Link></p>}
            <ReviewNotice />
            {filed ? <><p>신고했어요. 지방소득세는 따로예요. {may && <Wetax />} <button type="button" className="text-link" onClick={() => mark(false)}>되돌리기</button></p>{news && <p className="hero-note">{news}</p>}</> : <p className="hero-due">
              {settled ? settled.stage === "file" ? <><Left date={settled.due} today={today} /><Deadline date={settled.due} kind="settled" /></>
                : settled.stage === "wait" ? "5월에 홈택스에서 직접 신고해요" : <Deadline date={settled.due} kind="settled" />
                : may ? <><Left date={incomeDue(result.year)} today={today} /><Deadline date={incomeDue(result.year)} kind="income" /></> : `${result.year + 1}년 1~2월 회사 연말정산 기준`}
              <span>지방소득세는 따로예요</span>
            </p>}
            {bare && <p className="hero-note">카드·의료비·보험료 공제를 넣기 전이에요. 간소화 PDF를 올리면 줄어들 수 있어요.</p>}
            {settled && <p className="hero-note">{left === null
              ? <>회사 연말정산에서 이미 돌려받은 돈이 섞여 있어요. 원천징수영수증의 결정세액을 적으면 더 돌려받을 돈만 보여 드려요. <Link className="text-link" to="/files">급여 자료 확인</Link></>
              : left ? "회사 연말정산에서 빠진 공제가 있어요. 홈택스에서 직접 신고하면 돌려받아요."
              : "지금 자료로는 회사가 정한 세금보다 줄어들지 않아요. 빠뜨린 영수증이 있으면 올려 주세요."}</p>}
            <LateNote late={late} refund={back} />
            {result.freelanceGuess && <p className="hero-note">{freelanceTaxName(result.year, book.answers.freelanceCode)} 수입은 통장에 받은 돈으로 어림했어요. 신고하려면 사업소득 원천징수영수증을 올려 주세요.</p>}
            {result.payMonths < 12 && <p className="hero-note">급여 {result.payMonths}개월치를 1년으로 환산했어요. <Link className="text-link" to="/settings#gross">실제 연봉 입력</Link></p>}
            {result.freelance > 0 && !asking && (!result.simpleOk || result.year !== RATE_NOTICE.year || !book.answers.freelanceCode || book.answers.bigFreelance === null) &&
              <p className="hero-note">{!result.simpleOk ? "작년이나 올해 수입이 많아 기준경비율로 셈했어요. 장부로 신고하면 쓴 돈을 다 뺄 수 있어요."
                : !book.answers.freelanceCode || book.answers.bigFreelance === null ? "하는 일과 작년 수입을 답하면 인정받는 비용이 정해져요."
                : `${result.year}년 경비율은 아직 나오지 않아 ${RATE_NOTICE.year}년 비율로 어림했어요.`} <Link className="text-link" to="/settings#freelanceCode">하는 일 보기</Link>{!result.simpleOk && <> <Link className="text-link" to="/settings#freelanceCosts">{book.answers.freelanceCosts == null ? "임차료·인건비 적기" : "임차료·인건비 고치기"}</Link></>}</p>}
            {(multipleJobs || (mixed && !result.paidGuess)) && <p className="hero-note">
              {multipleJobs && "전 직장 급여를 두 번 더하지 않았는지 확인하세요. "}
              {mixed && !result.paidGuess && "급여에서 이미 낸 세금은 연말정산 결정세액을 써요. "}
              <Link className="text-link" to="/files">급여 자료 확인</Link>{" "}
              {multipleJobs && <Link className="text-link" to="/settings#company">회사 이름 확인</Link>}
            </p>}
            <details className="breakdown">
              <summary>소득세 계산 내역</summary>
              <dl className="facts">
                <div><dt>총급여</dt><dd>{won(result.gross)}</dd></div>
                {result.freelance > 0 && <div><dt>프리랜서 수입</dt><dd>{won(result.freelance)}</dd></div>}
                {result.other.joined && <div><dt>강연료·원고료</dt><dd>{won(result.other.gross)}</dd></div>}
                <div><dt>근로소득공제·경비 차감 후 소득</dt><dd>{won(result.income)}</dd></div>
                <div><dt>소득공제</dt><dd>{won(result.deductions.total)}</dd></div>
                <div><dt>세율을 적용할 소득 <small>과세표준</small></dt><dd>{won(result.base)}</dd></div>
                <div><dt>세율로 계산한 세금 <small>산출세액</small></dt><dd>{won(result.tax)}</dd></div>
                {result.gross > 0 && <div><dt>그중 근로소득분 (소득세법 §61)</dt><dd>{won(result.wageTax)}</dd></div>}
                <div><dt>세액감면</dt><dd>{won(result.reduction)}</dd></div>
                <div><dt>세액공제</dt><dd>{won(result.credits.total)}</dd></div>
                <div><dt>최종 소득세 <small>결정세액</small></dt><dd>{won(result.finalTax)}</dd></div>
                {result.penalty > 0 && <div><dt>장부를 쓰지 않은 가산세</dt><dd>{won(result.penalty)}</dd></div>}
                <div><dt>이미 낸 소득세 <small>기납부 세액</small></dt><dd>{won(result.withheld)}</dd></div>
              </dl>
              <p className="note">이미 낸 소득세가 최종 소득세보다 많으면 차액을 돌려받고, 적으면 더 내요.</p>
              {result.credits.efile > 0 && <Link className="text-link" to="/settings">직접 전자신고 공제 {won(result.credits.efile)} 적용 중 · 변경</Link>}
            </details>
          </>
        ) : (
          <><h1 className="hero-wait">{result.freelanceNetHeld ? <>뗀 비율을 알아야<br />세금을 예상할 수 있어요</> : <>소득 자료가 있어야<br />세금을 예상할 수 있어요</>}</h1>
            {result.freelanceNetHeld && <ReviewLinks reasons={result.reviewReasons} />}<ReviewNotice /><IncomeCorrection /></>
        )}
        <Link to="/forms" className={clsx("button big wide", (!result.ready || pending || questions.length > 0) && "weak")}>{file && result.ready && !filed ? "신고 파일 만들기" : "신고서 보기"}</Link>
        {canMark && <button type="button" className="text-link filed" onClick={() => mark(true)}>{news ? "다시 신고했어요" : "신고했어요"}</button>}
      </section>
      <Questions key={`questions-${book.year}`} asks={asks} title="남은 질문" />
      <HomeUploads key={book.year} />
      {!family && <FamilyAnswers key={`family-${book.year}`} />}
      </div>
      <div className="col">
      {open.length > 0 && result.ready && (
        <SavingGroups savings={open} />
      )}
      {done.length > 0 && result.ready && (
        <section className="card">
          <h2>계산에 넣은 공제</h2>
          <SavingList savings={done} />
        </section>
      )}
      <Backing reasons={result.reviewReasons}><ReviewLinks reasons={result.reviewReasons} /></Backing>
      </div>
    </div>
  );
}
