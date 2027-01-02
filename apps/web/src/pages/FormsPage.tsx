import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronRight, Copy, Download, ExternalLink, FileArchive, FileSpreadsheet, Plus, Printer } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { toast } from "sonner";
import { vatPeriod, type FormView, type Missing, businessFilings, businessForms, businessMaterials, calculatePersonal, lateBusiness, latePersonal, materialPeriod, needsCheck, noticeAhead, periodLabel, periodRange, personalForms, personalMaterials } from "@taxflow/tax-core";
import { type Box, fileUrl, useBox } from "../lib/box";
import { comma, day, won } from "../lib/format";
import { Deadline } from "../ui/deadline";
import { LateNote } from "../ui/late";
import { materialTitle } from "../ui/materials";
import { IncomeCorrection, ReviewLinks } from "../ui/review";
import { UploadReportCard } from "../ui/upload";
import { EfilePanel } from "../ui/efile";
import { ExemptFilePanel } from "../ui/efile-exempt";
import { IncomeEfilePanel } from "../ui/efile-income";
import { OwnerEfilePanel } from "../ui/efile-owner";
import { IndustryChoices } from "../ui/industry";
import { useUpload } from "../lib/upload";
import { copiedCells, saveCells } from "../lib/copyProgress";
import { CountButtons, MoneyForm, TextForm } from "../ui/base";

const PLACEHOLDER: Record<string, string> = { bizNo: "숫자 10자리", birth: "1990-01-31", openDate: "2024-03-02", industryCode: "숫자 6자리나 업종 이름" };

function MissingProfile({ items }: { items: Missing[] }) {
  const { box, act } = useBox();
  const { busy: uploading, pick, progress } = useUpload();
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // 등록증을 뒤늦게 올려 채워진 칸이나 비워 둔 칸은 덮어쓰지 않는다.
  const filled = items.filter(({ key }) => key === "industryCode" ? /^\d{6}$/.test(draft[key]?.trim() ?? "") : draft[key]?.trim());
  const { bizType, bizItem } = box.business.profile;
  const send = async (patch: Record<string, string>) => {
    if (busy) return;
    setBusy(true);
    if (await act("PATCH", "/api/profile", patch)) setDraft({});
    setBusy(false);
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (filled.length) void send(Object.fromEntries(filled.map(({ key }) => [key, draft[key]!.trim()])));
  };
  // 남은 빈칸이 업종코드뿐이면 고르는 것으로 저장까지 끝난다.
  const choose = (code: string) => items.length === 1 ? void send({ industryCode: code }) : setDraft({ ...draft, industryCode: code });
  return <li>
    {items.some(item => item.key === "bizNo") && items.some(item => item.key === "name") &&
      <button type="button" className="button quiet" disabled={!!uploading || !!filled.length} onClick={pick}>{progress || "사업자등록증으로 채우기"}</button>}
    <form onSubmit={save}>
      <fieldset className="profile-fields" disabled={busy}>
        {items.map(({ key, label }) => <label key={key} className="field">
          <span>{label}</span>
          <input name={key} inputMode={key === "bizNo" ? "numeric" : undefined} placeholder={PLACEHOLDER[key]}
            value={draft[key] ?? ""} onChange={e => setDraft({ ...draft, [key]: e.target.value })} />
        </label>)}
        {items.some(item => item.key === "industryCode") &&
          <IndustryChoices typed={draft.industryCode ?? ""} bizType={bizType || draft.bizType || ""} bizItem={bizItem || draft.bizItem || ""} onPick={choose} />}
        <button className="button" type="submit" disabled={!filled.length}>적은 칸 저장</button>
      </fieldset>
    </form>
  </li>;
}

