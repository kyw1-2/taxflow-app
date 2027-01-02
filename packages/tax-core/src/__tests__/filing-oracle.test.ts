import { execFileSync } from "node:child_process";
import path from "node:path";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { expect, it } from "vitest";
import { businessFilings,businessForms,createBook,createPersonalBook,filingRange,lateBusiness,simpleVat,type Entry,type FormId } from "../index";
import { efileBlock,efileInput } from "../../../../services/api/src/efile";
import { exemptFiling } from "../../../../services/api/src/efile-exempt";
import { renderForm } from "../../../../services/api/src/forms-pdf";
import { exemptAnswer,sample,vatAnswer,type Sample } from "./filing-oracle";

// 전체 출력물 재검증은 TAXFLOW_ALL_FILING_PDFS=1. 평소에는 유형별 10개를 인쇄한다.
const allPdf=process.env.TAXFLOW_ALL_FILING_PDFS==="1";
const vatDay="2027-01-25",freeDay="2027-02-10";
const settings={hometaxId:"synthetic",ownerIdNo:"0".repeat(13),premises:{owned:true,tables:3,chairs:8,employees:1}};
const exemptSettings={ownerIdNo:"0101013"+"0".repeat(6),hometaxId:"fixture",scope:"single",sales:"02",purchases:"02",taxPurchases:"02"} as const;
function ledger({kind,rows,prepaid,sector,deposits}:Sample){
  const b=createBook("2026-12-31"),free=kind==="exempt";
  const industryCode={"상가":"701201","음식점":"552101","도서":"523511","소매업":"525101"}[sector];
  Object.assign(b.profile,{taxpayer:kind,bizNo:free?"000-90-00001":"1234567891",name:"가상상점",address:"합성시",owner:"가나",
    phone:"0000000000",openDate:"2024-01-01",industryCode,bizType:free?"소매업":deposits.length?"부동산업":sector,
    bizItem:deposits.length?"비주거용 건물 임대업":sector});
  Object.assign(b.answers,{selfFiling:false,vatPrepaid:prepaid,smallPriorSales:true,consumerFacing:!deposits.length});
  b.tenants=deposits.map((deposit,i)=>({id:String(i),deposit,rent:0,name:"가상"+i,no:i?"9999999997":"1111111119",
    floor:"1",unit:"101",area:"85.5",from:i?"2026-09-01":"2026-07-01",to:i?"2026-12-31":"2026-08-31"}));
  b.entries=rows.map((r,i):Entry=>({id:String(i),docIds:[],reason:"",merchant:"합성",merchantNo:"9999999997",
    date:r.date,direction:r.buy?"purchase":"sale",account:r.buy?r.purpose??"goods":"sales",use:"business",
    supply:r.net,vat:r.tax,total:r.net+r.tax,evidence:r.proof,issuedOn:r.issued,sentOn:r.sent,
    registered:r.proof==="card",electronic:r.proof.endsWith("invoice")?true:undefined,
    serves:r.purpose==="rent"?"shared":r.buy?"taxed":undefined}));
  return b;
}

// 인터페이스 경계에서 실제 인코딩된 파일을 읽는다. 전자신고 어댑터와 동일하게 차이가 있으면 중단한다.
function decode(batch:ReturnType<typeof efileInput>[]){
  return JSON.parse(execFileSync("python3",["-I","-B","-c",`
import json,sys
sys.path.insert(0,sys.argv[1])
import krvat
out=[]
for i,item in enumerate(json.load(sys.stdin)):
    result=krvat.build(item["input"])
    assert not krvat.errors(result["issues"]), (i,krvat.errors(result["issues"])[:1])
    parsed=krvat.parse(result["bytes"])
    assert not krvat.errors(parsed["issues"]), i
    for code,fields in item["expect"].items():
        row=next(r["fields"] for r in parsed["records"] if r["record"]==code)
        assert all((row.get(k) or 0)==v for k,v in fields.items()), (i,[k for k,v in fields.items() if (row.get(k) or 0)!=v])
        out.append(row)
print(json.dumps(out,default=str,ensure_ascii=False))
`,path.resolve(__dirname,"../../../../vendor/krvat")],{input:JSON.stringify(batch),encoding:"utf8",timeout:90000,
    maxBuffer:8*1024*1024})) as Record<string,number>[];
}

