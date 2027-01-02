import { Link } from "react-router-dom";
import type { Doc } from "@taxflow/tax-core";
import { useBox } from "../lib/box";

type Target = [string, string];
function businessTarget(note: string, changed: boolean): Target | undefined {
  if (/^등록증의 업종/.test(note)) return ["/#questions", "업종 고르기"];
  if (/^강연료·원고료에서 뗀/.test(note)) return ["/settings#otherTax", "뗀 세금 적기"];
  if (/^폐업일 뒤 날짜/.test(note)) return ["/#questions", "거래한 때 답하기"];
  if (/^업종마다/.test(note)) return ["/settings#bizType", "업태·종목 확인"];
  if (/^개업일|^부가세를 안 내도/.test(note)) return ["/settings#openDate", "개업일 확인"];
  if (/세입자에게 받은 보증금|세입자 목록에/.test(note)) return ["/settings#tenants", "세입자 적기"];
  if (/^혼인공제/.test(note)) return ["/settings#married", "혼인신고 연도 확인"];
  if (/^상반기 세금계산서가|^낼 부가세가 없는/.test(note)) return ["/forms/vat-simple#vatPrepaid", "7월 세액 확인"];
  if (/^신고일이|^전자신고 공제|확정신고예요\. 신고일/.test(note)) return ["/settings#filingDate", "신고일 확인"];
  if (/^카드·현금영수증 발행|^카드 매출 공제를.*손님이/.test(note)) return ["/settings#consumerFacing", "카드 공제 대상 확인"];
  if (/^전자세금계산서 발급 공제를 아직/.test(note)) return ["/settings#smallPriorSales", "지난해 매출 답하기"];
  if (/^면세 매출이 (전체의|있어서)/.test(note)) return ["/settings#sharedCosts", "함께 쓴 비용 바꾸기"];
  if (/^과세 유형이/.test(note)) return changed ? ["/settings#taxpayerChanged", "전환 여부 확인"] : ["/files?show=docs", "등록증 확인"];
  if (/^지난 매출로 보면|^간이과세 신고는/.test(note)) return ["/settings#taxpayer", "과세 유형 확인"];
  if (/^확인 중인 거래/.test(note)) return ["/files?show=review", "확인할 거래 보기"];
  if (/^세금계산서 매출|^카드 매출 공제를.*부가세가|^면세로 판|^부가세가 없는 세금계산서|^부가세가 /.test(note)) return ["/files?show=sale", "매출 확인"];
  if (/^취소한 금액|^세금계산서와 가게|^계산서가 전자|^전자·종이|^카드 매출 공제를|^재고를 직접| · /.test(note)) return ["/files", "거래·증빙 확인"];
}

function personalTarget(note: string, annualPay: boolean): Target | undefined {
  if (/^혼인공제|^혼인신고/.test(note)) return ["/settings#married", "혼인신고 연도 확인"];
  if (/^하는 일이나/.test(note)) return ["/settings#freelanceCode", "업종·수입 확인"];
  if (/^[23]\.[23]% 수입을/.test(note)) return ["/settings#freelanceNet", "받은 돈 고치기"];
  if (/^사업소득 실입금의 공제율/.test(note)) return ["/settings#freelanceNetRate", "뗀 비율 고르기"];
  if (/^사업소득 원천징수영수증에 확인할/.test(note)) return ["/files", "소득 자료 확인"];
  if (/^강연료·원고료는 통장에/.test(note)) return ["/settings#otherNet", "받은 돈 고치기"];
  if (/^강연료·원고료는 이미/.test(note)) return ["/settings#otherJoin", "합칠지 고르기"];
  if (/^\d{4}년 수입이 3,600만원 이상/.test(note)) return ["/settings#bigFreelance", "직전 연도 수입 확인"];
  if (/^근로소득 전액/.test(note)) return ["/settings#smallCompany", "중소기업 감면 확인"];
  if (/^월세는/.test(note)) return ["/settings#noHouse", "무주택 여부 확인"];
  if (/^\d{4}년 수입이 7,500만원 이상|^급여명세서의 보험료/.test(note)) return ["/files", "소득 자료 확인"];
  if (/^급여에서 뗀 소득세/.test(note)) return ["/settings#withheld", "이미 낸 소득세 확인"];
  if (/^급여명세서/.test(note)) return ["/settings#gross", "실제 연봉 입력"];
  if (/^회사에서 이미 낸/.test(note) && !annualPay) return ["/settings#withheld", "이미 낸 소득세 확인"];
  if (/^근무처별|^회사에서 이미 낸|체육시설|문화체육 합계|^일반 기부금/.test(note)) return ["/files", "소득·공제 자료 확인"];
}

const correction: Partial<Record<Doc["type"], string>> = {
  vat_notice: "vatPrepaid", income_notice: "incomePrepaid", yellow_umbrella: "yellowUmbrella",
  pension_statement: "nationalPension", pension_savings: "pensionSavings", health_statement: "healthInsurance",
};

export function FileCorrection({ doc }: { doc?: Doc }) {
  const { box } = useBox();
  if (doc?.status !== "failed") return null;
  if (box.mode === "personal") {
    if (!["payroll", "wage_statement"].includes(doc.type)) return null;
    const annual = box.personal.pays.some(p => p.kind === "yearly" && !p.check && p.date.startsWith(box.personal.year + "-"));
    return annual ? <Link className="text-link" to="/files">급여 자료 확인</Link>
      : <Link className="text-link" to="/settings#gross">연간 총급여 입력</Link>;
  }
  if (doc.message.includes("신고 연도")) return <Link className="text-link" to="/settings#period">신고 연도 변경</Link>;
  const key = correction[doc.type];
  if (!key || (key === "vatPrepaid" && box.business.profile.taxpayer === "exempt")) return null;
  return <Link className="text-link" to={"/settings#" + key}>납부액 확인</Link>;
}

export function IncomeCorrection() {
  const { box: {personal: {answers}} } = useBox();
  return <>
    {answers.gross === 0 && <Link className="text-link" to="/settings#gross">연간 총급여 수정</Link>}
    {answers.job && <Link className="text-link" to="/settings#job">소득 종류 바꾸기</Link>}
  </>;
}

/** 홈과 신고서에서 같은 보류 사유는 같은 입력칸으로 보낸다. */
export function ReviewLinks({ reasons }: { reasons: string[] }) {
  const { box } = useBox();
  const links = new Map<string, string>();
  for (const reason of reasons) {
    const note = reason.replace(/^검토 필요: /, "");
    const target = box.mode === "business" ? businessTarget(note, !!box.business.answers.taxpayerChanged)
      : personalTarget(note, box.personal.pays.some(p => !p.check && p.kind === "yearly" && p.date.startsWith(box.personal.year + "-")));
    if (target) links.set(...target);
  }
  return <>{Array.from(links, ([to, label]) => <Link key={to} className="button quiet" to={to}>{label}</Link>)}</>;
}
