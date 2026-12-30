import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { ApiError, call, useBox } from "../lib/box";

interface SettingsView {
  ownerIdSet: boolean;
  hometaxId: string;
  premises: { owned: boolean; tables: number; chairs: number; employees: number; floor_area_m2?: number } | null;
  simplifiedPreliminaryFiled: boolean | null;
}
interface Made {
  filename: string;
  bytes: number;
  summary: Record<string, number | boolean>;
  issues: unknown[];
}
const emptySettings: SettingsView = { ownerIdSet: false, hometaxId: "", premises: null, simplifiedPreliminaryFiled: null };
const errorText = (error: unknown) => error instanceof ApiError || error instanceof Error ? error.message : "처리하지 못했어요.";

/** 사업자 설정: 홈택스가 전자신고 파일의 제출자 정보로 요구하는 값. 주민등록번호는 다시 보여 주지 않는다. */
export function EfileSettingsCard() {
  const { box } = useBox();
  const [saved, setSaved] = useState<SettingsView>(emptySettings);
  const [ownerIdNo, setOwnerIdNo] = useState("");
  const [hometaxId, setHometaxId] = useState("");
  const [usePremises, setUsePremises] = useState(false);
  const [owned, setOwned] = useState(false);
  const [tables, setTables] = useState("0");
  const [chairs, setChairs] = useState("0");
  const [employees, setEmployees] = useState("0");
  const [area, setArea] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (box.shared) return;
    call<SettingsView>("GET", "/api/hometax/efile/settings").then((value) => {
      setSaved(value);
      setHometaxId(value.hometaxId ?? "");
      if (value.premises) {
        setUsePremises(true); setOwned(value.premises.owned);
        setTables(String(value.premises.tables)); setChairs(String(value.premises.chairs));
        setEmployees(String(value.premises.employees)); setArea(value.premises.floor_area_m2 ? String(value.premises.floor_area_m2) : "");
      }
    }).catch(() => undefined);
  }, [box.shared]);
  if (box.shared) return null;
  const number = (value: string) => Math.max(0, Math.trunc(Number(value) || 0));
  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const body: Record<string, unknown> = { hometaxId: hometaxId.trim() };
      if (ownerIdNo.trim()) body.ownerIdNo = ownerIdNo.trim();
      if (usePremises) body.premises = {
        owned, tables: number(tables), chairs: number(chairs), employees: number(employees),
        ...(area.trim() ? { floor_area_m2: number(area) } : {}),
      };
      const next = await call<SettingsView>("PUT", "/api/hometax/efile/settings", body);
      setSaved(next); setOwnerIdNo("");
      toast.success("홈택스 자동 신고 설정을 저장했어요");
    } catch (error) { toast.error(errorText(error)); }
    setBusy(false);
  };
  return <section className="card" aria-label="홈택스 자동 신고 설정">
    <h2>홈택스 자동 신고 설정</h2>
    <p className="note">전자신고 파일(.101·.102)에 들어가는 값이에요. 이 컴퓨터에만 저장하고 화면이나 로그에 다시 보여 주지 않아요.</p>
    <div className="grid tight pair">
      <label className="field"><span>주민등록번호{saved.ownerIdSet ? " (저장됨)" : ""}</span>
        <input value={ownerIdNo} onChange={(event) => setOwnerIdNo(event.target.value)} inputMode="numeric" autoComplete="off" maxLength={14}
          placeholder={saved.ownerIdSet ? "바꿀 때만 새로 적으세요" : "숫자 13자리"} />
      </label>
      <label className="field"><span>홈택스 아이디</span>
        <input value={hometaxId} onChange={(event) => setHometaxId(event.target.value)} autoComplete="off" maxLength={80} placeholder="홈택스 로그인 아이디" />
      </label>
    </div>
    <label className="field"><span>사업장 현황도 함께 적기 (음식·숙박업은 필요해요)</span>
      <input type="checkbox" checked={usePremises} onChange={(event) => setUsePremises(event.target.checked)} />
    </label>
    {usePremises && <>
      <div className="grid tight pair">
        <label className="field"><span>사업장</span>
          <select value={owned ? "own" : "rent"} onChange={(event) => setOwned(event.target.value === "own")}><option value="rent">빌린 곳</option><option value="own">내 것</option></select>
        </label>
        <label className="field"><span>탁자 수</span><input value={tables} onChange={(event) => setTables(event.target.value)} inputMode="numeric" /></label>
        <label className="field"><span>의자 수</span><input value={chairs} onChange={(event) => setChairs(event.target.value)} inputMode="numeric" /></label>
        <label className="field"><span>종업원 수</span><input value={employees} onChange={(event) => setEmployees(event.target.value)} inputMode="numeric" /></label>
        <label className="field"><span>면적(㎡, 선택)</span><input value={area} onChange={(event) => setArea(event.target.value)} inputMode="numeric" /></label>
      </div>
    </>}
    <button type="button" className="button" disabled={busy || (!saved.ownerIdSet && !ownerIdNo.trim()) || !hometaxId.trim()} onClick={() => void save()}>{busy ? "저장 중" : "홈택스 설정 저장"}</button>
  </section>;
}

