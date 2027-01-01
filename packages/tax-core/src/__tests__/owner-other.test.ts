import { expect, test } from "vitest";
import { businessForms, calculateIncome, createBook, ingestExtraction, removeDoc, type Book, type Extraction } from "../index";

const owner = (sales: number, costs: number, answers: Partial<Book["answers"]> = {}): Book => {
  const book = createBook("2026-12-31");
  book.profile.taxpayer = "exempt";
  Object.assign(book.answers, { selfFiling: false }, answers);
  for (const [i, [direction, total]] of ([["sale", sales], ["purchase", costs]] as const).entries()) if (total) book.entries.push({
    id: `e${i}`, docIds: ["d"], date: "2026-08-01", merchant: "가상상점", merchantNo: "", direction, evidence: "invoice", supply: total, vat: 0, total, hint: "",
    account: direction === "sale" ? "sales" : "goods", use: "business", reason: "",
  } as unknown as Book["entries"][number]);
  return book;
};
const receipt = (gross: number, cost: number, tax: number, date = "2026-09-01"): Extraction => ({
  type: "other_statement", taxYear: 2026, evidence: "etc", merchant: "", date, supply: 0, vat: 0, total: 0, hint: "",
  pay: { payer: "가상대학", gross, cost, tax, pension: 0, health: 0, employment: 0 },
});

test("300만원을 넘는 강연료는 사업소득과 합치고, 미리 뗀 세금을 뺀다", () => {
  const r = calculateIncome(owner(30_000_000, 10_000_000, { otherIncome: 16_000_000, otherTax: 3_200_000 }));
  // 2,000만 + 1,600만 - 150만 = 3,450만 → 517.5만 - 126만 = 391.5만, 표준 7만
  expect(r).toMatchObject({ income: 36_000_000, businessIncome: 20_000_000, base: 34_500_000, tax: 3_915_000, finalTax: 3_845_000, payable: 645_000, other: { joined: true } });
  // 감면과 가산세는 사업소득의 몫만
  expect(r.ownTax).toBe(3_915_000 - 1_740_000);
  const form = businessForms(owner(30_000_000, 10_000_000, { otherIncome: 16_000_000, otherTax: 3_200_000 })).find(f => f.id === "income")!;
  expect(form.lines.find(l => l.label.startsWith("기타소득금액"))!.amount).toBe(16_000_000);
  expect(form.lines.find(l => l.no === "32")!.label).toBe("이미 낸 세금(중간예납·강연료에서 뗀 소득세)");
});

test("300만원까지는 덜 내는 쪽을 고르고, 떼지 않은 돈은 꼭 합친다", () => {
  const small = { otherIncome: 2_000_000, otherTax: 400_000 };
  // 15% 구간이면 합치는 편이 10만원 적고, 24% 구간이면 따로가 낫다.
  const low = calculateIncome(owner(30_000_000, 10_000_000, small)), plain = calculateIncome(owner(30_000_000, 10_000_000));
  expect([low.other.joined, low.payable - plain.payable]).toEqual([true, -100_000]);
  const high = calculateIncome(owner(70_000_000, 10_000_000, small));
  expect([high.other.joined, high.income, high.prepaid]).toEqual([false, 60_000_000, 0]);
  expect(calculateIncome(owner(70_000_000, 10_000_000, { ...small, otherTax: 0 })).other.joined).toBe(true);
});

test("사업 손실은 월급 다음에 강연료에서 빼고, 부동산임대 손실은 빼지 않는다", () => {
  const book = owner(5_000_000, 15_000_000, { otherIncome: 16_000_000, otherTax: 3_200_000 });
  expect(calculateIncome(book)).toMatchObject({ income: 6_000_000, loss: 0, other: { offset: 10_000_000 } });
  book.profile.industryCode = "701201";
  expect(calculateIncome(book)).toMatchObject({ income: 16_000_000, loss: 10_000_000, other: { offset: 0 } });
});

test("영수증마다 더하고, 같은 것은 한 번만, 지우면 그만큼 뺀다", () => {
  const book = owner(30_000_000, 10_000_000);
  const put = (id: string, found: Extraction) => {
    const { doc } = ingestExtraction(book, found, id, "2027-05-10");
    book.docs.push({ id, name: id, createdAt: "", ...doc } as unknown as Book["docs"][number]);
    return doc.status;
  };
  expect(put("a", receipt(5_000_000, 3_000_000, 400_000))).toBe("done");
  expect(put("b", receipt(1_000_000, 600_000, 0, "2026-10-01"))).toBe("done");
  expect(put("c", receipt(5_000_000, 3_000_000, 400_000))).not.toBe("done");
  expect(book.answers).toMatchObject({ otherIncome: 2_400_000, otherTax: 400_000 });
  removeDoc(book, "c");
  removeDoc(book, "a");
  expect(book.answers).toMatchObject({ otherIncome: 400_000, otherTax: 0 });
  removeDoc(book, "b");
  expect(book.answers).toMatchObject({ otherIncome: null, otherTax: null });
});
