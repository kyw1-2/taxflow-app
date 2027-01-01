import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Download, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { call, useBox } from "../lib/box";
import { EfileLost } from "./efile-lost";
import { BY_HAND, DISABLED, IdNo, messageOf, Part, Pick, SAVED, STEP, type Step, STUCK, Text, Untested } from "./efile-income";

interface View {
  /** 지금 만들 수 없는 까닭 */
  block: string | null; late: boolean; lateFiling: boolean; year: number; refund: number; idSet: boolean; hometaxId: string; disabled: boolean; home: string; askMobile: boolean;
  bank: string; accountSet: boolean; askDisabled: boolean; ready: boolean;
  slots: { key: string; label: string; name: string; idSet: boolean; relation: string; disabled: boolean }[];
  banks: Record<string, string>; step: Step; stuck: boolean;
  made?: { filename: string; notes: string[]; problem: string | null };
}
const RELATION: [string, string][] = [["", "고르세요"], ["spouse", "배우자"], ["child", "자녀"], ["parent", "내 부모님"], ["inlaw", "배우자의 부모님"], ["sibling", "형제자매"]];

/** 사업자의 종합소득세 신고 파일. 모르는 값만 한 번 묻고 이 컴퓨터에 둔다. */
export function OwnerEfilePanel() {
  const { box, act } = useBox();
  const [view, setView] = useState<View | null>(null);
  const [lost, setLost] = useState(false);
  const [busy, setBusy] = useState<"send" | "file" | "forget" | "late" | null>(null);
  const [problem, setProblem] = useState("");
  const [edit, setEdit] = useState(false);
  const [filled, setFilled] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const load = useCallback(() => call<View>("GET", "/api/efile-owner", undefined, box.mode)
    .then(next => setView(now => ({ ...next, made: now?.made }))).catch(() => setLost(true)), [box.mode]);
  // 장부가 바뀌면 앞서 만든 파일은 옛 숫자라 내려받지 않게 한다.
  useEffect(() => { setView(now => now && { ...now, made: undefined }); void load(); }, [box.business, load]);
  const running = view?.step === "login" || view?.step === "menu" || view?.step === "attached";
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void load(), 2000);
    return () => clearInterval(timer);
  }, [running, load]);
  const asking = !!view && (!view.ready || edit);
  useEffect(() => { setFilled(form.current?.checkValidity() ?? false); }, [view?.slots.length, view?.ready, asking]);
  if (!view) return lost ? <EfileLost retry={() => void load()} /> : null;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const send = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") !== "file";
    const data = new FormData(event.currentTarget), text = (name: string) => String(data.get(name) ?? "").trim();
    setBusy(send ? "send" : "file");
    setProblem("");
    try {
      if (!asking || !view.askMobile || await act("PATCH", "/api/profile", { mobile: text("mobile") })) {
        const next = await call<View>("POST", "/api/efile-owner", { send, ...(asking ? {
          idNo: text("idNo"), hometaxId: text("hometaxId"), home: text("home"), ...(view.askDisabled ? { disabled: text("disabled") === "yes" } : {}),
          ...(view.refund > 0 ? { bank: text("bank"), ...(text("account") || !text("bank") ? { account: text("account") } : {}) } : {}),
          family: Object.fromEntries(view.slots.map(({ key }) => {
            const relation = text(`${key}-relation`);
            return [key, { name: text(`${key}-name`), idNo: text(`${key}-id`), relation: relation === "inlaw" ? "parent" : relation, inlaw: relation === "inlaw", disabled: text(`${key}-disabled`) === "yes" }];
          })),
        } : {}) }, box.mode);
        setView(next);
        setEdit(false);
        if (!send) location.assign(`/api/efile-owner/${next.made!.filename}`);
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
      setView(await call<View>("DELETE", "/api/efile-owner", undefined, box.mode));
      setProblem("");
      setEdit(false);
      toast.success("주민등록번호와 신고 파일을 지웠어요");
    } catch (error) { setProblem(messageOf(error)); }
    setBusy(null);
  };
  const { made, step, block } = view;
  return <section className="card efile" aria-label="홈택스에 올리기">
    <h2>홈택스에 올리기</h2>
    {block ? <><p className="note">{block}</p>
      {/업종코드/.test(block) ? <Link className="button weak" to="/settings#industryCode">업종코드 고르기</Link>
        : /매출 자료/.test(block) && <Link className="button weak" to="/files">자료 올리기</Link>}</>
      : view.late && !view.lateFiling ? <>
        <p className="note">{view.year}년 귀속 신고 기한이 지났지만, 아직 신고하지 않았다면 지금도 신고할 수 있어요. 낼 세금이 없어 무신고가산세도 없어요. 늦게 신고하면 세액감면과 전자신고 공제는 빠져요.</p>
        <button type="button" className="button big" disabled={!!busy} onClick={async () => { setBusy("late"); await act("PATCH", "/api/answers", { lateFiling: true }, { undo: "기한 후 신고로 셈해요" }); setBusy(null); }}>아직 신고하지 않았어요</button>
        <p className="note">이미 신고했다면 홈택스의 경정청구로 고쳐야 해요.</p>
      </> : <>
      <p className="note">{view.late ? "기한 후 신고" : "신고"} 숫자와 장부 명세를 파일로 만들어 홈택스에 넣어요. 로그인과 검증, 제출은 직접 해요.</p>
      <form ref={form} onSubmit={event => void submit(event)} onChange={event => setFilled(event.currentTarget.checkValidity())}>
        {asking && <>
          <p className="note">국세청이 신고한 사람과 공제받는 가족을 확인하는 데 필요해요. 주민등록번호는 이 컴퓨터에만 저장하고 다음부터 묻지 않아요. 만든 파일에도 들어가요.</p>
          <Part title="대표자">
            <IdNo name="idNo" label="주민등록번호" saved={view.idSet} />
            <Text name="hometaxId" label="홈택스 아이디" value={view.hometaxId} maxLength={20} pattern="[!-~]+" title="영문과 숫자" />
            {view.askMobile && <Text name="mobile" label="휴대전화" inputMode="numeric" pattern="[\d\s-]{9,14}" title="숫자" maxLength={14} />}
            <Text name="home" label="집 주소" value={view.home} wide maxLength={120} />
            {view.askDisabled && <Pick name="disabled" label="장애인 공제" value={view.disabled ? "yes" : ""} options={DISABLED} />}
          </Part>
          {view.slots.map(slot => <Part key={slot.key} title={slot.label}>
            <Text name={`${slot.key}-name`} label="이름" value={slot.name} />
            <IdNo name={`${slot.key}-id`} label="주민등록번호" saved={slot.idSet} />
            <Pick name={`${slot.key}-relation`} label="나와의 관계" value={slot.relation} options={RELATION} required />
            {view.askDisabled && <Pick name={`${slot.key}-disabled`} label="장애인 공제" value={slot.disabled ? "yes" : ""} options={DISABLED} />}
          </Part>)}
          {view.refund > 0 && <Part title="환급받을 내 계좌 · 선택">
            <Pick name="bank" label="은행" value={view.bank} options={[["", "홈택스에서 등록할게요"], ...Object.entries(view.banks).sort(([, a], [, b]) => a.localeCompare(b, "ko"))]} />
            <Text name="account" label="계좌번호" required={false} placeholder={view.accountSet ? SAVED : undefined} inputMode="numeric" pattern="[\d\s-]{6,20}" title="숫자 6~16자리" maxLength={20} />
          </Part>}
        </>}
        <div className="form-actions">
          <button type="submit" value="send" className="button big" disabled={!!busy || running || (asking && !filled)}>{busy === "send" ? "파일 만드는 중" : "홈택스에 올리기"}</button>
          {running && made ? <a className={view.stuck ? "button big" : "button big quiet"} href={`/api/efile-owner/${made.filename}`}><Download size={20} aria-hidden /> 파일만 받기</a>
            : <button type="submit" value="file" className="button big quiet" disabled={!!busy || running || (asking && !filled)}><Download size={20} aria-hidden /> 파일만 받기</button>}
        </div>
        <Untested />
      </form>
    </>}
    {problem && <p className="alert" role="alert">{problem}</p>}
    <div role="status">
      {made?.problem ? <p>{made.problem}</p> : (made || running) && <p>{view.stuck ? STUCK : STEP[step] || BY_HAND}</p>}
      {made && (made.problem || step === "closed" || step === "late") && <><p className="note">{BY_HAND}</p>
        <a className="button weak" href={`/api/efile-owner/${made.filename}`}><Download size={18} aria-hidden /> 파일 받기</a></>}
      {running && <p className="note">파일을 새로 만들려면 먼저 홈택스 전용 창을 닫아 주세요.</p>}
      {made?.notes.map(note => <p key={note} className="note">{note}</p>)}
      {(made || running) && <><p className="note">소득세를 신고한 뒤 지방소득세도 신고해야 끝나요. 홈택스 접수 화면의 지방소득세 신고나 위택스에서 할 수 있어요.</p>
        <a className="button weak" href="https://www.wetax.go.kr" target="_blank" rel="noreferrer">위택스 열기<ExternalLink size={18} aria-hidden /></a></>}
    </div>
    {view.ready && !edit && !block && !running && <button type="button" className="text-link" disabled={!!busy} onClick={() => setEdit(true)}>신고에 쓰는 정보 고치기</button>}
    {(view.idSet || !!view.hometaxId) && <button type="button" className="text-link" disabled={!!busy} onClick={() => void forget()}>저장한 주민등록번호와 파일 지우기</button>}
  </section>;
}
