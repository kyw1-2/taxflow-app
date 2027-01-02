import type { Book, Doc, Entry } from "../model";
import { filingDay, periodRange, selectPeriod, updateProfile } from "../model";
import { type PersonalBook, selectPersonalYear } from "../personal";
import { businessForms, personalForms, type FormView } from "../forms";
import { assetCost } from "../assets";
import { sharedInput, vatCredits, vatStatus } from "../tax";
import { inPeriod } from "../ledger";
import { parseDate } from "../parse";

/** These records are independent review notes. They never change a tax return or assert official acceptance. */
export interface PlanningSource { docId: string; sha256: string }
export interface PlanningSnapshot {
  id: string; period: string; taxKind: string; status: "draft" | "userReported" | "receiptAttached";
  formId?: string; createdAt?: string;
}
export interface Proof { source?: PlanningSource; snapshotId?: string }
interface Revision { id: string; key: string; requestId: string; at: string; replaces?: string; archived?: boolean }
export interface AssetFields {
  entryId: string; source?: PlanningSource; acquiredOn: string; inServiceOn?: string;
  dispositionOn?: string; dispositionKind: "none" | "sold" | "private" | "closed" | "unknown";
  group: "equipment" | "vehicle" | "property" | "other" | "unknown";
  method: "declining5" | "other" | "unknown";
  costBasis?: number; actualVatCredit?: number; basisProof?: Proof; methodProof?: Proof;
  note: string;
}
export type AssetRevision = Revision & AssetFields & { entryEvidence: { date: string; supply: number; vat: number; total: number } };
export interface DepFields { assetKey: string; year: number; amount: number; proof: Proof; note: string }
export type DepRevision = Revision & DepFields;
export interface PayFields {
  label: string; workerRef: string; employmentClass: "regular" | "daily" | "business" | "other" | "unknown";
  attribution: string; paidOn?: string; deemedOn?: string; industryCode?: string; businessKind?: "ordinary" | "yearEnd" | "unknown"; gross: number; nationalTax?: number; localTax?: number;
  actualNet?: number; entryId?: string; source?: PlanningSource; checkedPayment: boolean; note: string;
}
export type PayRevision = Revision & PayFields;
export interface TaskFields { taskKey: string; state: "userReviewed" | "evidenceLinked" | "open"; proof?: Proof; note: string }
export type TaskRevision = Revision & TaskFields;
export interface LossFields { originYear: number; incomeClass: "business" | "rental" | "unknown"; amount: number; proof: Proof; note: string }
export type LossRevision = Revision & LossFields;
export interface LossUseFields { lossKey: string; claimYear: number; incomeClass: "business" | "wage" | "other" | "rental"; amount: number; proof: Proof; note: string }
export type LossUseRevision = Revision & LossUseFields;
export interface TaxPlanningState {
  version: 1;
  assets: AssetRevision[]; depreciation: DepRevision[]; payments: PayRevision[];
  taskMarks: TaskRevision[]; losses: LossRevision[]; lossUses: LossUseRevision[];
}
export const emptyTaxPlanning = (): TaxPlanningState => ({ version: 1, assets: [], depreciation: [], payments: [], taskMarks: [], losses: [], lossUses: [] });

