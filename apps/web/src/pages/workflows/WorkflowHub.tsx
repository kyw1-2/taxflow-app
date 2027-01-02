import { NavLink,Link,useParams } from "react-router-dom";
import { useBox } from "../../lib/box";
import { FilingSnapshots } from "./FilingSnapshots";
import { Settlement } from "./Settlement";
import { History } from "./History";
import {TaxPlanning} from "./TaxPlanning";
import {EvidenceWorkbench} from "./EvidenceWorkbench";

const items=[
  {id:"evidence",label:"증빙·가져오기·OCR",description:"자료 대조, 가져오기 사전검사와 원본 위치"},
  {id:"filing",label:"신고 판본·차액",description:"당시 숫자와 현재 변경을 대조"},
  {id:"settlement",label:"입출금·정산",description:"현금과 세무 원장을 연결",business:true},
  {id:"history",label:"변경·복원",description:"최근 변경과 백업 검사"},
  {id:"planning",label:"세무 업무대장",description:"자산, 세액 근거·가정, 지급 일정, 결손금"},
];
export function WorkflowHub(){
  const {box}=useBox(),{part}=useParams();
  const filtered=items.filter(i=>!i.business||box.mode==="business");
  return <div className="page wide">
    <header className="page-head"><h1>세무 작업대</h1><p>자료 확인, 판본 비교, 실제 자금과 신고의 근거를 한 흐름으로 정리합니다.</p></header>
    <nav className="card" aria-label="세무 작업대 도구"><div className="workflow-actions">{filtered.map(i=><NavLink className={({isActive})=>`button ${isActive?"":"quiet"}`} key={i.id} to={`/workflow/${i.id}`}>{i.label}</NavLink>)}</div></nav>
    {part==="evidence"?<EvidenceWorkbench/>:part==="filing"?<FilingSnapshots/>:part==="settlement"&&box.mode==="business"?<Settlement/>:part==="planning"?<TaxPlanning/>:part==="history"?<><History/><section className="card"><Link className="button quiet" to="/settings">설정에서 백업 검증·복원</Link></section></>:<section className="card"><h2>작업을 선택해 주세요</h2>{filtered.map(i=><Link className="workflow-row" key={i.id} to={`/workflow/${i.id}`}><strong>{i.label}</strong><span>{i.description}</span></Link>)}</section>}
  </div>;
}
