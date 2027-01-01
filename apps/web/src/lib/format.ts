export const comma = (value: number) => Math.round(value).toLocaleString("ko-KR");
export const won = (value: number) => `${comma(value)}원`;

/** 어림한 금액은 만원 단위로 보여 준다. 정확한 값처럼 보이지 않게. */
export function about(value: number): string {
  const size = Math.abs(value);
  if (size < 10_000) return won(value);
  return `약 ${comma(Math.round(value / 10_000))}만원`;
}

/** about()이 줄여 보인 금액의 원래 값. 신고서에는 이 값이 적힌다. */
export const exact = (value: number) => Math.abs(value) < 10_000 ? "" : won(value);

export function day(date: string): string {
  const [, month = "", rest = ""] = date.split("-");
  return `${Number(month)}월 ${Number(rest)}일`;
}
export const monthOf = (date: string) => `${date.slice(0, 4)}년 ${Number(date.slice(5, 7))}월`;

export function personalYears(today: string, year: number) {
  const current = Math.min(2035, Number(today.slice(0, 4)));
  return [...new Set([year, ...Array.from({ length: current - 2019 }, (_, i) => current - i)])].sort((a, b) => b - a);
}

export function dday(days: number): string {
  if (days === 0) return "오늘까지";
  return days > 0 ? `${days}일 남음` : `${-days}일 지남`;
}

export const toNumber = (text: string) => Number(text.replace(/\D/g, "").slice(0, 12) || 0);
