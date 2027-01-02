import { useState,useEffect } from "react";
import { viewedPeriod } from "@taxflow/tax-core";
import { Link } from "react-router-dom";
import { useBox,call } from "../../lib/box";
import { won,comma } from "../../lib/format";
import { useWorkflowQuery } from "./useWorkflowQuery";

type Cell={key:string;no:string;label:string;amount?:number;tax?:number};
type Source={sha256:string;name:string;size:number};
type Result={label:string;amount:number};
type Status="draft"|"userReported"|"receiptAttached";
type Snapshot={id:string;title:string;period:string;status:Status;createdAt:string;formCells:Cell[];sourceRefs:Source[];result:Result|null;digest:string;heldReasonIDs:string[];engineVersion:string;ruleVersion:string};
type FilingView={revision:string;period:string;snapshots:Snapshot[];forms:{id:string;title:string;result:Result|null;estimateOnly:boolean;held:number}[];sources:Source[]};
type Diff={saved:Snapshot;sourceChanges:{removed:Source[];added:Source[]};comparable:boolean;reason?:string;cells?:{key:string;label:string;no:string;before:Cell|null;after:Cell|null;amountDelta:number|null;taxDelta:number|null}[];currentResult?:Result|null;resultDelta?:number|null;resultDeltaMeaning?:string|null;estimateOnly?:boolean;heldReasons?:string[]};
const statusLabel={draft:"준비한 초안",userReported:"직접 신고했다고 기록",receiptAttached:"접수 관련 자료를 선택"};
export function FilingSnapshots(){
  const {box,act}=useBox(),{data,error,reload}=useWorkflowQuery<FilingView>("/api/filing-snapshots");
  const [form,setForm]=useState(""),[status,setStatus]=useState<Status>("draft"),[receipt,setReceipt]=useState(""),[diff,setDiff]=useState<Diff|null>(null),[diffError,setDiffError]=useState(""),[busy,setBusy]=useState(false),[remove,setRemove]=useState("");
  useEffect(()=>{setDiff(null);setDiffError("");},[box]);
  const selected=data?.forms.find(f=>f.id===form);
  const save=async()=>{
    if(!data||!selected||busy)return;
    setBusy(true);setDiff(null);
    try{await act("POST","/api/filing-snapshots",{revision:data.revision,id:crypto.randomUUID(),formId:form,status,...(status==="receiptAttached"?{receiptHash:receipt}:{})},"신고 판본을 보관했어요.");}finally{setBusy(false);}
  };
  const compare=async(id:string)=>{
    setDiff(null);setDiffError("");
    try{setDiff(await call<Diff>("GET",`/api/filing-snapshots/${id}/diff`,undefined,box.mode,undefined,viewedPeriod(box)));}
    catch(e){setDiffError((e as Error).message);}
  };
  return <div className="workflow-stack">
    <section className="card">
      <h2>신고 판본 보관과 차액</h2>
      <p className="note">당시 준비한 신고서의 숫자와 장부에 기록된 원본 해시를 별도로 보관해요. 실제 파일 검증은 백업 검사에서 확인하세요. 실제 신고하거나 접수 여부를 확인하지 않아요. 현재 원장과 신고판본은 서로 덮어쓰지 않아요.</p>
      {error?<p role="alert">{error} <button className="button quiet" onClick={reload}>다시 읽기</button></p>:!data?<p role="status">판본을 읽는 중…</p>:<>
        <p>현재 신고기간 <strong>{data.period}</strong></p>
        <label className="field"><span>보관할 신고서</span><select value={form} onChange={e=>setForm(e.target.value)}><option value="">서식 선택</option>{data.forms.map(f=><option key={f.id} value={f.id}>{f.title}</option>)}</select></label>
        {selected&&<p>{selected.result?`${selected.result.label} ${won(selected.result.amount)}`:"결과 금액 없음"} · {selected.estimateOnly?"예상 값":"서식 현재 값"} · 확인할 항목 {selected.held}개</p>}
        <label className="field"><span>이 판본의 구분</span><select value={status} onChange={e=>setStatus(e.target.value as Status)}>{Object.entries(statusLabel).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
        {status==="receiptAttached"&&<label className="field"><span>보관함의 접수 관련 파일 (자동 접수 확인 아님)</span><select value={receipt} onChange={e=>setReceipt(e.target.value)}><option value="">자료 선택</option>{data.sources.map(s=><option key={s.sha256} value={s.sha256}>{s.name}</option>)}</select></label>}
        <button className="button" disabled={!selected||busy||status==="receiptAttached"&&!receipt} onClick={()=>void save()}>현재 판본 고정하여 보관</button>
        <Link className="text-link" to="/forms">신고서 내용 확인</Link>
      </>}
    </section>
    {data&&<section className="card"><h2>저장한 판본 ({data.snapshots.length})</h2>
      {!data.snapshots.length?<p className="note">아직 저장한 판본이 없어요. 기존 신고 완료 메모는 실제 판본으로 만들어지지 않아요.</p>:data.snapshots.slice().reverse().map(s=><div className="workflow-row" key={s.id}>
        <div><strong>{s.title} · {s.period}</strong><p className="note">{statusLabel[s.status]} · {new Date(s.createdAt).toLocaleString("ko-KR")} · {s.formCells.length}개 숫자 · {s.sourceRefs.length}개 자료 · 미결 {s.heldReasonIDs.length}개</p></div>
        <div className="workflow-actions"><button className="button quiet" onClick={()=>void compare(s.id)}>현재와 비교</button>{remove===s.id?<><button className="button quiet" onClick={()=>void act("DELETE",`/api/filing-snapshots/${s.id}`,{revision:data.revision,confirm:true},"판본을 지웠어요.").then(ok=>{if(ok){setRemove("");setDiff(null);}})}>판본만 삭제 확인</button><button className="text-link" onClick={()=>setRemove("")}>취소</button></>:<button className="text-link" onClick={()=>setRemove(s.id)}>판본 삭제…</button>}</div>
      </div>)}
    </section>}
    {diffError&&<p role="alert">{diffError}</p>}
    {diff&&<section className="card" aria-live="polite">
      <h2>{diff.saved.title} · 저장 판본과 현재</h2>
      <p className="note">저장한 엔진 {diff.saved.engineVersion} · {diff.saved.ruleVersion} · 판본 해시 <code>{diff.saved.digest.slice(0,12)}…</code>. 변경 후 다시 비교를 누르면 최신 값으로 읽어요.</p>
      {!diff.comparable?<p role="status">{diff.reason}</p>:<>
        <p>저장 {diff.saved.result?won(diff.saved.result.amount):"미확인"} → 현재 {diff.currentResult?won(diff.currentResult.amount):"미확인"} · 차액 {diff.resultDelta!=null?won(diff.resultDelta):"서식 결과 구분이 달라 비교 불가"}{diff.resultDeltaMeaning?` (${diff.resultDeltaMeaning})`:""}</p>
        {diff.estimateOnly&&<p className="note">현재 서식은 예상 계산이에요.</p>}
        <div className="workflow-scroll"><table><thead><tr><th>항목</th><th>보관 금액/세액</th><th>현재 금액/세액</th><th>차이</th></tr></thead><tbody>{diff.cells?.map(c=><tr key={c.key}><td>{c.no} {c.label}</td><td>{c.before?`${c.before.amount!=null?comma(c.before.amount):"—"} / ${c.before.tax!=null?comma(c.before.tax):"—"}`:"항목 없음"}</td><td>{c.after?`${c.after.amount!=null?comma(c.after.amount):"—"} / ${c.after.tax!=null?comma(c.after.tax):"—"}`:"항목 없음"}</td><td>{c.amountDelta!=null?comma(c.amountDelta):"—"} / {c.taxDelta!=null?comma(c.taxDelta):"—"}</td></tr>)}</tbody></table></div>
        {!diff.cells?.length&&<p>바뀐 숫자 항목이 없어요.</p>}
      </>}
      <p>새 자료 {diff.sourceChanges.added.length}개 · 현재 없는 기존 자료 {diff.sourceChanges.removed.length}개</p>
      {diff.sourceChanges.added.map((s,i)=><p key={s.sha256+i}>추가: {s.name}</p>)}{diff.sourceChanges.removed.map((s,i)=><p key={s.sha256+i}>연결 원본 없음: {s.name} ({s.sha256.slice(0,8)}…)</p>)}
      <p className="note">파일은 별도로 보관하며 판본 삭제는 원본 파일 삭제와 다릅니다. 삭제된 원본의 이름·해시는 판본에만 남고 원본 재구성을 보장하지 않아요.</p>
    </section>}
  </div>;
}
