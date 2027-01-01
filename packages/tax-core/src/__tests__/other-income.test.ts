import { expect, it } from "vitest";
import { incomeBlock, incomeFile, isBizNo } from "../../../../services/api/src/efile-income";
import { calculatePersonal, createBook, createPersonalBook, extractDocument, ingestExtraction, ingestPersonal, personalForms, personalQuestions, personalSavings, yearTax, type PersonalBook } from "../index";

const biz = (nine: string) => Array.from({ length: 10 }, (_, d) => nine + d).find(isBizNo)!;
const MAY = "2026-05-10";
const book = (...pays: [kind: "yearly" | "freelance" | "other", gross: number, tax: number, cost?: number][]): PersonalBook => {
  const made = createPersonalBook(MAY);
  Object.assign(made.person, { name: "홍길동", mobile: "010-1234-5678", address: "서울특별시 예시구 가상로 1" });
  Object.assign(made.answers, { job: pays.some(([kind]) => kind === "freelance") ? "freelancer" : "employee", freelanceCode: "940926", bigFreelance: false, spouse: false, olderChildren: 0, youngerChildren: 0,
    parents: 0, siblings: 0, elder: 0, disabled: 0, woman: false, married: false, smallCompany: "no", noHouse: true });
  made.pays = pays.map(([kind, gross, tax, cost], i) => ({ id: `p${i}`, docIds: [], kind, date: "2025-12-31", payer: `가상${i}`, payerNo: biz(`12345678${i}`), gross, tax,
    ...(kind === "yearly" && { settledTax: tax }), ...(cost !== undefined && { cost }), pension: 0, health: 0, employment: 0 }));
  return made;
};
const cells = (b: PersonalBook) => incomeFile(b, { idNo: "9001011234567", hometaxId: "example01" }, MAY).bytes.toString("latin1").split("\r\n");

it("국세청 사례(2025년 귀속): 급여 6천만원과 원고료 4천만원이면 종합소득금액 63,250,000원", () => {
  const b = book(["yearly", 60_000_000, 3_000_000], ["other", 40_000_000, 3_200_000, 24_000_000]);
  const r = calculatePersonal(b);
  expect(r).toMatchObject({ filing: "income_tax", wageIncome: 47_250_000, income: 63_250_000, withheld: 6_200_000, other: { income: 16_000_000, joined: true, must: true } });
  // 300만원을 넘으면 합치지 않겠다고 해도 합친다. 필요경비를 모르면 60%다.
  b.answers.otherJoin = false;
  delete b.pays[1]!.cost;
  expect(calculatePersonal(b).income).toBe(63_250_000);
  // 신고 파일: 기타소득은 60, 기납부세액은 다섯 번째 원천징수 칸
  const rows = cells(b), other = rows.find(row => row.startsWith("52C11070460"))!;
  expect([other.slice(11, 17), other.slice(77, 87), other.slice(90, 142)]).toEqual(["000001", biz("123456781"), "0000040000000" + "0000024000000" + "0000016000000" + "0000003200000"]);
  expect(rows.filter(row => row.startsWith("52C110705")).map(row => [row.slice(9, 11), Number(row.slice(11, 26))])).toEqual([["50", 47_250_000], ["60", 16_000_000]]);
  expect(rows.find(row => row.startsWith("52C110713"))!.slice(100, 165)).toBe("0000003000000" + "0".repeat(26) + "0000003200000" + "0000006200000");
  expect(personalForms(b)[0]!.lines.find(row => row.label.startsWith("강연료"))!.amount).toBe(16_000_000);
});

