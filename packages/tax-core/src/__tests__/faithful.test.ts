import { expect, test } from "vitest";
import { buildSavings, businessForms, calculateIncome, createBook, type Answers, type Entry } from "../index";

const shop = (total: number, answers: Partial<Answers>, year = 2026) => {
  const book = createBook("2027-01-01");
  book.profile.taxpayer = "exempt";
  book.period = { year, half: 2 };
  book.entries = [{ id: "s", docIds: [], date: `${year}-05-01`, merchant: "합성", direction: "sale", evidence: "invoice", account: "sales",
    use: "business", reason: "", supply: total, vat: 0, total } as Entry];
  Object.assign(book.answers, { selfFiling: false }, answers);
  return book;
};
const spent = { faithful: true, rentPaid: 12_000_000, medicalFamily: 3_000_000, educationChild: 4_000_000 };

// 조세특례제한법 제122조의3, 농어촌특별세법 제5조①1
test("월세 17%, 의료비는 소득 3%를 넘는 몫, 교육비는 한도까지 15%를 빼고 농어촌특별세 20%를 더한다", () => {
  const r = calculateIncome(shop(40_000_000, spent));
  expect(r.tax).toBe(4_515_000);
  // 월세 1,000만원 × 17%, (300만 − 120만) + 300만 = 480만원 × 15%
  expect(r.credits).toMatchObject({ rent: 1_700_000, care: 720_000, standard: 0, total: 2_420_000 });
  expect(r.ruralTax).toBe(484_000);
  expect(r.payable).toBe(4_515_000 - 2_420_000 + 484_000);
  // 2027년부터 월세 한도 1,400만원 (법률 제22152호 부칙 제55조)
  expect(calculateIncome(shop(40_000_000, { faithful: true, rentPaid: 20_000_000 }, 2027)).credits.rent).toBe(2_380_000);
  // 의료비·교육비 72만원까지 더하면 최저한세까지 남은 293만 4,750원에서 멈춘다.
  expect(calculateIncome(shop(40_000_000, { ...spent, rentPaid: 20_000_000 }, 2027)).credits.rent).toBe(2_214_750);
});

test("월세는 소득 4,500만원까지 17%, 7천만원까지 15%, 넘으면 없다", () => {
  const rent = (income: number) => calculateIncome(shop(income, { faithful: true, rentPaid: 10_000_000 })).credits.rent;
  expect([45_000_000, 45_000_001, 70_000_000, 70_000_001].map(rent)).toEqual([1_700_000, 1_500_000, 1_500_000, 0]);
});

test("본인 의료비는 한도 없이, 가족 의료비는 700만원까지만 센다", () => {
  const base = (answers: Partial<Answers>) => calculateIncome(shop(100_000_000, { faithful: true, ...answers })).credits.careBase;
  expect(base({ medicalFamily: 30_000_000 })).toBe(7_000_000);
  expect(base({ medicalSelf: 30_000_000 })).toBe(27_000_000);
  expect(base({ medicalSelf: 5_000_000, medicalFamily: 1_000_000 })).toBe(3_000_000);
});

test("쓴 돈이 적으면 표준세액공제 12만원이 이기고, 성실사업자가 아니면 7만원이다", () => {
  const small = calculateIncome(shop(40_000_000, { faithful: true, rentPaid: 800_000 }));
  // 13만 6천원에서 농어촌특별세를 빼면 10만 8,800원이라 12만원보다 적다.
  expect(small.credits).toMatchObject({ rent: 0, standard: 120_000 });
  expect(small.ruralTax).toBe(0);
  expect(calculateIncome(shop(40_000_000, { ...spent, faithful: false })).credits).toMatchObject({ rent: 0, care: 0, standard: 70_000 });
});

test("최저한세 아래로는 내려가지 않는다", () => {
  const r = calculateIncome(shop(10_000_000, { faithful: true, rentPaid: 10_000_000, selfFiling: true }));
  expect(r.tax).toBe(510_000);
  expect(r.credits).toMatchObject({ rent: 331_500, efile: 0 });
  expect(r.finalTax).toBe(178_500);
  expect(r.ruralTax).toBe(66_300);
});

test("신고서 줄을 더하면 낼 세금이 되고, 한 번 답하면 다시 권하지 않는다", () => {
  const book = shop(40_000_000, spent);
  const lines = businessForms(book).find(form => form.id === "income")!.lines as { label: string; amount?: number }[];
  const of = (label: string) => lines.find(line => line.label.startsWith(label))?.amount;
  expect(of("이미 낸 세금을 빼기 전")! + of("농어촌특별세")!).toBe(of("낼 세금"));
  expect(buildSavings(book, "2027-01-01").some(item => item.id === "faithful")).toBe(false);
  const tip = buildSavings(shop(40_000_000, {}), "2027-01-01").find(item => item.id === "faithful")!;
  // 월 50만원 × 12 × 17% = 102만원에서 농어촌특별세 20%와 원래 받던 표준공제 7만원을 뺀다.
  expect(tip.amount).toBe(1_020_000 - 204_000 - 70_000);
  expect(buildSavings(shop(80_000_000, {}), "2027-01-01").find(item => item.id === "faithful")!.amount).toBe(50_000);
});

test("둘 다 받으면 농어촌특별세만 늘 때는 월세나 의료비·교육비 하나만 받는다", () => {
  const owed = (rentPaid: number) => {
    const r = calculateIncome(shop(18_000_000, { faithful: true, medicalSelf: 4_000_000, rentPaid, pensionSavings: 6_000_000 }));
    return { rent: r.credits.rent, care: r.credits.care, owed: r.finalTax + r.ruralTax };
  };
  expect(owed(0)).toEqual({ rent: 0, care: 519_000, owed: 103_800 });
  // 51만원 × 20%가 51만 9천원 × 20%보다 적다.
  expect(owed(3_000_000)).toEqual({ rent: 510_000, care: 0, owed: 102_000 });
  expect(owed(6_000_000)).toEqual(owed(0));
});
