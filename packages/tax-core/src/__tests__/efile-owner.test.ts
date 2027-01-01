import { expect, it } from "vitest";
import { isBizNo } from "../../../../services/api/src/efile-income";
import { compareOwner, ownerBlock, ownerFile } from "../../../../services/api/src/efile-owner";
import { businessForms, calculateIncome, createBook, type Book } from "../index";

const MAY = "2026-05-20", valid = (nine: string) => Array.from({ length: 10 }, (_, d) => nine + d).find(isBizNo)!, no = valid("123456780"), other = valid("123456781");
const settings = { idNo: "8003011234567", hometaxId: "example01", home: "서울특별시 예시구 가상로 1", family: {
  "owner-1": { name: "김가상", idNo: "8205052345678", relation: "spouse" as const }, "owner-2": { name: "이가상", idNo: "1507073456789", relation: "child" as const } } };
const shop = (answers: Partial<Book["answers"]> = {}): Book => {
  const book = createBook("2025-12-31");
  Object.assign(book.profile, { taxpayer: "general", name: "가상커피", owner: "이예시", bizNo: no, address: "서울특별시 예시구 견본로 2", bizType: "음식점업", bizItem: "커피전문점", industryCode: "552303", openDate: "2023-03-02", birth: "1980-03-01", mobile: "010-1234-5678" });
  Object.assign(book.answers, { dependents: 2, children: 1, pensionSavings: 2_000_000, retirementPension: 0, yellowUmbrella: 3_000_000, nationalPension: 2_400_000, healthInsurance: 1_200_000, incomePrepaid: 500_000, vatPrepaid: 0, selfFiling: true, vehicle: "deductible", ...answers });
  const rows = [["sale", "sales", 60_000_000], ["purchase", "goods", 20_000_000], ["purchase", "rent", 12_000_000], ["purchase", "supplies", 1_000_000], ["purchase", "vehicle", 600_000], ["purchase", "comms", 400_000]] as const;
  book.entries = rows.map(([direction, account, supply], i) => ({ id: `e${i}`, docIds: ["d"], date: "2025-09-10", merchant: "가상거래처", merchantNo: other, direction, evidence: "tax_invoice", supply, vat: supply / 10, total: supply + supply / 10, hint: "", account, use: "business", reason: "" }) as unknown as Book["entries"][number]);
  return book;
};
const linesOf = (bytes: Buffer) => bytes.toString("latin1").split("\r\n");
const amounts = (line: string, from: number, count: number, width = 13) => Array.from({ length: count }, (_, i) => Number(line.slice(from + i * width, from + (i + 1) * width)));

