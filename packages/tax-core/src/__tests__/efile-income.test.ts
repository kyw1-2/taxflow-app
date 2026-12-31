import { beforeEach, expect, it } from "vitest";
import { calculatePersonal, createPersonalBook, personalForms, splitWageDeduction, type DeductCategory, type PersonalBook } from "../index";
import { encodeKsc, incomeBlock, incomeFile, isBizNo, type IncomeSettings } from "../../../../services/api/src/efile-income";

/** 앞 아홉 자리에 검증번호를 붙인 합성 번호 */
const biz = (nine: string) => Array.from({ length: 10 }, (_, d) => nine + d).find(isBizNo)!;
const LATE = "2026-12-31", MAY = "2026-05-10";
const heads = (bytes: Buffer) => bytes.toString("latin1").split("\r\n").slice(0, -1);
const line = (bytes: Buffer, head: string, code = "") => heads(bytes).find(row => row.startsWith(head + code)) ?? "";
const kor = (value: string) => new TextDecoder("euc-kr").decode(Buffer.from(value, "latin1"));
const spend = (book: PersonalBook, category: DeductCategory, amount: number) => book.items.push({ id: `i${book.items.length}`, docIds: [], date: "2025-12-31",
  category, pay: null, amount, source: "manual", name: "예시", reason: "" });
const pay = (book: PersonalBook, kind: "freelance" | "yearly", gross: number, tax: number, nine: string, payer: string) => book.pays.push({ id: `p${book.pays.length}`, docIds: [], kind,
  date: "2025-12-31", payer, payerNo: biz(nine), gross, tax, ...(kind === "yearly" ? { settledTax: tax } : {}), pension: 0, health: 0, employment: 0 });

let book: PersonalBook, settings: IncomeSettings;
beforeEach(() => {
  book = createPersonalBook("2025-12-31");
  Object.assign(book.person, { name: "홍 길동", mobile: "010-1234-5678", address: "서울특별시 예시구 가상로 12-3, 101호" });
  Object.assign(book.answers, { job: "freelancer", freelanceCode: "940926", bigFreelance: false, spouse: false, olderChildren: 0, youngerChildren: 0, parents: 0, siblings: 0,
    elder: 0, disabled: 0, woman: false, married: false, smallCompany: "no", noHouse: true, lateFiling: true });
  settings = { idNo: "9001011234567", hometaxId: "example01" };
});

it("3.3% 소득만 있는 기한후 환급 신고를 설명서의 칸에 맞게 쓴다", () => {
  pay(book, "freelance", 20_000_000, 600_000, "123456789", "㈜가상개발");
  pay(book, "freelance", 5_000_000, 150_000, "223456789", "예시미디어");
  Object.assign(settings, { bank: "004", account: "12345678901234" });
  const r = calculatePersonal(book);
  // 2,500만 × 35.6% = 890만, 기본공제 150만 → 과세표준 740만 × 6% = 444,000, 표준세액공제 7만
  expect(r).toMatchObject({ income: 8_900_000, base: 7_400_000, tax: 444_000, finalTax: 374_000, withheld: 750_000, refund: 376_000 });
  const { filename, bytes, payable } = incomeFile(book, settings, LATE);
  expect([filename, payable]).toEqual(["20261231.C110700.04", -376_000]);
  const sizes: Record<string, number> = { "51C110700": 400, "52C110700": 200, "53C110700": 600, "52C110703": 350, "54C110703": 200, "52C110705": 100, "92C110705": 100,
    "52C110707": 100, "54C110707": 150, "52C110710": 100, "92C110710": 100, "52C110713": 300 };
  for (const row of heads(bytes)) expect(row.length, row.slice(0, 9)).toBe(sizes[row.slice(0, 9)]);
  expect(new Set(heads(bytes).map(row => row.slice(0, 9)))).toEqual(new Set(Object.keys(sizes)));
  const head = line(bytes, "51C110700");
  expect(head.slice(9, 43)).toBe("9001011234567100103A011202501FA001");
  expect([head.slice(43, 63).trim(), head.slice(63, 69), kor(head.slice(69, 99)).trim(), head.slice(99, 102), head.slice(102, 122).trim()]).toEqual(["example01", "202612", "홍길동", "004", "12345678901234"]);
  expect(kor(head.slice(222, 292)).trim()).toBe("서울특별시 예시구 가상로 12-3 101호");
  expect(head.slice(292, 339)).toBe("20250101202512312024010120241231900020261231YNN");
  const basic = line(bytes, "52C110700");
  expect([basic.slice(37, 51), basic.slice(101, 112)]).toEqual(["010 -1234-5678", "3202031KR12"]);
  const tax = line(bytes, "53C110700");
  expect(tax.slice(9, 70)).toBe("0000008900000" + "0000001500000" + "000000007400000" + "00600" + "000000000444000");
  expect([tax.slice(201, 216), tax.slice(246, 276), tax.slice(439, 440), tax.slice(466, 479)]).toEqual(["-00000000376000", "000000000000000-00000000376000", "1", "-000000376000"]);
  const job = line(bytes, "52C110703");
  expect([job.slice(9, 17), kor(job.slice(90, 150)).trim(), job.slice(150, 160), job.slice(174, 184), job.slice(184, 223)]).toEqual(
    ["40000001", "홍길동", "0000000000", "0232940926", "0000025000000" + "0000016100000" + "0000008900000"]);
  expect(heads(bytes).filter(row => row.startsWith("54C110703")).map(row => [row.slice(9, 22).trim(), kor(row.slice(28, 88)).trim(), row.slice(88, 101), row.slice(114, 115)])).toEqual(
    [[biz("123456789"), "(주)가상개발", "0000000600000", "1"], [biz("223456789"), "예시미디어", "0000000150000", "1"]]);
  // 기한후신고에는 전자신고 세액공제(244)를 쓸 수 없다.
  expect(heads(bytes).some(row => row.startsWith("52C110710") && row.slice(15, 18) === "244")).toBe(false);
  // 화면의 신고서와 같은 숫자
  expect(personalForms(book)[0]!.lines.find(row => row.label === "결정세액")!.amount).toBe(Number(tax.slice(130, 145)));
  // 기한 안의 신고는 01이고 전자신고 공제 1만원이 붙는다.
  book.answers.lateFiling = null;
  const may = incomeFile(book, settings, MAY);
  expect([may.filename, may.payable]).toEqual(["20260510.C110700.01", -386_000]);
  expect(line(may.bytes, "51C110700").slice(26, 28)).toBe("01");
});

