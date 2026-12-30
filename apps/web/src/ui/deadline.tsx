import { CalendarPlus } from "lucide-react";
import type { Filing } from "@taxflow/tax-core";
import { day } from "../lib/format";

const events: Record<Filing["id"] | "deduction", string> = {
  vat: "부가세 신고 마감",
  "vat-simple": "간이과세자 부가세 신고 마감",
  "exempt-status": "사업장현황신고 마감",
  income: "종합소득세 신고 마감",
  deduction: "연말정산 회사 제출일 확인",
};

/** 날짜만 있는 종일 일정이라 기기 시간대가 달라도 신고일이 바뀌지 않는다. */
export function Deadline({ date, kind }: { date: string; kind: keyof typeof events }) {
  const compact = date.replaceAll("-", "");
  const title = events[kind];
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const file = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//TaxFlow//Deadlines//KO", "BEGIN:VEVENT",
    `UID:${kind}-${compact}@taxflow.local`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${compact}`,
    `SUMMARY:${title}`, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
  const label = `${date.slice(0, 4)}년 ${day(date)}`;
  return <a className="text-link deadline" href={`data:text/calendar;charset=utf-8,${encodeURIComponent(file)}`}
    download={`${date} ${title}.ics`} aria-label={`${label} ${title} · 캘린더에 추가`} title="캘린더에 추가">
    <CalendarPlus size={19} aria-hidden />{label}{kind === "deduction" ? " 기준" : "까지"}
  </a>;
}
