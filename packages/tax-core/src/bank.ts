import { classify } from "./accounts";
import { currencyHeader, nonWon, unitWarning, parseDate, parseWon, bareDate, monthDay, tableDateReader, yearWarning } from "./parse";
import type { Cell, TableResult, TableRow } from "./table";

/**
 * 통장에서 나간 돈의 쓰임.
 * cost: 비용 후보, card: 카드 내역에서 셈하는 결제, tax: 세금·연금·건강보험, own: 내 계좌·대출 원금·현금 인출, person: 이름만 있는 이체
 */
export type BankUse = "cost" | "card" | "tax" | "own" | "person";
export interface BankFlow { count: number; total: number }

type Column = "date" | "out" | "in" | "amount" | "balance" | "kind" | "who" | "memo";
const COLUMNS: [Column, RegExp][] = [
  ["date", /^(거래|취급|기재|기장|처리)?(일시|일자|날짜|일)$/],
  ["balance", /잔액$/],
  ["out", /^(출금|찾으신|찾으신출금|지급|인출|출금하신)(금액|액)?$/],
  ["in", /^(입금|맡기신|맡기신입금|입금하신)(금액|액)?$/],
  ["amount", /^(거래|입출금)?금액$/],
  ["kind", /^(거래)?(구분|유형|종류)$|^입출금(구분|여부)?$/],
  ["who", /^(송금\(수취\)인성명|의뢰인\/?수취인|(보낸분|보내는분)?\/?받는분|상대(방|계좌)?(예금주|명|이름)명?|예금주명?|수취인명?|거래처명?|거래기록사항|기재내용|거래내용|내용)$/],
  ["memo", /^(적요|(추가|통장|거래)?메모|비고|취급내용)$/],
];
const key = (cell: Cell) => String(cell ?? "").replace(/\s+/g, "").replace(/\((원|원화|KRW|₩)\)$/i, "");

export const bankColumn = (text: string) => COLUMNS.find(([, pattern]) => pattern.test(key(text)))?.[0];

/** 이체 방법이나 은행 이름처럼 쓴 곳을 알려 주지 않는 말 */
const GENERIC = /^(?:(?:인터넷|모바일|스마트폰?|폰|전자금융|오픈|펌|텔레)?뱅킹|(?:인터넷|모바일|타행|당행|자동|일반|계좌|대량|예약|실시간|즉시|내부|간편|건별)*(?:이체|송금)|인터넷|모바일|스마트폰?|전자금융|CMS\S{0,4}|지로|펌뱅킹|FB\S{0,3}|대체|출금|입금|타행|당행|자동|결제|간편결제|체크|체크카드\S{0,2}|신용카드|PC|S1|BZ뱅크|\S{1,6}(?:은행|뱅크)|[\d*-]{4,})$/i;
const CARD = /체크\s?(?:카드|결제|승인)|^체크(?=\s|$)|신용카드|카드(?:대금|결제|이용|출금)|(?:^|\s)(?:KB|NH|BC|IBK|비씨|국민|신한|삼성|현대|롯데|하나|우리|농협|씨티|카카오|토스)\s?카드/i;
const TAX = /국세(?!환급)|부가가치세|부가세|소득세|종소세|원천세|국민연금|건강보험|건보료?|노란우산|소기업소상공인공제|과태료|범칙금|벌금/;
const OWN = /적금|예금(?!이자)|청약|저축|펀드|증권|투자금|원금|원리금|대출(?:상환|금)|(?:^|\s)ATM|현금\s?(?:인출|출금|지급)|CD\s?(?:출금|이체|지급)|본인|내\s?계좌|카드론|환전|보증금/i;
const INTEREST = /이자(?!카야)/;
export const PAYROLL = /(?<!비)급여|월급|상여|인건비|알바|아르바이트|주급|일당/;
/** 사람 이름으로만 보이는 받는 분. 가운데를 가린 이름도 있다. */
const PERSON = /^[가-힣][가-힣*○]{1,3}님?$/;