/** 부가세 신고서 화면에서 전자신고 파일을 만들어 홈택스 파일변환신고에 첨부한다. */
export function EfilePanel({ formId }: { formId: string }) {
  const { box } = useBox();
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [busy, setBusy] = useState("");
  const [result, setResult] = useState<{ ok: boolean; file?: Made; message: string; needsLogin?: boolean } | null>(null);
  const supported = formId === "vat" || formId === "vat-simple";
  useEffect(() => {
    if (!supported || box.shared) return;
    call<SettingsView>("GET", "/api/hometax/efile/settings").then(setSettings).catch(() => setSettings(null));
  }, [supported, box.shared]);
  if (!supported || box.shared) return null;
  if (!settings) return null;
  const ready = settings.ownerIdSet && settings.hometaxId.trim();
  const open = async () => {
    setBusy("open");
    try {
      const opened = await call<{ needsLogin?: boolean }>("POST", "/api/hometax/efile/open");
      toast.success(opened.needsLogin ? "열린 Chrome 창에서 홈택스에 로그인해 주세요" : "홈택스 창을 열었어요");
    } catch (error) { toast.error(errorText(error)); }
    setBusy("");
  };
  const upload = async () => {
    setBusy("upload"); setResult(null);
    try {
      const response = await call<{ ok: boolean; file: Made; upload: { ok: boolean; attached: boolean; needsLogin?: boolean; message: string; filename?: string } }>("POST", "/api/hometax/efile/upload");
      setResult({ ok: response.upload.ok, file: response.file, message: response.upload.message, needsLogin: response.upload.needsLogin });
    } catch (error) {
      setResult({ ok: false, message: errorText(error) });
    }
    setBusy("");
  };
  return <section className="card" aria-label="홈택스 자동 입력">
    <h2>홈택스에 자동으로 넣기</h2>
    <p className="note">장부 숫자로 국세청 전자신고 파일을 만들어, 이 컴퓨터에 연결된 Chrome의 홈택스 <b>파일변환신고</b> 화면에 올려요. 로그인과 최종 제출은 열린 Chrome 창에서 직접 합니다.</p>
    {!ready ? <p role="status"><Link className="text-link" to="/settings">홈택스 자동 신고 설정</Link>에서 주민등록번호와 홈택스 아이디를 먼저 적어 주세요.</p>
      : <>
        <div className="form-actions">
          <button type="button" className="button quiet" disabled={!!busy} onClick={() => void open()}>{busy === "open" ? "여는 중" : "홈택스 창 열기"}</button>
          <button type="button" className="button big" disabled={!!busy} onClick={() => void upload()}>{busy === "upload" ? "파일을 만들고 올리는 중" : "전자신고 파일 만들어 올리기"}</button>
        </div>
        {result && <div role="status">
          <p>{result.message}</p>
          {result.file && <p className="note">{result.file.filename} · {result.file.bytes.toLocaleString()}바이트 · 차감납부세액 {Number(result.file.summary["차감납부할세액"] ?? 0).toLocaleString()}원{" "}
            <a className="text-link" href={`/api/hometax/efile/${result.file.filename}`}>파일 받기</a></p>}
        </div>}
      </>}
  </section>;
}
