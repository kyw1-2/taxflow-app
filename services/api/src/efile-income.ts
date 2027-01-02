import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  type DeductItem, type Pay, type PersonalBook, type PersonalReturn, RATE_NOTICE, calculatePersonal, childCutoff, incomeDue, itemStatus,
  otherCost, otherPays, personalQuestions, splitWageDeduction, yearPays,
} from "@taxflow/tax-core";
import { BANKS, EfileError, fit, efileStamp } from "./efile";
import { DATA_DIR, todayKst } from "./store";

/**
 * 개인 장부로 홈택스 파일변환신고에 올리는 종합소득세 전자신고 파일을 만든다.
 *
 * 칸 순서와 길이는 국세청 「종합소득세 전자신고 파일설명서」(2025년 귀속, 2026-05-11)를 따른다. 금액은 화면·신고서와
 * 같은 calculatePersonal 값을 옮기기만 하고, 다 쓴 파일을 다시 읽어 그 값과 하나라도 다르면 내보내지 않는다.
 * 사실과 다르게 적어야 하는 자료는 어림하지 않고 이유를 말하고 멈춘다.
 * 주민등록번호와 파일은 이 컴퓨터의 자료 폴더에만 두고 기록과 응답에 남기지 않는다.
 */
export const INCOME_SPEC_YEAR = 2025;

/** relation은 사업자 장부만 쓴다. 개인 장부는 칸마다 관계가 정해져 있다. */
export interface Relative { name?: string; idNo?: string; inlaw?: boolean; disabled?: boolean; relation?: Role }
export interface Donee { name?: string; no?: string; religious?: boolean }
export interface IncomeSettings {
  idNo?: string; hometaxId?: string; disabled?: boolean; bank?: string; account?: string;
  /** 집 주소. 사업자 장부에는 사업장 주소만 있다. */
  home?: string;
  family?: Record<string, Relative>; donees?: Record<string, Donee>;
}

const SETTINGS = path.join(DATA_DIR, "hometax-income.json");
const EFILE_DIR = path.join(DATA_DIR, "efile-income");
const FILE_NAME = /^\d{8}\.C110700\.0[14]$/;
export const digits = (value: string | undefined | null) => (value ?? "").replace(/\D/g, "");
export const day = (date: string) => `${Number(date.slice(0, 4))}년 ${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일`;
export const sum = <T>(rows: T[], value: (row: T) => number) => rows.reduce((total, row) => total + value(row), 0);

/** 사업자등록번호 검증번호. 잘못 읽은 번호를 홈택스에 올리기 전에 막는다. */
export function isBizNo(value: string) {
  if (!/^\d{10}$/.test(value)) return false;
  const n = [...value].map(Number);
  const total = [1, 3, 7, 1, 3, 7, 1, 3, 5].reduce((acc, weight, i) => acc + weight * n[i]!, 0) + Math.floor(n[8]! * 5 / 10);
  return (10 - total % 10) % 10 === n[9];
}

interface Born { year: number; male: boolean }
/** 주민등록번호에서 태어난 해와 성별만 읽는다. 외국인등록번호는 칸 규칙이 달라 받지 않는다. */
export function born(idNo: string, who: string): Born {
  const code = Number(idNo[6]);
  const wrong = () => new EfileError(`${who}의 주민등록번호를 확인해 주세요.`);
  if (!/^\d{13}$/.test(idNo)) throw wrong();
  if (code >= 5 && code <= 8) throw new EfileError(`${who}의 번호가 외국인등록번호예요. 외국인이 있는 신고는 홈택스에서 직접 해 주세요.`);
  const year = (code === 9 || code === 0 ? 1800 : code <= 2 ? 1900 : 2000) + Number(idNo.slice(0, 2));
  const month = Number(idNo.slice(2, 4)), date = Number(idNo.slice(4, 6));
  const real = new Date(Date.UTC(year, month - 1, date));
  if (real.getUTCMonth() !== month - 1 || real.getUTCDate() !== date) throw wrong();
  return { year, male: code % 2 === 1 };
}

// ─── 이 컴퓨터에만 두는 값 ──────────────────────────────────────

export async function readSettings(): Promise<IncomeSettings> {
  try { return JSON.parse(await readFile(SETTINGS, "utf8")) as IncomeSettings; } catch { return {}; }
}

/** 빈 번호는 앞서 저장한 번호를 그대로 둔다. 화면은 저장한 번호를 돌려받지 않기 때문이다. */
export async function saveIncomeSettings(input: IncomeSettings) {
  const now = await readSettings();
  const next: IncomeSettings = { ...now, ...input };
  next.idNo = digits(input.idNo) || now.idNo;
  if (input.family) {
    next.family = { ...now.family };
    for (const [key, row] of Object.entries(input.family)) next.family[key] = { ...row, idNo: digits(row.idNo) || now.family?.[key]?.idNo };
  }
  if (input.donees) next.donees = { ...now.donees, ...input.donees };
  if (input.account !== undefined) next.account = digits(input.account);
  await mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
  const temp = `${SETTINGS}.${process.pid}.tmp`;
  await writeFile(temp, JSON.stringify(next), { mode: 0o600, flush: true });
  await rename(temp, SETTINGS);
}

/** 저장한 값과 만든 파일을 모두 지운다. 둘 다 주민등록번호가 들어 있다. */
export async function forgetIncomeEfile() {
  await Promise.all([rm(SETTINGS, { force: true }), rm(EFILE_DIR + ".stamp", { force: true }), rm(EFILE_DIR, { recursive: true, force: true })]);
}

