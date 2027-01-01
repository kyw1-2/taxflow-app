import { readFile } from "node:fs/promises";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { type PDFFont, type PDFPage, PDFDocument, rgb, scale, pushGraphicsState, popGraphicsState } from "pdf-lib";
import {
  type Book,
  type FormId, type FormLine, type FormView, annualRange, exemptStatus,
  type InvoiceParty,
  type PersonalBook, type Pay, simpleExpense,
  type SlipSum,
  FREELANCE_CODES,
  businessForms,
  personalForms,
  calculateIncome,
  calculatePersonal,
  calculateVat,
  cardSlips,
  countedItems,
  yearPays,
  cardLine,
  countCardPayment,
  exemptInvoices,
  groupInvoices,
  ledgerLines,
  vatPeriod,
  splitWageDeduction,
  POSTNATAL_CAP,
  otherCost,
  otherPays,
} from "@taxflow/tax-core";
import { REPO_ROOT, type Workspace, todayKst } from "./store";

export type { FormId };

/** 국가법령정보센터에서 받은 별지 서식 원본. 필요한 쪽만 남겼다. */
export const FORM_FILES: Record<FormId, { file: string; name: string }> = {
  "vat-simple": { file: "vat-44.pdf", name: "간이과세자 부가가치세 신고서" },
  "exempt-status": { file: "income-19.pdf", name: "사업장현황신고서" },
  "exempt-sales": { file: "income-29.pdf", name: "매출처별 계산서합계표" },
  "exempt-purchases": { file: "income-29.pdf", name: "매입처별 계산서합계표" },
  vat: { file: "vat-21.pdf", name: "부가가치세 신고서" },
  "card-slips": { file: "vat-16.pdf", name: "신용카드매출전표등 수령명세서" },
  "sales-invoices": { file: "vat-38.pdf", name: "매출처별 세금계산서합계표" },
  "purchase-invoices": { file: "vat-39.pdf", name: "매입처별 세금계산서합계표" },
  ledger: { file: "income-74.pdf", name: "간편장부 소득금액계산서" },
  income: { file: "income-40-1.pdf", name: "종합소득세 신고서" },
  deduction: { file: "income-37.pdf", name: "소득세액 공제신고서" },
  "income-simple": { file: "income-40-4.pdf", name: "종합소득세 신고서(단순경비율)" },
};

type Value = string | number | null | undefined;
interface TextOptions {
  size?: number;
  /** 칸 너비. 넘치면 글자를 줄이고, 그래도 넘치면 두 줄로 나눈다. */
  width?: number;
  wrap?: boolean;
  align?: "left" | "right" | "center";
}

/**
 * fontkit은 글자 모양을 원본 길이 그대로 이어 붙이는데, 짧은 위치표(loca)는 짝수 위치만 가리킬 수 있어
 * 홀수 길이 글자가 나오면 그 뒤 글자들이 사라진다. 항상 4바이트 위치표를 쓰게 해서 막는다.
 */
interface GlyphSubset {
  loca: { version?: number };
  _addGlyph(gid: number): number;
}
const safeFontkit = {
  create(data: Uint8Array) {
    const font = fontkit.create(data) as unknown as { createSubset(): GlyphSubset };
    const createSubset = font.createSubset.bind(font);
    font.createSubset = () => {
      const subset = createSubset();
      const add = subset._addGlyph.bind(subset);
      subset._addGlyph = (gid) => {
        subset.loca.version = 1;
        return add(gid);
      };
      return subset;
    };
    return font;
  },
} as unknown as Parameters<PDFDocument["registerFontkit"]>[0];

const INK = rgb(0.05, 0.13, 0.5);
const comma = (value: number) => (value < 0 ? "-" : "") + Math.abs(Math.round(value)).toLocaleString("en-US");

/**
 * 원본 서식을 그대로 두고 값만 얹는다. 좌표는 서식을 zoom배로 그린 그림에서 잰 값이고,
 * y는 글자 줄의 가운데 높이다.
 */
class Sheet {
  constructor(private readonly page: PDFPage, private readonly font: PDFFont, private readonly zoom: number,
    private readonly known: Set<number>, private readonly overflow: string[]) {}

  text(x: number, y: number, value: Value, { size = 8, width, align = "left", wrap = false }: TextOptions = {}): void {
    if (value === null || value === undefined || value === "") return;
    const numeric = typeof value === "number";
    let text = numeric ? comma(value) : this.printable(value);
    const room = width ? width / this.zoom : Infinity;
    const measure = (s: string) => this.font.widthOfTextAtSize(s, 6);
    if (numeric && measure(text) > room) text = text.replaceAll(",", "");
    let lines = wrap && !numeric && measure(text) > room ? this.split(text) : [text];
    // 좁은 서명란 등에서 판독이 어려워지는 값은 참조 번호와 함께 별지에 원문을 남긴다.
    if (lines.some(line => measure(line) * 0.65 > room)) {
      const ref = `[${this.overflow.push(text)}]`;
      lines = [ref];
    }
    const fitted = Math.max(6, Math.min(lines.length > 1 ? 6 : size, room * 6 / Math.max(...lines.map(measure))));
    lines.forEach((line, i) => this.draw(x, y + (i - (lines.length - 1) / 2) * 6.3 * this.zoom, line, fitted, align, room));
  }

  /** 오른쪽 끝에 맞춘 금액. 0은 비워 둔다. */
  money(right: number, y: number, value: number | undefined, options: { zero?: boolean; size?: number; width?: number } = {}): void {
    if (!value && !options.zero) return;
    this.text(right, y, value ?? 0, { size: options.size ?? 8, align: "right", width: options.width });
  }

  /** 조·십억·백만·천·일 칸에 세 자리씩 나눠 적는다. */
  groups(edges: number[], y: number, value: number): void {
    if (!value) return;
    const parts = Math.abs(value).toLocaleString("en-US").split(",");
    const cells = edges.length - 1;
    parts.forEach((part, index) => {
      const cell = cells - parts.length + index;
      this.text(edges[cell + 1]! - 4, y, index === 0 && value < 0 ? `-${part}` : part, { align: "right", size: 8 });
    });
  }

  digits(centers: number[], y: number, value: string): void {
    const only = value.replace(/\D/g, "");
    centers.forEach((x, index) => this.text(x, y, only[index], { align: "center", size: 8.5 }));
  }

  ring(x: number, y: number, radius = 8): void {
    this.page.drawEllipse({ ...this.at(x, y), xScale: radius / this.zoom, yScale: radius / this.zoom, borderColor: INK, borderWidth: 1 });
  }

  tick(x: number, y: number): void {
    const { x: px, y: py } = this.at(x, y);
    this.page.drawLine({ start: { x: px - 2.8, y: py + 0.4 }, end: { x: px - 0.8, y: py - 2.2 }, color: INK, thickness: 1.1 });
    this.page.drawLine({ start: { x: px - 0.8, y: py - 2.2 }, end: { x: px + 3.4, y: py + 3.2 }, color: INK, thickness: 1.1 });
  }

  private at(x: number, y: number) {
    return { x: x / this.zoom, y: this.page.getHeight() - y / this.zoom };
  }
  private draw(x: number, y: number, text: string, size: number, align: "left" | "right" | "center", room: number): void {
    const width = this.font.widthOfTextAtSize(text, size);
    const point = this.at(x, y);
    const ratio = Math.min(1, room / width);
    const left = point.x / ratio - (align === "right" ? width : align === "center" ? width / 2 : 0);
    if (ratio < 1) this.page.pushOperators(pushGraphicsState(), scale(ratio, 1));
    this.page.drawText(text, { x: left, y: point.y - size * 0.35, size, font: this.font, color: INK });
    if (ratio < 1) this.page.pushOperators(popGraphicsState());
  }
  private printable(text: string): string {
    return [...text.normalize().replace(/\s/g, " ")].map(char => this.known.has(char.codePointAt(0)!) ? char : "□").join("");
  }
  private split(text: string): string[] {
    const chars = [...text];
    const half = Math.ceil(chars.length / 2);
    return [chars.slice(0, half).join(""), chars.slice(half).join("")];
  }
}

