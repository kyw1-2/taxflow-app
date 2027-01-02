import { findDates, isRealDate } from "./parse";

/** 소득세법 §129①3. 아래는 인적용역 중 역할이 식별되는 제한된 범위다. */
export const keepsThree = (code: string | null | undefined) => !!code && ["940906", "940907", "940908"].includes(code);
/**
 * 영수증에 적힌 소득세가 맞을 수 있는 세율. 2026년까지 지급분과 보험 모집·음료 배달·방문판매는 3%다.
 * 2027년 지급분은 일반 용역 2%, 의료보건용역 등 3%라 업종이 안 적혔거나 기타 자영업이면 적힌 세액으로 가린다.
 */
export const withholdingRates = (paymentYear: number, code?: string | null): readonly number[] =>
  paymentYear < 2027 || keepsThree(code) ? [3] : [2, 3];
type Statement = { gross: number; tax: number; industry?: string; paidOn?: string; withholdingNote?: string };
type Field = "gross" | "tax";
type TableRow = { gross: number; tax: number; rate: number; local: number; total: number; attribution: string; paidOn?: string };
const civil = (year: number, month: number, day: number) => Number.isInteger(year) && year >= 2015 && year <= 2040 && isRealDate(year, month, day)
  ? `${year}-${String(month).padStart(2,"0")}-${String(day).padStart(2,"0")}` : undefined;
const amount = "(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)";
const money = new RegExp("^\\s*[:：=|]?\\s*([-−△▲]?" + amount + ")(?![0-9,.])(?:\\s*원)?");
const paymentLabel = /지\s*급\s*(?:연\s*월\s*일|년\s*월\s*일|일\s*자|일)(?![가-힣])/g;
const dateStart = /^[\s:：=|]*(20\d{2}\s*(?:([./-])\s*\d{1,2}\s*\2\s*\d{1,2}|년\s*\d{1,2}\s*월\s*\d{1,2}\s*일)|20\d{6})(?!\d)/;
// 실지급액·차인지급액은 세금을 뺀 돈이라 지급총액이 아니다.
const fieldLabel = /지\s*방\s*소\s*득\s*세|소\s*득\s*세(?!\s*법)|지\s*급\s*총\s*액|총\s*지\s*급\s*액|(?<!실\s*|차\s*인\s*|차\s*감\s*|공\s*제\s*후\s*)지\s*급\s*액/g;
const toNum = (s: string) => Number(s.replace(/,/g,"").replace(/[−△▲]/g,"-"));
const fieldsWarning = "지급총액과 소득세의 원본 항목을 구분해 확인해 주세요.";
const rateWarning = "사업소득의 지급일·용역 종류와 원본 소득세를 확인해 주세요.";
// 선형 스캔. 서로 관련 없는 숫자를 조합해서 지급총액이나 세금을 만들지 않는다.
const rowMoney = new RegExp("^" + amount + "(?:원|%)?$");
function tableRow(line: string): TableRow | undefined {
  const t = line.trim().split(/\s+/);
  // 별지 제23호(2): 지급 연·월·일 / 귀속 연·월 / 지급총액 / 세율 / 국세·지방세·합계.
  // 지급일이 생략된 기존 7칸 축약 행도 지원하되 귀속 연월을 지급일이라고 단정하지 않는다.
  if ((t.length !== 7 && t.length !== 10) || !t.every(v => rowMoney.test(v))) return;
  const n = t.map(v => toNum(v.replace(/[원%]$/,"")));
  if (!n.every(Number.isSafeInteger)) return;
  const offset = n.length === 10 ? 3 : 0;
  const attribution = civil(n[offset]!, n[offset + 1]!, 1);
  const paidOn = offset ? civil(n[0]!, n[1]!, n[2]!) : undefined;
  if (!attribution || (offset && !paidOn)) return;
  const [gross, rate, tax, local, total] = n.slice(offset + 2) as [number,number,number,number,number];
  return { gross, rate, tax, local, total, attribution, ...(paidOn && { paidOn }) };
}