// ─── 만들 수 있는지 ─────────────────────────────────────────────

export type Role = "spouse" | "child" | "parent" | "sibling";
const ROLE: Record<Role, string> = { spouse: "배우자", child: "자녀", parent: "부모님", sibling: "형제자매" };
export interface Slot { key: string; role: Role; label: string }

/** 가족 공제에 답한 인원만큼 이름과 주민등록번호가 필요하다. */
export function familySlots({ answers }: PersonalBook): Slot[] {
  const rows = (role: Role, count: number) => Array.from({ length: count }, (_, i) =>
    ({ key: `${role}-${i + 1}`, role, label: count > 1 ? `${ROLE[role]} ${i + 1}` : ROLE[role] }));
  return [...rows("spouse", answers.spouse ? 1 : 0), ...rows("child", (answers.olderChildren ?? 0) + (answers.youngerChildren ?? 0)),
    ...rows("parent", answers.parents ?? 0), ...rows("sibling", answers.siblings ?? 0)];
}

type GiftKind = "donation" | "political" | "hometown";
const isGift = (item: DeductItem): item is DeductItem & { category: GiftKind } => ["donation", "political", "hometown"].includes(item.category);
/** 실제로 세금을 줄인 기부금만. 정치자금은 기부처 번호 없이 낼 수 있고 10만원까지는 명세서도 없다. */
const giftsUsed = (book: PersonalBook, r: PersonalReturn) =>
  book.items.filter(isGift).filter(item => r.credits[item.category] > 0 && item.amount > 0 && itemStatus(item, book).ok);
const giftsToName = (book: PersonalBook, r: PersonalReturn) => giftsUsed(book, r).filter(item => item.category !== "political");

export const isLate = (year: number, today: string) => today > incomeDue(year);

/** 지금 만들 수 없는 까닭. 사용자가 할 다음 일을 함께 말한다. */
export function incomeBlock(book: PersonalBook, today = todayKst(), r = calculatePersonal(book)): string | null {
  const { year } = book;
  if ([...book.pays, ...book.items].some(row => row.check && (row.dateMissing || row.date.startsWith(`${year}-`)))) return "확인하지 않은 자료가 있어요. 원본과 대조한 뒤 만들 수 있어요.";
  if (r.freelanceNetHeld) return "실입금만으로는 총수입과 원천세가 불분명해요. 사업소득 원천징수영수증을 올려 주세요.";
  if (!r.ready) return "소득 자료를 먼저 올려 주세요.";
  if (r.filing !== "income_tax") return "회사 연말정산으로 끝나는 소득이라 종합소득세 신고 파일이 필요 없어요.";
  if (year < INCOME_SPEC_YEAR) return `${INCOME_SPEC_YEAR}년 귀속부터 만들 수 있어요.`;
  if (year > INCOME_SPEC_YEAR) return `${today < `${year + 1}-05-01` ? `${year}년 귀속 신고는 ${year + 1}년 5월에 시작해요. ` : ""}국세청이 ${year}년 귀속 파일 규격과 경비율을 내놓으면 업데이트로 열려요.`;
  if (today < `${year + 1}-05-01`) return `${year + 1}년 5월 1일부터 신고할 수 있어요.`;
  if (r.freelance > 0 && !r.simpleOk) return "단순경비율로 신고할 수 없는 수입이에요. 장부나 기준경비율로 홈택스에서 직접 신고해 주세요.";
  if (r.freelance > 0 && RATE_NOTICE.year !== year) return `${year}년 귀속 경비율이 아직 없어요.`;
  if (r.other.joined && r.other.guess) return "강연료·원고료는 기타소득 원천징수영수증이 있어야 신고 파일에 넣을 수 있어요.";
  if (r.freelanceGuess) return "사업소득 원천징수영수증이 있어야 신고 파일에 넣을 수 있어요.";
  const open = personalQuestions(book, r);
  if (open.length) return `남은 질문 ${open.length}개에 답하면 만들 수 있어요.`;
  if (r.gross > 0 && !yearPays(book).some(pay => pay.kind === "yearly"))
    return "월급은 회사가 준 근로소득 원천징수영수증이 있어야 신고 파일에 넣을 수 있어요.";
  if (isLate(year, today) && r.refund < 0) return "기한이 지났고 더 낼 세금이 있어요. 가산세를 계산해야 해서 홈택스에서 직접 신고해 주세요.";
  return null;
}

interface Group { no: string; name: string; gross: number; /** 기타소득의 필요경비 */ cost: number; tax: number; ids: string[]; /** 연말정산 결정세액을 모르는 영수증 */ unsettled: string[] }
/** 한 회사에서 여러 번 받은 돈은 한 줄로 모은다. */
function groups(pays: Pay[]): Group[] {
  const found = new Map<string, Group>();
  for (const pay of pays) {
    const no = digits(pay.payerNo);
    const key = no || pay.payer.replace(/\s/g, "") || pay.id;
    const row = found.get(key) ?? { no, name: pay.payer, gross: 0, cost: 0, tax: 0, ids: [], unsettled: [] };
    row.gross += pay.gross;
    if (pay.kind === "other") row.cost += otherCost(pay);
    row.tax += pay.kind === "yearly" ? pay.settledTax ?? 0 : pay.tax;
    row.ids.push(pay.id);
    if (pay.kind === "yearly" && pay.settledTax == null) row.unsettled.push(pay.id);
    found.set(key, row);
  }
  return [...found.values()].sort((a, b) => b.gross - a.gross || a.no.localeCompare(b.no));
}
const employers = (book: PersonalBook) => groups(yearPays(book).filter(pay => pay.kind === "yearly"));
/** 합쳐 신고하는 강연료·원고료 */
const others = (book: PersonalBook, r: PersonalReturn) => r.other.joined ? groups(otherPays(book)) : [];
const clients = (book: PersonalBook) => groups(yearPays(book).filter(pay => pay.kind === "freelance"));

