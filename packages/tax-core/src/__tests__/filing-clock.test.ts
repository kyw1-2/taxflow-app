import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDemoBook, createPersonalBook, incomeDue, type Book } from "../index";

const dir=mkdtempSync(join(tmpdir(),"filing-clock-"));
let app: Awaited<ReturnType<typeof import("../../../../services/api/src/server").buildServer>>;
let income: typeof import("../../../../services/api/src/efile-income");
let store: typeof import("../../../../services/api/src/store");
const clock = (utc:string) => vi.spyOn(Date,"now").mockReturnValue(Date.parse(utc+"Z"));
const id="0101013"+"0".repeat(6), hometaxId="fixture";
const get=(url:string)=>app.inject({method:"GET",url:"/api/"+url});
const make=(url:string,payload:Record<string,unknown>)=>app.inject({method:"POST",url:"/api/"+url,payload});
beforeAll(async()=>{
  vi.stubEnv("TAXFLOW_NO_AUTOSTART","1");
  vi.stubEnv("TAXFLOW_SHARED","0");
  vi.stubEnv("TAXFLOW_DATA_DIR",dir);
  store=await import("../../../../services/api/src/store");
  income=await import("../../../../services/api/src/efile-income");
  app=await (await import("../../../../services/api/src/server")).buildServer();
});
afterAll(async()=>{
  await app?.close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(dir,{recursive:true,force:true});
});
function fixture(taxpayer:Book["profile"]["taxpayer"]="general"){
  const business=createDemoBook("2026-12-31"),personal=createPersonalBook("2025-12-31");
  business.entries=[];business.docs=[];business.demo=false;
  Object.assign(business.profile,{taxpayer,birth:"2001-01-01",industryCode:"552101",bizNo:"123-45-67891"});
  Object.assign(business.answers,{consumerFacing:true,vatPrepaid:0});
  return {version:2,mode:"business",business,personal};
}
function save(ws:ReturnType<typeof fixture>){
  writeFileSync(join(dir,"workspace.json"),JSON.stringify(ws));
}
it("연말 한국 자정에 새 장부의 오늘과 귀속연도가 일치한다",async()=>{
  for(const instant of ["2026-12-31T14:59:59.999","2026-12-31T15:00:00.000","2027-01-01T00:00:00"]){
    clock(instant);
    const today=instant.includes("14:59")?"2026-12-31":"2027-01-01";
    expect(store.todayKst()).toBe(today);
    expect((await get("state")).json()).toMatchObject({today,business:{period:{year:2026,half:2}},personal:{year:2026}});
  }
});
it.each(["general","simplified"] as const)("%s 부가세 정기 마감 뒤 전날 파일을 다시 보내지 않는다",async type=>{
  save(fixture(type));
  clock("2026-12-31T14:59:59");
  expect((await get("efile")).json().block).toContain("1월 1일");
  clock("2026-12-31T15:00:00");
  expect((await get("efile")).json().block).toBeNull();
  clock("2027-01-25T14:59:59");
  const made=await make("efile",{ownerIdNo:id,hometaxId,send:false});
  expect(made.statusCode,made.statusCode===200?"":made.json().message).toBe(200);
  const name=made.json().made.filename;
  expect(name).toBe("123456789120270125."+(type==="general"?"101":"102"));
  expect((await get("efile/"+name)).statusCode).toBe(200);
  clock("2027-01-25T15:00:00");
  expect((await get("efile")).json().block).toContain("기한");
  expect((await get("efile/"+name)).statusCode).toBe(404);
});
it("면세사업자는 1월 1일부터 2월 10일 한국 자정 직전까지",async()=>{
  const ws=fixture("exempt");
  Object.assign(ws.business.profile,{industryCode:"523511",bizNo:"000-90-00001"});save(ws);
  const body={scope:"single",ownerIdNo:id,hometaxId};
  for(const [when,expected] of [["2026-12-31T14:59:59",null],["2026-12-31T15:00:00","20270101"],
    ["2027-02-10T14:59:59","20270210"],["2027-02-10T15:00:00",null]] as const){
    clock(when);
    const r=await make("efile-exempt",body);
    expect(r.statusCode).toBe(expected?200:422);
    if(expected) expect(r.headers["content-disposition"]).toContain(expected+"C102400.01");
  }
});
it("5월 31일 일요일은 다음 날까지 정기, 그 뒤에는 정기 파일을 건네지 않는다",async()=>{
  const ws=fixture();ws.mode="personal";
  const b=ws.personal;
  Object.assign(b.person,{name:"가나",mobile:"01000000000",address:"합성시 예시로"});
  Object.assign(b.answers,{job:"freelancer",freelanceCode:"940926",bigFreelance:false,spouse:false,olderChildren:0,youngerChildren:0,
    parents:0,siblings:0,elder:0,disabled:0,woman:false,married:false,smallCompany:"no",noHouse:true});
  b.pays.push({id:"p",docIds:[],kind:"freelance",date:"2025-12-31",payer:"합성",payerNo:"1234567891",gross:20000000,tax:600000,pension:0,health:0,employment:0});
  save(ws);
  expect(incomeDue(2025)).toBe("2026-06-01");
  expect(income.isLate(2025,"2026-05-31")).toBe(false);
  expect(income.isLate(2026,"2027-05-31")).toBe(false);
  expect(income.isLate(2026,"2027-06-01")).toBe(true);
  clock("2026-06-01T14:59:59");
  const made=await make("efile-income",{send:false,idNo:id,hometaxId});
  expect(made.statusCode,made.statusCode===200?"":made.json().message).toBe(200);
  const name=made.json().made.filename;
  expect(name).toBe("20260601.C110700.01");
  expect((await get("efile-income/"+name)).statusCode).toBe(200);
  clock("2026-06-01T15:00:00");
  expect((await get("efile-income")).json().late).toBe(true);
  expect.soft((await get("efile-income/"+name)).statusCode).toBe(404);
  b.answers.lateFiling=true;save(ws);
  const late=await make("efile-income",{send:false});
  expect(late.json().made?.filename).toBe("20260602.C110700.04");
});

it("한국 자정부터 새해 현금 매출을 받고 백업과 세무 자료 이름을 바꾼다",async()=>{
  const ws=fixture();
  save(ws);
  const enter=()=>make("entries",{direction:"sale",date:"2027-01-01",total:11000,evidence:"etc"});
  const checkDate=async(expected:string)=>{
    for(const path of ["backup.zip","bundle.zip"]){
      const r=await get(path);
      expect(r.statusCode,path).toBe(200);
      expect(decodeURIComponent(String(r.headers["content-disposition"]))).toContain(expected+".zip");
    }
  };
  clock("2026-12-31T14:59:59.999");
  expect((await enter()).statusCode).toBe(400);
  await checkDate("2026-12-31");
  clock("2026-12-31T15:00:00.000");
  const saved=await enter();
  expect(saved.statusCode).toBe(200);
  expect(saved.json().business.entries[0].date).toBe("2027-01-01");
  await checkDate("2027-01-01");
},15000);
