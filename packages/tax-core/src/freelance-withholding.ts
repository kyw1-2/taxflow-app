import { findDates, isRealDate } from "./parse";

/** 소득세법 §129①3. 아래는 인적용역 중 역할이 식별되는 제한된 범위다. */
export const keepsThree = (code: string | null | undefined) => !!code && ["940906", "940907", "940908"].includes(code);
// 포괄적 기타·돌봄/의료·외국인 직업운동가·판매유형 등 코드만으로 정할 수 없는 용역은 검토한다.
const ordinary = new Set(["940100", "940200", "940301", "940302", "940303", "940304", "940305", "940306", "940500", "940600",
  "940901", "940902", "940903", "940913", "940914", "940915", "940916", "940917", "940918", "940919",
  "940920", "940921", "940922", "940923", "940924", "940925", "940926", "940927", "940928", "940929"]);
/** 공식 서류의 실제 지급연도와 확인된 서비스에 한정. null은 직접 대조 대상이다. */
export function knownFreelanceRate(paymentYear: number, code?: string | null): 2 | 3 | null {
  if (!Number.isInteger(paymentYear) || paymentYear < 2015 || paymentYear > 2040 || code === "940904") return null;
  if (keepsThree(code) || paymentYear < 2027) return 3;
  return code && ordinary.has(code) ? 2 : null;
}
type Statement = { gross: number; tax: number; industry?: string; paidOn?: string; withholdingNote?: string };
type Field = "gross" | "tax";
type TableRow = { gross: number; tax: number; rate: number; local: number; total: number; attribution: string; paidOn?: string };
const civil = (year: number, month: number, day: number) => Number.isInteger(year) && year >= 2015 && year <= 2040 && isRealDate(year, month, day)
  ? `${year}-${String(month).padStart(2,"0")}-${String(day).padStart(2,"0")}` : undefined;
const amount = "(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)";
const money = new RegExp("^\\s*[:：=|]?\\s*([-−△▲]?" + amount + ")(?![0-9,.])(?:\\s*원)?");
const paymentLabel = /지\s*급\s*(?:연\s*월\s*일|년\s*월\s*일|일\s*자|일)(?![가-힣])/g;
const dateStart = /^[\s:：=|]*(20\d{2}\s*(?:([./-])\s*\d{1,2}\s*\2\s*\d{1,2}|년\s*\d{1,2}\s*월\s*\d{1,2}\s*일)|20\d{6})(?!\d)/;
const fieldLabel = /지\s*방\s*소\s*득\s*세|소\s*득\s*세(?!\s*법)|지\s*급\s*총\s*액|총\s*지\s*급\s*액|지\s*급\s*액/g;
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
  const row = rows[0];
  const industry = codes.size === 1 ? [...codes][0] : undefined;
  const paidOn = dates.size === 1 ? [...dates][0] : undefined;
  // 명시된 0원도 원본값이다. 실제 금액이 세율과 달라도 덮어쓰지 않는다.
  const gross = explicit.gross[0] ?? row?.gross, tax = explicit.tax[0] ?? row?.tax;
  const pay: Statement = { gross: gross ?? 0, tax: tax ?? 0, ...(industry && { industry }), ...(paidOn && { paidOn }) };
  const attribution = row?.attribution;
  const finish = (check?: string) => ({ pay, attribution, check });
  if (rows.length > 1 || explicit.gross.length > 1 || explicit.tax.length > 1 ||
      badField || gross == null || tax == null || gross <= 0 || tax < 0 || tax > gross ||
      (row && (row.gross !== gross || row.tax !== tax || row.tax + row.local !== row.total))) return finish(fieldsWarning);
  if (badDate || dates.size > 1 || codes.size > 1) return finish(rateWarning);
  // ±10원은 OCR 불일치 검토 기준이지 법정 허용오차가 아니다. 예상치로 기재액을 바꾸지 않는다.
  const matches = (rate: number) => Math.abs(tax - gross * rate / 100) <= 10;
  const paymentYear = paidOn ? Number(paidOn.slice(0, 4)) : undefined;
  const attributionYear = taxYear ?? (attribution ? Number(attribution.slice(0,4)) : undefined);
  if (row && !matches(row.rate)) return finish(rateWarning);
  if (paymentYear == null) {
    // 세율과 세액까지 명시된 축약 표는 그 기재액으로만 반영. 결과에 검증하지 못한 항목을 남긴다.
    if (!row || ![2,3].includes(row.rate) || (keepsThree(industry) && row.rate !== 3) ||
        (row.rate === 2 && (!attributionYear || attributionYear < 2026))) return finish(rateWarning);
    pay.withholdingNote = "일부 사업소득 자료에 지급일이 없어 세율 적용 여부는 확인하지 못했어요. 영수증에 적힌 지급총액과 소득세만 반영했어요.";
    return finish();
  }
  const rate = knownFreelanceRate(paymentYear, industry);
  return finish(rate && matches(rate) && (!row || row.rate === rate) ? undefined : rateWarning);
}