function MissingItem({ item }: { item: Missing }) {
  const { act } = useBox();
  if (item.kind === "person") return <li><span>{item.label}</span><TextForm label={item.label} onSave={(value) => act("PATCH", "/api/personal", { person: { [item.key]: value } })} /></li>;
  if (item.kind === "answer") {
    const save = (value: number) => act("PATCH", "/api/answers", { [item.key]: value });
    return (
      <li id={item.key} className={item.optional ? "optional" : undefined}>
        <span>{item.label}</span>
        {item.key === "children" || item.key === "dependents"
          ? <CountButtons label={item.label} onPick={(value) => void save(value)} />
          : <MoneyForm label={item.label} none={item.optional ? "없어요" : undefined} onSave={save} />}
      </li>
    );
  }
  return null;
}

// 확인 중이거나 ‘해당 없음’으로 뺀 자료를 서식에서 다시 요청하지 않는다.
function showUpload(box: Box, item: Missing) {
  if (item.kind !== "upload") return false;
  if (box.mode === "personal") {
    const book = box.personal;
    const skipped = book.materialSkips?.[materialPeriod(book)] ?? [];
    return item.key !== "income" || (!skipped.some(id => id === "wages" || id === "freelance" || id === "other") &&
      !book.pays.some(p => p.check && (p.dateMissing || p.date.startsWith(`${book.year}-`))));
  }
  const book = box.business;
  const { start, end } = book.profile.taxpayer === "general" ? periodRange(book.period)
    : { start: `${book.period.year}-01-01`, end: `${book.period.year}-12-31` };
  return item.key !== "sales" || (!book.materialSkips?.[materialPeriod(book)]?.includes("sales") &&
    !book.entries.some(e => e.direction === "sale" && needsCheck(e) && (e.dateMissing || (e.date >= start && e.date <= end))));
}

function Remaining({ form, fields, hasReport }: { form: FormView; fields: Missing[]; hasReport: boolean }) {
  const { box } = useBox();
  const { pick, busy } = useUpload();
  const personal = box.mode === "personal";
  const docs = (personal ? box.personal : box.business).docs.filter(doc => doc.unsure || doc.status === "failed");
  const reviews = form.missing.filter(item => item.kind === "review");
  const checks = reviews.filter(item => !personal || item.key === "ocr");
  const questions = personal && reviews.some(item => item.key === "review");
  const required = fields.filter(item => !item.optional);
  const optional = fields.length - required.length;
  const materials = (personal ? personalMaterials(box.personal, box.today) : businessMaterials(box.business, box.today))
    .filter(m => m.state !== "done" && !(m.id === "registration" && fields.some(f => f.kind === "profile")));
  const [first] = materials;
  const upload = form.missing.find(item => showUpload(box, item));
  const notes = form.estimateOnly || form.notes.some(note => note.startsWith("검토 필요:"));
  const jump = (selector: string) => {
    const target = document.querySelector<HTMLElement>(selector);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: target.matches(".notes") ? "start" : "center" });
  };
  if (!reviews.length && !fields.length && !first && !upload && !notes && !docs.length && !hasReport) {
    return <p className="ready">{form.estimateOnly ? "아래 예상 계산을 세무사와 확인하세요." : form.id === "deduction" ? "공제신고서를 확인하고 회사에 내세요." : "아래 표와 홈택스 금액을 대조한 뒤 신고하세요."}</p>;
  }
  const go = <ChevronRight size={20} aria-hidden />;
  return <section className="card remaining" aria-label="신고 전에 남은 일">
    <h2>신고 전에 남은 일</h2>
    {hasReport ? <button type="button" onClick={() => jump(".report input, .report:not(:has(input))")}>올린 결과 확인{go}</button>
      : docs.length > 0 && <Link to="/files?show=docs">파일 확인 {docs.length}개{go}</Link>}
    {checks.length > 0 && <Link to="/files?show=review">{checks.map(item => item.label.replace(/^원본 확인 전 /, "확인 전 ")).join(" · ")}{go}</Link>}
    {required.length > 0 && <button type="button" onClick={() => jump(".missing li:not(.optional) input, .missing li:not(.optional):not(:has(input)) button")}>필수 빈칸 {required.length}개{go}</button>}
    {questions && <Link to="/#questions">남은 질문에 답하기{go}</Link>}
    {first && <Link to={`/#material-${first.id}`}>{first.state === "maybe" ? "해당하면" : "받을 자료"} · {materialTitle(first)}{materials.length > 1 && ` 외 ${materials.length - 1}개`}{go}</Link>}
    {(first || upload) && <button type="button" disabled={!!busy} onClick={pick}>{first ? "자료 올리기" : `${upload?.label} 올리기`}<Plus size={20} aria-hidden /></button>}
    {optional > 0 && <button type="button" className="light" onClick={() => jump(".missing .optional input, .missing .optional button")}>{optional === 1 ? `${fields.find(item => item.optional)!.label} (선택)` : `선택 항목 ${optional}개`}{go}</button>}
    {notes && <button type="button" className="light" onClick={() => jump(".form-side .notes")}>계산에서 확인할 점{go}</button>}
  </section>;
}