it("월급과 3.3%, 가족과 여러 공제를 한 파일에 담고 명세와 합계가 맞는다", () => {
  pay(book, "yearly", 60_000_000, 1_200_000, "323456789", "가상전자");
  pay(book, "yearly", 8_000_000, 0, "423456789", "예시상사");
  pay(book, "freelance", 10_000_000, 300_000, "123456789", "가상개발");
  Object.assign(book.pays[0]!, { pension: 1_800_000, health: 1_500_000, employment: 360_000 });
  Object.assign(book.answers, { job: "both", spouse: true, olderChildren: 1, youngerChildren: 1, newborn: 1, parents: 1, seniors: 1, disabled: 1, mortgage: "both", smallCompany: "other" });
  for (const [category, amount] of [["housingSavings", 3_000_000], ["mortgage", 4_000_000], ["insurance", 1_200_000], ["insuranceDisabled", 500_000], ["medicalFamily", 5_000_000],
    ["educationChild", 900_000], ["pensionSavings", 2_000_000], ["retirementPension", 1_000_000], ["yellowUmbrella", 1_000_000], ["donation", 400_000], ["hometown", 300_000], ["political", 100_000]] as const) spend(book, category, amount);
  settings.family = { "spouse-1": { name: "김가상", idNo: "9102032345678" }, "child-1": { name: "홍하나", idNo: "1503033456789" }, "child-2": { name: "홍두리", idNo: "2504044567890" },
    "parent-1": { name: "이예시", idNo: "5005052345678", inlaw: true, disabled: true } };
  settings.donees = Object.fromEntries(book.items.slice(9, 11).map(item => [item.id, { name: "가상나눔", no: biz("523456789") }]));
  const r = calculatePersonal(book);
  const { bytes } = incomeFile(book, settings, LATE);
  const family = heads(bytes).filter(row => row.startsWith("54C110707"));
  expect(family.map(row => [kor(row.slice(22, 52)).trim(), row.slice(52, 53), row.slice(73, 90)])).toEqual([
    ["홍길동", "0", "NNNNN1YNN1YNNNNKR"], ["김가상", "3", "NNNNN1YNY1NYNNNKR"], ["홍하나", "4", "NNNNN1YNN1NYYNNKR"], ["홍두리", "4", "NNNNN1YNN1NYYNNKR"], ["이예시", "2", "YYNNN1YNN1YYNNNKR"]]);
  // 근로소득공제는 급여가 큰 회사에서 먼저 뺀다.
  expect(splitWageDeduction([8_000_000, 60_000_000])).toEqual([0, 13_150_000]);
  expect(line(bytes, "52C110704", "51000001").slice(90, 142)).toBe("0000060000000" + "0000013150000" + "0000046850000" + "0000001200000");
  const code = (at: number) => heads(bytes).filter(row => row.startsWith("52C110710")).map(row => [row.slice(15, 18), Number(row.slice(at, at + 15))]);
  const base = Object.fromEntries(code(20)), credit = Object.fromEntries(code(35));
  expect(base).toMatchObject({ 273: 1, 290: 1, 277: 1_000_000, 291: 500_000 });
  expect(credit).toMatchObject({ 203: r.credits.wage, 273: 250_000, 290: 300_000 });
  expect(line(bytes, "53C110700").slice(85, 100)).toBe(String(r.credits.total).padStart(15, "0"));
  expect(line(bytes, "52C110707", "F38").slice(12, 25)).toBe("0000004000000");
  expect(line(bytes, "52C110707", "F29").slice(12, 25)).toBe(String(5 * 1_500_000 + 3_000_000).padStart(13, "0"));
  expect(line(bytes, "52C110709").slice(15, 20)).toBe("34703");
  expect(line(bytes, "53C110707", "000001115").slice(35, 45)).toBe("0000000000");
  // 40-4·40-5호 표시는 3.3% 소득만 있을 때 쓴다.
  expect(line(bytes, "51C110700").slice(336, 339)).toBe("NNN");
});

