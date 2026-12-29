import ExcelJS from "exceljs";

export interface CardStatementRow {
  date: string;
  merchant: string;
  supplyAmount: number;
  vatAmount: number;
  totalAmount: number;
}

export interface ParsedCardStatement {
  rows: CardStatementRow[];
  supplyTotal: number;
  vatTotal: number;
  totalAmount: number;
  rowCount: number;
}

export class CardStatementParseError extends Error {}

const HEADER_ALIASES = {
  date: ["거래일자", "거래일", "승인일자", "이용일자", "매출일자", "날짜", "일자"],
  merchant: ["가맹점명", "가맹점", "상호", "거래처", "이용가맹점"],
  supply: ["공급가액", "과세공급가액", "공급가"],
  vat: ["세액", "부가가치세", "부가세", "vat"],
  total: ["합계", "승인금액", "매출금액", "결제금액", "금액"],
} as const;

type HeaderKey = keyof typeof HEADER_ALIASES;

function normalizeHeader(value: unknown): string {
  return String(value ?? "")
    .replace(/\uFEFF/g, "")
    .replace(/[\s_()[\]:]/g, "")
    .replace(/[·ㆍ]/g, "")
    .toLowerCase();
}

function findHeader(
  rows: string[][],
): { rowIndex: number; columns: Partial<Record<HeaderKey, number>> } | null {
  const normalizedAliases = Object.fromEntries(
    Object.entries(HEADER_ALIASES).map(([key, aliases]) => [
      key,
      aliases.map(normalizeHeader),
    ]),
  ) as Record<HeaderKey, string[]>;

  for (let rowIndex = 0; rowIndex < Math.min(rows.length, 20); rowIndex += 1) {
    const normalized = (rows[rowIndex] ?? []).map(normalizeHeader);
    const columns: Partial<Record<HeaderKey, number>> = {};
    for (const key of Object.keys(HEADER_ALIASES) as HeaderKey[]) {
      const index = normalized.findIndex((header) =>
        normalizedAliases[key].includes(header),
      );
      if (index >= 0) columns[key] = index;
    }
    if (
      columns.supply !== undefined &&
      columns.vat !== undefined &&
      (columns.date !== undefined || columns.merchant !== undefined)
    ) {
      return { rowIndex, columns };
    }
  }
  return null;
}

function parseDelimited(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "");
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = firstLine.includes("\t")
    ? "\t"
    : firstLine.split(";").length > firstLine.split(",").length
      ? ";"
      : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let index = 0; index < clean.length; index += 1) {
    const char = clean[index]!;
    if (quoted) {
      if (char === '"') {
        if (clean[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === delimiter) {
      row.push(field.trim());
      field = "";
    } else if (char === "\n") {
      row.push(field.trim());
      field = "";
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
    } else if (char !== "\r") {
      field += char;
    }
  }
  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) rows.push(row);
  return rows;
}

function cellToString(value: unknown): string {
  if (value == null) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    const object = value as {
      text?: string;
      result?: unknown;
      richText?: Array<{ text: string }>;
    };
    if (typeof object.text === "string") return object.text;
    if (object.result !== undefined) return cellToString(object.result);
    if (Array.isArray(object.richText)) {
      return object.richText.map((item) => item.text).join("");
    }
  }
  return String(value);
}

async function readTable(
  buffer: Buffer,
  fileName: string,
): Promise<string[][]> {
  const extension = fileName.toLowerCase().split(".").pop();
  if (extension === "csv") {
    return parseDelimited(buffer.toString("utf8"));
  }
  if (extension === "xlsx") {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    const worksheet = workbook.worksheets[0];
    if (!worksheet) throw new CardStatementParseError("시트가 없는 파일입니다.");
    const rows: string[][] = [];
    worksheet.eachRow({ includeEmpty: false }, (row) => {
      const values = Array.isArray(row.values) ? row.values.slice(1) : [];
      rows.push(values.map(cellToString));
    });
    return rows;
  }
  throw new CardStatementParseError(
    "카드매출 명세는 .csv 또는 .xlsx 파일로 올려주세요.",
  );
}

