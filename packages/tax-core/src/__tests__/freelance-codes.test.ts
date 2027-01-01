import { expect, it } from "vitest";
import { FREELANCE_CODES, calculatePersonal, createPersonalBook, simpleExpense, standardExpense, personalQuestions, type PersonalBook } from "../index";

it("고시의 인적용역 업종 39개를 모두 고를 수 있다", () => {
  expect(new Set(FREELANCE_CODES.map(item => item.code)).size).toBe(39);
  expect(FREELANCE_CODES[1]).toEqual({ code: "940909", label: "그 밖의 프리랜서", base: 64.1, over: 49.7, standard: 17.4 });
});
it("업종마다 다른 비율로 비용을 뺀다", () => {
  // 간병인: 4,000만 × 80.2% + 1,000만 × 72.3%, 캐디 74.3%, 가수 13.5%
  expect([simpleExpense(50_000_000, "940912"), simpleExpense(20_000_000, "940914"), simpleExpense(20_000_000, "940304")]).toEqual([39_310_000, 14_860_000, 2_700_000]);
});
it("작년 수입이 3,600만원 이상이면 기준경비율로 셈한다", () => {
  // 개발자 5,000만: 5,000 × 20.9% = 1,045만. 단순경비율 소득 1,922만 × 2.8 = 5,381만원보다 적다
  expect(standardExpense(50_000_000, "940926")).toBe(10_450_000);
  // 지난해 7,500만원 이상이면 절반 (시행령 제143조③1다 단서)
  expect(standardExpense(50_000_000, "940926", true)).toBe(5_225_000);
  // 간병인 5,000만: 단순경비율 소득 1,069만 × 2.8 = 2,993만 2천원이 상한이라 비용은 2,006만 8천원
  expect(standardExpense(50_000_000, "940912")).toBe(20_068_000);
  const book = createPersonalBook("2026-03-01");
  Object.assign(book.answers, { job: "freelancer", freelanceCode: "940926", bigFreelance: true });
  book.pays.push({ id: "p", docIds: [], kind: "freelance", date: `${book.year}-07-01`, payer: "가상회사", gross: 50_000_000, tax: 1_500_000, pension: 0, health: 0, employment: 0 });
  const r = calculatePersonal(book);
  expect([r.simpleOk, r.freelanceIncome]).toEqual([false, 39_550_000]);
  expect(r.reviewReasons.some(text => text.includes("기준경비율"))).toBe(true);
});

it("기준경비율에 영수증이 있는 임차료·인건비·재료비를 더하고, 수입을 넘기지 않는다 (시행령 제143조③1)", () => {
  // 개발자 5,000만: 적은 1,000만 + 20.9%인 1,045만, 복식부기 의무자는 절반인 522만 5천원
  expect([standardExpense(50_000_000, "940926", false, 10_000_000), standardExpense(50_000_000, "940926", true, 10_000_000)]).toEqual([20_450_000, 15_225_000]);
  expect([39_549_999, 39_550_000, 39_550_001].map(costs => standardExpense(50_000_000, "940926", false, costs))).toEqual([49_999_999, 50_000_000, 50_000_000]);
  // 간병인은 소득 상한 덕에 이미 2,006만 8천원을 뺀다. 적은 돈과 34%의 합이 그보다 클 때만 더 줄어든다.
  expect([3_068_000, 3_068_001].map(costs => standardExpense(50_000_000, "940912", false, costs))).toEqual([20_068_000, 20_068_001]);
  const of = (freelanceCosts: number | null, bigFreelance: boolean) => {
    const book = createPersonalBook("2026-03-01");
    Object.assign(book.answers, { job: "freelancer", freelanceCode: "940926", bigFreelance, freelanceCosts });
    book.pays.push({ id: "p", docIds: [], kind: "freelance", date: `${book.year}-07-01`, payer: "가상회사", gross: 30_000_000, tax: 900_000, pension: 0, health: 0, employment: 0 });
    return calculatePersonal(book);
  };
  expect(of(null, true).freelanceIncome - of(5_000_000, true).freelanceIncome).toBe(5_000_000);
  // 단순경비율에는 이미 들어 있어 더하지 않는다.
  expect(of(5_000_000, false).freelanceExpense).toBe(of(null, false).freelanceExpense);
});
it("영수증에 업종이 둘이면 수입이 큰 일부터 보여 주고 고르게 한다", () => {
  const book = createPersonalBook("2026-04-01");
  book.answers.job = "freelancer";
  for (const [id, industry, gross] of [["a", "940926", 9_000_000], ["b", "940903", 8_000_000], ["c", "940903", 3_000_000]] as const)
    book.pays.push({ id, docIds: [], kind: "freelance", date: "2025-07-01", payer: id, gross, tax: gross * 0.03, pension: 0, health: 0, employment: 0, industry } as PersonalBook["pays"][number]);
  const question = personalQuestions(book).find(({ key }) => key === "freelanceCode")!;
  expect(question.title).toBe("어떤 일의 수입이 가장 커요?");
  expect(question.detail).toContain("학원 강사·과외 11,000,000원, 개발자·소프트웨어 9,000,000원");
  expect(question.options!.map(({ value }) => value).slice(0, 2)).toEqual(["940903", "940926"]);
  expect(question.options!.length).toBe(FREELANCE_CODES.length);
});
it("지난해 영수증이 있으면 묻지 않고 기준경비율로 셈하고, 장부 없는 가산세를 금액으로 알린다", () => {
  const book = createPersonalBook("2026-03-01"), year = book.year;
  Object.assign(book.answers, { job: "freelancer", freelanceCode: "940926" });
  const pay = { docIds: [], kind: "freelance" as const, payer: "가상회사", tax: 0, pension: 0, health: 0, employment: 0 };
  book.pays.push({ ...pay, id: "p", date: `${year}-07-01`, gross: 50_000_000 });
  const asks = () => personalQuestions(book, calculatePersonal(book)).some(item => item.key === "bigFreelance");
  expect([calculatePersonal(book).simpleOk, asks()]).toEqual([true, true]);
  book.pays.push({ ...pay, id: "last", date: `${year - 1}-07-01`, gross: 40_000_000 });
  let r = calculatePersonal(book);
  expect([r.simpleOk, asks()]).toEqual([false, false]);
  // 소득이 모두 프리랜서 소득이면 산출세액의 20%다 (소득세법 제81조의5).
  const won = Math.floor(r.tax * 0.2).toLocaleString("ko-KR");
  expect(r.reviewReasons.join()).toContain(`${year - 1}년 수입이 4,800만원 이상이면 장부를 쓰지 않은 가산세 ${won}원`);
  book.pays.at(-1)!.gross = 48_000_000;
  r = calculatePersonal(book);
  expect(r.reviewReasons.join()).toContain(`${year - 1}년 수입이 4,800만원 이상이라 장부를`);
  // 직접 고른 답이 먼저다.
  book.answers.bigFreelance = false;
  expect(calculatePersonal(book).simpleOk).toBe(true);
});
