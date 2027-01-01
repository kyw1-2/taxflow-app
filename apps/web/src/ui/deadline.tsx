import { CalendarPlus } from "lucide-react";
import { type CHORES, daysUntil, type Filing } from "@taxflow/tax-core";
import { day, dday } from "../lib/format";

const events: Record<Filing["id"] | typeof CHORES[number] | "deduction" | "settled", string> = {
  vat: "부가세 신고 마감",
  "vat-simple": "간이과세자 부가세 신고 마감",
  "exempt-status": "사업장현황신고 마감",
  income: "종합소득세 신고 마감",
  deduction: "연말정산 회사 제출일 확인",
  settled: "빠뜨린 공제 돌려받기 마감",
  withholding: "급여에서 뗀 세금 내는 날",
  "pay-report": "급여 명세서 내는 날",
  "business-account": "사업용 계좌 신고 마감",
};

/** 마감까지 남은 날. 일주일 안이면 빨갛게 보인다. */
export function Left({ date, today }: { date: string; today: string }) {
  const days = daysUntil(date, today);
  return <strong className={days <= 7 ? "badge red" : "badge"}>{dday(days)}</strong>;
}

/** 일주일 전과 하루 전 아침 9시에 알린다. */
const alarms = (title: string) => ["-P6DT15H", "-PT15H"].flatMap(before => ["BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${title}`, `TRIGGER:${before}`, "END:VALARM"]);

/** 날짜만 있는 종일 일정이라 기기 시간대가 달라도 신고일이 바뀌지 않는다. */
export function Deadline({ date, kind }: { date: string; kind: keyof typeof events }) {
  const compact = date.replaceAll("-", "");
  const title = events[kind];
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const file = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//TaxFlow//Deadlines//KO", "BEGIN:VEVENT",
    `UID:${kind}-${compact}@taxflow.local`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${compact}`,
    `SUMMARY:${title}`, ...alarms(title), "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
  const label = `${date.slice(0, 4)}년 ${day(date)}`;
  return <a className="text-link deadline" href={`data:text/calendar;charset=utf-8,${encodeURIComponent(file)}`}
    download={`${date} ${title}.ics`} aria-label={`${label} ${title} · 캘린더에 추가`} title="캘린더에 추가">
    {label}{kind === "deduction" ? " 기준" : "까지"}<CalendarPlus size={18} aria-hidden />
  </a>;
}

/** 종합소득세를 신고한 뒤 개인지방소득세를 마저 신고하는 곳 */
export const Wetax = () => <a className="text-link" href="https://www.wetax.go.kr" target="_blank" rel="noreferrer">위택스 열기</a>;
