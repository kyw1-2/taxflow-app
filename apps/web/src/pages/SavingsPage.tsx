import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { buildSavings } from "@taxflow/tax-core";
import { useBox } from "../lib/box";
import { SavingList } from "../ui/savings";
import { UploadReportCard } from "../ui/upload";

export function SavingsPage() {
  const { box } = useBox();
  const [params] = useSearchParams();
  const savings = useMemo(() => buildSavings(box.business, box.today), [box]);
  const open = savings.filter((saving) => saving.state !== "done");
  const done = savings.filter((saving) => saving.state === "done");
  const first = params.get("open") ?? open[0]?.id;
  return (
    <div className="page">
      <header className="page-head">
        <h1>세금 줄이는 방법</h1>
        <p>올린 자료로 계산한 예상 금액이에요. 여러 개를 함께 하면 합계는 조금 줄 수 있어요.</p>
      </header>
      <UploadReportCard />
      {open.length > 0
        ? <section className="block"><SavingList key={first} savings={open} openFirst={first} /></section>
        : <p className="nothing">지금 더 할 일은 없어요. 자료를 올리면 새로 찾아 드려요.</p>}
      {done.length > 0 && <section className="block"><h2>이미 신고서에 넣은 것</h2><SavingList savings={done} /></section>}
    </div>
  );
}
