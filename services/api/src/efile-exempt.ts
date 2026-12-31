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

const method = z.enum(["02","03"]);
export const exemptInput = z.object({
  ownerIdNo: z.string().max(20).regex(/^[\d -]*$/), hometaxId: z.string().trim().max(20).regex(/^[!-~]*$/),
  scope: z.literal("single"), closedOn: z.iso.date(), purchases: method, sales: method, taxPurchases: method,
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
function money(n: number, width = 15) {
  const sign = n < 0 ? "-" : "";
  const s = sign + String(Math.abs(n)).padStart(width-sign.length,"0");
  if (!Number.isSafeInteger(n) || s.length !== width) throw new EfileError("금액이 신고서 칸에 맞지 않아요. 원 단위와 자릿수를 확인해 주세요.");
  return ascii(s);
}

export function exemptFiling(book: Book, input: z.infer<typeof exemptInput> = {}, today = todayKst()) {
  const p = book.profile, year = book.period.year, range = annualRange(book);
  const missing: {key:string; label:string}[] = [];
  const notes = ["개인정보가 든 평문 파일이에요. 전송 전에 국세청 세무자료 암호화 전환 프로그램을 이용하세요."];
  const state = (block: string | null) => ({year, due:range.due, missing, block, notes});
  const stop = (reason: string | null) => ({view:state(reason), file:null});
  if (p.taxpayer !== "exempt") return stop("면세사업자 장부에서만 만들 수 있어요.");
  if (year !== 2026) return stop("2026년 귀속 사업장현황신고만 지원해요.");
  if (today <= range.end) return stop("2027년 1월 1일부터 만들 수 있어요.");
  if (today > range.due) return stop("2월 10일 정기 신고 기한이 지났어요. 홈택스에서 확인해 주세요.");
  if (needsSchedule(p.industryCode)) return stop("이 업종은 수입금액 검토표가 필요해요. 홈택스에서 함께 작성해 주세요.");
  const no = digits(p.bizNo);
  if (!isBizNo(no) || !/^(80|89|9\d)$/.test(no.slice(3,5))) missing.push({key:"bizNo",label:"면세 개인사업자 등록번호"});
  for (const [key,label] of [["name","상호"],["owner","대표자명"],["bizType","업태"],["bizItem","종목"]] as const)
    if (!p[key]?.trim()) missing.push({key,label});
  if (!/^\d{6}$/.test(p.industryCode)) missing.push({key:"industryCode",label:"업종코드 6자리"});
  if (!z.iso.date().safeParse(p.openDate).success) missing.push({key:"openDate",label:"개업일"});
  const id = digits(input.ownerIdNo);
  const born = (/[3478]/.test(id[6] ?? "") ? 2000 : /[09]/.test(id[6] ?? "") ? 1800 : 1900) + Number(id.slice(0,2));
  if (!/^\d{13}$/.test(id) || !isRealDate(born,Number(id.slice(2,4)),Number(id.slice(4,6))) ||
      born > year || (p.birth && compact(p.birth) !== String(born)+id.slice(2,6)))
    missing.push({key:"ownerIdNo",label:"대표자 생년월일과 맞는 주민·외국인등록번호 13자리"});
  if (!input.hometaxId) missing.push({key:"hometaxId",label:"홈택스 아이디"});
  if (!input.scope) missing.push({key:"scope",label:"단독·한 업종, 장부에 빠진 매출이나 수입 제외액·매입자발행분 없음"});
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
  if (/[a-z]/i.test(p.name)) return stop("상호의 영문을 한글 발음으로 적어 주세요.");
  const stamp = compact(today), code = field("업종코드",p.industryCode,7);
  const industry = Buffer.concat([field("업태",p.bizType,30),field("종목",p.bizItem,50)]);
  const phone = (value:string, width:number) => {
    const number = value?.replace(/[-\s()]/g,"") ?? "";
    if (/\D/.test(number)) throw new EfileError("전화번호를 확인해 주세요.");
    return field("전화번호",number,width);
  };
  try {
    // Ⅱ.1.1 47~56은 삭제 항목(개정 이력). 70~74 뒤의 29칸은 공백.
    const head = Buffer.concat([
      ascii("11C102400"),field("등록번호",no,13),ascii("1"+year+"0001"),field("아이디",input.hometaxId,20),
      ascii(stamp.slice(0,6)+"1000001"+id+"Y"),blank(60),
      field("상호",p.name,60),field("성명",p.owner.replace(/\s/g,""),30),field("주소",p.address ?? "",70),phone(p.phone,12),
      blank(82),phone(p.mobile,14),field("이메일",p.email ?? "",50),industry,code,
      ascii(compact(range.start)+compact(end)+compact(p.openDate)),field("폐업일",compact(input.closedOn ?? ""),8),ascii("9000"+stamp),
      money(s.total),money(s.total),money(0),money(s.total),money(s.card,13),money(s.invoice,13),money(s.other,13),
      money(s.proof),money(s.electronic),money(s.paper),money(s.taxElectronic),money(s.taxPaper),
      money(0,28),blank(20),money(0,74),money(s.slips,13),ascii(methods.join("")+"N00"),money(s.cash,13),
      ascii("NNNNNN"),money(0,43),ascii("ZZZZ"),blank(29),
    ]);
    const row = Buffer.concat([ascii("15C102400"),code,ascii("01"),industry,money(s.total),money(s.total),money(0),blank(57)]);
    const form = businessForms(book).find(f=>f.id==="exempt-status");
    const amount = (a:number,b:number)=> Number(head.toString("ascii",a,b));
    if (head.length !== 1000 || row.length !== 200 || form?.result?.amount !== amount(602,617) ||
        amount(587,602)!==amount(602,617)+amount(617,632) || amount(602,617)!==amount(632,647) ||
        amount(632,647)!==amount(647,660)+amount(660,673)+amount(673,686)+amount(905,918) ||
        amount(686,701)!==amount(701,716)+amount(716,731)+amount(731,746)+amount(746,761)+amount(883,896) ||
        !row.subarray(98,143).equals(head.subarray(587,632)))
      return stop("신고서와 파일 합계가 달라요. 계산서와 결제 수단을 확인해 주세요.");
    const crlf=ascii("\r\n");
    return {view:state(null), file:{filename:stamp+"C102400.01",bytes:Buffer.concat([head,crlf,row,crlf])}};
  } catch(error) {
    if (error instanceof EfileError) return stop(error.message);
    throw error;
  }
}
