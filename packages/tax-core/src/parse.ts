import { brandKey } from "./accounts";

export const won = (value: number) => `${Math.round(value).toLocaleString("ko-KR")}원`;
/** 만원으로 떨어지는 금액은 "900만원"처럼 짧게 쓴다. */
export const short = (value: number) => (value >= 10_000 && value % 10_000 === 0 ? `${(value / 10_000).toLocaleString("ko-KR")}만원` : won(value));

/** "₩12,000원", "(1,200)", "△500" 같은 표기를 정수 원으로 바꾼다. */
export function parseWon(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isSafeInteger(raw) ? raw : null;
  // 숫자만 이어 붙이면 '10O0'과 '10 00'도 정상 금액으로 바뀐다.
  const text = String(raw ?? "").trim().normalize("NFKC");
  const wrapped = text.startsWith("(") && text.endsWith(")");
  const match = (wrapped ? text.slice(1, -1) : text).trim()
    .match(/^([+−△▲-]?)\s*(?:₩|KRW)?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.0{1,2})?\s*(?:원|KRW)?([-−]?)$/i);
  if (!match || (wrapped && (match[1] || match[3])) || (match[1] && match[3])) return null;
  const value = Number(match[2]!.replace(/,/g, ""));
  if (!Number.isSafeInteger(value)) return null;
  return wrapped || match[3] || (match[1] && match[1] !== "+") ? -value : value;
}

const pad = (value: number) => String(value).padStart(2, "0");

export function isRealDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false;
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** 카드사마다 날짜 뒤에 붙이는 요일, 마침표, 시각을 뗀다: "2026-07-01(수) 오후 3:20", "20260701152030" */
export const bareDate = (raw: unknown) => String(raw ?? "").trim()
  .replace(/\s*(?:\([월화수목금토일](?:요일)?\)|(?<=\s)[월화수목금토일]요일)/, "")
  .replace(/^(20\d{6})\s?(?:[01]\d|2[0-3])[0-5]\d(?:[0-5]\d)?$/, "$1")
  .replace(/[ T]+(?:(?:오전|오후|AM|PM)\s*)?(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$/i, "")
  .replace(/^(\d{2,4}\s*\.\s*\d{1,2}\s*\.\s*\d{1,2})\s*\.$/, "$1");

/** 셀 하나에서 날짜를 읽는다. 엑셀 날짜 일련번호와 20260701 형식도 받는다. */
export function parseDate(raw: unknown): string | null {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString().slice(0, 10);
  }
  const text = String(raw ?? "").trim();
  if (/^\d{5}(\.\d+)?$/.test(text)) {
    const serial = Number(text);
    if (serial > 40_000 && serial < 60_000) {
      return new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000)
        .toISOString()
        .slice(0, 10);
    }
  }
  // 표 셀은 본문처럼 날짜 하나를 임의 선택하지 않는다. 범위·승인번호·잘못된 시각을 제외한다.
  const date = bareDate(text);
  if (!/^(?:20\d{6}|(?:20\d\d|\d\d)\s*(?:([./-])\s*\d{1,2}\s*\1\s*\d{1,2}|년\s*\d{1,2}\s*월\s*\d{1,2}\s*일))$/.test(date)) return null;
  return findDates(date)[0] ?? null;
}

export const monthDay = /^(\d{1,2})[./-](\d{1,2})$/;
export const yearWarning = "연도를 정할 수 없어요. 거래일에 연도까지 적어 주세요.";

