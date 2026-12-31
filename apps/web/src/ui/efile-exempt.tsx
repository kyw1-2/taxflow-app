import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Download, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { call, useBox } from "../lib/box";

interface View { block: string | null; missing: { key: string; label: string }[]; notes: string[]; canUnregister: boolean }

const SHEETS: Record<string, string> = {
  purchases: "받은 계산서 합계표", sales: "발급한 계산서 합계표", taxPurchases: "받은 세금계산서 합계표",
};
const ASKED = ["ownerIdNo", "hometaxId", "scope", ...Object.keys(SHEETS)];
const won = (text: string) => Number(text.replaceAll(",", ""));

/** 면세사업자 사업장현황신고 파일. 홈택스가 받는 화면을 확인하지 못해 숫자를 옮겨 적는 길 아래에 접어 둔다. */
export function ExemptFilePanel() {
  const { box } = useBox();
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [unregistered, setUnregistered] = useState(false);
  const [industries, setIndustries] = useState<number[]>([]);
  const [partners, setPartners] = useState<number[]>([]);
  const load = useCallback(() => call<View>("GET", "/api/efile-exempt", undefined, box.mode).then(setView).catch(() => undefined), [box.mode]);
  useEffect(() => { void load(); }, [box.business, load]);
  if (!view) return null;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) ?? "").trim();
    const body = Object.fromEntries([...form].filter(([key]) => !key.includes(".")).map(([key, value]) => [key, String(value).trim()]).filter(([, value]) => value));
    const others = industries.map(id => ({ code: text(`code.${id}`), type: text(`type.${id}`), item: text(`item.${id}`), amount: won(text(`amount.${id}`)) }));
    const owner = { name: box.business.profile.owner, no: text("ownerIdNo"), share: text("share.owner") };
    const rest = partners.map(id => ({ name: text(`name.${id}`), no: text(`no.${id}`), share: text(`share.${id}`) }));
    const report = { ...body, ...(unregistered && { unregistered }), scope: rest.length ? "joint" : others.length ? "multiple" : "single",
      ...(others.length && { industries: { others } }), ...(rest.length && { partners: [owner, ...rest] }) };
    setBusy(true);
    setProblem("");
    try {
      const response = await fetch("/api/efile-exempt", { method: "POST", body: JSON.stringify(report),
        headers: { "Content-Type": "application/json", "X-TaxFlow-Mode": "business" } });
      if (response.ok) {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(await response.blob());
        link.download = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ?? "사업장현황신고.01";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
        toast.success("신고 파일을 받았어요");
      } else {
        const data = await response.json().catch(() => null) as (Partial<View> & { message?: string }) | null;
        const left = data?.missing?.map(item => item.label).join(", ");
        setProblem(data?.block ?? (left ? `확인해 주세요: ${left}` : data?.message ?? "처리하지 못했어요."));
      }
    } catch { setProblem("연결이 끊겼어요. 연결 상태를 확인한 뒤 다시 시도해 주세요."); }
    setBusy(false);
  };
  const add = (set: typeof setPartners) => set(rows => [...rows, (rows.at(-1) ?? 0) + 1]);
  const drop = (set: typeof setPartners, id: number) => set(rows => rows.filter(row => row !== id));
  const blanks = view.missing.filter(item => !ASKED.includes(item.key) && !(unregistered && ["bizNo", "name"].includes(item.key)));
  const sheets = view.missing.filter(item => item.key in SHEETS);
  return <details className="card more efile">
    <summary>신고 파일로 받기</summary>
    {view.block ? <p className="note">{view.block}</p> : blanks.length > 0 ? <>
      <p className="note">먼저 채워 주세요: {blanks.map(item => item.label).join(", ")}</p>
      <Link className="button weak" to="/settings">사업자 정보 확인</Link>
      {view.canUnregister && !unregistered && <button type="button" className="text-link" onClick={() => setUnregistered(true)}>등록번호 없이 주민등록번호로 신고해요</button>}
    </> : <form onSubmit={event => void submit(event)}>
      <p>장부에 이 해의 매출이 모두 있을 때만 쓰세요.</p>
      <p className="note">국세청의 ‘세무자료 암호화 전환 프로그램’을 거쳐야 하고, 이 프로그램은 윈도우용이에요. 홈택스에서 받아 주는지는 아직 확인하지 못했어요.</p>
      <div className="grid tight pair">
        <label className="field"><span>대표자 주민등록번호</span>
          <input name="ownerIdNo" type="password" inputMode="numeric" autoComplete="off" required pattern="\d{6}-?\d{7}" maxLength={14} title="숫자 13자리" /></label>
        <label className="field"><span>홈택스 아이디</span>
          <input name="hometaxId" autoComplete="off" autoCapitalize="none" spellCheck={false} required maxLength={20} pattern="[!-~]+" title="영문과 숫자" /></label>
        {sheets.map(({ key }) => <label key={key} className="field"><span>{SHEETS[key]}</span>
          <select name={key} required defaultValue=""><option value="" disabled>따로 내는 방법</option><option value="02">파일로</option><option value="03">종이로</option></select></label>)}
        <label className="field"><span>폐업일 (폐업했을 때만)</span><input name="closedOn" type="date" /></label>
      </div>
      {industries.map(id => <fieldset key={id} className="efile-part">
        <legend>다른 업종</legend>
        <div className="grid tight pair">
          <label className="field"><span>업종코드</span><input name={`code.${id}`} inputMode="numeric" required pattern="\d{6}" maxLength={6} title="숫자 6자리" /></label>
          <label className="field"><span>이 업종의 매출 (원)</span><input name={`amount.${id}`} inputMode="numeric" required pattern="[\d,]*[1-9][\d,]*" title="0보다 큰 숫자" /></label>
          <label className="field"><span>업태</span><input name={`type.${id}`} required maxLength={15} /></label>
          <label className="field"><span>종목</span><input name={`item.${id}`} required maxLength={25} /></label>
        </div>
        <button type="button" className="text-link" onClick={() => drop(setIndustries, id)}><X size={16} aria-hidden /> 이 업종 빼기</button>
      </fieldset>)}
      {partners.length > 0 && <label className="field"><span>대표자 지분율 (%)</span>
        <input name="share.owner" inputMode="decimal" required pattern="\d{1,2}(\.\d{1,4})?" title="예: 60 또는 33.3334" /></label>}
      {partners.map(id => <fieldset key={id} className="efile-part">
        <legend>공동사업자</legend>
        <div className="grid tight pair">
          <label className="field"><span>이름</span><input name={`name.${id}`} autoComplete="off" required maxLength={30} /></label>
          <label className="field"><span>지분율 (%)</span><input name={`share.${id}`} inputMode="decimal" required pattern="\d{1,2}(\.\d{1,4})?" title="예: 40 또는 33.3333" /></label>
          <label className="field"><span>주민등록번호 또는 사업자등록번호</span><input name={`no.${id}`} type="password" inputMode="numeric" autoComplete="off" required pattern="[\d\-]{10,14}" maxLength={14} title="숫자 13자리 또는 10자리" /></label>
        </div>
        <button type="button" className="text-link" onClick={() => drop(setPartners, id)}><X size={16} aria-hidden /> 이 사람 빼기</button>
      </fieldset>)}
      <div className="chips wrap">
        {industries.length < 2 && <button type="button" className="chip" onClick={() => add(setIndustries)}><Plus size={16} aria-hidden /> 다른 업종도 있어요</button>}
        <button type="button" className="chip" onClick={() => add(setPartners)}><Plus size={16} aria-hidden /> {partners.length ? "한 사람 더" : "함께 운영해요"}</button>
      </div>
      <p className="note">주민등록번호는 파일에만 들어가고 저장하지 않아요.</p>
      <button type="submit" className="button big quiet" disabled={busy}><Download size={20} aria-hidden /> {busy ? "파일 만드는 중" : "파일 받기"}</button>
    </form>}
    {problem && <p className="alert" role="alert">{problem}</p>}
  </details>;
}
