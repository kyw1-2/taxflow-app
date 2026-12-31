import type { Late } from "@taxflow/tax-core";
import { about, day } from "../lib/format";

/** 기한이 지난 신고. 이미 신고했는지는 알 수 없어 '아직이라면'으로 말한다. */
export function LateNote({ late, refund }: { late: Late | null; refund: boolean }) {
  if (!late) return null;
  return <p className="hero-note">{refund && !late.penalty
    ? "아직 신고하지 않았다면 기한이 지나도 환급 신고를 할 수 있어요."
    : !late.penalty ? "아직 신고하지 않았다면 지금이라도 신고하세요. 낼 세금이 없어 가산세도 없어요."
    : `아직 신고하지 않았다면 ${day(late.until)}까지 신고하세요. 늦은 신고 가산세를 ${late.cut}% 깎아 줘요. 오늘 신고하고 내면 가산세는 ${about(late.penalty)}이에요.`}{!!late.lost && ` 기한을 넘기면 세액감면 ${about(late.lost)}은 받지 못해요.`}</p>;
}