/** 연도가 없는 셀은 조회기간 안에서 후보가 하나일 때만 채운다. 파일명의 저장일은 거래일이 아니다. */
export function tableDateReader(headings: string[], fileName: string) {
  const periods = headings.filter(line => /(?:조회|사용|이용|거래|대상|승인)\s*기간/.test(line));
  const titles = headings.filter(line => !/(출력|발급|인쇄|작성|조회|발행|결제|다운로드)(일|시)|카드번호|계좌번호/.test(line));
  const stamp = /(?<!\d)20\d\d(?:\d{4}|[./-]\d{1,2}[./-]\d{1,2})(?!\d)/g;
  const text = periods.length ? periods.join(" ") : [fileName.replace(stamp, ""), ...titles].join(" ");
  const years = [...new Set(text.match(/(?<!\d)20\d{2}(?=\d{4}(?!\d)|\D|$)/g))];
  const bounds = periods.length === 1 && /[~〜～]/.test(text) ? text.match(stamp) : null;
  const from = bounds && parseDate(bounds[0]), to = bounds && parseDate(bounds[1]);
  return (cell: unknown) => {
    const md = monthDay.exec(bareDate(cell));
    if (!md) return parseDate(cell);
    const candidate = (year: string) => parseDate(`${year}.${md[1]}.${md[2]}`);
    if (!bounds) return years.length === 1 ? candidate(years[0]!) : null;
    if (!from || !to || bounds.length !== 2 || +to.slice(0, 4) - +from.slice(0, 4) > 1) return null;
    const dates = years.map(candidate).filter(d => d && from <= d && d <= to);
    return dates.length === 1 ? dates[0]! : null;
  };
}

/** 글 속의 날짜를 나온 순서대로 모두 찾는다. */
export function findDates(text: string): string[] {
  const found: string[] = [];
  const push = (y: string, m: string, d: string) => {
    const year = y.length === 2 ? 2000 + Number(y) : Number(y);
    if (year < 2015 || year > 2040) return;
    if (isRealDate(year, Number(m), Number(d))) found.push(`${year}-${pad(Number(m))}-${pad(Number(d))}`);
  };
  const pattern =
    /(?<![\d-])(20\d{2}|\d{2})\s*(?:([./-])\s*(\d{1,2})\s*\2\s*(\d{1,2})|년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일)(?!\d)|(?<!\d)(20[1-4]\d)(\d{2})(\d{2})(?!\d)/g;
  for (const match of text.matchAll(pattern)) {
    if (match[7]) push(match[7], match[8]!, match[9]!);
    else push(match[1]!, match[3] ?? match[5]!, match[4] ?? match[6]!);
  }
  return found;
}

/** 국세청 사업자등록번호 검증식 */
export function isBizNo(raw: string): boolean {
  const digits = raw.replace(/\D/g, "");
  if (digits.length !== 10 || /^0{3}/.test(digits)) return false;
  const n = [...digits].map(Number);
  const weights = [1, 3, 7, 1, 3, 7, 1, 3, 5];
  let sum = weights.reduce((acc, weight, index) => acc + weight * n[index]!, 0);
  sum += Math.floor((n[8]! * 5) / 10);
  return (10 - (sum % 10)) % 10 === n[9];
}

export const formatBizNo = (raw: string) => {
  const digits = raw.replace(/\D/g, "");
  return digits.length === 10
    ? `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`
    : raw;
};

export function findBizNos(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(/(?<![\d-])(\d{3})\s?[-–.]?\s?(\d{2})\s?[-–.]?\s?(\d{5})(?![\d-])/g)) {
    const digits = `${match[1]}${match[2]}${match[3]}`;
    if (isBizNo(digits)) found.push(formatBizNo(digits));
  }
  return found;
}

/** 지점명·법인 표기를 떼어 같은 가게를 한 이름으로 묶는다. */
export function merchantKey(name: string): string {
  const brand = brandKey(name);
  if (brand) return brand;
  return name
    .toLowerCase()
    .replace(/\(주\)|㈜|주식회사|\(유\)|유한회사/g, "")
    // 띄어 쓴 '강남점'만 지점으로 본다. 붙여 쓴 '중국음식점'까지 자르면 다른 가게와 섞인다.
    .replace(/(?<=\S.*)\s+(?!\S*(?:음식|전문|할인|백화|면세|편의|정육|수리|제과|문구|안경)점$)\S{1,8}점\s*$/u, "")
    .replace(/[^\p{L}\p{N}]/gu, "")
    .replace(/(?<=.{2})\d+호?점$/u, "")
    .replace(/\d{3,}$/u, "");
}

export const currencyHeader = /^(이용|거래|승인|현지|결제|사용|해외이용)?통화(코드|명|구분)?$/;
export const nonWon = (value: string) => !!value && !/^(KRW|원화?|대한민국원|₩|410)$/i.test(value);
export const unitWarning = "원화 금액이 없는 줄은 제외했어요. 원화로 표시된 내역을 올려 주세요.";
