import { afterAll,beforeAll,expect,it } from "vitest";
import { readFile } from "node:fs/promises";
import { request } from "node:http";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import JSZip from "jszip";
import { personalQuestions } from "../index.ts";
import { localApi } from "./local-api.mjs";

let server,call;
beforeAll(async()=>{ server=await localApi(); call=server.client(); },15000);
afterAll(async()=>{ await server?.stop(); });
async function json(route,body,method) {
  const r=await call(route,body,method);
  expect(r.status,route).toBe(200);
  return r.json();
}
const mode = mode=>json("mode",{mode});
const undo = ()=>json("undo",undefined,"POST");
const entry = {direction:"sale",total:11000,date:"2025-09-01",evidence:"etc"};
const form=(name,data,password,late=false)=>{
  const f=new FormData();
  if(password && !late) f.append("password",password);
  f.append("file",new Blob([data]),name);
  if(password && late) f.append("password",password);
  return f;
};
const csv = amount=>"카드이용내역\n이용일,가맹점,이용금액\n2025-09-02,합성문구,"+amount;
const locked=()=>readFile(new URL("fixtures/locked-900131.xlsx",import.meta.url));

it("HTTP 수기 두 건과 신고서 조회 뒤 직전 한 건만 되돌림",async()=>{
  await mode("business");
  const one=await json("entries",entry);
  const two=await json("entries",entry);
  expect(two.business.entries.length).toBe(one.business.entries.length+1);
  for(const query of ["","?download=1"]) {
    const pdf=await call("forms.pdf"+query);
    expect(pdf.headers.get("content-disposition")).toContain(query ? "attachment" : "inline");
    expect(Buffer.from(await pdf.arrayBuffer()).subarray(0,4).toString()).toBe("%PDF");
  }
  expect(await undo()).toEqual(one);
  expect((await call("undo",undefined,"POST")).status).toBe(409);
},15000);

it("HTTP 가족 묶음 중복 전송도 한 번에 되돌리고 잘못된 장부 쓰기는 거절",async()=>{
  await mode("personal");
  await json("personal",{year:2025,answers:{job:"both",gross:40000000}},"PATCH");
  const before=await json("state");
  const answers=Object.fromEntries(personalQuestions(before.personal).filter(q=>q.group==="family").map(q=>[q.key,q.none]));
  expect(answers).toMatchObject({spouse:false,parents:0});
  for(let i=0;i<2;i++) expect((await json("personal",{answers},"PATCH")).personal.answers).toMatchObject(answers);
  expect.soft((await call("entries",entry)).status).toBe(409);
  expect(await undo()).toEqual(before);
  const b=await mode("business");
  expect((await call("personal",{answers},"PATCH")).status).toBe(409);
  expect(await json("state")).toEqual(b);
});

it("HTTP 자료 건너뛰기 두 번과 다른 장부 복원 뒤 원래 상태 복구",async()=>{
  const before=await mode("business");
  await json("materials/registration/skip",undefined,"POST");
  expect((await call("materials/registration/skip",undefined,"POST")).status).toBe(409);
  const zip=await (await call("backup.zip")).arrayBuffer();
  expect(await undo()).toEqual(before);
  const personal=await mode("personal");
  const restored=await json("restore",form("backup.zip",zip));
  expect(restored.mode).toBe("business");
  expect(restored.personal).toEqual(personal.personal);
  expect((await call("restore",form("cut.zip",zip.slice(0,-15)))).status).toBe(400);
  expect(await undo()).toEqual(personal);
});
