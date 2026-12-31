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
