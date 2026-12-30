import { afterAll, beforeAll, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { SALES_INCLUDED, calculateVat, createDemoBook, simpleVat, type Book, type Entry } from "@taxflow/tax-core";

// 모두 지어낸 값이다.
let efile: typeof import("../../../../services/api/src/efile");
let dir: string;
const today = "2027-01-20";

function demo(change: (book: Book) => void = () => undefined): Book {
  const book = createDemoBook("2026-12-30");
  Object.assign(book.profile, { bizNo: "120-81-47521", industryCode: "552101", phone: "042-000-0000" });
  Object.assign(book.answers, { consumerFacing: true, vatPrepaid: 0 });
  for (const entry of book.entries) {
    if (entry.use === "ask") entry.use = "business";
    if (entry.evidence === "card" && entry.direction === "purchase") entry.registered = true;
  }
  change(book);
  return book;
}
let id = 0;
const buy = (book: Book, over: Partial<Entry>) => {
  const like = book.entries.find(entry => entry.direction === "purchase" && entry.use === "business")!;
  book.entries.push({ ...like, id: `x${id++}`, date: "2026-10-05", supply: 100_000, vat: 10_000, total: 110_000, account: "supplies",
    evidence: "tax_invoice", electronic: true, merchant: "합성상사", merchantNo: "1208147521", cardNo: undefined, registered: undefined, vatBlocked: undefined, check: undefined, ...over });
};
const build = (book: Book) => efile.buildEfile(book, today);
/** 만든 파일을 국세청 규격대로 다시 읽는다. */
const read = (file: string): { record: string; fields: Record<string, unknown> }[] => JSON.parse(execFileSync("python3", ["-I", "-B", "-c", `
import sys, json; sys.path.insert(0, sys.argv[1]); import krvat
print(json.dumps(krvat.parse(open(sys.argv[2], "rb").read())["records"], default=str))`, path.resolve(__dirname, "../../../../vendor/krvat"), file], { encoding: "utf8" }));

beforeAll(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), "taxflow-efile-"));
  process.env.TAXFLOW_DATA_DIR = dir;
  efile = await import("../../../../services/api/src/efile");
  await efile.saveEfileSettings({ ownerIdNo: "900101-1234567", hometaxId: "demo1234", premises: { owned: false, tables: 8, chairs: 24, employees: 1 } });
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it("신고 파일의 칸이 TaxFlow 계산과 같고, 같은 날 다시 만들면 바꾼다", async () => {
  const book = demo(), vat = calculateVat(book);
  const made = await build(book);
  expect(made).toMatchObject({ filename: "120814752120270120.101", payable: vat.payable });
  const main = read(made.path).find(row => row.record === "I103200.17")!.fields;
  expect(Number(main["차감납부할세액"])).toBe(vat.payable);
  expect(Number(main["과세표준금액"])).toBe(vat.lines["9"]!.supply);
  expect(statSync(made.path).mode & 0o777).toBe(0o600);
  const more = await build(demo(next => buy(next, {})));
  expect(more.path).toBe(made.path);
  expect(more.payable).toBe(vat.payable - 10_000);
  expect(readdirSync(path.dirname(made.path))).toEqual([made.filename]);
  expect(existsSync(path.resolve(__dirname, "../../../../vendor/krvat/krvat/__pycache__"))).toBe(false);
});

it("등록하지 않은 카드, 종이·면세 계산서, 불공제와 장비를 사실대로 적는다", async () => {
  const book = demo(next => {
    next.answers.vehicle = "passenger";
    buy(next, { evidence: "card", electronic: undefined, cardNo: "9410-1234-5678-9012", merchant: "합성문구" });
    buy(next, { electronic: false, merchant: "가나다라마바사아자차카타파하거너더러" });
    buy(next, { evidence: "invoice", vat: 0, total: 100_000 });
    buy(next, { account: "entertain" });
    buy(next, { account: "vehicle" });
    buy(next, { account: "asset", supply: 3_000_000, vat: 300_000, total: 3_300_000 });
  });
  const vat = calculateVat(book), text = readFileSync((await build(book)).path).toString("latin1");
  expect(vat.lines["17"]!.vat).toBe(20_000);
  // 카드번호가 그대로 남는다. 등록 카드 합계에 섞으면 나오지 않는다.
  expect(text).toContain("9410123456789012");
});

