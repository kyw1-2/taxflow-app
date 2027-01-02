import {useEffect,useMemo,useState} from "react";
import {Link,useSearchParams} from "react-router-dom";
import {viewedPeriod} from "@taxflow/tax-core";
import {call,fileUrl,useBox} from "../../lib/box";
import {won} from "../../lib/format";

type Source={docId:string;name:string|null;date:string|null;paidOn?:string|null;amount:number|null;role:string;approval?:string;card?:string;locator:string|null};
type Group={key:string;rowId:string;kind:string;title:string;date:string;amount:number;included:boolean;check:string|null;sourceRefs:Source[];
  occurrences:number;rawOccurrenceTotal:number|null;covered:boolean;canSeparate:boolean;canReview:boolean;sourceTruncated:boolean;reviewState:string;decision?:{decision:string;at:string;kind:string}};
type Review={revision:string;scope:string;period:string;count:number;offset:number;next:number|null;totals:{pending:number;includedRows:number;covered:number};groups:Group[]};
const statuses:Record<string,string>={all:"전체",pending:"확인할 거래",covered:"다른 자료에 포함",linked:"연결된 원본",reviewed:"검토 기록",stale:"원본 변경"};
const amount=(x:number|null|undefined)=>x===null||x===undefined?"미확인":won(x);