interface Draft {
  /** 원본의 쪽 번호(0부터)를 복사해 빈 서식 한 장을 더한다. */
  add: (index: number) => Promise<Sheet>;
}

const split = (date: string) => date.split("-").map((part) => String(Number(part))) as [string, string, string];

function filingRange(book: Book) {
  if (book.profile.taxpayer !== "general") return annualRange(book);
  const { start, end } = vatPeriod(book);
  const opened = book.profile.openDate;
  return { start: opened > start && opened <= end ? opened : start, end };
}

/** "2026년 제 2 기 ( 7월 1일 ~ 12월 31일)" */
function periodHeader(sheet: Sheet, book: Book, y: number, xs: number[], size = 9): void {
  const { start, end } = filingRange(book);
  const [a, b] = [split(start), split(end)];
  const values = [String(book.period.year), book.profile.taxpayer === "general" ? String(book.period.half) : "", a[1], a[2], b[1], b[2]];
  values.forEach((value, index) => sheet.text(xs[index]!, y, value, { align: index === 1 ? "center" : "right", size }));
}
const dates = (sheet: Sheet, y: number, xs: number[], date: string, yearSize = 8) =>
  split(date).forEach((value, index) => sheet.text(xs[index]!, y, value, { align: "right", size: index === 0 ? yearSize : 8 }));

async function simplified(book: Book, { add }: Draft, lines: FormLine[], today: string) {
  const p = book.profile, { start, end } = annualRange(book);
  const sheet = await add(0);
  sheet.tick(539, 133);
  dates(sheet, 196, [173, 212, 236], start, 7);
  split(end).slice(1).forEach((v, i) => sheet.text(i ? 295 : 271, 196, v, { align: "right", size: 7 }));
  sheet.text(246, 213, p.name, { width: 94 });
  sheet.text(461, 213, p.owner, { width: 90 });
  sheet.digits([688, 707, 727, 766, 785, 825, 844, 863, 883, 902], 213, p.bizNo);
  sheet.text(247, 237, p.birth);
  sheet.text(558, 246, p.phone, { width: 117 });
  sheet.text(825, 246, p.mobile, { width: 84 });
  sheet.text(246, 262, p.address, { width: 305 });
  sheet.text(682, 262, p.email, { width: 225 });
  const rows: Record<string, number> = { 5: 379, 6: 396, 7: 413, 8: 436, 9: 481, 13: 569, 15: 603, 19: 669, 20: 686, 22: 719, 24: 752, 26: 786, 28: 819, 29: 836 };
  const detail = await add(2);
  detail.digits([235, 258, 278, 314, 334, 370, 390, 410, 430, 450], 171, p.bizNo);
  for (const line of lines) {
    const y = rows[line.no];
    if (y) {
      sheet.money(612, y, line.amount, { width: 122 });
      sheet.money(908, y, line.tax, { width: 103, zero: line.no === "29" });
    } else if (Number(line.no) >= 38) {
      detail.money(909, 244 + (Number(line.no) - 38) * 26.45, line.amount, { width: 147 });
    }
    if (line.no === "13") for (const pos of [903, 953]) sheet.money(908, pos, line.amount, { width: 140 });
  }
  sheet.text(138, 903, p.bizType, { width: 170 });
  sheet.text(316, 903, p.bizItem, { width: 225 });
  sheet.digits([555, 580, 613, 649, 689, 738], 903, p.industryCode);
  const free = lines.find(line => line.no === "37")?.amount;
  if (free) {
    sheet.text(138, 1019, p.bizType, { width: 170 });
    sheet.text(316, 1019, p.bizItem, { width: 225 });
    sheet.digits([555, 580, 613, 649, 689, 738], 1019, p.industryCode);
    for (const y of [1019, 1070]) sheet.money(908, y, free, { width: 140 });
  }
  dates(sheet, 1242, [780, 830, 880], today);
  sheet.text(660, 1260, p.owner, { width: 144 });
  sheet.text(137, 1321, p.taxOffice, { align: "right", width: 66 });
}

async function statusReport(book: Book, { add }: Draft, today: string) {
  const s = exemptStatus(book), p = book.profile;
  const sheet = await add(0);
  const { start, end } = annualRange(book);
  dates(sheet, 233, [264, 306, 365], start);
  dates(sheet, 233, [467, 518, 570], end);
  sheet.text(201, 257, p.name, { width: 257 });
  sheet.text(575, 257, p.bizNo, { width: 170 });
  sheet.text(202, 280, p.owner, { width: 255 });
  sheet.text(269, 302, p.address, { width: 371 });
  sheet.text(714, 302, p.phone, { width: 197 });
  sheet.text(532, 324, p.mobile, { width: 109 });
  sheet.text(742, 324, p.email, { width: 168 });
  sheet.text(138, 409, p.bizType, { width: 153 });
  sheet.text(299, 409, p.bizItem, { width: 165 });
  for (const y of [409, 518]) {
    sheet.money(684, y, s.total, { width: 99, zero: true });
    sheet.money(797, y, s.total, { width: 105, zero: true });
  }
  for (const [x, value, width] of [[297, s.total, 195], [377, s.invoice, 72], [600, s.card, 134], [746, s.cash, 138], [912, s.other, 157]] as const)
    sheet.money(x, 650, value, { width, zero: x === 297 });
  for (const [x, value, width] of [[256, s.proof, 154], [339, s.electronic, 75], [419, s.paper, 72], [577, s.taxElectronic, 70], [669, s.taxPaper, 84], [912, s.slips, 157]] as const)
    sheet.money(x, 799, value, { width });
  dates(sheet, 1008, [790, 838, 885], today);
  sheet.text(612, 1042, p.owner, { width: 192 });
  sheet.text(387, 1227, p.taxOffice, { align: "right", width: 84 });
}

/** 제29호(1)·(2). 갑은 5곳, 을은 한 쪽에 13곳씩이다. */
async function statements(book: Book, sale: boolean, { add }: Draft, today: string) {
  const p = book.profile, { start, end } = annualRange(book);
  const { electronic, paper, unknown = [] } = groupInvoices(book, sale ? "sale" : "purchase", "invoice");
  const sheet = await add(sale ? 0 : 3);
  const year = String(book.period.year);
  const registration = (page: Sheet, y: number, xs: number[]) => {
    const id = p.bizNo.replace(/\D/g, "");
    [id.slice(0, 3), id.slice(3, 5), id.slice(5)].forEach((part, i) => page.text(xs[i]!, y, part, { align: "center" }));
  };
  sheet.text(486, sale ? 174 : 215, year, { align: "right", size: 10 });
  registration(sheet, sale ? 289 : 345, sale ? [350, 430, 510] : [340, 412, 491]);
  sheet.text(sale ? 758 : 727, sale ? 289 : 345, p.name, { width: sale ? 150 : 181, wrap: true });
  sheet.text(284, sale ? 337 : 398, p.owner, { width: 260 });
  sheet.text(sale ? 758 : 727, sale ? 337 : 398, p.address, { width: sale ? 150 : 181, wrap: true });
  dates(sheet, sale ? 384 : 449, sale ? [334, 370, 404] : [322, 356, 391], start);
  dates(sheet, sale ? 384 : 449, sale ? [470, 506, 540] : [449, 483, 518], end);
  if (sale) sheet.text(760, 384, today);
  else dates(sheet, 449, [770, 820, 864], today);
  const fill = (y: number, parties: InvoiceParty[]) => {
    if (!parties.length) return;
    const sum = sumParties(parties);
    sheet.text(sale ? 352 : 347, y, sum.places, { align: "center" });
    sheet.text(sale ? 431 : 417, y, sum.count, { align: "center" });
    sheet.groups(sale ? [466, 550, 638, 729, 820, 913] : [447, 540, 633, 726, 819, 913], y, sum.supply);
  };
  fill(sale ? 555 : 637, [...electronic, ...paper, ...unknown]);
  fill(sale ? 714 : 701, electronic);
  fill(sale ? 861 : 768, paper);
  if (sale) {
    fill(606, electronic.filter(party => party.no.replace(/\D/g, "").length === 10));
    fill(763, paper.filter(party => party.no.replace(/\D/g, "").length === 10));
  }
  sheet.text(848, sale ? 1254 : 1228, "1");
  let page = sheet;
  for (const [i, party] of paper.entries()) {
    const back = i >= 5;
    const offset = (i - 5) % 13;
    if (back && !offset) {
      page = await add(sale ? 2 : 5);
      page.text(482, sale ? 177 : 199, year, { align: "right", size: 10 });
      registration(page, sale ? 224 : 248, sale ? [683, 762, 847] : [680, 752, 844]);
      page.text(846, sale ? 1213 : 1238, 2 + (i - 5) / 13);
    }
    const y = back ? (sale ? 352 + offset * 61.72 : 397 + offset * 60) : (sale ? 1060 + i * 38.8 : 976 + i * 51.2);
    if (back) page.text(142, y, i + 1, { align: "center" });
    page.text(back ? 246 : sale ? 210 : 202, y, party.no, { align: "center", width: 100 });
    page.text(back ? 369 : sale ? 332 : 309, y, party.name, { align: "center", width: back ? 83 : 100, wrap: true });
    page.text(back ? 442 : sale ? 431 : 390, y, party.count, { align: "center" });
    page.groups(back ? [471, 540, 607, 679, 755, 826] : sale ? [466, 536, 606, 676, 747, 820] : [418, 501, 582, 663, 745, 826], y, party.supply);
  }
}