/** 화면이 물을 것. 주민등록번호와 계좌는 저장했는지만 알려 준다. */
export async function incomeView(book: PersonalBook, today = todayKst()) {
  const settings = await readSettings();
  const r = calculatePersonal(book);
  const block = incomeBlock(book, today, r);
  const slots = familySlots(book).map(({ key, role, label }) => {
    const saved = settings.family?.[key];
    return { key, role, label, name: saved?.name ?? "", idSet: !!saved?.idNo, inlaw: !!saved?.inlaw, disabled: !!saved?.disabled };
  });
  const payers = [...clients(book), ...employers(book), ...others(book, r)].filter(row => !isBizNo(row.no) || !row.name.trim() || row.unsettled.length)
    .map(({ ids, name, no, unsettled }) => ({ ids, name, no: isBizNo(no) ? no : "", unsettled }));
  const donees = giftsToName(book, r).map(({ id, category, amount }) => ({ id, category, amount,
    name: settings.donees?.[id]?.name ?? "", no: settings.donees?.[id]?.no ?? "", religious: !!settings.donees?.[id]?.religious }));
  const { name, mobile, address } = book.person;
  return {
    block, late: isLate(book.year, today), lateFiling: book.answers.lateFiling === true, due: incomeDue(book.year),
    year: book.year, refund: r.refund, idSet: !!settings.idNo, hometaxId: settings.hometaxId ?? "", disabled: !!settings.disabled,
    bank: settings.bank ?? "", accountSet: !!settings.account, askDisabled: r.extras.disabled > 0, slots, payers, donees,
    ready: !!settings.idNo && !!settings.hometaxId && !!name.trim() && !!digits(mobile) && !!address.trim() && !payers.length
      && slots.every(slot => slot.idSet && slot.name) && donees.every(row => row.name && row.no),
  };
}

// ─── 파일의 칸 ─────────────────────────────────────────────────

let codes: Map<string, number[]> | null = null;
/** 설명서의 글자 체계(KSC-5601). 런타임의 해독기를 거꾸로 써서 표를 만든다. */
export function encodeKsc(text: string): { bytes: Buffer; missing: string[] } {
  if (!codes) {
    codes = new Map();
    const decoder = new TextDecoder("euc-kr");
    for (let high = 0xa1; high <= 0xfe; high++) for (let low = 0xa1; low <= 0xfe; low++) {
      const letter = decoder.decode(Uint8Array.of(high, low));
      if (letter.length === 1 && letter !== "\ufffd") codes.set(letter, [high, low]);
    }
  }
  const out: number[] = [], missing: string[] = [];
  for (const letter of text) {
    const code = letter.charCodeAt(0);
    const pair = code < 0x80 ? [code] : codes.get(letter);
    if (pair) out.push(...pair); else missing.push(letter);
  }
  return { bytes: Buffer.from(out), missing };
}

/** 글자 칸: 왼쪽부터 쓰고 남는 자리는 빈칸 */
export const text = (value: string, width: number) => {
  const { bytes } = encodeKsc(value);
  if (bytes.length > width) throw new EfileError("신고 파일의 칸보다 긴 값이 있어요. 이름과 주소를 확인해 주세요.");
  return Buffer.concat([bytes, Buffer.alloc(width - bytes.length, " ")]);
};
/** 숫자 칸: 오른쪽에 쓰고 앞을 0으로 채운다. 음수는 맨 앞에 부호 */
export const num = (value: number, width: number) => {
  if (!Number.isSafeInteger(value)) throw new EfileError("원 단위가 아닌 금액이 있어요.");
  const body = String(Math.abs(value)).padStart(width - (value < 0 ? 1 : 0), "0");
  if (body.length > width) throw new EfileError("신고 파일에 넣을 수 없는 큰 금액이 있어요.");
  return Buffer.from((value < 0 ? "-" : "") + body);
};
export const nums = (width: number, ...values: number[]) => Buffer.concat(values.map(value => num(value, width)));
export const flag = (value: boolean) => text(value ? "Y" : "N", 1);
const CRLF = Buffer.from("\r\n");
/** 레코드 하나. 채우고 남은 자리는 설명서의 공란이다. */
export function record(head: string, length: number, blank: number, ...cells: Buffer[]) {
  const body = Buffer.concat([Buffer.from(head), ...cells]);
  if (body.length + blank !== length) throw new Error(`${head} ${body.length}+${blank} != ${length}`);
  return Buffer.concat([body, Buffer.alloc(blank, " "), CRLF]);
}
/** 설명서 마.1: 한글 칸에는 기호를 쓰지 않는다. 회사 이름의 (주)는 남긴다. */
export const plain = (value: string, width: number) => {
  const cleaned = value.normalize("NFC").replace(/㈜/g, "(주)").replace(/[^0-9A-Za-z가-힣()\- ]/g, " ");
  return fit([...cleaned].filter(letter => !encodeKsc(letter).missing.length).join(""), width);
};
export function personName(value: string, who: string) {
  const name = value.normalize("NFC").replace(/\s/g, "");
  if (!name) throw new EfileError(`${who}의 이름을 적어 주세요.`);
  if (!/^[가-힣]+$/.test(name)) throw new EfileError(`${who}의 이름은 한글로 적어 주세요.`);
  const { bytes, missing } = encodeKsc(name);
  if (missing.length) throw new EfileError(`국세청 파일은 '${missing[0]}' 글자를 쓸 수 없어요. 홈택스에서 직접 신고해 주세요.`);
  if (bytes.length > 30) throw new EfileError(`${who}의 이름이 너무 길어요.`);
  return name;
}
export function phone(value: string) {
  const n = digits(value);
  const parts = /^(02|0\d{2})(\d{3,4})(\d{4})$/.exec(n);
  if (!parts) throw new EfileError("휴대전화 번호를 확인해 주세요.");
  return parts.slice(1).map(part => part.padEnd(4)).join("-");
}