export const planningRules = {
  asset: { label: "소득세법 시행령 §62·67·71 및 상각률표", url: "https://www.law.go.kr/LSW/lsInfoP.do?ancYnChk=0&chrClsCd=010202&efYd=20260201&joNo=004002&lsiSeq=282973&urlMode=lsInfoP", effective: "2026년 적용 조문 및 2027년 검토", dateRule: "실제 사업 사용시점 및 연도", checked: "2027-01-02" },
  asset2027: { label: "소득세법 시행령 §62 감가상각 (2027 시행)", url: "https://www.law.go.kr/lsLinkCommonInfo.do?lsJoLnkSeq=1033160535", effective: "2027 시행 조문", dateRule: "사업사용월과 과세기간", checked: "2027-01-02" },
  assetRate: { label: "법인세법 시행규칙 별표4 상각률표", url: "https://www.law.go.kr/LSW/flDownload.do?bylClsCd=110201&flSeq=157563017&gubun=#page=1", effective: "5년 정률 451/1000, 사용자가 근거를 확인한 경우", dateRule: "사업 사용월", checked: "2027-01-02" },
  vat: { label: "부가가치세법 §37~40", url: "https://www.law.go.kr/LSW/lsInfoP.do?efYd=20270101&lsiSeq=292755", effective: "2027-01-01 시행 본문", dateRule: "공급·신고기간", checked: "2027-01-02" },
  vat2026: { label: "부가가치세법 §37~40 (2026 시행)", url: "https://www.law.go.kr/LSW/lsPdfPrint.do?ancYnChk=0&efGubun=Y&efYd=20260102&joAllCheck=Y&joEfOutPutYn=on&lsiSeq=276117&mokChaChk=N", effective: "2026-01-02 시행 법령", dateRule: "공급·신고기간 및 경과", checked: "2027-01-02" },
  income2026: { label: "소득세법 (2026 시행)", url: "https://www.law.go.kr/LSW/lsPdfPrint.do?ancYnChk=0&efGubun=Y&efYd=20260701&joAllCheck=Y&joEfOutPutYn=on&lsiSeq=280405", effective: "2026-07-01 시행 본문 및 경과규정", dateRule: "귀속연도·항목별 적용례", checked: "2027-01-02" },
  income: { label: "소득세법 §14·27·50~60", url: "https://www.law.go.kr/LSW/lsInfoP.do?efYd=20270101&lsiSeq=292829", effective: "2027-01-01 시행 본문 및 경과규정", dateRule: "귀속연도·항목별 적용례", checked: "2027-01-02" },
  withholding: { label: "소득세법 §128 원천징수세액 납부", url: "https://www.law.go.kr/lsLinkCommonInfo.do?chrClsCd=010202&lsJoLnkSeq=1033409869", effective: "2026~2027 일반 납부 일정", dateRule: "징수일", checked: "2027-01-02" },
  statements: { label: "국세청 지급명세서 제출 §164·164의3", url: "https://www.nts.go.kr/nts/cm/cntnts/cntntsView.do?cntntsId=8631", effective: "2026~2027 지급 자료", dateRule: "실제 지급·지급 의제", checked: "2027-01-02" },
  monthly: { label: "국세청 상용근로 간이지급명세서 제출 안내", url: "https://www.nts.go.kr/nts/cm/cntnts/cntntsView.do?cntntsId=239032", effective: "2026 반기, 2027 지급분 월별 및 별도 가산세 특례", dateRule: "지급일·폐업일", checked: "2027-01-02" },
  businessStatement: { label: "국세청 사업소득 간이지급명세서 제출·정기명세서 면제 안내", url: "https://sc.nts.go.kr/nts/cm/cntnts/cntntsView.do?cntntsId=238925&mi=40349", effective: "월별 제출·연말정산 사업소득 예외", dateRule: "지급 및 실제 간이 제출", checked: "2027-01-02" },
  loss: { label: "소득세법 §45 및 2020년 발생분 적용례", url: "https://www.law.go.kr/LSW/lsInfoP.do?efYd=20270101&lsiSeq=292829", effective: "2020년 이후 발생분 일반 15년 (제외·별도조건 존재)", dateRule: "발생연도·공제연도", checked: "2027-01-02" },
} as const;

export function latestPlanning<T extends Revision>(items: T[], includeArchived = false): T[] {
  const latest = new Map<string, T>();
  for (const item of items) latest.set(item.key, item);
  return [...latest.values()].filter(r => includeArchived || !r.archived);
}
export const matchingDoc = (docs: Doc[], source?: PlanningSource) =>
  source ? docs.find(d => d.id === source.docId && d.sha256 === source.sha256) ?? docs.find(d => d.sha256 === source.sha256) : undefined;
export const snapshotProof = (snapshots: PlanningSnapshot[], snapshotId?: string, year?: number) =>
  snapshots.find(s => s.id === snapshotId && s.status !== "draft" && (year === undefined || s.period.startsWith(String(year))) &&
    (s.formId === "income" || s.formId === "income-simple" || /income/i.test(s.taxKind)));
