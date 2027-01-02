import { afterAll,beforeAll,beforeEach,expect,it } from "vitest";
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
beforeEach(async()=>{
  for (const mode of ["business","personal"]) await json("clear",{mode});
});
async function json(route,body,method) {
  const r=await call(route,body,method);
  expect(r.status,route).toBe(200);
  return r.json();
}
const mode = mode=>json("mode",{mode});
const undo = ()=>json("undo",undefined,"POST");
/** 되돌려도 변경 이력은 쌓인다. 장부의 나머지는 하나도 달라지면 안 된다. */
const bare = state=>{
  const copy=structuredClone(state);
  for(const book of [copy.business,copy.personal]) if(book?.workflow) {
    delete book.workflow.audit;
    if(Object.keys(book.workflow).length<2) delete book.workflow;
  }
  return copy;
};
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
  expect(bare(await undo())).toEqual(bare(one));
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
  expect(bare(await undo())).toEqual(bare(before));
  const b=await mode("business");
  expect((await call("personal",{answers},"PATCH")).status).toBe(409);
  expect(await json("state")).toEqual(b);
});

it("HTTP 자료 건너뛰기 두 번과 다른 장부 복원 뒤 원래 상태 복구",async()=>{
  const before=await mode("business");
  await json("materials/registration/skip",undefined,"POST");
  expect((await call("materials/registration/skip",undefined,"POST")).status).toBe(409);
  const zip=await (await call("backup.zip")).arrayBuffer();
  expect(bare(await undo())).toEqual(bare(before));
  const personal=await mode("personal");
  const restored=await json("restore",form("backup.zip",zip));
  expect(restored.mode).toBe("business");
  expect(restored.personal).toEqual(personal.personal);
  expect((await call("restore",form("cut.zip",zip.slice(0,-15)))).status).toBe(400);
  expect(bare(await undo())).toEqual(bare(personal));
});

it("HTTP ZIP 재전송과 암호 재시도 뒤 한 요청 단위로 되돌림",async()=>{
  const before=await mode("business");
  const zip=new JSZip();
  zip.file("folder/a.csv",csv(11000));
  zip.file("folder/b.csv",csv(22000));
  zip.file(".hidden","ignore");
  const raw=await zip.generateAsync({type:"nodebuffer"});
  const post=()=>json("documents",form("bundle.zip",raw));
  const first=await post();
  expect(first.results).toHaveLength(2);
  expect(first.state.business.entries).toHaveLength(2);
  expect((await post()).results.map(r=>r.status)).toEqual(["same","same"]);
  const file=await locked();
  const send=async (pw,late)=>json("documents",form("test.xlsx",file,pw,late));
  expect((await send("900131",true)).results[0].reason).toBe("password");
  expect((await send("wrong-sample")).results[0]).toMatchObject({reason:"password",message:"암호가 맞지 않아요"});
  expect(bare(await undo())).toEqual(bare(before));
  const ok=await send("900131");
  expect(ok.state.business.docs).toHaveLength(1);
  expect((await send("900131")).results[0].status).toBe("same");
  expect(bare(await undo())).toEqual(bare(before));
  expect((await call("documents/"+ok.results[0].docId+"/file")).status).toBe(404);
},20000);

it("HTTP 암호 대기 중 예시가 사라지지 않고 성공한 뒤 되돌리면 예시 복구",async()=>{
  await mode("personal");
  const demo=await json("demo",{mode:"personal"});
  const file=await locked();
  const reply=await json("documents",form("sample.xlsx",file));
  expect(reply.results[0].reason).toBe("password");
  expect.soft(reply.state).toEqual(demo);
  const imported=await json("documents",form("one.csv",csv(33000)));
  expect(imported.state.personal.demo).toBe(false);
  expect(bare(await undo())).toEqual(bare(demo));
},10000);

