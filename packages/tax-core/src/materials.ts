import { annualEvidence } from "./annual";
import type { Book } from "./model";
import type { PersonalBook } from "./personal";

/** 이 사람이 신고하려면 있어야 하거나 빠진 것으로 보이는 자료 한 가지 */
export interface Material {
  id: string;
  /** 예: "9월 카드 이용내역" */
  title: string;
  /** 왜 필요하거나 왜 빠졌다고 보는지 한 문장 */
  why: string;
  /** 어디서 받는지. 받는 곳이 여럿이면 한 줄에 하나씩. 예: "홈택스 → 계산서·영수증·카드 → ..." */
  how: string;
  state: "done" | "missing" | "maybe";
  /** 해당 없다고 답한 것. "해당 없음"을 누르면 다시 나오지 않는다. */
  skippable: boolean;
}

import { appliedOf, isFiled, periodRange, vatKey, vatPeriod } from "./model";
import { isWage, yearPays } from "./personal";
import { profileReady } from "./ledger";

export const materialPeriod = (b: Book | PersonalBook) =>
  "period" in b ? vatKey(b.profile.taxpayer, b.period) : String(b.year);

function visible(book: Book | PersonalBook, list: Material[]) {
  const skipped = book.materialSkips?.[materialPeriod(book)] ?? [];
  const rank = { missing: 0, maybe: 1, done: 2 };
  const shown = list.filter(m => !skipped.includes(m.id)).sort((a,b) => rank[a.state] - rank[b.state]);
  // 할 일만 다섯 개로 줄인다. 받은 자료는 접어 두므로 모두 남긴다.
  let left = 5;
  return shown.filter(m => m.state === "done" || left-- > 0);
}
function item(id: string, title: string, why: string, how: string, state: Material["state"]): Material {
  return { id, title, why: state === "done" ? "장부에 반영했어요." : why, how, state, skippable: state !== "done" };
}

// 국세청 홈택스 이용 안내 nttSn=1509, 1347979. 바뀔 수 있는 상위 메뉴는 생략한다.
// 받을 자료 목록과 신고서에서 같은 기간·개업일·신고 여부를 사용한다.
export function businessMaterialScope(book: Book, today: string) {
  // 해가 바뀌고 부가세 기한도 지나면 남은 신고는 종합소득세라 한 해 자료가 필요하다.
  const vat = vatPeriod(book);
  const now = Number(today.slice(0,4)) === book.period.year || (today <= vat.due && !isFiled(book, "vat"));
  const { start, end } = book.profile.taxpayer === "general" && now ? vat :
    { start: book.period.year + "-01-01", end: book.period.year + "-12-31" };
  const filed = now && book.vatFilingDates?.[materialPeriod(book)];
  const from = book.profile.openDate > start ? book.profile.openDate : start;
  if (from > today || from > end || (filed && filed <= today && !isFiled(book, "vat"))) return null;
  // 확인 중인 자료는 다시 요구하지 않고, 준비 완료로도 표시하지 않는다.
  const rows = book.entries.filter(e => e.date >= from && e.date <= end && e.date <= today && e.use !== "personal");
  const justOpened = !rows.length && book.profile.openDate?.slice(0,7) === today.slice(0,7);
  return { from, end, rows, justOpened };
}

/** 신고 기간이 막 끝나면 홈택스의 마지막 달 매출이 아직 덜 들어와 있다. 다 나오기 전까지만 알린다.
 * 카드 매출은 매월 15일경 직전 달까지, 판매(결제)대행 매출은 17일경 직전 분기까지 (홈택스 이용정보 부가가치세 문답, 2026. 6. 2.). */
export function lateSales(book: Book, today: string): string | null {
  const scope = businessMaterialScope(book,today), end = scope?.end;
  if (!end || today <= end || isFiled(book, "vat")) return null;
  // 계산서만 발급하는 곳에는 카드 매출을 말하지 않는다.
  const sales = scope.rows.filter(e => e.direction === "sale");
  if (sales.length && sales.every(e => annualEvidence(e,book).endsWith("invoice"))) return null;
  const last = Number(end.slice(5,7)), next = last % 12 + 1;
  const month = `${Number(end.slice(0,4)) + (next === 1 ? 1 : 0)}-${String(next).padStart(2,"0")}`;
  if (today >= `${month}-17`) return null;
  const agency = "배달앱·간편결제처럼 대행사를 거친 매출은";
  return today < `${month}-15`
    ? `${last}월 카드 매출은 ${next}월 15일쯤, ${agency} 17일쯤 홈택스에 다 나와요. 그 뒤에 한 번 더 받아 주세요.`
    : `${agency} ${next}월 17일쯤 홈택스에 다 나와요. 그 뒤에 한 번 더 받아 주세요.`;
}