export function readFreelance(lines: readonly string[], taxYear?: number): { pay: Statement; attribution?: string; check?: string } {
  const explicit: Record<Field, number[]> = { gross: [], tax: [] };
  const dates = new Set<string>(), rows: TableRow[] = [], codes = new Set<string>();
  let badDate = false, badField = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    for (const m of line.matchAll(/업종\s*(?:구분|코드)[^\d\n]{0,12}(9\d{5})(?![\d,]|\s*[-–~*])/g)) codes.add(m[1]!);
    for (const m of line.matchAll(paymentLabel)) {
      const after = line.slice(m.index! + m[0].length).trim();
      const field = after || lines[i+1] || "";
      const token = field.match(dateStart);
      const day = token && findDates(token[1]!)[0];
      if (day && !/^\s*(?:~|～|부터|–|—|-\s*\d|,\s*20)/.test(field.slice(token[0].length))) dates.add(day);
      else if (/^[\s:：=|]*[\d]/.test(field)) badDate = true;
    }
    for (const match of line.matchAll(fieldLabel)) {
      const field = match[0].replace(/\s/g, "");
      if (field === "지방소득세") continue;
      const after = line.slice(match.index! + match[0].length).trim();
      // 제목 다음 줄을 쓸 때는 단일 금액인 셀만 인정한다.
      const below = lines[i+1]?.trim();
      const value = money.exec(after || (below && rowMoney.test(below) ? below : ""))?.[1];
      if (value != null) {
        const n = toNum(value);
        if (Number.isSafeInteger(n)) explicit[field === "소득세" ? "tax" : "gross"].push(n);
        else badField = true;
      }
    }
    const row = tableRow(line);
    if (row) { rows.push(row); if (row.paidOn) dates.add(row.paidOn); }
  }
  // 발행자 보관용과 소득자 보관용처럼 같은 줄이 되풀이되면 한 번만 센다.
  const unique = [...new Map(rows.map(r => [JSON.stringify(r), r])).values()];
  const grossSeen = [...new Set(explicit.gross)], taxSeen = [...new Set(explicit.tax)];
  const industry = codes.size === 1 ? [...codes][0] : undefined;
  const matches = (tax: number, gross: number, rate: number) => Math.abs(tax - gross * rate / 100) <= 10;
  // 한 장에 여러 달이 적히면 줄마다 세율과 합계가 맞을 때만 더한다. 어느 한 달만 고르지 않는다.
  if (unique.length > 1) {
    const sum = (pick: (r: TableRow) => number) => unique.reduce((n, r) => n + pick(r), 0);
    const gross = sum(r => r.gross), tax = sum(r => r.tax), years = new Set(unique.map(r => r.attribution.slice(0, 4)));
    const sound = Number.isSafeInteger(gross) && years.size === 1 && (taxYear === undefined || years.has(String(taxYear))) && codes.size <= 1 && !badDate && !badField
      && grossSeen.length <= 1 && taxSeen.length <= 1 && (grossSeen[0] ?? gross) === gross && (taxSeen[0] ?? tax) === tax
      && unique.every(r => r.gross > 0 && r.tax + r.local === r.total && matches(r.tax, r.gross, r.rate)
        && withholdingRates(Number((r.paidOn ?? r.attribution).slice(0, 4)), industry).includes(r.rate));
    return { pay: { gross, tax, ...(industry && { industry }) }, attribution: `${unique[0]!.attribution.slice(0, 4)}-12-31`, check: sound ? undefined : fieldsWarning };
  }
  const row = unique[0];
  const paidOn = dates.size === 1 ? [...dates][0] : undefined;
  // 명시된 0원도 원본값이다. 실제 금액이 세율과 달라도 덮어쓰지 않는다.
  const gross = grossSeen[0] ?? row?.gross, tax = taxSeen[0] ?? row?.tax;
  const pay: Statement = { gross: gross ?? 0, tax: tax ?? 0, ...(industry && { industry }), ...(paidOn && { paidOn }) };
  const attribution = row?.attribution;
  const finish = (check?: string) => ({ pay, attribution, check });
  if (grossSeen.length > 1 || taxSeen.length > 1 ||
      badField || gross == null || tax == null || gross <= 0 || tax < 0 || tax > gross ||
      (row && (row.gross !== gross || row.tax !== tax || row.tax + row.local !== row.total))) return finish(fieldsWarning);
  if (badDate || dates.size > 1 || codes.size > 1) return finish(rateWarning);
  // ±10원은 OCR 불일치 검토 기준이지 법정 허용오차가 아니다. 예상치로 기재액을 바꾸지 않는다.
  if (row && !matches(tax, gross, row.rate)) return finish(rateWarning);
  const attributionYear = taxYear ?? (attribution ? Number(attribution.slice(0,4)) : undefined);
  if (paidOn == null) {
    // 지급일이 없으면 3%는 그대로 믿고, 2%는 2027년 귀속이거나 표에 세율까지 적혔을 때만 믿는다.
    const rate = [3, 2].find(r => matches(tax, gross, r) && (!row || row.rate === r));
    if (!rate || (rate === 2 && (keepsThree(industry) || !attributionYear || attributionYear < (row ? 2026 : 2027)))) return finish(rateWarning);
    if (rate === 2 && attributionYear! < 2027)
      pay.withholdingNote = "일부 사업소득 자료에 지급일이 없어 세율 적용 여부는 확인하지 못했어요. 영수증에 적힌 지급총액과 소득세만 반영했어요.";
    return finish();
  }
  const rates = withholdingRates(Number(paidOn.slice(0, 4)), industry);
  return finish(rates.some(rate => matches(tax, gross, rate) && (!row || row.rate === rate)) ? undefined : rateWarning);
}
