import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Download, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { TAX_OFFICES } from "@taxflow/tax-core";
import { call, useBox } from "../lib/box";
import { EfileLost } from "./efile-lost";

interface View { block: string | null; missing: { key: string; label: string }[]; notes: string[]; canUnregister: boolean; canCreator: boolean }
interface InvoiceView { block: string | null; missing: { key: string; label: string }[]; electronicIds: string[] }

const INVOICES = ["purchases", "sales"], SHEETS = [...INVOICES, "taxPurchases"];
const ASKED = ["ownerIdNo", "hometaxId", "scope", "creator", ...SHEETS];
const LATER = ["ownerIdNo", "postalCode", "office", "lateIds"];
const PLATFORMS = ["유튜브", "인스타그램", "틱톡", "트위터", "네이버블로그", "티스토리", "Soop", "클립챗", "카카오TV", "온리팬스", "포스타입", "트위치", "Patreon", "Fantrie", "Kick", "Fansly", "Fanvue"];
const won = (text: string) => Number(text.replaceAll(",", ""));

/** 면세사업자 사업장현황신고 파일. 홈택스가 받는 화면을 확인하지 못해 숫자를 옮겨 적는 길 아래에 접어 둔다. */
export function ExemptFilePanel() {
  const { box } = useBox();
  const [view, setView] = useState<View | null>(null);
  const [lost, setLost] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [unregistered, setUnregistered] = useState(false);
  const [industries, setIndustries] = useState<number[]>([]);
  const [partners, setPartners] = useState<number[]>([]);
  const [invoice, setInvoice] = useState<InvoiceView | null>(null);
  const [sheet, setSheet] = useState("");
  const [late, setLate] = useState<string[] | null>(null);
  const load = useCallback(() => Promise.all([
    call<View>("GET", "/api/efile-exempt", undefined, box.mode).then(setView),
    call<InvoiceView>("GET", "/api/efile-exempt/invoices", undefined, box.mode).then(setInvoice),
  ]).catch(() => setLost(true)), [box.mode]);
  useEffect(() => { void load(); }, [box.business, load]);
  if (!view) return lost ? <EfileLost title="신고 파일로 받기" retry={() => void load()} /> : null;
  // 홈택스에서 직접 적어야 하는 계산서가 있으면 본 신고 파일만 만든다.
  const canInvoice = !!invoice && !invoice.block && invoice.missing.every(item => LATER.includes(item.key));
  const withInvoices = sheet === "02" && canInvoice;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) ?? "").trim();
    const body = Object.fromEntries([...form].filter(([key]) => !key.includes(".") && !LATER.slice(1).includes(key) && key !== "invoices").map(([key, value]) => [key, String(value).trim()]).filter(([, value]) => value));
    const others = industries.map(id => ({ code: text(`code.${id}`), type: text(`type.${id}`), item: text(`item.${id}`), amount: won(text(`amount.${id}`)) }));
    const owner = { name: box.business.profile.owner, no: text("ownerIdNo"), share: text("share.owner") };
    const rest = partners.map(id => ({ name: text(`name.${id}`), no: text(`no.${id}`), share: text(`share.${id}`) }));
    const report = { ...body, ...(unregistered && { unregistered }), scope: view.canCreator ? "creator-krw-per-entry-no-cash" : rest.length ? "joint" : others.length ? "multiple" : "single",
      ...Object.fromEntries(view.missing.filter(item => INVOICES.includes(item.key)).map(item => [item.key, sheet])),
      ...(view.canCreator && { creator: { name: text("channel.name"), url: text("channel.url"), opened: text("channel.opened"),
        platform: text("channel.platform"), withheld: won(text("channel.withheld")) } }),
      ...(others.length && { industries: { others } }), ...(rest.length && { partners: [owner, ...rest] }) };
    setBusy(true);
    setProblem("");
    try {
      const made: { name: string; blob: Blob }[] = [];
      const ask = async (path: string, payload: unknown, fallback: string) => {
        const response = await fetch(path, { method: "POST", body: JSON.stringify(payload),
          headers: { "Content-Type": "application/json", "X-TaxFlow-Mode": "business" } });
        if (response.ok) {
          made.push({ name: /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ?? fallback, blob: await response.blob() });
          return true;
        }
        const data = await response.json().catch(() => null) as (Partial<View> & { message?: string }) | null;
        const left = data?.missing?.map(item => item.label).join(", ");
        setProblem(data?.block ?? (left ? `확인해 주세요: ${left}` : data?.message ?? "처리하지 못했어요. 잠시 뒤 다시 해 주세요."));
        return false;
      };
      // 둘 다 만들어졌을 때만 받는다. 한 파일만 내고 끝난 줄 알지 않게 한다.
      if (await ask("/api/efile-exempt", report, "사업장현황신고.01") && (!withInvoices || await ask("/api/efile-exempt/invoices", {
        ownerIdNo: text("ownerIdNo"), postalCode: text("postalCode"), ...(text("office") && { office: text("office") }),
        lateIds: late ?? [],
      }, "계산서합계표"))) {
        for (const { name, blob } of made) {
          const link = document.createElement("a");
          link.href = URL.createObjectURL(blob);
          link.download = name;
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
        }
        toast.success(made.length > 1 ? "신고 파일과 계산서 합계표를 받았어요" : "신고 파일을 받았어요");
      }
    } catch { setProblem("연결이 끊겼어요. 연결 상태를 확인한 뒤 다시 시도해 주세요."); }
    setBusy(false);
  };
  const add = (set: typeof setPartners) => set(rows => [...rows, (rows.at(-1) ?? 0) + 1]);
  const drop = (set: typeof setPartners, id: number) => set(rows => rows.filter(row => row !== id));
  const blanks = view.missing.filter(item => !ASKED.includes(item.key) && !(unregistered && ["bizNo", "name"].includes(item.key)));
  const asksInvoices = view.missing.some(item => INVOICES.includes(item.key));
  const electronic = box.business.entries.filter(entry => invoice?.electronicIds.includes(entry.id));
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
        {asksInvoices && <label className="field"><span>계산서 합계표</span>
          <select name="invoices" required value={sheet} onChange={event => setSheet(event.target.value)}>
            <option value="" disabled>따로 내는 방법</option><option value="02">파일로</option><option value="03">종이로</option></select></label>}
        {view.missing.some(item => item.key === "taxPurchases") && <label className="field"><span>받은 세금계산서 합계표</span>
          <select name="taxPurchases" required defaultValue=""><option value="" disabled>따로 내는 방법</option><option value="02">파일로</option><option value="03">종이로</option></select></label>}
        {withInvoices && <>
          <label className="field"><span>사업장 우편번호</span>
            <input name="postalCode" inputMode="numeric" autoComplete="postal-code" required pattern="\d{5}" maxLength={5} title="숫자 5자리" /></label>
          {invoice.missing.some(item => item.key === "office") && <label className="field"><span>관할 세무서</span>
            <select name="office" required defaultValue=""><option value="" disabled>고르기</option>
              {[...TAX_OFFICES].sort(([x], [y]) => x.localeCompare(y, "ko")).map(([name, code]) => <option key={code} value={code}>{name}세무서</option>)}</select></label>}
          {electronic.length > 0 && <label className="field"><span>전자계산서 전송</span>
            <select value={late ? "late" : "all"} onChange={event => setLate(event.target.value === "late" ? [] : null)}>
              <option value="all">1월 11일까지 모두</option><option value="late">늦은 것이 있어요</option></select></label>}
        </>}
        <label className="field"><span>폐업일 (폐업했을 때만)</span><input name="closedOn" type="date" /></label>
      </div>
      {sheet === "02" && !canInvoice && invoice && <p className="note">계산서 합계표 파일은 만들지 못해요. {invoice.block ?? `먼저 채워 주세요: ${invoice.missing.filter(item => !LATER.includes(item.key)).map(item => item.label).join(", ")}`}</p>}
      {withInvoices && late && electronic.length > 0 && <fieldset className="efile-part">
        <legend>1월 11일 뒤에 전송된 계산서</legend>
        <div className="chips wrap">{electronic.map(entry => <button key={entry.id} type="button" className="chip" aria-pressed={late.includes(entry.id)}
          onClick={() => setLate(ids => ids!.includes(entry.id) ? ids!.filter(id => id !== entry.id) : [...ids!, entry.id])}>
          {entry.date.slice(5).replace("-", ".")} {entry.merchant} {entry.total.toLocaleString("ko-KR")}원</button>)}</div>
      </fieldset>}
      {view.canCreator && <fieldset className="efile-part">
        <legend>내 채널</legend>
        <p className="note">채널이 하나이고, 원화로만 받고, 후원금이 없을 때 쓸 수 있어요. 아니면 홈택스에서 적어 주세요.</p>
        <div className="grid tight pair">
          <label className="field"><span>채널 이름</span><input name="channel.name" required maxLength={200} /></label>
          <label className="field"><span>채널 주소</span><input name="channel.url" type="url" required maxLength={500} placeholder="https://" /></label>
          <label className="field"><span>플랫폼</span><select name="channel.platform" required defaultValue=""><option value="" disabled>고르기</option>
            {PLATFORMS.map((name, index) => <option key={name} value={String(index + 1).padStart(3, "0")}>{name}</option>)}</select></label>
          <label className="field"><span>채널을 만든 날</span><input name="channel.opened" type="date" required /></label>
          <label className="field"><span>뗀 세금 (없으면 0)</span><input name="channel.withheld" inputMode="numeric" required pattern="[\d,]+" title="숫자" /></label>
        </div>
      </fieldset>}
      {!view.canCreator && industries.map(id => <fieldset key={id} className="efile-part">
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
      {!view.canCreator && <div className="chips wrap">
        {industries.length < 2 && <button type="button" className="chip" onClick={() => add(setIndustries)}><Plus size={16} aria-hidden /> 다른 업종도 있어요</button>}
        <button type="button" className="chip" onClick={() => add(setPartners)}><Plus size={16} aria-hidden /> {partners.length ? "한 사람 더" : "함께 운영해요"}</button>
      </div>}
      <p className="note">주민등록번호는 파일에만 들어가고 저장하지 않아요.</p>
      <button type="submit" className="button big quiet" disabled={busy}><Download size={20} aria-hidden /> {busy ? "파일 만드는 중" : "파일 받기"}</button>
    </form>}
    {problem && <p className="alert" role="alert">{problem}</p>}
  </details>;
}
