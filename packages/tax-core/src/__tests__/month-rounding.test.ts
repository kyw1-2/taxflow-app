import { expect, test } from "vitest";
import { calculateVat, createBook, type Entry } from "../index";
import { efileBlock } from "../../../../services/api/src/efile";

/** 8,900원짜리 300건. 건마다 부가세 809원, 공급가액 8,091원으로 끊은 월 합계다. */
const shop = (sale: Partial<Entry>) => {
  const book = createBook("2026-12-31");
  book.period = { year: 2026, half: 2 };
  Object.assign(book.profile, { name: "합성가게", owner: "예시", address: "합성시", phone: "0200000000", bizNo: "1234567891", industryCode: "523132", bizType: "소매업", bizItem: "잡화",
    openDate: "2024-01-01", taxpayer: "general" });
  Object.assign(book.answers, { consumerFacing: true, vehicle: "passenger" });
  book.entries = [{ id: "s", docIds: ["d"], date: "2026-10-31", merchant: "홈택스 현금영수증", direction: "sale", evidence: "cash_receipt", account: "sales", use: "business", reason: "",
    supply: 8_091 * 300, vat: 809 * 300, total: 8_900 * 300, ...sale } as Entry];
  return book;
};
const month = { sales: { source: "국세청", month: true } } as unknown as Partial<Entry>;

test("월 합계 매출은 건마다 끊은 끝수가 쌓여도 발행세액공제를 받고 신고 파일을 만든다", () => {
  const book = shop(month), vat = calculateVat(book);
  expect(vat.review.filter(reason => reason.includes("보류") || reason.includes("세액 합계로 추정"))).toEqual([]);
  expect(vat.lines["3"]).toMatchObject({ supply: 2_427_300, vat: 242_730 });
  expect(vat.lines["20"]!.vat).toBe(Math.floor(2_670_000 * 0.013));
  expect(efileBlock(book, "2027-01-10")).toBeNull();
});

test("면세가 섞였거나 한 건짜리인데 10%가 아니면 그대로 확인을 부탁한다", () => {
  expect(calculateVat(shop({ ...month, supply: 2_470_000, vat: 200_000 })).review.join()).toContain("보류");
  expect(efileBlock(shop({}), "2027-01-10")).not.toBeNull();
});

test("지난 매출이 장부에 없다는 것은 할 일로 세지 않고, 공제 조건만 알린다", () => {
  const vat = calculateVat(shop(month));
  expect(vat.review).toEqual([]);
  expect(vat.notes).toEqual(["카드 매출 공제는 2025년 매출이 10억원 이하일 때 받아요. 2026년 상반기 신고 때 카드 매출 공제를 996만원 넘게 받았다면 넘은 만큼 줄어요."]);
});