it("월급이 있고 300만원 이하면 그대로 두고, 합치면 돌려받을 돈을 알려 준다", () => {
  const b = book(["yearly", 30_000_000, 682_500], ["other", 5_000_000, 400_000, 3_000_000]);
  const apart = calculatePersonal(b);
  // 과세표준 1,875만 → 1,552,500 - 근로소득공제 74만 - 표준 13만
  expect(apart).toMatchObject({ filing: "year_end", finalTax: 682_500, withheld: 682_500, other: { joined: false } });
  const card = personalSavings(b, MAY).find(item => item.id === "other-income")!;
  b.answers.otherJoin = true;
  const joined = calculatePersonal(b);
  // 과세표준 2,075만 → 1,852,500 - 74만 - 13만 - 전자신고 1만 = 972,500. 이미 뗀 1,082,500원과의 차이
  expect(joined).toMatchObject({ filing: "income_tax", finalTax: 972_500, withheld: 1_082_500, refund: 110_000 });
  expect([card.amount, yearTax(apart) - yearTax(joined)]).toEqual([110_000, 110_000]);
  expect(personalSavings(b, MAY).some(item => item.id === "other-income")).toBe(false);
  expect(incomeBlock(b, MAY)).toBeNull();
  // 세율이 높은 사람은 권하지 않고 까닭을 적는다.
  const high = book(["yearly", 100_000_000, 9_000_000], ["other", 5_000_000, 400_000]);
  expect(personalSavings(high, MAY).some(item => item.id === "other-income")).toBe(false);
  expect(calculatePersonal(high).reviewReasons.some(reason => reason.startsWith("강연료·원고료는 이미"))).toBe(true);
});

it("어차피 5월에 신고하면 나은 쪽을 고르고, 세금을 안 뗀 작은 돈은 세지 않는다", () => {
  const b = book(["freelance", 10_000_000, 300_000], ["other", 2_000_000, 160_000], ["other", 125_000, 0]);
  expect(calculatePersonal(b)).toMatchObject({ withheld: 460_000, other: { gross: 2_000_000, income: 800_000, joined: true, must: false } });
  // 강연료만 받았으면 합쳐 신고해 돌려받는다.
  const only = book(["other", 5_000_000, 400_000]);
  only.answers.job = null;
  expect(personalQuestions(only)[0]!.options!.at(-1)!.value).toBe("other");
  expect(calculatePersonal(only)).toMatchObject({ ready: true, filing: "income_tax", finalTax: 0, refund: 400_000 });
});

it("영수증이 없으면 통장에 받은 돈으로 어림하고 신고 파일은 막는다", () => {
  const b = book(["yearly", 30_000_000, 682_500]);
  Object.assign(b.answers, { otherNet: 4_560_000, otherJoin: true });
  expect(calculatePersonal(b).other).toMatchObject({ gross: 5_000_000, cost: 3_000_000, tax: 400_000, guess: true, joined: true });
  expect(incomeBlock(b, MAY)).toContain("기타소득 원천징수영수증");
});

it("기타소득 원천징수영수증을 읽고, 사업 장부에는 급여로 넣지 않는다", () => {
  const page = ["[√] 기타소득 원천징수영수증 [ ] 기타소득 지급명세서", "징수의무자 법인명(상호) 가상출판 사업자등록번호 123-45-67890", "귀속연도 2025년",
    "2025 11 03 2025 11 5,000,000 0 3,000,000 2,000,000 20% 400,000 40,000 440,000", "2025 12 05 2025 12 1,000,000 0 600,000 400,000 20% 80,000 8,000 88,000"];
  const found = extractDocument([page, page]);
  expect([found.type, found.pay?.gross, found.pay?.cost, found.pay?.tax, found.check]).toEqual(["other_statement", 6_000_000, 3_600_000, 480_000, undefined]);
  const b = createPersonalBook(MAY);
  const { doc } = ingestPersonal(b, found, "d1", MAY);
  expect([doc.status, b.pays[0]!.kind, b.pays[0]!.cost, b.person.company]).toEqual(["done", "other", 3_600_000, ""]);
  const shop = createBook(MAY);
  expect(ingestExtraction(shop, found, "d1", MAY).doc.status).toBe("done");
  expect(shop.pastAnswers?.[2025] ?? shop.answers).toMatchObject({ otherIncome: 2_400_000, otherTax: 480_000 });
  expect(shop.entries).toEqual([]);
});
