import { useMemo } from "react";
import { ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";
import { calculatePersonal, daysUntil, incomeDue, personalQuestions, personalSavings } from "@taxflow/tax-core";
import { useBox } from "../lib/box";
import { day, dday, won } from "../lib/format";
import { Rolling } from "../ui/base";
import { type Ask, Questions } from "../ui/questions";
import { SavingList } from "../ui/savings";
import { UploadButton, UploadHero, UploadReportCard } from "../ui/upload";

export function PersonalHome() {
  const { box, act } = useBox();
  const { personal: book, today } = box;
  const { result, questions, savings } = useMemo(() => ({
    result: calculatePersonal(book), questions: personalQuestions(book), savings: personalSavings(book, today),
  }), [book, today]);

  if (book.docs.length === 0 && !result.ready) {
    return (
      <div className="page empty">
        <UploadReportCard />
        <UploadHero title="자료를 올리면 환급액이 나와요" hint="홈택스 간소화 PDF, 급여명세서, 원천징수영수증, 병원·안경 영수증" />
        <Questions asks={questions.filter((item) => item.key === "job" || item.key === "gross").map((item) => toAsk(item))} title="자료가 없어도 돼요" />
        <p className="empty-help">
          홈택스 → 편리한 연말정산 → 간소화 자료에서 PDF로 내려받을 수 있어요.{" "}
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
        return act("PATCH", "/api/personal", { answers: { [question.key]: typed } });
      },
    };
  }

  const open = savings.filter((saving) => saving.state !== "done");
  const done = savings.filter((saving) => saving.state === "done");
  const may = result.filing === "income_tax";
  const back = result.refund >= 0;
  return (
    <div className="page">
      <UploadReportCard />
      <section className="hero">
        <p>{result.year}년 {may ? "종합소득세" : "연말정산"}</p>
        {result.ready ? (
          <>
            <h1><small>{back ? "돌려받을 돈" : "더 낼 돈"}</small><b><Rolling value={Math.abs(result.refund)} /></b>원</h1>
            <p className="hero-due">
              {may ? <>{day(incomeDue(result.year))}까지 신고 · <strong>{dday(daysUntil(incomeDue(result.year), today))}</strong></> : "내년 1~2월 회사에 내면 돼요"}
              {" · "}지방소득세 {won(Math.floor(Math.abs(result.refund) / 10))} 별도
            </p>
          </>
        ) : (
          <h1 className="hero-wait">급여 자료를 올리면<br />환급액이 나와요</h1>
        )}
      </section>
      <UploadButton />
      <Questions asks={questions.map(toAsk)} title="답할 것" />
      {open.length > 0 && result.ready && (
        <section className="block">
          <h2>더 돌려받는 방법</h2>
          <SavingList savings={open} />
        </section>
      )}
      {done.length > 0 && result.ready && (
        <section className="block">
          <h2>이미 받은 공제</h2>
          <SavingList savings={done} />
        </section>
      )}
      <Link to="/forms" className="button big quiet">채워진 신고서 보기 <ArrowRight size={20} aria-hidden /></Link>
    </div>
  );
}
