// node --import tsx packages/tax-core/src/__tests__/upgrade-210.mjs
// 2.10.0 태그의 서버와 계산 코드를 함께 사용한다. 빈 시험 폴더에서만 원본과 ZIP을 만든다.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, symlink } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as XLSX from "xlsx";
import { localApi } from "./local-api.mjs";
import * as current from "../index.ts";

const root=await mkdtemp(path.join(process.cwd(),".upgrade-210-"));
const env={ TAXFLOW_DATA_DIR:path.join(root,"synthetic"), TAXFLOW_DOWNLOADS:path.join(root,"downloads") };
const modes=["business","personal"];
const originals=new Map(), backups=new Map(), saved=new Map(), expected=new Map();
function file(name,bytes) {
  const form=new FormData();
  form.append("file",new Blob([bytes]),name);
  return form;
}
async function request(api,route,body,method) {
  const reply=await api(route,body,method);
  assert.equal(reply.status,200,route+" "+reply.status);
  return reply;
}
function amounts(core,mode,book) {
  return core[mode+"Forms"](book).map(form=>[form.id,form.result?.amount,
    ...form.lines.map(line=>[line.no,line.amount,line.tax])]);
}
async function verify(api,state,mode,remapped) {
  const book=state[mode], before=saved.get(mode);
  assert.equal(state.mode,mode);
  assert.deepEqual(amounts(current,mode,book),expected.get(mode));
  assert.equal(book.docs.length,2);
  const ids=new Map();
  for (const doc of book.docs) {
    const old=before.docs.find(d=>d.name===doc.name);
    assert.equal(doc.id!==old.id,remapped);
    ids.set(doc.id,old.id);
    const original=await request(api,"documents/"+doc.id+"/file");
    assert.deepEqual(Buffer.from(await original.arrayBuffer()),originals.get(doc.name));
  }
  const rows=b=>mode==="business"?b.entries:b.items;
  assert.ok(rows(book).length>=2);
  const restored=JSON.parse(JSON.stringify(rows(book)),(key,v)=>
    key==="docIds"?v.map(id=>ids.get(id)):key==="docId"?ids.get(v):v);
  assert.deepEqual(restored,rows(before));
  console.log(mode,remapped?"restore":"open",rows(book).length,"rows, 2 originals, all form amounts OK");
}

try {
  const src="packages/tax-core/src/__tests__/local-api.mjs";
  const archive=execFileSync("git",["archive","v2.10.0","services/api/src","services/api/package.json",
    "packages/tax-core/package.json","packages/tax-core/src","package.json"],{maxBuffer:32*1024*1024});
  execFileSync("tar",["-xf","-","-C",root],{input:archive});
  await mkdir(path.join(root,"node_modules/@taxflow"),{recursive:true});
  await symlink("../../packages/tax-core",path.join(root,"node_modules/@taxflow/tax-core"),"junction");
  const old=await import(pathToFileURL(path.join(root,"packages/tax-core/src/index.ts")).href);
  const legacy=await import(pathToFileURL(path.join(root,src)).href);
  const source=await legacy.localApi({env});
  try {
    const api=source.client();
    for (const mode of modes) {
      await request(api,"mode",{mode});
      if(mode==="business") await request(api,"period",{year:2026,half:2},"PATCH");
      else await request(api,"personal",{year:2026,answers:{gross:42000000,withheld:1500000}},"PATCH");
      const label=mode==="business"?"사업":"개인";
      const header=["이용일","가맹점","이용금액","승인번호"];
      const wb=XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([header,["2026-11-02",label+"서점",22000,"900002"]]),"카드이용내역");
      for(const [ext,bytes] of [["csv",Buffer.from("카드이용내역\n"+header.join(",")+"\n2026-10-01,"+label+"문구,11000,900001")],
        ["xlsx",XLSX.write(wb,{bookType:"xlsx",type:"buffer"})]]) {
        const name=label+" 카드."+ext;
        originals.set(name,bytes);
        const {results,state}=await (await request(api,"documents",file(name,bytes))).json();
        assert.equal(results[0].status,"done");
        saved.set(mode,state[mode]);
      }
      expected.set(mode,amounts(old,mode,saved.get(mode)));
      backups.set(mode,await (await request(api,"backup.zip")).blob());
    }
  } finally { await source.stop(); }
  const upgraded=await localApi({env});
  try {
    const api=upgraded.client();
    for(const mode of modes) await verify(api,await (await request(api,"mode",{mode})).json(),mode,false);
  } finally { await upgraded.stop(); }
  const dest=await localApi();
  try {
    const api=dest.client();
    for(const mode of modes) {
      const restored=await (await request(api,"restore",file("backup.zip",backups.get(mode)))).json();
      await verify(api,restored,mode,true);
      if(mode==="personal") {
        const id=restored.business.docs[0].id;
        assert.equal((await api("documents/"+id+"/file")).status,404);
        await verify(api,await (await request(api,"mode",{mode:"business"})).json(),"business",true);
      }
    }
  } finally { await dest.stop(); }
} finally { await rm(root,{force:true,recursive:true}); }
