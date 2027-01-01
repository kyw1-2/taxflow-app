import { useBox } from "../lib/box";

/** 홈에서 바로 신고 기간을 바꾼다. 일반과세자는 반기, 나머지는 한 해씩 신고한다. whole이면 고른 기간을 한 해로 부른다(소득세). */
export function PeriodPicker({ whole = false }: { whole?: boolean }) {
  const { box, act } = useBox();
  const { period, profile } = box.business;
  const now = Number(box.today.slice(0, 4)), month = Number(box.today.slice(5, 7));
  const years = [...new Set([period.year, now, now - 1, now - 2, now - 3])].sort((a, b) => b - a);
  const general = profile.taxpayer === "general";
  const options = years.flatMap(year => general
    ? [2, 1].filter(half => half === 1 || year < now || month > 6 || (year === period.year && half === period.half)).map(half => ({ value: `${year}-${half}`, label: whole && year === period.year && half === period.half ? `${year}년` : `${year}년 ${half === 1 ? "상" : "하"}반기` }))
    : [{ value: `${year}-${period.half}`, label: `${year}년` }]);
  return <select className="year" aria-label="신고할 기간" value={`${period.year}-${period.half}`} onChange={event => {
    const [year, half] = event.target.value.split("-").map(Number);
    void act("PATCH", "/api/period", general ? { year, half } : { year });
  }}>
    {options.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
  </select>;
}
