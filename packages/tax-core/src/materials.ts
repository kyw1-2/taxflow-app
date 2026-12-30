import type { Book } from "./model";
import type { PersonalBook } from "./personal";

/** 이 사람이 신고하려면 있어야 하거나 빠진 것으로 보이는 자료 한 가지 */
export interface Material {
  id: string;
  /** 예: "9월 카드 이용내역" */
  title: string;
  /** 왜 필요하거나 왜 빠졌다고 보는지 한 문장 */
  why: string;
  /** 어디서 받는지. 예: "홈택스 → 계산서·영수증·카드 → ..." */
  how: string;
  state: "done" | "missing" | "maybe";
  /** 해당 없다고 답한 것. "해당 없음"을 누르면 다시 나오지 않는다. */
  skippable: boolean;
}

import { periodRange } from "./model";
import { yearPays } from "./personal";
import { profileReady } from "./ledger";

export const materialPeriod = (b: Book | PersonalBook) =>
  "period" in b ? b.period.year + "-" + b.period.half : String(b.year);

function visible(book: Book | PersonalBook, list: Material[]) {
  const skipped = book.materialSkips?.[materialPeriod(book)] ?? [];
  const rank = { missing: 0, maybe: 1, done: 2 };
  return list.filter(m => !skipped.includes(m.id)).sort((a,b) => rank[a.state] - rank[b.state]).slice(0,5);
}
function item(id: string, title: string, why: string, how: string, state: Material["state"]): Material {
  return { id, title, why: state === "done" ? "장부에 반영했어요." : why, how, state, skippable: state !== "done" };
}

// 국세청 홈택스 이용 안내 nttSn=1509, 1347979. 바뀔 수 있는 상위 메뉴는 생략한다.
const cardHow = "홈택스 → 사업용신용카드 → 매입세액 공제금액 조회에서 엑셀로 받으세요.";
export function businessMaterials(book: Book, today: string): Material[] {
  const {start, end} = periodRange(book.period);
  const filed = book.vatFilingDates?.[materialPeriod(book)];
  const from = book.profile.openDate > start ? book.profile.openDate : start;
  if (from > today || from > end || (filed && filed <= today)) return [];
  const rows = book.entries.filter(e => !e.check && e.date >= from && e.date <= end && e.date <= today);
  const sales = rows.filter(e => e.direction === "sale");
  const buys = rows.filter(e => e.direction === "purchase");
  const cards = buys.filter(e => e.evidence === "card");
  const list = [
    item("registration","사업자등록증","사업자 정보가 비어 있어요.","등록증을 사진으로 찍어 올리세요.",
      profileReady(book.profile) || book.docs.some(d=>d.type==="business_registration" && d.status==="done") ? "done" : "missing"),
    item("sales","카드·현금영수증 매출과 매출 세금계산서","이 기간에 판 돈이 있으면 올려 주세요.",
      "카드사 매출 내역과 발급한 영수증·세금계산서를 올리세요.", sales.length ? "done" : "maybe"),
  ];
  const months = new Set(cards.filter(e=>e.total > 0).map(e=>Number(e.date.slice(5,7))));
  if (months.size >= 3) {
    for (let m=2; m<12; m++) {
      if (!months.has(m) && months.has(m-1) && months.has(m+1)) {
        list.push(item("card-"+m,m+"월 카드 이용내역","앞뒤 달에만 내역이 있어요. 이달에도 썼다면 올려 주세요.",cardHow,"maybe"));
      }
    }
  }
  list.push(item("cards","사업용 카드 내역","사업에 쓴 카드가 있으면 내역을 올려 주세요.",cardHow,cards.length ? "done" : "maybe"),
    item("invoices","매입 세금계산서·계산서","거래처에서 받은 계산서가 있으면 올려 주세요.","받은 계산서 사진이나 매입 목록을 올리세요.",
      buys.some(e=>e.evidence==="tax_invoice" || e.evidence==="invoice") ? "done" : "maybe"));
  return visible(book,list);
}

export function personalMaterials(book: PersonalBook, today: string): Material[] {
  const year = Number(today.slice(0,4));
  if (book.year > year) return [];
  const pays = yearPays(book);
  const {job,gross} = book.answers;
  const wage = job === "employee" || job === "both" || !!gross || pays.some(p=>p.kind !== "freelance");
  const list: Material[] = [];
  if (wage) {
    const annual = pays.some(p=>p.kind==="yearly");
    const known = gross != null || pays.some(p=>p.kind==="payslip");
    list.push(item("wages",book.year < year ? "근로소득 원천징수영수증" : "급여명세서",
      "회사에서 받은 급여와 미리 낸 세금을 확인해요.","회사에서 받은 급여 자료를 올리세요.",
      annual || (known && book.year === year) ? "done" : known ? "maybe" : "missing"));
  }
  const free = pays.some(p=>p.kind==="freelance");
  if (free || job === "freelancer" || job === "both") {
    list.push(item("freelance","3.3% 사업소득 원천징수영수증","일한 곳별로 수입과 미리 낸 세금이 필요해요.",
      "지급처에서 받은 사업소득 원천징수영수증을 올리세요.",free ? "done" : "missing"));
  }
  if (wage && book.year < year) {
    list.push(item("bundle","연말정산 간소화 PDF","공제받을 지출을 한 번에 확인해요.",
      "홈택스 → 장려금·연말정산·기부금 → 연말정산간소화에서 PDF를 받으세요.",
      book.items.some(i=>i.source==="hometax" && !i.check && i.date.startsWith(String(book.year))) ? "done" : "maybe"));
  }
  return visible(book,list);
}