async function cut(route) {
  const req=request(server.url+"/api/"+route,{method:"POST",headers:{
    "content-type":"multipart/form-data; boundary=part","content-length":90000
  }});
  req.on("error",()=>{});
  req.write('--part\r\nContent-Disposition: form-data; name="file"; filename="half.zip"\r\n\r\npartial');
  await once(req,"socket");
  await delay(80);
  req.destroy();
  await delay(100);
}
it("HTTP 업로드와 복원을 전송 도중 끊어도 장부·되돌리기·다음 복원 유지",async()=>{
  const before=await mode("business");
  const zip=await (await call("backup.zip")).arrayBuffer();
  const skipped=await json("materials/registration/skip",undefined,"POST");
  for(const route of ["documents","restore"]) {
    await cut(route);
    expect(await json("state")).toEqual(skipped);
  }
  expect.soft((await call("undo",undefined,"POST")).status).toBe(200);
  expect((await call("restore",form("backup.zip",zip))).status).toBe(200);
  expect(await json("state")).toEqual(before);
},10000);

it("HTTP 예시에서 암호를 다시 보내면 같은 엑셀을 연다",async()=>{
  const demo=await json("demo",{mode:"personal"});
  const file=await locked();
  const send=pw=>json("documents",form("sample.xlsx",file,pw));
  expect((await send("bad")).results[0].reason).toBe("password");
  const ok=await send("900131");
  expect(ok.results[0].docId).toBeTruthy();
  expect(ok.state.personal.demo).toBe(false);
  expect(bare(await undo())).toEqual(bare(demo));
},10000);

it("HTTP 복원은 파일 하나의 전송이 모두 끝난 뒤에만 적용",async()=>{
  await mode("business");
  const data=await (await call("backup.zip")).arrayBuffer();
  const before=await json("entries",entry);
  const double=form("backup.zip",data);
  double.append("file",new Blob([data]),"another.zip");
  expect.soft((await call("restore",double)).status).toBeGreaterThanOrEqual(400);
  expect(await json("state")).toEqual(before);
  const req=request(server.url+"/api/restore",{method:"POST",headers:{
    "content-type":"multipart/form-data; boundary=part","content-length":data.byteLength+2000
  }});
  req.on("error",()=>{});
  req.write('--part\r\nContent-Disposition: form-data; name="file"; filename="old.zip"\r\n\r\n');
  req.write(Buffer.from(data));
  req.write('\r\n--part\r\nContent-Disposition: form-data; name="tail"\r\n\r\nincomplete');
  await delay(120);
  req.destroy();
  await delay(120);
  expect(await json("state")).toEqual(before);
  expect((await call("restore",form("backup.zip",data))).status).toBe(200);
  expect(bare(await undo())).toEqual(bare(before));
},10000);

it("HTTP 장부 선택 전 사업자 보관함을 임의로 바꾸거나 내려받지 않는다", async()=>{
  const empty=await localApi();
  try {
    const first=empty.client();
    const state=await (await first("state")).json();
    expect(state.mode).toBeNull();
    expect.soft((await first("materials/registration/skip",undefined,"POST")).status).toBe(409);
    const backup=await first("backup.zip");
    await backup.arrayBuffer();
    expect.soft(backup.status).toBe(409);
    expect(await (await first("state")).json()).toEqual(state);
  } finally { await empty.stop(); }
},10000);

it("다른 탭에서 장부 전환 뒤 뒤늦게 온 자료와 답변은 새 장부에 넣지 않는다",async()=>{
  await mode("business");
  const before=await mode("personal");
  for(const [route,body,method] of [["documents",form("자료.csv",csv(11000)),"POST"],["hometax/receive",undefined,"POST"],
      ["profile",JSON.stringify({name:"옛화면"}),"PATCH"]]){
    const result=await fetch(server.url+"/api/"+route,{method,body,headers:{
      "X-TaxFlow-Mode":"business",...(typeof body==="string"?{"content-type":"application/json"}:{})
    }});
    expect.soft(result.status).toBe(409);
  }
  expect(await json("state")).toEqual(before);
});

it("한 장부를 연 다른 탭의 마지막 변경은 이전 탭의 되돌리기로 취소되지 않는다", async () => {
  await mode("business");
  const first=await call("entries",entry);
  const marker=first.headers.get("X-TaxFlow-Undo");
  expect.soft(marker).toBeTruthy();
  await first.json();
  const last=await json("entries",{...entry,total:22000});
  const wrong=await fetch(server.url+"/api/undo",{method:"POST",headers:{"X-TaxFlow-Undo":marker ?? "gone"}});
  expect.soft(wrong.status).toBe(409);
  expect((await json("state")).business.entries).toEqual(last.business.entries);
  expect((await undo()).business.entries.map(e=>e.total)).toEqual([11000]);
});