// ─── 신고서 → 파일 ──────────────────────────────────────────────

export interface Member { role: "self" | Role; name: string; idNo: string; inlaw: boolean; disabled: boolean; age: number; born: number }

/** 적은 주민등록번호가 가족 공제의 답과 맞는지 본다. 틀리면 공제가 잘못된 것이라 고칠 곳을 말한다. */
function members(book: PersonalBook, r: PersonalReturn, settings: IncomeSettings): Member[] {
  const { year, answers } = book;
  const self = born(settings.idNo!, "본인");
  const list: Member[] = [{ role: "self", name: personName(book.person.name, "본인"), idNo: settings.idNo!, inlaw: false, disabled: !!settings.disabled, age: year - self.year, born: self.year }];
  for (const { key, role, label } of familySlots(book)) {
    const row = settings.family?.[key] ?? {};
    const name = personName(row.name ?? "", label), idNo = row.idNo ?? "";
    const when = born(idNo, label);
    if (when.year > year) throw new EfileError(`${name} 님은 ${year}년 뒤에 태어나서 이번 신고에서 공제받을 수 없어요.`);
    list.push({ role, name, idNo, inlaw: !!row.inlaw, disabled: !!row.disabled, age: year - when.year, born: when.year });
  }
  if (new Set(list.map(row => row.idNo)).size !== list.length) throw new EfileError("같은 주민등록번호를 두 번 적었어요.");
  const settingsHint = "설정의 가족과 상황에서 고쳐 주세요.";
  if (answers.woman && r.extras.woman && self.male) throw new EfileError(`부녀자 공제는 여성만 받을 수 있어요. ${settingsHint}`);
  for (const row of list) {
    if (row.role === "child" && !row.disabled && row.age > 20) throw new EfileError(`${row.name} 님은 20세가 넘어서 자녀 공제를 받을 수 없어요. ${settingsHint}`);
    if (row.role === "parent" && !row.disabled && row.age < 60) throw new EfileError(`${row.name} 님은 60세가 안 되어 부모님 공제를 받을 수 없어요. ${settingsHint}`);
    if (row.role === "sibling" && !row.disabled && row.age > 20 && row.age < 60) throw new EfileError(`${row.name} 님은 나이가 맞지 않아 형제자매 공제를 받을 수 없어요. ${settingsHint}`);
  }
  const same = (what: string, found: number, used: number) => {
    if (found !== used) throw new EfileError(`${what} 수가 주민등록번호로는 ${found}명인데 계산에는 ${used}명이에요. ${settingsHint}`);
  };
  const cutoff = childCutoff(year);
  same(`${cutoff}년까지 태어난 자녀`, list.filter(row => row.role === "child" && row.born <= cutoff).length, answers.olderChildren ?? 0);
  same("70세 이상 가족", list.filter(row => row.age >= 70).length, r.extras.seniors);
  if (list.filter(row => row.disabled).length !== r.extras.disabled) throw new EfileError(`장애인 공제를 받는 ${r.extras.disabled}명을 표시해 주세요.`);
  return list;
}

export const RELATION: Record<Member["role"], [string, string]> = { self: ["0", "본인"], spouse: ["3", "배우자"], child: ["4", "자녀"], parent: ["1", "직계존속"], sibling: ["6", "형제자매"] };
export const UNREGISTERED = "0000000000";
export const TOTAL_NO = "9999999999";