export function bankUse(name: string, hint: string, total: number): BankUse {
  const text = `${name} ${hint}`;
  if (CARD.test(text)) return "card";
  if (TAX.test(text)) return "tax";
  if (INTEREST.test(text) && !/원금|원리금/.test(text)) return "cost";
  if (OWN.test(text)) return "own";
  if (PAYROLL.test(text)) return "cost";
  const found = classify({ merchant: name, hint, supply: total, evidence: "etc" });
  const unknown = found.use === "ask" && found.account === "etc";
  return unknown && (!name || PERSON.test(name.replace(/\s/g, ""))) ? "person" : "cost";
}

/** 은행에서 받은 입출금 거래내역. 잔액이나 입금·출금 칸이 있는 표만 통장으로 본다. */
export function bankTable(rows: Cell[][], fileName: string): TableResult | null {
  let columns: Map<Column, number[]> | undefined;
  let start = 0;
  for (const [index, row] of rows.slice(0, 40).entries()) {
    const found = new Map<Column, number[]>();
    row.forEach((cell, at) => {
      const hit = COLUMNS.find(([, pattern]) => pattern.test(key(cell)));
      if (hit) found.set(hit[0], [...(found.get(hit[0]) ?? []), at]);
    });
    // 카드 명세서에도 "결제 후 잔액" 칸이 있다.
    if (row.some(cell => /가맹점|승인번호|이용카드|카드번호|할부/.test(key(cell)))) continue;
    if (!found.has("date")) continue;
    const single = found.has("amount") && (found.has("balance") || row.some(c => /^입출금/.test(key(c))) ||
      found.get("kind")?.some(i => rows.slice(index + 1, index + 21).some(r => /^(입금|출금|보냄|받음)$/.test(key(r[i])))));
    if (found.has("out") && found.has("in") || single) {
      [columns, start] = [found, index + 1];
      break;
    }
  }
  if (!columns) return null;
  const at = (row: Cell[], column: Column) => row[columns.get(column)?.[0] ?? -1];
  const texts = (row: Cell[], column: Column) => (columns.get(column) ?? []).map(i => String(row[i] ?? "").replace(/\s+/g, " ").trim()).filter(Boolean);
  const money = (row: Cell[], column: Column) => parseWon(at(row, column));
  const split = columns.has("out") && columns.has("in");
  const body = rows.slice(start).filter(row => row.some(cell => key(cell)) &&
    !(["date", "kind", "who", "memo"] as const).some(c => columns.get(c)?.some(i => /^(소계|합계|총계|총합계)$/.test(key(row[i])))));
  const header = rows[start - 1]!;
  const currency = header.findIndex(c => currencyHeader.test(key(c)));
  const explicitWon = (split ? ["out", "in"] as const : ["amount"] as const)
    .every(k => /\((원|원화|KRW|₩)\)$/i.test(String(at(header, k)).replace(/\s/g, "")));
  const foreign = (row: Cell[]) => !explicitWon && currency >= 0 && nonWon(key(row[currency]));
  const dateOf = tableDateReader(rows.slice(0, start - 1).map(row => row.map(key).join(" ")), fileName);
  const dates = body.map(row => dateOf(at(row, "date")));
  const incoming = /입금|받음/;
  const signed = !split && body.some((row, i) => dates[i] && !foreign(row) && (money(row, "amount") ?? 0) < 0 &&
    !incoming.test(texts(row, "kind").join(" ")));

  /**
   * 부호도 입출금 구분도 없는 표는 바로 앞 거래의 잔액으로 방향을 정한다. 뒤 거래의 잔액은 그 거래의 방향일 뿐이다.
   * 앞 거래가 윗줄인지 아랫줄인지는 날짜로 알고, 하루치 표는 잔액이 더 많이 이어지는 쪽을 고른다.
   */
  const flow = (index: number, step: number): number => {
    if (foreign(body[index]!) || (body[index + step] && foreign(body[index + step]!))) return 0;
    const [amount, now, value] = [money(body[index]!, "amount"), money(body[index]!, "balance"), body[index + step] ? money(body[index + step]!, "balance") : null];
    return !amount || now === null || value === null ? 0 : now - value === amount ? 1 : value - now === amount ? -1 : 0;
  };
  const days = dates.flatMap(date => date ?? []);
  const linked = (step: number) => body.filter((_, i) => flow(i, step)).length;
  const older = !days.length ? 0 : days[0]! < days.at(-1)! ? -1 : days[0]! > days.at(-1)! ? 1 : Math.sign(linked(1) - linked(-1));
  const byBalance = (index: number, amount: number): number | null => older && flow(index, older) ? flow(index, older) * amount : null;
  // 가장 오래된 거래는 앞 잔액이 없다. 그 한 줄 때문에 나머지를 버리지 않게 까닭을 따로 알린다.
  const opening = older < 0 ? dates.findIndex(Boolean) : older > 0 ? dates.lastIndexOf(days.at(-1)!) : -1;
  const unclear = (row: Cell[]) => split ? at(row, "out") === "?" && at(row, "in") === "?" : !!money(row, "amount");
  let issue: string | undefined;
  const result: TableRow[] = [];
  const deposits: BankFlow = { count: 0, total: 0 };
  let skipped = 0, excluded = 0, conflicts = 0, missingYear = 0;
  for (const [index, row] of body.entries()) {
    const date = dates[index];
    if (!date && monthDay.test(bareDate(at(row, "date")))) { skipped++; missingYear++; continue; }
    if (date && foreign(row)) { skipped++; excluded++; continue; }
    let change: number | null;
    if (split) {
      const [out, income] = [money(row, "out"), money(row, "in")];
      if (date && (out && income || (out ?? 0) < 0 || (income ?? 0) < 0)) { skipped++; conflicts++; continue; }
      const broken = [["out", out], ["in", income]].some(([name, value]) => value === null && !/^-?$/.test(key(at(row, name as Column))));
      change = broken || out === null && income === null ? null : (income ?? 0) - (out ?? 0);
    } else {
      const amount = money(row, "amount");
      const kind = texts(row, "kind").join(" ");
      const out = /출금|지급|인출|보냄/.test(kind), into = incoming.test(kind);
      if (date && amount && (into && (out || amount < 0) || /입출금/.test(kind) ||
          signed && amount > 0 && out && byBalance(index, amount) !== -amount)) {
        skipped++; conflicts++; continue;
      }
      change = amount === null ? null : out ? -Math.abs(amount) : signed || into ? amount : byBalance(index, amount);
    }
    if (!date) {
      if (change && !/합계|소계|총계|이월|누계/.test(row.map(key).join(""))) skipped += 1;
      continue;
    }
    if (change === null || !Number.isSafeInteger(change)) {
      skipped += 1;
      if (index === opening && unclear(row)) issue = `${date} 첫 거래는 앞 잔액이 없어 입금인지 출금인지 알 수 없어서 뺐어요. 쓴 돈이면 하루 앞부터 다시 받아 올려 주세요.`;
      continue;
    }
    if (change > 0) { deposits.count += 1; deposits.total += change; }
    if (change >= 0) continue;
    const words = [...texts(row, "who"), ...texts(row, "memo"), ...texts(row, "kind")];
    const names = words.map(text => text.split(" ").filter(word => !GENERIC.test(word)).join(" "));
    const picked = names.findIndex(Boolean);
    const name = names[picked] ?? "";
    const hint = [...new Set(words.filter((text, i) => i !== picked || text !== name))].join(" ");
    const use = bankUse(name, hint, -change);
    result.push({
      date, merchant: name || "통장 출금", direction: "purchase", evidence: "etc", supply: -change, vat: 0, total: -change, bank: use,
      hint: INTEREST.test(`${name} ${hint}`) && use === "cost" ? `대출이자 ${hint}`.trim() : hint,
    });
  }
  if (!result.length && !deposits.count && !excluded && !conflicts && !missingYear) {
    if (!skipped) return null;
    issue ??= "통장에서 입금과 출금을 구분하지 못했어요. 날짜와 입출금 구분이 있는 내역을 올려 주세요.";
  }
  const explained = excluded + conflicts + missingYear + (issue ? 1 : 0);
  if (missingYear) issue = [issue, yearWarning].filter(Boolean).join(" ");
  if (conflicts) issue = [issue, `입금·출금 표시와 금액이 맞지 않는 ${conflicts}건을 뺐어요. 원본을 확인해 주세요.`].filter(Boolean).join(" ");
  if (excluded) issue = [issue, unitWarning].filter(Boolean).join(" ");
  return { title: `통장 출금 ${result.length}건`, rows: result, skipped, explained, issue, unsure: false, deposits };
}