async function vat(book: Book, { add }: Draft): Promise<void> {
  const { profile } = book;
  const { lines, payable, exemptSales } = calculateVat(book);
  const one = await add(0);
  one.tick(537, 63);
  periodHeader(one, book, 181, [194, 246, 298, 333, 381, 415]);
  one.text(236, 206, profile.name, { width: 154, wrap: true });
  one.text(468, 206, profile.owner, { width: 114, wrap: true });
  one.digits([703, 721, 740, 777, 795, 832, 850, 869, 887, 905], 207, profile.bizNo);
  one.text(236, 240, profile.birth.replaceAll("-", ". "));
  one.text(624, 248, profile.phone, { align: "center", width: 74, size: 7 });
  one.text(850, 248, profile.mobile, { align: "center", width: 120, size: 7 });
  one.text(236, 272, profile.address, { width: 345, wrap: true });
  one.text(668, 272, profile.email, { width: 240, wrap: true });
  const rows: Record<string, number> = {
    "1": 348, "3": 388, "4": 408, "5": 431, "9": 519, "10": 539, "12": 579, "15": 639, "16": 659, "17": 679, "18": 699, "20": 761,
  };
  for (const [no, y] of Object.entries(rows)) {
    const total = no === "9" || no === "16" || no === "18";
    one.money(638, y, lines[no]!.supply, { zero: total });
    one.money(907, y, lines[no]!.vat, { zero: total });
  }
  one.money(907, 720, lines.net!.vat, { zero: true });
  one.money(907, 741, lines["19"]!.vat);
  one.money(907, 781, lines["21"]!.vat);
  one.money(907, 841, lines["24"]!.vat);
  one.money(907, 941, lines["29"]!.vat);
  one.money(907, 962, payable, { zero: true });
  one.text(138, 1227, profile.bizType, { width: 54, size: 7, wrap: true });
  one.text(198, 1227, profile.bizItem, { width: 32, size: 7, wrap: true });
  one.digits([296, 309, 323, 337, 351, 364], 1227, profile.industryCode);
  one.money(446, 1227, lines["9"]!.supply, { size: 7.5, width: 72 });
  one.money(446, 1314, lines["9"]!.supply, { size: 7.5, width: 72 });
  one.text(716, 1218, profile.owner, { width: 96, wrap: true });

  const two = await add(1);
  two.digits([234, 257, 277, 312, 333, 369, 388, 408, 428, 448], 167, profile.bizNo);
  const more: Record<string, number> = { "44": 389, "45": 407, "46": 425, "52": 535, "53": 579, "54": 597, "56": 633 };
  for (const [no, y] of Object.entries(more)) {
    two.money(681, y, lines[no]!.supply);
    two.money(908, y, lines[no]!.vat);
  }
  two.money(908, 678, lines["57"]!.vat);
  two.money(908, 699, lines["58"]!.vat);
  two.money(908, 787, lines["63"]!.vat);
  for (const [no, y] of [["65", 849], ["66", 867], ["84", 1197]] as const) {
    if (no !== "84") two.money(681, y, lines[no]!.vat && lines[no]!.supply);
    two.money(908, y, lines[no]!.vat);
  }
  const exempt = exemptInvoices(book);
  if (exemptSales) {
    two.text(259, 1242, profile.bizType, { width: 110, size: 8 });
    two.text(377, 1242, profile.bizItem, { width: 232, size: 8 });
    two.digits([629, 652, 675, 698, 721, 745], 1242, profile.industryCode);
    for (const y of [1242, 1298]) two.money(908, y, exemptSales);
  }
  two.money(908, 1315, exempt.sale);
  two.money(908, 1338, exempt.purchase);
}

async function slips(book: Book, { add }: Draft): Promise<void> {
  const { profile } = book;
  const data = cardSlips(book);
  const sheet = await add(0);
  periodHeader(sheet, book, 204, [347, 416, 486, 533, 603, 650], 10);
  sheet.text(236, 314, profile.name, { width: 315, size: 9 });
  sheet.text(236, 356, profile.owner, { width: 315, size: 9 });
  sheet.text(596, 347, profile.bizNo, { size: 11 });
  const row = (y: number, sum: SlipSum) => {
    if (!sum.count) return;
    sheet.text(440, y, sum.count, { align: "center", size: 9 });
    sheet.money(688, y, sum.supply, { size: 9 });
    sheet.money(907, y, sum.vat, { size: 9 });
  };
  row(493, data.total);
  row(531, data.cash);
  row(609, data.registered);
  row(648, data.other);
  const detail = (target: Sheet, y: number, no: number | null, item: (typeof data.details)[number], xs: number[]) => {
    if (no) target.text(123, y, no, { align: "center" });
    target.text(xs[0]!, y, item.cardNo, { align: "center", width: 205 });
    target.text(xs[1]!, y, item.no, { align: "center" });
    target.text(xs[2]!, y, item.count, { align: "center" });
    target.money(xs[3]!, y, item.supply);
    target.money(907, y, item.vat);
  };
  data.details.slice(0, 15).forEach((item, index) => detail(sheet, 805 + index * 34.8, null, item, [257, 440, 561, 780]));
  for (let from = 15; from < data.details.length; from += 26) {
    const next = await add(1);
    periodHeader(next, book, 210, [347, 416, 486, 533, 603, 650], 10);
    next.text(626, 281, profile.bizNo, { size: 11 });
    data.details.slice(from, from + 26).forEach((item, index) => detail(next, 458 + index * 29.95, from + index + 1, item, [262, 446, 566, 787]));
  }
}

const sumParties = (parties: InvoiceParty[]) => ({
  places: parties.length,
  count: parties.reduce((acc, party) => acc + party.count, 0),
  supply: parties.reduce((acc, party) => acc + party.supply, 0),
  vat: parties.reduce((acc, party) => acc + party.vat, 0),
});

