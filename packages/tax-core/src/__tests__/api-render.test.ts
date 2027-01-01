import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBook, createPersonalBook } from "../index";

const loads=vi.hoisted(()=>({pdf:0,excel:0,renders:0,all:0}));
vi.mock("../../../../services/api/src/forms-pdf",()=>{
  loads.pdf++;
  return { renderAllForms:async()=>({name:"all.pdf",bytes:Buffer.from("%PDF-all-"+(++loads.all))}), FORM_FILES:{vat:{}}, renderForm: async () => {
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

it("연속 PDF는 한 번만 그리고 장부·날짜·화면이 달라지면 다시 확인한다",async()=>{
  const now=vi.spyOn(Date,"now").mockReturnValue(Date.parse("2026-12-31T14:59:59Z"));
  const pdf=()=>get("forms/vat.pdf?book=business");
  const first=await pdf();
  expect(first.body).toBe("%PDF-1");
  expect((await get("forms/vat.pdf?download=1")).body).toBe(first.body);
  ledger.business.profile.name="변경";save();
  expect((await pdf()).body).toBe("%PDF-2");
  now.mockReturnValue(Date.parse("2026-12-31T15:00:00Z"));
  expect((await pdf()).body).toBe("%PDF-3");
  ledger.mode="personal";save();
  expect((await pdf()).statusCode).toBe(409);
  writeFileSync(join(dir,"workspace.json"),"{");
  expect((await pdf()).statusCode).not.toBe(200);
});

it("세무사 묶음은 같은 장부의 전체 PDF만 재사용하고 모드·내용·한국 날짜가 바뀌면 다시 만든다",async()=>{
  const now=vi.spyOn(Date,"now").mockReturnValue(Date.parse("2026-12-31T14:59:59Z"));
  ledger.mode="business";save();
  expect((await get("forms.pdf")).body).toBe("%PDF-all-1");
  const bundle=await get("bundle.zip");
  expect(bundle.statusCode).toBe(200);
  expect(bundle.rawPayload.includes(Buffer.from("%PDF-all-1"))).toBe(true);
  expect(loads.all).toBe(1);
  ledger.business.profile.owner="다른 이름";save();
  expect((await get("forms.pdf")).body).toBe("%PDF-all-2");
  now.mockReturnValue(Date.parse("2026-12-31T15:00:00Z"));
  expect((await get("forms.pdf")).body).toBe("%PDF-all-3");
  ledger.mode="personal";save();
  expect((await get("bundle.zip?book=business")).statusCode).toBe(409);
  expect((await get("forms.pdf")).body).toBe("%PDF-all-4");
  now.mockRestore();
});