function Lines({ form }: { form: FormView }) {
  const { box } = useBox();
  const scope = `${box.mode}:${box.mode === "personal" ? box.personal.year : `${box.business.period.year}-${box.business.period.half}`}:${form.id}`;
  const [copied, setCopied] = useState(() => copiedCells(scope));
  const table = useRef<HTMLTableElement>(null);
  const hasAmount = form.lines.some(line => line.amount !== undefined || line.text !== undefined);
  const hasTax = form.lines.some(line => line.tax !== undefined);
  const tax = form.id === "deduction" ? "공제액" : "세액";
  const cells = form.lines.flatMap((line, i) => [line.amount, line.tax].flatMap((v, j) => v === undefined ? [] : [2 * i + j]));
  const following = (ids: number[]) => {
    const start = cells.indexOf(ids.at(-1) ?? -1) + 1;
    const done = new Set(ids);
    return [...cells.slice(start), ...cells.slice(0, start)].find(id => !done.has(id));
  };
  const next = following(copied);
  const update = (ids: number[]) => { setCopied(ids); saveCells(scope, ids); };
  const copy = async (id: number, value: number) => {
    try {
      await navigator.clipboard.writeText(String(Math.round(value)));
    } catch {
      toast.error("복사하지 못했어요. 숫자를 직접 옮겨 적어 주세요.");
      return;
    }
    if (!table.current) return;
    const ids = [...copied.filter(cell => cell !== id), id];
    update(ids);
    const button = table.current.querySelector<HTMLButtonElement>(`[data-cell="${following(ids)}"]`);
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: "nearest" });
  };
  const field = (id: number, value: number, label: string) => {
    const done = copied.includes(id);
    const Icon = done ? Check : Copy;
    return <button type="button" className="copy" data-cell={id} aria-current={next === id ? "step" : undefined}
      aria-label={`${label} ${comma(value)} ${done ? "복사 완료 · 다시 복사" : "복사"}`} onClick={() => void copy(id, value)}>
      {comma(value)}<Icon size={18} aria-hidden />
    </button>;
  };
  const period = box.mode === "personal" ? `${box.personal.year}년` : deadlineKind(form.id) === "vat"
    ? periodLabel(box.business.period) : `${box.business.period.year}년`;
  return <section className="card form-values">
    <div className="values-heading">
      <h2>{form.estimateOnly ? "예상 계산 내역" : "신고서에 적을 값"}</h2>
      <button type="button" className="text-link" onClick={() => window.print()}>표 인쇄</button>
    </div>
    <p className="print-period">{(box.mode === "personal" ? box.personal : box.business).demo && "예시 자료 · "}{period} · 단위: 원</p>
    {cells.length > 0 && <div className="copy-guide">
      <span role="status">{!copied.length ? "숫자를 누르면 복사돼요" : next === undefined ? "모두 복사했어요" : `${copied.length}/${cells.length}칸 복사 · 다음은 ${next % 2 ? tax : "금액"}`}</span>
      {!!copied.length && <button className="text-link" type="button" onClick={() => update([])}>표시 지우기</button>}
    </div>}
    <table className={hasAmount !== hasTax ? "lines single" : "lines"} ref={table}>
      <thead><tr><th scope="col">항목</th>{hasAmount && <th scope="col">금액</th>}{hasTax && <th scope="col">{tax}</th>}</tr></thead>
      <tbody>
        {form.lines.map((line, index) => {
          const label = `${line.no} ${line.label}`;
          return <tr key={`${line.label}-${index}`} className={line.strong ? "strong" : undefined}>
            <th scope="row">{line.no && <i>{line.no}</i>}{line.label}</th>
            {hasAmount && <td data-label="금액">{line.amount !== undefined ? field(index * 2, line.amount, `${label} 금액`) : line.text ?? ""}</td>}
            {hasTax && <td data-label={tax}>{line.tax !== undefined ? field(index * 2 + 1, line.tax, `${label} ${tax}`) : ""}</td>}
          </tr>;
        })}
      </tbody>
    </table>
  </section>;
}

