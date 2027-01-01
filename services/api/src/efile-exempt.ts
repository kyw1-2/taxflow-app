import { annualEvidence, annualRange, businessForms, exemptStatus, inYear, isRealDate, needsCheck, sentLate, taxOfficeCode, type Book } from "@taxflow/tax-core";
import { z } from "zod";
import { encodeKsc, isBizNo } from "./efile-income";
import { EfileError } from "./efile";
import { todayKst } from "./store";

// 자료실 1282 V01 Ⅰ.4, Ⅰ.6. 수의업은 검토표를 제출하지 않을 수 있다.
function needsSchedule(code: string) {
  const n = Number(code);
  return (851101 <= n && n <= 851901) || (809001 <= n && n <= 809022 && n !== 809006)
    || (703011 <= n && n <= 703017) || [921902,940302,940303,940304,659203,659204,659903,659900,
      671900,671901,671902,671903,701101,701102,701103,701104,701301,451102,451103,451105,940306].includes(n);
}

// Ⅱ.1.1 항목 28 미등록업종코드. 검토표 업종은 별도로 확인한다.
function allowsUnregistered(code:string) {
  return /^(94\d{4}|52208[012]|52398[45]|525200|70110[1-4]|701301|73000[0-8]|671201|45110[23]|809007|851903|851912|95000[012])$/.test(code);
}

const method = z.enum(["02","03"]);
export const exemptInput = z.object({
  ownerIdNo: z.string().max(20).regex(/^[\d -]*$/), hometaxId: z.string().trim().max(20).regex(/^[!-~]*$/),
  unregistered: z.boolean(), scope: z.enum(["single","multiple","joint","creator-krw-per-entry-no-cash"]),
  creator:z.object({
    name:z.string().trim().min(1).max(500),url:z.url({protocol:/^https?$/}).max(500),
    opened:z.iso.date(),platform:z.string().regex(/^0(?:0[1-9]|1[0-7])$/),
    withheld:z.int().min(0).max(9_999_999_999_999).optional(),
  }).strict(),
  industries: z.object({
    primary: z.int().optional(),
    others: z.array(z.object({
      code:z.string().regex(/^\d{6}$/),type:z.string().trim().min(1).max(30),item:z.string().trim().min(1).max(50),amount:z.int(),
    }).strict()).min(1).max(2),
  }).strict(),
  partners: z.array(z.object({
    name:z.string().trim().min(1).max(60),no:z.string().max(20).regex(/^[\d -]+$/),
    share:z.string().regex(/^\d{1,3}(?:\.\d{1,4})?$/),amounts:z.array(z.int().positive()).min(1).max(3).optional(),
  }).strict()).min(2).max(10000),
  closedOn: z.iso.date(), purchases: method, sales: method, taxPurchases: method,
}).partial().strict();

const compact = (s: string) => s.replaceAll("-","");
const digits = (s = "") => s.replace(/[ -]/g,"");
const blank = (n: number) => Buffer.alloc(n,32);
const ascii = (s: string) => Buffer.from(s,"ascii");
function field(label: string, value: string, width: number) {
  const { bytes, missing } = encodeKsc(value.normalize("NFC").trim());
  if (missing.length || /[\x00-\x1f\x7f]/.test(value)) throw new EfileError(label+"에 신고 파일로 옮길 수 없는 글자가 있어요.");
  if (bytes.length > width) throw new EfileError(label+"이 신고서 칸보다 길어요. "+width+"바이트 안으로 적어 주세요.");
  return Buffer.concat([bytes, blank(width-bytes.length)]);
}
function korean(label:string, value:string, width:number) {
  if (/(?!\p{Script=Hangul})\p{L}/u.test(value.normalize("NFC")))
    throw new EfileError(label+"의 외국 문자를 한글 발음으로 적어 주세요.");
  return field(label,value,width);
}
function money(n: number, width = 15) {
  const sign = n < 0 ? "-" : "";
  const s = sign + String(Math.abs(n)).padStart(width-sign.length,"0");
  if (!Number.isSafeInteger(n) || s.length !== width) throw new EfileError("금액이 신고서 칸에 맞지 않아요. 원 단위와 자릿수를 확인해 주세요.");
  return ascii(s);
}

