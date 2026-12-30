import { useMemo } from "react";
import { ArrowRight, ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import { buildQuestions, buildSavings, calculateIncome, calculateVat, daysUntil, incomeDue, periodRange, vatDue } from "@taxflow/tax-core";
import { useBox } from "../lib/box";
import { about, comma, day, dday, halfLabel } from "../lib/format";
import { Rolling } from "../ui/base";
import { Materials } from "../ui/materials";
import { Deadline } from "../ui/deadline";
import { type Ask, Questions } from "../ui/questions";
import { ReviewNotice, UploadButton, UploadHero, UploadReportCard } from "../ui/upload";

const ENTRY_ANSWER: Record<string, object> = {
  business: { use: "business" },
  personal: { use: "personal" },
  entertain: { use: "business", account: "entertain" },
  welfare: { use: "business", account: "welfare" },
};

export function BusinessHome() {
  const { box, act } = useBox();
  const { business: book, today } = box;
  const view = useMemo(() => ({
    vat: calculateVat(book), income: calculateIncome(book), questions: buildQuestions(book),
    savings: buildSavings(book, today).filter((saving) => saving.state !== "done" && saving.id !== "review").slice(0, 3),
  }), [book, today]);

  if (!book.docs.length && !book.entries.length) {
    return (
      <div className="page empty">
        <UploadReportCard />
        <UploadHero title="영수증을 찍거나 고르세요" hint="비용 영수증, 카드 내역, 세금계산서, 사업자등록증까지 한꺼번에 올려도 돼요" />
        <Materials />
        <p className="empty-help">
          사진·PDF·엑셀을 읽어서 분류하고, 세금을 계산하고, 국세청 신고서 양식을 채워요.{" "}
          <button type="button" className="text-link" onClick={() => void act("POST", "/api/demo", { mode: "business" })}>예시 먼저 보기</button>
        </p>
      </div>
    );
  }

  const { vat, income, questions, savings } = view;
  const checks = [...new Set([...vat.review, ...income.gifts.review])];
  const general = book.profile.taxpayer === "general";
  const range = periodRange(book.period);
  const { end } = range;
  const start = book.profile.openDate > range.start && book.profile.openDate <= end ? book.profile.openDate : range.start;
  const pending = book.entries.some(e => e.check && (e.dateMissing || (e.date >= range.start && e.date <= end)));
  const incomePending = book.entries.some(e => e.check && (e.dateMissing || e.date.startsWith(`${income.year}-`)));
  const due = vatDue(book.period);
  const owed = vat.payable;
  const asks: Ask[] = questions.map((question) => ({
    id: question.id, title: question.title, detail: question.detail, type: "choice", options: question.options,
    answer: (value) => question.kind === "entry"
      ? act("PATCH", `/api/entries/${question.entryId}`, ENTRY_ANSWER[value]!)
      : act("PATCH", "/api/answers", { [question.answerKey!]: value === "true" ? true : value === "false" ? false : value }),
  }));
  return (
    <div className="page">
      <UploadReportCard />
      {general ? (
        <section className="hero">
          <p>{book.period.year}년 {halfLabel(book.period.half)} 부가세 <span>{day(start)}~{day(end)}</span></p>
          <h1><small>{pending && "확인 전 거래 제외 · "}{owed >= 0 ? "예상 납부액" : "예상 환급액"}</small><b><Rolling value={Math.abs(owed)} /></b>원</h1>
          <ReviewNotice />
          <p className="hero-due"><Deadline date={due} kind="vat" /> 신고 · <strong>{dday(daysUntil(due, today))}</strong></p>
          {vat.lines["9"]!.count === 0 && <p className="hero-note">아직 판 돈 자료가 없어요. 카드 매출이나 세금계산서를 올리면 낼 세금이 정확해져요.</p>}
        </section>
      ) : <section className="hero">
        <p>{income.year}년 종합소득세</p>
        <h1><small>{incomePending && "확인 전 거래 제외 · "}{income.payable >= 0 ? "예상 납부액" : "예상 환급액"}</small>{about(Math.abs(income.payable))}</h1>
        <ReviewNotice />
        <p className="hero-due"><Deadline date={incomeDue(income.year)} kind="income" /> 신고</p>
      </section>}
      <Materials />
      {checks.length > 0 && <details className="more"><summary>검토 필요 · 추정 근거 {checks.length}건</summary>
        <ul className="notes">{checks.map(reason => <li key={reason}>{reason}</li>)}</ul>
        <Link className="text-link" to="/files">거래·증빙 확인</Link></details>}
      <UploadButton />
      <Questions asks={asks} title="확인할 것" />

      <dl className="facts">
        {general && <div><dt>판 돈에 붙은 부가세</dt><dd>{comma(vat.outputVat)}원</dd></div>}
        {vat.gifts.count > 0 && <div><dt>그중 재고 사용·증여 매출세액</dt><dd>{comma(vat.gifts.vat)}원</dd></div>}
        {general && <div><dt>산 돈에서 돌려받는 부가세</dt><dd>{comma(vat.inputVat)}원</dd></div>}
        {general && <div><dt>전자신고 공제 <Link className="text-link" to="/settings">{vat.filingDate} 기준</Link></dt><dd>{comma(vat.lines["19"]!.vat)}원</dd></div>}
        {general && <div><dt>카드 매출 공제</dt><dd>{comma(vat.lines["20"]!.vat)}원</dd></div>}
        {general && <div><dt>미리 고지된 부가세 <small>예정고지 세액</small></dt><dd>{comma(vat.lines["24"]!.vat)}원</dd></div>}
        {general && <div><dt>{income.year}년 소득세 예상{incomePending && " (확인 전 거래 제외)"}</dt><dd>{income.payable >= 0 ? "" : "환급 "}{about(Math.abs(income.payable))}</dd></div>}
        {income.gifts.revenue > 0 && <div><dt>재고 사용·증여 총수입 산입</dt><dd>{comma(income.gifts.revenue)}원</dd></div>}
        {general && <div><dt>소득세 신고</dt><dd><Deadline date={incomeDue(income.year)} kind="income" /></dd></div>}
      </dl>

      {savings.length > 0 && (
        <section className="block">
          <h2>세금 더 줄이기</h2>
          <ul className="link-rows">
            {savings.map((saving) => (
              <li key={saving.id}>
                <Link to={`/savings?open=${encodeURIComponent(saving.id)}`}>
                  <span>{saving.title}</span>
                  <b>{saving.amount ? about(saving.amount) : "조건 확인"}</b>
                  <ChevronRight size={20} aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      <Link to="/forms" className="button big quiet">채워진 신고서 보기 <ArrowRight size={20} aria-hidden /></Link>
    </div>
  );
}
