import { useState } from "react";
import { childCutoff, CREDIT_ENDED, familyHint, personalQuestions, type PersonalBook } from "@taxflow/tax-core";
import { useBox } from "../lib/box";

// personalQuestions는 미응답만 주므로 이전 장부와 수정 화면에서도 같은 연도의 전체 묶음을 구한다.
function family(book: PersonalBook) {
  const cutoff = childCutoff(book.year);
  const labels: Record<string, string> = {
    spouse: "소득이 적은 배우자", olderChildren: `자녀 · ${cutoff}년까지 출생`,
    youngerChildren: `자녀 · ${cutoff + 1}년부터 출생`, parents: "소득이 적은 60세 이상 부모님",
    siblings: "함께 사는 형제자매 · 20세 이하나 60세 이상", elder: "나·배우자·형제자매 중 70세 이상", disabled: "나와 가족 중 장애인 · 중증환자",
    woman: "배우자가 있는 여성 · 가족을 부양하는 여성 세대주",
    married: `${book.year}년 혼인신고 · 첫 공제`,
  };
  const answers = { ...book.answers, spouse: null, olderChildren: null, youngerChildren: null, parents: null, married: null, siblings: null, elder: null, disabled: null, woman: null };
  return personalQuestions({ ...book, answers }).filter(q => q.group === "family")
    .map(q => ({ ...q, label: labels[q.key] ?? q.title }));
}

export function FamilyAnswers() {
  const { box: { personal } } = useBox();
  const [edit, setEdit] = useState(false);
  const summary = family(personal).flatMap(({ key, label }) => {
    const value = personal.answers[key];
    return value ? [value === true ? label : `${label} ${value}명`] : [];
  });
  return edit ? <section className="card question"><FamilyCard close={() => setEdit(false)} /></section> :
    <button type="button" className="card family-summary" onClick={() => setEdit(true)}>
      <span><b>가족 공제</b> · {summary.join(", ") || "해당 없음"}</span><strong>바꾸기</strong>
    </button>;
}

/** 카드를 보는 동안 간소화 자료가 들어오면 새로 채운다. */
export function FamilyCard(props: { close?: () => void }) {
  return <FamilyFields key={JSON.stringify(familyHint(useBox().box.personal))} {...props} />;
}

function FamilyFields({ close }: { close?: () => void }) {
  const { box: { personal }, act } = useBox();
  const fields = family(personal);
  // 아직 답하지 않았을 때만 간소화 자료의 가족으로 채워 둔다.
  const hint: Record<string, number | undefined> = fields.every(q => personal.answers[q.key] == null) ? familyHint(personal) : {};
  const [values, setValues] = useState(() => Object.fromEntries(fields.map(q => [q.key, personal.answers[q.key] ?? hint[q.key] ?? q.none])));
  const [busy, setBusy] = useState(false);
  const save = async (none: boolean) => {
    const answers: Partial<PersonalBook["answers"]> = none ? Object.fromEntries(fields.map(q => [q.key, q.none])) : { ...values };
    // 인원 변경으로 더 이상 맞지 않는 추가 공제를 남기지 않는다.
    if (!answers.youngerChildren && personal.answers.newborn !== null) answers.newborn = null;
    if (answers.parents != null && (personal.answers.seniors ?? 0) > answers.parents) answers.seniors = null;
    if (personal.answers.single != null && (answers.spouse || !((answers.olderChildren ?? 0) + (answers.youngerChildren ?? 0)))) answers.single = null;
    setBusy(true);
    if (await act("PATCH", "/api/personal", { answers })) close?.();
    setBusy(false);
  };
  return <div className="question-main">
    <div className="family-head">
      <h2 id={close ? undefined : "question-title"} tabIndex={-1}>가족 공제</h2>
      <button type="button" className="button quiet" disabled={busy} onClick={() => void save(true)}>해당 없음</button>
    </div>
    {Object.keys(hint).length > 0 && <p>간소화 자료에 나온 가족을 채워 뒀어요. 소득이 있는 가족은 빼 주세요.</p>}
    <fieldset className="family" disabled={busy}>
      {fields.map(({ key, label, type }) => type === "count" ?
        <label className="field" key={key}>{label}
          <select aria-label={label} value={Number(values[key])} onChange={e => setValues({ ...values, [key]: Number(e.target.value) })}>
            {Array.from({ length: 21 }, (_, n) => <option value={n} key={n}>{n}명</option>)}
          </select>
        </label> :
        <button key={key} type="button" className="button choice" aria-pressed={!!values[key]} onClick={() => setValues({ ...values, [key]: !values[key] })}>
          {label}<span className="switch" aria-hidden />
        </button>)}
      {personal.year >= 2027 && <p className="note">{CREDIT_ENDED}</p>}
      <details className="more"><summary>공제 대상 확인</summary>
        {fields.map(q => <p key={q.key}><b>{q.label}</b> · {q.detail}</p>)}
      </details>
      {Object.values(values).some(Boolean) && <button type="button" className="button" onClick={() => void save(false)}>선택 저장</button>}
      {close && <button type="button" className="later" onClick={close}>취소</button>}
    </fieldset>
  </div>;
}
