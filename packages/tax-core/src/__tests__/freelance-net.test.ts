import { expect, it } from "vitest";
import { incomeBlock } from "../../../../services/api/src/efile-income";
import { calculatePersonal, createDemoPersonal, createPersonalBook, extractDocument, ingestPersonal, personalForms, personalQuestions, type PersonalBook } from "../index";

const book = (job: "employee" | "freelancer" | "both", freelanceNet: number | null): PersonalBook => {
  const made = createPersonalBook("2026-05-10");
  made.year = 2025;
  Object.assign(made.answers, { job, freelanceNet });
  return made;
};
const keys = (b: PersonalBook) => personalQuestions(b).filter(q => !q.group).map(q => q.key);

it("3.3% 소득자는 통장에 받은 돈만으로 어림할 수 있다", () => {
  expect(keys(book("freelancer", null))).toEqual(["freelanceNet"]);
  // 1,000만원에서 소득세 30만원과 지방소득세 3만원을 떼면 967만원이 들어온다.
  const b = book("freelancer", 9_670_000);
  expect(calculatePersonal(b)).toMatchObject({ ready: true, freelanceGuess: true, freelance: 10_000_000, withheld: 300_000, filing: "income_tax" });
  expect(keys(b)).toEqual(["freelanceCode", "bigFreelance"]);
  expect(incomeBlock(b, "2026-05-10")).toContain("원천징수영수증");
});

it("받은 돈이 없거나 회사원이면 쓰지 않는다", () => {
  expect(calculatePersonal(book("freelancer", 0))).toMatchObject({ ready: false, freelanceGuess: false });
  expect(calculatePersonal(book("employee", 9_670_000))).toMatchObject({ freelance: 0, freelanceGuess: false });
  // 이 답이 없던 때 저장한 장부
  const old = book("freelancer", null);
  delete old.answers.freelanceNet;
  expect(calculatePersonal(old).refund).toBe(0);
});

it("영수증을 올리면 영수증 금액만 쓴다", () => {
  const b = book("freelancer", 9_670_000);
  const pay = { ...createDemoPersonal("2026-05-10").pays[0]!, kind: "freelance" as const, date: "2025-12-31", gross: 4_000_000, tax: 120_000, pension: 0, health: 0, employment: 0 };
  delete (pay as { check?: string }).check;
  b.pays = [pay];
  expect(calculatePersonal(b)).toMatchObject({ freelance: 4_000_000, withheld: 120_000, freelanceGuess: false });
  expect(keys(b)).not.toContain("freelanceNet");
});

it("월급 자료를 올려도 3.3% 수입이 있다는 답은 남는다", () => {
  const slip = ["급여명세서", "회사명 예시상사", "지급일 2025-11-25", "지급합계 3,000,000", "소득세 74,350", "국민연금 135,000"];
  for (const [job, net] of [["both", null], ["both", 967_000], ["freelancer", 967_000]] as const) {
    const b = book(job, net);
    ingestPersonal(b, extractDocument([slip]), "d", "2026-05-10");
    expect(b.pays, "명세서를 읽었다").toHaveLength(1);
    expect(b.answers.job).toBe("both");
    expect(calculatePersonal(b).freelance).toBe(net ? 1_000_000 : 0);
    expect(keys(b).includes("freelanceNet")).toBe(!net);
  }
});

it.each([2025, 2026])("%i년 소득 자료를 한쪽만 올려도 선택한 소득 종류를 보존한다", year => {
  const b = book("both", null);
  b.year = year;
  const free = extractDocument([["거주자의 사업소득 원천징수영수증", `귀속연도 ${year}년`, "징수의무자 법인명 합성물결",
    `지급일 ${year}-03-31`, "지급총액 10,000,000 소득세 300,000 지방소득세 30,000"]]);
  ingestPersonal(b, free, "free", `${year}-12-31`);
  expect(calculatePersonal(b).freelance).toBe(10_000_000);
  expect.soft(b.answers.job).toBe("both");
  expect.soft(keys(b)).toContain("gross");

  const employee = book("employee", 967_000);
  employee.year = year;
  const wage = extractDocument([["급여명세서", "회사명 합성담장", `지급일 ${year}-11-25`, "지급합계 3,000,000", "소득세 74,350", "국민연금 135,000"]]);
  ingestPersonal(employee, wage, "wage", `${year}-12-31`);
  expect(calculatePersonal(employee)).toMatchObject({ gross: 36_000_000, freelance: 0, filing: "year_end" });
});

it("둘 다라고 답하면 금액을 적기 전에도 5월 신고로 안내한다", () => {
  const b = book("both", null);
  b.answers.gross = 30_000_000;
  expect(calculatePersonal(b).filing).toBe("income_tax");
  b.answers.freelanceNet = 0;
  expect(calculatePersonal(b).filing).toBe("year_end");
});

it("어림한 수입으로는 인쇄할 신고서를 만들지 않는다", () => {
  expect(personalForms(book("freelancer", 9_670_000)).map(f => [f.id, f.estimateOnly])).toEqual([["income-simple", true]]);
});

it("지급별 전체 공제율을 확인했을 때만 순액을 어림한다", () => {
  const b = book("freelancer", 9_780_000);
  b.year = 2027;
  expect(calculatePersonal(b).freelanceNetHeld).toBe(true);
  b.answers.freelanceNetRate = "2.2";
  expect(personalQuestions(book("freelancer", null))[0]!.title).toContain("3.3%");
  expect(calculatePersonal(b)).toMatchObject({ freelance: 10_000_000, withheld: 200_000 });
  // 보험 모집은 3.3% 그대로다.
  Object.assign(b.answers, { freelanceNet: 9_670_000, freelanceCode: "940906", freelanceNetRate: "3.3" });
  expect(calculatePersonal(b)).toMatchObject({ freelance: 10_000_000, withheld: 300_000 });
});

it("2027년 영수증은 2% 세율도 맞는 것으로 읽는다", () => {
  const read = (year: number, tax: string, local: string, code = "940926") => extractDocument([["거주자의 사업소득 원천징수영수증", `귀속연도 ${year}년`, `업종구분 ${code}`, "징수의무자 법인명 (주)가나", "사업자등록번호 220-81-62517",
    `지급일 ${year}-03-31`, `지급총액 10,000,000 소득세 ${tax} 지방소득세 ${local}`]]);
  expect(read(2027, "200,000", "20,000")).toMatchObject({ type: "freelance_statement", pay: { gross: 10_000_000, tax: 200_000 } });
  expect(read(2027, "200,000", "20,000").check).toBeFalsy();
  expect(read(2027, "300,000", "30,000", "940906").check).toBeFalsy();
  expect(read(2026, "200,000", "20,000").check).toBeTruthy();
});
