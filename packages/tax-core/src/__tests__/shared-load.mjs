// 실기기에서만 따로 측정한다. node --import tsx packages/tax-core/src/__tests__/shared-load.mjs
import { createCanvas } from "@napi-rs/canvas";
import { localApi } from "./local-api.mjs";
import assert from "node:assert/strict";

const server = await localApi({shared:true});
const timer = setTimeout(()=>process.exit(1),58000);
try {
  const c=createCanvas(700,330), x=c.getContext("2d");
  x.fillStyle="#fff"; x.fillRect(0,0,700,330); x.font="32px sans-serif"; x.fillStyle="#111";
  ["신용카드 매출전표","SAMPLE MARKET","2025-09-01","공급가액  10,000","부가세  1,000","결제금액  11,000"]
    .forEach((line,k)=>x.fillText(line,25,45+46*k));
  const photo = new Blob([c.toBuffer("image/png")],{type:"image/png"});
  const clients = Array.from({length:20},(_,i)=>server.client(i+1));
  await Promise.all(clients.map(async call=>assert.equal((await call("mode",{mode:"business"})).status,200)));
  const start=performance.now();
  const results = await Promise.all(clients.map(async (call,i)=>{
    const data=new FormData();
    data.append("file",photo,"sample.png");
    data.append("file",new Blob(["카드이용내역\n이용일,가맹점,이용금액\n2025-09-02,문구점,"+(20000+i)]),"table.csv");
    const reply=await call("documents",data);
    const {results=[],state}=await reply.json();
    const failed=2-results.filter(r=>r.status==="check" || r.status==="done").length;
    const isolated=state?.business.entries.some(e=>e.total===20000+i) && state.business.entries.some(e=>e.total===11000) &&
      state.business.entries.every(e=>[20000+i,11000].includes(e.total));
    return {time:Math.round(performance.now()-start),failed,isolated,
      errors:results.filter(r=>r.status==="failed").map(r=>r.message)};
  }));
  const times=results.map(r=>r.time).sort((a,b)=>a-b);
  const failures=results.reduce((s,r)=>s+r.failed,0);
  console.log({visitors:20,files:40,failures,failedRequests:results.filter(r=>r.failed).length,
    correct:results.filter(r=>r.isolated).length,medianMs:times[9],maxMs:times.at(-1),
    apiPeakMiB:Math.ceil(await server.peak()),errors:[...new Set(results.flatMap(r=>r.errors))]});
  assert.equal(failures,0);
  assert.ok(results.every(r=>r.isolated));
} finally { clearTimeout(timer); await server.stop(); }
