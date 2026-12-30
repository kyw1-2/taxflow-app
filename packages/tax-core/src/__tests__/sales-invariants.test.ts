import { expect, it } from "vitest";
import {
  addEntries, addManual, calculateIncome, calculateVat, changeProfile, createBook, entriesFromTable,
  isSaleOverlap, needsCheck, parseTable, patchEntry, removeDoc, SALES_INCLUDED, type Book, type Cell, type TableRow,
} from "../index";

type Taxpayer = Book["profile"]["taxpayer"];
type File = { id: string; month: string; name: string; rows: TableRow[] };
const types: Taxpayer[] = ["general", "simplified", "exempt"];
const months = ["2026-08", "2026-09"];

// 한 달의 실제 돈: 가게 카드 55, 앱별 카드·기타 22+3, 18+5, 7, 12, 9,
// 현금영수증 30(앱별 4+2+3+1 포함), 직접 적은 현금 13. 단위는 1,100원.
function reports(month: string): File[] {
  const day = month + "-02";
  const card = ["승인년월", "자료구분", "매출액계", "신용카드 결제", "구매전용카드 결제", "비과세금액"];
  const order = ["주문번호", "Store ID", "매출인식시점", "카드(판매)", "현금(판매)", "기타(판매)", "카드(환불)", "현금(환불)", "기타(환불)"];
  const smart = ["세금신고일", "과세매출금액", "면세매출금액", "신용카드 매출전표", "현금영수증", "기타"];
  const files: File[] = [];
  function add(name: string, rows?: Cell[][]) {
    const id = `${month} ${name}.csv`;
    const parsed = rows ? parseTable(rows, id) : undefined;
    if (rows && (!parsed?.rows.length || parsed.issue || parsed.rows.some(e => e.direction !== "sale"))) throw Error(id);
    files.push({ id, month, name, rows: parsed?.rows ?? [] });
  }
  add("홈택스 카드", [card, [month,"신용카드 자료",60500,60500,0,0]]);
  add("홈택스 대행", [card, [month,"판매(결제)대행 자료",83600,83600,0,0]]);
  add("현금영수증 매출", [["거래년월","거래건수","총금액","공급가액","세액","봉사료"], [month,10,33000,30000,3000,0]]);
  add("배민", [["매출구분","공급가액","부가세","합계"],["카드매출",22000,2200,24200],["기타매출",3000,300,3300],["현금매출",4000,400,4400]]);
  add("쿠팡이츠 A 월", [order,["","A",month,19800,2200,5500,0,0,0]]);
  for (const n of [1,2]) add("쿠팡이츠 A " + n, [order,["1","A",day,22000,2200,5500,0,0,0],["1","A",day,0,0,0,2200,0,0]]);
  add("쿠팡이츠 B", [order,["1","B",day,7700,0,0,0,0,0]]);
  for (const date of [month,day]) add("스마트스토어 " + date, [smart,[date,16500,0,11000,3300,2200]]);
  add("토스페이먼츠", [["구분","결제수단","합계"],["신용·체크카드","카드",8800],["현금영수증 발행분","머니",1100],["기타 (정규영수증 외 매출분)","포인트",1100]]);
  add("포스", [["일자","실매출","카드","현금","간편결제"],[day,60500,60500,0,0]]);
  for (const name of ["여신금융협회", "여신금융협회 사본", "매출표"]) add(name, [["거래일자","매출금액","승인번호","부가세"],[day,60500,"123456",5500]]);
  add("직접");
  return files;
}

function upload(files: File[], taxpayer: Taxpayer) {
  const book = createBook("2026-11-01");
  book.profile.taxpayer = taxpayer;
  for (const {id, month, rows} of files) {
    if (rows.length) addEntries(book, entriesFromTable(book, rows, id));
    else addManual(book, { date: month+"-03", direction: "sale", evidence: "etc", merchant: "", total: 14300 });
  }
  return book;
}