export const proofPresent = (docs: Doc[], snapshots: PlanningSnapshot[], proof: Proof | undefined, year?: number) =>
  !!proof && !!(proof.source || proof.snapshotId) && (!proof.source || !!matchingDoc(docs,proof.source)) && (!proof.snapshotId || !!snapshotProof(snapshots,proof.snapshotId,year));

export function assetViews(book: Book, state: TaxPlanningState, refs: PlanningSnapshot[], year = book.period.year) {
  const entries = new Map(book.entries.map(e => [e.id, e])), credit = vatCredits(book);
  const records = latestPlanning(state.depreciation);
  return latestPlanning(state.assets).map(asset => {
    const reasons: string[] = [], entry = entries.get(asset.entryId);
    const linked = !!entry && entry.date === asset.entryEvidence.date && entry.supply === asset.entryEvidence.supply &&
      entry.vat === asset.entryEvidence.vat && entry.total === asset.entryEvidence.total && entry.account === "asset" &&
      !entry.check && !entry.dateMissing && entry.use === "business" && entry.direction === "purchase" &&
      !!matchingDoc(book.docs, asset.source) && book.docs.some(d=>entry.docIds.includes(d.id)&&d.sha256===asset.source?.sha256);
    if (!linked) reasons.push("취득 거래/원본이 바뀌었거나 현재 대조할 수 없어요.");
    const currentVat = linked && book.profile.taxpayer === "general" ? credit(entry!) : null;
    const expectedBasis = linked && asset.actualVatCredit !== undefined ? entry!.total - asset.actualVatCredit : null;
    const basisKnown = asset.costBasis !== undefined && asset.actualVatCredit !== undefined && proofPresent(book.docs, refs, asset.basisProof);
    if (!basisKnown) reasons.push("취득가액 및 실제 공제 매입세액의 근거를 확인하세요.");
    if (expectedBasis !== null && asset.costBasis !== expectedBasis) reasons.push("원본 총액−실제 공제 부가세와 기록한 취득가액이 다릅니다. 부대비용 등을 대조하세요.");
    if (currentVat !== null && asset.actualVatCredit !== undefined && asset.actualVatCredit !== currentVat)
      reasons.push("현재 원장의 계산 공제액과 기록한 실제 공제액이 다릅니다.");
    if (entry && asset.acquiredOn!==entry.date) reasons.push("기록 취득일과 원장 거래일이 다릅니다. 실제 취득 및 사용 증빙을 대조하세요.");
    if (!asset.inServiceOn || asset.inServiceOn < asset.acquiredOn) reasons.push("실제 사업사용 시작일을 확인하세요.");
    if (asset.group !== "equipment" || asset.method !== "declining5" || !proofPresent(book.docs, refs, asset.methodProof)) reasons.push("자산 분류·상각방법/내용연수 근거 확인이 필요하거나 지원 범위 밖입니다.");
    const prior = records.filter(r => r.assetKey === asset.key && r.year < year).sort((a,b) => a.year-b.year);
    const thisYear = records.find(r => r.assetKey === asset.key && r.year === year);
    const recordedPrior = prior.reduce((n,r) => n+r.amount,0);
    const startYear = asset.inServiceOn ? Number(asset.inServiceOn.slice(0,4)) : null;
    const end = [asset.dispositionOn,book.profile.closeDate].filter((d):d is string=>!!d).sort()[0];
    const endYear=end?Number(end.slice(0,4)):year;
    const missingPrior = startYear !== null && Array.from({length:Math.max(0,Math.min(year-1,endYear)-startYear+1)},(_,i) => startYear+i).some(y => !prior.some(r => r.year===y && proofPresent(book.docs,refs,r.proof,y)));
    if (missingPrior) reasons.push("과거 연도별 실제 상각기록과 근거가 모두 필요합니다. 추정값으로 대체하지 않아요.");
    if (thisYear && !proofPresent(book.docs, refs, thisYear.proof, year)) reasons.push("당해 상각기록의 자료가 현재 연결되지 않아요.");
    if (asset.dispositionKind !== "none") reasons.push("처분·개인전용·폐업의 잔존재화/처분손익 검토는 별도 근거가 필요합니다.");
    if (prior.some(d=>d.year>endYear)||thisYear&&year>endYear) reasons.push("사용 종료 이후 상각기록이 있습니다. 실제 신고·정정 자료를 대조하세요.");
    const beforeEnd = !end || end >= String(year)+"-01-01";
    const remaining = basisKnown && !missingPrior && (!thisYear||proofPresent(book.docs,refs,thisYear.proof,year)) ? asset.costBasis! - recordedPrior - (thisYear?.amount ?? 0) : null;
    if (remaining !== null && remaining < 0) reasons.push("기록한 누계상각액이 취득가액을 넘습니다.");
    // Narrow existing supported estimate: only acquisition/use commencement year, with all source facts.
    // Prior actual dep is shown separately; no historical rate/asset rules are inferred from it.
    if (year<2026||year>2027) reasons.push("이 연도의 실제 상각률·적용례는 검증 범위 밖이라 상각 추정을 보류합니다.");
    const canEstimate = year>=2026&&year<=2027&&linked && entry!.date===asset.acquiredOn && basisKnown && expectedBasis === asset.costBasis && (currentVat === null || asset.actualVatCredit === currentVat) &&
      asset.group === "equipment" && asset.method === "declining5" && proofPresent(book.docs,refs,asset.methodProof) &&
      startYear === year && !!asset.inServiceOn && asset.inServiceOn >= asset.acquiredOn && asset.costBasis! > 1_000_000 &&
      (asset.dispositionKind === "none" || !!asset.dispositionOn) && beforeEnd && (!end || asset.inServiceOn <= end);
    const candidate = canEstimate ? assetCost(asset.costBasis!,asset.inServiceOn!,year,true,end).used : null;
    if (startYear !== year && startYear !== null && !missingPrior) reasons.push("전기 실제 상각잔액을 표시했어요. 현재 연도 상각한도는 기존 지원범위 밖이라 확정하지 않습니다.");
    return { ...asset, linked, currentVat, expectedBasis, prior, thisYear: thisYear ?? null, remaining, candidate,
      history: state.assets.filter(r => r.key===asset.key).length, reasons, ruleRefs: ["asset","asset2027","assetRate","vat","vat2026"] as const };
  });
}