const INVOICE_LAYOUT = {
  sale: {
    header: [350, 418, 488, 535, 605, 652], no: 309, name: 716, owner: 359, address: [586, 380, 328], dates: 431, today: [781, 832, 883],
    rows: { total: 598, eBiz: 642, eSum: 740, pBiz: 788, pSum: 872 }, places: 335, count: 395,
    supply: [423, 472, 521, 571, 620, 673], vat: [673, 719, 768, 818, 867, 918],
    details: { from: 1060, step: 34.75, name: 260, nameWidth: 103, count: 395, supply: [423, 464, 506, 548, 589, 631], vat: [631, 672, 714, 756, 797, 839] },
  },
  purchase: {
    header: [348, 416, 486, 533, 603, 650], no: 304, name: 714, owner: 345, address: [718, 347, 192], dates: 408, today: [779, 830, 881],
    rows: { total: 584, eBiz: 628, eSum: 726, pBiz: 774, pSum: 859 }, places: 333, count: 389,
    supply: [418, 467, 516, 566, 615, 668], vat: [668, 714, 763, 813, 862, 913],
    details: { from: 1068, step: 34.75, name: 260, nameWidth: 98, count: 389, supply: [418, 459, 501, 543, 584, 626], vat: [626, 667, 709, 750, 792, 834] },
  },
} as const;

async function invoices(book: Book, direction: "sale" | "purchase", { add }: Draft, today: string): Promise<void> {
  const { profile } = book;
  const layout = INVOICE_LAYOUT[direction];
  const { electronic, paper, unknown = [] } = groupInvoices(book, direction);
  const sheet = await add(0);
  const { start, end } = filingRange(book);
  periodHeader(sheet, book, 195, [...layout.header], 10);
  sheet.text(268, layout.no, profile.bizNo, { size: 10 });
  sheet.text(layout.name, layout.no, profile.name, { width: 195, size: 9, wrap: true });
  sheet.text(248, layout.owner, profile.owner, { size: 9, width: 315, wrap: true });
  sheet.text(layout.address[0], layout.address[1], profile.address, { width: layout.address[2], size: 8.5, wrap: true });
  dates(sheet, layout.dates, [301, 335, 369], start);
  dates(sheet, layout.dates, [445, 479, 513], end);
  dates(sheet, layout.dates, [...layout.today], today);
  const fill = (y: number, parties: InvoiceParty[]) => {
    const total = sumParties(parties);
    if (!total.places) return;
    sheet.text(layout.places, y, total.places, { align: "center" });
    sheet.text(layout.count, y, total.count, { align: "center" });
    sheet.groups([...layout.supply], y, total.supply);
    sheet.groups([...layout.vat], y, total.vat);
  };
  const { rows, details } = layout;
  fill(rows.total, [...electronic, ...paper, ...unknown]);
  fill(rows.eBiz, electronic);
  fill(rows.eSum, electronic);
  fill(rows.pBiz, paper);
  fill(rows.pSum, paper);
  paper.slice(0, 5).forEach((party, index) => {
    const y = details.from + index * details.step;
    sheet.text(202, y, party.no, { align: "center", width: 104 });
    sheet.text(details.name, y, party.name, { width: details.nameWidth, wrap: true });
    sheet.text(details.count, y, party.count, { align: "center" });
    sheet.groups([...details.supply], y, party.supply);
    sheet.groups([...details.vat], y, party.vat);
  });
  for (let from = 5; from < paper.length; from += 15) {
    const next = await add(1);
    periodHeader(next, book, 210, [347, 416, 486, 533, 603, 650], 10);
    next.text(626, 270, profile.bizNo, { size: 11 });
    next.text(869, 1207, 2 + (from - 5) / 15, { align: "center" });
    const offset = direction === "purchase" ? -5 : 0;
    paper.slice(from, from + 15).forEach((party, index) => {
      const y = 404 + index * 45.4;
      next.text(120, y, from + index + 1, { align: "center" });
      next.text(198, y, party.no, { align: "center", width: 104 });
      next.text(255, y, party.name, { width: 103, wrap: true });
      next.text(387, y, party.count, { align: "center" });
      next.groups([413, 455, 496, 538, 579, 621].map(x => x + offset), y, party.supply);
      next.groups([621, 663, 704, 746, 787, 829].map(x => x + offset), y, party.vat);
    });
  }
}

const yearRange = (book: Book) => {
  const { year } = book.period;
  const opened = book.profile.openDate.startsWith(String(year)) ? book.profile.openDate : `${year}-01-01`;
  return { start: opened, end: `${year}-12-31` };
};

async function ledger(book: Book, { add }: Draft): Promise<void> {
  const { profile } = book;
  const income = calculateIncome(book);
  const data = ledgerLines(book);
  const { start, end } = yearRange(book);
  const head = (sheet: Sheet, xs: { owner: number; phone: number; birth: number; left: number; width: number }, ys: number[]) => {
    sheet.text(xs.owner, ys[1]!, profile.owner, { size: 9, width: 360, wrap: true });
    sheet.text(xs.phone, ys[0]!, profile.phone || profile.mobile, { size: 8, width: 150 });
    sheet.text(xs.birth, ys[1]!, profile.birth.replaceAll("-", ". "), { size: 8 });
    sheet.text(xs.left, ys[2]!, profile.address, { width: xs.width, size: 7, wrap: true });
    sheet.text(xs.left, ys[3]!, [profile.bizType, profile.bizItem].filter(Boolean).join(" / "), { width: xs.width, size: 7, wrap: true });
    sheet.text(xs.left, ys[4]!, profile.industryCode);
    sheet.text(xs.left, ys[5]!, profile.bizNo);
    dates(sheet, ys[6]!, [367, 386, 405], start, 6);
    dates(sheet, ys[7]!, [367, 386, 405], end, 6);
  };
  const one = await add(0);
  one.text(561, 152, `${income.year}년`, { size: 9.5, align: "center" });
  head(one, { owner: 180, phone: 645, birth: 645, left: 348, width: 104 }, [189, 224, 263, 295, 327, 359, 393, 430]);
  one.ring(415, 465, 9);
  const expense = income.expenseTotal;
  for (const [y, value] of [
    [495, income.revenue], [578, income.revenue], [612, data.total], [649, income.entertainOver], [720, expense + income.donationOver],
    [753, income.revenue - expense - income.donationOver], [786, income.donationOver], [851, income.revenue - expense],
  ] as const) one.money(452, y, value, { zero: y !== 649 && y !== 786, width: 104 });
  one.text(500, 985, profile.owner, { size: 9, width: 205, wrap: true });

  const two = await add(1);
  two.text(598, 153, `${income.year}년`, { size: 9.5, align: "center" });
  head(two, { owner: 180, phone: 625, birth: 625, left: 348, width: 93 }, [191, 224, 259, 285, 311, 338, 365, 390]);
  two.ring(411, 416, 9);
  const detail = (y: number, value: number, zero = false) => two.money(441, y, value, { zero, width: 93 });
  detail(442, data.revenue, true);
  detail(495, data.revenue, true);
  detail(547, data.goods);
  detail(597, data.goods);
  const ys = [783, 805, 828, 850, 873, 895, 918, 940, 962, 983, 1005, 1027, 1049, 1071, 1093];
  data.rows.slice(1).forEach((row, index) => detail(ys[index]!, row.amount));
  detail(1122, data.total - data.goods);
  detail(1151, data.total, true);
}

