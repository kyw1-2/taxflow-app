import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBook, createPersonalBook } from "../index";

const loads=vi.hoisted(()=>({pdf:0,excel:0,renders:0}));
vi.mock("../../../../services/api/src/forms-pdf",()=>{
  loads.pdf++;
  return { FORM_FILES:{vat:{}}, renderForm: async () => {
    loads.renders++;
    return {name:"vat.pdf",bytes:Buffer.from("%PDF-"+loads.renders)};
  }};
});
vi.mock("../../../../services/api/src/excel",()=>{
  loads.excel++;
  return {renderExcel:async()=>({name:"export.xlsx",buffer:Buffer.from("fixture")})};
});
const dir=mkdtempSync(join(tmpdir(),"api-render-"));
const ledger={version:2,mode:"business",business:createBook("2026-10-10"),personal:createPersonalBook("2026-10-10")};
const save=()=>writeFileSync(join(dir,"workspace.json"),JSON.stringify(ledger));
let app: Awaited<ReturnType<typeof import("../../../../services/api/src/server").buildServer>>;
beforeAll(async()=>{
  vi.stubEnv("TAXFLOW_DATA_DIR",dir);
  vi.stubEnv("TAXFLOW_NO_AUTOSTART","1");
  vi.stubEnv("TAXFLOW_SHARED","0");
  save();
  app=await (await import("../../../../services/api/src/server")).buildServer();
});
afterAll(async()=>{
  await app?.close();
  vi.unstubAllEnvs();vi.restoreAllMocks();
  rmSync(dir,{recursive:true,force:true});
});
const get=(url:string)=>app.inject({method:"GET",url:"/api/"+url});
it("장부만 읽을 때 엑셀과 PDF 생성기를 메모리에 올리지 않는다",async()=>{
  expect((await get("state")).statusCode).toBe(200);
  expect(loads.excel).toBe(0);
  expect(loads.pdf).toBe(0);
  expect((await get("export.xlsx")).body).toBe("fixture");
  expect(loads.excel).toBe(1);
  expect(loads.pdf).toBe(0);
});