const endOfMonth = (year:number, month:number) => new Date(Date.UTC(year,month,0)).toISOString().slice(0,10);
const nextMonth10 = (year:number,month:number) => filingDay(new Date(Date.UTC(year,month,10)).toISOString().slice(0,10));
export type CalendarKind = "withholding" | "regularSimple" | "regularAnnual" | "dailyStatement" | "businessSimple" | "businessAnnual";
interface Candidate { kind: CalendarKind; period: string; due: string; payment: PayRevision; grace?: string }
const taskLabels: Record<CalendarKind,string> = { withholding:"원천세 신고·납부", regularSimple:"근로 간이지급명세서", regularAnnual:"근로 지급명세서", dailyStatement:"일용근로 지급명세서", businessSimple:"사업소득 간이지급명세서", businessAnnual:"사업소득 지급명세서" };
/** Confirmed inputs only; dates are general statutory candidates, not determinations of filing duty, accepted filing or penalty. */
export function payCalendar(book: Book, state: TaxPlanningState) {
  const payments = latestPlanning(state.payments);
  const pending: Array<{payment:PayRevision;reasons:string[]}>=[], candidates: Candidate[]=[];
  for (const p of payments) {
    const reasons: string[]=[];
    if (!p.checkedPayment || !matchingDoc(book.docs,p.source)) reasons.push("실제 지급일·지급 형태의 자료를 대조하세요.");
    if (p.entryId) {
      const entry=book.entries.find(e=>e.id===p.entryId && e.account==="payroll" && e.direction==="purchase" && e.use==="business" && !e.check && !e.dateMissing);
      if (!entry) reasons.push("연결된 급여 거래가 현재 없거나 확인 대기입니다.");
    }
    const when = p.deemedOn ?? p.paidOn;
    if (!when || parseDate(when)!==when) reasons.push("실제 지급일/법률상 지급 의제의 확인이 필요합니다.");
    if (p.employmentClass==="unknown" || p.employmentClass==="other") reasons.push("지원하는 지급형태(상용·일용·원천징수대상 사업소득)인지 확인하세요.");
    if (when && !/^202[67]-/.test(when)) reasons.push("2026~2027 지급분 외 법정일 자동 안내는 지원하지 않습니다.");
    if (p.employmentClass==="business" && !p.industryCode) reasons.push("사업소득 업종구분을 확인하세요.");
    if (p.paidOn && p.attribution.slice(0,4)<p.paidOn.slice(0,4) && p.employmentClass==="business" && p.businessKind!=="ordinary") {
      // 연말정산 사업소득의 지급 의제가 달라질 수 있어 업종 미확인 연도 경계를 안내 대상으로만 남긴다.
      reasons.push("사업소득 연도 경계를 넘는 지급은 연말정산 대상·지급의제 등 예외를 확인하세요.");
    }
    if (p.deemedOn) reasons.push("지급 의제일 적용 근거는 별도 확인 대상입니다. 일반 일정만으로 확정하지 않아요.");
    if (p.paidOn && book.profile.closeDate && p.paidOn>book.profile.closeDate) reasons.push("폐업 이후 실제 지급·정정 내역은 별도 확인이 필요합니다.");
    // A year-end attribution/payment mismatch can involve statutory deemed payment. Preserve dates, do not assume.
    if (p.paidOn && p.attribution.slice(0,4)<p.paidOn.slice(0,4) && p.employmentClass!=="business") reasons.push("연도 경계를 넘은 근로 지급은 소득세법 §135 등의 지급의제를 검토하세요.");
    if (reasons.length) {pending.push({payment:p,reasons});continue;}
    const [year,month]=when!.split("-").map(Number) as [number,number];
    const half=month<=6?1:2, monthKey=when!.slice(0,7), halve=year+"-H"+half;
    const close=book.profile.closeDate, closing=close?.startsWith(year+"-") && parseDate(close)===close;
    const closeMonth=closing?Number(close!.slice(5,7)):0;
    const closureHalf=closing?(closeMonth<=6?1:2):0;
    const closurePeriod=closing && closureHalf===half;
    const annualEnd=closing ? filingDay(endOfMonth(year,closeMonth+2)) : filingDay(year+1+"-03-10");
    const simpleCloseEnd=closing ? filingDay(endOfMonth(year,closeMonth+1)) : "";
    if (book.profile.payTax==="half") {
      // Closed businesses may require shortened withholding periods; no assumed standard half-year deadline.
      if (closing) pending.push({payment:p,reasons:["폐업 반기납부 승인·정산 시점을 별도 확인하세요. 원천세 납부일은 보류했어요."]});
      else candidates.push({kind:"withholding",period:halve,due:nextMonth10(year,half===1?6:12),payment:p,grace:"반기별 납부 승인 여부를 확인하세요."});
    } else candidates.push({kind:"withholding",period:monthKey,due:nextMonth10(year,month),payment:p});
    const monthlyDue=filingDay(endOfMonth(year,month+1));
    if (p.employmentClass==="regular") {
      candidates.push({kind:"regularSimple",period:year===2026?halve:monthKey,due:closurePeriod&&year===2026?simpleCloseEnd:year===2026?filingDay(endOfMonth(year,half===1?7:13)):monthlyDue,payment:p,
        grace:[year===2027?"2027년 법정 월별 기한과 미제출 가산세 특례는 별개입니다. 반기 납부·인원·실제 제출 등 확인 후 특례를 판단하세요.":"",closurePeriod?"폐업을 이유로 간이 기한까지 정규 지급명세서를 실제 제출한 경우의 면제 여부를 검토하세요.":""].filter(Boolean).join(" ")});
      candidates.push({kind:"regularAnnual",period:String(year),due:annualEnd,payment:p});
    } else if (p.employmentClass==="daily") candidates.push({kind:"dailyStatement",period:monthKey,due:monthlyDue,payment:p});
    else if (p.employmentClass==="business") {
      candidates.push({kind:"businessSimple",period:monthKey,due:monthlyDue,payment:p});
      candidates.push({kind:"businessAnnual",period:String(year),due:annualEnd,payment:p,grace:"월별 간이지급명세서를 모두 제출했으면 연간 제출 면제 대상일 수 있습니다. 연말정산 사업소득은 예외이므로 실제 제출·업종 확인 필요."});
    }
  }
  const by=new Map<string,Candidate[]>();
  for (const c of candidates) {const k=c.kind+"/"+c.period+"/"+c.due; const a=by.get(k)??[];a.push(c);by.set(k,a);}
  const marks=latestPlanning(state.taskMarks);
  const tasks=[...by].map(([key,group])=>{
    const [first]=group, ids=group.map(x=>x.payment.id).sort();
    const taskKey=key+"/"+ids.join(".");
    const mark=marks.find(m=>m.taskKey===taskKey);
    const sumTax=(field:"nationalTax"|"localTax")=>group.every(c=>c.payment[field]!==undefined)?group.reduce((n,c)=>n+c.payment[field]!,0):null;
    return {key:taskKey,kind:first!.kind,title:taskLabels[first!.kind],period:first!.period,due:first!.due,
      paymentKeys: group.map(x=>x.payment.key),gross:group.reduce((n,c)=>n+c.payment.gross,0),
      nationalTax:sumTax("nationalTax"),localTax:sumTax("localTax"),grace:[first!.grace,first!.due>"2027-12-31"?"2028년 이후 공휴일 전체 반영은 미검증입니다. 공식 달력을 확인하세요.":""].filter(Boolean).join(" ")||null,
      mark:mark??null, evidencePresent:!!matchingDoc(book.docs,mark?.proof?.source), ruleRefs:first!.kind==="withholding"?["withholding"]:first!.kind.startsWith("business")?["statements","businessStatement"]:["statements","monthly"]};
  }).sort((a,b)=>a.due.localeCompare(b.due)||a.key.localeCompare(b.key));
  return {payments,tasks,pending, historicalMarks:marks.filter(m=>!tasks.some(t=>t.key===m.taskKey)).length};
}

