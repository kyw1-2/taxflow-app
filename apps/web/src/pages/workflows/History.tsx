import { useWorkflowQuery } from "./useWorkflowQuery";
type Event={id:string;at:string;kind:"edit"|"upload"|"restore"|"undo"|"workflow";before:{docs:number;rows:number};after:{docs:number;rows:number};targetIds:string[];moreTargets:number;evidenceRefs:string[];beforeDigest:string;afterDigest:string};
const kinds={edit:"장부 변경",upload:"자료 등록",restore:"백업 복원",undo:"되돌리기",workflow:"작업대 변경"};
export function History(){
  const {data,error,reload}=useWorkflowQuery<{events:Event[];discarded:number}>("/api/workflows/history");
  return <section className="card"><h2>최근 변경 이력</h2><p className="note">최대 150건의 변경 시각과 행/자료 수, 일부 식별번호의 해시를 보관합니다. 원본 내용이나 개인번호는 기록하지 않으며 법정 감사 인증이 아니에요.</p>
    {error?<p role="alert">{error} <button className="button quiet" onClick={reload}>다시 읽기</button></p>:!data?<p role="status">변경을 읽는 중…</p>:<>
      {!!data.discarded&&<p className="note">보관 한도보다 오래된 {data.discarded}건은 기록되지 않아요.</p>}
      {!data.events.length&&<p>아직 기록한 변경이 없어요.</p>}
      {data.events.slice().reverse().map(e=><details className="workflow-row" key={e.id}><summary><strong>{kinds[e.kind]} · {new Date(e.at).toLocaleString("ko-KR")}</strong> · 자료 {e.before.docs}→{e.after.docs}, 항목 {e.before.rows}→{e.after.rows}</summary>
        <p>변경 항목 {e.targetIds.length+e.moreTargets}개 · 원본 해시 {e.evidenceRefs.length}개</p><p className="note">전 {e.beforeDigest.slice(0,12)}… → 후 {e.afterDigest.slice(0,12)}…</p>{e.targetIds.length>0&&<p className="workflow-break">항목 번호: {e.targetIds.join(", ")}</p>}
      </details>)}
    </>}
  </section>;
}