export function parseWon(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.round(value);
  }
  const text = String(value ?? "").trim();
  if (!text) return Number.NaN;
  const negative = text.startsWith("-") || text.startsWith("(");
  const digits = text.replace(/[^\d]/g, "");
  if (!digits) return Number.NaN;
  return negative ? -Number(digits) : Number(digits);
}

function normalizeDate(value: string): string | null {
  const trimmed = value.trim();
  let match = trimmed.match(/^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})/);
  if (match) {
    return `${match[1]}-${match[2]!.padStart(2, "0")}-${match[3]!.padStart(2, "0")}`;
  }
  match = trimmed.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (match) return `${match[1]}-${match[2]}-${match[3]}`;
  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) return new Date(parsed).toISOString().slice(0, 10);
  return null;
}

export async function parseCardStatement(
  buffer: Buffer,
  fileName: string,
): Promise<ParsedCardStatement> {
  let rows: string[][];
  try {
    rows = await readTable(buffer, fileName);
  } catch (error) {
    if (error instanceof CardStatementParseError) throw error;
    throw new CardStatementParseError(
      "파일을 읽지 못했습니다. 손상되지 않은 CSV/XLSX인지 확인해 주세요.",
    );
  }
  const header = findHeader(rows);
  if (!header) {
    throw new CardStatementParseError(
      "헤더에서 ‘공급가액’, ‘세액’ 열을 찾지 못했습니다. 첫 행에 열 이름을 넣어 주세요.",
    );
  }
  const { columns, rowIndex } = header;
  const parsed: CardStatementRow[] = [];

  for (const row of rows.slice(rowIndex + 1)) {
    if (!row || row.every((cell) => !cell.trim())) continue;
    const supply = parseWon(row[columns.supply!]);
    const vat = parseWon(row[columns.vat!]);
    if (!Number.isFinite(supply) || !Number.isFinite(vat)) continue;
    if (supply < 0 || vat < 0) {
      throw new CardStatementParseError(
        "음수 금액은 카드매출 명세로 처리할 수 없습니다.",
      );
    }
    const rawDate =
      columns.date !== undefined ? row[columns.date] ?? "" : "";
    const date = normalizeDate(rawDate);
    if (!date) continue;
    const merchant =
      (columns.merchant !== undefined ? row[columns.merchant] : "") ||
      "카드매출";
    const total =
      columns.total !== undefined
        ? parseWon(row[columns.total])
        : supply + vat;
    parsed.push({
      date,
      merchant,
      supplyAmount: supply,
      vatAmount: vat,
      totalAmount: Number.isFinite(total) ? total : supply + vat,
    });
    if (parsed.length >= 20_000) break;
  }

  if (parsed.length === 0) {
    throw new CardStatementParseError(
      "유효한 카드매출 행을 찾지 못했습니다. 거래일자·공급가액·세액을 확인해 주세요.",
    );
  }

  const supplyTotal = parsed.reduce((sum, row) => sum + row.supplyAmount, 0);
  const vatTotal = parsed.reduce((sum, row) => sum + row.vatAmount, 0);
  return {
    rows: parsed,
    supplyTotal,
    vatTotal,
    totalAmount: supplyTotal + vatTotal,
    rowCount: parsed.length,
  };
}

export const SAMPLE_CARD_STATEMENT_CSV = [
  "거래일자,가맹점명,공급가액,세액,합계",
  "2026-10-05,가상 카드매출 A,5000000,500000,5500000",
  "2026-12-11,가상 카드매출 B,3000000,300000,3300000",
  "",
].join("\n");

export function parseSampleCardStatement(): ParsedCardStatement {
  const rows: CardStatementRow[] = [
    {
      date: "2026-10-05",
      merchant: "카드매출",
      supplyAmount: 5_000_000,
      vatAmount: 500_000,
      totalAmount: 5_500_000,
    },
    {
      date: "2026-12-11",
      merchant: "카드매출",
      supplyAmount: 3_000_000,
      vatAmount: 300_000,
      totalAmount: 3_300_000,
    },
  ];
  return {
    rows,
    supplyTotal: 8_000_000,
    vatTotal: 800_000,
    totalAmount: 8_800_000,
    rowCount: rows.length,
  };
}