async function pdf(b:ReturnType<typeof ledger>,id:FormId){
  const {bytes}=await renderForm(id,{version:2,mode:"business",business:b,personal:createPersonalBook(vatDay)},id==="exempt-status"?freeDay:vatDay);
  const task=getDocument({data:bytes,verbosity:0});
  try{
    const page=await (await task.promise).getPage(1);
    if(id==="exempt-status"){
      // getTextContent는 이웃한 두 칸을 한 문자열로 묶을 수 있다. 인쇄 명령별로 시작·끝 좌표를 잰다.
      const {fnArray,argsArray}=await page.getOperatorList();
      let size=0,left=0,y=0;
      const values:{left:number;right:number;y:number;amount:number}[]=[];
      for(const [i,op] of fnArray.entries()){
        const args=argsArray[i];
        if(op===OPS.setFont)size=args[1];
        if(op===OPS.setTextMatrix){
          const matrix=args[0];
          left=matrix[4]*1.7;
          y=(page.view[3]!-matrix[5]-size*0.35)*1.7;
        }
        if(op!==OPS.showText||!(Math.abs(y-650)<4||Math.abs(y-799)<4))continue;
        let text="",right=left;
        for(const glyph of args[0]){
          if(typeof glyph==="number"){right-=glyph*size*1.7/1000;continue;}
          right+=glyph.width*size*1.7/1000;
          text+=glyph.unicode;
        }
        if(/^-?[0-9,]+$/.test(text))values.push({left,right,y,amount:Number(text.replaceAll(",",""))});
      }
      return (x:number,row:number)=>{
        const item=values.find(v=>Math.abs(v.y-row)<4&&Math.abs(v.right-x)<4);
        expect(item,JSON.stringify(values)).toBeDefined();
        expect(values.some(v=>v!==item&&Math.abs(v.y-row)<4&&v.left<item!.right&&v.right>item!.left)).toBe(false);
        return item!.amount;
      };
    }
    const text=(await page.getTextContent()).items.filter(t=>"str" in t).filter(t=>t.str.trim());
    return (x:number,y:number)=>Number(text.filter(t=>t.fontName===text.at(-1)?.fontName&&Math.abs((t.transform[4]+t.width)*1.7-x)<4&&
      Math.abs((page.view[3]!-t.transform[5]-t.height*0.35)*1.7-y)<4).map(t=>t.str.replace(/[ ,]/g,"")).join(""));
  }finally{await task.destroy();}
}

it.each(["general","simplified"] as const)("%s 1,000건 독립 검산 · 신고서와 파일",async kind=>{
  const simple=kind==="simplified",id=simple?"vat-simple":"vat";
  for(let start=0;start<1000;start+=100){
    const batch=[],answers:ReturnType<typeof vatAnswer>[]=[];
    for(let i=start;i<start+100;i++){
      const fixture=sample(kind,i),v=vatAnswer(fixture),b=ledger(fixture);
      expect(efileBlock(b,vatDay),String(i)).toBeNull();
      const form=businessForms(b).find(f=>f.id===id)!;
      const line=(no:string)=>form.lines.find(l=>l.no===no);
      const value=(no:string)=>line(no)?.tax??0;
      const home=businessFilings(b).find(f=>f.id===id)!;
      const base=simple?"13":"9";
      expect([line(base)?.amount,value(base),value(simple?"15":"18"),value(simple?"24":"21"),
        value(simple?"26":"24"),value(simple?"28":"29"),value(simple?"29":"30"),home.amount,form.result?.amount],String(i))
        .toEqual([v.base,v.output,v.input,v.credits,v.prepaid,v.fine,v.payable,v.payable,Math.abs(v.payable)]);
      if(allPdf||i%101===0){
        const cell=await pdf(b,id);
        expect(simple?[cell(612,569),cell(908,569),cell(908,836),cell(908,936)]:
          [cell(638,519),cell(907,519),cell(907,962),cell(446,1294)]).toEqual([v.base,v.output,v.payable,v.interest]);
      }
      answers.push(v);
      batch.push(efileInput(b,settings,vatDay));
    }
    const files=decode(batch);
    if(allPdf)console.info(kind,start+100);
    expect(files).toHaveLength(100);
    files.forEach((f,j)=>{
      const v=answers[j]!;
      const fields=simple?["매입세금계산서등공제세액_21.7.1.이후","공제세액","예정부과(신고)세액","실차감납부할세액","기타수입금액합계","면세수입금액합계"]:
        ["차감합계세액","경감공제합계세액","예정고지세액","차감납부할세액","과세표준명세수입금액제외금액","면세사업합계수입금액"];
      expect(["과세표준금액","산출세액",...fields].map(k=>Number(f[k])),String(start+j))
        .toEqual([v.base,v.output,v.input,v.credits,v.prepaid,v.payable,v.interest,v.exempt]);
      if(!simple)expect(f["가산세액계"]).toBe(v.fine);
    });
  }
},allPdf?1800000:180000);

