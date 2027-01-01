import { type FocusEventHandler, type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Download, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { call, useBox } from "../lib/box";
import { EfileLost } from "./efile-lost";
import { won } from "../lib/format";

export type Step = "idle" | "login" | "menu" | "attached" | "closed" | "late";
interface View {
  /** 지금 만들 수 없는 까닭 */
  block: string | null; late: boolean; lateFiling: boolean; due: string; year: number; refund: number;
  idSet: boolean; hometaxId: string; disabled: boolean; bank: string; accountSet: boolean; askDisabled: boolean; ready: boolean;
  slots: { key: string; role: string; label: string; name: string; idSet: boolean; inlaw: boolean; disabled: boolean }[];
  payers: { ids: string[]; name: string; no: string; unsettled: string[] }[];
  donees: { id: string; category: string; amount: number; name: string; no: string; religious: boolean }[];
  banks: Record<string, string>;
  step: Step; stuck: boolean;
  made?: { filename: string; notes: string[]; problem: string | null };
}

export const STEP: Record<Step, string> = {
  idle: "",
  login: "열린 창에서 홈택스에 로그인해 주세요. 로그인 뒤 종합소득세 신고 화면을 찾아요.",
  menu: "일반 신고의 파일변환신고 화면을 찾고 있어요. 파일이 선택되지 않으면 파일만 받아 직접 올려 주세요.",
  attached: "파일을 선택했어요. 형식·내용 검증 후 금액을 확인하고 제출해 주세요. 접수증까지 확인하세요.",
  closed: "홈택스 창이 닫혔어요. 다시 올리거나 파일을 받아 직접 올릴 수 있어요.",
  late: "15분 동안 화면을 찾지 못해 멈췄어요. 다시 올리거나 파일을 받아 직접 올릴 수 있어요.",
};
/** 창은 열려 있는데 화면을 잇달아 읽지 못할 때. 다시 읽히면 원래 안내로 돌아간다. */
export const STUCK = "홈택스 화면을 읽지 못하고 있어요. 계속 다시 볼게요. 기다리지 않으려면 '파일만 받기'를 눌러 직접 올려 주세요.";
export const Untested = () => <p className="note">실제 홈택스에서는 아직 시험하지 못한 파일이에요. 형식검증에서 막히면 아래 '직접 적기'의 숫자를 옮겨 적어 주세요.</p>;
export const BY_HAND = "받은 파일은 홈택스 → 세금신고 → 종합소득세 신고 → 일반 신고 펼치기 → 파일 변환신고에 올리세요.";
export const messageOf = (error: unknown) => error instanceof Error ? error.message : "처리하지 못했어요. 잠시 뒤 다시 해 주세요.";
export const SAVED = "저장됨 · 바꿀 때만 적기";

export function IdNo({ name, label, saved }: { name: string; label: string; saved: boolean }) {
  return <label className="field"><span>{label}</span>
    <input name={name} type="password" inputMode="numeric" autoComplete="off" required={!saved} placeholder={saved ? SAVED : undefined} pattern="\d{6}-?\d{7}" maxLength={14} title="숫자 13자리" /></label>;
}
export function Text({ name, label, value = "", wide, ...rest }: { wide?: boolean; name: string; label: string; value?: string; pattern?: string; title?: string; inputMode?: "numeric"; maxLength?: number; required?: boolean; placeholder?: string; onBlur?: FocusEventHandler<HTMLInputElement> }) {
  return <label className={wide ? "field wide" : "field"}><span>{label}</span><input name={name} defaultValue={value} autoComplete="off" autoCapitalize="none" spellCheck={false} required maxLength={60} {...rest} /></label>;
}
export function Pick({ name, label, value, options, required }: { name: string; label: string; value: string; options: [string, string][]; required?: boolean }) {
  return <label className="field"><span>{label}</span><select name={name} defaultValue={value} required={required}>{options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></label>;
}
export const Part = ({ title, children }: { title: string; children: ReactNode }) =>
  <fieldset className="efile-part"><legend>{title}</legend><div className="grid tight pair">{children}</div></fieldset>;
export const DISABLED: [string, string][] = [["", "해당 없음"], ["yes", "장애인 · 중증환자"]];

/** 종합소득세 신고 파일을 만들어 홈택스 창에 넣는다. 모르는 값만 한 번 묻고 이 컴퓨터에 둔다. */
export function IncomeEfilePanel({ onAskName }: { onAskName: (asks: boolean) => void }) {
  const { box, act } = useBox();
  const [view, setView] = useState<View | null>(null);
  const [lost, setLost] = useState(false);
  const [busy, setBusy] = useState<"send" | "file" | "forget" | "late" | null>(null);
  const [problem, setProblem] = useState("");
  const [edit, setEdit] = useState(false);
  const [filled, setFilled] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const load = useCallback(() => call<View>("GET", "/api/efile-income", undefined, box.mode)
    .then(next => setView(now => ({ ...next, made: now?.made }))).catch(() => setLost(true)), [box.mode]);
  // 장부가 바뀌면 만들 수 있는지도 다시 본다. 앞서 만든 파일은 옛 숫자라 내려받지 않게 한다.
  useEffect(() => { setView(now => now && { ...now, made: undefined }); void load(); }, [box.personal, load]);
  const running = view?.step === "login" || view?.step === "menu" || view?.step === "attached";
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void load(), 2000);
    return () => clearInterval(timer);
  }, [running, load]);
  const asking = !!view && (!view.ready || edit);
  useEffect(() => { setFilled(form.current?.checkValidity() ?? false); }, [view?.slots.length, view?.ready, asking]);
  // 이름은 PDF에도 쓰여 칸을 벗어나면 저장한다. 저장돼도 묻는 동안에는 칸을 그대로 둔다.
  const shown = asking && !view.block && !(view.late && !view.lateFiling);
  const [asked, setAsked] = useState(false);
  const noName = !box.personal.person.name.trim();
  useEffect(() => { if (!shown) setAsked(false); else if (noName) setAsked(true); }, [shown, noName]);
  useEffect(() => { onAskName(shown && (asked || noName)); return () => onAskName(false); }, [shown, asked, noName, onAskName]);
  if (!view) return lost ? <EfileLost retry={() => void load()} /> : null;
  const { person } = box.personal;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const send = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") !== "file";
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? "").trim();
    setBusy(send ? "send" : "file");
    setProblem("");
    try {
      let saved = true;
      if (asking) {
        const blank = Object.fromEntries((["name", "mobile", "address"] as const).filter(key => !person[key].trim()).map(key => [key, text(key)]));
        if (Object.keys(blank).length) saved = await act("PATCH", "/api/personal", { person: blank });
        if (saved) setAsked(false);
        for (const [i, payer] of view.payers.entries()) {
          for (const id of payer.ids) if (saved) saved = await act("PATCH", `/api/pays/${id}`, {
            ...(payer.name.trim() ? {} : { payer: text(`payer-name-${i}`) }), ...(payer.no ? {} : { payerNo: text(`payer-no-${i}`) }) });
          // 한 회사의 영수증이 여러 장이면 합계를 첫 장에만 넣는다.
          for (const [n, id] of payer.unsettled.entries()) if (saved)
            saved = await act("PATCH", `/api/pays/${id}`, { settledTax: n ? 0 : Number(text(`payer-tax-${i}`).replace(/\D/g, "")) });
        }
      }
      if (saved) {
        const next = await call<View>("POST", "/api/efile-income", { send, ...(asking ? {
          idNo: text("idNo"), hometaxId: text("hometaxId"), ...(view.askDisabled ? { disabled: text("disabled") === "yes" } : {}),
          ...(view.refund > 0 ? { bank: text("bank"), ...(text("account") || !text("bank") ? { account: text("account") } : {}) } : {}),
          family: Object.fromEntries(view.slots.map(({ key }) => [key, { name: text(`${key}-name`), idNo: text(`${key}-id`), inlaw: text(`${key}-side`) === "inlaw", disabled: text(`${key}-disabled`) === "yes" }])),
          donees: Object.fromEntries(view.donees.map(({ id }) => [id, { name: text(`gift-name-${id}`), no: text(`gift-no-${id}`), religious: text(`gift-kind-${id}`) === "church" }])),
        } : {}) }, box.mode);
        setView(next);
        setEdit(false);
        if (!send) location.assign(`/api/efile-income/${next.made!.filename}`);
      }
    } catch (error) {
      setProblem(messageOf(error));
      await load();
      setEdit(true);
    }
    setBusy(null);
  };
  const forget = async () => {
    setBusy("forget");
    try {
      setView(await call<View>("DELETE", "/api/efile-income", undefined, box.mode));
      setProblem("");
      setEdit(false);
      toast.success("주민등록번호와 신고 파일을 지웠어요");
    } catch (error) { setProblem(messageOf(error)); }
    setBusy(null);
  };
  const { made, step, block } = view;
  const saved = view.idSet || !!view.hometaxId;
  const askLate = !block && view.late && !view.lateFiling;
  return <section className="card efile" aria-label="홈택스에 올리기">
    <h2>홈택스에 올리기</h2>
    {block ? <><p className="note">{block}</p>
      {/질문/.test(block) ? <Link className="button weak" to="/#questions">질문에 답하기</Link>
        : /자료|영수증/.test(block) && <Link className="button weak" to="/files">자료 확인</Link>}</>
      : askLate ? <>
        <p className="note">{view.year}년 귀속 신고 기한이 지났지만, 아직 신고하지 않았다면 지금도 신고할 수 있어요.{view.refund > 0 && " 돌려받을 세금이 있으면 무신고가산세도 없어요."}</p>
        <button type="button" className="button big" disabled={!!busy} onClick={async () => { setBusy("late"); await act("PATCH", "/api/personal", { answers: { lateFiling: true } }); setBusy(null); }}>아직 신고하지 않았어요</button>
        <p className="note">이미 신고했다면 홈택스의 경정청구로 고쳐야 해요.</p>
      </> : <>
      <p className="note">{view.late ? "기한 후 신고" : "신고"} 숫자와 공제를 파일로 만들어 홈택스에 넣어요. 로그인과 검증, 제출은 직접 해요.</p>
      <form ref={form} onSubmit={event => void submit(event)} onChange={event => setFilled(event.currentTarget.checkValidity())}>
        {asking && <>
          <p className="note">국세청이 신고한 사람과 공제받는 가족을 확인하는 데 필요해요. 주민등록번호는 이 컴퓨터에만 저장하고 다음부터 묻지 않아요. 만든 파일에도 들어가요.</p>
          <Part title="나">
            {(noName || asked) && <Text name="name" label="이름" value={person.name} onBlur={event => {
              const name = event.currentTarget.value.trim();
              if (name && name !== person.name) void act("PATCH", "/api/personal", { person: { name } });
            }} />}
            <IdNo name="idNo" label="주민등록번호" saved={view.idSet} />
            <Text name="hometaxId" label="홈택스 아이디" value={view.hometaxId} maxLength={20} pattern="[!-~]+" title="영문과 숫자" />
            {!person.mobile.trim() && <Text name="mobile" label="휴대전화" inputMode="numeric" pattern="[\d\s-]{9,14}" title="숫자" maxLength={14} />}
            {!person.address.trim() && <Text name="address" label="주소" wide />}
            {view.askDisabled && <Pick name="disabled" label="장애인 공제" value={view.disabled ? "yes" : ""} options={DISABLED} />}
          </Part>
          {view.payers.length > 0 && <Part title="소득을 준 곳">
            {view.payers.map((payer, i) => <div className="efile-row wide" key={payer.ids[0]}>
              {payer.name.trim() ? <span>{payer.name}</span> : <Text name={`payer-name-${i}`} label="회사 이름" />}
              {!payer.no && <Text name={`payer-no-${i}`} label="사업자등록번호" inputMode="numeric" pattern="\d{3}-?\d{2}-?\d{5}" title="숫자 10자리" maxLength={12} />}
              {payer.unsettled.length > 0 && <Text name={`payer-tax-${i}`} label="연말정산 결정세액(소득세)" inputMode="numeric" pattern="[\d,]+" title="숫자" maxLength={14} />}
            </div>)}
          </Part>}
          {view.slots.map(slot => <Part key={slot.key} title={slot.label}>
            <Text name={`${slot.key}-name`} label="이름" value={slot.name} />
            <IdNo name={`${slot.key}-id`} label="주민등록번호" saved={slot.idSet} />
            {slot.role === "parent" && <Pick name={`${slot.key}-side`} label="관계" value={slot.inlaw ? "inlaw" : "own"} options={[["own", "내 부모님"], ["inlaw", "배우자의 부모님"]]} />}
            {view.askDisabled && <Pick name={`${slot.key}-disabled`} label="장애인 공제" value={slot.disabled ? "yes" : ""} options={DISABLED} />}
          </Part>)}
          {view.donees.map(gift => <Part key={gift.id} title={`${gift.category === "hometown" ? "고향사랑기부금" : "기부금"} ${won(gift.amount)}`}>
            <Text name={`gift-name-${gift.id}`} label="기부한 곳" value={gift.name} />
            <Text name={`gift-no-${gift.id}`} label="사업자·고유번호" value={gift.no} inputMode="numeric" pattern="\d{3}-?\d{2}-?\d{5}" title="기부금 영수증의 숫자 10자리" maxLength={12} />
            {gift.category === "donation" && <Pick name={`gift-kind-${gift.id}`} label="단체 종류" value={gift.religious ? "church" : ""} options={[["", "종교단체 아님"], ["church", "종교단체"]]} />}
          </Part>)}
          {view.refund > 0 && <Part title="환급받을 내 계좌 · 선택">
            <Pick name="bank" label="은행" value={view.bank} options={[["", "홈택스에서 등록할게요"], ...Object.entries(view.banks).sort(([, a], [, b]) => a.localeCompare(b, "ko"))]} />
            <Text name="account" label="계좌번호" required={false} placeholder={view.accountSet ? SAVED : undefined} inputMode="numeric" pattern="[\d\s-]{6,20}" title="숫자 6~16자리" maxLength={20} />
          </Part>}
        </>}
        <div className="form-actions">
          <button type="submit" value="send" className="button big" disabled={!!busy || running || (asking && !filled)}>{busy === "send" ? "파일 만드는 중" : "홈택스에 올리기"}</button>
          {running && made ? <a className={view.stuck ? "button big" : "button big quiet"} href={`/api/efile-income/${made.filename}`}><Download size={20} aria-hidden /> 파일만 받기</a>
            : <button type="submit" value="file" className="button big quiet" disabled={!!busy || running || (asking && !filled)}><Download size={20} aria-hidden /> 파일만 받기</button>}
        </div>
        <Untested />
      </form>
    </>}
    {problem && <p className="alert" role="alert">{problem}</p>}
    <div role="status">
      {made?.problem ? <p>{made.problem}</p> : (made || running) && <p>{view.stuck ? STUCK : STEP[step] || BY_HAND}</p>}
      {made && (made.problem || step === "closed" || step === "late") && <><p className="note">{BY_HAND}</p>
        <a className="button weak" href={`/api/efile-income/${made.filename}`}><Download size={18} aria-hidden /> 파일 받기</a></>}
      {running && <p className="note">파일을 새로 만들려면 먼저 홈택스 전용 창을 닫아 주세요.</p>}
      {made?.notes.map(note => <p key={note} className="note">{note}</p>)}
      {(made || running) && <p className="note">소득세를 신고한 뒤 지방소득세도 신고해야 끝나요. 홈택스 접수 화면의 지방소득세 신고나 위택스에서 할 수 있어요.</p>}
      {(made || running) && <a className="button weak" href="https://www.wetax.go.kr" target="_blank" rel="noreferrer">위택스 열기<ExternalLink size={18} aria-hidden /></a>}
    </div>
    {view.ready && !edit && !block && !askLate && !running && <button type="button" className="text-link" disabled={!!busy} onClick={() => setEdit(true)}>신고에 쓰는 정보 고치기</button>}
    {saved && <button type="button" className="text-link" disabled={!!busy} onClick={() => void forget()}>저장한 주민등록번호와 파일 지우기</button>}
  </section>;
}