it("간편장부 사업자의 종합소득세 파일: 장부 명세와 세금이 손으로 셈한 값과 같다", () => {
  const book = shop(), r = calculateIncome(book);
  expect(businessForms(book).find(form => form.id === "income")!.missing).toEqual([]);
  expect(ownerBlock(book, MAY)).toBeNull();
  const { bytes, filename, payable } = ownerFile(book, settings, MAY), lines = linesOf(bytes), of = (head: string) => lines.filter(line => line.startsWith(head));
  expect(filename).toBe("20260520.C110700.01");
  // 6,000만 - (2,000만 + 1,200만 + 100만 + 60만 + 40만 + 건강보험 120만) = 2,480만. 공제 450만 + 연금 240만 + 노란우산 300만 = 990만 → 과세표준 1,490만
  expect(r).toMatchObject({ income: 24_800_000, base: 14_900_000, tax: 975_000 });
  const main = of("53C110700")[0]!;
  expect([...amounts(main, 9, 2), Number(main.slice(35, 50)), main.slice(50, 55), Number(main.slice(55, 70))]).toEqual([24_800_000, 9_900_000, 14_900_000, "01500", 975_000]);
  // 자녀 25만, 표준 7만, 전자신고 1만, 연금저축 30만 → 975,000 - 630,000 = 345,000, 중간예납 50만을 빼면 155,000원 환급
  expect(of("52C110710").map(line => [line.slice(15, 18), Number(line.slice(35, 50))])).toEqual([["273", 250_000], ["284", 70_000], ["244", 10_000], ["276", 300_000]]);
  expect([r.finalTax, payable]).toEqual([345_000, -155_000]);
  const paper = of("52C115300")[0]!, detail = of("52C115400")[0]!;
  expect([paper.slice(9, 21), amounts(paper, 167, 12)]).toEqual([`40${no}`, [60_000_000, 0, 0, 60_000_000, 35_200_000, 0, 0, 35_200_000, 24_800_000, 0, 0, 24_800_000]]);
  expect(amounts(detail, 167, 23)).toEqual([60_000_000, 0, 60_000_000, 0, 20_000_000, 0, 20_000_000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 12_000_000, 0, 0, 0, 1_600_000, 15_200_000, 35_200_000]);
  expect(amounts(detail, 482, 8)).toEqual([0, 600_000, 0, 1_000_000, 0, 0, 0, 0]);
  expect([of("52C110703")[0]!.slice(176, 184), of("54C110707").length, of("53C110707")[0]!.slice(35, 45)]).toEqual(["20552303", 3, no]);
  // 설명서의 레코드 길이
  const length: Record<string, number> = { "51C110700": 400, "52C110700": 200, "53C110700": 600, "52C110703": 350, "54C110707": 150, "52C110713": 300, "52C115300": 400, "52C115400": 650 };
  for (const [head, size] of Object.entries(length)) for (const line of of(head)) expect([head, line.length]).toEqual([head, size]);
  // 한 칸이라도 다르면 알아챈다
  expect(compareOwner(bytes, r)).toBeNull();
  expect(compareOwner(bytes, { ...r, expenseTotal: 1, prepaid: 1 })).toBe("기납부세액");
});

it("단순경비율이면 32로 적고 장부 명세를 넣지 않는다", () => {
  const book = shop({ simpleRate: true });
  book.entries[0]!.supply = 20_000_000;
  const r = calculateIncome(book);
  expect(r.simple?.standard).toBeFalsy();
  expect(r.simple).not.toBeNull();
  const lines = linesOf(ownerFile(book, settings, MAY).bytes);
  expect(lines.some(line => line.startsWith("52C115"))).toBe(false);
  expect([lines[0]!.slice(336, 339), lines.find(line => line.startsWith("52C110703"))!.slice(174, 178)]).toEqual(["YNN", "0232"]);
});

it("중소기업 특별세액감면은 신청서와 한도 계산까지 넣고, 직원이 있으면 멈춘다", () => {
  const retail = (change: (book: Book) => void = () => {}) => {
    const book = shop({ relief: "small" });
    Object.assign(book.profile, { bizType: "소매업", bizItem: "문구", industryCode: "523411" });
    book.entries[0]!.supply = 110_000_000;
    change(book);
    return book;
  };
  const book = retail(), r = calculateIncome(book);
  // 소득 7,480만 - 공제 990만 = 6,490만 → 24% - 576만 = 981만 6천원, 소매업 10% = 98만 1,600원
  expect(r).toMatchObject({ income: 74_800_000, base: 64_900_000, tax: 9_816_000, relief: { kind: "small", rate: 0.1, amount: 981_600 } });
  const file = ownerFile(book, settings, MAY), lines = linesOf(file.bytes), of = (head: string) => lines.filter(line => line.startsWith(head));
  expect([Number(of("53C110700")[0]!.slice(70, 85)), file.payable]).toEqual([981_600, r.payable]);
  expect([of("52C110709")[0]!.slice(9, 45), of("92C110709")[0]!.slice(9, 45)]).toEqual([`00000131703000000000981600${no}`, "000002399990000000009816009999999999"]);
  for (const head of ["52M100400", "92M100400"]) expect([of(head).length, of(head)[0]!.length]).toEqual([1, 200]);
  expect(of("52M100400")[0]!.slice(9, 24)).toBe(`40${no}317`);
  expect(of("52M100400")[0]!.slice(64, 133)).toBe(`12 01000${"000000009816000"}${"000000000981600".repeat(2)}2025010120251231`);
  expect(of("55M100400").map(line => [line.length, line.slice(21, 41), line.slice(135, 137)])).toEqual([[200, "01012025010120251231", "12"], [200, "01022024010120241231", "12"]]);
  expect([of("95M100400")[0]!.slice(21, 25), Number(of("95M100400")[0]!.slice(157, 172))]).toEqual(["01ZZ", 100_000_000]);
  expect(ownerBlock(retail(b => { b.entries[3]!.account = "payroll"; }), MAY)).toContain("직원 수");
  expect(ownerBlock(retail(b => { b.entries[0]!.supply = 60_000_000; b.answers.pensionSavings = 6_000_000; }), MAY)).toBeNull();
});

