import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { call, useBox } from "../lib/box";
import { EfileLost } from "./efile-lost";
import { STUCK, Untested } from "./efile-income";

interface Premises { owned: boolean; tables: number; chairs: number; employees: number }
interface View {
  ownerIdSet: boolean; hometaxId: string; premises: Premises | null; askPremises: boolean; ready: boolean;
  /** 지금 만들 수 없는 까닭 */
  block: string | null; zeroSales: boolean; askAccount: boolean; accountSet: boolean; banks: Record<string, string>;
  step: "idle" | "login" | "menu" | "attached" | "closed" | "late"; stuck: boolean;
  made?: { filename: string; notes: string[]; problem: string | null };
}

const STEP: Record<View["step"], string> = {
  idle: "",
  login: "열린 창에서 홈택스에 로그인해 주세요. 로그인 뒤 부가세 신고 화면을 찾아요.",
  menu: "부가세 파일변환신고 화면을 찾고 있어요. 파일이 선택되지 않으면 파일만 받아 직접 올려 주세요.",
  attached: "파일을 선택했어요. 형식·내용 검증 후 금액을 확인하고 제출해 주세요. 접수증까지 확인하세요.",
  closed: "홈택스 창이 닫혔어요. 다시 올리거나 파일을 받아 직접 올릴 수 있어요.",
  late: "15분 동안 화면을 찾지 못해 멈췄어요. 다시 올리거나 파일을 받아 직접 올릴 수 있어요.",
};
const BY_HAND = "받은 파일을 홈택스 → 부가가치세 신고 → 파일변환신고에 올리세요.";
const messageOf = (error: unknown) => error instanceof Error ? error.message : "처리하지 못했어요. 잠시 뒤 다시 해 주세요.";

function NextStep({ block }: { block: string }) {
  if (/설정의 세입자/.test(block)) return <Link className="button weak" to="/settings#tenants">세입자 적기</Link>;
  if (/원본|업무용/.test(block)) return <Link className="button weak" to="/files?show=review">확인할 거래 보기</Link>;
  if (/거래처|카드번호|전자|종이|까닭|10%/.test(block)) return <Link className="button weak" to="/files">거래·증빙 확인</Link>;
  if (/먼저 채워 주세요: 업종코드 6자리$/.test(block)) return null; // 바로 위에서 묻는다
  if (/먼저 채워/.test(block)) return <Link className="button weak" to="/settings">사업자 정보 확인</Link>;
  return null;
}

