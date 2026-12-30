import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { calculateVat, createDemoBook, type Book } from "@taxflow/tax-core";

let efile: typeof import("../../../../services/api/src/efile");
let dir: string;

function resolvedDemo(): Book {
  const base = createDemoBook("2026-12-30");
  const book: Book = {
    ...base,
    profile: { ...base.profile, bizNo: "120-81-47521", industryCode: "552101", phone: "042-000-0000" },
    answers: { ...base.answers, consumerFacing: true, vatPrepaid: 0 },
  };
  book.entries = book.entries.map((entry) => entry.use === "ask" ? { ...entry, use: "business" as const } : entry);
  return book;
}

beforeAll(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), "taxflow-efile-"));
  process.env.TAXFLOW_DATA_DIR = dir;
  efile = await import("../../../../services/api/src/efile");
  await efile.saveEfileSettings({
    ownerIdNo: "900101-1234567",
    hometaxId: "demo1234",
    premises: { owned: false, tables: 8, chairs: 24, employees: 1, floor_area_m2: 40 },
  });
});

afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

describe("홈택스 파일변환신고 전자신고 파일", () => {
  it("TaxFlow 부가세 계산과 krvat 파일 요약이 원 단위까지 같다", async () => {
    const book = resolvedDemo();
    const made = await efile.buildEfile(book, "2027-01-20");
    const vat = calculateVat(book);
    expect(made.filename).toMatch(/^\d{18}\.\d{3}$/);
    expect(made.filename.endsWith(".101")).toBe(true);
    expect(made.summary["차감납부할세액"]).toBe(vat.payable);
    expect(made.summary["과세표준"]).toBe(vat.lines["9"]!.supply);
    expect(made.summary["매출세액"]).toBe(vat.outputVat);
    expect(made.summary["매입세액"]).toBe(vat.inputVat);
    expect(statSync(made.path).size).toBe(made.bytes);
    expect(readFileSync(made.path, "utf8").length).toBeGreaterThan(1000);
  });

  it("과세기간이 끝나기 전에는 파일을 만들지 않는다", async () => {
    await expect(efile.buildEfile(resolvedDemo(), "2026-12-30")).rejects.toMatchObject({ code: "period" });
  });

  it("설정은 주민등록번호를 돌려주지 않는다", async () => {
    const view = await efile.efilePublicSettings();
    expect(view.ownerIdSet).toBe(true);
    expect(JSON.stringify(view)).not.toContain("900101");
    expect(view.hometaxId).toBe("demo1234");
  });
});
