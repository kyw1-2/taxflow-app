import { afterAll, beforeAll, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { SALES_INCLUDED, calculateIncome, calculateVat, createDemoBook, lettings, suggestedTenants, simpleVat, type Book, type Entry, vatCredits, vatStatus } from "@taxflow/tax-core";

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

it("(1) 세액은 공급가액의 10%, 합계표는 세금계산서에 적힌 세액 그대로다", async () => {
  const book = demo(next => {
    next.entries = next.entries.filter(entry => entry.direction !== "sale" || entry.evidence !== "tax_invoice");
    for (let i = 0; i < 2; i++) buy(next, { direction: "sale", account: "sales", supply: 10_005, vat: 1_000, total: 11_005 });
  });
  const rows = read((await build(book)).path);
  expect(Number(rows.find(row => row.record === "I103200.17")!.fields["매출과세세금계산서발급세액"])).toBe(2_001);
  expect(Number(rows.find(row => row.record === "TI.5")!.fields["합계분_세액"])).toBe(2_000);
  await expect(build(demo(next => buy(next, { direction: "sale", account: "sales", supply: 100_000, vat: 5_000, total: 105_000 })))).rejects.toThrow("10%가 아닌 매출");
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

it("음식점이 면세로 산 재료의 의제매입세액과 공제신고서를 넣는다", async () => {
  const rice = { evidence: "invoice" as const, account: "goods" as const, vat: 0, merchant: "합성농산" };
  const book = demo(next => {
    buy(next, { ...rice, supply: 2_180_000, total: 2_180_000 });
    buy(next, { ...rice, evidence: "card", electronic: undefined, cardNo: "9410123456789012", supply: 1_090_000, total: 1_090_000, merchantNo: "2208162517" });
  });
  const vat = calculateVat(book), made = await build(book);
  expect(vat.payable).toBe(calculateVat(demo()).payable - 270_000);
  expect(made.payable).toBe(vat.payable);
  const form = read(made.path).find(row => row.record === "I102300.17")!.fields;
  expect(["과세표준_합계", "당기매입액", "공제(납부)할세액", "거래처수_계산서", "매입금액_신용카드"].map(name => Number(form[name])))
    .toEqual([vat.lines["9"]!.supply, 3_270_000, 270_000, 1, 1_090_000]);
  // 카드로 산 재료는 수령명세서에 적어야 공제된다(시행령 제84조⑤). 번호가 가려졌으면 적을 수 없다.
  expect(read(made.path).filter(row => row.record === "CARD.DL").some(row => Number(row.fields["공급가액"]) === 1_090_000 && Number(row.fields["세액"]) === 0)).toBe(true);
  await expect(build(demo(next => buy(next, { ...rice, evidence: "card", electronic: undefined, cardNo: "9410-****-****-9012", supply: 1_090_000, total: 1_090_000 })))).rejects.toThrow(/카드번호나 가맹점.*합성농산/);
});

it("사실대로 적을 수 없는 자료는 이유를 말하고 멈춘다", async () => {
  const stops: [RegExp, (book: Book) => void][] = [
    [/카드번호나 가맹점.*합성문구/, book => buy(book, { evidence: "card", cardNo: "9410-****-****-9012", merchant: "합성문구" })],
    [/거래처 사업자등록번호.*합성종이/, book => buy(book, { electronic: false, merchant: "합성종이", merchantNo: undefined })],
    // 한 자리를 잘못 읽은 번호는 어느 거래인지 알려 준다. 전자분은 번호를 적지 않아 막지 않는다.
    [/사업자등록번호를 잘못 읽었어요.*합성오독/, book => buy(book, { electronic: false, merchant: "합성오독", merchantNo: "120-81-47522" })],
    [/사업자등록번호를 잘못 읽었어요.*합성지각/, book => buy(book, { date: "2026-12-20", sentOn: "2027-01-12", merchant: "합성지각", merchantNo: "1208147523" })],
    [/먼저 채워 주세요: 맞는 사업자등록번호$/, book => { book.profile.bizNo = "120-81-47522"; }],
    [/까닭을 정하지 못한.*합성의문/, book => buy(book, { vatBlocked: "공제 대상이 아니에요.", merchant: "합성의문" })],
    [/먼저 채워 주세요: .*업종코드/, book => { book.profile.industryCode = ""; }],
  ];
  for (const [message, change] of stops) await expect(build(demo(change))).rejects.toThrow(message);
  expect((await build(demo(book => buy(book, { electronic: true, merchantNo: "120-81-47522" })))).filename).toMatch(/\.101$/);
  // 한 칸을 "업종코드, 업종코드 6자리"처럼 두 번 말하지 않는다.
  await expect(build(demo(book => { book.profile.industryCode = ""; }))).rejects.toThrow(/먼저 채워 주세요: 업종코드 6자리$/);
  await expect(build(demo(book => { book.profile.taxpayer = "simplified"; book.profile.industryCode = ""; }))).rejects.toThrow(/^(?!.*업종코드.*업종코드).*업종코드 6자리/);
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
  await expect(build(book)).rejects.toThrow(/아직 계산에 안 넣은 거래 1건/);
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

it("간이과세자의 전자세금계산서 발급 공제를 321과 공제신고서에 적는다", async () => {
  const book = foodSales(66_000_000);
  const [sale] = book.entries;
  for (const day of ["02", "03", "04"]) book.entries.push({ ...sale!, id: `i${day}`, date: `2026-11-${day}`, evidence: "tax_invoice", electronic: true,
    supply: 1_000_000, vat: 100_000, total: 1_100_000, merchant: "합성상사", merchantNo: "1208147521", issuedOn: `2026-11-${day}`, sentOn: `2026-11-${day}` });
  const vat = simpleVat(book), made = await build(book), rows = read(made.path);
  expect([vat.sent, vat.invoiceCredit, vat.credits, vat.payable, made.payable]).toEqual([3, 600, 863_600, 175_900, 175_900]);
  expect([rows[1]!.fields["산출세액"], rows[1]!.fields["공제세액"], rows[1]!.fields["실차감납부할세액"]].map(Number))
    .toEqual([1_039_500, 863_600, 175_900]);
  expect(Number(rows.find(r => r.fields["공제감면코드"] === "321")!.fields["공제감면세액"])).toBe(600);
  const report = rows.find(r => r.record === "I103100.17")!.fields;
  expect([report["전자세금계산서발급건수"], report["해당공제세액"]].map(Number)).toEqual([3, 600]);
  expect(Number(rows.find(r => r.fields["수입금액종류구분코드"] === "07")!.fields["수입금액"])).toBe(5_600);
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

// 2026.11 원문 표에서 독립적으로 옮긴 길이와 누적 위치. krvat의 역변환만으로 검증하지 않는다.
function bytes(file: string) {
  const lines = readFileSync(file).toString("latin1").split("\r\n");
  expect(lines.pop()).toBe("");
  const rows = read(file);
  const widths: Record<string, number> = { HEAD: 600, "I103200.17": 1200, "I106000.17": 1000,
    "VAT.15": 150, "VAT.14": 100, "I104400.14": 200, "I103400.17": 250, "I103800.17": 200,
    "I103300.17": 200, "I103300.18": 100, "CARD.HL": 140, "CARD.DL": 140, "CARD.TL": 140 };
  expect(lines).toHaveLength(rows.length);
  rows.forEach(({ record }, n) => {
    const line = lines[n]!;
    expect(line.length, record).toBe(record.startsWith("TI.") ? 170 : record.startsWith("INV.") ? 230 : widths[record]);
    if (record.startsWith("I")) expect(line.slice(0, 9)).toBe(record.slice(-2) + record.slice(0, 7));
    if (record.startsWith("VAT.")) expect(line.slice(0, 9)).toBe(record.slice(-2) + lines[0]!.slice(2, 9));
  });
  return { head: lines[0]!, main: lines[1]!, line: (id: string) => lines[rows.findIndex(r => r.record === id)]!,
    field: (id: string, name: string) => Number(rows.find(r => r.record === id)!.fields[name]),
    credit: (code: string) => Number(rows.find(r => r.fields["공제감면코드"] === code)?.fields["공제감면세액"]) };
}

it("101 원시 바이트 · 결제수단·기타 매출·발행공제·예정고지", async () => {
  const book = demo();
  const sale = book.entries.find(e => e.direction === "sale")!;
  book.entries = (["card", "cash_receipt", "etc", "etc"] as const).map((evidence, i) => ({
    ...sale, id: "sales" + i, date: "2026-11-01", merchant: ["카드", "현금", "배달앱", "오픈마켓"][i]!,
    evidence, supply: (i + 1) * 100_000, vat: (i + 1) * 10_000, total: (i + 1) * 110_000,
  }));
  book.answers.vatPrepaid = 20_000;
  const { head, main, line, credit } = bytes((await build(book)).path);
  expect(head.slice(0, 9)).toBe("11I103200");
  expect(head.slice(22, 37)).toBe("410101202602C07");
  expect(+main.slice(63, 78)).toBe(300_000);
  expect(+main.slice(93, 106)).toBe(700_000);
  expect(+main.slice(290, 305)).toBe(1_000_000);
  expect(+main.slice(755, 770)).toBe(5_000);
  expect(main.slice(755, 770)).toBe(main.slice(770, 785));
  expect(credit("410")).toBe(4_290);
  expect(credit("310")).toBe(5_000);
  expect(+main.slice(811, 824)).toBe(20_000);
  expect(+main.slice(863, 878)).toBe(70_710);
  const slips = line("I103400.17");
  expect([+slips.slice(24, 37), +slips.slice(37, 50)]).toEqual([110_000, 220_000]);
});

it("101 원시 바이트 · 수정분 음수·증여·고정자산·접대비·환급", async () => {
  const book = demo();
  buy(book, { electronic: false, supply: -10_000, vat: -1_000, total: -11_000 });
  buy(book, { account: "goods", merchantNo: "0000000000", gift: { date: "2026-11-11", kind: "customer",
    market: 200_000, incomeValue: 200_000, basis: "합성 판매가", deducted: true, ordinary: true, ownRisk: true } });
  buy(book, { account: "asset", supply: 3_000_000, vat: 300_000, total: 3_300_000 });
  buy(book, { account: "entertain" });
  book.entries = book.entries.slice(-4);
  const { main, line, field } = bytes((await build(book)).path);
  expect(+main.slice(93, 106)).toBe(200_000);
  expect(line("TI.2").slice(106, 120)).toBe("0000000001000}");
  expect(field("TI.6", "합계분_거래처수")).toBe(2);
  expect(field("TI.6", "합계분_세금계산서매수")).toBe(3);
  expect(field("I103800.17", "세액_합계_고정자산")).toBe(300_000);
  expect(field("I103300.18", "매입세액")).toBe(10_000);
  expect(main.slice(863, 878)).toBe("-00000000294000");
  expect(+main.slice(37, 50)).toBe(0); // 매입자발행·대손·의제매입을 일반 거래에서 만들지 않는다.
  expect(+main.slice(277, 290)).toBe(0);
  expect(+main.slice(478, 504)).toBe(0);
});

it("102 원시 바이트 · 음식점 카드매출과 0.5% 매입공제의 원 미만", async () => {
  const book = foodSales(55_000_000);
  const source = demo();
  buy(source, { supply: 100_010, vat: 10_001, total: 110_011 });
  book.entries.push(source.entries.at(-1)!);
  const { head, main, credit } = bytes((await build(book)).path);
  expect(head.slice(0, 9)).toBe("12I106000");
  expect(head.slice(22, 37)).toBe("410101202601C03");
  expect(+main.slice(174, 189)).toBe(55_000_000);
  expect(+main.slice(932, 945)).toBe(550);
  expect(credit("421")).toBe(715_000);
  expect(credit("310")).toBe(5_000);
  expect(+main.slice(457, 472)).toBe(104_450);
});

it("주소·전화번호는 첨부 명세에서 요구할 때만 막는다", async () => {
  const book = demo();
  Object.assign(book.profile, { address: "", mobile: "", phone: "" });
  book.entries = book.entries.filter(e => e.direction === "purchase" && e.use === "business").slice(0, 1);
  buy(book, { evidence: "card", registered: true });
  book.entries.shift();
  const head = read((await build(book)).path)[0]!.fields;
  expect(head["사업장소재지"]).toBe("");
  expect(head["사업장전화번호"]).toBe("");
  buy(book, {});
  expect(efile.efileBlock(book, today)).toMatch(/주소/);
  book.profile.address = "합성시";
  expect(efile.efileBlock(book, today)).toBeNull();
  buy(book, { evidence: "invoice", vat: 0, total: 100_000 });
  expect(efile.efileBlock(book, today)).toMatch(/전화번호/);
});

it("사업장현황명세서 업종은 숙박과 음식업 사이 코드를 제외한다", async () => {
  const book = demo(next => { next.profile.industryCode = "552099"; });
  expect((await efile.efileView(book)).askPremises).toBe(false);
  expect(read((await build(book)).path).some(r => r.record === "I104400.14")).toBe(false);
  expect(["551000", "551999", "552000", "552099", "552100", "553999"].map(efile.needsPremises))
    .toEqual([true, true, false, false, true, true]);
});

it("구분 없는 계산서를 전자분으로 만들지 않고 증빙을 고르면 종이 명세에 들어간다", async () => {
  const book = demo();
  buy(book, { electronic: undefined });
  await expect(build(book)).rejects.toThrow(/전자.*종이.*합성상사/);
  book.entries.at(-1)!.electronic = false;
  const rows = read((await build(book)).path);
  expect(Number(rows.find(row => row.record === "TI.2")!.fields["공급가액"])).toBe(100_000);
});

it("늦게 전송된 전자세금계산서는 거래처별 명세에 들어간다", async () => {
  const late = read((await build(demo(next => buy(next, { sentOn: "2027-01-12" })))).path);
  expect(Number(late.find(row => row.record === "TI.2")!.fields["공급가액"])).toBe(100_000);
  const onTime = read((await build(demo(next => buy(next, { sentOn: "2027-01-11" })))).path);
  expect(onTime.some(row => row.record === "TI.2")).toBe(false);
});

it("늦게 발급하거나 받은 세금계산서의 가산세를 신고서와 파일에 같은 금액으로 넣는다", async () => {
  const book = demo(next => {
    // 10월 10일은 토요일이고 9일도 쉬는 날이라 12일까지다.
    buy(next, { date: "2026-09-30", issuedOn: "2026-10-12", merchant: "합성제때" });
    buy(next, { date: "2026-09-30", issuedOn: "2026-10-13", supply: 1_000_300, vat: 100_030, total: 1_100_330 });
    buy(next, { date: "2026-12-31", issuedOn: "2027-01-12", direction: "sale", account: "sales", supply: 500_000, vat: 50_000, total: 550_000 });
    buy(next, { date: "2026-11-30", issuedOn: "2026-12-30", vatBlocked: undefined, account: "entertain" });
  });
  const plain = { ...book, entries: book.entries.map(entry => ({ ...entry, issuedOn: undefined })) };
  const vat = calculateVat(book);
  expect([vat.lines["65"], vat.lines["66"]].map(line => [line!.supply, line!.vat])).toEqual([[500_000, 5_000], [1_000_300, 5_001]]);
  expect(vat.payable - calculateVat(plain).payable).toBe(10_001);
  expect(vat.notes.join(" ")).toMatch(/발급한 세금계산서 1장의 가산세 5,000원.*발급받은 세금계산서 1장의 가산세 5,001원/);
  const made = await build(book), rows = read(made.path);
  expect(made.payable).toBe(vat.payable);
  expect(rows.filter(row => row.record === "VAT.13").map(({ fields }) => [fields["가산세코드"], Number(fields["가산세액"])])).toEqual([["B3100", 5_000], ["B3200", 5_001]]);
});

it("제때 전송한 전자세금계산서에 한 장 200원씩, 상반기에 받은 것까지 한 해 100만원만 공제한다", async () => {
  const sent = { issuedOn: "2026-11-27", sentOn: "2026-11-30", direction: "sale", account: "sales" } as const; // 28일은 토요일이다.
  const book = demo(next => {
    next.answers.smallPriorSales = true;
    for (let i = 0; i < 3; i++) buy(next, sent);
    buy(next, { ...sent, sentOn: "2026-12-01" });
    buy(next, { ...sent, sentOn: undefined });
  });
  const vat = calculateVat(book);
  expect([vat.lines["57"]!.vat, vat.lines["58"]!.vat, vat.lines["19"]!.vat]).toEqual([5_000, 600, 5_600]);
  const made = await build(book), rows = read(made.path);
  expect(made.payable).toBe(vat.payable);
  expect(rows.find(row => row.record === "I103100.17")!.fields).toMatchObject({ 직전기3억미만개인사업자여부: "Y" });
  const many = (date: string, count: number) => Array.from({ length: count }, (_, i): Entry => ({ ...book.entries.at(-3)!, id: `${date}${i}`, date }));
  book.entries.push(...many("2026-05-10", 3_000), ...many("2026-11-10", 3_000));
  expect(calculateVat(book, { year: 2026, half: 1 }).lines["58"]!.vat).toBe(600_000);
  expect([calculateVat(book).lines["58"]!.vat, calculateVat(book).eInvoiceUsed]).toEqual([400_000, 600_000]);
  book.entries.push({ ...book.entries.at(-1)!, id: "prior", date: "2025-05-10", supply: 300_000_000, vat: 30_000_000, total: 330_000_000 });
  expect(calculateVat(book).lines["58"]!.vat).toBe(0);
});

const freeSale = (book: Book, supply: number, over: Partial<Entry> = {}) => book.entries.push({ ...book.entries.find(e => e.direction === "sale")!, id: `free${id++}`, date: "2026-10-05",
  evidence: "invoice", electronic: true, merchant: "합성상사", merchantNo: "1208147521", supply, vat: 0, total: supply, ...over });

it("면세 매출이 섞이면 함께 쓴 비용의 부가세를 매출 비율로 나누고 그만큼 비용에 넣는다", () => {
  const book = demo(next => buy(next, { supply: 2_000_000, vat: 200_000, total: 2_200_000, account: "rent" })), before = calculateVat(book);
  const taxed = before.lines["9"]!.supply;
  const mixed = (supply: number, change: (next: Book) => void = () => undefined) => { const next = structuredClone(book); freeSale(next, supply); change(next); return next; };
  expect([before.shared, before.exemptSales]).toEqual([null, 0]);
  expect(calculateVat(mixed(Math.floor(taxed / 100))).shared).toBeNull(); // 5%가 안 되고 함께 쓴 부가세도 500만원보다 적다.

  const half = mixed(taxed), vat = calculateVat(half), shared = vat.shared!;
  const costs = half.entries.filter(e => e.date >= "2026-07-01" && e.direction === "purchase" && e.use === "business" && e.account !== "goods" && vatStatus(e, half).ok).reduce((n, e) => n + e.vat, 0);
  expect(shared.vat).toBe(costs);
  expect(vat.lines["54"]!.vat).toBe(Math.floor(costs / 2));
  expect(vat.lines["17"]!.vat).toBe(before.lines["17"]!.vat + Math.floor(costs / 2));
  expect(vat.notes.join()).toContain("전체의 50%");

  const apart = mixed(taxed, next => { next.answers.sharedCosts = false; });
  expect(calculateVat(apart).lines["54"]!.vat).toBe(0);
  const spent = (next: Book) => Object.values(calculateIncome(next, 2026).expenses).reduce((n, amount) => n + amount, 0);
  const extra = spent(half) - spent(apart);
  expect(Math.abs(extra - costs / 2)).toBeLessThan(20);
});

it("과세나 면세 상품에만 쓴 비용은 나누지 않고, 면세에만 쓴 세금계산서는 사유 05로 적는다", async () => {
  const sales = calculateVat(demo()).lines["9"]!.supply;
  const book = demo(next => {
    freeSale(next, sales);
    buy(next, { account: "asset", supply: 10_000_000, vat: 1_000_000, total: 11_000_000, serves: "taxed" });
    buy(next, { account: "supplies", supply: 3_000_000, vat: 300_000, total: 3_300_000, serves: "exempt" });
  });
  const vat = calculateVat(book), plain = calculateVat(demo(next => freeSale(next, sales)));
  expect([vat.shared!.vat, vat.lines["54"]!.vat]).toEqual([plain.shared!.vat, plain.lines["54"]!.vat]);
  expect(vat.payable).toBe(plain.payable - 1_000_000);
  // 화면의 거래마다 적는 공제액을 더하면 신고서의 공제액과 어림으로 같다.
  const each = vatCredits(book), sum = book.entries.filter(e => e.date >= "2026-07-01" && e.direction === "purchase").reduce((n, e) => n + (each(e) ?? 0), 0);
  expect(Math.abs(sum - vat.lines["18"]!.vat)).toBeLessThan(20);
  const made = await build(book);
  expect(made.payable).toBe(vat.payable);
  expect(read(made.path).some(row => row.record.startsWith("I103300") && Object.values(row.fields).includes("05") && Object.values(row.fields).some(value => Number(value) === 300_000))).toBe(true);
});

it("국세청 작성사례(2022년 1기 건설업)의 공통매입세액 안분과 같다", () => {
  const book = demo(next => { next.entries = []; });
  const like = { ...createDemoBook("2026-12-30").entries[0]!, date: "2026-10-05", use: "business" as const, check: undefined, electronic: true, evidence: "tax_invoice" as const, merchantNo: "1208147521" };
  const put = (over: Partial<Entry>) => book.entries.push({ ...like, id: `nts${id++}`, ...over });
  put({ direction: "sale", account: "sales", supply: 300_000_000, vat: 30_000_000, total: 330_000_000 });
  put({ direction: "sale", account: "sales", evidence: "invoice", supply: 100_000_000, vat: 0, total: 100_000_000 });
  put({ direction: "purchase", account: "rent", supply: 41_500_000, vat: 4_150_000, total: 45_650_000 });
  const vat = calculateVat(book);
  expect(vat.shared).toMatchObject({ supply: 41_500_000, vat: 4_150_000, total: 400_000_000, exempt: 100_000_000 });
  expect(vat.lines["54"]).toMatchObject({ supply: 10_375_000, vat: 1_037_500 });
  expect(vat.exemptSales).toBe(100_000_000);
});

it("면세 매출이 섞인 가게도 신고 파일을 받고 안분 명세와 면세 수입금액이 들어간다", async () => {
  const make = (rate: number) => demo(next => {
    buy(next, { supply: 2_000_000, vat: 200_000, total: 2_200_000, account: "rent" });
    const taxed = calculateVat(next).lines["9"]!.supply;
    freeSale(next, Math.floor(taxed * rate));
    freeSale(next, 330_000, { evidence: "card", merchantNo: undefined, electronic: undefined });
  });
  for (const rate of [0.01, 0.5]) {
    const book = make(rate), vat = calculateVat(book);
    expect(efile.efileBlock(book, today)).toBeNull();
    const made = await build(book), rows = read(made.path), one = (record: string) => rows.find(row => row.record === record)?.fields;
    expect(made.payable).toBe(vat.payable);
    expect(Number(one("I103200.17")!["면세사업합계수입금액"])).toBe(vat.exemptSales);
    expect(Number(one("I103400.17")!["발행금액합계_면세매출분"])).toBe(330_000);
    expect(rows.filter(row => row.record === "VAT.15" && row.fields["수입금액종류구분코드"] === "08").map(row => Number(row.fields["수입금액"]))).toEqual([vat.exemptSales]);
    const split = one("I103300.19");
    if (rate < 0.05) { expect([vat.shared, split]).toEqual([null, undefined]); continue; }
    expect([split!["공통매입세액"], split!["총공급가액등"], split!["면세공급가액등"], split!["불공제매입세액"]].map(Number))
      .toEqual([vat.shared!.vat, vat.shared!.total, vat.shared!.exempt, vat.lines["54"]!.vat]);
    expect(Number(one("I103200.17")!["공제받지못할공통매입면세사업세액"])).toBe(vat.lines["54"]!.vat);
  }
  expect(efile.efileBlock(demo(next => freeSale(next, 1_000_000, { evidence: "tax_invoice" })), today)).toContain("영세율");
});

it("간이과세 가게도 면세 매출을 나눠 신고 파일에 넣는다", async () => {
  const make = (shared: boolean | null) => demo(next => {
    next.profile.taxpayer = "simplified"; next.profile.openDate = "2020-01-01"; next.answers.sharedCosts = shared;
    // 간이과세자의 영수증에는 부가세가 따로 적히지 않는다. 그래도 과세 매출이다.
    const card = { ...next.entries.find(e => e.direction === "sale" && e.evidence === "card")!, date: "2026-08-10", supply: 55_000_000, vat: 0, total: 55_000_000 };
    buy(next, { supply: 20_000_000, vat: 2_000_000, total: 22_000_000, account: "goods" });
    buy(next, { supply: 6_000_000, vat: 600_000, total: 6_600_000, account: "rent" });
    next.entries = [card, ...next.entries.slice(-2)];
    freeSale(next, 55_000_000);
  });
  const book = make(null), vat = simpleVat(book);
  // 시행령 제111조⑦: 월세 660만원은 과세공급대가 ÷ 총공급대가(50%)만 공제 대상이다.
  expect([vat.total, vat.exemptSales, vat.sharedCut, vat.purchases, vat.purchaseCredit]).toEqual([55_000_000, 55_000_000, 3_300_000, 25_300_000, 126_500]);
  expect([simpleVat(make(false)).sharedCut, simpleVat(make(false)).purchaseCredit]).toEqual([0, 143_000]);
  const made = await build(book), main = read(made.path).find(row => row.record === "I106000.17")!.fields;
  expect(made.filename).toMatch(/\.102$/);
  expect([main["과세표준금액"], main["면세수입금액합계"], main["매입세금계산서등공제세액_21.7.1.이후"], main["실차감납부할세액"]].map(Number)).toEqual([55_000_000, 55_000_000, 126_500, vat.payable]);
  const small = make(null); Object.assign(small.entries[0]!, { supply: 22_000_000, total: 22_000_000 });
  expect(simpleVat(small)).toMatchObject({ exempt: true, payable: 0 });
  expect(simpleVat(small).review.join()).toContain("세무서에 확인");
});

it("상가 임대인은 세입자의 보증금 이자를 매출에 더하고 임대 명세서까지 만든다", async () => {
  const landlord = (change: (book: Book) => void = () => undefined) => demo(next => {
    Object.assign(next.profile, { industryCode: "701201", bizType: "부동산업", bizItem: "비주거용 건물 임대업" });
    next.answers.consumerFacing = false;
    for (const month of ["07", "08", "09", "10", "11", "12"]) buy(next, { direction: "sale", account: "sales", date: `2026-${month}-10`, supply: 1_000_000, vat: 100_000, total: 1_100_000 });
    change(next);
  });
  const blank = landlord();
  expect(calculateVat(blank).review.some(line => line.startsWith("세입자에게 받은 보증금"))).toBe(true);
  expect(calculateVat(demo()).review.some(line => line.includes("보증금"))).toBe(false);
  expect(suggestedTenants(blank, blank.period)).toMatchObject([{ name: "합성상사", no: "1208147521", rent: 1_000_000, deposit: null }]);
  expect(efile.efileBlock(blank, today)).toContain("설정의 세입자에");

  const tenant = { id: "t1", name: "합성상사", no: "1208147521", floor: "1", unit: "101", area: "85.5", deposit: 100_000_000, rent: 1_000_000 };
  const before = calculateVat(blank).lines["4"]!.supply;
  const book = landlord(next => { next.tenants = [tenant]; });
  // 1억원 × 3.1% × 184일 ÷ 365일 = 1,562,739.7원, 끝수는 반올림
  expect(calculateVat(book).lines["4"]!.supply - before).toBe(1_562_740);
  expect(calculateVat(book).review.some(line => line.includes("보증금"))).toBe(false);
  expect(efile.efileBlock(landlord(next => { next.tenants = [{ ...tenant, floor: "" }]; }), today)).toContain("빈칸을 채워 주세요: 합성상사");
  const rows = read((await build(book)).path);
  expect(rows.find(row => row.record === "I103600.18")!.fields).toMatchObject({ 임대료보증금이자금액: 1_562_740, 임대료수입월세금액: 6_000_000, 임대계약보증금: 100_000_000 });

  // 보증금을 안 적은 세입자가 있어도 적은 세입자의 이자는 빠지지 않는다.
  const half = calculateVat(landlord(next => { next.tenants = [tenant, { ...tenant, id: "t2", name: "새 가게", no: "", deposit: null }]; }));
  expect(half.lines["4"]!.supply - before).toBe(1_562_740);
  expect(half.review.some(line => line.startsWith("세입자에게 받은 보증금") && line.endsWith("새 가게"))).toBe(true);

  // 8월 말에 나가고 9월에 새로 들어온 세입자는 있던 날만큼만 셈한다.
  const moved = landlord(next => { next.tenants = [{ ...tenant, to: "2026-08-31" }, { ...tenant, id: "t2", name: "새 가게", no: "2208162517", from: "2026-09-01", deposit: 50_000_000 }]; });
  expect(lettings(moved, moved.period).map(row => row.interest)).toEqual([526_575, 518_082]);
  await build(moved);
  // 기간 도중에 개업했으면 개업일부터 셈한다. 7월 10일부터 175일
  const opened = landlord(next => { next.profile.openDate = "2026-07-10"; next.tenants = [tenant]; });
  expect(lettings(opened, opened.period)[0]!.interest).toBe(1_486_301);
  await build(opened);
});

it("간이과세 임대인도 보증금 이자와 임대 명세서를 넣는다", async () => {
  const landlord = (tenants: Book["tenants"]) => demo(next => {
    Object.assign(next.profile, { taxpayer: "simplified", industryCode: "701201", bizType: "부동산업", bizItem: "비주거용 건물 임대업", openDate: "2020-01-01" });
    Object.assign(next.answers, { consumerFacing: false, vatPrepaid: 0 });
    next.entries = [];
    for (const month of ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"])
      buy(next, { direction: "sale", account: "sales", evidence: "etc", date: `2026-${month}-10`, supply: 1_000_000, vat: 100_000, total: 1_100_000 });
    next.tenants = tenants;
  });
  const tenant = { id: "t1", name: "합성상사", no: "1208147521", floor: "1", unit: "", area: "85.5", deposit: 100_000_000, rent: 1_100_000 };
  const later = "2027-01-10";
  expect(efile.efileBlock(landlord([]), later)).toContain("설정의 세입자에");
  expect(simpleVat(landlord([])).review.some(line => line.startsWith("세입자에게 받은 보증금"))).toBe(true);
  const book = landlord([tenant]);
  // 1억원 × 3.1% × 365일 ÷ 365일
  expect(simpleVat(book)).toMatchObject({ depositInterest: 3_100_000, total: 13_200_000 + 3_100_000 });
  expect(calculateIncome(book).review.some(line => line.includes("3,100,000원을 모두 더해요"))).toBe(true);
  expect(calculateIncome(landlord([{ ...tenant, deposit: 0 }])).review.some(line => line.includes("보증금"))).toBe(false);
  const rows = read((await build(book)).path);
  expect(rows.find(row => row.record === "I103600.17")!.fields).toMatchObject({ 임대료수입보증금이자합계: 3_100_000, 임대료수입월세등합계: 13_200_000 });
});

it("따로 쓰는 명세서가 필요한 업종은 처음부터 무엇을 쓸지 알린다", async () => {
  expect(efile.efileBlock(demo(next => { next.profile.industryCode = "702001"; next.profile.phone = ""; }), today)).toContain("현금매출명세서를 함께 내야");
  const listed = JSON.parse(execFileSync("python3", ["-I", "-B", "-c", `import json,sys
sys.path.insert(0, "vendor/krvat")
from krvat.checks import is_rental, needs_cash_sales
print(json.dumps([c for c in (f"{n:06d}" for n in range(1000000)) if is_rental(c) or needs_cash_sales(c)]))`], { encoding: "utf8", maxBuffer: 1 << 24 })) as string[];
  const ours = Array.from({ length: 1_000_000 }, (_, n) => String(n).padStart(6, "0")).filter(code => efile.ownStatement(code));
  expect(ours).toEqual(listed);
}, 20_000);

it("아직 넣지 못한 공제가 있으면 파일을 만들지 않는다", async () => {
  await expect(build(demo(book => { Object.assign(book.profile, { industryCode: "514000", bizType: "도매 및 소매업", bizItem: "의류" }); book.answers.consumerFacing = null; }))).rejects.toThrow("아직 확인할 내용이 있어요");
  await expect(build(demo(book => { book.vatFilingDates = { "2026-2": "2026-12-31" }; }))).rejects.toThrow("아직 확인할 내용이 있어요");
});

it("긴 이름은 글자를 깨지 않고 칸 크기에 맞춘다", () => {
  expect(efile.fit("가나다라마바사 아자", 15)).toBe("가나다라마바사");
  expect(efile.fit("  A 가 나 ", 6)).toBe("A 가");
});

it("부가세 파일은 장부나 설정, 파일 내용이 달라지면 다시 받지 않는다", async () => {
  const book = demo();
  const made = await build(book);
  const readCurrent = () => efile.readEfile(made.filename, book);
  expect(await readCurrent()).toEqual(readFileSync(made.path));
  const prepaid = book.answers.vatPrepaid;
  book.answers.vatPrepaid = 500;
  expect.soft((await readCurrent()) === null).toBe(true);
  book.answers.vatPrepaid = prepaid;
  await efile.saveEfileSettings({hometaxId:"changed"});
  expect.soft((await readCurrent()) === null).toBe(true);
  await efile.saveEfileSettings({hometaxId:"demo1234"});
  const { writeFile } = await import("node:fs/promises");
  await writeFile(made.path,"partial");
  expect((await readCurrent()) === null).toBe(true);
});

it("환급이면 언제 들어오는지 알리고, 적은 계좌를 신고서에 넣는다", async () => {
  const account = (file: string) => { const { fields } = read(file).find(row => row.record === "I103200.17")!; return [fields["은행코드(국세환급금)"], fields["계좌번호(국세환급금)"], fields["환급구분코드"]].map(value => String(value ?? "").trim()); };
  const plain = demo(book => buy(book, { supply: 100_000_000, vat: 10_000_000, total: 110_000_000 }));
  const first = await build(plain);
  expect(first.payable).toBeLessThan(0);
  expect(first.notes).toEqual(["환급금은 2월 24일까지 들어와요.", "환급 계좌를 넣지 않았어요. 홈택스에서 신고한 뒤 환급계좌를 등록해 주세요."]);
  expect(account(first.path)).toEqual(["", "", "10"]);
  await expect(efile.saveEfileSettings({ bank: "004", account: "12" })).rejects.toThrow("계좌번호를 확인");
  await efile.saveEfileSettings({ bank: "004", account: "123456-01-234567" });
  // 장비를 샀으면 조기환급이라 15일 안에 들어온다.
  const second = await build(demo(book => buy(book, { account: "asset", supply: 100_000_000, vat: 10_000_000, total: 110_000_000 })));
  expect(second.notes).toEqual(["환급금은 2월 9일까지 들어와요."]);
  expect(account(second.path)).toEqual(["004", "12345601234567", "30"]);
  expect((await build(demo())).notes).toEqual([]);
  // 5천만원부터는 계좌개설신고서를 따로 낸다.
  const big = await build(demo(book => buy(book, { supply: 600_000_000, vat: 60_000_000, total: 660_000_000 })));
  expect(big.notes[1]).toContain("계좌개설신고서");
  expect(account(big.path)[0]).toBe("");
  expect(JSON.stringify(await efile.efileView(plain))).not.toContain("12345601234567");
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
