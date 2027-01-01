import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { buildSavings, isChore } from "@taxflow/tax-core";
import { useBox } from "../lib/box";
import { SavingGroups, SavingList } from "../ui/savings";
import { UploadHero, UploadReportCard } from "../ui/upload";

export function SavingsPage() {
  const { box } = useBox();
  const [params] = useSearchParams();
  const { taxpayer } = box.business.profile;
  const savings = useMemo(() => buildSavings(box.business, box.today).map(saving => {
    if (taxpayer === "general" || saving.id !== "review") return saving;
    // 일반과세자가 아닐 때 업무용 분류의 절세액은 소득세 차이만 포함한다.
    return { ...saving, why: "용도가 불분명한 지출을 모두 업무용으로 봤을 때 줄어드는 소득세예요.",
      steps: ["홈의 ‘남은 질문’에서 업무용인지 개인용인지 고르세요."],
      basis: saving.basis.filter(item => item.law !== "부가가치세법") };
  }), [box, taxpayer]);
  const open = savings.filter((saving) => saving.state !== "done");
  const done = savings.filter((saving) => saving.state === "done");
  // 기한이 있는 일은 저절로 펼치지 않는다. 하나를 마친 자리에서 한 번 더 누르면 다음 일까지 마친 것이 된다.
  const first = open.find(saving => saving.id === params.get("open"))?.id ?? open.find(saving => !isChore(saving))?.id;
  return (
    <div className="page">
      <header className="page-head">
        <h1>{taxpayer === "general" ? "세금" : "소득세"} 줄이는 방법</h1>
        {taxpayer === "simplified" && <p>간이과세자는 영수증에 적힌 부가세를 그대로 빼지 않아요. 업무용 지출은 소득세를 줄일 수 있어요.</p>}
        {open.length > 1 && <p>여러 공제를 함께 받으면 예상 금액의 합보다 적을 수 있어요.</p>}
      </header>
      <UploadReportCard />
      {open.length > 0
        ? <SavingGroups key={first} savings={open} openFirst={first} />
        : box.business.entries.length === 0
          ? <UploadHero title="사업 자료 올리기" hint="쓴 돈과 판 돈을 보고 줄일 수 있는 세금을 찾아 드려요." />
          : <p className="nothing">지금 더 할 일은 없어요. 자료를 올리면 새로 찾아 드려요.</p>}
      {done.length > 0 && <section className="card"><h2>계산에 넣은 항목</h2><SavingList savings={done} /></section>}
    </div>
  );
}