/** 기부금 명세서와 세액공제에 쓴 기부금. 세금이 먼저 0이 되면 남은 일반 기부금은 다음 해로 넘긴다. */
function giftRecords(book: PersonalBook, r: PersonalReturn, settings: IncomeSettings, who: Member) {
  const items = giftsUsed(book, r);
  const rows: { code: "20" | "40" | "41" | "43"; name: string; no: string; amount: number; other: number }[] = [];
  let homeLeft = r.freelance ? 100_000 : 20_000_000;
  for (const item of items) {
    if (item.category === "political") continue;
    const donee = settings.donees?.[item.id];
    const no = digits(donee?.no);
    if (!donee?.name?.trim() || !isBizNo(no)) throw new EfileError("기부금 영수증에 적힌 단체 이름과 사업자(고유)번호를 확인해 주세요.");
    const amount = item.category === "hometown" ? Math.min(item.amount, homeLeft) : item.amount;
    if (item.category === "hometown") homeLeft -= amount;
    rows.push({ code: item.category === "hometown" ? "43" : donee.religious ? "41" : "40", name: plain(donee.name, 60), no, amount, other: item.amount - amount });
  }
  // 정치자금은 10만원까지 전액 세액공제라 명세서에는 넘는 금액만 적는다. 받은 곳은 적지 않는다.
  const political = Math.min(sum(items.filter(item => item.category === "political"), item => item.amount), r.freelance ? 100_000 : r.income);
  if (political > 100_000) rows.push({ code: "20", name: "", no: "", amount: political - 100_000, other: 0 });
  const church = sum(rows.filter(row => row.code === "41"), row => row.amount);
  const given = sum(rows.filter(row => row.code === "40" || row.code === "41"), row => row.amount);
  if (church && given > Math.floor(r.income / 10)) throw new EfileError("종교단체 기부금이 소득의 10%를 넘으면 한도가 달라져요. 홈택스에서 직접 신고해 주세요.");
  // 공제세액에서 거꾸로 구한 실제 사용 기부금
  const full = Math.floor((Math.min(r.bases.donation, 10_000_000) * 15 + Math.max(0, r.bases.donation - 10_000_000) * 30) / 100);
  const credit = r.credits.donation;
  const used = credit >= full ? r.bases.donation : credit <= 1_500_000 ? Math.ceil(credit * 100 / 15) : 10_000_000 + Math.ceil((credit - 1_500_000) * 100 / 30);
  const TYPE = { 20: "정치자금기부금", 40: "일반기부금(종교단체 외)", 41: "일반기부금(종교단체)", 43: "고향사랑기부금" };
  const key = [text("ZZ", 2), text(TOTAL_NO, 10)];
  const lines = rows.map((row, i) => record("52C112600", 350, 49, ...key, text(String(i + 1).padStart(6, "0"), 6), text(TYPE[row.code], 40), text(row.code, 2),
    text("금전", 50), text(row.name, 60), text(row.no, 13), text("1", 1), text(who.name, 30), text(who.idNo, 13), num(1, 5), nums(15, row.amount, row.amount, 0, row.other)));
  let left = used;
  for (const code of ["20", "43", "40", "41"] as const) {
    const amount = sum(rows.filter(row => row.code === code), row => row.amount);
    if (!amount) continue;
    const now = code === "20" || code === "43" ? amount : Math.min(left, amount);
    if (code === "40" || code === "41") left -= now;
    lines.push(record("53C112600", 150, 3, ...key, text(code, 2), text(String(book.year), 4), nums(15, amount, 0, amount, 0, now, 0, 0, amount - now)));
  }
  return { lines, used, political, hometown: sum(rows.filter(row => row.code === "43"), row => row.amount), carried: given - used };
}

/** 10만원까지는 110분의 100, 넘는 금액은 정해진 비율로 공제한다. 신고서는 두 줄로 나눈다. */
export function tenth(paid: number, credit: number): [number, number] {
  const first = Math.min(credit, Math.floor(Math.min(paid, 100_000) * 100 / 110));
  return [first, credit - first];
}

export interface IncomeFile { filename: string; bytes: Buffer; notes: string[]; payable: number }

