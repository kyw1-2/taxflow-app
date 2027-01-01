import { ACCOUNTS, EVIDENCE_LABEL, type Entry } from "@taxflow/tax-core";

const tight = (text: string) => text.toLowerCase().replace(/\s/g, "");

/** 날짜로 적은 말이면 그 달·날과 견준다. "1월"로 11월 거래가 나오지 않는다. */
function dated(token: string): ((date: string) => boolean) | null {
  const full = /^(20\d\d)[-./](\d{1,2})(?:[-./](\d{1,2}))?$/.exec(token), part = /^(?:(\d{1,2})월)?(?:(\d{1,2})일)?$/.exec(token) ?? /^(\d{1,2})[/.](\d{1,2})$/.exec(token);
  const two = (text: string) => text.padStart(2, "0");
  if (full) return date => date.startsWith([full[1], two(full[2]!), ...(full[3] ? [two(full[3])] : [])].join("-"));
  if (!part || (!part[1] && !part[2])) return null;
  return date => (!part[1] || date.slice(5, 7) === two(part[1])) && (!part[2] || date.slice(8, 10) === two(part[2]));
}

/** "3만원", "1만5천", "120만" */
function spoken(token: string): number | null {
  const found = /^(?:(\d+(?:\.\d)?)만)?(?:(\d)천)?원?$/.exec(token);
  return found && (found[1] || found[2]) ? Math.round(Number(found[1] ?? 0) * 10_000) + Number(found[2] ?? 0) * 1_000 : null;
}

/** 거래처, 분류, 증빙, 금액, 날짜를 낱말마다 견준다: "스타벅스 6월", "15,000원", "세금계산서 임차료" */
export function entryFinder(query: string): ((entry: Entry) => boolean) | null {
  const tokens = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return null;
  const whole = tight(query);
  const tests = tokens.map(token => {
    const date = dated(token);
    if (date) return (entry: Entry, text: string) => (!entry.dateMissing && date(entry.date)) || text.includes(token);
    const said = spoken(token);
    if (said !== null) return (entry: Entry, text: string) => Math.abs(entry.total) === said || text.includes(token);
    const amount = /^\d[\d,]*원?$/.test(token) ? token.replace(/[,원]/g, "") : null;
    // "15,000원"은 그 금액만, "15000"은 그 숫자가 든 금액을 모두 찾는다.
    if (amount) return (entry: Entry, text: string) => (token.endsWith("원") ? String(Math.abs(entry.total)) === amount : String(entry.total).includes(amount)) || text.includes(token);
    return (_: Entry, text: string) => text.includes(token);
  });
  return entry => {
    const merchant = tight(entry.merchant), text = `${merchant} ${tight(ACCOUNTS[entry.account].label)} ${tight(EVIDENCE_LABEL[entry.evidence])} ${entry.merchantNo ?? ""}`;
    return merchant.includes(whole) || tests.every(test => test(entry, text));
  };
}
