import { expect, test } from "vitest";
import { businessMaterials, calculateIncome, changeAnswers, createDemoBook, extractDocument, ingestExtraction, removeDoc, type Book } from "../index";

const page = (title: string, ...rows: string[]) => ["2026년 귀속 소득(세액)공제증명서류 : 기본(지출처별)내역", `[${title}]`, "성 명 주 민 등 록 번 호", "김가상 850101-*******", ...rows];
const total = (title: string, amount: string) => page(title, `인별합계금액 ${amount}`);
const found = () => extractDocument([total("국민연금보험료", "2,340,000"), total("건강보험료", "1,800,000"), total("소기업소상공인공제부금", "3,000,000"), total("연금저축", "4,000,000"),
  total("의료비", "900,000"), total("신용카드", "12,000,000"), total("기부금", "500,000")]);
const upload = (book: Book, id = "b1") => {
  const { doc } = ingestExtraction(book, found(), id, "2027-05-02");
  book.docs.push({ ...doc, id, name: "간소화.pdf", ext: "pdf", size: 1, sha256: id, uploadedAt: "" });
  return doc;
};
const empty = () => {
  const book = createDemoBook("2026-12-31");
  book.docs = [];
  Object.assign(book.answers, { nationalPension: null, healthInsurance: null, yellowUmbrella: null, pensionSavings: null, retirementPension: null });
  return book;
};

test("사장님이 올린 간소화 자료는 종합소득세에 쓰는 금액만 채운다", () => {
  const book = empty(), before = calculateIncome(book).finalTax;
  const doc = upload(book);
  expect(doc).toMatchObject({ type: "year_end_bundle", status: "done" });
  expect(doc.message).toBe("2026년 종합소득세에 쓸 5가지를 넣었어요. 기부금 500,000원은 기부금 영수증을 올리면 들어가요.");
  expect(book.answers).toMatchObject({ nationalPension: 2_340_000, healthInsurance: 1_800_000, yellowUmbrella: 3_000_000, pensionSavings: 4_000_000, medicalSelf: 900_000 });
  expect(calculateIncome(book).finalTax).toBeLessThan(before);
  // 직접 고친 값은 자료를 지워도 남고, 나머지는 함께 지워진다.
  changeAnswers(book, { yellowUmbrella: 3_600_000 });
  removeDoc(book, "b1");
  expect(book.answers).toMatchObject({ nationalPension: null, healthInsurance: null, yellowUmbrella: 3_600_000, pensionSavings: null, medicalSelf: null });
});

test("적어 둔 금액은 바꾸지 않고, 장부가 새해로 넘어갔어도 자료의 해에 넣는다", () => {
  const book = empty();
  book.answers.nationalPension = 1_000_000;
  expect(upload(book).message).toContain("국민연금은 적어 둔 금액을 그대로 뒀어요.");
  expect(book.answers).toMatchObject({ nationalPension: 1_000_000, healthInsurance: 1_800_000 });
  expect(ingestExtraction(book, found(), "b2", "2027-05-02").doc.status).toBe("failed");

  const next = createDemoBook("2027-05-02");
  next.docs = [];
  next.period = { year: 2027, half: 1 };
  next.pastAnswers = {};
  upload(next);
  expect(next.pastAnswers[2026]).toMatchObject({ nationalPension: 2_340_000, yellowUmbrella: 3_000_000 });
  removeDoc(next, "b1");
  expect(next.pastAnswers[2026]).toMatchObject({ nationalPension: null, yellowUmbrella: null });
});

test("부가세가 끝나면 간소화 PDF를 받을 자료로 알려 준다", () => {
  const book = empty(), state = (today: string) => businessMaterials(book, today).find(m => m.id === "bundle")?.state;
  expect([state("2027-01-20"), state("2027-02-01")]).toEqual([undefined, "maybe"]);
  book.vatFilingDates = { "2026-2": "2027-01-20" };
  expect(state("2027-02-01")).toBe("maybe");
  upload(book);
  expect(state("2027-02-01")).toBe("done");
});