it("사실대로 적을 수 없는 자료는 이유를 말하고 멈춘다", async () => {
  const stops: [RegExp, (book: Book) => void][] = [
    [/카드번호나 가맹점.*합성문구/, book => buy(book, { evidence: "card", cardNo: "9410-****-****-9012", merchant: "합성문구" })],
    [/거래처 사업자등록번호.*합성종이/, book => buy(book, { electronic: false, merchant: "합성종이", merchantNo: undefined })],
    [/까닭을 정하지 못한.*합성의문/, book => buy(book, { vatBlocked: "공제 대상이 아니에요.", merchant: "합성의문" })],
    [/먼저 채워 주세요: .*업종코드/, book => { book.profile.industryCode = ""; }],
  ];
  for (const [message, change] of stops) await expect(build(demo(change))).rejects.toThrow(message);
  await expect(efile.buildEfile(demo(), "2026-12-30")).rejects.toThrow("1월 1일부터 만들 수 있어요");
  await expect(efile.buildEfile(demo(), "2027-02-10")).rejects.toThrow("신고 기한");
  await expect(build(demo(book => { book.profile.taxpayer = "exempt"; }))).rejects.toThrow("면세사업자");
});

it("간이과세자는 1년치 .102를 만든다", async () => {
  const book = demo(next => {
    next.profile.taxpayer = "simplified";
    next.profile.openDate = "2024-03-02";
    next.answers.consumerFacing = true;
    next.entries = next.entries.filter(entry => entry.evidence !== "tax_invoice" && entry.evidence !== "invoice" && entry.date >= "2026-01-01");
  });
  const made = await build(book);
  expect(made.filename).toBe("120814752120270120.102");
  expect(made.payable).toBe(simpleVat(book).payable);
});

it("연중 개업한 간이과세자의 과세기간은 개업일부터다", async () => {
  const book = demo(next => {
    next.profile.taxpayer = "simplified";
    next.profile.openDate = "2026-05-03";
    next.entries = next.entries.filter(e => e.date >= next.profile.openDate && !e.evidence.includes("invoice"));
  });
  const head = read((await build(book)).path)[0]!.fields;
  expect(head["과세기간시작일자"]).toBe("20260503");
  expect(head["과세기간종료일자"]).toBe("20261231");
});

it("이미 합친 매출은 한 번만 신고하고 미확인 거래는 막는다", async () => {
  const book = demo();
  book.answers.selfFiling = false;
  book.answers.consumerFacing = false;
  const sale: Entry = { ...book.entries.find(e => e.direction === "sale")!, date: "2026-10-05",
    evidence: "card", supply: 100_000, vat: 10_000, total: 110_000 };
  book.entries = [sale, { ...sale, id: "copy", check: SALES_INCLUDED }];
  const main = read((await build(book)).path)[1]!.fields;
  expect(Number(main["매출과세카드현금발행금액"])).toBe(100_000);
  expect(Number(main["차감납부할세액"])).toBe(10_000);
  book.entries[1]!.check = "겹침 확인";
  await expect(build(book)).rejects.toThrow(/확인/);
});

it.each(["general", "simplified"] as const)("%s 무실적도 주업종 01 한 줄, 전자신고 공제 없음", async taxpayer => {
  const book = demo(next => { next.profile.taxpayer = taxpayer; next.entries = []; });
  const rows = read((await build(book)).path);
  const income = rows.filter(r => r.record === "VAT.15");
  expect(income).toHaveLength(1);
  expect(income[0]!.fields).toMatchObject({ 수입금액종류구분코드: "01", 업종코드: "552101" });
  expect(Number(income[0]!.fields["수입금액"])).toBe(0);
  expect(rows.some(r => r.record === "VAT.14" || r.record === "I104400.14")).toBe(false);
  expect((await efile.efileView(book)).askPremises).toBe(false);
});

function foodSales(total: number) {
  return demo(book => {
    Object.assign(book.profile, { taxpayer: "simplified", openDate: "2024-01-01", bizType: "음식점", bizItem: "한식점" });
    book.entries = [{ ...book.entries.find(e => e.direction === "sale")!, date: "2026-11-01",
      evidence: "card", supply: total / 11 * 10, vat: total / 11, total }];
  });
}