/** 판매처에서 월별 매출 자료를 받는 곳. 메뉴 이름의 출처는 data/forms/SALES.md. */
const EATS_HOW = ["배달의민족: 셀프서비스 → 부가세신고내역", "쿠팡이츠: 부가세 신고자료", "요기요: 정산/세금 → 부가세신고자료"];
const MALLS_HOW = ["스마트스토어: 정산관리 → 부가세신고 내역", "쿠팡: 정산 → 부가세 신고내역", "11번가: 정산관리 → 부가세신고내역", "G마켓·옥션: 정산 관리 → 부가가치세 신고내역"];
function salesApps(book: Book): Pick<Material, "title" | "how"> | null {
  const work = `${book.profile.bizType}/${book.profile.bizItem}`;
  const eats = /음식|식당|한식|중식|일식|분식|치킨|피자|커피|카페|제과/.test(work.replace(/숙박\s*및\s*음식점업|(스터디|키즈|만화|애견)\s*카페/g, ""));
  const shop = /전자상거래|통신판매|온라인|인터넷|쇼핑몰|스마트\s*스토어|오픈마켓|525101/.test(`${work}/${book.profile.industryCode}`);
  if (!eats && !shop) return null;
  return { title: eats && shop ? "배달앱·온라인몰 매출" : eats ? "배달앱 매출" : "온라인몰 매출", how: [...(eats ? EATS_HOW : []), ...(shop ? MALLS_HOW : [])].join("\n") };
}

export function businessMaterials(book: Book, today: string): Material[] {
  const scope = businessMaterialScope(book,today);
  if (!scope) return [];
  const { from, end, rows, justOpened } = scope;
  const cardHow = book.profile.taxpayer === "exempt" ? "카드사에서 업무에 쓴 카드 이용내역을 엑셀로 받으세요."
    : "홈택스 → 사업용신용카드 → 매입세액 공제금액 조회에서 엑셀로 받으세요.";
  const list = [item("registration","사업자등록증","사업자 정보가 비어 있어요.","등록증을 사진으로 찍어 올리세요.",
    profileReady(book.profile) || book.docs.some(d=>d.type==="business_registration" && d.status==="done") ? "done" : "missing")];
  if (justOpened) return visible(book,list);
  const sales = rows.filter(e=>e.direction==="sale");
  const buys = rows.filter(e=>e.direction==="purchase");
  if (!sales.length || sales.some(e=>!e.check)) {
    const bill = book.profile.taxpayer==="exempt" ? "계산서" : "세금계산서";
    list.push(item("sales","판 돈 자료","이 기간에 판 돈이 있으면 올려 주세요.",
      `카드 매출이나 발급한 현금영수증·${bill} 중 있는 것만 올리세요. 앱 결제는 앱에서 따로 받으세요.`,sales.length ? "done" : "maybe"));
  }

  // 실제로 쓴 카드의 앞뒤 달만 비교한다. 마지막 거래 뒤의 달은 폐업·휴업과 구별할 수 없다.
  const cards = buys.filter(e=>e.evidence==="card");
  const byCard = new Map<string,Set<number>>();
  const seen = new Set<number>();
  for (const e of cards) {
    const month = Number(e.date.slice(5,7));
    seen.add(month);
    if (e.check || e.total<=0) continue;
    const key = e.cardNo?.replace(/\s|-/g,"").match(/\d{4}$/)?.[0] ?? e.cardNo ?? "";
    const months = byCard.get(key) ?? new Set<number>();
    byCard.set(key,months.add(month));
  }
  for (let m=Number(from.slice(5,7))+1; m<Number(end.slice(5,7)); m++) {
    if (!seen.has(m) && [...byCard.values()].some(months=>months.size>=3 && months.has(m-1) && months.has(m+1))) {
      list.push(item("card-"+m,m+"월 카드 이용내역","앞뒤 달에만 내역이 있어요. 이달에도 썼다면 올려 주세요.",cardHow,"maybe"));
    }
  }
  if (!buys.length) {
    list.push(item("purchases","산 돈 자료","업무에 쓴 카드 내역이나 받은 계산서가 있으면 올려 주세요.",cardHow,"maybe"));
  } else {
    if (byCard.size) list.push(item("cards","사업용 카드 내역","",cardHow,"done"));
    if (buys.some(e=>!e.check && (e.evidence==="tax_invoice" || e.evidence==="invoice"))) {
      list.push(item("invoices","매입 계산서","","","done"));
    }
  }
  // 앱에서 결제한 돈은 홈택스 카드 매출에 없다. 앱 자료가 하나도 없는 업종에만 받는 곳을 알린다.
  const apps = salesApps(book), received = sales.filter(e => e.sales?.agency && e.sales.source !== "홈택스");
  if (apps && (received.length || !sales.length || sales.some(e => !annualEvidence(e, book).endsWith("invoice")))) {
    const { title, how } = apps;
    if (!received.length || received.some(e => !e.check))
      list.push(item("apps", title, "앱이나 온라인몰에서 결제한 돈은 가게 카드 매출에 없어요. 쓰는 곳에서 엑셀로 받아 올려 주세요.", how, received.length ? "done" : "maybe"));
  }
  // 5월 종합소득세에 쓰는 국민연금·건강보험·노란우산·연금저축이 한 파일에 있다.
  const { year } = book.period;
  if (today >= `${year + 1}-01-15` && today > periodRange({ year, half: 2 }).due) {
    list.splice(1,0,item("bundle","간소화 PDF","국민연금, 건강보험, 노란우산, 연금저축을 한 번에 채워요.",BUNDLE_HOW,
      book.docs.some(d=>d.type==="year_end_bundle" && appliedOf(d).some(a=>a.year===year)) ? "done" : "maybe"),
      item("wages","근로소득 원천징수영수증","직장도 다녔다면 월급과 사업소득을 합쳐 신고해요.","회사나 홈택스에서 받은 원천징수영수증을 올리세요.",
      book.answers.wageGross != null ? "done" : "maybe"));
  }
  return visible(book,list);
}

