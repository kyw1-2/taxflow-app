import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { businessForms, createBook, createPersonalBook, type Entry } from "../index";

const today = "2027-02-10";
const input = { ownerIdNo: "0101013" + "0".repeat(6), hometaxId: "fixture", scope: "single" };
const dir = mkdtempSync(join(tmpdir(),"exempt-test-"));
let app: Awaited<ReturnType<typeof import("../../../../services/api/src/server").buildServer>>;
const url = "/api/efile-exempt";
const post = (over = {}) => app.inject({ method:"POST", url, payload:{...input,...over} });
beforeAll(async () => {
  vi.stubEnv("TAXFLOW_DATA_DIR",dir);
  vi.stubEnv("TAXFLOW_NO_AUTOSTART","1");
  vi.stubEnv("TAXFLOW_SHARED","0");
  vi.spyOn(Date,"now").mockReturnValue(Date.parse(today+"T00:00:00Z"));
  app = await (await import("../../../../services/api/src/server")).buildServer();
});
afterAll(async () => {
  await app?.close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(dir,{recursive:true,force:true});
});

function line(evidence:Entry["evidence"], total:number, direction: Entry["direction"]="sale", electronic?:boolean): Entry {
  return {direction,evidence,total,supply:total,vat:0,electronic,id:String(total),date:"2026-10-12",merchant:"합성",account:"etc",use:"business",docIds:[],reason:"합성"};
}
function sample(){
  const b=createBook(today);
  b.period={year:2026,half:1};
  Object.assign(b.profile,{taxpayer:"exempt",bizNo:"000-90-00001",name:"가상서점",owner:"가나",bizType:"소매업",bizItem:"도서",industryCode:"523511",openDate:"2026-03-03"});
  b.entries=[line("card",12345),line("cash_receipt",7654),line("etc",-1),line("card",333,"purchase")];
  return b;
}
function save(b=sample(),mode="business"){
  writeFileSync(join(dir,"workspace.json"),JSON.stringify({version:2,business:b,personal:createPersonalBook(today),mode}));
}
it("1282 기본·수입 내역 독립 바이트 대조와 신고서 일치",async()=>{
  const b=sample();save(b);
  const r=await post();
  expect(r.statusCode).toBe(200);
  expect(r.headers["content-disposition"]).toContain("20270210C102400.01");
  // 설명서 Ⅰ.3, Ⅱ.1. 별도 Python 표준 코덱과 손으로 센 위치만 사용한다.
  execFileSync("python3",["-I","-B","-c",`
import sys
head, row, tail = sys.stdin.buffer.read().split(b"\\r\\n")
assert len(head)==1000 and len(row)==200 and tail==b""
assert head[:31]==b"11C1024000009000001   120260001"
assert head[31:64]==b"fixture".ljust(20)+b"2027021000001"
assert head[64:78]==b"0101013"+b"0"*6+b"Y"
assert head[78:138]==b" "*60
assert head[138:198]=="가상서점".encode("euc-kr").ljust(60)
assert head[198:228]=="가나".encode("euc-kr").ljust(30)
assert head[228:456]==b" "*228
assert head[456:536]=="소매업".encode("euc-kr").ljust(30)+"도서".encode("euc-kr").ljust(50)
assert head[536:587]==b"523511 202603032026123120260303        900020270210"
assert head[587:647]==b"000000000019998"*2+b"0"*15+b"000000000019998"
assert head[647:686]==b"0000000012345"+b"0"*13+b"-000000000001"
assert head[686:761]==b"000000000000333"+b"0"*60
assert head[761:896]==b"0"*28+b" "*20+b"0"*84+b"333"
assert head[896:924]==b"ZZZZZZN000000000007654NNNNNN"
assert head[924:]==b"0"*43+b"ZZZZ"+b" "*29
assert row[:18]==b"15C102400523511 01" and row[18:98]==head[456:536]
assert row[98:143]==head[587:632] and row[143:]==b" "*57
`],{input:r.rawPayload});
  const view=businessForms(b).find(f=>f.id==="exempt-status")!;
  expect(view.result?.amount).toBe(19998);
  expect(Number(r.rawPayload.toString("ascii",602,617))).toBe(view.result?.amount);
});
it("합계표는 실제 제출방법을 묻고 전자·종이 수취액을 나눈다",async()=>{
  const b=sample();
  b.entries.push(line("invoice",31,"sale",true),line("invoice",12,"purchase",false),line("invoice",54,"purchase",true),
    line("tax_invoice",45,"purchase",true),line("tax_invoice",10,"purchase",false));save(b);
  const need=await post();
  expect(need.statusCode).toBe(422);
  expect(need.json().missing.map((m:{key:string})=>m.key)).toEqual(["purchases","sales","taxPurchases"]);
  const r=await post({purchases:"02",sales:"03",taxPurchases:"02"});
  expect(r.statusCode).toBe(200);
  const n=(a:number,b:number)=>Number(r.rawPayload.toString("ascii",a,b));
  expect([n(602,617),n(660,673),n(686,701),n(701,716),n(716,731),n(731,746),n(746,761)]).toEqual([20029,31,454,54,12,45,10]);
  expect(r.rawPayload.toString("ascii",896,902)).toBe("020302");
});
it("개인·검토표·미확인 거래와 누락값은 가짜 0을 쓰지 않는다",async()=>{
  save(sample(),"personal");expect((await post()).statusCode).toBe(409);
  const b=sample();b.profile.industryCode="940306";save(b);
  expect((await post()).json().block).toContain("검토표");
  save(); const state=(await app.inject({method:"GET",url})).json();
  expect(state.missing.map((m:{key:string})=>m.key)).toEqual(["ownerIdNo","hometaxId","scope"]);
  expect(JSON.stringify(state)).not.toContain(input.ownerIdNo);
  for(const alter of ["check","long","encoding","asset","year"]){
    const b=sample();
    if(alter==="check") b.entries[0]!.check="확인";
    if(alter==="long") b.profile.name="가".repeat(31);
    if(alter==="encoding") b.profile.name="가😀";
    if(alter==="asset") b.entries[0]!.account="asset";
    if(alter==="year") b.period.year=2025;
    save(b);expect((await post()).statusCode,alter).toBe(422);
  }
});