it("손실이 난 해는 음수로 적고 남은 손실을 이월결손금 명세서에 남긴다", () => {
  const book = shop();
  book.entries[0]!.supply = 30_000_000;
  // 3,000만 - 3,520만 = 520만원 손실. 세금은 0원이고 중간예납 50만원을 돌려받는다.
  const r = calculateIncome(book), file = ownerFile(book, settings, MAY), lines = linesOf(file.bytes), of = (head: string) => lines.filter(line => line.startsWith(head));
  expect([r.income, r.loss, r.tax, file.payable]).toEqual([0, 5_200_000, 0, -500_000]);
  expect([...amounts(of("53C110700")[0]!, 9, 1), Number(of("53C110700")[0]!.slice(35, 50))]).toEqual([0, 0]);
  for (const head of ["52C110705", "92C110705"]) expect(of(head)[0]!.slice(11, 86)).toBe(`-00000005200000${"0".repeat(60)}`);
  expect(of("52C110706").map(line => [line.length, line.slice(9, 15), amounts(line, 15, 6, 15)])).toEqual([[200, "402025", [5_200_000, 0, 0, 0, 0, 5_200_000]]]);
  expect(amounts(of("52C110703")[0]!, 184, 3)).toEqual([30_000_000, 35_200_000, -5_200_000]);
  expect(amounts(of("52C115300")[0]!, 167, 12).at(-1)).toBe(-5_200_000);
  expect(of("52C110710")).toEqual([]);
});

it("명세가 더 필요한 신고와 맞지 않는 가족은 까닭을 말하고 멈춘다", () => {
  const why = (answers: Partial<Book["answers"]>, change: (book: Book) => void = () => {}) => { const book = shop(answers); change(book); return ownerBlock(book, MAY); };
  expect(why({ wageGross: 30_000_000, wageTax: 0 })).toContain("월급");
  expect(why({ otherIncome: 5_000_000, otherTax: 1_000_000 })).toContain("강연료");
  expect(why({ carriedLoss: 1_000_000 })).toContain("손실");
  expect(why({ relief: "startup" }, book => { Object.assign(book.profile, { birth: "1995-03-01", bizItem: "한식" }); })).toContain("창업");
  expect(why({}, book => { book.profile.industryCode = "701201"; })).toContain("임대");
  expect(why({ dependents: null })).toContain("빈칸");
  expect(ownerBlock(shop(), "2026-04-30")).toContain("5월 1일");
  // 기한이 지나도 돌려받는 신고는 만들고, 낼 세금이 있으면 까닭을 말한다.
  expect(ownerBlock(shop(), "2026-06-02")).toBeNull();
  expect(ownerBlock(shop({ incomePrepaid: 0 }), "2026-06-02")).toContain("기한");
  const family = { ...settings.family, "owner-2": { ...settings.family["owner-2"], idNo: "1807073456789" } };
  expect(() => ownerFile(shop(), { ...settings, family }, MAY)).toThrow("자녀 수가");
  expect(() => ownerFile(shop(), { ...settings, home: "" }, MAY)).toThrow("집 주소");
});