function deadlineKind(id: string) {
  if (id === "deduction" || id === "vat-simple" || id === "exempt-status") return id;
  return ["income", "income-simple", "ledger"].includes(id) ? "income" : "vat";
}

// 국세청 개인신고안내와 홈택스 전자신고 동영상 대본. 금액 버튼 등 화면별 조작은 생략한다.
const nts = "https://www.nts.go.kr/nts/";
const video = `${nts}na/ntt/selectNttList.do?mi=`;
const guide = `${nts}cm/cntnts/cntntsView.do?mi=`;
const vatGuide = `${video}40323&bbsId=131039&nttSn=1339227`;
const vatPath = "세금신고 → 부가가치세 → 정기신고";
const incomePath = "세금신고 → 종합소득세";
const routes: Record<string, [string, string]> = {
  vat: [`${vatPath} → 매출·매입 확인 → 제출`, vatGuide],
  "vat-simple": [`${vatPath} → 매출·공제 확인 → 제출`, `${video}40324&bbsId=50701&nttSn=1339239`],
  "sales-invoices": ["부가가치세 신고 → 매출세액 → 매출처별 세금계산서 합계표", vatGuide],
  "purchase-invoices": ["부가가치세 신고 → 매입세액 → 매입처별 세금계산서 합계표", vatGuide],
  "card-slips": ["부가가치세 신고 → 매입세액 → 신용카드 매출전표 등 수령명세서", vatGuide],
  "exempt-status": ["증명·등록·신청 → 소득·법인세 관련 신청·신고 → 사업장현황 신고", `${video}2286&bbsId=131040&nttSn=1347996`],
  income: [`${incomePath} → 정기신고 작성·제출 → 지방소득세 신고`, `${guide}40296&cntntsId=238910`],
  ledger: ["종합소득세 신고 → 간편장부 수입·경비 명세 → 소득금액계산서", `${guide}2231&cntntsId=7670`],
  "income-simple": [`${incomePath} → 모두채움·단순경비율 → 정기신고`, `${video}40324&bbsId=50701&nttSn=1329340`],
  deduction: ["편리한 연말정산 → 공제신고서 작성 → 회사에 제출", `${guide}2305&cntntsId=7706`],
};

/** 회사 연말정산이 끝난 뒤 근로자가 직접 고치는 길. 국세청 보도참고자료 2026-05-14 */
const settledRoute = (stage: NonNullable<FormView["settled"]>): [string, string] => [
  `${incomePath} 신고 → 근로소득 신고 → ${stage === "claim" ? "경정청구" : "정기신고"}`, `${nts}na/ntt/selectNttInfo.do?nttSn=1351098`];