it("두 업종과 공동사업자 수입을 각각 대조하고 12·16 레코드로 나눈다",async()=>{
  const b=sample();
  b.entries=[line("card",300000),line("cash_receipt",300000)];
  b.profile.phone="02-647-1234";b.profile.mobile="010-0000-0000";
  save(b);
  const industries={primary:400000,others:[{code:"522082",type:"소매업",item:"복권",amount:200000}]};
  const partners=[
    {name:"가나",no:input.ownerIdNo,share:"62.5000",amounts:[250000,125000]},
    {name:"다라",no:"0202024"+"0".repeat(6),share:"37.5",amounts:[150000,75000]},
  ];
  const report={scope:"joint",industries,partners};
  const result=await post(report);
  expect(result.statusCode).toBe(200);
  const rows=result.rawPayload.toString("latin1").split("\r\n");
  expect(rows.map(r=>r.length)).toEqual([1000,200,200,130,130,50,50,50,50,0]);
  const [main,one,two,a,c]=rows;
  expect(main!.slice(59,63)).toBe("0001");
  expect(main!.slice(918,919)).toBe("Y");
  expect(main!.slice(298,310)).toBe("  02 6471234");
  expect(main!.slice(392,406)).toBe(" 01000000000  ");
  expect(one!.slice(9,18)).toBe("523511 01");
  expect(two!.slice(9,18)).toBe("522082 02");
  expect(Number(one!.slice(113,128))+Number(two!.slice(113,128))).toBe(600000);
  expect(a!.slice(0,15)).toBe("12C102400000001");
  expect(a!.slice(90,114)).toBe("000000000375000062500012");
  expect(c!.slice(90,114)).toBe("000000000225000037500022");
  expect(rows.slice(5,9).map(r=>r.trimEnd())).toEqual([
    "16C102400000001523511 010000000250000","16C102400000001522082 020000000125000",
    "16C102400000002523511 010000000150000","16C102400000002522082 020000000075000"]);
  expect((await post({...report,industries:{...industries,primary:399999}})).statusCode).toBe(422);
  expect((await post({...report,partners:[partners[0],{...partners[1],amounts:[150000,75001]}]})).statusCode).toBe(422);
  expect((await post({...report,partners:[partners[0],{...partners[1],share:"37.4999"}]})).statusCode).toBe(422);
  expect((await post({scope:"multiple",industries})).rawPayload.length).toBe(1406);
  expect((await post({scope:"joint"})).json().missing[0].key).toBe("partners");
});

