import { execFileSync } from "node:child_process";
import path from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { beforeAll, expect, it } from "vitest";
import { businessFilings, businessForms, calculateVat, createBook, createPersonalBook, type Entry } from "../index";
import { efileBlock, efileInput } from "../../../../services/api/src/efile";
import { renderForm } from "../../../../services/api/src/forms-pdf";
import type { Workspace } from "../../../../services/api/src/store";

const seed = 0x26_12_31;
const size = 240;
const settings = { hometaxId: "synthetic", ownerIdNo: "0".repeat(13),
  premises: { owned: true, tables: 3, chairs: 8, employees: 1 } };

function ledgers() {
  let value = seed;
  const random = (limit: number) => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return Math.floor(value / 2 ** 32 * limit);
  };
  const sectors = [["525101", "소매업"], ["222102", "제조업"], ["551002", "숙박업"], ["452106", "건설업"], ["552101", "음식점"]];
  return Array.from({ length: size }, (_, i) => {
    const simple = i % 2 === 1;
    const first = !simple && i % 4 === 0;
    const date = first ? "2026-05-03" : "2026-11-03";
    const today = first ? "2026-07-20" : "2027-01-20";
    const b = createBook(date);
    const [industryCode, bizType] = sectors[Math.floor(i / 2) % sectors.length]!;
    Object.assign(b.profile, { name: "합성가게", owner: "예시", address: "합성시", phone: "0000000000", bizNo: "1234567891",
      industryCode, bizType, bizItem: bizType, taxpayer: simple ? "simplified" : "general",
      openDate: i % 7 === 0 ? "2026-02-08" : "2024-01-01" });
    b.period = { year: 2026, half: first ? 1 : 2 };
    Object.assign(b.answers, { selfFiling: random(4) !== 0, consumerFacing: random(3) !== 0,
      vatPrepaid: i < 4 ? 0 : random(2) ? random(200_000) : 0 });
    const add = (direction: Entry["direction"], evidence: Entry["evidence"], total: number, account: Entry["account"], when = date) => {
      const vat = Math.round(total / 11);
      b.entries.push({ id: String(b.entries.length), docIds: [], date: when, direction, evidence, use: "business",
        account, total, vat, supply: total - vat, reason: "", merchant: "합성상점", merchantNo: "9999999997",
        registered: evidence === "card", electronic: evidence === "tax_invoice" ? !!random(2) : undefined });
    };
    if (i >= 2) {
      const target = [47_999_999, 48_000_000, 48_000_001][Math.floor(i / 2) - 1] ?? 1_000_000 + random(95_000_000);
      // 영수증 금액은 11로 나누어떨어지지 않는다. 신고서 세액과 전표 세액의 합계가 몇 원씩 달라도 파일을 만든다.
      const card = 1 + random(Math.floor(target / 2));
      const cash = 1 + random(Math.floor(target / 3));
      add("sale", "card", card, "sales", simple ? "2026-05-03" : date);
      add("sale", "cash_receipt", cash, "sales");
      add("sale", "etc", target - card - cash, "sales");
      if (!simple && random(2)) add("sale", "tax_invoice", 11 * (1 + random(500_000)), "sales");
      for (const evidence of ["tax_invoice", "card", "cash_receipt"] as const) {
        add("purchase", evidence, 11 * (1 + random(700_000)), "goods");
      }
      if (!simple && random(2)) add("purchase", "tax_invoice", 11 * (1 + random(3_000_000)), "asset");
      if (!simple && random(2)) add("purchase", "tax_invoice", 110_000, "entertain");
      // 음식점·제조업의 면세 재료. 계산서와 부가세 0원짜리 카드를 섞고 한도를 넘는 장부도 만든다.
      if (!simple && ["음식점", "제조업"].includes(bizType)) for (const evidence of ["invoice", "card"] as const) {
        add("purchase", evidence, 1 + random(i % 3 ? 9_000_000 : 60_000_000), "goods");
        const food = b.entries.at(-1)!;
        Object.assign(food, { supply: food.total, vat: 0, ...(evidence === "invoice" && { electronic: true }) });
      }
    }
    const state: Workspace = { version: 2, mode: "business", business: b, personal: createPersonalBook(date) };
    return { state, simple, today };
  });
}

type Fields = Record<string, number | string>;
type Row = { record: string; fields: Fields };

// 건마다 파이썬을 시작하지 않는다. 실제 직렬화한 파일을 다시 해석해 얻은 값만 반환한다.
function decode(books: ReturnType<typeof ledgers>) {
  const inputs = books.map(({ state, today }, index) => {
    expect(efileBlock(state.business, today), "case " + index).toBeNull();
    return efileInput(state.business, settings, today).input;
  });
  return JSON.parse(execFileSync("python3", ["-I", "-B", "-c", `
import sys, json
sys.path.insert(0, sys.argv[1])
import krvat
output = []
for i, item in enumerate(json.load(sys.stdin)):
    result = krvat.build(item)
    raw = result["bytes"]
    parsed = krvat.parse(raw)
    errors = krvat.errors(result["issues"] + parsed["issues"])
    if errors: raise ValueError(i, [e["code"] for e in errors])
    if raw != krvat.encode(parsed["records"]): raise ValueError(i, "round trip")
    output.append([row for row in parsed["records"] if row["record"] in ("I103200.17", "I106000.17", "VAT.14")])
print(json.dumps(output, ensure_ascii=False, default=str))
`, path.resolve(__dirname, "../../../../vendor/krvat")], { input: JSON.stringify(inputs), encoding: "utf8", timeout: 15_000,
    maxBuffer: 8 * 1024 * 1024 })) as Row[][];
}

