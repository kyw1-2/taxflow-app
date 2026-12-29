import { Store, UserRound } from "lucide-react";
import { type Mode, useBox } from "../lib/box";

export function StartPage() {
  const { box, act } = useBox();
  const start = (mode: Mode) => void act("POST", "/api/mode", { mode });
  const demo = (mode: Mode) => void act("POST", "/api/demo", { mode });
  return (
    <main className="start">
      <img src="/favicon.svg" alt="" width={56} height={56} />
      <h1>영수증만 올리세요.<br />신고서는 알아서 채울게요.</h1>
      <p>누구의 세금을 볼까요?</p>
      <div className="start-choices">
        <button type="button" className="start-card" onClick={() => start("personal")}>
          <UserRound size={32} strokeWidth={1.8} aria-hidden />
          <strong>개인이에요</strong>
          <span>직장인 연말정산, 3.3% 환급</span>
        </button>
        <button type="button" className="start-card" onClick={() => start("business")}>
          <Store size={32} strokeWidth={1.8} aria-hidden />
          <strong>사업해요</strong>
          <span>부가세, 종합소득세</span>
        </button>
      </div>
      <p className="start-demo">
        먼저 구경할래요{" "}
        <button type="button" className="text-link" onClick={() => demo("personal")}>개인 예시</button>
        <button type="button" className="text-link" onClick={() => demo("business")}>사업자 예시</button>
      </p>
      {box.shared && <p className="note start-note">여기는 체험용 서버예요. 하루 동안 사용하지 않으면 올린 자료를 삭제해요. 진짜 신고 자료는 내 컴퓨터에 설치해서 쓰세요.</p>}
    </main>
  );
}