it("지분율과 다른 업종의 금액만 적으면 주업종과 개인별 금액은 장부에서 나온다",async()=>{
  const b=sample();
  b.entries=[line("card",300000),line("cash_receipt",300001)];
  save(b);
  const industries={others:[{code:"522082",type:"소매업",item:"복권",amount:200000}]};
  const partners=[{name:"가나",no:input.ownerIdNo,share:"66.6667"},{name:"다라",no:"0202024"+"0".repeat(6),share:"33.3333"}];
  const result=await post({scope:"joint",industries,partners});
  expect(result.statusCode).toBe(200);
  const rows=result.rawPayload.toString("latin1").split("\r\n");
  expect([rows[1],rows[2]].map(r=>Number(r!.slice(113,128)))).toEqual([400001,200000]);
  expect(rows.slice(5,9).map(r=>Number(r.slice(24,37)))).toEqual([266668,133334,133333,66666]);
  expect([rows[3],rows[4]].map(r=>Number(r!.slice(90,105)))).toEqual([400002,199999]);
  expect((await post({scope:"joint",partners:[partners[0],{...partners[1],share:"33.3332"}]})).statusCode).toBe(422);
  industries.others[0]!.amount=600001;
  expect((await post({scope:"multiple",industries})).json().block).toContain("다른 업종");
});

it("미등록 개인은 명시한 경우에만 지정 업종과 대표자 번호로 신고한다",async()=>{
  const b=sample();
  Object.assign(b.profile,{bizNo:"",name:"",industryCode:"940926",bizType:"서비스업",bizItem:"소프트웨어프리랜서"});
  save(b);
  expect((await post()).json().missing[0].key).toBe("bizNo");
  const r=await post({unregistered:true});
  expect(r.statusCode).toBe(200);
  expect(r.rawPayload.toString("ascii",9,23)).toBe(input.ownerIdNo+"1");
  expect(r.rawPayload.toString("ascii",63,78)).toBe("2"+input.ownerIdNo+"Y");
  // 18번: 주민등록번호로 신고하면 상호에 대표자 성명을 적는다.
  expect(r.rawPayload.subarray(138,168)).toEqual(r.rawPayload.subarray(198,228));
  expect(Number(r.rawPayload.toString("ascii",602,617))).toBe(19998);
  b.profile.industryCode="523511";save(b);
  expect((await post({unregistered:true})).statusCode).toBe(422);
  save();expect((await post({unregistered:true})).statusCode).toBe(422);
});

it("한글로 적을 성명과 소재지는 외국 문자를 임의로 바꾸지 않는다",async()=>{
  for(const patch of [{owner:"JAMES"},{address:"가상시 예시로 APT"},{name:"書店"}]){
    const b=sample();Object.assign(b.profile,patch);save(b);
    const res=await post();
    expect(res.statusCode).toBe(422);
    expect(res.json().block).toContain("한글");
  }
  const b=sample();b.profile.owner="가 나";b.profile.email="test@example.invalid";save(b);
  const r=await post();
  expect(r.statusCode).toBe(200);
  expect(r.rawPayload.toString("ascii",406,426)).toBe("test@example.invalid");
  expect(r.rawPayload.subarray(198,202)).toEqual(Buffer.from("b0a1b3aa","hex"));
});

