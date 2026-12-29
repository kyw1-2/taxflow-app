import { expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import { PDFDocument } from "pdf-lib";
import { readDocument } from "../../../../services/api/src/read";

function workbook(range: string) {
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([["x"]]);
  XLSX.utils.book_append_sheet(book,sheet,"표");
  const data = XLSX.write(book,{type:"buffer"}) as Buffer;
  const zip = XLSX.CFB.read(data,{type:"buffer"});
  const page = XLSX.CFB.find(zip,"/xl/worksheets/sheet1.xml")!;
  page.content = Buffer.from(Buffer.from(page.content).toString().replace('ref="A1"','ref="'+range+'"'));
  page.size = page.content.length;
  return XLSX.CFB.write(zip,{type:"buffer",fileType:"zip",compression:true}) as Buffer;
}
it("시트 범위와 압축 해제 상한", async () => {
  await expect(readDocument(workbook("A1:A50001"),"표.xlsx")).rejects.toThrow(/범위/);
  await expect(readDocument(workbook("A1:XFD1048576"),"표.xlsx")).rejects.toThrow(/범위/);
  const zip = workbook("A1");
  const central = zip.indexOf(Buffer.from("504b0102","hex"));
  zip.writeUInt32LE(250*1024*1024,central+24);
  await expect(readDocument(zip,"표.xlsx")).rejects.toThrow(/압축/);
});

it("큰 그림은 OCR 전에 거절", async () => {
  vi.stubEnv("TMPDIR",process.cwd());
  try {
    const png = Buffer.alloc(32);
    png.write("89504e470d0a1a0a0000000d49484452","hex");
    png.writeUInt32BE(30000,16);
    png.writeUInt32BE(30000,20);
    await expect(readDocument(png,"사진.png")).rejects.toThrow(/해상도/);
  } finally { vi.unstubAllEnvs(); }
});
it("거대한 PDF 페이지 제외", async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage([20000,20000]).drawText("synthetic statement for testing");
  await expect(readDocument(Buffer.from(await pdf.save()),"내역.pdf")).rejects.toThrow(/크기/);
});

it("시간 초과 격리와 다음 방문자의 표 읽기", async () => {
  const data = workbook("A1");
  await expect(readDocument(data,"표.xlsx", { timeoutMs: 1 })).rejects.toThrow(/시간/);
  expect((await readDocument(data,"표.xlsx")).kind).toBe("table");
});
