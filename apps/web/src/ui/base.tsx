import { type FormEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { comma, toNumber } from "../lib/format";

/** 가운데(휴대폰에서는 아래)에 뜨는 창. <dialog>라서 초점·Esc 처리는 브라우저가 해 준다. */
export function Sheet({ title, onClose, children, focus, remaining }: { title: string; onClose: () => void; children: ReactNode; focus?: string; remaining?: number }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    const field = focus && dialog.querySelector<HTMLElement>(focus);
    if (field) {
      field.focus({ preventScroll: true });
      if (field instanceof HTMLInputElement && field.type === "text") field.select();
      if (field.getBoundingClientRect().bottom > window.innerHeight - 48) field.scrollIntoView({ block: "center" });
    }
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref} className="sheet" aria-labelledby={id}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onMouseDown={(event) => { if (event.target === ref.current) onClose(); }}
    >
      <div className="sheet-body">
        <header className="sheet-head">
          <h2 id={id}>{title}</h2>
          {remaining !== undefined && <strong role="status">{remaining}건 남음</strong>}
          <button type="button" className="icon-button" onClick={onClose} aria-label="닫기"><X size={22} /></button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

/** 입력 중에도 쉼표를 표시하고, 가운데 숫자를 고칠 때 커서의 오른쪽 자릿수를 유지한다. */
export function WonInput({ name, value, signed, zero, onValue }: {
  name: string; value?: number; signed?: boolean; zero?: boolean; onValue?: (value: number) => void;
}) {
  return <input name={name} inputMode="numeric" required defaultValue={value == null ? "" : comma(value)} autoComplete="off"
    onInput={e => {
      const input = e.currentTarget;
      const raw = input.value.replaceAll(",", "");
      const valid = (signed ? /^-?\d+$/ : /^\d+$/).test(raw) && Math.abs(Number(raw)) <= 1e12 && (zero || Number(raw) !== 0);
      input.setCustomValidity(!input.value || valid ? "" : "원 단위 금액을 확인해 주세요.");
      if (!valid) return;
      const right = input.value.slice(input.selectionStart ?? input.value.length).replaceAll(",", "").length;
      input.value = comma(Number(raw));
      let pos = input.value.length;
      for (let n = right; n > 0 && pos; ) if (input.value[--pos] !== ",") n--;
      input.setSelectionRange(pos, pos);
      onValue?.(Number(raw));
    }} />;
}

interface SegmentedProps<T extends string> {
  label: string;
  value: T | null;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}
export function Segmented<T extends string>({ label, value, options, onChange }: SegmentedProps<T>) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button key={option.value} type="button" aria-pressed={option.value === value} onClick={() => { if (option.value !== value) onChange(option.value); }}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** 금액을 적고 Enter나 버튼으로 저장한다. */
export function MoneyForm({ label, value, button = "저장", onSave, none }: {
  label: string;
  value?: number | null;
  button?: string;
  onSave: (value: number) => unknown;
  /** 없으면 0으로 답하는 버튼 */
  none?: string;
}) {
  const [text, setText] = useState(value ? comma(value) : "");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (text) void onSave(toNumber(text));
  };
  return (
    <form className="inline-form" onSubmit={submit}>
      <span className="money-input">
        <input
          aria-label={label} inputMode="numeric" autoComplete="off" placeholder="0" value={text}
          onChange={(event) => setText(event.target.value.replace(/\D/g, "") ? comma(toNumber(event.target.value)) : "")}
        />
        <span aria-hidden>원</span>
      </span>
      <button className="button" type="submit" disabled={!text}>{button}</button>
      {none && <button className="button quiet" type="button" onClick={() => void onSave(0)}>{none}</button>}
    </form>
  );
}

export function TextForm({ label, onSave }: { label: string; onSave: (value: string) => unknown }) {
  const [text, setText] = useState("");
  return (
    <form className="inline-form" onSubmit={(event) => { event.preventDefault(); if (text.trim()) void onSave(text.trim()); }}>
      <input aria-label={label} value={text} onChange={(event) => setText(event.target.value)} />
      <button className="button" type="submit" disabled={!text.trim()}>저장</button>
    </form>
  );
}

const COUNTS = [0, 1, 2, 3, 4];
export function CountButtons({ label, value, onPick }: { label: string; value?: number | null; onPick: (value: number) => void }) {
  return (
    <div className="counts" role="group" aria-label={label}>
      {COUNTS.map((count) => (
        <button key={count} type="button" className="button choice" aria-pressed={value === count} onClick={() => onPick(count)}>
          {count === 0 ? "없어요" : `${count}명`}
        </button>
      ))}
    </div>
  );
}

/** 바깥을 누르거나 다른 칸으로 옮기면 저장되는 입력 칸 */
export function Field({ id, label, value, onSave, type = "text", hint, money, wide, placeholder, clearable }: {
  /** 날짜를 다시 비울 수 있는 칸 */
  clearable?: boolean;
  label: string;
  value: string;
  onSave: (value: string) => unknown;
  type?: "text" | "date" | "email" | "tel";
  hint?: string;
  money?: boolean;
  wide?: boolean;
  placeholder?: string;
  id?: string;
}) {
  const [text, setText] = useState(value);
  const [error, setError] = useState("");
  const hintId = useId();
  const draft = useRef(0);
  const dirty = useRef(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (!dirty.current) { setText(value); setError(""); } }, [value]);
  return (
    <label id={id} className={wide ? "field wide" : "field"}>
      <span>{label}{saved && <em className="saved" aria-hidden> 저장했어요</em>}</span>
      <input
        type={type} value={text} inputMode={money ? "numeric" : undefined} placeholder={placeholder ?? (money ? "0" : undefined)}
        onChange={(event) => {
          draft.current++;
          dirty.current = true;
          setSaved(false);
          setText(money && event.target.value ? comma(toNumber(event.target.value)) : event.target.value);
        }}
        onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
        aria-invalid={!!error} aria-describedby={error || hint ? hintId : undefined}
        onBlur={async (event) => {
          if (!dirty.current) return;
          if (!event.currentTarget.validity.valid || (type === "date" && !clearable && !text && value)) {
            setError("형식을 확인해 주세요. 변경 내용이 저장되지 않았어요.");
          } else {
            const version = draft.current;
            const ok = (await onSave(text)) !== false;
            if (version !== draft.current) return;
            dirty.current = !ok;
            setSaved(ok);
            setError(ok ? "" : "저장하지 못했어요. 값을 확인한 뒤 다시 시도해 주세요.");
          }
        }}
      />
      {error ? <small id={hintId} role="alert">{error}</small> : hint && <small id={hintId}>{hint}</small>}
    </label>
  );
}

const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** 자료를 올리면 숫자가 새 값으로 굴러간다. */
export function Rolling({ value }: { value: number }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = from.current;
    if (start === value) return;
    if (still()) { from.current = value; setShown(value); return; }
    const began = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - began) / 600);
      const next = Math.round(start + (value - start) * (1 - (1 - t) ** 4));
      from.current = next;
      setShown(next);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    // 탭이 가려져 애니메이션이 멈춰도 값은 맞게 끝난다.
    const settle = setTimeout(() => { from.current = value; setShown(value); }, 700);
    return () => { cancelAnimationFrame(frame); clearTimeout(settle); };
  }, [value]);
  return <>{comma(shown)}</>;
}
