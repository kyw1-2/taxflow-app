import { Camera, CheckCircle2, CircleAlert, Files, Plus, X } from "lucide-react";
import { Link } from "react-router-dom";
import { won } from "../lib/format";
import { useBox } from "../lib/box";
import { useUpload } from "../lib/upload";

/** 처음 화면의 큰 올리기 단추 */
export function UploadHero({ title, hint }: { title: string; hint: string }) {
  const { pick, busy, progress } = useUpload();
  return (
    <button type="button" className="upload-hero" onClick={pick} disabled={busy > 0}>
      <span className="upload-icon"><Camera size={34} strokeWidth={1.8} aria-hidden /></span>
      <strong role="status">{progress || title}</strong>
      <span>{busy ? "글자를 읽고 있어요. 사진은 한 장에 몇 초 걸려요." : hint}</span>
      {busy > 0 && <span className="progress" aria-hidden />}
    </button>
  );
}

export function UploadButton() {
  const { pick, busy, progress } = useUpload();
  return (
    <button type="button" className="upload-bar" onClick={pick} disabled={busy > 0}>
      <Plus size={24} aria-hidden />
      <strong role="status">{progress || "영수증·자료 올리기"}</strong>
      <span>{busy ? "" : "사진, PDF, 엑셀을 끌어다 놓아도 돼요"}</span>
      {busy > 0 && <span className="progress" aria-hidden />}
    </button>
  );
}

/** 방금 올린 것의 결과. 잘 된 건 한 줄로, 못 읽은 것만 이름을 밝힌다. */
export function UploadReportCard() {
  const { report, dismiss, send } = useUpload();
  const { box } = useBox();
  if (!report) return null;
  const { results, gain } = report;
  const bad = results.filter((item) => item.status === "failed");
  const review = results.filter((item) => item.status === "check");
  const good = results.filter((item) => item.status === "done");
  const same = results.filter((item) => item.status === "same").length;
  return (
    <section className="report" aria-live="polite">
      <button type="button" className="icon-button" onClick={dismiss} aria-label="결과 닫기"><X size={20} /></button>
      {good.length > 0 && (
        <p className="report-line good">
          <CheckCircle2 size={22} aria-hidden />
          <span>
            <strong>{good.length === 1 ? good[0]!.message || "읽었어요" : `${good.length}개를 읽어서 넣었어요`}</strong>
            {gain >= 1 && <em>{box.mode === "personal" ? "돌려받을 돈" : "부가세"} {won(gain)} {box.mode === "personal" ? "늘었어요" : "줄었어요"}</em>}
          </span>
        </p>
      )}
      {review.map((item, index) => (
        <p className="report-line pending" key={`${item.name}-${index}`}>
          <CircleAlert size={22} aria-hidden /><span><strong>{item.name} · 확인 필요</strong>{item.message}</span>
        </p>
      ))}
      {review.length > 0 && <Link className="text-link" to="/files?show=review" onClick={dismiss}>원본 확인하기</Link>}
      {same > 0 && <p className="report-line"><Files size={22} aria-hidden /><span>이미 올린 파일 {same}개는 한 번만 셈했어요</span></p>}
      {bad.map((item, index) => (
        <p className="report-line bad" key={`${item.name}-${index}`}>
          <CircleAlert size={22} aria-hidden />
          <span><strong>{item.name}</strong>{item.message}</span>
        </p>
      ))}
      {report.retry.length > 0 && <button type="button" className="button quiet" onClick={() => void send(report.retry)}>실패한 {report.retry.length}개 다시 올리기</button>}
      {bad.some(item => item.docId) && <Link className="text-link" to="/files?show=docs">읽지 못한 파일 확인</Link>}
      {good.length > 0 && !review.length && <Link className="text-link" to="/files">넣은 자료 보기</Link>}
    </section>
  );
}

/** 업로드 알림을 닫아도 검토할 자료가 남아 있으면 다시 찾을 수 있게 한다. */
export function ReviewNotice() {
  const { box } = useBox();
  const personal = box.mode === "personal";
  const rows = personal ? [...box.personal.pays, ...box.personal.items] : box.business.entries;
  const pending = rows.filter((row) => row.check).length;
  const docs = (personal ? box.personal.docs : box.business.docs).filter((doc) => doc.unsure || doc.status === "failed");
  const { report } = useUpload();
  if ((!pending && !docs.length) || report?.results.some((item) => item.status === "check")) return null;
  return (
    <Link className="review-link" to={pending ? "/files?show=review" : "/files?show=docs"}>
      <CircleAlert size={21} aria-hidden />
      <span>{pending ? `원본 확인 전 ${pending}건을 계산에서 제외했어요` : `파일 ${docs.length}개의 인식 결과를 확인해 주세요`}</span>
      <b>확인하기</b>
    </Link>
  );
}