async function income(book: Book, { add }: Draft): Promise<void> {
  const { profile, answers } = book;
  const r = calculateIncome(book);
  const { start, end } = yearRange(book);
  const one = await add(0);
  one.text(262, 104, String(r.year), { align: "right", size: 11 });
  one.text(185, 193, profile.owner, { size: 9, width: 161 });
  one.text(578, 231, profile.phone, { size: 8 });
  one.text(185, 249, profile.mobile, { size: 8 });
  one.text(556, 249, profile.email, { size: 8, width: 230 });
  one.ring(400, 268);
  one.ring(!r.simple ? 418 : r.simple.standard ? 482 : 568, 288);
  one.ring(193, 309);
  const rows: [number, number][] = [
    [440, r.income], [462, r.deductions.total], [484, r.base], [529, r.tax], [551, r.relief?.amount ?? 0], [573, r.credits.total], [595, r.finalTax], [639, r.finalTax], [661, r.penalty],
    [722, r.finalTax + r.penalty], [744, r.prepaid], [766, r.finalTax + r.penalty - r.prepaid], [855, r.finalTax + r.penalty - r.prepaid],
  ];
  for (const [y, value] of rows) one.money(546, y, value, { size: 9, zero: ![551, 661, 744].includes(y) });
  one.text(546, 506, `${Math.round(r.rate * 100)}%`, { size: 9, align: "right" });
  if (r.ruralTax) {
    one.money(789, 484, r.credits.care + r.credits.rent, { size: 9 });
    one.text(789, 506, "20%", { size: 9, align: "right" });
    for (const y of [529, 595, 639, 722, 766, 855]) one.money(789, y, r.ruralTax, { size: 9 });
  }
  one.text(550, 982, profile.owner, { size: 9, width: 140, wrap: true });

  const two = await add(1);
  const cell = (y: number, value: Value) => two.text(349, y, value, { align: "center", width: 126, wrap: true });
  cell(135, "40");
  cell(160, "1");
  two.text(286, 194, profile.address, { width: 126, size: 7, wrap: true });
  two.text(313, 230, "1", { align: "center" });
  cell(256, profile.name);
  cell(284, profile.bizNo);
  cell(312, "2");
  cell(339, !r.simple ? "20" : r.simple.standard ? "31" : "32");
  cell(367, profile.industryCode);
  two.money(411, 395, r.revenue, { zero: true });
  two.money(411, 422, r.expenseTotal, { zero: true });
  two.money(411, 450, r.revenue - r.expenseTotal, { zero: true });
  cell(478, start.replaceAll("-", ". "));
  cell(505, end.replaceAll("-", ". "));

  const three = await add(2);
  three.money(440, 218, 1_500_000);
  if (r.deductions.people > 1) {
    three.text(268, 315, r.deductions.people - 1, { align: "center" });
    three.money(440, 315, (r.deductions.people - 1) * 1_500_000);
  }
  const { extras } = r.deductions;
  for (const [y, n, each] of [[353, extras.elder, 1_000_000], [391, extras.disabled, 2_000_000]] as const) {
    if (!n) continue;
    three.text(268, y, n, { align: "center" });
    three.money(440, y, n * each);
  }
  if (extras.woman) three.money(440, 429, 500_000);
  if (extras.single) three.money(440, 470, 1_000_000);
  three.money(440, 517, r.deductions.basic + r.deductions.extra);
  three.money(802, 218, r.deductions.pension);
  three.money(802, 353, r.deductions.insurance);
  three.money(802, 391, r.deductions.housing);
  three.money(802, 470, r.deductions.insurance + r.deductions.housing);
  ([["제86조의3(소기업·소상공인 공제부금)", r.deductions.yellowUmbrella], ["제126조의2(신용카드 등 사용금액)", r.deductions.card]] as const)
    .filter(([, amount]) => amount).forEach(([label, amount], index) => {
      three.text(52, 894 + index * 36, label);
      three.money(658, 894 + index * 36, amount);
    });
  three.money(658, 1069, r.deductions.yellowUmbrella + r.deductions.card);
  three.money(446, 1112, r.deductions.total, { zero: true });

  const four = await add(3);
  if (r.relief?.amount) {
    four.text(60, 131, r.relief.kind === "startup" ? "조특법 제6조(창업중소기업 등)" : "조특법 제7조(중소기업 특별세액감면)", { width: 300 });
    four.money(581, 131, r.relief.amount);
    four.text(591, 131, profile.bizNo);
    four.money(581, 190, r.relief.amount);
  }
  if (r.credits.wage) four.money(679, 395, r.credits.wage);
  if (r.credits.child) {
    four.text(309, 415, Math.min(answers.children ?? 0, r.deductions.people - 1), { align: "center" });
    four.money(679, 415, r.credits.child);
  }
  if (r.credits.birth) {
    four.text(309, 435, "1", { align: "center" });
    four.money(679, 435, r.credits.birth);
  }
  for (const [y, kind] of [[785, "political"], [845, "hometown"]] as const) {
    four.money(511, y, r.gifted[kind]);
    four.money(679, y, r.credits[kind]);
  }
  if (r.credits.marriage) four.money(679, 908, r.credits.marriage);
  const saving = Math.min(answers.pensionSavings ?? 0, 6_000_000);
  const retirement = Math.min(answers.retirementPension ?? 0, 9_000_000 - saving);
  const savingCredit = Math.min(r.credits.pensionAccount, Math.floor(saving * r.credits.pensionRate));
  four.money(511, 499, saving);
  four.money(679, 499, savingCredit);
  four.money(511, 478, retirement);
  four.money(679, 478, r.credits.pensionAccount - savingCredit);
  four.money(679, 721, r.credits.standard);
  const special: [string, number, number | null, string][] = [["전자신고 세액공제(제104조의8)", r.credits.efile, null, ""],
    ["의료비·교육비 세액공제(제122조의3)", r.credits.care, r.credits.careBase, "15%"],
    ["월세 세액공제(제122조의3)", r.credits.rent, r.credits.rentBase, r.income <= 45_000_000 ? "17%" : "15%"],
    ["연말정산의 보험·의료비·교육비·기부금·월세 공제", r.credits.work, null, ""]];
  special.filter(([, credit]) => credit).forEach(([label, credit, base, rate], index) => {
    const y = 928 + index * 20;
    four.text(60, y, label, { width: 285 });
    four.money(511, y, base ?? 0);
    four.text(556, y, rate, { align: "center" });
    four.money(679, y, credit);
  });
  four.money(679, 988, r.credits.total);
}