// 업로드 순서끼리만 비교하면 둘 다 틀린 경우를 놓친다. 원래 거래별로 한 번씩만 합산한다.
function expected(files: File[], type: Taxpayer, month: string) {
  const has = (name: string) => files.some(f => f.month === month && f.name.startsWith(name));
  const terminal = has("홈택스 카드") || has("여신금융협회");
  const mixed = !terminal && (has("매출표") || has("포스"));
  const smart = has("스마트스토어") && type !== "exempt";
  // 출처 불명·포스만 있으면 같은 날의 앱 카드만 보류하고, 기타는 별도로 더한다.
  const card = mixed ? 0 : (has("배민") ? 22 : 0) + (has("쿠팡이츠 A") ? 18 : 0) + (has("쿠팡이츠 B") ? 7 : 0) + (smart ? 10 : 0) + (has("토스") ? 8 : 0);
  const extra = (has("배민") ? 3 : 0) + (has("쿠팡이츠 A") ? 5 : 0) + (smart ? 2 : 0) + (has("토스") ? 1 : 0);
  const cash = has("현금영수증") ? 30 : (has("배민") ? 4 : 0) + (has("쿠팡이츠 A") ? 2 : 0) + (smart ? 3 : 0) + (has("토스") ? 1 : 0);
  return ((terminal || mixed ? 55 : 0) + card + extra + cash + (has("직접") ? 13 : 0)) * 1100;
}
function snapshot(b: Book) {
  return [calculateIncome(b).revenue, calculateVat(b).outputVat, b.entries.map(e =>
    [e.date, e.sales?.source, e.sales?.store, e.evidence, e.total, e.supply, e.vat, e.check].join("/")).sort()];
}

it("고정 씨앗 매출 512조합 — 실거래 합계·순서·삭제·과세유형 왕복·답변 유지", () => {
  let seed = 0x24cafe;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const all = months.flatMap(reports);
  for (let i = 0; i < 512; i++) {
    const type = types[i % types.length]!;
    const files = all.filter(() => random() < 0.5);
    const msg = `${i} ${type}: ${files.map(f => f.id).join(", ")}`;
    const b = upload(files, type);
    const original = snapshot(b);
    let gross = 0;
    for (const month of months) {
      const rows = b.entries.filter(e => e.date.startsWith(month));
      const total = expected(files,type,month);
      expect(rows.reduce((n,e) => n + (e.check ? 0 : e.total),0), msg).toBe(total);
      gross += total;
      if (rows.some(e => e.merchant === "홈택스 현금영수증")) {
        for (const e of rows.filter(e => e.evidence === "cash_receipt" && e.sales?.source !== "홈택스" && !(type === "exempt" && e.sales?.tax))) {
          expect([e.check, needsCheck(e)], msg).toEqual([SALES_INCLUDED,false]);
        }
      }
    }
    expect(original[0], msg).toBe(type === "general" ? gross * 10 / 11 : gross);
    const shuffled = files.map(f => ({ f, k: random() })).sort((a,b) => a.k-b.k).map(x => x.f);
    const other = upload(shuffled,type);
    expect(snapshot(other), msg).toEqual(original);
    for (const taxpayer of [...types,type]) changeProfile(b,{taxpayer});
    expect(snapshot(b), msg).toEqual(original);
    const docs = files.filter(f => f.rows.length);
    const removed = docs[Math.floor(random()*docs.length)]!;
    removeDoc(b,removed.id);
    expect(snapshot(b), msg+" - "+removed.id).toEqual(snapshot(upload(files.filter(f => f !== removed),type)));
    const answer = other.entries.find(isSaleOverlap);
    if (answer) {
      patchEntry(other,answer.id,{confirm:true, date:answer.date, merchant:answer.merchant, direction:"sale", supply:answer.supply, vat:answer.vat});
      changeProfile(other,{taxpayer:type === "exempt" ? "general" : "exempt"});
      changeProfile(other,{taxpayer:type});
      if (!answer.docIds.includes(removed.id)) removeDoc(other,removed.id);
      expect(other.entries.find(e => e.id === answer.id)?.separateSale, msg).toBe(true);
      expect(answer.check, msg).toBeUndefined();
    }
  }
}, 30000);
