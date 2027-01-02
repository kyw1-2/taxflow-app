import { useRef, useState } from "react";
import { ChevronRight, Download, Upload } from "lucide-react";
import { Link } from "react-router-dom";
import { type Answers, type PersonalAnswers, type Profile, buildQuestions, calculatePersonal, childCutoff, consumerTrade, CREDIT_ENDED, wageImport, FREELANCE_CODES, freelanceTaxName, industries, sellsExempt, letsProperty, sector, vatKey, periodLabel, yearPays, viewedPeriod } from "@taxflow/tax-core";
import { call, fileUrl, useBox, useUndo } from "../lib/box";
import { useUpload } from "../lib/upload";
import { comma, personalYears, toNumber, won } from "../lib/format";
import { Field, Sheet } from "../ui/base";
import { HometaxFolder } from "../ui/hometax";
import { IndustryField } from "../ui/industry";
import { Tenants } from "../ui/tenants";
import { UploadReportCard } from "../ui/upload";

const PROFILE: { key: keyof Profile; label: string; type?: "date" | "email" | "tel"; hint?: string; wide?: true }[] = [
  { key: "name", label: "상호" }, { key: "owner", label: "대표자 이름" }, { key: "bizNo", label: "사업자등록번호" }, { key: "birth", label: "생년월일", type: "date" },
  { key: "openDate", label: "개업일", type: "date" }, { key: "closeDate", label: "폐업일 (닫았을 때만)", type: "date" }, { key: "address", label: "사업장 주소", wide: true }, { key: "bizType", label: "업태" }, { key: "bizItem", label: "종목" },
  { key: "industryCode", label: "업종코드" }, { key: "phone", label: "사업장 전화", type: "tel" }, { key: "mobile", label: "휴대전화", type: "tel" }, { key: "email", label: "이메일", type: "email", wide: true },
];
const PLACEHOLDER: Partial<Record<keyof Profile, string>> = {
  bizNo: "숫자 10자리", bizType: "예: 음식점업", bizItem: "예: 커피 전문점", phone: "02-123-4567", mobile: "010-1234-5678", email: "예: name@example.com",
};
const MONEY: { key: keyof Answers; label: string }[] = [
  { key: "vatPrepaid", label: "미리 낸 부가세 (예정고지)" }, { key: "incomePrepaid", label: "미리 낸 소득세 (중간예납)" }, { key: "nationalPension", label: "국민연금" }, { key: "healthInsurance", label: "건강보험료" },
  { key: "yellowUmbrella", label: "노란우산" }, { key: "pensionSavings", label: "연금저축" }, { key: "retirementPension", label: "IRP" },
  { key: "carriedLoss", label: "지난해까지의 손실 (이월결손금)" },
];
const WAGE: { key: keyof Answers; label: string }[] = [
  { key: "wageGross", label: "총급여" }, { key: "wageTax", label: "연말정산 결정세액" }, { key: "wagePension", label: "급여에서 뗀 국민연금" },
  { key: "wageHealth", label: "급여에서 뗀 건강보험 (장기요양 포함)" }, { key: "wageEmployment", label: "급여에서 뗀 고용보험" },
  { key: "wageCard", label: "연말정산의 신용카드 등 소득공제" }, { key: "wageHousing", label: "연말정산의 주택자금 공제" },
  { key: "wageCredits", label: "보험·의료비·교육비·기부금·월세 세액공제 합계" },
];
const OTHER: { key: keyof Answers; label: string; hint?: string }[] = [{ key: "otherIncome", label: "비용을 뺀 소득금액", hint: "받은 돈의 40%예요." }, { key: "otherTax", label: "미리 뗀 소득세" }];
const LIVING: { key: keyof Answers; label: string }[] = [
  { key: "rentPaid", label: "사는 집 월세 (무주택)" }, { key: "medicalSelf", label: "의료비 · 본인, 65세 이상, 장애인" }, { key: "medicalFamily", label: "의료비 · 그 밖의 가족" },
  { key: "educationChild", label: "교육비 · 고등학생까지" }, { key: "educationUniv", label: "교육비 · 대학생과 본인" },
];
const COUNT: [string, string][] = Array.from({ length: 21 }, (_, n) => [String(n), `${n}명`]);

