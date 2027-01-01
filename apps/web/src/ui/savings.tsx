import { useEffect, useRef, useState } from "react";
import { ChevronDown, ExternalLink } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { type CHORES, type DeductCategory, type Saving, DEDUCT_LABEL, isChore, lawLines, splitWords } from "@taxflow/tax-core";
import { type Box, call, useBox } from "../lib/box";
import { about, won } from "../lib/format";
import { useUpload } from "../lib/upload";
import { Deadline, Left } from "./deadline";
import { savingLook, Tile } from "./tile";
import { CountButtons, MoneyForm, Sheet } from "./base";

interface Article { law: string; article: string; heading: string; text: string; effective: string; url: string }

export function articleTitle(law: string, article: string, heading = "") {
  const title = heading.startsWith(article) ? heading : `${article} ${heading}`.trim();
  return `${law} ${title}`;
}

/** 찾은 말을 칠해서 보여 준다. */
export function Marked({ text, words }: { text: string; words: string[] }) {
  return <>{splitWords(text, words).map((part, index) => index % 2 ? <mark key={index}>{part}</mark> : part)}</>;
}

export function ArticleSheet({ law, article, words = [], onClose }: { law: string; article: string; words?: string[]; onClose: () => void }) {
  const body = useRef<HTMLElement>(null);
  const [found, setFound] = useState<Article | null>(null);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    call<Article>("GET", `/api/article?${new URLSearchParams({ law, article })}`).then(setFound, (error: Error) => setProblem(error.message));
  }, [law, article]);
  // 긴 조문은 찾은 말이 있는 줄부터 보여 준다.
  useEffect(() => {
    const word = body.current?.querySelector("mark");
    if (word && word.getBoundingClientRect().bottom > window.innerHeight - 48) word.scrollIntoView({ block: "center" });
  }, [found]);
  return (
    <Sheet title={articleTitle(law, article, found?.heading)} onClose={onClose}>
      {problem && <p className="note">{problem}</p>}
      {found && (
        <article className="law-text" ref={body}>
          {lawLines(found.text).map((line, index) => <p key={index} data-level={line.level}><Marked text={line.text} words={words} /></p>)}
          <p className="note">{found.effective} 시행 · 고친 날짜와 표는 아래에서 볼 수 있어요.</p>
          <a className="button quiet" href={found.url} target="_blank" rel="noreferrer">국가법령정보센터에서 보기 <ExternalLink size={16} aria-hidden /></a>
        </article>
      )}
    </Sheet>
  );
}

const ANSWER_LABEL: Record<string, string> = {
  yellowUmbrella: "올해 낸 노란우산", pensionSavings: "올해 넣은 연금저축", healthInsurance: "올해 낸 건강보험료",
  nationalPension: "올해 낸 국민연금", dependents: "부양가족 수", children: "자녀 수",
  carriedLoss: "아직 빼지 않은 지난 손실",
};

