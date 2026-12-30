// 태그가 있는 로컬 저장소에서 node --import tsx packages/tax-core/src/__tests__/tag-roundtrip.mjs
import { execFileSync } from "node:child_process";
import { mkdtemp,writeFile,rm } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { localApi } from "./local-api.mjs";
import * as current from "../index.ts";

const day = "2026-12-29";
const root = await mkdtemp(path.join(process.cwd(),".tag-books-"));
function amounts(core,mode,book) {
  const forms = core[mode+"Forms"](book);
  const values = new Map();
  for (const form of forms) {
    const add=(k,n)=>{
      if (n==null) return;
      let key = form.id+"/"+k;
      while(values.has(key)) key+="+";
      assert.ok(Number.isSafeInteger(n));
      values.set(key,n);
    };
    add("result",form.result?.amount);
    for (const line of form.lines) {
      add(line.no+"/amount",line.amount);
      add(line.no+"/tax",line.tax);
    }
  }
  return values;
}
try {
  for (const version of ["v2.0.0","v2.1.0","v2.2.0","v2.3.0"]) {
    const folder=await mkdtemp(path.join(root,version+"-"));
    const src=version+":packages/tax-core/src";
    const git=(...args)=>execFileSync("git",args,{encoding:"utf8"});
    for (const file of git("ls-tree","--name-only",src).split("\n").filter(f=>/^[\w-]+\.ts$/.test(f))) {
      await writeFile(path.join(folder,file),git("show",src+"/"+file));
    }
    const old=await import(pathToFileURL(path.join(folder,"index.ts")).href);
    const initial={version:2,mode:"business",business:old.createDemoBook(day),personal:old.createDemoPersonal(day)};
    const source=await localApi({initial});
    const call=source.client();
    const copies=[];
    try {
      for (const mode of ["business","personal"]) {
        const opened=await (await call("mode",{mode})).json();
        assert.deepEqual(opened[mode],JSON.parse(JSON.stringify(initial[mode])));
        const then=amounts(old,mode,initial[mode]);
        const now=amounts(current,mode,opened[mode]);
        const changes=[...then].filter(([key,n])=>now.has(key) && now.get(key)!==n)
          .map(([key,n])=>[key,n,now.get(key)]);
        const backup=await call("backup.zip");
        assert.equal(backup.status,200);
        copies.push({mode,now,changes,data:await backup.blob()});
      }
    } finally {await source.stop();}
    for (const {mode,now,changes,data} of copies) {
      const dest=await localApi();
      try {
        const form=new FormData();
        form.append("file",data,"old.zip");
        const reply=await dest.client()("restore",form);
        assert.equal(reply.status,200,version+" "+mode);
        const restored=await reply.json();
        assert.equal(restored.mode,mode);
        assert.deepEqual(amounts(current,mode,restored[mode]),now);
        console.log(version,mode,"roundtrip",now.size,"fields OK","old vs current",changes);
      } finally {await dest.stop();}
    }
  }
} finally {await rm(root,{recursive:true,force:true});}
