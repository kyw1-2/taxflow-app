import { expect, it } from "vitest";
import ExcelJS from "exceljs";
import { renderExcel } from "../../../../services/api/src/excel";
import { createBook, createPersonalBook, type Entry } from "../index";

const date = "2026-05-12";
const fresh = () => ({ version: 2 as const, business: createBook(date), personal: createPersonalBook(date) });

it("엑셀은 반기 부가세와 연간 매출을 구분하고 보류·문자열을 보존한다", async () => {
  const s = fresh();
  s.business.period = { year: 2026, half: 1 };
  const sale: Entry = { date, id: "a", docIds: [], merchant: "=1+2", reason: "", use: "business", account: "sales", direction: "sale", supply: 20000, vat: 2000, total: 22000, evidence: "card" };
  s.business.entries.push(sale, { ...sale, id: "b", date: "2026-09-01" }, { ...sale, id: "c", check: "금액 확인" }, { ...sale, id: "d", check: "날짜 확인", dateMissing: true });
  const { name, buffer } = await renderExcel({ ...s, mode: "business" });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Uint8Array.from(buffer).buffer);
  expect.soft(name).toMatch(/1기 부가세.*연간/);
  const ledger = wb.getWorksheet("장부")!;
  expect.soft(ledger.getCell("C2").text).toBe("=1+2");
  expect(ledger.getCell("C2").type).toBe(ExcelJS.ValueType.String);
  expect(ledger.rowCount).toBe(3);
  expect(wb.getWorksheet("원본 확인 전 제외")!.rowCount).toBe(3);
  const forms = wb.getWorksheet("신고서에 적을 값")!;
  const values = (no: string, period: string) => {
    let result: ExcelJS.CellValue | undefined;
    forms.eachRow(row => { if (row.getCell(2).text === no && row.getCell(6).text === period) result = row.getCell(4).value; });
    return result;
  };
  const sum = (column: string) => [2, 3].reduce((a, i) => a + Number(ledger.getCell(column + i).value), 0);
  expect(sum("N")).toBe(20000);
  expect(sum("N")).toBe(values("9", "2026년 1기"));
  expect(sum("O")).toBe(40000);
  expect(sum("O")).toBe(values("19", "2026년 연간"));
});

it("개인 합산 신고는 월급 중복과 보류 급여를 구분하고 사업자 자료를 담지 않는다", async () => {
  const s = fresh();
  s.personal.year = 2026;
  const pay = { id: "a", docIds: [], date, payer: "합성", gross: 2000000, tax: 50000, pension: 0, health: 0, employment: 0 };
  s.personal.pays.push({ ...pay, kind: "payslip" }, { ...pay, kind: "yearly", gross: 24000000 }, { ...pay, kind: "freelance" }, { ...pay, kind: "yearly", check: "보류" });
  const { name, buffer } = await renderExcel({ ...s, mode: "personal" });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Uint8Array.from(buffer).buffer);
  expect.soft(name).toContain("종합소득세");
  expect(wb.getWorksheet("장부")).toBeUndefined();
  expect.soft(wb.getWorksheet("받은 돈")!.getCell("J2").text).toContain("제외");
  expect(wb.getWorksheet("원본 확인 전 제외")?.rowCount).toBe(2);
});

it("간이·면세 엑셀은 일반과세자용 열을 빼고 이름에 신고 내용을 적는다", async () => {
  for (const [taxpayer, title] of [["simplified", /연간 간이과세 부가세와 소득세/], ["exempt", /연간 사업장현황과 소득세/]] as const) {
    const s = fresh();
    s.business.profile.taxpayer = taxpayer;
    s.business.entries.push({ date, id: "a", docIds: [], merchant: "합성", reason: "", use: "business", account: "sales", direction: "sale", supply: 20000, vat: 2000, total: 22000, evidence: "card" });
    const { name, buffer } = await renderExcel({ ...s, mode: "business" });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Uint8Array.from(buffer).buffer);
    expect.soft(name).toMatch(title);
    const ledger = wb.getWorksheet("장부")!;
    const heads = (ledger.getRow(1).values as string[]).slice(1);
    expect.soft(heads.filter(head => /\d기|부가세 기간|부가세 공제/.test(head))).toEqual([]);
    expect(ledger.getRow(2).getCell(heads.indexOf("연간 매출") + 1).value).toBe(22000);
    const column = (sheet: string, at: number) => { const found: string[] = []; wb.getWorksheet(sheet)!.eachRow(row => found.push(row.getCell(at).text)); return found; };
    const halves: string[] = [];
    wb.eachSheet(sheet => sheet.eachRow(row => row.eachCell(cell => { if (/^\d{4}년 [12]기$/.test(cell.text)) halves.push(`${sheet.name} ${cell.address}`); })));
    expect.soft(halves).toEqual([]);
    const blanks: string[] = [];
    wb.getWorksheet("요약")!.eachRow(row => { if (row.getCell(1).text === "필수 빈칸") blanks.push(row.getCell(4).text); });
    expect.soft(blanks.length).toBeGreaterThan(0);
    expect.soft(new Set(blanks).size).toBe(blanks.length);
    expect.soft(column("근거와 검토", 2).filter(label => blanks.includes(label))).toEqual([]);
  }
});

it("큰 장부와 보류 표도 날짜·음수·문자·필터·인쇄 서식을 유지한다", async () => {
  const s = fresh();
  s.business.period = { year: 2026, half: 1 };
  for (let i=0; i<1000; i++) {
    const row: Entry = { date, id:"r"+i, docIds:[], merchant:"=1+2 <합성> & "+i+" ", reason:"", use:"business",
      account:"sales", direction:"sale", supply:-20000, vat:-2000, total:-22000, evidence:"card" };
    s.business.entries.push(row, {...row,id:"p"+i,check:"보류",dateMissing:true});
  }
  const {buffer}=await renderExcel({...s,mode:"business"});
  const wb=new ExcelJS.Workbook();
  await wb.xlsx.load(Uint8Array.from(buffer).buffer);
  const ledger=wb.getWorksheet("장부")!, pending=wb.getWorksheet("원본 확인 전 제외")!;
  expect(ledger.rowCount).toBe(1001);
  expect(ledger.getCell("A2").value).toEqual(new Date(date+"T00:00:00Z"));
  expect(ledger.getCell("C1001").value).toBe("=1+2 <합성> & 999 ");
  expect(ledger.getCell("C1001").type).toBe(ExcelJS.ValueType.String);
  expect(ledger.getCell("I514").value).toBe(-22000);
  expect(ledger.getCell("I514").numFmt).toBe("#,##0");
  expect(ledger.getCell("O1001").value).toBe(-20000);
  expect(ledger.autoFilter).toBe("A1:Q1001");
  expect(ledger.pageSetup.printTitlesRow).toBe("1:1");
  expect(ledger.views[0]?.state).toBe("frozen");
  expect(pending.rowCount).toBe(1001);
  expect(pending.getCell("A1001").value).toBe("날짜 미상");
});