export function incomeFile(book: PersonalBook, settings: IncomeSettings, today = todayKst()): IncomeFile {
  const r = calculatePersonal(book);
  const block = incomeBlock(book, today, r);
  if (block) throw new EfileError(block);
  const { year, person, answers } = book;
  const late = isLate(year, today);
  if (late && answers.lateFiling !== true) throw new EfileError("아직 신고하지 않은 해인지 먼저 알려 주세요.");
  if (digits(settings.idNo).length !== 13 || !settings.hometaxId) throw new EfileError("주민등록번호와 홈택스 아이디를 먼저 적어 주세요.");
  if (!person.address.trim()) throw new EfileError("주소를 적어 주세요.");
  const address = plain(person.address, 70);
  const people = members(book, r, settings);
  const self = people[0]!;
  const jobs = clients(book), works = employers(book), extra = others(book, r);
  for (const row of [...jobs, ...works, ...extra]) {
    if (!isBizNo(row.no) || !plain(row.name, 60)) throw new EfileError(`${row.name || "돈을 준 곳"}의 이름과 사업자등록번호를 확인해 주세요.`);
    if (row.unsettled.length) throw new EfileError(`${row.name}에서 연말정산한 결정세액을 적어 주세요.`);
  }
  const jobTax = sum(jobs, row => row.tax), workTax = sum(works, row => row.tax), extraTax = sum(extra, row => row.tax);
  if (jobTax > Math.floor(r.freelance * 6 / 100)) throw new EfileError("3.3% 소득에서 뗀 소득세가 수입의 6%를 넘어요. 지방소득세를 뺀 금액인지 확인해 주세요.");
  const notes: string[] = [];
  const detail = late ? "03" : "01";
  const onlyFreelance = r.freelance > 0 && !r.gross;
  const type = r.freelance > 0 ? "32" : "40", duty = r.freelance > 0 ? "02" : "03";
  const stamp = today.replaceAll("-", "");
  const payable = r.finalTax - r.withheld;

  let bank = "", account = "";
  if (payable < 0 && settings.bank && settings.account) {
    if (-payable >= 20_000_000) notes.push("환급액이 2천만원 이상이면 파일에 계좌를 넣을 수 없어요. 세무서에 계좌개설신고서를 내 주세요.");
    else {
      if (!BANKS[settings.bank] || !/^\d{6,16}$/.test(settings.account)) throw new EfileError("환급 계좌의 은행과 계좌번호를 확인해 주세요.");
      ({ bank, account } = settings as { bank: string; account: string });
    }
  }
  if (payable < 0 && !account) notes.push("환급 계좌를 넣지 않았어요. 홈택스에서 신고한 뒤 환급계좌를 등록해 주세요.");
  // 소득세법 제77조: 1천만원을 넘으면 두 달 안에 나눠 낼 수 있다. 기한후신고는 나눠 낼 수 없다.
  const split = late || payable <= 10_000_000 ? 0 : payable <= 20_000_000 ? payable - 10_000_000 : Math.floor(payable / 2);
  if (split) notes.push(`${split.toLocaleString("ko-KR")}원은 두 달 안에 나눠 내도록 적었어요.`);

  const { deductions: d, credits: c } = r;
  const dependents = people.length - 1 - (answers.spouse ? 1 : 0);
  // 공제가 소득보다 커도 명세서에는 받을 수 있는 공제를 그대로 적고 과세표준만 0이다.
  if (d.growthFund) throw new EfileError("국민성장펀드 공제는 신고 파일에 넣을 자리가 아직 없어요. 홈택스에서 직접 신고해 주세요.");
  // 종합한도 2,500만원에 드는 공제와 들지 않는 공제(개인연금저축, 청년형 장기펀드)를 나눈다.
  const special = d.health + d.loan, limited = d.housing + d.card + d.yellowUmbrella + d.employeeStock, relief = limited + d.personalPension + d.youthFund;
  const listed = d.basic + d.extra + d.pension + special + relief;
  const deducted = listed - d.over;
  const out: Buffer[] = [];
  const add = (...lines: Buffer[]) => { out.push(...lines); };

  add(record("51C110700", 400, 61, text(self.idNo, 13), text("10", 2), text("01", 2), text(detail, 2), text("A01", 3), text("1", 1), text(`${year}01`, 6), text("FA001", 5),
    text(settings.hometaxId, 20), text(stamp.slice(0, 6), 6), text(self.name, 30), text(bank, 3), text(account, 20), text("", 20),
    text("", 13), text("", 30), text("", 14), text("", 2), text("", 6), text("", 5), text("", 10), text(address, 70),
    text(`${year}0101`, 8), text(`${year}1231`, 8), text(`${year - 1}0101`, 8), text(`${year - 1}1231`, 8), text("9000", 4), text(stamp, 8),
    flag(onlyFreelance), flag(false), flag(false)));
  add(record("52C110700", 200, 88, text("", 14), text("", 14), text(phone(person.mobile), 14), text("", 50), text(type, 2), text(duty, 2), text(detail, 2),
    text("1", 1), text("KR", 2), text("1", 1), text("2", 1)));
  add(record("53C110700", 600, 108, nums(13, r.income, deducted), num(r.base, 15), num(r.base ? Math.round(r.rate * 10_000) : 0, 5),
    nums(15, r.tax, r.reduction, c.total, r.finalTax, 0, r.finalTax, 0), nums(13, 0, r.finalTax), nums(15, r.withheld, payable, 0, 0, split, payable - split),
    num(0, 15), num(0, 5), nums(13, ...Array<number>(11).fill(0)), text("1", 1), nums(13, 0, 0, payable - split, 0)));

  if (r.freelance > 0) {
    // 설명서 6): 94로 시작하는 인적용역은 미등록 사업이라 수입을 한 줄로 합친다.
    add(record("52C110703", 350, 66, text("40", 2), text("000001", 6), text(address, 70), text("1", 1), text("KR", 2), text(self.name, 60), text(UNREGISTERED, 10), text("", 14),
      text("02", 2), text("32", 2), text(answers.freelanceCode!, 6), nums(13, r.freelance, r.freelanceExpense, r.freelanceIncome), text("", 13), text("", 2), text("", 30),
      text(`${year}0101`, 8), text(`${year}1231`, 8)));
    for (const row of jobs) add(record("54C110703", 200, 85, text(row.no, 13), text("000001", 6), text(plain(row.name, 60), 60), nums(13, row.tax, 0), text("1", 1)));
  }
  const costs = splitWageDeduction(works.map(row => row.gross));
  for (const [i, row] of works.entries()) add(record("52C110704", 250, 94, text("51", 2), text(String(i + 1).padStart(6, "0"), 6), text(plain(row.name, 60), 60), text(row.no, 13),
    nums(13, row.gross, costs[i]!, row.gross - costs[i]!, row.tax, 0), text("1", 1)));
  for (const [i, row] of extra.entries()) add(record("52C110704", 250, 94, text("60", 2), text(String(i + 1).padStart(6, "0"), 6), text(plain(row.name, 60), 60), text(row.no, 13),
    nums(13, row.gross, row.cost, row.gross - row.cost, row.tax, 0), text("1", 1)));
  const incomes: [string, number, number][] = [["40", r.freelanceIncome, r.freelance], ["50", r.wageIncome, r.gross], ["60", r.other.income, r.other.joined ? r.other.gross : 0]];
  for (const [code, value] of incomes.filter(([, , paid]) => paid)) add(record("52C110705", 100, 14, text(code, 2), nums(15, value, 0, 0, 0, value)));
  add(record("92C110705", 100, 14, text("99", 2), nums(15, r.income, 0, 0, 0, r.income)));

  const deduct = (code: string, amount: number, count = 0, each = 0) => {
    if (amount || count) add(record("52C110707", 100, 59, text(code, 3), num(amount, 13), num(count, 3), num(count * each, 13)));
  };
  deduct("F01", 0, 1, 1_500_000);
  deduct("F02", 0, answers.spouse ? 1 : 0, 1_500_000);
  deduct("F03", 0, dependents, 1_500_000);
  deduct("F05", 0, r.extras.seniors, 1_000_000);
  deduct("F06", 0, r.extras.disabled, 2_000_000);
  deduct("F07", 0, r.extras.woman ? 1 : 0, 500_000);
  deduct("F14", 0, r.extras.single ? 1 : 0, 1_000_000);
  deduct("F29", d.basic + d.extra);
  deduct("F31", d.pension);
  deduct("F35", d.health);
  deduct("F38", d.loan);
  deduct("F49", special);
  deduct("F59", relief);
  deduct("199", listed);
  deduct("198", d.over);
  const reliefs = ([["105", d.personalPension], ["111", d.card], ["114", d.employeeStock], ["115", d.yellowUmbrella], ["117", d.housing], ["129", d.youthFund]] as const).filter(([, amount]) => amount);
  for (const [i, [code, amount]] of reliefs.entries()) add(record("53C110707", 100, 55, text(String(i + 1).padStart(6, "0"), 6), text(code, 3), text("01", 2), num(amount, 15),
    text(code === "115" ? UNREGISTERED : "", 10)));
  const educationKids = !!(r.sums.educationChild || r.sums.educationUniv || r.sums.uniform);
  const educationSpecial = !!r.sums.educationSpecial;
  for (const row of people) {
    const [code, relation] = row.role === "parent" && row.inlaw ? ["2", "배우자의직계존속"] : RELATION[row.role];
    const mine = row.role === "self";
    add(record("54C110707", 150, 60, text(row.idNo, 13), text(row.name, 30), text(code!, 1), text(relation!, 20), flag(row.age >= 70), flag(row.disabled),
      flag(mine && r.extras.woman), flag(false), flag(mine && r.extras.single), text("1", 1), flag(true), flag(false), flag(row.role === "spouse"), text("1", 1),
      flag(mine ? c.insurance + c.insuranceDisabled + d.health > 0 : row.disabled && c.insuranceDisabled > 0),
      flag(c.medical > 0 && !!(mine ? r.sums.medicalSelf || r.sums.glasses || r.sums.infertility : r.sums.medicalFamily || r.sums.postnatal)), flag(c.education > 0 && ((mine ? !!r.sums.educationSelf : row.role === "child" && educationKids) || row.disabled && educationSpecial)),
      flag(mine && d.card > 0), flag(false), text("KR", 2)));
  }
  if (!onlyFreelance && d.loan + limited > 0) {
    const capped: [string, number][] = [["F38", d.loan], ...reliefs.filter(([code]) => code !== "105" && code !== "129").map(([code, amount]): [string, number] => [code, amount])];
    for (const [code, amount] of [...capped, ["197", d.loan + limited], ["198", d.over]] as [string, number][])
      if (amount || code === "197") add(record("55C110707", 100, 73, text(code, 3), num(amount, 15)));
  }

  if (r.reduction) {
    add(record("52C110709", 100, 55, text("000001", 6), text("347", 3), text("03", 2), num(r.reduction, 15), text("", 10)));
    add(record("92C110709", 100, 55, text("000002", 6), text("399", 3), text("99", 2), num(r.reduction, 15), text(TOTAL_NO, 10)));
  }
  const gifts = giftRecords(book, r, settings, self);
  const saving = Math.min(r.sums.pensionSavings ?? 0, 6_000_000);
  const retirement = Math.min(r.sums.retirementPension ?? 0, 9_000_000 - saving);
  const savingCredit = Math.min(c.pension, Math.floor(saving * Math.round(r.pensionRate * 100) / 100));
  const political = tenth(gifts.political, c.political), hometown = tenth(gifts.hometown, c.hometown);
  const claims: [string, number, number][] = [
    ["203", 0, c.wage], ["273", answers.olderChildren ?? 0, c.child], ["290", 1, c.birth], ["280", 0, c.marriage],
    ["277", r.bases.insurance, c.insurance], ["291", r.bases.insuranceDisabled, c.insuranceDisabled], ["278", r.bases.medical, c.medical], ["279", r.bases.education, c.education],
    ["246", Math.min(gifts.political, 100_000), political[0]], ["281", Math.max(0, gifts.political - 100_000), political[1]],
    ["28A", Math.min(gifts.hometown, 100_000), hometown[0]], ["28B", Math.max(0, gifts.hometown - 100_000), hometown[1]],
    ["283", gifts.used, c.donation], ["272", r.bases.rent, c.rent], ["284", 0, c.standard], ["244", 0, c.efile],
    ["276", saving, savingCredit], ["275", retirement, c.pension - savingCredit],
  ];
  const claimed = claims.filter(([, , credit]) => credit > 0);
  for (const [i, [code, base, credit]] of claimed.entries()) add(record("52C110710", 100, 40, text(String(i + 1).padStart(6, "0"), 6), text(code, 3), text("02", 2), nums(15, base, credit), text("", 10)));
  if (claimed.length) add(record("92C110710", 100, 40, text(String(claimed.length + 1).padStart(6, "0"), 6), text("299", 3), text("99", 2),
    nums(15, sum(claimed, ([, base]) => base), sum(claimed, ([, , credit]) => credit)), text(TOTAL_NO, 10)));
  add(record("52C110713", 300, 83, nums(13, 0, 0, 0, 0, 0, 0, jobTax, workTax, 0, 0, extraTax, jobTax + workTax + extraTax, 0, 0, 0, 0)));
  add(...gifts.lines);
  if (gifts.carried > 0) notes.push(`기부금 ${gifts.carried.toLocaleString("ko-KR")}원은 올해 낼 세금이 없어 다음 해로 넘겼어요.`);

  const bytes = Buffer.concat(out);
  const wrong = compareIncome(bytes, r);
  if (wrong) throw new EfileError(`만든 파일의 ${wrong} 칸이 TaxFlow 계산과 달라서 쓰지 않았어요. 아래 숫자를 홈택스에 옮겨 적어 주세요.`);
  return { filename: `${stamp}.C110700.${late ? "04" : "01"}`, bytes, payable, notes };
}