it("세금이 먼저 0이 되면 쓰지 못한 기부금을 다음 해로 넘긴다", () => {
  pay(book, "yearly", 15_000_000, 200_000, "323456789", "가상전자");
  pay(book, "yearly", 7_000_000, 50_000, "423456789", "예시상사");
  spend(book, "donation", 3_000_000);
  settings.donees = { i0: { name: "가상나눔", no: biz("523456789") } };
  const r = calculatePersonal(book);
  expect(r.credits.donation).toBeGreaterThan(0);
  expect(r.credits.donation).toBeLessThan(450_000);
  const { bytes, notes } = incomeFile(book, settings, LATE);
  const used = Math.ceil(r.credits.donation * 100 / 15);
  const row = line(bytes, "53C112600");
  expect([row.slice(21, 27), Number(row.slice(27, 42)), Number(row.slice(87, 102)), Number(row.slice(132, 147))]).toEqual(["402025", 3_000_000, used, 3_000_000 - used]);
  expect(notes.join()).toContain("다음 해로");
  settings.donees.i0!.religious = true;
  expect(() => incomeFile(book, settings, LATE)).toThrow("종교단체");
});

it("사실과 다르거나 아직 만들 수 없는 신고는 이유를 말하고 멈춘다", () => {
  pay(book, "freelance", 20_000_000, 600_000, "123456789", "가상개발");
  expect(incomeBlock(book, "2026-04-30")).toContain("5월 1일");
  const why = (change: () => void) => { const [b, s] = [structuredClone(book), structuredClone(settings)]; change(); let message = ""; try { incomeFile(book, settings, LATE); } catch (error) { message = (error as Error).message; } [book, settings] = [b, s]; return message; };
  expect(why(() => {})).toBe("");
  expect(why(() => { book.answers.lateFiling = null; })).toContain("아직 신고하지");
  expect(why(() => { book.answers.siblings = null; })).toContain("남은 질문 1개");
  expect(why(() => { book.pays[0]!.payerNo = "1234567890"; })).toContain("사업자등록번호");
  expect(why(() => { book.pays[0]!.check = "확인"; })).toContain("확인하지 않은");
  expect(why(() => { book.pays[0]!.tax = 100_000; })).toContain("가산세");
  expect(why(() => { book.pays[0]!.gross = 80_000_000; })).toContain("단순경비율로 신고할 수 없는");
  expect(why(() => { book.answers.woman = true; })).toContain("부녀자");
  expect(why(() => { settings.idNo = "9013011234567"; })).toContain("주민등록번호");
  expect(why(() => { settings.idNo = "9001015234567"; })).toContain("외국인");
  expect(why(() => { settings.idNo = "5001011234567"; })).toContain("70세 이상");
  expect(why(() => { book.answers.olderChildren = 1; book.answers.single = false; settings.family = { "child-1": { name: "홍하나", idNo: "0101013456789" } }; })).toContain("20세가 넘어서");
  expect(why(() => { book.answers.olderChildren = 1; book.answers.single = false; settings.family = { "child-1": { name: "홍하나", idNo: "2001013456789" } }; })).toContain("태어난 자녀");
  expect(why(() => { book.answers.disabled = 1; })).toContain("장애인");
  expect(why(() => { book.person.name = "뷁뷁"; })).toMatch(/글자를 쓸 수 없어요|^$/);
  book.year = 2026;
  book.pays[0]!.date = "2026-12-31";
  expect(incomeBlock(book, "2027-05-10")).toContain("업데이트");
  expect(encodeKsc("가A").bytes).toEqual(Buffer.from([0xb0, 0xa1, 0x41]));
});

it("개인 신고 파일은 재시작 후에도 같은 장부에서만 받는다", async () => {
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { vi } = await import("vitest");
  const dir = await mkdtemp(process.cwd()+"/.income-test-");
  vi.stubEnv("TAXFLOW_DATA_DIR", dir);
  try {
    vi.resetModules();
    const api = await import("../../../../services/api/src/efile-income");
    pay(book,"freelance",20_000_000,600_000,"123456789","합성");
    await api.saveIncomeSettings(settings);
    const { filename } = await api.buildIncomeEfile(book,LATE);
    vi.resetModules();
    const again = await import("../../../../services/api/src/efile-income");
    expect((await again.readIncomeEfile(filename,book))?.length).toBeGreaterThan(0);
    book.pays[0]!.gross += 10000;
    expect((await again.readIncomeEfile(filename,book)) === null).toBe(true);
  } finally {
    await rm(dir,{recursive:true,force:true});
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});