export function lossViews(book: Book,state:TaxPlanningState,refs:PlanningSnapshot[]) {
  const uses=latestPlanning(state.lossUses);
  return latestPlanning(state.losses).map(lot=>{
    const rows=uses.filter(u=>u.lossKey===lot.key).sort((a,b)=>a.claimYear-b.claimYear);
    const recorded=rows.reduce((n,u)=>n+u.amount,0),reasons:string[]=[];
    if (!proofPresent(book.docs,refs,lot.proof,lot.originYear)) reasons.push("발생연도 근거 자료가 현재 연결되지 않아요.");
    if (rows.some(u=>!proofPresent(book.docs,refs,u.proof,u.claimYear))) reasons.push("사용연도의 근거를 재확인하세요.");
    const generalEnd=lot.originYear>=2020&&lot.originYear<=2027?lot.originYear+15:null;
    if (!generalEnd) reasons.push("발생연도 적용법·경과규정 검토 후 만료연도를 확인하세요.");
    if (lot.incomeClass!=="business") reasons.push("임대업·미확인 유형의 공제대상 소득 제한을 별도로 검토하세요.");
    if (recorded>lot.amount) reasons.push("기록된 사용액이 발생금액을 넘습니다.");
    if (rows.some(u=>generalEnd!==null&&u.claimYear>generalEnd)) reasons.push("일반 기간 이후 사용된 기록이 있어 해당 신고 근거를 확인하세요.");
    return {...lot,rows,recorded,remaining:lot.amount-recorded,generalEnd,reasons,history:state.losses.filter(r=>r.key===lot.key).length,ruleRefs:["loss"] as const};
  }).sort((a,b)=>a.originYear-b.originYear||a.key.localeCompare(b.key));
}
/** Nominal earliest-first allocation within explicit business-only assumptions, never changes claims. */
export function lossPreview(book:Book,state:TaxPlanningState,refs:PlanningSnapshot[],year:number,amount:number) {
  const lots=lossViews(book,state,refs).filter(r=>r.originYear<year&&r.remaining>0);
  const blocked=lots.filter(l=>l.reasons.length||l.rows.some(u=>u.claimYear>=year)||l.generalEnd===null);
  if (blocked.length) return {rows:[],unallocated:amount,reasons:["확인되지 않은 이전 자료 또는 현재/이후 사용 기록이 있어 자동 배분을 보류했어요."],blocked:blocked.map(l=>l.key)};
  let left=amount;
  const rows=lots.filter(l=>year<=l.generalEnd!).map(l=>{const used=Math.min(left,l.remaining);left-=used;return{lossKey:l.key,originYear:l.originYear,amount:used};}).filter(r=>r.amount>0);
  return {rows,unallocated:left,reasons:["일반 사업소득·경과기간 가정의 참고 배분입니다. 실제 공제 가능·금액·과거 사용은 신고자료로 별도 확인하세요."],blocked:[]};
}