async function pdfCells(data: Uint8Array) {
  const task = getDocument({ data, verbosity: 0 });
  try {
    const page = await (await task.promise).getPage(1);
    const text = (await page.getTextContent()).items.filter(t => "str" in t).filter(t => t.str.trim());
    const cells = text.filter(t => t.fontName === text.at(-1)?.fontName).map(t => ({
      right: (t.transform[4] + t.width) * 1.7,
      y: (page.view[3]! - t.transform[5] - t.height * 0.35) * 1.7,
      value: t.str.replace(/[, ]/g, ""),
    }));
    return (right: number, y: number) => cells.filter(c => Math.abs(c.y - y) < 4 && Math.abs(c.right - right) < 4)
      .map(c => c.value).join("");
  } finally { await task.destroy(); }
}

// 같은 240개를 한 번만 생성·직렬화한다. PDF 검사만 나눠 느린 환경에서 한 번의
// 60초 제한으로 전체 검사가 소실되지 않게 하고, 실패한 장부 범위를 보고한다.
let books: ReturnType<typeof ledgers>, files: Row[][];
beforeAll(() => {
  books = ledgers(); files = decode(books);
  expect(files).toHaveLength(size);
  const deemed = books.map(({ state }) => calculateVat(state.business).deemed).filter(d => d !== null);
  expect(deemed.length).toBeGreaterThan(20);
  expect(deemed.some(d => d.amount > d.limit) && deemed.some(d => d.amount < d.limit)).toBe(true);
}, 60_000);

const batch = 30;
const batches = Array.from({length:Math.ceil(size / batch)}, (_,i) => ({start:i * batch, end:Math.min((i+1) * batch,size)}));
it.each(batches)("합성 장부 [$start,$end) · 홈, 표, PDF와 101·102 원 단위 대조", async ({start,end}) => {
  for (let index=start; index<end; index++) {
    const { state, today, simple } = books[index]!;
    const id = simple ? "vat-simple" : "vat";
    const form = businessForms(state.business).find(f => f.id === id)!;
    const home = businessFilings(state.business).find(f => f.id === id)!;
    const pdf = await pdfCells((await renderForm(id, state, today)).bytes);
    const rows = files[index]!;
    const main = rows.find(r => r.record === (simple ? "I106000.17" : "I103200.17"))!.fields;
    const label = "seed " + seed + " case " + index + " " + id;
    const credit = (code: string) => Number(rows.find(r => r.fields["공제감면코드"] === code)?.fields["공제감면세액"] ?? 0);
    const compare = (no: string, y: number, tax: string | number, amount?: string) => {
      const line = form.lines.find(l => l.no === no);
      const final = no === "30" || no === "29";
      const printed = pdf(simple ? 908 : 907, y);
      const screen = line?.tax ?? 0;
      const file = typeof tax === "string" ? Number(main[tax]) : tax;
      if (final) {
        expect(printed, label).not.toBe("");
        expect(home.amount, label).toBe(screen);
        expect(form.result?.amount, label).toBe(Math.abs(screen));
      }
      expect([Number(printed), file], label + " (" + no + ") 세액").toEqual([screen, screen]);
      if (amount) {
        const supply = line?.amount ?? 0;
        expect([Number(pdf(simple ? 612 : 638, y)), Number(main[amount])], label + " (" + no + ") 금액").toEqual([supply, supply]);
      }
    };
    if (simple) {
      compare("13", 569, "산출세액", "과세표준금액");
      compare("15", 603, "매입세금계산서등공제세액_21.7.1.이후", "매입세금계산서등공제금액_21.7.1.이후");
      compare("19", 669, credit("310"));
      compare("22", 719, credit("421"));
      compare("24", 752, "공제세액");
      compare("26", 786, "예정부과(신고)세액");
      compare("29", 836, "실차감납부할세액");
    } else {
      compare("1", 348, "매출과세세금계산서발급세액", "매출과세세금계산서발급금액");
      compare("3", 388, "매출과세카드현금발행세액", "매출과세카드현금발행금액");
      compare("4", 408, "매출과세기타세액", "매출과세기타금액");
      compare("9", 519, "산출세액", "과세표준금액");
      compare("10", 539, "매입세금계산서수취일반세액", "매입세금계산서수취일반금액");
      compare("12", 579, "매입세금계산서수취고정자산세액", "매입세금계산서수취고정자산금액");
      compare("15", 639, "매입기타공제매입세액", "매입기타공제매입금액");
      compare("16", 659, "매입세액합계세액", "매입세액합계금액");
      compare("17", 679, "공제받지못할매입합계세액", "공제받지못할매입합계금액");
      compare("18", 699, "차감합계세액", "차감합계금액");
      compare("다", 720, "납부(환급)세액");
      compare("19", 741, "그밖의경감공제세액");
      expect(main["그밖의경감공제세액"], label).toBe(main["그밖의경감공제명세합계세액"]);
      compare("20", 761, credit("410"));
      compare("21", 781, "경감공제합계세액");
      compare("24", 841, "예정고지세액");
      compare("30", 962, "차감납부할세액");
    }
  }
}, 60_000);