async function deduction(book: PersonalBook, { add }: Draft): Promise<void> {
  const r = calculatePersonal(book);
  const { person, answers } = book;
  const items = countedItems(book);
  const sum = (test: (item: (typeof items)[number]) => boolean) => {
    const pick = (hometax: boolean) => items.filter((item) => (item.source === "hometax") === hometax && test(item)).reduce((acc, item) => acc + item.amount, 0);
    return [pick(true), pick(false)] as const;
  };
  const of = (...categories: string[]) => sum((item) => categories.includes(item.category));
  const paid = (pay: string) => sum(item => {
    const line = cardLine(item, r.gross, r.year);
    return line ? line === pay : item.pay === pay && countCardPayment(item, book);
  });
  const all = (...categories: string[]) => of(...categories).reduce((acc, value) => acc + value, 0);
  const one = await add(0);
  one.text(754, 138, String(r.year), { align: "right", size: 6.5 });
  one.text(228, 211, person.name, { size: 9, width: 265 });
  one.text(228, 231, person.company, { size: 9, width: 265 });
  const no = person.companyNo.replace(/^(\d{3})(\d{2})(\d{5})$/, "$1-$2-$3").split("-");
  [700, 763, 830].forEach((x, index) => one.text(x, 231, no[index], { size: 9, align: "center" }));
  if (answers.noHouse) one.tick(305, 251);
  one.tick(298, 291);
  const total = { align: "center", size: 8 } as const;
  one.text(351, 514, r.people, total);
  one.text(397, 514, r.extras.seniors || null, total);
  one.text(397, 546, r.extras.disabled || null, total);
  for (const [x, on] of [[344, r.extras.woman], [366, r.extras.single]] as const) if (on) {
    one.text(x, 546, "1", total);
    one.text(x, 606, "○", total);
  }
  one.text(433, 530, r.credits.marriage ? "1" : null, total);
  one.text(463, 514, answers.newborn ? "1" : null, total);
  one.text(463, 546, answers.olderChildren || null, total);
  one.text(157, 604, "1", total);
  one.text(229, 579, person.name, { align: "center", width: 78, wrap: true });
  if (r.credits.marriage) one.text(433, 579, "○", total);
  const alone = r.people === 1;
  const upper = (x: number, width: number, [hometax, other]: readonly [number, number]) => {
    for (const [y, value] of alone ? [[514, hometax], [546, other], [579, hometax], [604, other]] : [[514, hometax], [546, other]]) one.money(x, y!, value, { width });
  };
  upper(618, 41, of("insurance"));
  upper(665, 41, of("insuranceDisabled"));
  // 한도에 걸리면 간소화 자료부터 채운다.
  const capped = (category: "postnatal" | "glasses", cap: number) => {
    const hometax = Math.min(of(category)[0], cap);
    return [hometax, Math.min(of(category)[1], cap - hometax)] as const;
  };
  const postnatals = capped("postnatal", POSTNATAL_CAP), postnatal = postnatals[0] + postnatals[1];
  // 난임시술비를 뺀 의료비. 뺀 만큼은 간소화 쪽에서 준다.
  const medical = (category: "medicalSelf" | "medicalFamily") => {
    const [hometax, other] = of(category), left = Math.min(hometax + other, r.sums[category] ?? 0);
    return [Math.max(0, left - other), Math.min(other, left)] as const;
  };
  const [familyHometax, familyOther] = medical("medicalFamily");
  upper(707, 37, [familyHometax + postnatals[0], familyOther + postnatals[1]]);
  upper(789, 37, of("infertility"));
  const [selfHometax, selfOther] = medical("medicalSelf");
  const lenses = capped("glasses", 500_000 * r.people), glasses = lenses[0] + lenses[1];
  upper(864, 74, [selfHometax + lenses[0], selfOther + lenses[1]]);
  upper(914, 47, of("medicalRefund"));
  const lower = (x: number, width: number, [hometax, other]: readonly [number, number]) => {
    for (const [y, value] of alone ? [[815, hometax], [833, other], [851, hometax], [870, other]] : [[815, hometax], [833, other]]) one.money(x, y!, value, { width });
  };
  lower(289, 45, of("educationSelf", "educationChild", "educationUniv", "uniform", "educationSpecial"));
  lower(399, 57, paid("card"));
  lower(462, 60, paid("debit"));
  const cash = paid("cash");
  lower(535, 70, [cash[0] + cash[1], 0]);
  lower(619, 80, paid("culture"));
  lower(704, 82, of("market"));
  lower(788, 80, paid("transit"));
  lower(914, 120, of("donation", "political", "hometown"));

  const two = await add(1);
  // 합계만 아는 보험료를 전·현 직장이나 건강·고용보험으로 임의 배분하지 않는다.
  const summary = (y: number, amount: number, deduction: number) => {
    two.money(740, y, amount, { width: 101 });
    two.money(914, y, deduction, { width: 69 });
  };
  summary(257, r.pensionPaid, r.deductions.pension);
  summary(375, r.deductions.health, r.deductions.health);
  if (r.loans.lease) summary(404, all("leaseLoan"), r.loans.lease);
  const loanRow = { old: 446, both: 590, either: 618, plain: 647, short: 675, no: 0 }[answers.mortgage ?? "no"];
  if (r.loans.mortgage && loanRow) summary(loanRow, all("mortgage"), r.loans.mortgage);
  if (r.deductions.loan) two.money(914, 707, r.deductions.loan, { width: 69 });
  two.money(740, 833, all("housingSavings"), { width: 101 });
  summary(855, all("housingSavings"), r.deductions.housing);
  const { usage } = r.card;
  [usage.card, usage.debit, usage.cash, usage.culture, usage.market, usage.transit].forEach((value, index) => two.money(740, 1102 + index * 22.4, value, { width: 101 }));
  summary(1238, r.card.total, r.deductions.card);
  summary(734, all("personalPension"), r.deductions.personalPension);
  summary(1258, all("employeeStock"), r.deductions.employeeStock);
  summary(1299, all("youthFund"), r.deductions.youthFund);

  const three = await add(2);
  const paidAmount = (y: number, value: number) => three.money(635, y, value, { width: 85 });
  const line = (y: number, spent: number, base: number, credit: number) => {
    paidAmount(y, spent);
    three.money(809, y, base, { width: 81 });
    three.money(911, y, credit, { width: 32 });
  };
  const { credits } = r;
  const saving = Math.min(all("pensionSavings"), 6_000_000);
  const retirement = Math.min(all("retirementPension"), 9_000_000 - saving);
  const savingCredit = Math.min(credits.pension, Math.floor(saving * r.pensionRate));
  line(352, all("retirementPension"), retirement, credits.pension - savingCredit);
  line(376, all("pensionSavings"), saving, savingCredit);
  line(424, 0, saving + retirement, credits.pension);
  line(442, all("insurance"), r.bases.insurance, credits.insurance);
  line(461, all("insuranceDisabled"), r.bases.insuranceDisabled, credits.insuranceDisabled);
  line(479, 0, r.bases.insurance + r.bases.insuranceDisabled, credits.insurance + credits.insuranceDisabled);
  paidAmount(501, (r.sums.medicalSelf ?? 0) + glasses);
  paidAmount(527, all("infertility"));
  paidAmount(560, (r.sums.medicalFamily ?? 0) + postnatal);
  paidAmount(577, all("medicalRefund"));
  line(594, 0, r.bases.medical, credits.medical);
  paidAmount(612, all("educationSelf"));
  const child = all("educationChild", "uniform");
  paidAmount((answers.olderChildren ?? 0) > 0 ? 647 : 629, child);
  paidAmount(664, all("educationUniv"));
  paidAmount(682, all("educationSpecial"));
  line(699, 0, r.bases.education, credits.education);
  // 계산된 공제액을 서식 구간 순서로 나눈다. 세금이 부족하면 실제 공제한 금액까지만 쓴다.
  const political = Math.max(0, all("political"));
  const home = Math.max(0, all("hometown"));
  const first = (amount: number, credit: number) => Math.min(credit, Math.floor(Math.min(amount, 100_000) * 100 / 110));
  const politicalFirst = first(political, credits.political);
  line(717, Math.min(political, 100_000), 0, politicalFirst);
  line(734, Math.max(0, political - 100_000), 0, credits.political - politicalFirst);
  const homeFirst = first(home, credits.hometown);
  const middle = Math.min(100_000, Math.max(0, home - 100_000));
  const homeNext = home <= 200_000 ? credits.hometown - homeFirst
    : Math.min(credits.hometown - homeFirst, r.year >= 2026 ? 40_000 : 15_000);
  line(752, Math.min(home, 100_000), 0, homeFirst);
  line(778, middle, 0, homeNext);
  line(802, Math.max(0, home - 200_000), 0, credits.hometown - homeFirst - homeNext);
  line(886, all("donation"), 0, credits.donation);
  three.money(911, 935, credits.political + credits.hometown + credits.donation, { width: 32 });
  paidAmount(1075, all("rent"));
  three.money(908, 1075, credits.rent, { width: 82 });
  three.text(510, 1143, person.name, { size: 10, width: 284 });
  const attachment = async (index: 3 | 4) => {
    const page = await add(index);
    const savings = index === 3;
    const x = savings ? 360 : 274;
    page.text(x, savings ? 157 : 252, person.company, { width: savings ? 218 : 320 });
    page.text(savings ? 754 : 752, savings ? 157 : 252, person.companyNo, { width: 155 });
    page.text(x, savings ? 181 : 290, person.name, { width: savings ? 218 : 320 });
    page.text(x, savings ? 205 : 330, person.address, { width: 345 });
    page.text(780, savings ? 205 : 341, person.mobile, { width: 115 });
    return page;
  };
  if (saving + retirement + all("housingSavings") > 0) {
    three.text(501, 1234, "○", total);
    await attachment(3);
  }
  if (all("rent") > 0) {
    three.text(501, 1262, "○", total);
    const rent = await attachment(4);
    rent.tick(144, 154);
    if (answers.noHouse) rent.tick(556, 222);
  }
}

