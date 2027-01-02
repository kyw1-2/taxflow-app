import { expect,it } from "vitest";
import { createBook,createPersonalBook,selectPeriod,type Doc,type Entry } from "../index";
import { createSnapshot,snapshotDiff,filingData } from "../../../../services/api/src/workflows/filing";
import type { Workspace } from "../../../../services/api/src/store";

const date="2026-11-03",id="00000000-0000-4000-8000-000000000001";
const doc=(key:string):Doc=>({id:key,name:key,sha256:key.repeat(64),size:1,ext:"csv",uploadedAt:date,
  type:"tax_invoice",status:"done",message:"",fields:[],entryCount:1,duplicateCount:0});
function fixture(){
  const ws:Workspace={version:2,mode:"business",business:createBook(date),personal:createPersonalBook(date)};
  const b=ws.business;
  function add(key:string,when:string,direction:Entry["direction"]="sale"){
    b.docs.push(doc(key));
    b.entries.push({id:key,date:when,direction,evidence:"tax_invoice",account:"goods",use:"business",reason:"",
      merchant:"합성",total:11000,supply:10000,vat:1000,docIds:[key]});
  }
  const fail=(message:string):never=>{throw new Error(message)};
  const save=(formId:"vat"|"sales-invoices"|"exempt-status",receiptHash?:string)=>{
    createSnapshot(ws,{id,revision:"0".repeat(64),formId,status:receiptHash?"receiptAttached":"draft",receiptHash},fail);
    return filingData(b).snapshots[0]!.sourceRefs.map(r=>r.name);
  };
  return {b,add,save,diff:()=>snapshotDiff(ws,id,fail).sourceChanges};
}

it("부가세 판본에는 해당 반기 거래·예정고지와 직접 지정한 접수증만 남긴다",()=>{
  const {b,add,save,diff}=fixture();
  add("a",date); add("b","2026-03-01");add("c","2025-12-31");
  b.answers.vatPrepaid=100;
  b.docs.push({...doc("d"),applied:{year:2026,half:2,key:"vatPrepaid",amount:100}},
    {...doc("e"),applied:{year:2026,half:1,key:"vatPrepaid",amount:100}},doc("f"));
  expect(save("vat",doc("f").sha256)).toEqual(["a","d","f"]);
  add("1","2027-01-01"); add("2","2026-06-30");
  expect(diff()).toEqual({added:[],removed:[]});
  add("3","2026-12-31");
  b.docs=b.docs.filter(d=>d.id!=="a");
  selectPeriod(b,{year:2027,half:1});
  expect(diff()).toMatchObject({added:[{name:"3"}],removed:[{name:"a"}]});
});

it("매출처별 합계표의 근거에 같은 반기 매입을 넣지 않는다",()=>{
  const {add,save,diff}=fixture();
  add("a",date); add("b",date,"purchase");
  expect(save("sales-invoices")).toEqual(["a"]);
  add("c",date,"purchase");
  expect(diff()).toEqual({added:[],removed:[]});
});

it("연간 면세 신고에는 두 반기의 원본을 포함하되 다음 해는 뺀다",()=>{
  const {b,add,save,diff}=fixture();
  b.profile.taxpayer="exempt";
  add("a",date);add("b","2026-01-01");
  for(const e of b.entries)Object.assign(e,{evidence:"invoice",electronic:true,vat:0,supply:e.total});
  expect(save("exempt-status")).toEqual(["a","b"]);
  add("c","2027-01-01");
  expect(diff()).toEqual({added:[],removed:[]});
});

it("원본을 지우지 않아도 거래일을 다음 기간으로 고치면 근거에서 빠진다",()=>{
  const {b,add,save,diff}=fixture();
  add("a",date); save("vat");
  b.entries[0]!.date="2027-01-01";
  expect(diff()).toMatchObject({added:[],removed:[{name:"a"}]});
});
