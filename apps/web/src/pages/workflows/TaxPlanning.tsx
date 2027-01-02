import { useEffect,useRef,useState,type FormEvent,type ReactNode } from "react";
import { call,useBox } from "../../lib/box";
import { viewedPeriod } from "@taxflow/tax-core";
import type { taxPlanningView, compareTaxPlanning } from "../../../../../services/api/src/workflows/tax-planning";
import type { AssetRevision,PayRevision,LossRevision,Proof,PlanningSource,Scenario } from "../../../../../packages/tax-core/src/workflows/tax-planning";

type View=ReturnType<typeof taxPlanningView>&{revision:string};
type Comparison=ReturnType<typeof compareTaxPlanning>;
type DocOption=View["documents"][number];
type Saved={id:string;key:string};
type Save=(kind:string,value:unknown,old?:Saved)=>Promise<boolean>;
type Archive=(kind:string,old:Saved)=>Promise<boolean>;
const money=(n:number|null|undefined)=>n==null?"미확인":n.toLocaleString("ko-KR")+"원";
const str=(f:FormData,k:string)=>String(f.get(k)??"").trim();
const opt=(f:FormData,k:string)=>str(f,k)||undefined;
const num=(f:FormData,k:string)=>str(f,k)===""?undefined:Number(str(f,k));
const source=(v:View,id?:string):PlanningSource|undefined=>{const d=v.documents.find(x=>x.id===id);return d?{docId:d.id,sha256:d.sha256}:undefined;};
const currentDoc=(v:View,p?:PlanningSource)=>v.documents.find(d=>d.id===p?.docId&&d.sha256===p?.sha256||!!p&&d.sha256===p.sha256)?.id??"";
const proof=(v:View,f:FormData,key:string):Proof=>({source:source(v,opt(f,key+"Doc")),snapshotId:opt(f,key+"Snapshot")});
const rid=()=>globalThis.crypto?.randomUUID?.()??Date.now()+"-"+Math.random().toString(36).slice(2);
const submit=(handler:(f:FormData)=>Promise<void>)=>(e:FormEvent<HTMLFormElement>)=>{e.preventDefault();void handler(new FormData(e.currentTarget));};
const Field=({label,children}:{label:string;children:ReactNode})=><label className="field"><span>{label}</span>{children}</label>;
const Num=({name,label,value,required=false,min=0}:{name:string;label:string;value?:number;required?:boolean;min?:number})=><Field label={label}><input name={name} type="number" min={min} max={1_000_000_000_000} step="1" defaultValue={value} required={required}/></Field>;
const Day=({name,label,value,required=false}:{name:string;label:string;value?:string;required?:boolean})=><Field label={label}><input type="date" name={name} defaultValue={value} required={required}/></Field>;
const Text=({name,label,value,required=false,max=120}:{name:string;label:string;value?:string;required?:boolean;max?:number})=><Field label={label}><input name={name} defaultValue={value??""} maxLength={max} required={required}/></Field>;
const Pick=({name,label,options,value,required=false}:{name:string;label:string;options:Array<[string,string]>;value?:string;required?:boolean})=><Field label={label}><select name={name} defaultValue={value??""} required={required}>{options.map(([k,l])=><option key={k} value={k}>{l}</option>)}</select></Field>;
function Docs({name,label,view,selected,allowed,required=false}:{name:string;label:string;view:View;selected?:PlanningSource;allowed?:string[];required?:boolean}){
  const list=view.documents.filter(d=>/^[a-fA-F0-9]{64}$/.test(d.sha256)&&(!allowed||allowed.includes(d.id)));
  return <Field label={label}><select name={name} defaultValue={currentDoc(view,selected)} required={required}><option value="">선택 안 함 / 확인 대기</option>{list.map(d=><option key={d.id} value={d.id}>{d.label}</option>)}</select></Field>;
}
function ProofInput({name,label,view,value,year}:{name:string;label:string;view:View;value?:Proof;year?:number}){
  const list=view.snapshots.filter(s=>s.status!=="draft"&&(year===undefined||s.period.startsWith(String(year)))&&(s.formId==="income"||s.formId==="income-simple"||/income/i.test(s.taxKind)));
  return <><Docs name={name+"Doc"} label={label+" 자료"} view={view} selected={value?.source}/><Pick name={name+"Snapshot"} label={label+" 신고 판본 (자료 대신 연결 가능)"} value={value?.snapshotId} options={[["","선택 안 함"],...list.map(s=>[s.id,s.period+" · "+s.taxKind+" · "+(s.status==="receiptAttached"?"접수증 첨부":"사용자 완료 표시")] as [string,string])]}/></>;
}
const Reasons=({items}:{items:string[]})=>items.length?<ul className="notes">{items.map((x,i)=><li key={i}>{x}</li>)}</ul>:null;
const RefLinks=({view,ids}:{view:View;ids:readonly string[]})=><ul>{ids.map(id=>{const r=view.rules[id as keyof View["rules"]];return r?<li key={id}><a href={r.url} target="_blank" rel="noreferrer">{r.label}</a> · {r.effective} ({r.dateRule}, {r.checked} 확인)</li>:null;})}</ul>;
function AssetEditor({view,save,old,done}:{view:View;save:Save;old?:AssetRevision;done:()=>void}){
  const [entryId,setEntryId]=useState(old?.entryId??"");
  const item=view.assetCandidates.find(e=>e.id===entryId);
  return <form className="card" onSubmit={submit(async f=>{
    if(await save("asset.save",{entryId,source:source(view,opt(f,"source")),acquiredOn:str(f,"acquiredOn"),inServiceOn:opt(f,"service"),dispositionOn:opt(f,"end"),dispositionKind:str(f,"kind"),group:str(f,"group"),method:str(f,"method"),costBasis:num(f,"basis"),actualVatCredit:num(f,"credit"),basisProof:proof(view,f,"basisProof"),methodProof:proof(view,f,"methodProof"),note:str(f,"note")},old))done();
  })}><h3>{old?"자산 기록 정정":"매입 증빙에서 자산 기록 추가"}</h3>
    <p>원장에는 중복 비용을 만들지 않습니다. 실제 취득가액·공제세액·사용 날짜를 자료와 확인한 뒤 기록하세요.</p>
    <Field label="사업용 자산 매입 거래"><select value={entryId} onChange={e=>setEntryId(e.target.value)} required disabled={!!old}><option value="">선택하세요</option>{view.assetCandidates.filter(e=>!e.linked||e.id===old?.entryId).map(e=><option key={e.id} value={e.id}>{e.date} · {e.label} · {money(e.total)}</option>)}</select></Field>
    <fieldset key={entryId} disabled={!item}><Docs name="source" label="연결 원본" view={view} allowed={item?.docIds??[]} selected={old?.source}/>
    <Day name="acquiredOn" label="실제 취득일" value={old?.acquiredOn??item?.date} required/><Day name="service" label="실제 업무 사용 시작일" value={old?.inServiceOn}/>
    <Pick name="group" label="자산의 종류" value={old?.group??"unknown"} options={[["unknown","미확인"],["equipment","일반 비품·장비"],["vehicle","자동차"],["property","토지·건물"],["other","기타 (별도 검토)"]]}/>
    <Pick name="method" label="자료로 확인한 상각방법" value={old?.method??"unknown"} options={[["unknown","미확인"],["declining5","5년 정률법 (근거 확인된 일반 비품)"],["other","기타 (이 화면은 계산하지 않음)"]]}/>
    <ProofInput name="methodProof" label="상각방법 확인" view={view} value={old?.methodProof}/>
    <Num name="basis" label="자료상 취득가액" value={old?.costBasis}/><Num name="credit" label="실제로 신고한 공제 매입세액 (없으면 0, 미확인이면 비움)" value={old?.actualVatCredit}/>
    <ProofInput name="basisProof" label="가액·공제 확인" view={view} value={old?.basisProof}/>
    <Pick name="kind" label="처분/종료 형태" value={old?.dispositionKind??"none"} options={[["none","사용 중"],["sold","양도·매각"],["private","자가전용"],["closed","폐업"],["unknown","미확인"]]}/>
    <Day name="end" label="처분 또는 사용 종료일" value={old?.dispositionOn}/><Text name="note" label="확인 메모" value={old?.note} max={500}/>
    <button className="button" type="submit">근거 기록 저장</button>{old&&<button className="button quiet" type="button" onClick={done}>정정 취소</button>}</fieldset></form>;
}
function DepEditor({view,save,asset}:{view:View;save:Save;asset:View["assets"][number]}){
  const [year,setYear]=useState(view.year);
  const existing=[...asset.prior,...(asset.thisYear?[asset.thisYear]:[])].find(d=>d.year===year);
  return <details><summary>실제로 신고한 연도별 상각비 기록</summary><form onSubmit={submit(async f=>{
    await save("depreciation.save",{assetKey:asset.key,year,amount:num(f,"amount"),proof:proof(view,f,"proof"),note:str(f,"note")},existing);
  })}>
    <Field label="귀속연도"><input type="number" min="2000" max={view.year} value={year} onChange={e=>setYear(Number(e.target.value))}/></Field>
    <div key={year+"-"+existing?.id}><Num name="amount" label="신고자료의 실제 상각비" value={existing?.amount} required/><ProofInput name="proof" label="상각 기록 근거" view={view} value={existing?.proof} year={year}/><Text name="note" label="메모" value={existing?.note} max={500}/></div>
    <button className="button" type="submit">{existing?"이 연도 기록 정정":"상각비 기록 저장"}</button></form></details>;
}
function Assets({view,save,archive}:{view:View;save:Save;archive:Archive}){
  const [edit,setEdit]=useState<AssetRevision|undefined>();
  return <section><h2>자산 생애주기</h2><p>기존 세금 계산과 독립된 근거 대장입니다. 실제 신고 금액·상각한도 참고값·처분 검토를 구분합니다.</p>
    <AssetEditor key={edit?.id??"new"} view={view} save={save} old={edit} done={()=>setEdit(undefined)}/>
    {!view.assets.length&&<p>등록된 자산 기록이 없어요.</p>}
    {view.assets.map(a=><article className="card" key={a.key}><h3>{view.assetCandidates.find(e=>e.id===a.entryId)?.label??"현재 원장에 없는 취득 기록"}</h3>
      <p>취득 {a.acquiredOn} · 사용 {a.inServiceOn??"미확인"} · 종료 {a.dispositionOn??"미확인"} · {a.linked?"현재 원본 연결됨":"원본/거래 재확인"}</p>
      <dl><dt>기록한 취득가액</dt><dd>{money(a.costBasis)}</dd><dt>현재 원장 공제액 참고</dt><dd>{money(a.currentVat)}</dd><dt>기록한 실제 공제액</dt><dd>{money(a.actualVatCredit)}</dd><dt>취득연도 상각한도 참고</dt><dd>{money(a.candidate)}</dd><dt>기록상 잔액 (실제 신고자료 기준 확인용)</dt><dd>{money(a.remaining)}</dd></dl>
      <Reasons items={a.reasons}/>{a.prior.length>0&&<ul>{a.prior.map(d=><li key={d.id}>{d.year} · 실제 기록 {money(d.amount)}</li>)}</ul>}{a.thisYear&&<p>{a.thisYear.year} 실제 기록 {money(a.thisYear.amount)}</p>}
      <DepEditor view={view} save={save} asset={a}/><button type="button" className="button quiet" onClick={()=>setEdit(a)}>자산 정정</button><button type="button" className="button quiet" onClick={()=>void archive("asset.archive",a)}>이전 기록 보관 처리</button>
      <details><summary>관련 법령 및 기록 판본 {a.history}개</summary><RefLinks view={view} ids={a.ruleRefs}/></details></article>)}
  </section>;
}
const kinds=[["unknown","미확인"],["regular","상용근로"],["daily","일용근로"],["business","원천징수 대상 거주자 사업소득"],["other","기타 (별도 확인)"]] as Array<[string,string]>;
function PaymentEditor({view,save,old,done}:{view:View;save:Save;old?:PayRevision;done:()=>void}){
  return <form className="card" onSubmit={submit(async f=>{
    if(await save("payment.save",{label:str(f,"label"),workerRef:str(f,"worker"),employmentClass:str(f,"kind"),attribution:str(f,"attribution"),paidOn:opt(f,"paid"),deemedOn:opt(f,"deemed"),industryCode:opt(f,"industry"),businessKind:opt(f,"businessKind"),gross:num(f,"gross"),nationalTax:num(f,"national"),localTax:num(f,"local"),actualNet:num(f,"net"),entryId:opt(f,"entry"),source:source(view,opt(f,"source")),checkedPayment:f.get("checked")==="on",note:str(f,"note")},old))done();
  })}><h3>{old?"지급기록 정정":"사업자가 지급한 급여·용역 기록"}</h3>
    <p>받은 소득 원장과 별도입니다. 이름·주민번호 대신 구분용 코드만 적으세요.</p>
    <Text name="label" label="고유 지급 식별표 (예: 지급-2026-10-01)" value={old?.label} required/><Text name="worker" label="근로자/용역자 별칭 (개인식별번호 입력 금지)" value={old?.workerRef} required/>
    <Pick name="kind" label="자료상 소득 종류" value={old?.employmentClass??"unknown"} options={kinds}/><Field label="귀속 연월"><input name="attribution" type="month" defaultValue={old?.attribution??view.year+"-01"} required/></Field>
    <Day name="paid" label="실제 지급일" value={old?.paidOn}/><Day name="deemed" label="법률상 지급의제일 (확인 대상)" value={old?.deemedOn}/>
    <Text name="industry" label="사업소득 업종코드 6자리 (해당 시)" value={old?.industryCode} max={6}/><Pick name="businessKind" label="사업소득 연말정산 대상 여부 (근거 확인)" value={old?.businessKind??"unknown"} options={[["unknown","미확인"],["ordinary","일반 원천징수 대상"],["yearEnd","연말정산 사업소득"]]}/><Num name="gross" label="총 지급액" value={old?.gross} required min={1}/><Num name="national" label="실제 원천징수 국세" value={old?.nationalTax}/><Num name="local" label="실제 원천징수 지방세" value={old?.localTax}/><Num name="net" label="실제 실수령/입금액 (별도 공제 있을 수 있음)" value={old?.actualNet}/>
    <Pick name="entry" label="연결 급여 거래 (선택)" value={old?.entryId} options={[["","별도 지급자료"],...view.payrollCandidates.map(e=>[e.id,e.date+" · "+e.label+" · "+money(e.total)] as [string,string])]}/>
    <Docs name="source" label="지급 근거 자료" view={view} selected={old?.source}/><label><input type="checkbox" name="checked" defaultChecked={old?.checkedPayment}/> 실제 지급일·소득 종류를 원본에서 대조함 (법적 확정이 아님)</label><Text name="note" label="메모" value={old?.note} max={500}/>
    <button className="button" type="submit">지급 기록 저장</button>{old&&<button type="button" className="button quiet" onClick={done}>정정 취소</button>}</form>;
}
function Payments({view,save,archive}:{view:View;save:Save;archive:Archive}){
  const [edit,setEdit]=useState<PayRevision|undefined>();
  return <section><h2>지급·원천세·명세서 달력</h2><p>실제 제출·납부는 홈택스 등에서 사용자가 별도 확인해야 합니다. 아래 일정은 확인된 입력과 일반 법정 기준에 따른 안내이고, 제출면제·가산세는 자동 확정하지 않아요.</p>
    <PaymentEditor key={edit?.id??"new"} view={view} save={save} old={edit} done={()=>setEdit(undefined)}/>
    {view.calendar.payments.map(p=><article className="card" key={p.key}><h3>{p.label} · {p.workerRef}</h3><p>귀속 {p.attribution} / 지급 {p.paidOn??"미확인"} / 의제 {p.deemedOn??"없음·미확인"}</p><p>총액 {money(p.gross)} · 국세 {money(p.nationalTax)} · 지방 {money(p.localTax)} · 실제 입금 {money(p.actualNet)}</p><button type="button" className="button quiet" onClick={()=>setEdit(p)}>지급 정정</button><button type="button" className="button quiet" onClick={()=>void archive("payment.archive",p)}>이전 기록 보관 처리</button></article>)}
    {view.calendar.pending.length>0&&<div className="card"><h3>기한 확인 대기</h3>{view.calendar.pending.map(p=><div key={p.payment.id}><strong>{p.payment.label}</strong><Reasons items={p.reasons}/></div>)}</div>}
    {view.calendar.tasks.map(t=><article className="card" key={t.key}><h3>{t.due} · {t.title}</h3>
      <p>{t.period} · {t.paymentKeys.length}건 · 총 지급 {money(t.gross)} · 국세 {money(t.nationalTax)} · 지방 {money(t.localTax)}</p>
      <p>{t.mark?.state==="evidenceLinked"?(t.evidencePresent?"사용자 자료 연결됨 · 실제 접수 미확인":"기존 연결 원본 재확인 필요"):t.mark?.state==="userReviewed"?"사용자 검토 기록 · 실제 접수 미확인":"미확인"}{t.grace?" · "+t.grace:""}</p>
      <details><summary>검토/증빙 연결</summary><form key={t.mark?.id??"unmarked"} onSubmit={submit(async f=>{
        await save("task.mark",{taskKey:t.key,state:str(f,"state"),proof:{source:source(view,opt(f,"proof"))},note:str(f,"note")},t.mark??undefined);
      })}><Pick name="state" label="상태 (실제 접수 성공을 의미하지 않음)" value={t.mark?.state??"open"} options={[["open","미확인"],["userReviewed","내가 검토함"],["evidenceLinked","접수증/납부 자료를 연결함"]]}/><Docs name="proof" label="실제 제출 또는 납부 자료" view={view} selected={t.mark?.proof?.source}/><Text name="note" label="메모" value={t.mark?.note} max={500}/><button className="button" type="submit">대조 기록 저장</button></form></details>
      <RefLinks view={view} ids={t.ruleRefs}/></article>)}
    {!!view.calendar.historicalMarks&&<p>지급 기록 수정으로 현재 기한과 일치하지 않는 과거 대조 기록 {view.calendar.historicalMarks}개가 보존돼 있어요.</p>}
  </section>;
}
function LossEditor({view,save,old,done}:{view:View;save:Save;old?:LossRevision;done:()=>void}){
  return <form className="card" onSubmit={submit(async f=>{
    if(await save("loss.save",{originYear:num(f,"year"),incomeClass:str(f,"kind"),amount:num(f,"amount"),proof:proof(view,f,"proof"),note:str(f,"note")},old))done();
  })}><h3>{old?"발생 결손금 정정":"결손금 발생 기록"}</h3><p>실제 발생·사용 자료를 기록합니다. 확인된 공제 자격이나 신고세액을 만들어내지 않습니다.</p>
    <Field label="발생 연도"><input name="year" type="number" min="2000" max="2100" defaultValue={old?.originYear??view.year-1} required readOnly={!!old}/></Field>
    <Pick name="kind" label="소득 유형" value={old?.incomeClass??"unknown"} options={[["unknown","미확인"],["business","일반 사업소득"],["rental","비주거 부동산 임대 등 별도 제한 검토"]]}/>
    <Num name="amount" label="자료상 발생액" value={old?.amount} required min={1}/><ProofInput name="proof" label="발생 신고·결정 근거" view={view} value={old?.proof} year={old?.originYear}/><Text name="note" label="메모" value={old?.note} max={500}/>
    <button className="button" type="submit">발생 기록 저장</button>{old&&<button className="button quiet" type="button" onClick={done}>정정 취소</button>}</form>;
}
function LossUse({view,save,lot}:{view:View;save:Save;lot:View["losses"][number]}){
  const [year,setYear]=useState(Math.max(view.year,lot.originYear+1));const existing=lot.rows.find(r=>r.claimYear===year);
  return <details><summary>실제 사용·사용자료 정정 기록</summary><form onSubmit={submit(async f=>{
    await save("loss.use",{lossKey:lot.key,claimYear:year,incomeClass:str(f,"kind"),amount:num(f,"amount"),proof:proof(view,f,"proof"),note:str(f,"note")},existing);
  })}><Field label="실제 공제받은 귀속연도"><input value={year} onChange={e=>setYear(Number(e.target.value))} type="number" min={lot.originYear+1} max="2100" required/></Field>
    <div key={year+"-"+existing?.id}><Pick name="kind" label="자료상 공제 대상" value={existing?.incomeClass??(lot.incomeClass==="rental"?"rental":"business")} options={[["business","사업"],["wage","근로"],["other","기타 소득"],["rental","임대"]]}/>
    <Num name="amount" label="실제로 사용한 금액 (정정으로 취소된 경우 0)" value={existing?.amount} required/><ProofInput name="proof" label="사용 신고·결정 근거" view={view} value={existing?.proof} year={year}/><Text name="note" label="메모" value={existing?.note} max={500}/></div><button className="button" type="submit">{existing?"사용 기록 정정":"사용 기록 저장"}</button></form></details>;
}
function Losses({view,save,archive,compare}:{view:View;save:Save;archive:Archive;compare:(s:Scenario&{lossAmount?:number})=>Promise<Comparison|undefined>}){
  const [edit,setEdit]=useState<LossRevision>();const [preview,setPreview]=useState<Comparison["loss"]>();
  return <section><h2>이월결손금 발생·사용·잔액</h2><LossEditor key={edit?.id??"new"} view={view} save={save} old={edit} done={()=>setEdit(undefined)}/>
    {view.losses.map(l=><article key={l.key} className="card"><h3>{l.originYear} 발생 · {l.incomeClass==="business"?"일반 사업":l.incomeClass==="rental"?"임대":"미확인"}</h3><p>발생 {money(l.amount)} · 기록 사용 {money(l.recorded)} · 기록상 잔액 {money(l.remaining)}</p><p>일반 기간 참고 {l.generalEnd??"역사법 확인 필요"} · 정확한 공제 가능 여부는 별도 검토</p><Reasons items={l.reasons}/>
      {l.rows.length>0&&<ul>{l.rows.map(r=><li key={r.id}>{r.claimYear} · {r.incomeClass} · {money(r.amount)}</li>)}</ul>}
      <LossUse view={view} save={save} lot={l}/><button type="button" className="button quiet" onClick={()=>setEdit(l)}>발생 기록 정정</button><button type="button" className="button quiet" onClick={()=>void archive("loss.archive",l)}>이전 기록 보관 처리</button><RefLinks view={view} ids={l.ruleRefs}/></article>)}
    <form className="card" onSubmit={submit(async f=>{const result=await compare({year:Number(str(f,"year")),lossAmount:num(f,"amount")});setPreview(result?.loss);})}><h3>읽기 전용 일반 사업소득 배분 가정</h3>
      <Field label="계산 연도 (2025~2027)"><input type="number" name="year" min="2025" max="2027" defaultValue={view.year} required/></Field><Num name="amount" label="가정한 공제 검토 대상액" required/><button type="submit" className="button">가정만 비교</button>
      {preview&&<div><Reasons items={preview.reasons}/>{preview.rows.map(r=><p key={r.lossKey}>{r.originYear} 기존 기록 중 {money(r.amount)}</p>)}<p>미배분 {money(preview.unallocated)}</p></div>}</form>
  </section>;
}
function Trace({view,compare}:{view:View;compare:(s:Scenario)=>Promise<Comparison|undefined>}){
  const [result,setResult]=useState<Comparison>();
  return <section><h2>신고 계산 근거와 비파괴 비교</h2><p>{view.trace.note}</p>
    {view.trace.forms.map(f=><article key={f.id} className="card"><h3>{f.title}</h3><p>{f.official} · {view.trace.year}년 · {f.estimateOnly?"추정":f.result?"현재 계산 결과 (확정 신고 아님)":"결과 확인 대기"} {f.result&&money(f.result.amount)}</p>
      <details><summary>신고서 항목과 원장 범위</summary><dl>{f.lines.map(l=><div key={l.key}><dt>({l.no}) {l.label}</dt><dd>{l.amount===undefined?"":money(l.amount)} {l.tax===undefined?"":("세액 "+money(l.tax))} {l.text}</dd></div>)}</dl><p>정확히 대조 가능한 매입/안분 구성</p>{f.lineEvidence.filter(x=>f.lines.some(l=>l.no===x.line)).map(x=><details key={x.line}><summary>({x.line}) {money(x.amount)} / 세액 {money(x.vat)} · {x.count}건</summary><p>{x.description}</p><ul>{x.rows.map((r,i)=><li key={i}>{r.date} · {r.id} · 공급 {money(r.supply)} · 세액 {money(r.allocatedVat??r.vat)} · {r.docIds.map(id=>view.documents.find(d=>d.id===id)?.label??"원본 미확인").join(", ")}</li>)}</ul>{x.count>100&&<p>처음 100건 표시</p>}</details>)}<p>해당 연도 검토 범위 {f.sourceScope.count}건 (행별 정확한 귀속 근거를 뜻하지 않음){f.sourceScope.truncated?" · 초기 100건 표시":""}</p>
      <ul>{f.sourceScope.rows.map(r=><li key={r.id}>{r.date} · {r.id} · {r.review?"자료 검토 필요":"원장 기록"} {r.docIds.map(id=>view.documents.find(d=>d.id===id)?.label??"원본 미확인").join(", ")}</li>)}</ul></details>
      <details><summary>추가 확인 및 공식 법령</summary><Reasons items={[...f.missing.map(m=>m.label),...f.notes]}/><RefLinks view={view} ids={f.ruleRefs}/></details></article>)}
    <div className="card"><h3>현재 소득세 계산 구성</h3><dl>{view.trace.components.map(c=><div key={c.label}><dt>{c.label}</dt><dd>{money(c.amount)}</dd></div>)}</dl></div><form className="card" onSubmit={submit(async f=>{
      const s:Scenario={year:Number(str(f,"year")),selfFiling:str(f,"self")===""?undefined:str(f,"self")==="yes"};
      if(view.mode==="business"){s.half=Number(str(f,"half")) as 1|2;s.taxpayer=opt(f,"taxpayer") as Scenario["taxpayer"];s.pensionSavings=num(f,"pension");s.retirementPension=num(f,"retirement");s.carriedLoss=num(f,"loss");}
      setResult(await compare(s));
    })}>
      <h3>가상 시나리오 (실제 원장을 변경하지 않음)</h3><Field label="비교 귀속연도"><input name="year" type="number" min="2025" max="2027" defaultValue={view.year} required/></Field>
      {view.mode==="business"&&<><Pick name="half" label="반기" value={String(view.trace.half??2)} options={[["1","상반기"],["2","하반기"]]}/>
      <Pick name="taxpayer" label="과세유형 가정 (실제 유형 확인 아님)" options={[["","기존"],["general","일반"],["simplified","간이"],["exempt","면세"]]}/>
      <Num name="pension" label="연금저축 가정 (비우면 기존)"/><Num name="retirement" label="퇴직연금 가정"/><Num name="loss" label="가정 이월결손금 (실제 공제 불확정)"/></>}
      <Pick name="self" label="전자신고 가정" options={[["","기존"],["yes","직접 전자신고 가정"],["no","아님 가정"]]}/>
      <button className="button" type="submit">읽기 전용 계산 비교</button>
    </form>{result&&<div className="card"><h3>비교 결과 {result.before.year} → {result.after.year}</h3><p>{result.assumption}</p><p>변경된 표시항목 {result.changes.length}개. 다른 양식에서 생기거나 사라진 값은 단일 차액을 확정할 수 없어요.</p>
      <ul>{result.changes.map(c=><li key={c.key}>{c.after?.label??c.before?.label}: {money(c.before?.amount??c.before?.tax)} → {money(c.after?.amount??c.after?.tax)}{c.amountDelta!==null?" · 금액차 "+money(c.amountDelta):""}{c.taxDelta!==null?" · 세액차 "+money(c.taxDelta):""}</li>)}</ul>
      <Reasons items={result.after.forms.flatMap(f=>[...f.missing.map(m=>m.label),...f.notes])}/></div>}
  </section>;
}
export function TaxPlanning(){
  const {box,act}=useBox();
  const [view,setView]=useState<View|null>(null),[problem,setProblem]=useState(""),[busy,setBusy]=useState(false),[tab,setTab]=useState("trace");
  const ticket=useRef(0);
  const load=()=>{
    const time=++ticket.current;
    setProblem("");
    void call<View>("GET","/api/workflows/tax-planning",undefined,box.mode,undefined,viewedPeriod(box)).then(v=>{if(ticket.current===time)setView(v);},e=>{if(ticket.current===time){setView(null);setProblem(String(e.message??e));}});
  };
  useEffect(()=>{setView(null);load();return()=>{ticket.current++;};},[box]);
  const save:Save=async(kind,value,old)=>{
    if(!view||busy)return false;setBusy(true);setProblem("");
    try{
      return await act("POST","/api/workflows/tax-planning/action",{revision:view.revision,action:{kind,requestId:rid(),...(old?{key:old.key,replaces:old.id}:{}),value}},"근거 기록 저장");
    }finally{setBusy(false);}
  };
  const archive:Archive=async(kind,old)=>{
    if(!view||busy||!window.confirm("현재 기록을 보관 상태로 옮깁니다. 이전 판본과 원본은 남고 실제 신고서는 바뀌지 않습니다. 진행할까요?"))return false;
    setBusy(true);try{return await act("POST","/api/workflows/tax-planning/action",{revision:view.revision,action:{kind,requestId:rid(),key:old.key,replaces:old.id,reason:"사용자가 이전 기록을 보관함"}},"기록을 보관했어요.");}finally{setBusy(false);}
  };
  const compare=async(s:Scenario&{lossAmount?:number})=>{
    if(!view||busy)return undefined;setBusy(true);setProblem("");
    try{return await call<Comparison>("POST","/api/workflows/tax-planning/scenario",{revision:view.revision,scenario:s},box.mode,undefined,viewedPeriod(box));}catch(e){setProblem((e as Error).message);return undefined;}finally{setBusy(false);}
  };
  if(!box.mode)return <div><p>업무대장은 장부를 선택한 뒤 사용할 수 있어요.</p></div>;
  if(!view)return <div><h2>세무 업무대장</h2><p role="status">{problem||"장부 근거를 읽는 중…"}</p>{problem&&<button type="button" className="button" onClick={load}>다시 읽기</button>}</div>;
  const business=view.mode==="business",selected=business?tab:(tab==="payments"?"received":"trace");
  return <div className="workflow-stack"><h2>세무 업무대장</h2><p>근거 기록과 가상 비교만 제공합니다. 신고·공제·접수·납부를 자동 확정하지 않으며 실제 원장은 변경하지 않습니다.</p>
    <nav className="card" aria-label="세무 업무"><button type="button" className="button quiet" aria-pressed={selected==="trace"} onClick={()=>setTab("trace")}>계산 근거·비교</button>
      {business?<><button type="button" className="button quiet" aria-pressed={selected==="asset"} onClick={()=>setTab("asset")}>자산 대장</button><button type="button" className="button quiet" aria-pressed={selected==="payments"} onClick={()=>setTab("payments")}>지급 달력</button><button type="button" className="button quiet" aria-pressed={selected==="loss"} onClick={()=>setTab("loss")}>결손금 대장</button></>:<button type="button" className="button quiet" aria-pressed={selected==="received"} onClick={()=>setTab("payments")}>받은 소득·지급일</button>}</nav>
    {problem&&<p role="alert">{problem}</p>}{busy&&<p role="status">처리 중…</p>}
    {!business&&selected==="received"?<section><h2>수령 소득의 귀속과 실제 지급일</h2><p>사업자의 직원/용역자 지급 달력과 섞지 않습니다. 자료 확인이 필요한 항목은 기존 자료 탭에서 정정하세요.</p>{view.received.map(r=><article className="card" key={r.id}><p>{r.kind} · 귀속 {r.date} · 실제 지급 {r.paidOn??"미확인"}</p><p>총액 {money(r.amount)} · 원천세 {money(r.tax)} · 업종 {r.industry??"미확인"}</p>{r.review&&<p>{r.review}</p>}</article>)}</section>
    :selected==="asset"?<Assets view={view} save={save} archive={archive}/>
    :selected==="payments"?<Payments view={view} save={save} archive={archive}/>
    :selected==="loss"?<Losses view={view} save={save} archive={archive} compare={compare}/>
    :<Trace view={view} compare={compare}/>}
    {business&&<details><summary>보존된 기록 판본 수</summary><p>자산 {view.history.assets} / 상각 {view.history.depreciation} / 지급 {view.history.payments} / 기한 대조 {view.history.tasks} / 결손금 {view.history.losses} / 결손금 사용 {view.history.lossUses}. 정정은 이전 기록을 덮어쓰지 않아요.</p><ul>{view.revisions.items.map(r=><li key={r.id}><strong>{r.kind} · {r.at.slice(0,10)} {r.archived?" · 보관":r.replaces?" · 정정":""}</strong><br/>{r.summary}<br/>{r.evidence}</li>)}</ul>{view.revisions.count>view.revisions.items.length&&<p>최근 40개를 표시합니다. 이전 전체 기록은 업무대장 데이터에 보존됩니다.</p>}</details>}
  </div>;
}
export default TaxPlanning;
