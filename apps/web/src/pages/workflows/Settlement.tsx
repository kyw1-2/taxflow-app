import { useState,type FormEvent } from "react";
import { useBox } from "../../lib/box";
import { won } from "../../lib/format";
import { useWorkflowQuery } from "./useWorkflowQuery";
import { toast } from "sonner";
type Fact={id:string;date:string;direction:"in"|"out";amount:number;sourceHash?:string;rowLocator?:string;accountSuffix?:string;note?:string;remaining:number;confirmed:number;reviewReserved:number;sourcePresent:boolean|null};
type Entry={id:string;date:string;merchant:string;direction:"sale"|"purchase";total:number;remaining:number;reviewReserved:number};
type Link={id:string;factId:string;entryId:string;cash:number;fee:number;entryDate:string|null;entryName:string|null;status:"linked"|"review"};
type State={revision:string;facts:Fact[];links:Link[];entries:Entry[];sources:{hash:string;name:string}[];months:{month:string;in:number;out:number;sales:number;purchases:number;pending:number}[]};
export function Settlement(){
  const {box,act}=useBox();
  const {data,error,reload}=useWorkflowQuery<State>("/api/workflows/settlement");
  const [date,setDate]=useState(box.today),[direction,setDirection]=useState<"in"|"out">("in"),[amount,setAmount]=useState(""),[source,setSource]=useState(""),[locator,setLocator]=useState(""),[suffix,setSuffix]=useState(""),[bulk,setBulk]=useState(""),[factId,setFact]=useState(""),[entryId,setEntry]=useState(""),[cash,setCash]=useState(""),[fee,setFee]=useState(""),[feeSource,setFeeSource]=useState(""),[confirm,setConfirm]=useState("");
  const f=data?.facts.find(x=>x.id===factId);
  const e=data?.entries.find(x=>x.id===entryId);
  const send=(action:object,message:string)=>data?act("POST","/api/workflows/settlement/action",{revision:data.revision,...action},message):Promise.resolve(false);
  const add=async(event:FormEvent)=>{
    event.preventDefault();
    if(await send({kind:"add-facts",facts:[{id:crypto.randomUUID(),date,direction,amount:Number(amount),...(source?{sourceHash:source,rowLocator:locator}:{}),...(suffix?{accountSuffix:suffix}:{})}]},"입출금 사실을 보관했어요.")){setAmount("");setLocator("");}
  };
  const addBulk=async()=>{
    const rows=bulk.trim().split(/\r?\n/).map(line=>line.split(",").map(s=>s.trim()));
    if(!source||!rows.length||rows.some(r=>r.length!==4||!/^20\d{2}-\d{2}-\d{2}$/.test(r[0]!)||!["in","out"].includes(r[1]!)||!/^\d+$/.test(r[2]!)||!r[3])){toast.error("원본과 날짜,in/out,원 단위 금액,행 위치 형식을 확인해 주세요.");return;}
    if(await send({kind:"add-facts",facts:rows.map(([date,direction,amount,rowLocator])=>({id:crypto.randomUUID(),date,direction,amount:Number(amount),sourceHash:source,rowLocator,...(suffix?{accountSuffix:suffix}:{})}))},"선택한 원본의 은행 행을 담았어요."))setBulk("");
  };
  return <div className="workflow-stack">
    <section className="card"><h2>입출금·정산 대조</h2><p className="note">입출금은 매출·비용과 별개 사실이에요. 부분 입금, 여러 정산, 수수료 근거를 연결해도 세무 원장을 추가하거나 공급일·세액을 바꾸지 않아요.</p>
      {error?<p role="alert">{error} <button className="button quiet" onClick={reload}>다시 읽기</button></p>:!data?<p role="status">은행 행을 읽는 중…</p>:<>
        <form className="workflow-stack" onSubmit={add}><div className="grid">
          <label className="field"><span>실제 입출금일</span><input type="date" required value={date} onChange={e=>setDate(e.target.value)}/></label>
          <label className="field"><span>방향</span><select value={direction} onChange={e=>setDirection(e.target.value as "in"|"out")}><option value="in">입금</option><option value="out">출금</option></select></label>
          <label className="field"><span>실제 원 단위 금액</span><input type="number" min="1" step="1" required value={amount} onChange={e=>setAmount(e.target.value)}/></label>
          <label className="field"><span>계좌 끝 4자리 (선택)</span><input inputMode="numeric" pattern="[0-9]{4}" maxLength={4} value={suffix} onChange={e=>setSuffix(e.target.value)}/></label>
          <label className="field"><span>보관함 원본 (또는 수기 확인)</span><select value={source} onChange={e=>setSource(e.target.value)}><option value="">수기 확인</option>{data.sources.map(d=><option key={d.hash} value={d.hash}>{d.name}</option>)}</select></label>
          {source&&<label className="field"><span>원본 행 위치</span><input required value={locator} maxLength={120} placeholder="시트1 8행" onChange={e=>setLocator(e.target.value)}/></label>}
        </div><button className="button" type="submit">은행 행 추가 (세무 원장에 미반영)</button></form>
        <details><summary>확인한 은행 행 여러 건 직접 붙여넣기</summary><p className="note">위 원본을 선택한 뒤 한 줄씩 날짜,in 또는 out,숫자 금액,시트/행 위치를 붙여넣어요. 통화 변환·계좌 판단은 하지 않아요.</p><label className="field"><span>은행 행 목록</span><textarea rows={5} value={bulk} placeholder={"2026-10-05,in,5000,시트1 8행\n2026-10-12,in,6000,시트1 9행"} onChange={e=>setBulk(e.target.value)}/></label><button className="button quiet" disabled={!source||!bulk.trim()} onClick={()=>void addBulk()}>행 목록 확인하여 등록</button></details>
      </>}
    </section>
    {data&&<>
      <section className="card"><h2>월별 현금과 장부 발생액</h2><div className="workflow-scroll"><table><thead><tr><th>월</th><th>입금</th><th>출금</th><th>장부 매출</th><th>장부 매입</th><th>확인 대기 원금</th></tr></thead><tbody>{data.months.map(m=><tr key={m.month}><td>{m.month}</td><td>{won(m.in)}</td><td>{won(m.out)}</td><td>{won(m.sales)}</td><td>{won(m.purchases)}</td><td>{won(m.pending)}</td></tr>)}</tbody></table></div><p className="note">등록한 은행 행과 중복 제외 원장 금액의 총합이에요. 확인 대기는 따로 표시하며 계좌 잔액이나 확정 세액은 아니에요.</p></section>
      <section className="card"><h2>원장과 입출금 연결</h2>
        <label className="field"><span>은행 행</span><select value={factId} onChange={ev=>{setFact(ev.target.value);setEntry("");setCash("");setFee("");setFeeSource("");}}><option value="">선택</option>{data.facts.filter(x=>x.remaining>0&&x.sourcePresent!==false).map(x=><option key={x.id} value={x.id}>{x.date} {x.direction==="in"?"입금":"출금"} {won(x.amount)} · 남은 {won(x.remaining)}</option>)}</select></label>
        <label className="field"><span>실제 상대 거래</span><select value={entryId} onChange={ev=>setEntry(ev.target.value)}><option value="">원장 선택</option>{data.entries.filter(x=>f&&x.remaining>0&&x.direction===(f.direction==="in"?"sale":"purchase")).map(x=><option value={x.id} key={x.id}>{x.date} {x.merchant} · 추가 연결 가능 {won(x.remaining)} · 재검토 예약 {won(x.reviewReserved)}</option>)}</select></label>
        <label className="field"><span>이번에 연결할 실제 현금</span><input type="number" min="1" step="1" value={cash} onChange={ev=>setCash(ev.target.value)}/></label>
        {f?.direction==="in"&&<><label className="field"><span>별도 확인된 정산 수수료 (세무 비용 자동 등록 안 함)</span><input type="number" min="0" step="1" value={fee} onChange={ev=>setFee(ev.target.value)}/></label>{Number(fee)>0&&<label className="field"><span>수수료 근거 원본</span><select value={feeSource} onChange={ev=>setFeeSource(ev.target.value)}><option value="">근거 선택</option>{data.sources.map(d=><option key={d.hash} value={d.hash}>{d.name}</option>)}</select></label>}</>}
        <button className="button" disabled={!f||!e||!(Number(cash)>0)||Number(cash)>f.remaining||Number(cash)+Number(fee)>e.remaining||Number(fee)>0&&!feeSource} onClick={()=>void send({kind:"link",link:{id:crypto.randomUUID(),factId,entryId,cash:Number(cash),fee:Number(fee||0),...(Number(fee)>0?{feeSourceHash:feeSource}:{})}},"확인한 정산을 연결했어요.").then(ok=>{if(ok){setFact("");setEntry("");setCash("");setFee("");setFeeSource("");}})}>확인한 금액 연결</button>
      </section>
      <section className="card"><h2>은행 행·확인 현황</h2>{data.facts.map(x=><div key={x.id} className="workflow-row"><p>{x.date} · {x.direction==="in"?"입금":"출금"} {won(x.amount)} · 추가 연결 가능 {won(x.remaining)} · 확인 연결 {won(x.confirmed)} · 재검토 예약 {won(x.reviewReserved)}{x.sourcePresent===false?" · 원본 없음":x.sourcePresent===null?" · 수기":""}{x.rowLocator?` · ${x.rowLocator}`:""}</p>
        {confirm===x.id?<button className="button quiet" onClick={()=>void send({kind:"remove-fact",id:x.id,confirm:true},"은행 행만 삭제했어요.").then(ok=>{if(ok)setConfirm("");})}>은행 행만 삭제 확인</button>:<button className="text-link" onClick={()=>setConfirm(x.id)}>은행 행 삭제…</button>}</div>)}
        {data.links.map(l=><div className="workflow-row" key={l.id}><p>{l.entryDate??"거래 없음"} {l.entryName??""} · {won(l.cash)}{l.fee?` + 확인 수수료 ${won(l.fee)}`:""} · {l.status==="review"?"재검토 필요":"연결"}</p>{confirm===l.id?<button className="button quiet" onClick={()=>void send({kind:"unlink",id:l.id,confirm:true},"연결을 해제했어요.").then(ok=>{if(ok)setConfirm("");})}>연결 해제 확인</button>:<button className="text-link" onClick={()=>setConfirm(l.id)}>연결 해제…</button>}</div>)}
        {confirm&&<button className="text-link" onClick={()=>setConfirm("")}>취소</button>}
      </section>
    </>}
  </div>;
}