const BUNDLE_HOW = "홈택스 → 장려금·연말정산·기부금 → 연말정산간소화에서 PDF를 받으세요.";

/** 간소화 자료는 매년 1월 15일에 열리고 20일부터 확정 자료다 (국세청 보도참고자료 2026. 1. 14., 문답 11). */
export function bundleHint(year: number, today: string): string | undefined {
  if (today < `${year + 1}-01-15`) return `${today.startsWith(`${year + 1}`) ? "" : `${year + 1}년 `}1월 15일부터 받을 수 있어요`;
  if (today < `${year + 1}-01-20`) return "1월 20일부터 확정 자료가 나와요";
}

export function personalMaterials(book: PersonalBook, today: string): Material[] {
  const year = Number(today.slice(0,4));
  if (book.year > year) return [];
  const pays = yearPays(book);
  const pending = book.pays.filter(p=>p.check && p.date.startsWith(String(book.year)));
  const {job,gross,withheld} = book.answers;
  const wage = pays.some(isWage) || !!gross ||
    (gross !== 0 && (job==="employee" || job==="both"));
  const list: Material[] = [];
  if (wage) {
    const annual = pays.some(p=>p.kind==="yearly");
    const known = gross != null || pays.some(p=>p.kind==="payslip");
    const ready = annual || (gross != null && withheld != null) || (known && book.year===year);
    if (ready || !pending.some(isWage)) {
      list.push(item("wages",ready && !annual ? "급여 자료" : annual || book.year<year ? "근로소득 원천징수영수증" : "급여명세서",
        "회사에서 받은 급여와 미리 낸 세금을 확인해요.","회사에서 받은 급여 자료를 올리세요.",
        ready ? "done" : known ? "maybe" : "missing"));
    }
  }
  const free = pays.some(p=>p.kind==="freelance");
  if (free || ((job === "freelancer" || job === "both") && !pending.some(p=>p.kind==="freelance"))) {
    list.push(item("freelance","3.3% 사업소득 원천징수영수증","일한 곳별로 수입과 미리 낸 세금이 필요해요.",
      "지급처에서 받은 사업소득 원천징수영수증을 올리세요.",free ? "done" : "missing"));
  }
  const other = pays.some(p=>p.kind==="other");
  if (other || (book.answers.otherNet && !pending.some(p=>p.kind==="other"))) {
    list.push(item("other","강연료·원고료 기타소득 원천징수영수증","합쳐 신고할 때 번 돈과 미리 뗀 세금이 필요해요.",
      "돈을 준 곳에서 받은 기타소득 원천징수영수증을 올리세요.",other ? "done" : "missing"));
  }
  if (wage && book.year < year) {
    const hint = bundleHint(book.year,today);
    const bundle = book.items.filter(i=>i.source==="hometax" && i.date.startsWith(String(book.year)));
    if (!bundle.some(i=>i.check)) list.push(item("bundle","연말정산 간소화 PDF","공제받을 지출을 한 번에 확인해요.",
      BUNDLE_HOW + (hint ? ` ${hint}.` : ""),bundle.length ? "done" : "maybe"));
  }
  return visible(book,list);
}