export type Scenario = {year:number; half?:1|2; taxpayer?:Book["profile"]["taxpayer"]; pensionSavings?:number|null; retirementPension?:number|null; carriedLoss?:number|null; consumerFacing?:boolean; selfFiling?:boolean};
export interface TraceLine { key:string;no:string;label:string;amount?:number;tax?:number;text?:string }
const formLines=(f:FormView)=>{ const used=new Map<string,number>(); return f.lines.map(line=>{
  const field=/^\d+$/.test(line.no)&&line.no!=="88"&&!f.id.includes("invoices")?line.no:line.no+"/"+line.label;
  const n=used.get(field)??0;used.set(field,n+1);return{...line,key:f.id+"/"+field+"/"+n};});};
function entryRefs(rows:Entry[],allocation?:(e:Entry)=>number) {
  return rows.map(e=>({id:e.id,docIds:e.docIds,date:e.date,supply:e.supply,vat:e.vat,allocatedVat:allocation?.(e)}));
}
function vatEvidence(book:Book,form:FormView){
  const entries=book.entries.filter(e=>inPeriod(e,book.period)&&e.direction==="purchase"&&e.use!=="personal");
  const invoice=entries.filter(e=>e.evidence==="tax_invoice"),card=entries.filter(e=>(e.evidence==="card"||e.evidence==="cash_receipt")&&vatStatus(e,book).ok);
  const rows:Record<string,Entry[]>={"10":invoice.filter(e=>e.account!=="asset"),"12":invoice.filter(e=>e.account==="asset"),"45":card.filter(e=>e.account==="asset"),
    "53":invoice.filter(e=>!vatStatus(e,book).ok&&e.vat!==0)};
  const direct=Object.entries(rows).flatMap(([line,items])=>{const value=form.lines.find(l=>l.no===line);
    // Verify against the actual exported form; only known direct input rows, never infer deemed inputs.
    if(!value||items.reduce((n,e)=>n+e.supply,0)!==value.amount||items.reduce((n,e)=>n+e.vat,0)!==value.tax)return[];
    return [{line,kind:"exact-amount-and-vat",count:items.length,rows:entryRefs(items).slice(0,100),amount:value.amount,vat:value.tax,description:"현재 계산식의 직접 매입 구성입니다."}];
  });
  const shared=sharedInput(book,book.period),form54=form.lines.find(l=>l.no==="54");
  if(shared&&form54&&form54.tax===shared.cut.vat&&form54.amount===shared.cut.supply){const items=entries.filter(shared.has);if(items.reduce((n,e)=>n+shared.cutOf(e),0)===shared.cut.vat)direct.push({line:"54",kind:"exact-allocated-vat-only",count:items.length,rows:entryRefs(items,shared.cutOf).slice(0,100),amount:shared.cut.supply,vat:shared.cut.vat,description:"면세 몫 공통매입세액을 거래별로 배분한 결과입니다. 공급가액은 서식 합계이며 행별 원가 확정 아님."});}
  return direct;
}
export function planningTrace(book: Book|PersonalBook, today?:string) {
  const business="period" in book,year=business?book.period.year:book.year;
  const forms=business?businessForms(book):personalForms(book,today);
  const range=business?periodRange(book.period):null;
  const sources=business?book.entries.filter(e=>e.date.startsWith(year+"-")||e.dateMissing).map(e=>({id:e.id,date:e.date,docIds:e.docIds,review:!!e.check||!!e.dateMissing,dateMissing:!!e.dateMissing}))
    : [...book.pays,...book.items].filter(e=>e.date.startsWith(year+"-")||e.dateMissing).map(e=>({id:e.id,date:e.date,docIds:e.docIds,review:!!e.check||!!e.dateMissing,dateMissing:!!e.dateMissing}));
  // Reuse actual form data for components rather than calculating the whole return again.
  const incomeForm=forms.find(f=>f.id==="income"||f.id==="income-simple"||f.id==="deduction");
  const numbers=business?new Set(["19","20","21","23","25","29","31","32","37"]):new Set(["13","14","31","33","36","48","60","63"]);
  const components=incomeForm?.lines.filter(l=>l.amount!==undefined&&(numbers.has(l.no)||l.strong)).map(l=>({label:l.label,amount:l.amount!}))??[];
  const vatForm=forms.find(f=>f.id==="vat"&&f.lines.length);
  const direct=business&&vatForm?vatEvidence(book,vatForm):[];
  return {mode:business?"business" as const:"personal" as const,year,half:business?book.period.half:null,components,
    forms:forms.map(f=>{
      const half=business&&book.profile.taxpayer==="general"&&["vat","card-slips","sales-invoices","purchase-invoices"].includes(f.id);
      const scope=half&&range?sources.filter(r=>r.dateMissing||r.date>=range.start&&r.date<=range.end):sources;
      const vatForm=f.id==="vat"||f.id==="vat-simple"||f.id==="card-slips"||f.id.includes("invoices");
      return {id:f.id,title:f.title,official:f.official,result:f.result,estimateOnly:!!f.estimateOnly,missing:f.missing,notes:f.notes,
        lines:formLines(f),ruleRefs:vatForm?["vat",...(year<=2026?["vat2026"]:[])]:["income",...(year<=2026?["income2026"]:[])],
        lineEvidence:f.id==="vat"?direct:[],sourceScope:{count:scope.length,rows:scope.slice(0,100),truncated:scope.length>100,exactAttribution:false}};
    }),
    note:"실제 표시 서식과 동일 계산 결과입니다. 확인된 일부 매입행의 직접 구성·안분 금액을 제시하고 그 외 원장 범위는 행별 정확한 인과관계가 아닙니다. 관련 법령의 현재/2026 본문은 열람용이며 역사법·경과규정 전체를 자동 재판정하지 않습니다. 미확인과 추정은 그대로 유지합니다."};
}
export function comparePlanning(book:Book|PersonalBook,scenario:Scenario,today?:string) {
  const before=planningTrace(book,today),copy=structuredClone(book);
  if ("period" in copy) {
    selectPeriod(copy,{year:scenario.year,half:scenario.half??copy.period.half});
    if(scenario.taxpayer) updateProfile(copy,{taxpayer:scenario.taxpayer});
    for(const key of ["pensionSavings","retirementPension","carriedLoss","consumerFacing","selfFiling"] as const)
      if(scenario[key]!==undefined) Object.assign(copy.answers,{[key]:scenario[key]});
  } else {
    selectPersonalYear(copy,scenario.year);
    if(scenario.selfFiling!==undefined)copy.answers.selfFiling=scenario.selfFiling;
  }
  const after=planningTrace(copy,today);
  const old=new Map(before.forms.flatMap(f=>f.lines.map(l=>[l.key,l] as const))),next=new Map(after.forms.flatMap(f=>f.lines.map(l=>[l.key,l] as const)));
  const changes=[...new Set([...old.keys(),...next.keys()])].flatMap(key=>{
    const a=old.get(key),b=next.get(key);
    if(a?.amount===b?.amount&&a?.tax===b?.tax&&a?.text===b?.text&&!!a===!!b)return[];
    return [{key,before:a??null,after:b??null,amountDelta:a?.amount!==undefined&&b?.amount!==undefined?b.amount-a.amount:null,taxDelta:a?.tax!==undefined&&b?.tax!==undefined?b.tax-a.tax:null}];
  });
  return {before,after,changes,assumption:"읽기 전용 가정 비교이며 과세유형·공제·신고 자격을 확인하거나 실제 답변을 변경하지 않습니다."};
}