function ActionArea({ saving, box }: { saving: Saving; box: Box }) {
  const { act } = useBox();
  const { pick } = useUpload();
  const navigate = useNavigate();
  const { action } = saving;
  if (action.type === "upload") return <button type="button" className="button" onClick={pick}>자료 올리기</button>;
  if (action.type === "review") return <button type="button" className="button" onClick={() => navigate("/#questions")}>남은 질문에 답하기</button>;
  if (action.type === "entries") return <button type="button" className="button" onClick={() => navigate(`/files?show=${action.filter}`)}>해당 거래 보기</button>;
  if (action.type !== "answer") return null;

  if (action.key === "extra") return <button type="button" className="button" onClick={() => navigate("/settings#elder")}>해당하는 것 고르기</button>;
  if (action.key === "faithful") return <button type="button" className="button" onClick={() => navigate("/settings#faithful")}>조건 맞는지 고르기</button>;
  if (action.key.startsWith("relief:")) {
    const applied = saving.state === "done";
    return <button type="button" className={applied ? "button quiet" : "button"} onClick={() => void act("PATCH", "/api/answers", { relief: applied ? null : action.key.slice(7) }, applied ? "신고서에서 뺐어요" : "신고서에 넣었어요")}>{applied ? "신고서에서 빼기" : "신고서에 넣기"}</button>;
  }
  if (action.key === "payTax") {
    const half = box.business.profile.payTax === "half";
    return <button type="button" className="button quiet" onClick={() => void act("PATCH", "/api/profile", { payTax: half ? "month" : "half" }, half ? "매달 알려 드려요" : "1월과 7월에만 알려 드려요")}>{half ? "매달 내요" : "승인받아 반년에 한 번 내요"}</button>;
  }
  if (action.key === "industryCode") return <button type="button" className="button" onClick={() => navigate("/settings#industryCode")}>업종코드 고르기</button>;
  if (action.key === "simpleRate" || action.key === "standardRate") {
    const applied = saving.state === "done";
    return <button type="button" className={applied ? "button quiet" : "button"} onClick={() => void act("PATCH", "/api/answers", { [action.key]: !applied }, applied ? "장부로 신고하는 금액으로 바꿨어요" : action.key === "simpleRate" ? "단순경비율로 바꿨어요" : "기준경비율로 바꿨어요")}>{applied ? "장부로 신고하기" : "이 방법으로 바꾸기"}</button>;
  }
  if (action.key === "life") return <button type="button" className="button" onClick={() => navigate("/settings#newborn")}>해당하는 것 고르기</button>;
  if (action.key.startsWith("item:")) {
    const category = action.key.slice(5) as DeductCategory;
    const now = box.personal.items.find((item) => item.source === "manual" && item.date.startsWith(String(box.personal.year)) && item.category === category)?.amount;
    return (
      <div className="action-form">
        <span>{box.personal.year}년 {DEDUCT_LABEL[category]} 합계</span>
        <MoneyForm label={`${box.personal.year}년 ${DEDUCT_LABEL[category]} 합계`} value={now} onSave={(amount) => act("POST", "/api/items", { category, amount }, "계산에 넣었어요")} />
      </div>
    );
  }
  if (action.key === "smallCompany") {
    const pick = (value: string) => void act("PATCH", "/api/personal", { answers: { smallCompany: value } }, "계산에 넣었어요");
    return (
      <div className="choices">
        <button type="button" className="button choice" onClick={() => pick("youth")}>34세 이하에 입사</button>
        <button type="button" className="button choice" onClick={() => pick("other")}>60세 이상·장애인·경력단절</button>
        <button type="button" className="button choice" onClick={() => pick("no")}>해당 없어요</button>
      </div>
    );
  }
  if (action.key === "parents") {
    return <CountButtons label="60세 이상 부모님" value={box.personal.answers.parents} onPick={(parents) => void act("PATCH", "/api/personal", { answers: { parents } }, "계산에 넣었어요")} />;
  }
  if (action.key === "otherJoin") return <button type="button" className="button" onClick={() => void act("PATCH", "/api/personal", { answers: { otherJoin: true } }, "5월 신고에 합쳤어요")}>합쳐 신고하기</button>;
  if (action.key === "spouseGross") return (
    <div className="action-form">
      <span>배우자의 {box.personal.year}년 세전 연봉</span>
      <MoneyForm label="배우자의 세전 연봉" value={box.personal.answers.spouseGross} onSave={(spouseGross) => act("PATCH", "/api/personal", { answers: { spouseGross } }, "두 사람 세금을 견줬어요")} />
    </div>
  );
  const key = action.key as keyof Box["business"]["answers"];
  if (key === "children" || key === "dependents") {
    return <CountButtons label={ANSWER_LABEL[key]!} value={box.business.answers[key]} onPick={(value) => void act("PATCH", "/api/answers", { [key]: value }, "계산에 넣었어요")} />;
  }
  return (
    <div className="action-form">
      <span>{ANSWER_LABEL[key]}</span>
      <MoneyForm label={ANSWER_LABEL[key] ?? "금액"} value={box.business.answers[key] as number | null} onSave={(value) => act("PATCH", "/api/answers", { [key]: value }, "계산에 넣었어요")} />
    </div>
  );
}