type Payer = Pick<Pay, "payer" | "payerNo" | "gross" | "cost" | "tax">;
function byPayer(pays: Pay[], settled = false) {
  const groups = new Map<string, Payer>();
  for (const p of pays) {
    const no = p.payerNo?.replace(/\D/g, "");
    const key = no ? "n"+no : p.payer.trim() ? "p"+p.payer.trim() : "i"+p.id;
    const row = groups.get(key) ?? { payer:p.payer, payerNo:p.payerNo, gross:0, cost:0, tax:0 };
    row.gross += p.gross;
    if (p.kind === "other") row.cost = (row.cost ?? 0) + otherCost(p);
    row.tax += settled ? p.settledTax ?? p.tax : p.tax;
    groups.set(key,row);
  }
  return [...groups].sort(([a],[b])=>a.localeCompare(b,"ko",{numeric:true})).map(([,p])=>p);
}

// 합계에서 한 번 계산한 공제액을 급여에 비례해 표시한다. 누적액의 차로 원 단위를 보존한다.
function shares(total: number, weights: number[]) {
  const sum = weights.reduce((a,b)=>a+b,0);
  let used = 0, previous = 0;
  return weights.map(weight => {
    used += weight;
    const next = sum ? Number(BigInt(total)*BigInt(used)/BigInt(sum)) : total;
    const part = next - previous;
    previous = next;
    return part;
  });
}

async function incomeSimple(book: PersonalBook, { add }: Draft): Promise<void> {
  const r = calculatePersonal(book);
  const { person, answers } = book;
  const { credits, deductions, sums } = r;
  const one = await add(0);
  const amount = (y: number, value: number, zero = false) => one.money(921, y, value, { zero });
  one.text(280, 57, String(r.year), { align: "right", size: 12 });
  one.text(265, 131, person.name, { size: 9, width: 350 });
  one.text(265, 152, person.address, { width: 350, size: 8 });
  one.text(765, 173, person.mobile, { size: 8 });
  if (r.freelance) {
    one.ring(208, 191);
    one.ring(474, 191);
  } else if (r.gross || r.other.joined) {
    one.ring(208, 210); // ⑧ 40 비사업자
    one.ring(489, 210); // ⑨ 3 비사업자
  }
  one.ring(703, 190);
  amount(311, r.income, true);
  amount(338, deductions.total, true);
  one.text(156, 401, "0", { align: "center" });
  one.text(195, 401, person.name, { align: "center", width: 38 });
  one.text(253, 401, "1", { align: "center" });
  const head = (y: number, count: number, each: number) => {
    if (!count) return;
    one.text(709, y, count, { align: "center" });
    amount(y, count * each);
  };
  head(401, 1, 1_500_000);
  head(417, answers.spouse ? 1 : 0, 1_500_000);
  head(434, r.people - 1 - (answers.spouse ? 1 : 0), 1_500_000);
  head(450, r.extras.seniors, 1_000_000);
  head(466, r.extras.disabled, 2_000_000);
  head(482, r.extras.woman ? 1 : 0, 500_000);
  head(498, r.extras.single ? 1 : 0, 1_000_000);
  amount(549, deductions.pension);
  amount(607, deductions.personalPension);
  amount(667, deductions.yellowUmbrella);
  amount(684, deductions.youthFund);
  const wageDeductions = deductions.health + deductions.loan + deductions.housing + deductions.card + deductions.employeeStock;
  amount(710, wageDeductions);
  amount(736, deductions.over);
  amount(752, r.base, true);
  one.text(921, 768, `${Math.round(r.rate * 100)}%`, { align: "right" });
  amount(785, r.tax, true);
  amount(817, r.reduction);
  amount(833, credits.total);
  amount(866, credits.marriage);
  if (credits.child) one.text(703, 898, answers.olderChildren, { align: "right" });
  amount(898, credits.child);
  if (credits.birth) one.text(703, 932, "1", { align: "right" });
  amount(932, credits.birth);
  const saving = Math.min(sums.pensionSavings ?? 0, 6_000_000);
  const retirement = Math.min(sums.retirementPension ?? 0, 9_000_000 - saving);
  const savingCredit = Math.min(credits.pension, Math.floor(saving * r.pensionRate));
  one.money(722, 965, retirement, { width: 34 });
  one.money(722, 981, saving, { width: 34 });
  amount(965, credits.pension - savingCredit);
  amount(981, savingCredit);
  one.money(722, 1045, r.bases.donation);
  amount(1045, credits.donation);
  amount(1140, credits.standard);
  const splitTenth = (sum: number, credit: number): [number, number] => {
    const first = Math.min(credit, Math.floor((Math.min(sum, 100_000) * 100) / 110));
    return [first, credit - first];
  };
  const political = splitTenth(sums.political ?? 0, credits.political);
  amount(1188, political[0]);
  amount(1204, political[1]);
  const home = splitTenth(sums.hometown ?? 0, credits.hometown);
  amount(1221, home[0]);
  amount(1237, home[1]);
  const wageCredits = credits.wage + credits.insurance + credits.insuranceDisabled + credits.medical + credits.education + credits.rent;
  amount(1280, wageCredits);
  amount(1306, credits.efile);
  amount(1322, r.finalTax, true);

  const two = await add(1);
  const total = (y: number, value: number, zero = false) => two.money(922, y, value, { zero });
  total(680, r.finalTax, true);
  total(747, r.withheld);
  total(791, r.finalTax - r.withheld, true);
  total(841, r.finalTax - r.withheld, true);
  const rate = FREELANCE_CODES.find((item) => item.code === answers.freelanceCode) ?? FREELANCE_CODES[1]!;
  const pays = yearPays(book);
  const jobs = byPayer(pays.filter(p=>p.kind==="freelance"));
  const three = await add(2);
  const cell = (y: number, value: number) => three.money(918, y, value);
  // 제40호(4) 작성방법 15.가: 51은 국내 원천징수 근로소득, 60은 강연료·원고료 같은 기타소득. 순번은 종류마다 1부터다.
  const paid: { code: string; no: number; name: string; id: string; gross: number; cost: number; tax: number }[] = [];
  const extra = r.other.joined ? r.other : null;
  if (r.gross > 0) {
    const annual = pays.filter(p=>p.kind==="yearly");
    const wages = byPayer(annual.length ? annual : pays.filter(p=>p.kind==="payslip"), !!annual.length);
    const tax = r.withheld - jobs.reduce((sum,p)=>sum+p.tax,0) - (extra?.tax ?? 0);
    // 직접 입력한 연간 합계는 지급처별 실제 금액을 알 수 없다.
    if (!wages.length || (!annual.length && wages.length>1 && (answers.gross != null || answers.withheld != null))) {
      wages.splice(0,wages.length,{ payer:wages.length ? "직접 입력 합계" : person.company,
        payerNo:wages.length ? undefined : person.companyNo, gross:r.gross, tax });
    }
    const gross = shares(r.gross,wages.map(p=>p.gross));
    const taxes = shares(tax,wages.map(p=>p.tax));
    const costs = splitWageDeduction(gross);
    for (const [i,p] of wages.entries()) paid.push({ code:"51", no:i+1, name:p.payer || (wages.length===1 ? person.company : ""),
      id:p.payerNo || (wages.length===1 && (!p.payer || p.payer===person.company) ? person.companyNo : ""), gross:gross[i]!, cost:costs[i]!, tax:taxes[i]! });
  }
  if (extra?.guess) paid.push({ code:"60", no:1, name:"직접 입력 합계", id:"", gross:extra.gross, cost:extra.cost, tax:extra.tax });
  else if (extra) for (const [i,p] of byPayer(otherPays(book)).entries()) paid.push({ code:"60", no:i+1, name:p.payer, id:p.payerNo ?? "", gross:p.gross, cost:p.cost ?? 0, tax:p.tax });
  let sheet = three;
  for (const [i,p] of paid.entries()) {
    if (i && !(i%6)) {
      sheet = await add(2);
      sheet.text(92, 42, extra ? "별지  근로소득·기타소득명세 (계속)" : "별지  근로소득명세 (계속)");
    }
    const y = 193 + (i%6)*20;
    sheet.text(119,y,p.code,{align:"center"});
    sheet.text(176,y,p.no,{align:"center",width:48});
    sheet.text(244,y,p.name,{align:"center",width:78});
    sheet.text(345,y,p.id,{align:"center",width:115});
    sheet.money(530,y,p.gross,{width:121});
    sheet.money(657,y,p.cost,{width:121});
    sheet.money(737,y,p.gross-p.cost,{width:74,zero:true});
    sheet.money(825,y,p.tax,{width:82});
  }
  if (r.gross > 0) {
    cell(338, deductions.health);
    cell(361, deductions.loan);
    cell(383, deductions.housing);
    cell(405, deductions.employeeStock);
    cell(448, deductions.card);
    cell(492, wageDeductions);
    cell(581, r.reduction); // (101) 조특법 제30조 중소기업 취업자 감면
    cell(625, r.reduction);
    cell(670, credits.wage);
    cell(692, r.bases.insurance);
    cell(713, credits.insurance);
    cell(735, r.bases.insuranceDisabled);
    cell(756, credits.insuranceDisabled);
    cell(778, r.bases.medical);
    cell(800, credits.medical);
    cell(822, r.bases.education);
    cell(843, credits.education);
    cell(909, r.bases.rent);
    cell(930, credits.rent);
    cell(952, wageCredits);
  }
  // 제40호서식(4) 77번 두 칸은 일반율·자가율이다. 초과분도 일반율에 별도 행으로 쓴다.
  let cumulative = 0, n = 0, page = two;
  for (const job of jobs) {
    const base = Math.min(job.gross, Math.max(0,40_000_000-cumulative));
    let first = true;
    for (const [amount,percent] of [[base,rate.base],[job.gross-base,rate.over]] as const) {
      if (!amount && (job.gross || !first)) continue;
      if (n && !(n%6)) {
        page = await add(1);
        page.text(92,42,"별지  사업소득명세 (계속)");
      }
      const y = 1156 + n%6*20;
      const cost = simpleExpense(cumulative+amount,rate.code)-simpleExpense(cumulative,rate.code);
      cumulative += amount;
      page.text(103,y,++n,{align:"center",width:30});
      page.text(156,y,job.payer,{align:"center",width:70});
      page.text(251,y,job.payerNo,{align:"center",width:112});
      page.text(345,y,"40",{align:"center"});
      page.text(408,y,rate.code,{align:"center",width:52});
      page.money(504,y,amount,{width:65});
      page.text(529,y,String(percent),{align:"center"});
      page.money(662,y,cost,{width:65,zero:true});
      page.money(747,y,amount-cost,{width:80});
      if (first) {
        page.money(825,y,job.tax,{width:64});
        page.text(876,y,job.payerNo,{align:"center",width:94});
        first = false;
      }
    }
  }
  three.text(722, 1062, person.name, { size: 9, width: 85, wrap: true });
}