it("면세 1,000건 독립 검산 · 연간 매출 및 적격증명 11칸",async()=>{
  for(let i=0;i<1000;i++){
    const fixture=sample("exempt",i),answer=exemptAnswer(fixture),b=ledger(fixture);
    const form=businessForms(b).find(f=>f.id==="exempt-status")!;
    expect(form.lines.map(l=>l.amount),String(i)).toEqual(answer);
    const {file,view}=exemptFiling(b,exemptSettings,freeDay);
    expect(file,JSON.stringify(view)).not.toBeNull();
    expect([[587,602],[660,673],[647,660],[905,918],[673,686],[701,716],[716,731],[731,746],[746,761],[883,896],[686,701]]
      .map(([a,z])=>Number(file!.bytes.toString("ascii",a,z))),String(i)).toEqual(answer);
    if(allPdf||i%101===0||i===520){
      const cell=await pdf(b,"exempt-status");
      if(allPdf&&(i+1)%100===0)console.info("exempt",i+1);
      expect([297,377,600,746,912].map(x=>cell(x,650)).concat([339,419,577,669,912,256].map(x=>cell(x,799)))).toEqual(answer);
    }
  }
},allPdf?1800000:120000);

it("기한 다음 날, 폐업한 달의 성탄절 연장과 해를 넘긴 7일 감면, 업종 둘",()=>{
  const b=ledger(sample("general",2)),e=ledger(sample("exempt",4)),s=ledger(sample("simplified",3));
  expect(filingRange(b).due).toBe(vatDay);
  expect(efileBlock(b,"2027-01-26")).toContain("기한");
  expect(filingRange(e).due).toBe(freeDay);
  expect(exemptFiling(e,exemptSettings,"2027-02-11").view.block).toContain("기한");
  expect(lateBusiness(e,"exempt-status","2027-02-11")).toBeNull();
  s.profile.bizType="소매업,제조업";
  expect(simpleVat(s).payable).toBeNull();
  expect(efileBlock(s,vatDay)).toBeTruthy();
  b.answers.vatPrepaid=0;
  b.profile.closeDate="2026-11-23";
  b.entries=[{...b.entries[0]!,date:b.profile.closeDate,supply:10000000,vat:1000000,total:11000000}];
  expect(filingRange(b)).toMatchObject({start:"2026-07-01",end:"2026-11-23",due:"2026-12-28"});
  expect(efileBlock(b,"2026-12-28")).toContain("폐업");
  expect(lateBusiness(b,"vat","2027-01-04")).toMatchObject({cut:75,penalty:51540});
  expect(lateBusiness(b,"vat","2027-01-05")).toMatchObject({cut:50,penalty:101760});
});

it("음수 수정분과 양수의 합에서 원 미만을 버리고 신고서에는 10원 미만도 보존한다",async()=>{
  const b=ledger(sample("general",4));
  b.answers.vatPrepaid=0;
  b.entries=[-159,101,10008].map((supply,i)=>({...b.entries[0]!,id:String(i),date:"2026-12-31",
    evidence:i===2?"etc":"tax_invoice",electronic:false,supply,vat:Math.trunc(supply/10),total:supply+Math.trunc(supply/10)}));
  const form=businessForms(b).find(f=>f.id==="vat")!;
  const tax=(no:string)=>form.lines.find(l=>l.no===no)?.tax;
  // (-159+101)/10 → -5, 10008/10 → 1000. 국고금 실제 수납액과 구분한다.
  expect([tax("1"),tax("4"),tax("9"),tax("30")]).toEqual([-5,1000,995,995]);
  const cell=await pdf(b,"vat");
  expect([cell(907,348),cell(907,962)]).toEqual([-5,995]);
});
