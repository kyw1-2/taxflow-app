// node --import tsx packages/tax-core/src/__tests__/api-10000.mjs
// 루프백 요청부터 마지막 바이트까지. 단계별 첫 회와 뒤 세 번의 중앙값(ms).
import assert from "node:assert/strict";
import { createBook, createPersonalBook } from "../index.ts";
import { localApi } from "./local-api.mjs";

const more = process.argv.includes("--more");
const business = createBook("2026-12-30");
business.period = {year:2026,half:2};
business.autoPeriod = false;
Object.assign(business.profile,{name:"합성상점",owner:"예시",industryCode:"525101",bizType:"소매업",bizItem:"도서",bizNo:"0".repeat(10),openDate:"2024-01-01",taxpayer:"general"});
Object.assign(business.answers,{consumerFacing:true,vatPrepaid:0});
business.entries = Array.from({length:10000},(_,i)=>({
  id:"e"+i,docIds:[],...(more && {manual:true}),date:"2026-09-"+String(1+i%28).padStart(2,"0"),merchant:"합성"+i,
  direction:"purchase",evidence:"card",supply:10000+10*i,vat:1000+i,total:11000+11*i,
  account:"supplies",reason:"합성",use:"business",approvalNo:String(100000+i),registered:true,
}));
const server=await localApi({initial:{version:2,mode:"business",business,personal:createPersonalBook("2026-12-30")}});
const api=server.client();
function file(name,bytes) {
  const body=new FormData();
  body.append("file",new Blob([bytes]),name);
  return body;
}
const slow = [];
async function measure(name,request,prepare) {
  const times=[];
  let bytes;
  for(let i=0;i<4;i++) {
    if (prepare) await prepare(i);
    const start=performance.now();
    const response=await request(i);
    bytes=Buffer.from(await response.arrayBuffer());
    times.push(Math.round(performance.now()-start));
    assert.equal(response.status,200,name+" "+response.status);
    assert.ok(bytes.length);
    if(name==="documents") assert.equal(JSON.parse(bytes).state.business.entries.length,10001+i);
    if(name==="restore") assert.equal(JSON.parse(bytes).business.entries.length,10004);
    if(name==="state") assert.equal(JSON.parse(bytes).business.entries.length,10000);
  }
  const median=times.slice(1).sort((a,b)=>a-b)[1];
  if (median>300) slow.push(name);
  console.log(name,times[0],median,Math.ceil(await server.peak()));
  return bytes;
}
try {
  for (const name of ["health","state","efile"]) await measure(name,()=>api(name));
  if (more && !(await (await api("efile")).json()).block) {
    const made=await measure("make-file",()=>api("efile",{hometaxId:"fixture",ownerIdNo:"0".repeat(13),send:false}));
    const {filename}=JSON.parse(made).made;
    if (filename) await measure("download-file",()=>api("efile/"+filename));
  }
  await measure("edit",i=>api("entries/e0",{merchant:"수정"+i},"PATCH"));
  await measure("answers",i=>api("answers",{vatPrepaid:i},"PATCH"));
  await measure("documents",i=>api("documents",file("card.csv","카드이용내역\n이용일,가맹점,이용금액,승인번호\n2026-10-02,문구점,"+(33000+i)+","+(800000+i))));
  const doc= (await (await api("state")).json()).business.docs[0];
  await measure("original",()=>api("documents/"+doc.id+"/file"));
  const backup=await measure("backup.zip",()=>api("backup.zip"));
  await measure("restore",()=>api("restore",file("backup.zip",backup)));
  for(const name of ["forms/vat.pdf","forms.pdf","export.xlsx","bundle.zip"]) await measure(name,()=>api(name));
  if (more) {
    const docs=(await (await api("state")).json()).business.docs;
    await measure("confirm",i=>api("documents/"+docs[i].id+"/sure",{}));
    await measure("remove-original",i=>api("documents/"+docs[i].id,undefined,"DELETE"));
    assert.equal((await (await api("state")).json()).business.entries.length,10000);
    await measure("profile",i=>api("profile",{name:"합성"+i},"PATCH"));
    await measure("period",i=>api("period",{year:2026,half:1+i%2},"PATCH"));
    await measure("add",i=>api("entries",{direction:"sale",evidence:"etc",total:11000+i,date:"2026-09-20"}));
    await measure("delete",i=>api("entries/e"+i,undefined,"DELETE"));
    await measure("undo",()=>api("undo",{}),async i=>{
      const changed=await api("entries/e9",{merchant:"시험"+i},"PATCH");
      assert.equal(changed.status,200);
      await changed.arrayBuffer();
    });
    await measure("tenant",i=>api("tenants/t"+i,{name:"합성"+i},"PATCH"));
    await measure("remove-tenant",i=>api("tenants/t"+i,undefined,"DELETE"));
    await measure("filing-date",i=>api("vat-filing-date",{year:2026,half:2,date:"2027-01-0"+(1+i)},"PATCH"));
    await measure("filed",i=>api("filed",{id:"vat",done:!(i%2)},"PATCH"));
    assert.equal((await (await api("state")).json()).business.entries.length,10000);
    await measure("mode",i=>api("mode",{mode:i%2?"personal":"business"}));
    await measure("personal",i=>api("personal",{year:2026,answers:{gross:10000+i}},"PATCH"));
    await measure("add-item",i=>api("items",{date:"2026-05-01",category:"medicalSelf",amount:11000+i}));
  }
} finally { await server.stop(); }
if (process.argv.includes("--budget")) assert.deepEqual(slow,[], "반복 요청 중앙값 300ms 초과");