/** 신고 파일로 올릴 수 있는 서식에서는 직접 적는 길을 숫자 표 바로 위에 둔다. */
function FilingPath({ form, hasFile }: { form: FormView; hasFile: boolean }) {
  const { today } = useBox().box;
  if (form.estimateOnly) return null;
  const route = form.settled ? settledRoute(form.settled) : routes[form.id === "income" && form.title.includes("단순경비율") ? "income-simple" : form.id];
  if (!route) return <p className="note">{form.where}</p>;
  // 기한이 지나면 홈택스에서 고르는 메뉴가 다르다.
  const late = !form.settled && /^(vat|income)/.test(form.id) && today > form.due;
  const path = !form.settled && today > form.due ? route[0].replace("정기신고", "기한후신고") : route[0];
  return <><p className="filing-path">
    <b>홈택스</b> → {path}{form.id === "deduction" && !form.settled && " (회사에서 간편제출을 쓰는 경우)"}{" "}
    <a className="text-link" href={route[1]} target="_blank" rel="noreferrer">국세청 안내</a>
  </p>
  <a className="button weak" href="https://hometax.go.kr" target="_blank" rel="noreferrer">홈택스 열기<ExternalLink size={18} aria-hidden /></a>
  {late && <p className="note">이미 신고했는데 빠뜨린 공제가 있다면 {Number(form.due.slice(0, 4)) + 5}년 {day(form.due)}까지 경정청구로 돌려받을 수 있어요. 덜 냈다면 수정신고로 고치세요.</p>}
  {form.settled ? <p className="note">{form.settled === "wait" && "5월 1일부터 신고할 수 있어요. "}회사가 낸 연말정산 내역을 불러온 뒤, 아래에서 달라진 공제만 고치세요.</p>
    : form.id !== "deduction" && <p className="note">{hasFile ? "아래 숫자를 복사해 홈택스 칸에 붙여 넣으세요." : "홈택스는 PDF를 신고서로 받지 않아요. 아래 숫자를 복사해 홈택스 칸에 붙여 넣으세요."}</p>}</>;
}