function phone(value:string, width:number) {
  const number = value?.replace(/[-\s()]/g,"") ?? "";
  if (!number) return blank(width);
  if (!/^\d{1,12}$/.test(number)) throw new EfileError("전화번호를 확인해 주세요.");
  const parts = /^(02|0\d{2})(\d{3,4})(\d{4})$/.exec(number);
  return ascii((parts ? parts.slice(1).map(p=>p.padStart(4)).join("") : number).padEnd(width));
}

function validBirth(id:string, year:number, birth?:string) {
  const born = (/[3478]/.test(id[6] ?? "") ? 2000 : /[09]/.test(id[6] ?? "") ? 1800 : 1900) + Number(id.slice(0,2));
  return /^\d{13}$/.test(id) && isRealDate(born,Number(id.slice(2,4)),Number(id.slice(4,6))) &&
    born <= year && (!birth || compact(birth) === String(born)+id.slice(2,6));
}

export function exemptFiling(book: Book, input: z.infer<typeof exemptInput> = {}, today = todayKst()) {
  const p = book.profile, year = book.period.year, range = annualRange(book);
  const missing: {key:string; label:string}[] = [];
  const notes = ["개인정보가 든 평문 파일이에요. 전송 전에 국세청 세무자료 암호화 전환 프로그램을 이용하세요."];
  const creatorScope=input.scope==="creator-krw-per-entry-no-cash";
  const canCreator=p.industryCode==="940306";
  const state = (block: string | null) => ({year, due:range.due, missing, block, notes, canCreator,
    canUnregister: !p.bizNo?.trim() && allowsUnregistered(p.industryCode)});
  const stop = (reason: string | null) => ({view:state(reason), file:null});
  if (p.taxpayer !== "exempt") return stop("면세사업자 장부에서만 만들 수 있어요.");
  if (year !== 2026) return stop("2026년 귀속 사업장현황신고만 지원해요.");
  if (today <= range.end) return stop("2027년 1월 1일부터 만들 수 있어요.");
  if (today > range.due) return stop("2월 10일 정기 신고 기한이 지났어요. 홈택스에서 확인해 주세요.");
  if (creatorScope && (!canCreator || input.industries || input.partners) || !creatorScope && input.creator)
    return stop("1인 미디어 단독 사업의 한 채널만 검토표를 만들 수 있어요.");
  if (canCreator && !input.scope) missing.push({key:"creator",label:"원화만 받는 한 채널의 이름·주소·개설일·플랫폼·원천징수세액"});
  if (needsSchedule(p.industryCode) && !(canCreator && (!input.scope || creatorScope))) return stop("이 업종은 수입금액 검토표가 필요해요. 홈택스에서 함께 작성해 주세요.");
  const no = digits(p.bizNo);
  if (input.unregistered && p.bizNo?.trim()) return stop("등록번호가 있는 장부예요. 미등록 여부를 확인해 주세요.");
  if (!input.unregistered && (!isBizNo(no) || !/^(80|89|9\d)$/.test(no.slice(3,5))))
    missing.push({key:"bizNo",label:!no && allowsUnregistered(p.industryCode) ? "사업자등록번호 또는 미등록 개인 선택" : "면세 개인사업자 등록번호"});
  for (const [key,label] of [["name",input.unregistered ? "" : "상호"],["owner","대표자명"],["bizType","업태"],["bizItem","종목"]] as const)
    if (label && !p[key]?.trim()) missing.push({key,label});
  if (!/^\d{6}$/.test(p.industryCode)) missing.push({key:"industryCode",label:"업종코드 6자리"});
  if (!z.iso.date().safeParse(p.openDate).success) missing.push({key:"openDate",label:"개업일"});
  const id = digits(input.ownerIdNo);
  if (!validBirth(id,year,p.birth))
    missing.push({key:"ownerIdNo",label:"대표자 생년월일과 맞는 주민·외국인등록번호 13자리"});
  if (!input.hometaxId) missing.push({key:"hometaxId",label:"홈택스 아이디"});
  if (!input.scope) missing.push({key:"scope",label:"사업 형태와 빠진 매출·수입 제외액·매입자발행분이 없는지 확인"});
  if (input.scope === "multiple" && !input.industries) missing.push({key:"industries",label:"업종별 수입금액"});
  if (input.scope === "joint" && !input.partners) missing.push({key:"partners",label:"대표자부터 공동사업자별 지분과 업종별 수입금액"});
  if ((input.scope === "single" && input.industries) || (input.scope !== "joint" && input.partners))
    return stop("신고 범위와 업종·공동사업자 내역이 달라요.");
  const savedClose = p.closeDate?.startsWith(year+"-") ? p.closeDate : undefined;
  if (savedClose && (!z.iso.date().safeParse(savedClose).success || input.closedOn && savedClose !== input.closedOn))
    return stop("장부에 저장한 폐업일과 신고할 폐업일을 확인해 주세요.");
  const closedOn = savedClose ?? input.closedOn;
  const end = closedOn ?? range.end;
  if (closedOn && (end < range.start || (!savedClose && end >= range.end))) return stop("폐업일은 개업 이후이고 과세기간 종료일보다 빨라야 해요.");
  if (book.entries.some(e => needsCheck(e) && (e.dateMissing || e.date.startsWith(year+"-"))))
    return stop("확인할 거래가 있어요. 원본을 봐 주세요.");
  const entries = book.entries.filter(e => inYear(e,year) && e.use !== "personal");
  if (entries.some(e => e.use === "ask")) return stop("업무용인지 고르지 않은 거래가 있어요.");
  if (entries.some(e => e.date > end || e.date < range.start)) return stop("영업 기간 밖의 거래가 있어요. 날짜를 확인해 주세요.");
  if (entries.some(e => e.direction === "sale" && e.account === "asset")) return stop("고정자산 매각 등 수입금액 제외분은 홈택스에서 나눠 적어 주세요.");
  const s = exemptStatus(book);
  if (s.review.length) return stop(s.review.join(" "));
  const sales=entries.filter(e=>e.direction==="sale");
  if (creatorScope) {
    if (input.creator?.withheld===undefined) missing.push({key:"creator",label:"채널 이름·주소·개설일·플랫폼·원천징수세액"});
    if (!sales.length || sales.some(e=>e.sales?.month || e.total<=0 || e.use!=="business") ||
        sales.length>9_999_999 || sales.reduce((n,e)=>n+e.total,0)!==s.total ||
        input.creator && (input.creator.opened>end || input.creator.withheld!==undefined && input.creator.withheld>s.total))
      return stop("채널 개설일과 수입·원천징수액을 확인해 주세요. 월 합계와 취소가 있으면 홈택스에서 검토표를 작성해 주세요.");
  }
  // 금액이 상쇄돼도 합계표 제출방법은 필요하다.
  const methods = ([
    ["purchases","매입처별 계산서","purchase","invoice"],
    ["sales","매출처별 계산서","sale","invoice"],
    ["taxPurchases","매입처별 세금계산서","purchase","tax_invoice"],
  ] as const).map(([key,label,direction,kind])=>{
    if (!entries.some(e => e.direction === direction && annualEvidence(e,book) === kind)) return "ZZ";
    if (!input[key]) missing.push({key,label:label+"합계표 별도 제출방법(전산매체 또는 서면)"});
    else notes.push(label+"합계표는 "+(input[key]==="02"?"전산매체":"서면")+"로 함께 제출하세요.");
    return input[key];
  });
  if (missing.length || !input.hometaxId) return stop(null);
  if (!Number.isSafeInteger(s.total)) return stop("수입금액의 자릿수를 확인해 주세요.");
  const stamp = compact(today), partners = input.partners ?? [];
  const others = input.industries?.others ?? [];
  const items = [{code:p.industryCode,type:p.bizType,item:p.bizItem,
    amount:input.industries?.primary ?? s.total-others.reduce((sum,i)=>sum+i.amount,0)}, ...others];
  if (others.length && items.some(i=>i.amount <= 0)) return stop("다른 업종의 수입금액이 장부의 매출보다 작은지 확인해 주세요.");
  if (new Set(items.map(i=>i.code)).size !== items.length) return stop("같은 업종코드는 한 줄로 합쳐 주세요.");
  if (!creatorScope && items.some(i=>needsSchedule(i.code))) return stop("검토표가 필요한 업종이 있어요. 홈택스에서 함께 작성해 주세요.");
  if (input.unregistered && items.some(i=>!allowsUnregistered(i.code))) return stop("미등록 개인으로 신고할 수 있는 업종코드를 확인해 주세요.");
  if (items.reduce((sum,i)=>sum+BigInt(i.amount),0n) !== BigInt(s.total))
    return stop("업종별 수입금액의 합이 장부와 달라요.");
  try {
    const industries = items.map((i,index)=>({
      code:field("업종코드",i.code,7),seq:money(index+1,2),amount:i.amount,
      industry:Buffer.concat([field("업태",i.type,30),field("종목",i.item,50)]),
    }));
    const {code,industry} = industries[0]!;
    const jointHeads:Buffer[] = [], details:Buffer[] = [];
    if (partners.length) {
      const seen = new Set<string>(), totals = items.map(()=>0n);
      const shares = partners.map(partner=>{
        const [whole,fraction=""] = partner.share.split(".");
        return Number(whole+fraction.padEnd(4,"0"));
      });
      // Ⅱ.2.2: 개인별 금액은 업종 수입 × 지분율. 나누고 남은 원은 대표자에게 둔다.
      const part = (amount:number,share:number)=>Number(BigInt(amount)*BigInt(share)/1000000n);
      const split = shares.map((share,index)=>items.map(i=>index ? part(i.amount,share)
        : i.amount-shares.slice(1).reduce((sum,other)=>sum+part(i.amount,other),0)));
      let sum = 0;
      for (const [index,partner] of partners.entries()) {
        const key = digits(partner.no), registered = key.length === 10;
        if (seen.has(key) || (registered ? !isBizNo(key) : !validBirth(key,year)))
          return stop("공동사업자 번호와 중복 여부를 확인해 주세요.");
        if (!index && key !== id && key !== no) return stop("대표자를 첫 줄에 적어 주세요.");
        seen.add(key);
        const amounts = partner.amounts ?? split[index]!;
        if (amounts.length !== items.length) return stop("각 공동사업자의 업종별 수입금액이 필요해요.");
        const seq = money(index+1,6), total = amounts.reduce((a,b)=>a+b,0), share = shares[index]!;
        const delta = BigInt(share)*BigInt(s.total)-BigInt(total)*1000000n;
        if (!share || share >= 1000000 || amounts.some(n=>n <= 0) ||
            partner.amounts && (delta >= BigInt(s.total) || -delta >= BigInt(s.total)))
          return stop("공동사업자 지분율과 개인별 수입금액을 확인해 주세요.");
        sum += share;
        jointHeads.push(Buffer.concat([ascii("12C102400"),seq,field("납세자번호",key,13),ascii("1Y"),
          korean("공동사업자 성명·상호",registered ? partner.name : partner.name.replace(/\s/g,""),60),money(total),money(share,7),ascii((index?"2":"1")+(registered?"1":"2")),blank(16)]));
        for (const [k,item] of industries.entries()) {
          const amount = amounts[k]!;
          totals[k] = totals[k]! + BigInt(amount);
          details.push(Buffer.concat([ascii("16C102400"),seq,item.code,item.seq,money(amount,13),blank(13)]));
        }
      }
      if (sum !== 1000000 || items.some((item,i)=>BigInt(item.amount) !== totals[i]))
        return stop("공동사업자의 지분율 합계가 100%인지, 업종별 합계가 장부와 맞는지 확인해 주세요.");
    }
    // 1282 72~74쪽, Ⅴ.2.16. 원화만, 줄마다 한 건, 후원금 등 별도 현금매출이 없는 범위만 명시적으로 선택한다.
    const schedule:Buffer[]=[];
    if (creatorScope && input.creator) {
      const c=input.creator;
      if (c.withheld===undefined) return stop(null);
      schedule.push(Buffer.concat([ascii("17C333300"),industry,code,money(sales.length,7),money(s.total),
        money(c.withheld,13),money(0,35),blank(34)]),
        Buffer.concat([ascii("18C333300000001"),field("채널명",c.name,500),field("채널 주소",c.url,500),
          ascii(compact(c.opened)+c.platform),blank(274)]));
      if(schedule[0]!.length!==200 || schedule[1]!.length!==1300) return stop("검토표 채널 정보를 확인해 주세요.");
    }
    // Ⅱ.1.1 47~56은 삭제 항목(개정 이력). 70~74 뒤의 29칸은 공백.
    const head = Buffer.concat([
      ascii("11C102400"),field("납세자 번호",input.unregistered ? id : no,13),ascii("1"+year+"0001"),field("아이디",input.hometaxId,20),
      ascii(stamp.slice(0,6)+"10"),money(partners.length ? partners.length-1 : 0,4),ascii((input.unregistered ? "2":"1")+id+"Y"),blank(60),
      korean("상호",input.unregistered ? p.owner.replace(/\s/g,"") : p.name,60),korean("성명",p.owner.replace(/\s/g,""),30),korean("주소",p.address ?? "",70),phone(p.phone,12),
      blank(82),phone(p.mobile,14),field("이메일",p.email ?? "",50),industry,code,
      ascii(compact(range.start)+compact(end)+compact(p.openDate)),field("폐업일",compact(closedOn ?? ""),8),ascii("9000"+stamp),
      money(s.total),money(s.total),money(0),money(s.total),money(s.card,13),money(s.invoice,13),money(s.other,13),
      money(s.proof),money(s.electronic),money(s.paper),money(s.taxElectronic),money(s.taxPaper),
      money(0,28),blank(20),money(0,74),money(s.slips,13),ascii(methods.join("")+(schedule.length?"Y01":"N00")),money(s.cash,13),
      ascii(partners.length ? "YNNNNN" : "NNNNNN"),money(0,43),ascii("ZZZZ"),blank(29),
    ]);
    const rows = industries.map(i=>Buffer.concat([ascii("15C102400"),i.code,i.seq,i.industry,
      money(i.amount),money(i.amount),money(0),blank(57)]));
    const form = businessForms(book).find(f=>f.id==="exempt-status");
    const amount = (a:number,b:number)=> Number(head.toString("ascii",a,b));
    if (head.length !== 1000 || rows.some(r=>r.length !== 200) || jointHeads.some(r=>r.length !== 130) ||
        details.some(r=>r.length !== 50) || form?.result?.amount !== amount(602,617) ||
        amount(587,602)!==amount(602,617)+amount(617,632) || amount(602,617)!==amount(632,647) ||
        amount(632,647)!==amount(647,660)+amount(660,673)+amount(673,686)+amount(905,918) ||
        amount(686,701)!==amount(701,716)+amount(716,731)+amount(731,746)+amount(746,761)+amount(883,896) ||
        rows.reduce((sum,r)=>sum+BigInt(r.toString("ascii",113,128)),0n)!==BigInt(s.total))
      return stop("신고서와 파일 합계가 달라요. 계산서와 결제 수단을 확인해 주세요.");
    const crlf=ascii("\r\n");
    return {view:state(null), file:{filename:stamp+"C102400.01",bytes:Buffer.concat([head,...rows,...jointHeads,...details,...schedule].flatMap(r=>[r,crlf]))}};
  } catch(error) {
    if (error instanceof EfileError) return stop(error.message);
    throw error;
  }
}

