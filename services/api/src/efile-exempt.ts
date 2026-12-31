import { annualEvidence, annualRange, businessForms, exemptStatus, inYear, isRealDate, needsCheck, type Book } from "@taxflow/tax-core";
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
  unregistered: z.boolean(), scope: z.enum(["single","multiple","joint"]),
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
  const state = (block: string | null) => ({year, due:range.due, missing, block, notes,
    canUnregister: !p.bizNo?.trim() && allowsUnregistered(p.industryCode)});
  const stop = (reason: string | null) => ({view:state(reason), file:null});
  if (p.taxpayer !== "exempt") return stop("면세사업자 장부에서만 만들 수 있어요.");
  if (year !== 2026) return stop("2026년 귀속 사업장현황신고만 지원해요.");
  if (today <= range.end) return stop("2027년 1월 1일부터 만들 수 있어요.");
  if (today > range.due) return stop("2월 10일 정기 신고 기한이 지났어요. 홈택스에서 확인해 주세요.");
  if (needsSchedule(p.industryCode)) return stop("이 업종은 수입금액 검토표가 필요해요. 홈택스에서 함께 작성해 주세요.");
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
  const end = input.closedOn ?? range.end;
  if (input.closedOn && (end < range.start || end >= range.end)) return stop("폐업일은 개업 이후이고 과세기간 종료일보다 빨라야 해요.");
  if (book.entries.some(e => needsCheck(e) && (e.dateMissing || e.date.startsWith(year+"-"))))
    return stop("확인할 거래가 있어요. 원본과 대조해 주세요.");
  const entries = book.entries.filter(e => inYear(e,year) && e.use !== "personal");
  if (entries.some(e => e.use === "ask")) return stop("업무용인지 고르지 않은 거래가 있어요.");
  if (entries.some(e => e.date > end || e.date < range.start)) return stop("영업 기간 밖의 거래가 있어요. 날짜를 확인해 주세요.");
  if (entries.some(e => e.direction === "sale" && e.account === "asset")) return stop("고정자산 매각 등 수입금액 제외분은 홈택스에서 나눠 적어 주세요.");
  const s = exemptStatus(book);
  if (s.review.length) return stop(s.review.join(" "));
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
  if (items.some(i=>needsSchedule(i.code))) return stop("검토표가 필요한 업종이 있어요. 홈택스에서 함께 작성해 주세요.");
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
    // Ⅱ.1.1 47~56은 삭제 항목(개정 이력). 70~74 뒤의 29칸은 공백.
    const head = Buffer.concat([
      ascii("11C102400"),field("납세자 번호",input.unregistered ? id : no,13),ascii("1"+year+"0001"),field("아이디",input.hometaxId,20),
      ascii(stamp.slice(0,6)+"10"),money(partners.length ? partners.length-1 : 0,4),ascii((input.unregistered ? "2":"1")+id+"Y"),blank(60),
      korean("상호",input.unregistered ? p.owner.replace(/\s/g,"") : p.name,60),korean("성명",p.owner.replace(/\s/g,""),30),korean("주소",p.address ?? "",70),phone(p.phone,12),
      blank(82),phone(p.mobile,14),field("이메일",p.email ?? "",50),industry,code,
      ascii(compact(range.start)+compact(end)+compact(p.openDate)),field("폐업일",compact(input.closedOn ?? ""),8),ascii("9000"+stamp),
      money(s.total),money(s.total),money(0),money(s.total),money(s.card,13),money(s.invoice,13),money(s.other,13),
      money(s.proof),money(s.electronic),money(s.paper),money(s.taxElectronic),money(s.taxPaper),
      money(0,28),blank(20),money(0,74),money(s.slips,13),ascii(methods.join("")+"N00"),money(s.cash,13),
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
    return {view:state(null), file:{filename:stamp+"C102400.01",bytes:Buffer.concat([head,...rows,...jointHeads,...details].flatMap(r=>[r,crlf]))}};
  } catch(error) {
    if (error instanceof EfileError) return stop(error.message);
    throw error;
  }
}