function Count({ id, label, value, onChange }: { id?: string; label: string; value: number | null; onChange: (value: number) => void }) {
  return <Choice id={id} label={label} value={value === null ? null : String(value)} options={COUNT} onChange={v => onChange(Number(v))} />;
}
function Choice({ id, label, value, options, onChange, wide }: { id?: string; wide?: boolean; label: string; value: string | null; options: [string, string][]; onChange: (value: string) => void }) {
  const selected = options.find(([key]) => key === value)?.[1];
  return (
    <label id={id} className={wide ? "field long" : "field"}>
      <span>{label}</span>
      <select value={value ?? ""} onChange={(event) => onChange(event.target.value)}>
        {value === null && <option value="" disabled>고르세요</option>}
        {options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
      </select>
      {selected && <span className="choice-text" aria-hidden>{selected}</span>}
    </label>
  );
}
const YES: [string, string][] = [["true", "네"], ["false", "아니요"]];
const FILING_GUIDE = {
  general: "부가세는 반기별로, 종합소득세는 한 해씩 신고해요.",
  simplified: "한 해 매출로 간이과세자 부가세 신고서를 채워요. 종합소득세도 따로 신고해요.",
  exempt: "부가세 대신 사업장현황신고서에 한 해 수입을 적어요. 종합소득세도 따로 신고해요.",
};

/** 개인 장부에 올린 그해 월급을 옮긴다. 무엇이 들어가는지 먼저 보이고, 적어 둔 금액은 고른 것만 바꾼다. */
function WageFromPersonal() {
  const { box, act } = useBox();
  const [off, setOff] = useState<Partial<Record<keyof Answers, boolean>> | null>(null);
  const { answers, period } = box.business, found = wageImport(box.personal, period.year);
  const rows = (found?.rows ?? []).filter(({ key, amount }) => answers[key] !== amount);
  if (!found || !rows.length) return null;
  const chosen = off ? rows.filter(({ key }) => !off[key]) : [];
  return <>
    <button type="button" className="button quiet" onClick={() => setOff(Object.fromEntries(rows.map(({ key }) => [key, answers[key] != null])))}>개인 장부에서 가져오기</button>
    {off && <Sheet title={`개인 장부의 ${period.year}년 월급`} onClose={() => setOff(null)}>
      <div className="family">
        {rows.map(({ key, amount }) => <button key={key} type="button" className="button choice" aria-pressed={!off[key]} onClick={() => setOff({ ...off, [key]: !off[key] })}>
          <span>{WAGE.find(row => row.key === key)!.label}<small>{won(amount)}{answers[key] != null && ` · 지금 ${won(answers[key] as number)}`}</small></span><span className="switch" aria-hidden />
        </button>)}
        <p className="note">{rows.some(({ key }) => answers[key] != null) && "이미 적어 둔 금액은 켠 것만 바꿔요. "}{found.unsettled && "결정세액은 원천징수영수증에서 확인해 따로 적어 주세요. "}공제는 개인 장부의 자료로 셈한 값이에요. 회사 연말정산과 다르면 영수증을 따라 고쳐 주세요.</p>
        <button type="button" className="button big" disabled={!chosen.length} onClick={async () => {
          if (await act("PATCH", "/api/answers", Object.fromEntries(chosen.map(({ key, amount }) => [key, amount])), { undo: "월급을 가져왔어요" })) setOff(null);
        }}>가져오기</button>
      </div>
    </Sheet>}
  </>;
}

function BusinessSettings() {
  const { box, act } = useBox();
  const { busy, pick, progress } = useUpload();
  const { profile, answers, period } = box.business;
  const general = profile.taxpayer === "general";
  const simple = profile.taxpayer === "simplified";
  const filingDate = box.business.vatFilingDates?.[vatKey(profile.taxpayer, period)];
  const industry = sector({ ...box.business, answers: { ...answers, simpleIndustry: undefined } });
  const years = [0, 1, 2, 3].map((back) => Number(box.today.slice(0, 4)) - back);
  const answer = (patch: Partial<Answers>) => void act("PATCH", "/api/answers", patch);
  return (
    <>
      <section className="card">
        <h2>신고할 기간</h2>
        <div className="grid tight">
          <Choice id="period" label="연도" value={String(period.year)} options={years.map((year) => [String(year), `${year}년`])} onChange={(year) => void act("PATCH", "/api/period", general && year === box.today.slice(0, 4) && box.today.slice(5, 7) < "07" ? { year: Number(year), half: 1 } : { year: Number(year) })} />
          {general && <Choice label="부가세 기간" value={String(period.half)} options={[["1", "상반기 (1~6월)"], ["2", "하반기 (7~12월)"]]} onChange={(half) => void act("PATCH", "/api/period", { half: Number(half) })} />}
          <Choice id="taxpayer" label="과세유형" value={profile.taxpayer} options={[["general", "일반과세자"], ["simplified", "간이과세자"], ["exempt", "면세사업자"]]} onChange={(taxpayer) => void act("PATCH", "/api/profile", { taxpayer })} />
        </div>
        <p role="status">{FILING_GUIDE[profile.taxpayer]}</p>
        <p className="note">과세유형은 사업자등록증 제목 바로 아래 괄호 안에 있어요. 등록증을 올리면 사업자 정보도 함께 채워요.</p>
        <button type="button" className="button quiet" disabled={!!busy} onClick={pick}>{progress || "사업자등록증 올리기"}</button>
        <UploadReportCard />
      </section>
      <section className="card">
        <h2>사업자 정보</h2>
        <div className="grid tight pair">
          {PROFILE.map(({ key, label, type, hint, wide }) => key === "industryCode" ? <IndustryField key={key} value={profile.industryCode} bizType={profile.bizType} bizItem={profile.bizItem} onSave={(industryCode) => act("PATCH", "/api/profile", { industryCode })} /> : <Field id={key} key={key} placeholder={PLACEHOLDER[key]} label={label} type={type} hint={hint} wide={wide} clearable={key === "closeDate"} value={profile[key] ?? ""} onSave={(value) => act("PATCH", "/api/profile", { [key]: value })} />)}
        </div>
      </section>
      <section className="card">
        <h2>가족</h2>
        <p className="note">{period.year}년 종합소득세에만 써요.</p>
        <div className="grid" key={periodLabel(period)}>
          <Count label="부양가족 수(나 빼고)" value={answers.dependents} onChange={(dependents) => answer({ dependents })} />
          <Count label={`${childCutoff(period.year)}년까지 태어난 기본공제 대상 자녀`} value={answers.children} onChange={(children) => answer({ children })} />
          <Count id="elder" label="나와 공제받는 가족 중 70세 이상" value={answers.elder ?? null} onChange={(elder) => answer({ elder })} />
          <Count label="나와 공제받는 가족 중 장애인 · 중증환자" value={answers.disabled ?? null} onChange={(disabled) => answer({ disabled })} />
          <Choice label="배우자 없이 자녀 양육" value={answers.single == null ? null : String(answers.single)} options={YES} onChange={(value) => answer({ single: value === "true" })} />
          <Choice label="배우자가 있는 여성 · 가족을 부양하는 여성 세대주" value={answers.woman == null ? null : String(answers.woman)} options={YES} onChange={(value) => answer({ woman: value === "true" })} />
          {period.year >= 2024 && period.year <= 2026 && <>
            <Choice id="newborn" label={`${period.year}년에 태어나거나 입양한 아이`} value={answers.newborn == null ? null : String(answers.newborn)} options={[["0", "없음"], ["1", "첫째"], ["2", "둘째"], ["3", "셋째 이상"]]} onChange={(value) => answer({ newborn: Number(value) })} />
            <Choice id="married" label={`${period.year}년 혼인신고 · 생애 첫 혼인공제`} value={answers.married == null ? null : String(answers.married)} options={YES} onChange={(value) => answer({ married: value === "true" })} />
          </>}
        </div>
        {period.year >= 2027 && <p className="note">{CREDIT_ENDED}</p>}
      </section>
      <section className="card">
        <h2>이미 낸 세금과 보험·저축</h2>
        <p className="note">{general ? "예정고지 부가세는 선택한 반기, 나머지는 한 해 동안 낸 돈을 적어 주세요." : "한 해 동안 낸 돈을 적어 주세요."}</p>
        <div className="grid" key={periodLabel(period)}>
          {MONEY.filter(({ key }) => general || key !== "vatPrepaid").map(({ key, label }) => <Field key={key} id={key} label={label} money value={answers[key] == null ? "" : comma(answers[key] as number)} onSave={(value) => act("PATCH", "/api/answers", { [key]: toNumber(value) })} />)}
          {simple && <Field id="vatPrepaid" label="7월 예정부과 또는 예정신고 세액" money value={answers.vatPrepaid == null ? "" : comma(answers.vatPrepaid)}
            onSave={value => act("PATCH", "/api/answers", { vatPrepaid: toNumber(value) })} />}
          {simple && answers.simpleVatPaid != null && <Field label="실제 낸 부가세 중 장부에 없는 금액" money value={comma(answers.simpleVatPaid)}
            onSave={value => act("PATCH", "/api/answers", { simpleVatPaid: toNumber(value) })} />}
        </div>
      </section>
      {profile.taxpayer !== "exempt" && letsProperty({ profile }) && <Tenants />}
      <section className="card">
        <h2>직장 월급</h2>
        <p className="note">직장도 다녔다면 사업소득과 합쳐 신고해요. 근로소득 원천징수영수증을 올리면 채워져요.</p>
        <WageFromPersonal />
        <div className="grid" key={periodLabel(period)}>
          {WAGE.slice(0, answers.wageGross ? undefined : 1).map(({ key, label }) => <Field key={key} id={key} label={label} money value={answers[key] == null ? "" : comma(answers[key] as number)} onSave={(value) => act("PATCH", "/api/answers", { [key]: toNumber(value) })} />)}
        </div>
      </section>
      <section className="card">
        <h2>강연료·원고료</h2>
        <p className="note">8.8%를 떼고 받은 돈이에요. 기타소득 원천징수영수증을 올리면 채워져요.</p>
        <div className="grid" key={periodLabel(period)}>
          {OTHER.slice(0, answers.otherIncome ? undefined : 1).map(({ key, label, hint }) => <Field key={key} id={key} label={label} hint={hint} money value={answers[key] == null ? "" : comma(answers[key] as number)} onSave={(value) => act("PATCH", "/api/answers", { [key]: toNumber(value) })} />)}
        </div>
      </section>
      {period.year <= 2029 && <section className="card">
        <h2>월세·의료비·교육비</h2>
        <p className="note">2년 넘게 사업하고, 카드·현금영수증을 받고, 장부와 사업용 계좌로 신고하고, 밀린 세금이 없는 성실사업자가 받아요. 성실신고확인서를 낸 사업자도 돼요.</p>
        <div className="grid" key={periodLabel(period)}>
          <Choice id="faithful" label="성실사업자예요" value={answers.faithful == null ? null : String(answers.faithful)} options={YES} onChange={(value) => answer({ faithful: value === "true" })} />
          {answers.faithful && LIVING.map(({ key, label }) => <Field key={key} id={key} label={label} money value={answers[key] == null ? "" : comma(answers[key] as number)} onSave={(value) => act("PATCH", "/api/answers", { [key]: toNumber(value) })} />)}
        </div>
      </section>}
      <section className="card">
        <h2>업종과 신고 방법</h2>
        <p className="note">전자신고 공제는 직접 신고할 때만 적용하세요.</p>
        <div className="grid" key={periodLabel(period)}>
          <Choice label="직접 전자신고 예정" value={String(answers.selfFiling !== false)} options={YES} onChange={(value) => answer({ selfFiling: value === "true" })} />
          {answers.lateFiling != null && <Choice id="lateFiling" label={`${period.year}년 종합소득세를 기한 안에 신고하지 않았어요`} value={String(answers.lateFiling)} options={YES} onChange={(value) => answer({ lateFiling: value === "true" })} />}
          {profile.taxpayer !== "exempt" && <Choice id="consumerFacing" label="카드 공제 대상 업종·직전 연도 공급가액 10억원 이하" value={answers.consumerFacing === null && !consumerTrade(box.business) ? null : String(answers.consumerFacing ?? true)} options={YES} onChange={(value) => answer({ consumerFacing: value === "true" })} />}
          {general && (answers.smallPriorSales != null || buildQuestions(box.business).some(question => question.answerKey === "smallPriorSales")) &&
            <Choice id="smallPriorSales" label={`${period.year - 1}년 공급가액 3억원 미만 (면세 포함)`} value={answers.smallPriorSales == null ? null : String(answers.smallPriorSales)} options={YES} onChange={(value) => answer({ smallPriorSales: value === "true" })} />}
          {answers.afterClose != null && profile.closeDate && <Choice id="afterClose" label="폐업일 뒤 날짜의 거래를 부가세에 넣기" value={String(answers.afterClose)} options={YES} onChange={(value) => answer({ afterClose: value === "true" })} />}
          {profile.taxpayer !== "exempt" && <Choice id="vehicle" wide label="업무에 쓰는 차" value={answers.vehicle} options={[["passenger", "일반 승용차"], ["deductible", "경차·화물차·9인승 이상"]]} onChange={(vehicle) => answer({ vehicle: vehicle as Answers["vehicle"] })} />}
          {(general || simple) && (answers.sharedCosts != null || sellsExempt(box.business)) && <Choice id="sharedCosts" wide label="면세 상품에도 함께 쓴 비용" value={String(answers.sharedCosts ?? true)}
            options={[["true", "월세·전기 등을 함께 써요"], ["false", "과세 상품에만 써요"]]} onChange={value => answer({ sharedCosts: value === "true" })} />}
          {simple && answers.simpleIndustry && !industry.rate && !industry.mixed &&
            <Choice wide label="직접 고른 업종" value={answers.simpleIndustry} options={Object.entries(industries)}
              onChange={value => answer({ simpleIndustry: value as Answers["simpleIndustry"] })} />}
          {!general && answers.taxpayerChanged && <Choice id="taxpayerChanged" label={`${period.year}년 중 과세유형 변경`} value="true" options={YES} onChange={value => answer({ taxpayerChanged: value === "true" })} />}
          {(general || (simple && filingDate)) && <Field id="filingDate" wide label="부가세 확정 전자신고일" type="date" value={filingDate ?? ""}
            hint={simple ? "정기 신고 기간 안의 날짜를 적어 주세요." : "기한이 지났다면 연장 승인을 받은 경우만 적으세요. 기한후·수정신고는 제외해요."}
            onSave={(date) => act("PATCH", "/api/vat-filing-date", { ...period, date })} />}
        </div>
        {(general || simple) && filingDate && <button type="button" className="text-link" onClick={() => void act("PATCH", "/api/vat-filing-date", { ...period, date: null })}>정기 기한 기준으로 되돌리기</button>}
      </section>
    </>
  );
}

function PersonalSettings() {
  const { box, act } = useBox();
  const { person, answers, year } = box.personal;
  const pays = yearPays(box.personal);
  const years = personalYears(box.today, year);
  const answer = (patch: Partial<PersonalAnswers>) => void act("PATCH", "/api/personal", { answers: patch });
  const text = (key: keyof typeof person, label: string) => <Field id={key} label={label} value={person[key] ?? ""} onSave={(value) => act("PATCH", "/api/personal", { person: { [key]: value } })} />;
  const flag = (key: "spouse" | "married" | "noHouse" | "bigFreelance" | "single" | "woman", label: string) =>
    <Choice id={key} label={label} value={answers[key] == null ? null : String(answers[key])} options={YES} onChange={(value) => answer({ [key]: value === "true" })} />;
  const count = (key: "olderChildren" | "youngerChildren" | "parents" | "seniors" | "siblings" | "elder" | "disabled", label: string) =>
    <Count label={label} value={answers[key]} onChange={(value) => answer({ [key]: value })} />;
  const documented = pays.some((pay) => pay.kind === "freelance");
  const net = !documented && (answers.job === "freelancer" || answers.job === "both");
  // 월급이 없다고 답했으면 월급과 회사 칸은 ‘소득 종류’를 바꿀 때 나온다.
  const onlyFree = !pays.length && !box.personal.docs.some(doc => doc.type === "payroll" || doc.type === "wage_statement") && answers.job === "freelancer" && answers.gross === null && answers.withheld === null;
  const freelance = documented || (net && !!answers.freelanceNet);
  const { other, simpleOk } = calculatePersonal(box.personal);
  const personalHasMortgage = answers.mortgage != null || box.personal.items.some(item => item.category === "mortgage" && item.date.startsWith(`${year}-`));
  return (
    <>
      <section className="card">
        <h2>개인 정보와 소득</h2>
        <div className="grid">
          <Choice label="소득 연도" value={String(year)} options={years.map((item) => [String(item), `${item}년`])} onChange={(value) => void act("PATCH", "/api/personal", { year: Number(value) })} />
          {!pays.some((pay) => pay.kind === "yearly") && <>
            {answers.job && !pays.length && <Choice id="job" label="소득 종류" value={answers.job}
              options={[["employee","월급"],["freelancer",`${freelanceTaxName(year)} 소득`],["both","둘 다"], ...(answers.job === "other" ? [["other","강연료·원고료"] as [string, string]] : [])]}
              onChange={value => answer({job: value as PersonalAnswers["job"]})} />}
            {!onlyFree && <Field id="gross" label="연간 총급여 직접 입력" hint="비우면 급여명세서로 어림해요." money value={answers.gross === null ? "" : comma(answers.gross)} onSave={(value) => act("PATCH", "/api/personal", { answers: { gross: value ? toNumber(value) : null } })} />}
            {!onlyFree && <Field id="withheld" label="한 해 동안 이미 낸 소득세" hint="기납부 소득세 · 지방소득세는 빼고 적어 주세요." money value={answers.withheld === null ? "" : comma(answers.withheld)} onSave={(value) => act("PATCH", "/api/personal", { answers: { withheld: value ? toNumber(value) : null } })} />}
          </>}
          {net && <Field id="freelanceNet" label={`${freelanceTaxName(year, answers.freelanceCode)} 떼고 통장에 받은 돈`} hint="원천징수영수증을 올리면 영수증 금액을 써요." money value={answers.freelanceNet == null ? "" : comma(answers.freelanceNet)} onSave={(value) => act("PATCH", "/api/personal", { answers: { freelanceNet: value ? toNumber(value) : null } })} />}
          {net && year >= 2026 && !!answers.freelanceNet && <Choice id="freelanceNetRate" label="받은 돈에서 실제로 뗀 비율" value={answers.freelanceNetRate ?? (freelanceTaxName(year, answers.freelanceCode) === "2.2%" ? "2.2" : "3.3")}
            options={[["2.2", "모두 2.2%"], ["3.3", "모두 3.3%"], ["mixed", "섞였어요"]]} onChange={(value) => answer({ freelanceNetRate: value as PersonalAnswers["freelanceNetRate"] })} />}
          {freelance && <Choice label="직접 전자신고 예정" value={String(answers.selfFiling !== false)} options={YES} onChange={(value) => answer({ selfFiling: value === "true" })} />}
          {text("name", "이름")}{!onlyFree && <>{text("company", "회사 이름")}{text("companyNo", "회사 사업자등록번호")}</>}
          {freelance && <>{text("mobile", "휴대전화")}{text("address", "주소")}</>}
          {!pays.some((pay) => pay.kind === "other") && <Field id="otherNet" label="강연료·원고료로 통장에 받은 돈" hint="8.8%를 떼고 받은 돈이에요. 없으면 비워 두세요." money value={answers.otherNet == null ? "" : comma(answers.otherNet)} onSave={(value) => answer({ otherNet: value.trim() ? toNumber(value) : null })} />}
          {other.gross > 0 && !other.must && <Choice id="otherJoin" label="강연료·원고료를 5월에 합쳐 신고" value={String(answers.otherJoin ?? other.joined)} options={YES} onChange={(value) => answer({ otherJoin: value === "true" })} />}
        </div>
      </section>
      <section className="card">
        <h2>가족과 상황</h2>
        <div className="grid">
          {flag("spouse", "소득이 적은 배우자")}{count("olderChildren", `${childCutoff(year)}년까지 태어난 자녀`)}{count("youngerChildren", `${childCutoff(year)+1}년부터 태어난 자녀`)}
          <Choice label={`${year}년에 태어나거나 입양한 아이`} value={answers.newborn === null ? null : String(answers.newborn)} options={[["0", "없음"], ["1", "첫째"], ["2", "둘째"], ["3", "셋째 이상"]]} onChange={(value) => answer({ newborn: Number(value) })} />
          {count("parents", "소득이 적은 60세 이상 부모님")}{count("seniors", "그중 70세 이상")}{count("siblings", "함께 사는 형제자매 · 20세 이하나 60세 이상")}{count("elder", "나·배우자·형제자매 중 70세 이상")}{count("disabled", "나와 가족 중 장애인 · 중증환자")}
          {flag("woman", "배우자가 있는 여성 · 가족을 부양하는 여성 세대주")}{flag("single", "배우자 없이 자녀 양육")}
          {year >= 2024 && year <= 2026 && flag("married", `${year}년 혼인신고 · 생애 첫 혼인공제`)}{flag("noHouse", "집 없는 세대의 세대주")}
          {personalHasMortgage && <Choice id="mortgage" wide label="주택담보대출 조건" value={answers.mortgage ?? null} options={[["both", "15년 이상 · 고정금리로 나눠 갚기"], ["either", "15년 이상 · 둘 중 하나"], ["plain", "15년 이상 · 둘 다 아님"], ["short", "10~15년 · 둘 중 하나"], ["old", "2011년까지 빌린 대출"], ["no", "조건에 안 맞음"]]} onChange={(value) => answer({ mortgage: value as PersonalAnswers["mortgage"] })} />}
          <Choice id="smallCompany" wide label="중소기업 취업" value={answers.smallCompany} options={[["youth", "34세 이하에 입사"], ["other", "60세 이상·장애인·경력단절"], ["no", "아니요"]]} onChange={(value) => answer({ smallCompany: value as PersonalAnswers["smallCompany"] })} />
          {freelance && <Choice id="freelanceCode" wide label="하는 일" value={answers.freelanceCode} options={FREELANCE_CODES.map((item) => [item.code, item.label])} onChange={(freelanceCode) => answer({ freelanceCode })} />}
          {freelance && flag("bigFreelance", `${year - 1}년 프리랜서 수입이 3,600만원 이상`)}
          {freelance && !simpleOk && <Field id="freelanceCosts" label="일에 쓴 임차료·인건비·재료비" hint="영수증이나 지급명세서가 있는 것만 더해서 적어 주세요. 장비를 산 돈은 빼요." money value={answers.freelanceCosts == null ? "" : comma(answers.freelanceCosts)} onSave={(value) => answer({ freelanceCosts: value.trim() ? toNumber(value) : null })} />}
        </div>
      </section>
    </>
  );
}

type RestoreBookImpact={documents:number;rows:number;period:string;snapshotCount:number;sales?:number;purchases?:number;income?:number;deductionInputs?:number};
const restoreAmount=(value:RestoreBookImpact)=>value.sales!==undefined?`전체 원장 매출 ${won(value.sales)} · 매입 ${won(value.purchases??0)}`:`전체 원장 수입 ${won(value.income??0)} · 공제자료 원금 ${won(value.deductionInputs??0)}`;
type RestorePreview={token:string;expiresAt:number;checkedAt:string;verification:{required:number;missingPreview:number;verifiedPreview:number;legacyPreview:number};impact:{mode:"business"|"personal";replace:boolean;current:RestoreBookImpact;incoming?:RestoreBookImpact;retained?:number;added?:number;removed?:number}[]};
function Transfer({ onRestore }: { onRestore: () => void }) {
  const { box, act } = useBox();
  const { busy, dismiss } = useUpload();
  const undo = useUndo();
  const file = useRef<HTMLInputElement>(null);
  const [restoring, setRestoring] = useState(false);
  const [checked,setChecked]=useState<{backup:File;plan:RestorePreview}|null>(null);
  const [problem,setProblem]=useState("");
  const inspect=async(backup:File)=>{
    setRestoring(true);setChecked(null);setProblem("");
    try{
      const body=new FormData();body.append("file",backup);
      const plan=await call<RestorePreview>("POST","/api/workflows/restore-preview",body,box.mode,undefined,viewedPeriod(box));
      setChecked({backup,plan});
    }catch(error){setProblem((error as Error).message);}
    finally{setRestoring(false);}
  };
  const restore = async () => {
    if(!checked)return;
    const body = new FormData();
    body.append("file", checked.backup);
    body.append("plan",checked.plan.token);
    setRestoring(true);
    if (await act("POST", "/api/restore", body)) {
      dismiss();setChecked(null);
      onRestore();
      undo("백업한 장부를 넣었어요");
    }else{setProblem("장부 또는 백업이 바뀌었거나 시간이 지났을 수 있어요. 다시 검사해 주세요.");setChecked(null);}
    setRestoring(false);
  };
  return <section className="card" aria-label="장부 옮기기">
    <h2>장부 옮기기</h2>
    <p className="note">{box.mode === "personal" ? "개인" : "사업자"} 장부와 원본을 ZIP으로 받아요. 복원하면 백업에 든 장부만 바뀌어요.</p>
    <div className="form-actions">
      <a className="button quiet" href={fileUrl(box, "/api/backup.zip")} download><Download size={18} aria-hidden />백업 받기</a>
      <button type="button" className="button quiet" disabled={restoring || !!busy} onClick={() => file.current?.click()}>
        <Upload size={18} aria-hidden />{restoring ? "확인 중" : "백업 검사하기"}
      </button>
      <input type="file" accept=".zip" aria-label="장부 백업 파일" hidden ref={file} onChange={event => {
        const backup = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (backup) void inspect(backup);
      }} />
    </div>
    {problem&&<p role="alert">{problem}</p>}
    {checked&&<div className="workflow-stack" aria-live="polite">
      <h3>검사 완료 · 아직 복원하지 않았어요</h3>
      <p>{checked.backup.name} · 필수 원본 {checked.plan.verification.required}개 해시 검증, 미리보기 {checked.plan.verification.verifiedPreview}개 확인</p>
      {!!checked.plan.verification.missingPreview&&<p>파생 미리보기 {checked.plan.verification.missingPreview}개 없거나 불일치. 원본은 확인됐으므로 복원시 미리보기만 제외합니다.</p>}
      {!!checked.plan.verification.legacyPreview&&<p>예전 미리보기 {checked.plan.verification.legacyPreview}개는 별도 해시가 없어요.</p>}
      {checked.plan.impact.map(i=><div key={i.mode} className="workflow-row"><strong>{i.mode==="business"?"사업자":"개인"} · {i.replace?"백업으로 교체될 장부":"유지할 장부"}</strong>
        <p>{i.current.period} · 자료 {i.current.documents}개 · 항목 {i.current.rows}개 · 판본 {i.current.snapshotCount}개{ i.incoming?` → ${i.incoming.period} · 자료 ${i.incoming.documents}개 · 항목 ${i.incoming.rows}개 · 판본 ${i.incoming.snapshotCount}개`:""}</p>
        <p className="note">{restoreAmount(i.current)}{i.incoming?` → ${restoreAmount(i.incoming)}`:""} (신고 확정 세액 아님)</p>
        {i.replace&&<p>기존 원본 해시 유지 {i.retained}개 · 추가 {i.added}개 · 교체 후 빠지는 자료 {i.removed}개</p>}
      </div>)}
      <p className="note">검사 후 5분 안에 같은 파일과 장부 상태로 복원할 수 있어요. 검사만으로 원본이나 장부가 바뀌지 않았어요. 현재 장부는 먼저 백업할 수 있어요.</p>
      <div className="form-actions"><button className="button" disabled={restoring||!!busy} onClick={()=>void restore()}>검사한 백업으로 교체 확인</button><button className="button quiet" disabled={restoring} onClick={()=>setChecked(null)}>취소</button></div>
    </div>}
    <Link className="text-link" to="/workflow/history">최근 장부 변경 이력</Link>
  </section>;
}

export function SettingsPage() {
  const { box, act } = useBox();
  const mode = box.mode!;
  const personal = mode === "personal";
  const book = personal ? box.personal : box.business;
  const [armed, setArmed] = useState(false);
  const [revision, setRevision] = useState(0);
  return (
    <div className="page">
      <header className="page-head"><h1>{personal ? "개인" : "사업자"} 설정</h1></header>
      {personal ? <PersonalSettings key={revision} /> : <BusinessSettings key={revision} />}
      <HometaxFolder settings />
      <Transfer onRestore={() => { setArmed(false); setRevision(n => n + 1); }} />
      <section className="card">
        <h2>더 보기</h2>
        <ul className="link-rows"><li><Link to="/law"><span>세법 조문과 국세청 답변 찾기</span><ChevronRight size={20} aria-hidden /></Link></li></ul>
      </section>
      <section className="card">
        <h2>내 자료</h2>
        <p className="note">
          {box.shared
            ? "체험용 서버예요. 올린 자료는 이 브라우저에서만 보이고, 하루 동안 쓰지 않으면 지워져요."
            : "올린 파일과 계산은 이 컴퓨터에만 저장돼요. 바깥으로 보내지 않아요."} 원본 파일에는 주민등록번호도 남을 수 있어요. 민감한 정보는 가리고 올려 주세요.
        </p>
        {(book.docs.length > 0 || (personal ? box.personal.answers.gross !== null || box.personal.items.length > 0 : box.business.entries.length > 0)) && (armed ? (
          <div className="danger-ask">
            <p>{personal ? "개인" : "사업자"} 장부에 올린 파일 {book.docs.length}개와 직접 적은 내역, 답한 내용이 모두 지워져요. 되돌릴 수 없어요.</p>
            <button type="button" className="button danger solid" onClick={() => { setArmed(false); void act("POST", "/api/clear", { mode }, "모두 지웠어요"); }}>모두 지우기</button>
            <button type="button" className="button quiet" onClick={() => setArmed(false)}>그대로 두기</button>
          </div>
        ) : <button type="button" className="button danger" onClick={() => setArmed(true)}>{personal ? "개인" : "사업자"} 자료 모두 지우기</button>)}
        <p className="note">TaxFlow {box.appVersion}</p>
      </section>
    </div>
  );
}