function Detail({ forms, form, stamp, blanks, hasReport }: { forms: FormView[]; form: FormView; stamp: string; blanks: Missing[]; hasReport: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const kind = form.settled ? "settled" : deadlineKind(form.id);
  const pending = form.missing.find(item => item.key === "ocr");
  const { box } = useBox();
  const url = fileUrl(box, `/api/forms/${form.id}.pdf`);
  const guess = box.mode === "personal" && calculatePersonal(box.personal).freelanceGuess;
  const hasIncomeFile = !box.shared && form.id === "income-simple" && !form.estimateOnly;
  const hasFile = !box.shared && (form.id === "vat" || form.id === "vat-simple");
  const hasOwnerFile = !box.shared && form.id === "income" && !form.estimateOnly;
  // 홈택스에 올릴 때 이름을 물으면 같은 화면에서 두 번 묻지 않는다.
  const [asksName, setAsksName] = useState(false);
  const missing = hasIncomeFile && asksName ? blanks.filter(item => item.key !== "name") : blanks;
  const canSend = hasFile || hasIncomeFile || hasOwnerFile;
  const profile = missing.filter(item => item.kind === "profile");
  const print = () => {
    const target = frame.current;
    // 휴대폰처럼 미리보기가 없는 화면에서는 PDF를 새 창으로 연다.
    if (!target || target.offsetParent === null) { window.open(url, "_blank", "noopener"); return; }
    // 사파리는 PDF 미리보기의 인쇄를 조용히 무시하고, 파이어폭스는 막을 때 오류를 던진다.
    try {
      if (/safari/i.test(navigator.userAgent) && !/chrom|crios|fxios|edg|android/i.test(navigator.userAgent)) throw new Error("no print");
      target.contentWindow!.focus();
      target.contentWindow!.print();
    } catch {
      window.open(url, "_blank", "noopener");
      toast("새 탭에 연 서식에서 인쇄해 주세요. 탭이 열리지 않았다면 'PDF 받기'를 눌러 주세요.");
    }
  };
  return (
    <div className="form-detail">
      <div className="form-side">
        <header className="card">
          <h1>{form.title}</h1><Link className="text-link" to="/workflow/filing">신고 판본 보관·차액 비교</Link>
          {!form.result && (form.id === "income-simple" || form.id === "deduction") && <IncomeCorrection />}
          {form.result && <p className="form-result">{pending ? "확인 전 자료 제외 · 예상 " : form.estimateOnly ? "예상 " : ""}{form.result.label} <b>{won(form.result.amount)}</b></p>}
          {form.result && form.missing.some(item => item.key === "sales") && !box.business.entries.length && <p className="note">자료를 올리면 계산돼요. 판 것도 산 것도 없었다면 0원으로 신고해요.</p>}
          {kind === "exempt-status" && <p>부가세는 없고 종합소득세는 따로 신고해요.</p>}
          <p className="note"><Deadline date={form.due} kind={kind} /></p>
          {form.result && <LateNote late={box.mode === "business" ? lateBusiness(box.business, form.id, box.today) : box.personal.filed?.[box.personal.year] !== undefined ? null : latePersonal(calculatePersonal(box.personal), box.today)} refund={/환급|돌려받/.test(form.result.label)} />}
          {!canSend && <FilingPath form={form} hasFile={false} />}
        </header>
        {form.estimateOnly && <p className="alert">{form.id === "income-simple" ? guess ? "프리랜서 수입을 통장에 받은 돈으로 어림해 예상액만 보여 드려요. 사업소득 원천징수영수증을 올리면 신고서를 만들어요." : `단순경비율을 쓸 수 없어 예상액만 보여 드려요. ${form.where}에서 직접 신고해 주세요.` : "신고서 작성에 필요한 내용을 아래에서 확인하세요."}</p>}
        <Remaining form={form} fields={missing} hasReport={hasReport} />
        {missing.length > 0 && (
          <section className="card missing" aria-label="신고서 빈칸">
            <ul>
              {profile.length > 0 && <MissingProfile items={profile} />}
              {missing.filter(item => item.kind !== "profile").map(item => <MissingItem key={item.key} item={item} />)}
            </ul>
          </section>
        )}
        {hasFile && <EfilePanel />}
        {hasIncomeFile && <IncomeEfilePanel onAskName={setAsksName} />}
        {hasOwnerFile && <OwnerEfilePanel />}
        {!form.estimateOnly && <div className="form-actions">
          <button type="button" className={canSend ? "button big quiet" : "button big"} onClick={print}><Printer size={20} aria-hidden /> 서식 인쇄</button>
          <a className="button big quiet" href={`${url}&download=1`}><Download size={20} aria-hidden /> PDF 받기</a>
          <a className="button big quiet only-small" href={url} target="_blank" rel="noreferrer">서식 보기</a>
        </div>}
        <Downloads forms={forms} />
        {canSend && <section className="card by-hand"><h2>직접 적기</h2><FilingPath form={form} hasFile /></section>}
        {form.lines.length > 0 && <Lines key={stamp} form={form} />}
        {form.id === "exempt-status" && !form.estimateOnly && !box.shared && <ExemptFilePanel />}
        {form.notes.length > 0 && <Notes notes={form.notes} />}
      </div>
      {!form.estimateOnly && <figure className="card form-paper">
        <iframe ref={frame} key={stamp} src={`${url}&v=${stamp}#toolbar=0&navpanes=0&view=FitH`} title={`${form.title} 공식 서식`} />
        <figcaption>{form.official}</figcaption>
      </figure>}
    </div>
  );
}

/** 확인할 것을 먼저, 알아 둘 것을 뒤에. 바로 고칠 수 있으면 버튼을 글 아래에 둔다. */
function Notes({ notes }: { notes: string[] }) {
  const mark = "검토 필요: ";
  const checks = notes.filter(note => note.startsWith(mark));
  const rest = notes.filter(note => !note.startsWith(mark));
  const list = (title: string, rows: string[]) => rows.length > 0 && <>
    <h2>{title}</h2>
    <ul>{rows.map(note => <li key={note}><p>{note.replace(mark, "")}</p><ReviewLinks reasons={[note]} /></li>)}</ul>
  </>;
  return <section className="card notes" tabIndex={-1} aria-label="계산 근거">
    {list("확인할 점", checks)}{list("알아 두세요", rest)}
  </section>;
}

function Downloads({ forms }: { forms: FormView[] }) {
  const { box } = useBox();
  const pdf = forms.filter(item => !item.estimateOnly).length;
  return <div className="form-downloads" role="group" aria-label="지금 장부 내려받기">
    {pdf > 1 && <a className="button quiet" href={fileUrl(box, "/api/forms.pdf?download=1")} aria-label="신고서 PDF 모두 받기"><Download size={18} aria-hidden />전체 PDF</a>}
    <a className="button quiet" href={fileUrl(box, "/api/export.xlsx")} aria-label="장부·계산 엑셀로 받기"><FileSpreadsheet size={18} aria-hidden />엑셀</a>
    <a className="button quiet" href={fileUrl(box, "/api/bundle.zip")} title={`엑셀${pdf ? " · 신고서 PDF" : ""} · 월별 원본`}
      aria-label={`세무사용 묶음 받기 · 엑셀${pdf ? ", 신고서 PDF" : ""}, 월별 원본`}><FileArchive size={18} aria-hidden />세무사용 묶음</a>
  </div>;
}

// 공식 이름은 아래 카드에 그대로 있다. 고르는 줄에서는 한눈에 다 보이는 것이 먼저다.
const TAB: Record<string, string> = {
  vat: "부가세", "vat-simple": "부가세", "sales-invoices": "매출 세금계산서", "purchase-invoices": "매입 세금계산서", "card-slips": "카드·현금영수증",
  "exempt-status": "사업장현황", income: "종합소득세", "income-simple": "종합소득세", ledger: "간편장부", deduction: "연말정산",
};

export function FormsPage() {
  const { box } = useBox();
  const { report } = useUpload();
  const { id } = useParams();
  const forms = useMemo(() => {
    if (box.mode === "personal") return personalForms(box.personal, box.today);
    const list = businessForms(box.business);
    // 첨부 서식이나 이미 끝난 부가세보다 홈에서 본 신고서를 먼저 연다.
    const first = businessFilings(box.business, box.today)[0]?.form;
    const main = list.find(item => item.id === first);
    return main && main !== list[0] ? [main, ...list.filter(item => item !== main)] : list;
  }, [box]);
  const form = forms.find((item) => item.id === id) ?? forms[0];
  // 값이 바뀔 때만 미리보기를 다시 그린다.
  const [stamp, setStamp] = useState("0");
  const seen = useRef(box);
  useEffect(() => {
    if (seen.current === box) return;
    seen.current = box;
    setStamp(String(Date.now()));
  }, [box]);
  if (!form) return <div className="page"><p className="nothing">이 기간에 해당하는 신고서가 없어요. <Link className="text-link" to="/settings">신고 기간 확인</Link></p><Downloads forms={forms} /></div>;
  const fields = form.missing.filter(item => item.kind !== "review" && item.kind !== "upload" &&
    !(box.mode === "business" && item.kind === "answer" && box.business.answers[item.key as "vatPrepaid"] == null && noticeAhead(box.business, item.key, box.today)));
  // 부가세 신고 파일에는 업종코드가 꼭 필요하다. 신고할 때가 되면 설정까지 가지 않고 여기서 묻는다.
  if (form.id === "vat" && !box.shared && box.today > vatPeriod(box.business).end && !/^\d{6}$/.test(box.business.profile.industryCode.replace(/\D/g, "")))
    fields.push({ kind: "profile", key: "industryCode", label: "업종코드" });
  const hasReport = !!report?.results.some(item => item.status === "failed" || item.reason === "password");
  return (
    <div className="page wide filing-page">
      {hasReport && <UploadReportCard />}
      {forms.length > 1 && <nav className="chips wrap form-tabs" aria-label="신고서 고르기">
        {forms.map((item) => <Link key={item.id} to={`/forms/${item.id}`} replace className="chip" title={item.title} aria-current={item.id === form.id ? "page" : undefined}>{TAB[item.id] ?? item.title}</Link>)}
      </nav>}
      <Detail key={form.id} forms={forms} form={form} stamp={stamp} blanks={fields} hasReport={hasReport} />
    </div>
  );
}