/** 다 쓴 파일을 줄과 칸으로 다시 읽는다. */
export function reread(bytes: Buffer) {
  const lines: Buffer[] = [];
  for (let from = 0; from < bytes.length;) {
    const end = bytes.indexOf(CRLF, from);
    if (end < 0) throw new Error("줄 끝");
    lines.push(bytes.subarray(from, end));
    from = end + 2;
  }
  const of = (head: string) => lines.filter(line => line.toString("latin1", 0, 9) === head);
  const at = (line: Buffer | undefined, from: number, width: number) => Number(line?.toString("latin1", from, from + width));
  return { of, at, all: (head: string, from: number, width: number) => sum(of(head), line => at(line, from, width)) };
}

/** 다 쓴 파일을 다시 읽어 화면의 숫자, 명세의 합계와 맞춘다. 다른 칸의 이름을 돌려준다. */
export function compareIncome(bytes: Buffer, r: PersonalReturn): string | null {
  const { of, at, all } = reread(bytes);
  const main = of("53C110700")[0], paid = of("52C110713")[0];
  const deduct = (code: string) => at(of("52C110707").find(line => line.toString("latin1", 9, 12) === code), 12, 13) || 0;
  const heads = of("52C110707").map(line => at(line, 28, 13));
  const checks: [string, number, number][] = [
    ["종합소득금액", at(main, 9, 13), r.income], ["과세표준", at(main, 35, 15), r.base], ["산출세액", at(main, 55, 15), r.tax],
    ["세액감면", at(main, 70, 15), r.reduction], ["세액공제", at(main, 85, 15), r.credits.total], ["결정세액", at(main, 130, 15), r.finalTax],
    ["기납부세액", at(main, 186, 15), r.withheld], ["납부할 총세액", at(main, 201, 15), -r.refund],
    ["소득금액 합계", all("52C110703", 210, 13) + all("52C110704", 116, 13), r.income],
    ["소득 종류별 금액", all("52C110705", 11, 15), r.income], ["총수입금액", all("52C110703", 184, 13) + all("52C110704", 90, 13), r.freelance + r.gross + (r.other.joined ? r.other.gross : 0)],
    ["소득공제", at(main, 22, 13), deduct("199") - deduct("198")], ["과세표준 계산", Math.max(0, at(main, 9, 13) - at(main, 22, 13)), r.base],
    ["인적공제", sum(heads, value => value), deduct("F29")], ["인적공제 합계", deduct("F29"), r.deductions.basic + r.deductions.extra],
    ["조특법 소득공제", all("53C110707", 20, 15), deduct("F59")], ["세액공제 명세", all("52C110710", 35, 15), r.credits.total],
    ["감면 명세", all("52C110709", 20, 15), r.reduction], ["원천징수 명세", all("54C110703", 88, 13) + all("52C110704", 129, 13), r.withheld],
    ["기납부 합계", at(paid, 152, 13), r.withheld], ["가족 수", of("54C110707").length, r.people],
  ];
  return checks.find(([, a, b]) => a !== b)?.[0] ?? null;
}