/** 부가세 신고 파일을 만들어 홈택스 창에 넣는다. 처음 한 번만 신고 파일에 꼭 필요한 값을 묻는다. */
export function EfilePanel() {
  const { box } = useBox();
  const [view, setView] = useState<View | null>(null);
  const [lost, setLost] = useState(false);
  const [busy, setBusy] = useState<"send" | "file" | "forget" | null>(null);
  const [problem, setProblem] = useState("");
  const [filled, setFilled] = useState(false);
  const [bank, setBank] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const load = useCallback(() => call<View>("GET", "/api/efile", undefined, box.mode)
    .then(next => setView(now => ({ ...next, made: now?.made }))).catch(() => setLost(true)), [box.mode]);
  // 장부가 바뀌면 만들 수 있는지도 다시 본다. 앞서 만든 파일은 옛 숫자라 내려받지 않게 한다.
  useEffect(() => { setView(now => now && { ...now, made: undefined }); void load(); }, [box.business, load]);
  const running = view?.step === "login" || view?.step === "menu" || view?.step === "attached";
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void load(), 2000);
    return () => clearInterval(timer);
  }, [running, load]);
  // 브라우저가 미리 채운 칸은 바뀌었다고 알리지 않는다. 칸이 나오거나 바뀔 때 한 번 직접 본다.
  useEffect(() => { setFilled(form.current?.checkValidity() ?? false); }, [view?.ready, view?.ownerIdSet, view?.askPremises, view?.block, bank]);
  if (!view) return lost ? <EfileLost retry={() => void load()} /> : null;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const send = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") !== "file";
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    setBusy(send ? "send" : "file");
    setProblem("");
    try {
      const next = await call<View>("POST", "/api/efile", {
        send,
        ...(view.ready ? {} : {
          ...(view.ownerIdSet ? {} : { ownerIdNo: text("ownerIdNo") }), hometaxId: text("hometaxId"),
          ...(view.askPremises ? { premises: { owned: text("owned") === "own", tables: Number(text("tables")), chairs: Number(text("chairs")), employees: Number(text("employees")) } } : {}),
        }),
        ...(text("bank") && text("account") ? { bank: text("bank"), account: text("account") } : {}),
      }, box.mode);
      setView(next);
      if (!send) location.assign(`/api/efile/${next.made!.filename}`);
    } catch (error) {
      setProblem(messageOf(error));
      await load();
    }
    setBusy(null);
  };
  const forget = async () => {
    setBusy("forget");
    try {
      setView(await call<View>("DELETE", "/api/efile", undefined, box.mode));
      setProblem("");
      setFilled(false);
      setBank("");
      toast.success("주민등록번호와 신고 파일을 지웠어요");
    } catch (error) { setProblem(messageOf(error)); }
    setBusy(null);
  };
  const { made, step, block, ready } = view;
  const saved = view.ownerIdSet || !!view.hometaxId;
  return <section className="card efile" aria-label="홈택스에 올리기">
    <h2>홈택스에 올리기</h2>
    {block ? <><p className="note">{block}</p><NextStep block={block} /></> : <>
      <p className="note">신고 숫자를 파일로 만들어 홈택스에 넣어요. 로그인과 검증, 제출은 직접 해요.</p>
      {view.askPremises && <p className="note">사업장 면적, 보증금, 월세, 기본경비는 0으로 들어가요. 실제와 다르면 홈택스에서 직접 작성해 주세요.</p>}
      {view.zeroSales && <p role="status">이 기간 매출은 0원이에요. 빠진 매출이 있다면 먼저 자료를 올려 주세요.</p>}
      <form ref={form} onSubmit={event => void submit(event)} onChange={event => setFilled(event.currentTarget.checkValidity())}>
        {!ready && <>
          <div className="grid tight pair">
            {!view.ownerIdSet && <label className="field"><span>대표자 주민등록번호</span>
              <input name="ownerIdNo" type="password" inputMode="numeric" autoComplete="off" required pattern="\d{6}-?\d{7}" maxLength={14} title="숫자 13자리" /></label>}
            <label className="field"><span>홈택스 아이디</span>
              <input name="hometaxId" defaultValue={view.hometaxId} autoComplete="off" autoCapitalize="none" spellCheck={false} required maxLength={20} pattern="[!-~]+" title="영문과 숫자" /></label>
            {view.askPremises && <>
              <label className="field"><span>사업장</span><select name="owned" defaultValue="rent"><option value="rent">빌린 곳</option><option value="own">내 소유</option></select></label>
              {([["tables", "탁자 수"], ["chairs", "의자 수"], ["employees", "종업원 수"]] as const).map(([name, label]) => <label key={name} className="field"><span>{label}</span>
                <input name={name} inputMode="numeric" autoComplete="off" required pattern="\d{1,5}" title="숫자" /></label>)}
            </>}
          </div>
          <p className="note">이 컴퓨터에만 저장하고 다음부터 묻지 않아요. 만든 파일에도 주민등록번호가 들어가요.</p>
        </>}
        {view.askAccount && !view.accountSet && <fieldset className="efile-part"><legend>환급받을 내 계좌 · 선택</legend><div className="grid tight pair">
          <label className="field"><span>은행</span><select name="bank" defaultValue="" onChange={event => setBank(event.currentTarget.value)}><option value="">홈택스에서 등록할게요</option>
            {Object.entries(view.banks).sort(([, a], [, b]) => a.localeCompare(b, "ko")).map(([code, name]) => <option key={code} value={code}>{name}</option>)}</select></label>
          {bank && <label className="field"><span>계좌번호</span><input name="account" inputMode="numeric" autoComplete="off" required pattern="[\d\s\-]{6,20}" maxLength={20} title="숫자 6~16자리" /></label>}
        </div></fieldset>}
        <div className="form-actions">
          <button type="submit" value="send" className="button big" disabled={!!busy || running || (!ready && !filled)}>{busy === "send" ? "파일 만드는 중" : view.zeroSales ? "매출 0원으로 홈택스에 올리기" : "홈택스에 올리기"}</button>
          {running && made ? <a className={view.stuck ? "button big" : "button big quiet"} href={`/api/efile/${made.filename}`}><Download size={20} aria-hidden /> 파일만 받기</a>
            : <button type="submit" value="file" className="button big quiet" disabled={!!busy || running || (!ready && !filled)}><Download size={20} aria-hidden /> 파일만 받기</button>}
        </div>
        <Untested />
      </form>
    </>}
    {problem && <p className="alert" role="alert">{problem}</p>}
    <div role="status">
      {made?.problem ? <p>{made.problem}</p> : (made || running) && <p>{view.stuck ? STUCK : STEP[step] || BY_HAND}</p>}
      {made && (made.problem || step === "closed" || step === "late") && <><p className="note">{BY_HAND}</p>
        <a className="button weak" href={`/api/efile/${made.filename}`}><Download size={18} aria-hidden /> 파일 받기</a></>}
      {running && <p className="note">파일을 새로 만들려면 먼저 홈택스 전용 창을 닫아 주세요.</p>}
      {made?.notes.map(note => <p key={note} className="note">{note}</p>)}
    </div>
    {saved && <button type="button" className="text-link" disabled={!!busy} onClick={() => void forget()}>저장한 주민등록번호와 파일 지우기</button>}
  </section>;
}
