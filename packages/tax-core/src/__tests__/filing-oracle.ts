// 앱/krvat 의존성 없음. data/law-corpus.json의 2026년 공급분과 data/forms의 기입란만 사용한다.
// 부가가치세법 제29·30·37·40·42·46·47·60·63조, 영 제65·81·84·89·111조, 규칙 제47조.
// 별지 제21호 (1)~(30), 제44호 (5)~(29), 소득세법 시행규칙 별지 제19호 ①~③, 작성방법 3·4.
export type Kind = "general" | "simplified" | "exempt";
export type Row = {
  date:string; buy:boolean; proof:"tax_invoice"|"invoice"|"card"|"cash_receipt"|"etc";
  net:number; tax:number; purpose?:"asset"|"rent"; sent?:string; issued?:string;
};
const part=(n:number,m:number,d:number)=>Number(BigInt(n)*BigInt(m)/BigInt(d));
const dec="2026-12-31";
export function sample(kind:Kind,i:number){
  let state=0x20261231^Math.imul(i,0x9e3779b9);
  const draw=(n:number)=>{
    state=(Math.imul(state,1664525)+1013904223)>>>0;
    return Math.floor(state*n/2**32);
  };
  const rows:Row[]=[];
  const add=(buy:boolean,proof:Row["proof"],net:number,extra:Partial<Row>={})=>{
    const tax=proof==="invoice" || kind==="exempt"&&proof!=="tax_invoice" ? 0 : part(net,1,10);
    rows.push({buy,proof,net,tax,date:dec,...extra});
  };
  const general=kind==="general",free=kind==="exempt";
  const sector:"도서"|"상가"|"음식점"|"소매업"=free?"도서":i%5===0?"상가":general&&i%5===1?"음식점":"소매업";
  const prepaid=draw(1000000);
  const deposits=sector==="상가"?[draw(80000000)+1000000,draw(95000000)+1000000]:[];
  const cancel=draw(90000)*10+110;
  const early="2027-01-11",late="2027-01-12";
  add(false,"etc",888880,{date:"2027-01-01"});
  add(false,"etc",333330,{date:"2025-12-31"});
  if(free){
    add(false,"invoice",10000000+draw(1250000000),{date:"2026-01-01"});
    add(false,"invoice",-cancel);
    add(false,"card",2000000+draw(30000000));
    add(false,"cash_receipt",draw(999999)+1);
    add(false,"etc",i%2?-1-cancel:cancel);
    for(const proof of ["invoice","tax_invoice"] as const){
      add(true,proof,1000000+draw(3000000),{sent:early});
      add(true,proof,-cancel,{sent:early});
      add(true,proof,1000000+draw(2000000),{sent:late});
    }
    add(true,"card",draw(1000000)+1);
  }else{
    if(general&&i%5===2)add(false,"card",690000000+draw(15000000),{date:"2026-06-30"});
    if(sector!=="상가"){
      add(false,"card",10000000+draw(12000000),{date:general?"2026-07-01":"2026-01-01"});
      add(false,"card",-cancel);
    }
    add(false,"etc",general?draw(8000000)+1000000:50000000+draw(9000000));
    if(general){
      add(false,"tax_invoice",18000000+draw(9000000),{issued:dec,sent:dec});
      add(false,"tax_invoice",2000000+draw(1000000),{issued:late,sent:late});
      add(false,"tax_invoice",-cancel);
      add(true,"tax_invoice",1000000+draw(500000),{issued:late,sent:late});
    }
    add(true,"tax_invoice",1000000+draw(4000000),{purpose:"asset"});
    add(true,"tax_invoice",cancel);
    add(true,"tax_invoice",-cancel);
    if(sector==="음식점")add(true,"invoice",draw(55000000)+1);
    if(sector==="소매업"){
      // 간이는 공통매입 총액을 짝수, 과세:면세를 1:1로 두어 나머지 처리와 분리한다.
      const taxable=rows.filter(r=>!r.buy&&r.date.startsWith("2026")).reduce((s,r)=>s+r.net+r.tax,0);
      add(false,"invoice",general?5000000+draw(12000000):taxable);
      add(true,"tax_invoice",1000000+draw(100000)*20,{purpose:"rent"});
    }
  }
  return {kind,sector,rows,deposits,prepaid} as const;
}
export type Sample=ReturnType<typeof sample>;
function sum(rows:Row[],field:"net"|"tax"|"gross"="gross"){
  return rows.reduce((s,r)=>s+(field==="gross"?r.net+r.tax:r[field]),0);
}
export function exemptAnswer({rows}:Sample){
  const year=rows.filter(r=>r.date.startsWith("2026"));
  const sales=year.filter(r=>!r.buy),buys=year.filter(r=>r.buy);
  const by=(kind:Row["proof"])=>sum(sales.filter(r=>r.proof===kind));
  const received=(kind:Row["proof"],online:boolean)=>sum(buys.filter(r=>r.proof===kind&&
    (!!r.sent&&r.sent<="2027-01-11")===online));
  return [sum(sales),by("invoice"),by("card"),by("cash_receipt"),by("etc"),received("invoice",true),
    received("invoice",false),received("tax_invoice",true),received("tax_invoice",false),
    sum(buys.filter(r=>r.proof==="card")),sum(buys)];
}
export function vatAnswer({kind,rows,prepaid,deposits}:Sample){
  const simple=kind==="simplified";
  const period=rows.filter(r=>r.date>=(simple?"2026-01-01":"2026-07-01")&&r.date<=dec);
  const sales=period.filter(r=>!r.buy&&r.proof!=="invoice");
  const purchases=period.filter(r=>r.buy&&r.proof==="tax_invoice");
  const exempt=sum(period.filter(r=>!r.buy&&r.proof==="invoice"));
  const cards=sales.filter(r=>r.proof==="card");
  // 7.1~8.31 62일, 9.1~12.31 122일. 한 세입자씩 원 단위 반올림.
  const interest=deposits.reduce((s,d,i)=>s+part(d*31*(i?122:62)+182500,1,365000),0);
  const base=sum(sales,simple?"gross":"net")+interest;
  const shared=purchases.filter(r=>r.purpose==="rent");
  if(simple){
    const output=part(base,deposits.length?40:15,1000);
    const input=part(sum(purchases)-sum(shared)+part(sum(shared),base,base+exempt),5,1000);
    const credits=Math.min(output,input+part(sum(cards),13,1000));
    return {base,output,input,credits,prepaid,fine:0,payable:output-credits-prepaid,interest,exempt};
  }
  const invoices=sales.filter(r=>r.proof==="tax_invoice");
  const output=part(sum(invoices,"net"),1,10)+part(sum(cards,"net"),1,10)
    +part(sum(sales.filter(r=>r.proof==="etc"),"net")+interest,1,10);
  const raw=sum(period.filter(r=>r.buy&&r.proof==="invoice"));
  const deemed=part(Math.min(raw,part(base,75,100)),9,109);
  const denied=part(sum(shared,"tax"),exempt,base+exempt);
  const input=sum(purchases,"tax")+deemed-denied;
  const first=sum(rows.filter(r=>r.date==="2026-06-30"&&r.proof==="card"));
  const card=Math.min(Math.max(0,10000000-part(first,13,1000)),part(sum(cards),13,1000));
  const credits=Math.min(Math.max(0,output-input),card+200*invoices.filter(r=>r.sent&&r.sent===r.issued).length);
  const late=(items:Row[])=>sum(items.filter(r=>r.issued&&r.issued>"2027-01-11"),"net");
  const fine=part(late(invoices),1,100)+part(late(purchases),1,200);
  return {base,output,input,credits,prepaid,fine,payable:output-input-credits+fine-prepaid,interest,exempt};
}
