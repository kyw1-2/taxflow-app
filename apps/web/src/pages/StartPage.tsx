import { ChevronRight, Store, UserRound } from "lucide-react";
import { type Mode, useBox } from "../lib/box";
import { Tile } from "../ui/tile";

export function StartPage() {
  const { box, act } = useBox();
  const start = (mode: Mode) => void act("POST", "/api/mode", { mode });
  const demo = (mode: Mode) => void act("POST", "/api/demo", { mode });
  return (
    <main className="start">
      <img src="/favicon.svg" alt="" width={56} height={56} />
      <h1>누구의 세금을 <br />볼까요?</h1>
      <p>자료를 올리면 예상 세금과 신고서를 볼 수 있어요.</p>
      <div className="start-choices">
        <button type="button" className="start-card" onClick={() => start("personal")}>
          <Tile look={[UserRound, "blue"]} />
          <span><strong>개인이에요</strong>연말정산, 인적용역 사업소득</span>
          <ChevronRight size={22} aria-hidden />
        </button>
        <button type="button" className="start-card" onClick={() => start("business")}>
          <Tile look={[Store, "orange"]} />
          <span><strong>사업해요</strong>부가세, 종합소득세</span>
          <ChevronRight size={22} aria-hidden />
        </button>
      </div>
      <p className="start-demo">
        <button type="button" className="text-link" onClick={() => demo("personal")}>개인 예시</button>
        <button type="button" className="text-link" onClick={() => demo("business")}>사업자 예시</button>
      </p>
      {box.shared && <p className="note start-note">체험용이에요. 개인정보를 가린 예시만 올려 주세요. 하루 동안 쓰지 않으면 자료가 지워져요. 실제 신고는 내 컴퓨터에 설치해 준비하세요.</p>}
    </main>
  );
}
