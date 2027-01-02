import {afterAll,beforeAll,expect,it,vi} from "vitest";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import type {FastifyInstance} from "fastify";
import {validatedLawCorpus,validatedNtsQa} from "../../../../services/api/src/reference-corpus";
import {corpusLoader} from "../../../../services/api/src/corpus-loader";
const doc={id:"law1",lawId:"1",baseTitle:"합성법",title:"합성법",lsiSeq:"1",lsId:"1",effectiveLabel:"2027",promulgationLabel:"2027",fetchedUrl:"https://law.go.kr",sourceHash:"synthetic",kind:"law",articleCount:1,articles:[{key:"제1조",heading:"(합성)",title:"합성",text:"합성 검증"}]};
const law={corpusVersion:"test",syncedAt:"2027-01-02",source:"합성",sourceBaseUrl:"https://law.go.kr",requestedDocuments:1,documentCount:1,lawCount:1,baseLawCount:1,decreeCount:0,ruleCount:0,articleCount:1,documents:[doc],errors:[]};
const answer={id:"answer1",title:"합성 답변",taxType:"종합소득세",docNo:"합성-1",registeredAt:"20270101",summary:"합성",answer:"합성",issueTags:[],relatedLaws:[],sourceUrl:"https://taxlaw.nts.go.kr/example"};
const qa={qaVersion:"test",syncedAt:"2027-01-02",source:"합성",sourceBaseUrl:"https://taxlaw.nts.go.kr",scannedCount:2,documentCount:1,categoryCounts:{종합소득세:2},documents:[answer]};
it("정상 스냅샷은 같은 객체로 쓰고 불완전한 자료/중복 조문/잘못된 회신 링크는 거절한다",()=>{
 expect(validatedLawCorpus(law)).toBe(law);expect(validatedNtsQa(qa)).toBe(qa);
 for(const bad of [{}, {...law,articleCount:7},{...law,documentCount:2},{...law,documents:[{...doc,articles:[{...doc.articles[0],text:null}]}]},
  {...law,articleCount:2,documents:[{...doc,articleCount:2,articles:[doc.articles[0],doc.articles[0]]}]}])
    expect(()=>validatedLawCorpus(bad)).toThrow();
 for(const bad of [{}, {...qa,documentCount:2}, {...qa,documents:[{...answer,relatedLaws:[null]}]},
  {...qa,documents:[{...answer,sourceUrl:"http://taxlaw.nts.go.kr/example"}]},
  {...qa,documents:[{...answer,sourceUrl:"https://example.invalid"}]}])
    expect(()=>validatedNtsQa(bad)).toThrow();
});
it("문법상 정상인 손상 JSON도 첫 로딩 후 영구 캐시하지 않고 자료 복구 시 다시 읽는다",async()=>{
 let now=50;let damaged=true;const read=vi.fn(async()=>validatedLawCorpus(damaged?{...law,articleCount:0}:law));
 const load=corpusLoader(read,()=>now,30);
 expect(await load()).toBeNull();
 damaged=false;now=79;expect(await load()).toBeNull();expect(read).toHaveBeenCalledOnce();
 now=80;expect(await Promise.all([load(),load()])).toEqual([law,law]);expect(read).toHaveBeenCalledTimes(2);
});
let dir:string,app:FastifyInstance;
beforeAll(async()=>{
 dir=await mkdtemp(path.join(tmpdir(),"taxflow-reference-"));vi.stubEnv("TAXFLOW_DATA_DIR",dir);vi.stubEnv("TAXFLOW_NO_AUTOSTART","1");
 vi.stubEnv("TAXFLOW_SHARED","1");vi.stubEnv("LOG_LEVEL","silent");
 app=await (await import("../../../../services/api/src/server")).buildServer();
});
afterAll(async()=>{await app?.close();await rm(dir,{recursive:true,force:true});vi.unstubAllEnvs();});
it("법령 자료 장애는 국세청 답변과 구분하며 실제 조문 미존재와 읽기 장애의 응답을 분리한다",async()=>{
 const lawModule=await import("../../../../services/api/src/law-corpus"),qaModule=await import("../../../../services/api/src/nts-qa");
 const noLaw=vi.spyOn(lawModule,"loadLawCorpus").mockResolvedValue(null);
 try {
  const partial=await app.inject({url:"/api/law?"+new URLSearchParams({q:"업무용승용차"})});
  expect(partial.statusCode).toBe(200);expect(partial.json().unavailable).toEqual(["law"]);
  expect(partial.json().law).toEqual([]);expect(partial.json().qa.length).toBeGreaterThan(0);
  expect((await app.inject({url:"/api/article?law=test&article=test"})).statusCode).toBe(503);
  const noQa=vi.spyOn(qaModule,"loadNtsQa").mockResolvedValue(null);
  try {
   expect((await app.inject({url:"/api/law?q=example"})).json()).toEqual({law:[],qa:[],unavailable:["law","qa"]});
  }finally{noQa.mockRestore();}
 }finally{noLaw.mockRestore();}
 const missing=await app.inject({url:"/api/article?law=test&article=test"});
 expect(missing.statusCode).toBe(404);
 const empty=await app.inject({url:"/api/law?q=zzzzzz-no-law"});
 expect(empty.json()).toEqual({law:[],qa:[]});
});