function ReviewPane({openOcr}:{openOcr:(id:string)=>void}) {
  const {box,act}=useBox();const [kind,setKind]=useState("all"),[offset,setOffset]=useState(0);
  const [view,setView]=useState<Review>(),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  useEffect(()=>{
    let cancelled=false;setView(undefined);setError("");
    call<Review>("GET",`/api/reconcile?kind=${kind}&offset=${offset}`,undefined,box.mode,undefined,viewedPeriod(box))
      .then(result=>!cancelled&&setView(result)).catch((e:Error)=>!cancelled&&setError(e.message));
    return()=>{cancelled=true;};
  },[box,kind,offset]);
  const decision=async(g:Group,choice:"reviewed"|"separate"|"undo")=>{
    if(!view)return;setBusy(true);
    try{await act("POST","/api/reconcile/confirm",{revision:view.revision,key:g.key,rowId:g.rowId,choice},{undo:"증빙 검토를 기록했어요."});}finally{setBusy(false);}
  };
  return <section>
    <h2>증빙 대조 작업대</h2><p>원본별 금액·귀속 날짜·결제 번호와 실제 반영 상태를 확인하세요. 검토했다는 기록만으로 세액을 확정하지 않습니다.</p>
    <label>표시 범위 <select value={kind} onChange={e=>{setKind(e.target.value);setOffset(0);}}>{Object.entries(statuses).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
    {error&&<p role="alert">{error}</p>}{!view&&!error&&<p role="status">원본 관계를 읽는 중…</p>}
    {view&&<><p>대조 대상 {view.count}건 · 보류 {view.totals.pending}건 · 다른 자료에 포함 {view.totals.covered}건</p>
      {view.groups.length===0&&<p>이 범위에서 확인할 연결 또는 중복 기록이 없어요.</p>}
      {view.groups.map(g=><article className="card" key={g.rowId} style={{marginBottom:"1rem"}}>
        <h3>{g.title||"거래처 미확인"} · {amount(g.amount)}</h3><p>{g.date} · {statuses[g.reviewState]??g.reviewState} · {g.included?"현재 장부 반영 대상":"반영되지 않음/확인 필요"}</p>
        {g.check&&<p role={g.reviewState==="pending"?"alert":undefined}>{g.check}</p>}
        {g.rawOccurrenceTotal!==null&&<p>원본 표시 합계 {amount(g.rawOccurrenceTotal)} (원본 겹침 포함, 신고 합계 아님)</p>}
        <div style={{overflowX:"auto"}}><table><thead><tr><th>원본과 근거</th><th>날짜</th><th>금액</th><th>식별</th></tr></thead><tbody>
          {g.sourceRefs.map((s,i)=><tr key={s.docId+":"+i}><td>{s.name&&s.docId?<><a href={fileUrl(box,`/api/documents/${encodeURIComponent(s.docId)}/file?original=1`)} target="_blank" rel="noreferrer">{s.name}</a><br/><button type="button" className="text-link" onClick={()=>openOcr(s.docId)}>원본 근거 보기</button></>:s.docId||"수동/미확인"}<br/>{s.role}</td>
              <td>{s.date??"미확인"}{s.paidOn&&<><br/>지급 {s.paidOn}</>}</td><td>{amount(s.amount)}</td><td>{s.approval??"승인번호 미확인"}{s.card&&<><br/>{s.card}</>}</td></tr>)}
          </tbody></table></div>
        {g.sourceTruncated?<p role="alert">후보 범위가 너무 넓어 일부만 표시했어요. 이 화면에서 확정할 수 없습니다.</p>:g.occurrences>g.sourceRefs.length&&<p>원본 행 {g.occurrences}개 중 처음 {g.sourceRefs.length}개를 표시했어요.</p>}
        {g.decision&&<p>검토 기록: {g.decision.decision==="reviewed"?"확인 기록만":"별도 결제 확인"} · {new Date(g.decision.at).toLocaleString("ko-KR")}</p>}
        <div className="actions">
          {!g.decision&&<button className="button" disabled={busy||!g.canReview} onClick={()=>void decision(g,"reviewed")}>검토 기록만 남기기</button>}
          {g.canSeparate&&<button className="button" disabled={busy} onClick={()=>{if(window.confirm("원본을 비교해 카드표에 없는 실제 별도 결제임을 확인하셨나요? 계산에 별도 반영될 수 있어요."))void decision(g,"separate");}}>별도 결제임을 확인</button>}
          {g.check&&!g.canSeparate&&<Link className="button quiet" to="/files?show=review">날짜·금액 확인 화면 열기</Link>}
          {g.decision&&<button className="button quiet" disabled={busy} onClick={()=>void decision(g,"undo")}>이 검토 결정 취소</button>}
        </div>
      </article>)}
      <div className="actions"><button className="button" disabled={offset===0||busy} onClick={()=>setOffset(Math.max(0,offset-40))}>이전</button><button className="button" disabled={view.next===null||busy} onClick={()=>setOffset(view.next??offset)}>다음</button></div>
    </>}
  </section>;
}

type Mapping={version:1;kind:"purchase"|"sale"|"bank";sheet:number;headerRow:number;date?:number;merchant?:number;total?:number;deposit?:number;withdrawal?:number;
  supply?:number;vat?:number;approval?:number;originalApproval?:number;card?:number;merchantNo?:number;status?:number;currency?:number;unit:"KRW"};
type Sample={index:number;name:string;rows:number;columns:number;startRow:number;sample:string[][];labels:string[]};
type ImportView={fileHash:string;mappingHash:string;revision:string;canApply:boolean;token?:string;error?:string;expiresAt?:number;samples:Sample[];previousMappings?:{mapping:Mapping;fingerprint:string;previousName:string}[];
  projection?:{before:Record<string,number|null>;after:Record<string,number|null>;periodBefore:string;periodAfter:string;
    result:{status:string;message:string;entries:number;duplicates:number};sheets:{name:string;readable:boolean;rows:number;skipped:number|null;held:number|null;sales:number|null;purchases:number|null;issue:string|null}[];
    rawTotals?:{rows:number;sums:{column:number;total:number|null;invalid:number;empty:number}[];meaning:string}|null}};
const defaults:Mapping={version:1,kind:"purchase",sheet:0,headerRow:0,date:0,merchant:1,total:2,unit:"KRW"};
const mapLabels:Record<string,string>={date:"거래일",merchant:"거래처/적요",total:"결제/매출금액",deposit:"입금액",withdrawal:"출금액",supply:"공급가액",vat:"부가세",approval:"승인번호",originalApproval:"원승인번호",card:"카드번호",merchantNo:"가맹점 사업자번호",status:"취소/거래 구분",currency:"통화"};
const totalLabels:Record<string,string>={rows:"거래/항목 수",held:"확인 대기",sales:"반영 매출",purchase:"업무용 매입",income:"확인 소득",spending:"반영 대상 지출"};
function ImportPane() {
  const {box,act}=useBox();
  const [file,setFile]=useState<File>(),[mapping,setMapping]=useState<Mapping>(defaults),[manual,setManual]=useState(false);
  const [preview,setPreview]=useState<ImportView>(),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const [scope,setScope]=useState("");
  const period=viewedPeriod(box),nowScope=`${box.mode}/${period}`;
  useEffect(()=>{if(scope&&scope!==nowScope)setPreview(undefined);},[scope,nowScope]);
  const change=(patch:Partial<Mapping>)=>{setMapping(v=>({...v,...patch}));if(preview)setPreview(v=>v?{...v,canApply:false,token:undefined}:v);};
  function mappedValue() {
    if(!manual)return undefined;
    const out={...mapping};
    if(out.kind==="bank")delete out.total;
    else {delete out.deposit;delete out.withdrawal;}
    return out;
  }
  function body(token?:string) {
    const form=new FormData();form.set("file",file!);
    const selected=mappedValue();if(selected)form.set("mapping",JSON.stringify(selected));
    if(token)form.set("token",token);return form;
  }
  async function inspect() {
    if(!file)return;setBusy(true);setError("");setScope(nowScope);
    try{setPreview(await call<ImportView>("POST","/api/imports/preview",body(),box.mode,undefined,period));}catch(e){setError((e as Error).message);setPreview(undefined);}finally{setBusy(false);}
  }
  async function apply() {
    if(!file||!preview?.canApply||!preview.token||scope!==nowScope)return;
    setBusy(true);try{if(await act("POST","/api/imports/apply",body(preview.token),{undo:"검사한 원본을 장부에 넣었어요."})){setPreview(undefined);setFile(undefined);}}finally{setBusy(false);}
  }
  const sample=preview?.samples.find(s=>s.index===mapping.sheet);
  const optional=["supply","vat","approval","originalApproval","card","merchantNo","status","currency"];
  const fields=["date","merchant",...(mapping.kind==="bank"?["deposit","withdrawal"]:["total"]),...optional];
  const knownHeader=sample&&sample.startRow===mapping.headerRow?sample.labels:undefined;
  const width=sample?.columns??0;
  return <section>
    <h2>표 가져오기 미리보기</h2><p>CSV·엑셀은 원본 그대로 읽고, 해석한 열만 검토합니다. 먼저 검사하면 장부나 원본 보관함이 바뀌지 않아요. 금액 단위를 임의 변환하지 않습니다.</p>
    <input type="file" accept=".csv,.tsv,.txt,.xlsx,.xls,.xlsm" onChange={e=>{setFile(e.target.files?.[0]);setPreview(undefined);setManual(false);setError("");}} />
    <label><input type="checkbox" checked={manual} onChange={e=>{setManual(e.target.checked);setPreview(v=>v?{...v,canApply:false,token:undefined}:v);}}/> 열 직접 매핑</label>
    {manual&&<div className="card">
      <label>자료 유형 <select value={mapping.kind} onChange={e=>change({kind:e.target.value as Mapping["kind"]})}><option value="purchase">카드 매입/개인 지출</option>{box.mode==="business"&&<option value="sale">카드 매출</option>}<option value="bank">통장 입출금</option></select></label>
      <label>시트 <select value={mapping.sheet} onChange={e=>change({sheet:Number(e.target.value),headerRow:0})}>{(preview?.samples??[{index:0,name:"첫 시트"}]).map(s=><option key={s.index} value={s.index}>{s.name}</option>)}</select></label>
      <label>머리글 행 (첫 행 = 1) <input type="number" min={1} max={50000} value={mapping.headerRow+1} onChange={e=>change({headerRow:Math.max(0,Number(e.target.value)-1)})}/></label>
      <p>원본 열 위치 (첫 열 = 1). 헤더 또는 시트가 바뀌면 다시 검사하세요. 금액 단위는 실제 원화만 지원합니다. 통장 내역을 가져오면 기존 세무 분류기가 인정한 비용 후보만 원장에 들어가고, 입금은 매출로 자동 처리하지 않습니다. 현금 정산 연결은 별도 정산 대조 메뉴를 이용하세요.</p>
      {fields.map(key=><label className="field" key={key}><span>{mapLabels[key]}</span>
        {width>0?<select value={(mapping[key as keyof Mapping] as number|undefined)??""} onChange={e=>change({[key]:e.target.value===""?undefined:Number(e.target.value)})}><option value="">미선택</option>{Array.from({length:Math.min(512,width)},(_,i)=><option key={i} value={i}>열 {i+1} {knownHeader?.[i]? "· "+knownHeader[i]:""}</option>)}</select>:
          <input type="number" min={1} max={512} placeholder="열 번호 (선택)" value={typeof mapping[key as keyof Mapping]==="number"?Number(mapping[key as keyof Mapping])+1:""} onChange={e=>change({[key]:e.target.value?Math.max(0,Number(e.target.value)-1):undefined})}/>}
      </label>)}
    </div>}
    <button type="button" className="button" disabled={!file||busy} onClick={()=>void inspect()}>{busy?"처리 중…":"원본 검사"}</button>
    {error&&<p role="alert">{error}</p>}
    {preview&&<>
      {!!preview.previousMappings?.length&&<div className="card"><h3>같은 머리글의 이전 열 지정</h3><p>이전 파일과 동일한 시트·헤더를 찾았어요. 계좌나 거래가 같다는 뜻은 아닙니다. 골라서 원본을 다시 검사해 주세요.</p>
        {preview.previousMappings.map((previous,i)=><button key={previous.fingerprint+":"+i} className="button quiet" type="button" disabled={busy} onClick={()=>{setManual(true);setMapping(previous.mapping);setPreview(v=>v?{...v,canApply:false,token:undefined}:v);}}>{previous.previousName} 열 지정 사용</button>)}
      </div>}
      {!preview.canApply&&preview.error&&<p role="alert">{preview.error}</p>}
      <p>원본 SHA-256: <code style={{overflowWrap:"anywhere"}}>{preview.fileHash}</code></p>
      {preview.samples.map(s=><details key={s.index} open={s.index===mapping.sheet}><summary>{s.name} · 원행 {s.rows} · 열 {s.columns}</summary>
        <div style={{overflowX:"auto"}}><table><thead><tr><th>원행</th>{Array.from({length:Math.min(64,s.columns)},(_,i)=><th key={i}>{i+1}</th>)}</tr></thead><tbody>{s.sample.map((r,i)=><tr key={i}><th>{s.startRow+i+1}</th>{r.map((v,k)=><td key={k}>{v}</td>)}</tr>)}</tbody></table></div>
        {manual&&s.index!==mapping.sheet&&<p>현재 수동 매핑에서는 이 시트가 반영되지 않습니다.</p>}</details>)}
      {preview.projection&&<div className="card"><h3>반영 전후 예상</h3>
        <p>대상 기간 {preview.projection.periodBefore} → {preview.projection.periodAfter} · 신규 {preview.projection.result.entries} · 중복 {preview.projection.result.duplicates}건</p>
        <p>{preview.projection.result.message}</p>
        <table><thead><tr><th>항목</th><th>현재</th><th>예상</th></tr></thead><tbody>{Object.keys(preview.projection.after).map(key=><tr key={key}><th>{totalLabels[key]??key}</th><td>{key==="rows"||key==="held"?preview.projection!.before[key]:amount(preview.projection!.before[key])}</td><td>{key==="rows"||key==="held"?preview.projection!.after[key]:amount(preview.projection!.after[key])}</td></tr>)}</tbody></table>
        {preview.projection.sheets.map((s,i)=><p key={i}>{s.name}: {s.readable?`읽은 거래 ${s.rows} · 제외 ${s.skipped??"미확인"} · 보류 ${s.held??"미확인"} · 매출 ${amount(s.sales)} · 매입 ${amount(s.purchases)}`:"미확인/읽지 못함"} {s.issue}</p>)}
        {preview.projection.rawTotals&&<><p>{preview.projection.rawTotals.meaning}</p>{preview.projection.rawTotals.sums.map(r=><p key={r.column}>열 {r.column+1}: {amount(r.total)}, 읽지 못한 숫자 {r.invalid}, 빈 셀 {r.empty}</p>)}</>}
      </div>}
      <button className="button" disabled={!preview.canApply||!preview.token||busy||scope!==nowScope||Date.now()>(preview.expiresAt??0)} onClick={()=>{if(window.confirm("선택한 원본, 열 매핑, 반영 범위를 확인하고 그대로 장부에 저장할까요?"))void apply();}}>검사한 원본 그대로 반영</button>
      <button className="button quiet" disabled={busy} onClick={()=>setPreview(undefined)}>검사 취소</button>
    </>}
  </section>;
}
type Location={page?:number;line?:number;sheet?:string;cell?:string;row?:number;column?:number;excerpt:string;bounds?:{space:string;x:number;y:number;width:number;height:number}};
type OcrView={name:string;docId:string;engine:string;sourceKind:string;notice:string;glossary:string[];fields:{label:string;original:string;candidateCurrent?:string;locations:Location[];matchCount:number;status:string;confidence:string}[]};
function OcrPane({selected}:{selected:string}) {
  const {box}=useBox(),docs=box.mode?box[box.mode].docs:[];
  const [docId,setDocId]=useState(selected),[data,setData]=useState<OcrView>(),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  useEffect(()=>{setDocId(selected);setData(undefined);setError("");},[selected,box.mode]);
  async function inspect(){if(!docId)return;setBusy(true);setError("");setData(undefined);
    try{setData(await call<OcrView>("GET",`/api/ocr/${encodeURIComponent(docId)}`,undefined,box.mode,undefined,viewedPeriod(box)));}
    catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  return <section><h2>원본 OCR·셀 근거</h2>
    <p>선택 원본을 로컬에서 다시 읽습니다. 일치한 문자열은 후보 위치일 뿐이며, 계산이나 수정값을 자동 승인하지 않습니다.</p>
    <label>원본 <select value={docId} onChange={e=>{setDocId(e.target.value);setData(undefined);}}><option value="">자료 선택</option>{docs.filter(d=>d.size>0).map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
    <button className="button" disabled={!docId||busy} onClick={()=>void inspect()}>{busy?"원본을 읽는 중…":"원본 위치 확인"}</button>
    {error&&<p role="alert">{error}</p>}
    {data&&<><p>{data.name} · {data.sourceKind} · {data.engine}</p><p>{data.notice}</p>
      <a href={fileUrl(box,`/api/documents/${data.docId}/file?original=1`)} target="_blank" rel="noreferrer">실제 원본 열기</a>
      <details><summary>공개 세무 OCR 용어 사전</summary><p>{data.glossary.join(" · ")}</p></details>
      {data.fields.length===0&&<p>저장된 필드나 확인할 새 후보가 없어요.</p>}
      {data.fields.map((field,i)=><article className="card" key={i}><h3>{field.label} · 원본 추출값 {field.original}</h3>
        {field.candidateCurrent!==undefined&&<p>현재 원장 값 {field.candidateCurrent}</p>}
        <p>{field.status==="unknown"?"정확한 위치 미확인":field.status==="candidate"?"일치 후보 1개":`일치 후보 ${field.matchCount}개 · 대조 필요`} · 신뢰도 {field.confidence}</p>
        {field.locations.map((l,j)=><div key={j}><p>{l.page!==undefined?<a target="_blank" rel="noreferrer" href={fileUrl(box,`/api/documents/${data.docId}/file`)+`#page=${l.page}`}>{l.page}쪽 · {l.line}번째 인식 줄</a>:`${l.sheet??"표"} · ${l.cell??`행 ${l.row}/열 ${l.column} (원본 셀 미확인)`}`}</p>
          <blockquote>{l.excerpt}</blockquote><small>{l.bounds?`실측 ${l.bounds.space==="normalized"?"정규화":"픽셀"} 좌표 (${l.bounds.x.toFixed(3)}, ${l.bounds.y.toFixed(3)}) · ${l.bounds.width.toFixed(3)} × ${l.bounds.height.toFixed(3)}`:"영역 좌표 미측정"}</small></div>)}
      </article>)}
    </>}
  </section>;
}
export function EvidenceWorkbench() {
  const [params,setParams]=useSearchParams();
  const tab=params.get("tab")??"review";
  const openOcr=(id:string)=>setParams({tab:"ocr",doc:id});
  return <div className="workflow-stack"><h2>자료 확인과 가져오기</h2>
    <nav aria-label="증빙 작업" className="actions">{[["review","대조 작업대"],["imports","가져오기 검사"],["ocr","원본 근거"]].map(([id,label])=><button key={id} type="button" className="button" aria-pressed={tab===id} onClick={()=>setParams({tab:id!})}>{label}</button>)}</nav>
    {tab==="imports"?<ImportPane/>:tab==="ocr"?<OcrPane selected={params.get("doc")??""}/>:<ReviewPane openOcr={openOcr}/>}
  </div>;
}