const NEXT = { answer: "금액을 적으면 계산돼요", upload: "자료를 올리면 계산돼요", entries: "거래를 확인해 주세요", review: "답하면 계산돼요", guide: "자세히 보기" };

/** 줄어드는 세금과 남은 날. 금액을 아직 모르면 무엇을 하면 되는지 적는다. */
export function savingHint(saving: Saving, today: string) {
  const { action, amount, deadline, state } = saving;
  const left = deadline && state !== "done" ? Math.round((Date.parse(deadline) - Date.parse(today)) / 86_400_000) : null;
  const count = action.type === "answer" && ["children", "dependents", "parents", "extra"].includes(action.key);
  return <span className="saving-hint">
    {amount ? <b>{state === "done" ? won(amount) : about(amount)}</b> : <span>{saving.hint ?? (count ? "인원을 고르면 계산돼요" : action.type === "answer" && action.key === "life" ? "해당하는 것을 고르면 계산돼요" : NEXT[action.type])}</span>}
    {left !== null && left >= 0 && left <= 31 && <Left date={deadline!} today={today} />}
  </span>;
}

/** 바로 할 수 있는 일과, 조건부터 맞춰 봐야 하는 일을 나눈다. */
export function SavingGroups({ savings, openFirst }: { savings: Saving[]; openFirst?: string }) {
  const groups = [
    { title: "기한이 있는 일", list: savings.filter(isChore) },
    { title: "지금 줄일 수 있는 세금", list: savings.filter(saving => saving.state === "todo" && !isChore(saving)) },
    { title: "조건이 맞으면 줄어드는 세금", list: savings.filter(saving => saving.state === "check") },
  ];
  return <>{groups.filter(({ list }) => list.length).map(({ title, list }) => <section className="card" key={title}>
    <h2>{title}</h2>
    <SavingList savings={list} openFirst={list.some(saving => saving.id === openFirst) ? openFirst : undefined} />
  </section>)}</>;
}

export function SavingList({ savings, openFirst }: { savings: Saving[]; openFirst?: string }) {
  const { act, box } = useBox();
  const [open, setOpen] = useState<string | null>(openFirst ?? null);
  const [law, setLaw] = useState<{ law: string; article: string } | null>(null);
  return (
    <>
      <ul className="savings">
        {savings.map((saving) => {
          const shown = open === saving.id;
          return (
            <li key={saving.id} className={shown ? "saving open" : "saving"} id={saving.id}>
              <button type="button" className="saving-head" aria-expanded={shown} onClick={() => setOpen(shown ? null : saving.id)}>
                <Tile look={savingLook(saving)} />
                <span className="saving-title">{saving.title}{savingHint(saving, box.today)}</span>
                <ChevronDown size={20} aria-hidden />
              </button>
              {shown && (
                <div className="saving-body">
                  <p>{saving.why}</p>
                  {saving.steps.length === 1 ? <p>{saving.steps[0]}</p> : saving.steps.length > 0 && <ol>{saving.steps.map((step) => <li key={step}>{step}</li>)}</ol>}
                  {isChore(saving) && <Deadline date={saving.deadline!} kind={saving.id as typeof CHORES[number]} />}
                  {isChore(saving) && <button type="button" className="button" onClick={() => void act("PATCH", "/api/filed", { id: saving.id, done: true }, { undo: "마친 것으로 적었어요" })}>마쳤어요</button>}
                  <ActionArea saving={saving} box={box} />
                  {saving.basis.length > 0 && (
                    <p className="basis">
                      근거{" "}
                      {saving.basis.map((item) => (
                        <button key={`${item.law}${item.article}`} type="button" className="text-link" onClick={() => setLaw(item)}>{item.law} {item.article}</button>
                      ))}
                    </p>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {law && <ArticleSheet {...law} onClose={() => setLaw(null)} />}
    </>
  );
}
