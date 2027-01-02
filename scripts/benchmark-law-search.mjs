// Read-only, offline benchmark against the repository's packaged public corpus.
// Run the same script and Node version on both commits; compare digests before comparing time.
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { loadLawCorpus, searchLawCorpus } from "../services/api/src/law-corpus.ts";
import { loadNtsQa, searchNtsQa } from "../services/api/src/nts-qa.ts";

const [law, qa] = await Promise.all([loadLawCorpus(),loadNtsQa()]);
if (!law || !qa) throw Error("Packaged reference corpus unavailable");
const rows = [];
for (const query of ["소득세법", "사업", "세액공제", "월세 세액공제"]) {
  let result;
  const ms = [];
  for (let run=0; run<8; run++) {
    const start=performance.now();
    result=await Promise.all([searchLawCorpus(query,{limit:12}),searchNtsQa(query,{limit:8})]);
    if (run) ms.push(performance.now()-start);
  }
  ms.sort((a,b)=>a-b);
  rows.push({query,lawTotal:result[0].total,qaTotal:result[1].total,
    digest:createHash("sha256").update(JSON.stringify(result)).digest("hex").slice(0,16),
    medianMs:Number(ms[3].toFixed(1))});
}
console.log(JSON.stringify({node:process.version,corpus:law.corpusVersion,qa:qa.qaVersion,measured:7,warmup:1,rows},null,2));