it("간이 음식점 납부면제 · 재고납부세액이 없으면 310 공제를 쓰지 않는다", async () => {
  const result = await build(foodSales(11_000_000));
  const rows = read(result.path);
  expect(result.payable).toBe(0);
  expect(Number(rows[1]!.fields["산출세액"])).toBe(165_000);
  expect(Number(rows[1]!.fields["공제세액"])).toBe(143_000);
  expect(rows.some(r => r.fields["공제감면코드"] === "310")).toBe(false);
  expect(rows.some(r => r.record === "I104400.14")).toBe(true);
});

it("번호 띄어쓰기·하이픈이 달라도 같은 거래처와 카드별 한 줄로 합친다", async () => {
  const book = demo();
  book.entries = book.entries.filter(e => e.direction === "purchase" && e.use === "business").slice(0, 1);
  for (const [merchantNo, cardNo] of [["1208147521", "0000000000000000"], ["120-81-47521", "0000 0000 0000 0000"]]) {
    buy(book, { merchantNo, electronic: false });
    buy(book, { merchantNo, electronic: true });
    buy(book, { merchantNo, evidence: "card", cardNo });
  }
  book.entries.shift();
  const rows = read((await build(book)).path);
  const fields = (id: string) => rows.filter(r => r.record === id).map(r => r.fields);
  for (const id of ["TI.4", "TI.6"]) {
    const [sum] = fields(id);
    expect(Number(sum!["합계분_거래처수"])).toBe(1);
    expect(Number(sum!["합계분_세금계산서매수"])).toBe(2);
    expect(Number(sum!["합계분_공급가액"])).toBe(200_000);
  }
  expect(fields("TI.2")).toHaveLength(1);
  expect(fields("CARD.DL")).toHaveLength(1);
  expect(Number(fields("CARD.TL")[0]!["총거래건수"])).toBe(2);
  expect(Number(fields("CARD.DL")[0]!["세액"])).toBe(20_000);
});

it("머리와 업종 명세는 짧은 부속 서식 때문에 잘리지 않는다", async () => {
  const book = demo();
  const name = "가나다라마바사아자차카타파하가";
  Object.assign(book.profile, { name: name + "초과", owner: "가나다라마바사아", bizType: "가".repeat(15), bizItem: "나".repeat(25) });
  buy(book, {});
  const rows = read((await build(book)).path);
  expect(rows[0]!.fields).toMatchObject({ "상호(법인명)": name, "성명(대표자명)": book.profile.owner, 업태명: book.profile.bizType, 종목명: book.profile.bizItem });
  expect(rows.find(r => r.record === "VAT.15")!.fields).toMatchObject({ 업태명: book.profile.bizType, 종목명: book.profile.bizItem });
  expect(rows.find(r => r.record === "TI.7")!.fields["보고자성명"]).toBe("가나다라마바사");
  book.profile.name = "합성🌱";
  await expect(build(book)).rejects.toThrow(/KSC-5601/);
});

it("긴 이름은 글자를 깨지 않고 칸 크기에 맞춘다", () => {
  expect(efile.fit("가나다라마바사 아자", 15)).toBe("가나다라마바사");
  expect(efile.fit("  A 가 나 ", 6)).toBe("A 가");
});

it("주민등록번호는 돌려주지 않고, 지우면 파일까지 사라진다", async () => {
  await build(demo());
  const view = await efile.efileView(demo());
  expect(view).toMatchObject({ ownerIdSet: true, hometaxId: "demo1234", askPremises: true, ready: true });
  expect(JSON.stringify(view)).not.toContain("900101");
  await efile.forgetEfile();
  expect(readdirSync(dir)).toEqual([]);
  await expect(build(demo())).rejects.toThrow("주민등록번호와 홈택스 아이디");
});

it("개인으로 바꾸면 사업자 신고 파일을 다시 받을 수 없다", async () => {
  const { buildServer } = await import("../../../../services/api/src/server");
  const server = await buildServer();
  try {
    await efile.saveEfileSettings({ ownerIdNo: "0000000000000", hometaxId: "synthetic" });
    const { filename } = await build(demo(book => { book.entries = []; }));
    const res = await server.inject({ url: "/api/mode", method: "POST", payload: { mode: "personal" } });
    expect(res.statusCode).toBe(200);
    const file = await server.inject({ url: "/api/efile/" + filename });
    expect(file.statusCode).toBe(409);
  } finally { await server.close(); }
});