/**
 * PDF로 받은 거래내역. 글자만 남아 칸을 알 수 없으므로 잔액이 앞뒤로 맞는 줄만 거래로 인정한다.
 * 돌려주는 표는 엑셀로 받은 거래내역과 같은 모양이다.
 */
export function bankPages(pages: string[][]): Cell[][] | null {
  const lines = pages.flat();
  const text = lines.join(" ").replace(/\s/g, "");
  if (!/거래내역|입출금|예금거래|통장/.test(text) || !/잔액/.test(text)) return null;
  interface Line { date: string; words: string[]; amount: number; sign: number; slot: string; balance: number }
  const found: Line[] = [];
  let unread = 0;
  for (const line of lines) {
    const head = line.trim().match(/^(?:\d{1,5}\s+)?(20\d\d\s?[./-]\s?\d{1,2}\s?[./-]\s?\d{1,2}|20\d{6})\.?(?=\s|$)(.*)$/);
    const date = head && parseDate(head[1]!.replace(/\s/g, ""));
    if (!date) continue;
    const words = head[2]!.replace(/(?:^|\s)(?:오전|오후)?\s?\d{1,2}:\d{2}(?::\d{2})?(?=\s|$)/, " ").trim().split(/\s+/);
    const spots = words.flatMap((word, i) => /^[-+−]?(?:\d{1,3}(?:,\d{3})+|\d{1,3})원?$/.test(word) ? [i] : []);
    const values = spots.map(i => parseWon(words[i])!);
    const before = values.slice(0, -1);
    const used = before.flatMap((value, i) => value ? [i] : []);
    // 기간이나 안내 문구처럼 금액이 둘이 안 되는 줄은 거래가 아니다.
    if (values.length < 2) continue;
    if (!used.length) { unread += 1; continue; }
    const pick = used.at(-1)!;
    const amount = before[pick]!;
    const explicit = /^[-−]/.test(words[spots[pick]!]!) ? -1 : /^\+/.test(words[spots[pick]!]!) ? 1 : 0;
    found.push({ date, amount: Math.abs(amount), sign: explicit, slot: `${before.length}:${pick}`, balance: values.at(-1)!,
      words: words.filter((_, i) => !spots.includes(i)) });
  }
  if (found.length < 2) return null;
  const chain = (older: Line | undefined, row: Line) => !older || older.date > row.date ? 0
    : row.balance - older.balance === row.amount ? 1 : older.balance - row.balance === row.amount ? -1 : 0;
  const read = (step: number) => found.map((row, i) => chain(found[i + step], row));
  const score = (signs: number[]) => signs.filter(Boolean).length;
  const [asc, desc] = [read(-1), read(1)];
  const signs = score(desc) > score(asc) ? desc : asc;
  if (score(signs) < Math.max(1, (found.length - 1) * 0.6)) return null;
  // 두 칸짜리 표에서는 어느 칸이 출금인지 잔액이 맞은 줄에서 배운다.
  const slots = new Map<string, Set<number>>();
  found.forEach((row, i) => { if (signs[i]) slots.set(row.slot, (slots.get(row.slot) ?? new Set()).add(signs[i]!)); });
  const rows = found.map((row, i): Cell[] => {
    const learned = slots.get(row.slot);
    const said = row.words.join(" ");
    const [out, into] = [/출금|보냄/.test(said), /입금|받음/.test(said)];
    // ‘결제’는 카드 대금이 들어온 줄에도 적힌다. 칸의 자리를 먼저 믿는다.
    const sign = row.sign || signs[i] || (out !== into ? out ? -1 : 1 : 0) || (learned?.size === 1 ? [...learned][0]! : 0) || (out || /결제/.test(said) ? -1 : 0);
    return [row.date, sign < 0 ? row.amount : sign ? 0 : "?", sign > 0 ? row.amount : sign ? 0 : "?", row.balance, row.words.join(" ")];
  });
  return [["거래일자", "출금액", "입금액", "잔액", "내용"], ...rows, ...Array.from({ length: unread }, (): Cell[] => ["?", 1, 0, "", ""])];
}
