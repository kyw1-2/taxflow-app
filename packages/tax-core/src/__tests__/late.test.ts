import { expect, it } from "vitest";
import { calculateIncome, latePersonal, calculatePersonal, calculateVat, createDemoBook, createDemoPersonal, lateFiling, lateIncome, lateVat } from "../index";

it("기한 후 신고는 1주일 75%, 한 달 50%, 석 달 30%, 여섯 달 20%를 깎는다", () => {
  const at = (today: string) => lateFiling(1_000_000, "2027-05-31", today);
  expect(at("2027-05-31")).toBeNull();
  expect(at("2027-06-01")).toEqual({ until: "2027-06-07", cut: 75, penalty: 50_000 + 220 });
  expect(at("2027-06-07")).toMatchObject({ cut: 75 });
  expect(at("2027-06-08")).toMatchObject({ until: "2027-06-30", cut: 50, penalty: 100_000 + 1_760 });
  expect(at("2027-07-01")).toMatchObject({ until: "2027-08-31", cut: 30 });
  expect(at("2027-11-30")).toMatchObject({ until: "2027-11-30", cut: 20 });
  expect(at("2027-12-01")).toBeNull();
  // 1주일 75%는 2027년에 신고하는 것부터다.
  expect(lateFiling(1_000_000, "2026-12-30", "2026-12-31")).toMatchObject({ until: "2027-01-30", cut: 50 });
  expect(lateFiling(1_000_000, "2026-12-30", "2027-01-02")).toMatchObject({ until: "2027-01-06", cut: 75 });
});

it("돌려받을 세금이면 가산세가 없고, 전자신고 공제는 되돌려 셈한다", () => {
  expect(lateFiling(-300_000, "2027-01-25", "2027-02-01")).toMatchObject({ penalty: 0 });
  const book = createDemoBook("2026-12-31"), vat = calculateVat(book);
  const owed = vat.payable + vat.lines["57"]!.vat;
  expect(vat.lines["57"]!.vat).toBeGreaterThan(0);
  expect(lateVat(vat, "2027-01-25", "2027-01-26")!.penalty).toBe(Math.floor(Math.floor(owed * 20 / 100) * 25 / 100) + Math.floor(owed * 22 / 100_000));
  // 기한을 연장받아 적은 신고일이 아직 남았으면 늦은 것이 아니다.
  expect(lateVat({ ...vat, filingDate: "2027-02-25" }, "2027-01-25", "2027-02-01")).toBeNull();
});

it("복식부기 의무자는 낼 세금이 없어도 매출의 0.07%", () => {
  const book = createDemoBook("2026-12-31"); book.profile.bizItem = "세무사"; book.answers.incomePrepaid = 90_000_000;
  const income = calculateIncome(book);
  expect(lateIncome(book, income, "2027-06-20")!.penalty).toBe(Math.floor(Math.floor(income.revenue * 7 / 10_000) / 2));
});

it("개인은 낼 세금을 알 때만 가산세를 말하고, 환급은 여섯 달 뒤에도 알린다", () => {
  const result = { ...calculatePersonal(createDemoPersonal("2026-12-31")), year: 2026, ready: true, filing: "income_tax" as const, paidUnknown: false, refund: -480_000 };
  result.credits = { ...result.credits, efile: 20_000 };
  expect(latePersonal(result, "2027-05-31")).toBeNull();
  expect(latePersonal(result, "2027-06-07")).toEqual({ until: "2027-06-07", cut: 75, penalty: 25_000 + 770 });
  expect(latePersonal(result, "2027-12-20")).toBeNull();
  expect(latePersonal({ ...result, paidUnknown: true }, "2027-06-07")).toBeNull();
  expect(latePersonal({ ...result, refund: 300_000 }, "2028-03-01")).toMatchObject({ penalty: 0 });
  expect(latePersonal({ ...result, filing: "year_end" }, "2027-06-07")).toBeNull();
});
