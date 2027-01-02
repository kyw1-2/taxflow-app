import { readFile } from "node:fs/promises";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument } from "pdf-lib";
import { afterAll, expect, it } from "vitest";
import { closeOcr, readDocument } from "../../../../services/api/src/read";
import { calculatePersonal, createPersonalBook, extractDocument, ingestPersonal } from "../index";

const day = "2026-12-31";
const sheet = (title: string, ...lines: string[]) => ["2026년 귀속 연말정산 간소화", `[${title}]`, ...lines];
async function pdf(...sheets: string[][]) {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(await readFile("data/fonts/Pretendard-Regular.ttf"), { subset: true });
  for (const lines of sheets) {
    const page = doc.addPage();
    lines.forEach((text, i) => page.drawText(text, { font, size: 12, x: 40, y: 750 - i * 22 }));
  }
  const read = await readDocument(Buffer.from(await doc.save()), "가상.pdf");
  if (read.kind !== "pages") throw Error("PDF");
  return extractDocument(read.pages);
}
afterAll(closeOcr);

it("여러 환자와 이어진 보험 쪽 · 재판독과 부부 별개 원본을 구분한다", async () => {
  const book = createPersonalBook(day);
  const a = await pdf(sheet("의료비", "가상갑 850101-*******", "인별합계금액 240,000"),
    sheet("의료비", "가상을 860202-*******", "인별합계금액 110,000"),
    sheet("보장성보험", "보장성 500,000"), sheet("보장성보험", "장애인보장성 100,000", "인별합계금액 600,000"));
  for (const id of ["a", "a", "copy"]) ingestPersonal(book, a, id, day);
  expect(calculatePersonal(book).sums).toEqual({ medicalSelf: 240000, medicalFamily: 110000, insurance: 500000, insuranceDisabled: 100000 });
  const b = await pdf(sheet("의료비", "가상을 860202-*******", "인별합계금액 110,000"));
  expect(ingestPersonal(book, b, "b", day).doc.status).toBe("check");
  const result = calculatePersonal(book);
  expect(result.sums.medicalSelf).toBeUndefined();
  expect(result.sums.medicalFamily).toBe(110000);
  expect(result.reviewReasons.join(" ")).toMatch(/의료비.*금액이 달라요/);
}, 30000);

it("카드사별 세부 불일치는 일반 합계로 읽고 귀속연도가 섞이면 반영하지 않는다", async () => {
  const card = sheet("신용카드", "가상카드 일반 50,000", "가상카드 대중교통 10,000", "인별합계금액 65,000");
  expect((await pdf(card)).bundle).toEqual([{ category: "card", amount: 65000 }]);
  const mixed = await pdf(card, ["2025년 귀속 연말정산 간소화", "[월세액]", "인별합계금액 10,000"]);
  expect(ingestPersonal(createPersonalBook(day), mixed, "x", day).doc.message).toContain("연도");
  expect(mixed.bundle).toEqual([]);
}, 30000);

it("읽은 금액이 없어도 지원하지 않는 항목 이름을 알린다", async () => {
  const unknown = sheet("가상지원비", "인별합계금액 80,000");
  const book = createPersonalBook(day);
  const only = ingestPersonal(book, await pdf(unknown), "x", day);
  expect(only.doc.status).toBe("failed");
  expect(only.doc.message).toContain("가상지원비");
  const partial = ingestPersonal(book, await pdf(unknown, sheet("월세액", "인별합계금액 10,000")), "y", day);
  expect(partial.doc.message).toContain("가상지원비");
  expect(partial.doc.status).toBe("done");
}, 30000);

it("정산 환급의 음수 합계를 양수 공제로 뒤집지 않는다", async () => {
  for (const sign of ["-", "–", "－"]) {
    const book = createPersonalBook(day);
    const found = await pdf(sheet("건강보험료", `인별합계금액 ${sign}30,000`));
    expect.soft(ingestPersonal(book, found, "x", day).doc.status, sign).toBe("failed");
    expect.soft(book.items, sign).toEqual([]);
  }
}, 30000);
