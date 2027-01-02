import type { LawCorpus } from "./law-corpus";
import type { NtsQaCorpus } from "./nts-qa";

type RecordValue = Record<string,unknown>;
const object=(value:unknown):value is RecordValue=>!!value && typeof value==="object" && !Array.isArray(value);
const fields=(value:RecordValue,keys:string[])=>keys.every(key=>typeof value[key]==="string");
const count=(value:unknown):value is number=>typeof value==="number" && Number.isSafeInteger(value) && value>=0;
const numeric=(value:RecordValue,keys:string[])=>keys.every(key=>count(value[key]));
const strings=(value:unknown):value is string[]=>Array.isArray(value)&&value.every(item=>typeof item==="string");
const invalid=()=>new Error("reference corpus format invalid");

/** Validate the release snapshot once, without cloning its large article texts.
 * JSON syntax alone does not establish that the snapshot is complete. */
export function validatedLawCorpus(value:unknown):LawCorpus {
 if(!object(value)||!fields(value,["corpusVersion","syncedAt","source","sourceBaseUrl"])
   ||!numeric(value,["requestedDocuments","documentCount","lawCount","baseLawCount","decreeCount","ruleCount","articleCount"])
   ||!Array.isArray(value.documents)||!value.documents.length||value.documents.length!==value.documentCount
   ||!Array.isArray(value.errors))throw invalid();
 const ids=new Set<string>(),titles=new Set<string>();
 let articles=0;
 const kinds={law:0,decree:0,rule:0};
 for(const doc of value.documents){
  if(!object(doc)||!fields(doc,["id","lawId","baseTitle","title","lsiSeq","lsId","effectiveLabel","promulgationLabel","fetchedUrl","sourceHash"])
    ||(doc.kind!=="law"&&doc.kind!=="decree"&&doc.kind!=="rule")||!Array.isArray(doc.articles)||!count(doc.articleCount)
    ||doc.articleCount!==doc.articles.length||ids.has(doc.id as string)||titles.has(doc.title as string))throw invalid();
  ids.add(doc.id as string);titles.add(doc.title as string);kinds[doc.kind]++;
  const keys=new Set<string>();
  for(const article of doc.articles){
   if(!object(article)||!fields(article,["key","heading","title","text"])||keys.has(article.key as string))throw invalid();
   keys.add(article.key as string);
  }
  articles+=doc.articleCount;
 }
 if(articles!==value.articleCount||kinds.law!==value.lawCount||kinds.decree!==value.decreeCount||kinds.rule!==value.ruleCount)throw invalid();
 return value as unknown as LawCorpus;
}
function officialNtsUrl(value:unknown):boolean{
 if(typeof value!=="string")return false;
 try{
  const url=new URL(value);
  return url.protocol==="https:"&&!url.username&&!url.password&&(url.hostname==="nts.go.kr"||url.hostname.endsWith(".nts.go.kr"));
 }catch{return false;}
}
export function validatedNtsQa(value:unknown):NtsQaCorpus {
 if(!object(value)||!fields(value,["qaVersion","syncedAt","source","sourceBaseUrl"])||!numeric(value,["scannedCount","documentCount"])
   ||!object(value.categoryCounts)||!Object.values(value.categoryCounts).every(count)
   ||!Array.isArray(value.documents)||!value.documents.length||value.documents.length!==value.documentCount)throw invalid();
 const ids=new Set<string>(),numbers=new Set<string>();
 for(const doc of value.documents){
  if(!object(doc)||!fields(doc,["id","title","taxType","docNo","registeredAt","summary","answer","sourceUrl"])
    ||!strings(doc.issueTags)||!strings(doc.relatedLaws)||!officialNtsUrl(doc.sourceUrl)
    ||ids.has(doc.id as string)||numbers.has(doc.docNo as string))throw invalid();
  ids.add(doc.id as string);numbers.add(doc.docNo as string);
 }
 return value as unknown as NtsQaCorpus;
}