const ZOOM: Record<FormId, number> = {
  "vat-simple": 1.7, "exempt-status": 1.7, "exempt-sales": 1.7, "exempt-purchases": 1.7,
  vat: 1.7, "card-slips": 1.7, "sales-invoices": 1.7, "purchase-invoices": 1.7, ledger: 1.5, income: 1.5, deduction: 1.7, "income-simple": 1.7 };

/** 지금 장부로 낼 수 있는 서식을 순서대로 이은 파일 하나 */
export async function renderAllForms(workspace: Workspace): Promise<{ name: string; bytes: Uint8Array } | null> {
  if (!workspace.mode) return null;
  const personal = workspace.mode === "personal";
  const today = todayKst();
  const forms = (personal ? personalForms(workspace.personal, today) : businessForms(workspace.business)).filter(form => !form.estimateOnly);
  if (!forms.length) return null;
  const { year, half } = workspace.business.period;
  const name = `${personal ? `${workspace.personal.year}년` : workspace.business.profile.taxpayer === "general" ? `${year}년 ${half}기` : `${year}년`} 신고서 모두`;
  return renderPages(workspace, forms, name, today);
}

export async function renderForm(id: FormId, workspace: Workspace, today = todayKst()): Promise<{ name: string; bytes: Uint8Array }> {
  const forms = workspace.mode === "personal" ? personalForms(workspace.personal, today) : workspace.mode === "business" ? businessForms(workspace.business) : [];
  const form = forms.find(item => item.id === id && !item.estimateOnly);
  if (!form) {
    throw Object.assign(new Error("현재 장부에 맞는 신고서가 아니에요."), { statusCode: 400 });
  }
  const { year, half } = workspace.business.period;
  const annual = workspace.business.profile.taxpayer !== "general" || id === "ledger" || id === "income";
  const label = workspace.mode === "personal" ? `${workspace.personal.year}년` : annual ? `${year}년` : `${year}년 ${half}기`;
  return renderPages(workspace, [form], id === "income-simple" ? form.title : FORM_FILES[id].name, today, label + " ");
}

// 묶음 안에서는 글꼴과 계산 결과를 공유한다. 완성한 PDF를 다시 열어 복사하지 않는다.
async function renderPages(workspace: Workspace, forms: FormView[], name: string, today: string, prefix = "") {
  const fontBytes = await readFile(path.join(REPO_ROOT, "data/fonts/Pretendard-Regular.ttf"));
  const output = await PDFDocument.create();
  output.registerFontkit(safeFontkit);
  const font = await output.embedFont(fontBytes, { subset: true, features: { calt: false, kern: false, liga: false } });
  output.setTitle(name);
  output.setCreator("TaxFlow");
  const known = new Set(font.getCharacterSet());
  for (const form of forms) await appendForm(workspace, form, today, output, font, known);
  return { name: prefix + name + ".pdf", bytes: await output.save() };
}

async function appendForm(workspace: Workspace, { id, lines }: FormView, today: string, output: PDFDocument, font: PDFFont, known: Set<number>) {
  const source = await PDFDocument.load(await readFile(path.join(REPO_ROOT, "data/forms", FORM_FILES[id].file)));
  const overflow: string[] = [];
  const add = async (index: number): Promise<Sheet> => {
    const [page] = await output.copyPages(source, [index]);
    output.addPage(page);
    // 종합소득세 본문(첫 쪽)만 다른 배율의 그림에서 좌표를 쟀다.
    return new Sheet(page!, font, id === "income" && index === 0 ? 1.4 : ZOOM[id], known, overflow);
  };
  const { business, personal } = workspace;
  const draft: Draft = { add };
  switch (id) {
    case "vat-simple": await simplified(business, draft, lines, today); break;
    case "exempt-status": await statusReport(business, draft, today); break;
    case "exempt-sales": case "exempt-purchases": await statements(business, id === "exempt-sales", draft, today); break;
    case "vat": await vat(business, draft); break;
    case "card-slips": await slips(business, draft); break;
    case "sales-invoices": await invoices(business, "sale", draft, today); break;
    case "purchase-invoices": await invoices(business, "purchase", draft, today); break;
    case "ledger": await ledger(business, draft); break;
    case "income": await income(business, draft); break;
    case "deduction": await deduction(personal, draft); break;
    case "income-simple": await incomeSimple(personal, draft); break;
  }
  if (overflow.length) {
    let page = output.addPage();
    let y = 790;
    page.drawText("서식에 다 들어가지 않은 값", { x: 40, y, font, size: 13 });
    for (const [index, text] of overflow.entries()) {
      const chars = [...`[${index + 1}] ${text}`];
      for (let start = 0; start < chars.length; start += 45) {
        if (y < 65) { page = output.addPage(); y = 790; }
        y -= start ? 15 : 24;
        page.drawText(chars.slice(start, start + 45).join(""), { x: 40, y, font, size: 10, color: INK });
      }
    }
  }
}