/** 주민등록번호가 든 파일을 쌓아 두지 않는다. 방금 만든 것만 남긴다. */
export async function keepIncomeFile({ filename, bytes, notes, payable }: IncomeFile, book: object, settings: IncomeSettings) {
  await mkdir(EFILE_DIR, { recursive: true, mode: 0o700 });
  for (const old of await readdir(EFILE_DIR)) await rm(path.join(EFILE_DIR, old), { force: true });
  const file = path.join(EFILE_DIR, filename);
  await writeFile(file, bytes, { mode: 0o600, flush: true });
  await writeFile(EFILE_DIR + ".stamp", efileStamp(filename, book, settings, bytes), { mode: 0o600, flush: true });
  return { filename, path: file, payable, notes };
}

export async function buildIncomeEfile(book: PersonalBook, today = todayKst()) {
  const settings = await readSettings();
  return keepIncomeFile(incomeFile(book, settings, today), book, settings);
}

export async function readIncomeEfile(name: string, book: object) {
  if (!FILE_NAME.test(name)) return null;
  const stamp = await readFile(EFILE_DIR + ".stamp", "utf8").catch(() => null);
  if (!stamp) return null;
  const bytes = await readFile(path.join(EFILE_DIR, name)).catch(() => null);
  return bytes && stamp === efileStamp(name, book, await readSettings(), bytes) ? bytes : null;
}