const invoiceURL=url+"/invoices";
const invoicePost=(over={})=>app.inject({method:"POST",url:invoiceURL,payload:{
  ownerIdNo:input.ownerIdNo,office:"123",postalCode:"12345",lateIds:["late"],...over,
}});
function invoices(){
  const b=sample();
  Object.assign(b.profile,{address:"가상길",phone:"02-000-0000"});
  const row=(id:string,n:number,sale:boolean,electronic:boolean): Entry=>({
    ...line("invoice",n,sale?"sale":"purchase",electronic),id,merchantNo:sale?"000-91-00008":"000-92-00005",
  });
  b.entries=[row("a",10,true,false),row("b",-30,true,false),row("c",55,true,true),
    row("late",90,false,true),row("e",300,false,true),row("f",10,false,false),line("tax_invoice",88,"purchase",true)];
  return b;
}
it("867 매출·매입 한 파일, 감액과 지연 전송은 명세에, 기한 내 전자는 E에만",async()=>{
  const b=invoices();save(b);
  const r=await invoicePost();
  expect(r.statusCode).toBe(200);
  expect(r.headers["content-disposition"]).toContain("H0009000.001");
  expect(r.headers["cache-control"]).toBe("no-store");
  execFileSync("python3",["-I","-B","-c",`
import sys
a,b,c,d,e,p,q,r,end=sys.stdin.buffer.read().split(b"\\r\\n")
assert end==b"" and all(len(x)==230 for x in (a,b,c,d,e,p,q,r))
def k(s,n):return s.encode("euc_kr").ljust(n)
no=b"0009000001"
who=k("가상서점",40)
name=k("가나",30)
place=k("12345",10)+k("가상길",70)
assert a==b"A123202702103      "+no+who+b"0101013"+b"0"*6+name+place+k("02-000-0000",15)+b"00001101"+b" "*15
assert b==b"B123000001"+no+who+name+place+b" "*60
period=b"2026202603032026123120270210"
sale=b"1722123000001"+no
buy=b"1822123000001"+no
neg=b"0000010000021"+b"00000000000020"
pos=b"0000010000010"+b"00000000000055"
assert c==b"C"+sale+period+neg*2+b"0"*27+b" "*97
assert d==b"D"+sale+b"0009100008"+k("합성",40)+b"00002100000000000020"+b" "*136
assert e==b"E"+sale+period+pos*2+b"0"*27+b" "*97
assert p==b"C"+buy+period+b"0000010000020"+b"00000000000100"+b" "*151
assert q==b"D"+buy+b"0009200005"+k("합성",40)+b"00002000000000000100"+b" "*136
assert r==b"E"+buy+period+b"0000010000010"+b"00000000000300"+b" "*151
`],{input:r.rawPayload});
  const forms=businessForms(b);
  expect(forms.find(f=>f.id==="exempt-sales")?.result?.amount).toBe(35);
  expect(forms.find(f=>f.id==="exempt-purchases")?.result?.amount).toBe(400);
});
it("867 홈택스 목록에 전송일자가 있으면 늦은 계산서를 묻지 않는다",async()=>{
  const b=invoices();save(b);
  const asked=await invoicePost();
  for(const e of b.entries) if(e.electronic) e.sentOn=e.id==="late"?"2027-01-12":"2027-01-11";
  save(b);
  const view=(await app.inject({method:"GET",url:invoiceURL})).json();
  expect(view.electronicIds).toEqual([]);
  expect(view.missing.map((m:{key:string})=>m.key)).not.toContain("lateIds");
  const sent=await invoicePost({lateIds:[]});
  expect(sent.rawPayload.equals(asked.rawPayload)).toBe(true);
});
it("867 미확인 전송·사업자번호·세무서·우편번호 누락과 다른 장부는 차단",async()=>{
  const b=invoices();save(b);
  const missing=(await app.inject({method:"GET",url:invoiceURL})).json();
  expect(missing.missing.map((m:{key:string})=>m.key)).toEqual(expect.arrayContaining(["ownerIdNo","office","postalCode","lateIds"]));
  expect((await invoicePost({lateIds:["a"]})).statusCode).toBe(422);
  b.entries[0]!.merchantNo="";save(b);
  expect((await invoicePost()).statusCode).toBe(422);
  // 등록증에 적힌 세무서 이름이 있으면 코드를 묻지 않는다.
  b.profile.taxOffice="북대전세무서";save(b);
  expect((await app.inject({method:"GET",url:invoiceURL})).json().missing.map((m:{key:string})=>m.key)).not.toContain("office");
  save(invoices(),"personal");
  expect((await invoicePost()).statusCode).toBe(409);
});
it("867 전자 매입만 있을 때는 매출과 D 없이 매입 C·E",async()=>{
  const b=invoices();b.entries=b.entries.filter(e=>e.id==="e");save(b);
  const r=await invoicePost({lateIds:[]});
  expect(r.statusCode).toBe(200);
  const rows=r.rawPayload.toString("latin1").split("\r\n");
  expect(rows.map(x=>x.slice(0,1))).toEqual(["A","B","C","E",""]);
  expect(rows[2]!.slice(52,79)).toBe("0".repeat(27));
  expect(rows[3]!.slice(52,79)).toBe("0000010000010"+"00000000000300");
});

