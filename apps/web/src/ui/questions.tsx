import { josa } from "@taxflow/tax-core";
import { type ReactNode, useState } from "react";
import { CountButtons, MoneyForm } from "./base";

export interface Ask {
  id: string;
  title: string;
  detail: string;
  type: "choice" | "count" | "money";
  options?: { label: string; value: string }[];
  answer: (value: string | number) => Promise<boolean>;
}

/** 되돌리기 알림에 쓸 말. 무엇으로 답했는지 그대로 보여 준다. */
export const said = (options: Ask["options"], value: string | number) => {
  const label = options?.find(option => option.value === String(value))?.label ?? String(value);
  return `‘${label}’${josa(label, "으로")} 답했어요`;
};

const FIRST = 6;
/** 고를 것이 많으면 자주 쓰는 것부터 보여 준다. */
function Choices({ options, onPick }: { options: { label: string; value: string }[]; onPick: (value: string) => void }) {
  const [all, setAll] = useState(options.length <= FIRST + 2);
  const shown = all ? options : options.slice(0, FIRST);
  return <>
    <div className={options.length > 4 ? "choices many" : "choices"}>
      {shown.map((option) => (
        <button key={option.value} type="button" className="button choice" onClick={() => onPick(option.value)}>{option.label}</button>
      ))}
    </div>
    {!all && <button type="button" className="button quiet wide" onClick={() => setAll(true)}>{options.length - FIRST}개 더 보기</button>}
  </>;
}

/** 질문은 한 번에 하나만 보인다. 누르면 바로 다음 질문이 나온다. */
export function Questions({ asks, title }: { asks: (Ask | { id: string; card: ReactNode })[]; title: string }) {
  const [later, setLater] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const open = asks.filter((ask) => !later.includes(ask.id));
  const ask = open[0];
  if (asks.length === 0) return null;
  if (!ask) {
    return (
      <section className="card question rest" id="questions">
        <p>미룬 질문 {asks.length}개</p>
        <button type="button" className="button quiet" onClick={() => setLater([])}>다시 보기</button>
      </section>
    );
  }
  const reply = async (value: string | number) => {
    setBusy(true);
    if ("answer" in ask) await ask.answer(value);
    setBusy(false);
  };
  return (
    <section className="card question" id="questions" aria-labelledby="question-title">
      <p className="question-count"><span className="badge">{title} {asks.length}</span></p>
      {"card" in ask ? ask.card : <div key={ask.id} className="question-main">
        <h2 id="question-title" tabIndex={-1}>{ask.title}</h2>
        <p>{ask.detail}</p>
        <fieldset disabled={busy}>
          {ask.type === "choice" && <Choices options={ask.options!} onPick={(value) => void reply(value)} />}
          {ask.type === "count" && <CountButtons label={ask.title} onPick={(value) => void reply(value)} />}
          {ask.type === "money" && <MoneyForm label={ask.title} button="확인" none="없어요" onSave={reply} />}
        </fieldset>
      </div>}
      <button type="button" className="later" onClick={() => setLater((ids) => [...ids, ask.id])}>나중에 답하기</button>
    </section>
  );
}