// 자료실 867 제4장, 1282 Ⅳ.2. 사업장현황신고 본표와 별개인 전산매체 H 파일.
export const invoiceInput = exemptInput.pick({ownerIdNo:true}).extend({
  office:z.string().trim().max(3).optional(), postalCode:z.string().trim().max(10).optional(),
  lateIds:z.array(z.string().min(1).max(128)).max(50000).optional(),
}).strict();

export function invoiceFiling(book:Book, input:z.infer<typeof invoiceInput>={}, today=todayKst()) {
  const p=book.profile, year=book.period.year, range=annualRange(book);
  const missing:{key:string;label:string}[]=[];
  const electronicIds:string[]=[];
  const view=(block:string|null)=>({year,due:range.due,missing,block,electronicIds,
    notes:["매출·매입 계산서만 한 파일에 담아요. 세금계산서와 사업장현황신고서는 별도예요. 개인정보가 있어 안전하게 보관하세요."]});
  const stop=(reason:string|null)=>({view:view(reason),file:null});
  if(p.taxpayer!=="exempt" || year!==2026) return stop("2026년 귀속 면세 개인사업자 장부에서만 만들 수 있어요.");
  if(today<=range.end || today>range.due) return stop("2027년 1월 1일부터 2월 10일까지 만들 수 있어요.");
  const no=digits(p.bizNo), id=digits(input.ownerIdNo), office=input.office ?? taxOfficeCode(p.taxOffice);
  if(!isBizNo(no)||!/^(80|89|9\d)$/.test(no.slice(3,5))) missing.push({key:"bizNo",label:"면세 개인사업자 등록번호"});
  if(!validBirth(id,year,p.birth)) missing.push({key:"ownerIdNo",label:"대표자 주민·외국인등록번호"});
  if(!/^\d{3}$/.test(office)||office==="000") missing.push({key:"office",label:"관할 세무서 코드 3자리"});
  if(!/^(?:\d{5}|\d{10})$/.test(input.postalCode??"")) missing.push({key:"postalCode",label:"우편번호 5자리 또는 법정동코드 10자리"});
  for(const [key,label] of [["name","상호"],["owner","대표자명"],["address","사업장 주소"]] as const)
    if(!p[key]?.trim()) missing.push({key,label});
  const tel=[p.phone,p.mobile].map(v=>digits(v?.replace(/[()]/g,""))).map(n=>
    /^(02|0\d{2})(\d{3,4})(\d{4})$/.exec(n)?.slice(1).join("-") ?? (/^\d{8}$/.test(n)?n.slice(0,4)+"-"+n.slice(4):"")).find(Boolean);
  if(!tel) missing.push({key:"phone",label:"연락 가능한 전화번호"});
  if(!z.iso.date().safeParse(p.openDate).success) missing.push({key:"openDate",label:"개업일"});
  const rows=book.entries.filter(e=>annualEvidence(e,book)==="invoice" && e.use!=="personal" && (e.dateMissing||e.date.startsWith(year+"-")));
  if(!rows.length) return stop("이 해에 발행하거나 받은 면세 계산서가 없어요.");
  if(rows.some(e=>e.check||e.dateMissing||e.use==="ask"||e.electronic===undefined||!z.iso.date().safeParse(e.date).success))
    return stop("계산서의 날짜·업무용 여부와 전자·종이 구분을 확인해 주세요.");
  if(rows.some(e=>e.vat!==0||e.total!==e.supply||!Number.isSafeInteger(e.supply)))
    return stop("면세 계산서의 공급가액과 합계가 맞는지 확인해 주세요.");
  if(rows.some(e=>!isBizNo(digits(e.merchantNo))||/^0+$/.test(digits(e.merchantNo))||digits(e.merchantNo)===no))
    return stop("거래처 사업자등록번호를 확인해 주세요. 주민등록번호 발행분은 홈택스에서 작성해 주세요.");
  if(new Set(rows.map(e=>e.id)).size!==rows.length) return stop("계산서 거래가 중복돼요. 장부를 확인해 주세요.");
  // 홈택스 목록에 전송일자가 있으면 묻지 않는다.
  for(const e of rows) if(e.electronic && !e.sentOn) electronicIds.push(e.id);
  const electronic=new Set(electronicIds), late=new Set(input.lateIds);
  if(electronic.size && !input.lateIds) missing.push({key:"lateIds",label:"2027년 1월 11일까지 국세청에 전송되지 않은 전자계산서"});
  if([...late].some(key=>!electronic.has(key))) return stop("전자계산서 목록이 달라요. 다시 확인해 주세요.");
  if(missing.length || !tel || !input.postalCode) return stop(null);
  if(rows.some(e=>e.date<range.start || e.date>range.end)||book.answers.taxpayerChanged)
    return stop("사업 기간과 과세 유형을 확인해 주세요.");
  const stamp=compact(today);
  const signed=(amount:bigint)=>Buffer.concat([ascii(amount<0n?"1":"0"),money(Number(amount<0n?-amount:amount),14)]);
  try {
    const name=field("상호",p.name,40), owner=field("대표자명",p.owner,30);
    const address=Buffer.concat([field("우편번호",input.postalCode,10),field("사업장 주소",p.address,70)]);
    const records=[
      Buffer.concat([ascii("A"+office+stamp+"3      "+no),name,ascii(id),owner,address,field("전화번호",tel,15),ascii("00001101"),blank(15)]),
      Buffer.concat([ascii("B"+office+"000001"+no),name,owner,address,blank(60)]),
    ];
    const forms=businessForms(book);
    for(const direction of ["sale","purchase"] as const) {
      const sales=direction==="sale", code=(sales?"17":"18")+"22"+office;
      const group=rows.filter(e=>e.direction===direction);
      if(!group.length) continue;
      const period=ascii(year+compact(range.start)+compact(range.end)+stamp);
      let sum=0n;
      for(const kind of ["C","E"] as const) {
        const parties=new Map<string,{name:string;count:number;amount:bigint}>();
        let count=0, amount=0n;
        for(const e of group) {
          if((e.electronic && !late.has(e.id) && !sentLate(e,book))!==(kind==="E")) continue;
          const key=digits(e.merchantNo);
          const party=parties.get(key)??{name:e.merchant.trim(),count:0,amount:0n};
          if(kind==="C" && (!party.name||party.name!==e.merchant.trim()||/^(거래처|이름 없음|이름을 못 읽은 가게)$/.test(party.name))) return stop("계산서의 거래처 상호를 확인해 주세요.");
          party.count++;party.amount+=BigInt(e.supply);parties.set(key,party);
          count++;amount+=BigInt(e.supply);
        }
        sum+=amount;
        const totals=Buffer.concat([money(parties.size,6),money(count,6),signed(amount)]);
        records.push(Buffer.concat([ascii(kind+code+"000001"+no),period,totals,
          ...(sales?[totals,money(0,27),blank(97)]:[blank(151)])]));
        if(kind==="C") {
          let seq=0;
          for(const [key,party] of parties) records.push(Buffer.concat([ascii("D"+code),money(++seq,6),ascii(no+key),
            field("거래처 상호",party.name,40),money(party.count,5),signed(party.amount),blank(136)]));
        }
      }
      const amount=forms.find(f=>f.id===(sales?"exempt-sales":"exempt-purchases"))?.result?.amount;
      if(amount==null || !Number.isSafeInteger(amount) || BigInt(amount)!==sum) return stop("신고서와 계산서 합계가 달라요.");
    }
    if(records.some(row=>row.length!==230)) return stop("계산서 파일 길이를 확인해 주세요.");
    return {view:view(null),file:{filename:"H"+no.slice(0,7)+"."+no.slice(7),bytes:Buffer.concat(records.flatMap(r=>[r,ascii("\r\n")]))}};
  } catch(error) {
    if(error instanceof EfileError) return stop(error.message);
    throw error;
  }
}
