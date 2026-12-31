import { CheckCircle2, ChevronRight, CircleAlert, Files, Plus, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { isSaleOverlap, needsCheck, SALES_INCLUDED } from "@taxflow/tax-core";
import { homeCashMonths, inHomeCash } from "../lib/sales";
import { FileCorrection } from "./review";
import { won } from "../lib/format";
import { useBox } from "../lib/box";
import { type UploadResult, useUpload } from "../lib/upload";

/** 처음 화면의 큰 올리기 단추 */
export function UploadHero({ title, hint }: { title: string; hint: string }) {
  const { pick, busy, progress } = useUpload();
  return (
    <button type="button" className="upload-hero" onClick={pick} disabled={busy > 0}>
      <strong role="status">{progress || title}</strong>
      <span>{busy ? "글자를 읽고 있어요. 사진은 한 장에 몇 초 걸려요." : hint}</span>
      <span className="button big wide" aria-hidden>{busy ? "읽는 중" : "사진·파일 고르기"}</span>
      {busy > 0 && <span className="progress" aria-hidden />}
    </button>
  );
}

export function UploadButton() {
  const { pick, busy, progress } = useUpload();
  return (
    <button type="button" className="upload-bar" onClick={pick} disabled={busy > 0}>
      <Plus size={24} aria-hidden />
      <strong role="status">{progress || "자료 올리기"}</strong>
      <span>{busy ? "" : "사진·PDF·엑셀·ZIP·폴더 끌어놓기"}</span>
      {busy > 0 && <span className="progress" aria-hidden />}
    </button>
  );
}

function Password({ rows, retry, busy }: { rows: UploadResult[]; retry: (password: string) => void; busy: boolean }) {
  if (!rows.length) return null;
  return <div className="block">
    <strong>{rows.some(item => item.message.includes("맞지 않아요")) ? "암호가 맞지 않아요" : `암호가 필요한 파일 ${rows.length}개`}</strong>
    <p>{rows.map(item => item.name).join(", ")}</p>
    <form className="inline-form" autoComplete="off" onSubmit={event => {
      event.preventDefault();
      const field = event.currentTarget.querySelector("input")!;
      retry(field.value);
      field.value = "";
    }}>
      <input type="password" aria-label="파일 암호" placeholder="파일 암호" autoComplete="off" required />
      <button className="button" type="submit" disabled={busy}>모두 다시 읽기</button>
    </form>
    <p className="note">보통 생년월일 6자리나 사업자등록번호 10자리예요.</p>
  </div>;
}

/** 방금 올린 것의 결과. 잘 된 건 한 줄로, 못 읽은 것만 이름을 밝힌다. */
export function UploadReportCard() {
  const { report, dismiss, send, hometax, busy } = useUpload();
  const { box } = useBox();
  const card = useRef<HTMLElement>(null);
  useEffect(() => {
    if (report?.hometax && document.hidden) card.current?.scrollIntoView({ block: "nearest" });
  }, [report?.hometax]);
  if (!report) return null;
  const { results, gain } = report;
  const ids = new Set(results.filter(r => r.status === "check" || r.status === "done").map(r => r.docId));
  const rows = box.mode === "business" ? box.business.entries : [];
  const cash = homeCashMonths(rows);
  const newCash = homeCashMonths(rows.filter(e => e.docIds.some(id => ids.has(id))));
  const included = rows.filter(e => e.check === SALES_INCLUDED && (e.docIds.some(id => ids.has(id)) || inHomeCash(e,newCash)));
  const onlyCash = included.every(e => inHomeCash(e,cash));
  const overlaps = new Map<string,number>();
  for (const row of rows) if (isSaleOverlap(row)) {
    for (const id of row.docIds) overlaps.set(id,(overlaps.get(id) ?? 0)+1);
  }
  // 파일별 중복 안내 대신 묶음 전체에서 한 번만 알린다. 읽지 못한 줄 등 다른 안내는 남긴다.
  const messageOf = (item: UploadResult) => included.length
    ? item.message.replace(/ · 다른 매출 자료와 겹친 \d+건은 한 번만 셈했어요/g, "") : item.message;
  const bad = results.filter((item) => item.status === "failed" && item.reason !== "password");
  const locked = results.filter(item => item.reason === "password" && !report.hometax?.includes(item));
  const downloaded = report.hometax?.filter(item => item.reason === "password") ?? [];
  const review = new Map<string, string[]>();
  for (const item of results) {
    if (item.status !== "check") continue;
    const n = item.docId && overlaps.get(item.docId);
    const message = n && item.message.includes(`확인 전 ${n}건`) && !item.message.includes("읽지 못한") &&
      !box.business.docs.some(doc => doc.id === item.docId && "issue" in doc && doc.issue)
      ? `겹칠 수 있는 ${n}건은 확인할 때까지 뺐어요.` : messageOf(item);
    const names = review.get(message);
    if (names) names.push(item.name);
    else review.set(message, [item.name]);
  }
  const checkIds = new Set(results.filter(item => item.status === "check").map(item => item.docId));
  const pending = (box.mode === "personal" ? [...box.personal.pays, ...box.personal.items] : rows)
    .some(row => needsCheck(row) && row.docIds.some(id => checkIds.has(id)));
  const good = results.filter((item) => item.status === "done");
  const same = results.filter((item) => item.status === "same").length;
  return (
    <section className="card report" aria-live="polite" tabIndex={-1} ref={card}>
      <button type="button" className="icon-button" onClick={dismiss} aria-label="결과 닫기"><X size={20} /></button>
      <Password rows={locked} busy={!!busy} retry={password => void send(report.locked, password)} />
      {hometax?.on && <Password rows={downloaded} busy={hometax.busy} retry={password => void hometax.unlock(password)} />}
      {good.length > 0 && (
        <p className="report-line good">
          <CheckCircle2 size={22} aria-hidden />
          <span>
            <strong>{included.length && review.size ? `파일 ${ids.size}개를 읽었어요` : good.length === 1 ? messageOf(good[0]!) || "읽었어요" : `${good.length}개를 읽어서 넣었어요`}</strong>
            {gain >= 1 && (box.mode === "personal" || box.business.profile.taxpayer === "general") &&
              <em>예상 {box.mode === "personal" ? "소득세" : "부가세"} 부담이 {won(gain)} 줄었어요</em>}
          </span>
        </p>
      )}
      {included.length > 0 && <p className="report-line"><Files size={22} aria-hidden /><span>
        {onlyCash ? "홈택스 현금영수증과" : "다른 매출 자료와"} 겹친 {included.length}건은 한 번만 셈했어요
      </span></p>}
      {[...review].map(([message, names]) => (
        <p className="report-line pending" key={message}>
          <CircleAlert size={22} aria-hidden /><span><strong>{names.join(", ")}</strong>{message}</span>
        </p>
      ))}
      {review.size > 0 && <Link className="text-link" to={pending ? "/files?show=review" : "/files?show=docs"} onClick={dismiss}>{pending ? "원본 확인하기" : "파일 확인하기"}</Link>}
      {same > 0 && <p className="report-line"><Files size={22} aria-hidden /><span>이미 올린 파일 {same}개는 다시 넣지 않았어요</span></p>}
      {bad.map((item, index) => (
        <p className="report-line bad" key={`${item.name}-${index}`}>
          <CircleAlert size={22} aria-hidden />
          <span><strong>{item.name}</strong>{item.message} <FileCorrection doc={box[box.mode!].docs.find(d => d.id === item.docId)} /></span>
        </p>
      ))}
      {report.retry.length > 0 && <button type="button" className="button quiet" onClick={() => void send(report.retry)}>실패한 {report.retry.length}개 다시 올리기</button>}
      {bad.some(item => item.docId) && <Link className="text-link" to="/files?show=docs">읽지 못한 파일 확인</Link>}
      {good.length > 0 && !review.size && <Link className="text-link" to="/files">올린 자료 보기</Link>}
    </section>
  );
}

/** 업로드 알림을 닫아도 검토할 자료가 남아 있으면 다시 찾을 수 있게 한다. */
export function ReviewNotice() {
  const { box } = useBox();
  const personal = box.mode === "personal";
  const rows = personal ? [...box.personal.pays, ...box.personal.items] : box.business.entries;
  const pending = rows.filter(needsCheck).length;
  const manual = !personal && box.business.entries.some(row => row.check && row.manual && !row.docIds.length);
  const docs = (personal ? box.personal.docs : box.business.docs).filter((doc) => doc.unsure || doc.status === "failed");
  const { report } = useUpload();
  if ((!pending && !docs.length) || report?.results.some((item) => item.status === "check")) return null;
  return (
    <Link className="review-link" to={pending ? "/files?show=review" : "/files?show=docs"}>
      <CircleAlert size={21} aria-hidden />
      <span>{pending ? `${manual ? "거래" : "원본"} 확인 ${pending}건` : `파일 확인 ${docs.length}개`}</span>
      <ChevronRight size={20} aria-hidden />
    </Link>
  );
}
