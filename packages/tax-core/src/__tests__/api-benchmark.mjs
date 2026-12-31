// node --import tsx packages/tax-core/src/__tests__/api-benchmark.mjs
import assert from "node:assert/strict";
import { createBook, createPersonalBook } from "../index.ts";
import { localApi } from "./local-api.mjs";

for (const size of [5000,20000]) {
  const business=createBook("2025-12-25");
  business.period={year:2025,half:2};
  business.autoPeriod=false;
  business.entries=Array.from({length:size},(_,i)=>({
    id:"e"+i,docIds:[],date:"2025-09-"+String(1+i%28).padStart(2,"0"),merchant:"합성"+i,
    direction:"purchase",evidence:"card",supply:10000+10*i,vat:1000+i,total:11000+11*i,
    account:"supplies",reason:"합성",use:"business",approvalNo:String(100000+i),
  }));
  const server=await localApi({initial:{version:2,mode:"business",business,personal:createPersonalBook("2025-12-25")}});
  const api=server.client();
  try {
    const report={size};
    for (const step of ["state","edit","upload","pdf"]) {
      const times=[];
      for (let i=0;i<4;i++) {
        const data=new FormData();
        data.append("file",new Blob(["카드이용내역\n이용일,가맹점,이용금액,승인번호\n2025-10-02,문구점,"+(33000+i)+","+(800000+i)]),"card.csv");
        const start=performance.now();
        const response=await (step==="edit"?api("entries/e0",{merchant:"변경"+i},"PATCH"):
          step==="upload"?api("documents",data):api(step==="state"?"state":"forms/vat.pdf"));
        const bytes=Buffer.from(await response.arrayBuffer());
        if(i) times.push(performance.now()-start);
        assert.equal(response.status,200);
        if(step==="pdf") assert.equal(bytes.subarray(0,4).toString(),"%PDF");
        else {
          const result=JSON.parse(bytes);
          if(step==="upload") assert.equal(result.state.business.entries.length,size+i+1);
          else if(step==="edit") assert.equal(result.business.entries[0].merchant,"변경"+i);
          else assert.equal(result.business.entries.length,size);
        }
      }
      report[step]={ms:Math.round(times.sort((a,b)=>a-b)[1]),peakMiB:Math.ceil(await server.peak())};
    }
    console.log(JSON.stringify(report));
  } finally { await server.stop(); }
}