it("1282 단일 원화 채널 5칸으로 검토표와 채널을 쓰고 합계 대조",async()=>{
  const b=sample();
  Object.assign(b.profile,{industryCode:"940306",bizType:"서비스",bizItem:"미디어"});
  b.entries=[line("card",12500),line("card",34000)];save(b);
  const creator={name:"모의채널",url:"https://example.invalid/a",opened:"2026-03-15",platform:"001",withheld:1500};
  const scope="creator-krw-per-entry-no-cash";
  const r=await post({scope,creator});
  expect(r.statusCode).toBe(200);
  const [head,row,base,ch,end]=r.rawPayload.toString("latin1").split("\r\n");
  expect([head!.length,row!.length,base!.length,ch!.length,end]).toEqual([1000,200,200,1300,""]);
  expect(head!.slice(902,905)).toBe("Y01");
  expect(base!.slice(0,9)).toBe("17C333300");
  expect(base!.slice(9,89)).toBe(row!.slice(18,98));
  expect(base!.slice(89)).toBe("940306 0000002"+"46500".padStart(15,"0")+"1500".padStart(13,"0")+"0".repeat(35)+" ".repeat(34));
  expect(ch!.slice(0,15)).toBe("18C333300000001");
  expect(new TextDecoder("euc-kr").decode(Buffer.from(ch!.slice(15,515),"latin1")).trim()).toBe(creator.name);
  expect(ch!.slice(515,1015).trim()).toBe(creator.url);
  expect(ch!.slice(1015)).toBe("20260315001"+" ".repeat(274));
  expect((await post({scope,creator:{...creator,withheld:undefined}})).statusCode).toBe(422);
  b.entries[0]!.sales={source:"매출표",month:true};save(b);
  expect((await post({scope,creator})).statusCode).toBe(422);
});

it("867 거래처 이름 대체 문구나 빈 번호로는 명세를 만들지 않는다",async()=>{
  for(const merchant of ["거래처","이름 없음","이름을 못 읽은 가게"]) {
    const b=invoices();
    for(const row of b.entries) if(row.direction==="sale") row.merchant=merchant;
    save(b);
    expect.soft((await invoicePost()).statusCode).toBe(422);
  }
  const b=invoices();b.entries[0]!.merchantNo="0".repeat(10);save(b);
  expect((await invoicePost()).statusCode).toBe(422);
});

it("저장한 폐업일과 같은 날을 다시 적거나 생략해도 같은 면세 파일을 만든다",async()=>{
  const b=sample();
  const closedOn="2026-10-31";
  save(b);
  const manual=await post({closedOn});
  expect(manual.statusCode).toBe(200);
  expect(manual.rawPayload.toString("ascii",551,575)).toBe("202610312026030320261031");
  b.profile.closeDate=closedOn;
  save(b);
  const same=await post({closedOn});
  expect(same.statusCode).toBe(200);
  expect(same.rawPayload).toEqual(manual.rawPayload);
  expect((await post()).rawPayload).toEqual(manual.rawPayload);
  for (const date of ["2026-10-30","2026-11-01"]) {
    const conflict=await post({closedOn:date});
    expect(conflict.statusCode).toBe(422);
    expect(conflict.json().block).toContain("폐업일");
  }
  b.profile.closeDate="2027-01-01";
  save(b);
  expect((await post()).rawPayload.toString("ascii",551,575)).toBe("2026123120260303        ");
});
