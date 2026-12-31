import { useEffect, useState } from "react";
import { suggestIndustry } from "../lib/industry";

type Names = typeof import("../lib/industry-names");
let loaded: Names | null = null;

const tidy = (text: string) => text.replace(/^[\d\s-]+$/, digits => digits.replace(/\D/g, "")).trim();

/** 업종 이름표는 업종을 고르는 화면에서만 받는다. */
function useNames() {
  const [names, setNames] = useState(loaded);
  useEffect(() => { if (!names) void import("../lib/industry-names").then(found => setNames(loaded = found)); }, []);
  return names;
}

/** 적은 이름이나 등록증의 업태·종목에 맞는 업종코드를 누르게 한다. */
export function IndustryChoices({ typed, bizType, bizItem, onPick }: { typed: string; bizType: string; bizItem: string; onPick: (code: string) => void }) {
  const names = useNames();
  const code = tidy(typed), word = /\D/.test(code) ? code : "";
  const known = /^\d{6}$/.test(code) ? names?.INDUSTRIES.find(row => row.code === code) : undefined;
  const rows = word ? names?.searchIndustry(word) ?? [] : suggestIndustry(bizType, bizItem, names?.matchIndustry);
  const note = known ? `${known.group} · ${known.name}`
    : /^\d{6}$/.test(code) && names ? "국세청 업종표에 없는 코드예요. 홈택스의 사업자등록 정보와 견줘 주세요."
    : code && !word && code.length !== 6 ? "업종코드는 숫자 6자리예요."
    : word && names && word.length > 1 && !rows.length ? "맞는 업종이 없어요. 더 짧은 말로 찾아 보세요."
    : `${rows.length ? "등록한 업종과 같은 것을 고르세요. " : "'커피'처럼 업종 이름을 적어도 찾아요. "}등록한 코드는 홈택스에 로그인해 사업자등록 정보에서 볼 수 있어요.`;
  return <div className="industry-codes">
    {!known && rows.length > 0 && <div className="chips wrap" role="group" aria-label="업종코드 고르기">{rows.map(row =>
      <button key={row.code} type="button" className="chip" onPointerDown={event => event.preventDefault()} onClick={() => onPick(row.code)}>{row.name} {row.code}</button>)}</div>}
    <p className="note" role="status">{note}</p>
  </div>;
}

/** 설정의 업종코드 칸. 여섯 자리가 되거나 비웠을 때만 저장한다. */
export function IndustryField({ value, bizType, bizItem, onSave }: { value: string; bizType: string; bizItem: string; onSave: (code: string) => unknown }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const save = (next: string) => { const code = tidy(next); if (code !== value && (!code || /^\d{6}$/.test(code))) void onSave(code); };
  return <div className="industry-field">
    <label id="industryCode" className="field wide">
      <span>업종코드</span>
      <input value={text} placeholder="숫자 6자리나 업종 이름" autoComplete="off" onChange={event => setText(event.target.value)}
        onBlur={() => save(text)} onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} />
    </label>
    <IndustryChoices typed={text} bizType={bizType} bizItem={bizItem} onPick={code => { setText(code); save(code); }} />
  </div>;
}
