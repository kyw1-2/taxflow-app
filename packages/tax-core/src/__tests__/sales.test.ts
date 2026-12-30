import { expect, it } from "vitest";
import { addEntries, calculateIncome, calculateVat, createBook, entriesFromTable, parseTable, patchEntry, removeDoc, type Cell, type Book } from "../index";

const smart = ["세금신고기준일","과세매출금액","면세매출금액","신용카드 매출전표","현금영수증","기타"];
const eats = ["주문번호","Store ID","매출인식 시점","신용카드(판매)","현금(판매)","기타(판매)","상점부담할인(판매)","컵보증금(판매)",
  "신용카드(환불)","현금(환불)","기타(환불)","상점부담할인(환불)","컵보증금(환불)"];
const store = (taxpayer: Book["profile"]["taxpayer"]="simplified")=>{
  const b=createBook("2026-09-04");
  b.profile.taxpayer=taxpayer;
  return b;
};
function put(b:Book, rows:Cell[][], name:string) {
  const table=parseTable(rows,name);
  expect(table?.rows.length).toBeGreaterThan(0);
  return addEntries(b,entriesFromTable(b,table!.rows,name));
}

it("쿠팡이츠 판매에서 환불만 차감하고 상점할인·보증금·정산액을 더하지 않는다",()=>{
  const b=store();
  put(b,[[...eats,"정산금액"],["가","A","2026-09-03 14:24:22",30000,10000,3000,5000,300,5000,0,0,0,0,33000],
    ["나","A","2026-09-04",0,0,0,0,0,0,-2000,0,0,0,0]],"쿠팡이츠.xlsx");
  expect(b.entries.map(e=>[e.evidence,e.total])).toEqual([["card",25000],["cash_receipt",10000],["etc",3000],["cash_receipt",-2000]]);
  expect(calculateIncome(b).revenue).toBe(36000);
});

it("스마트스토어 월별 두 줄 머리글·안내문·합계와 취소, 결제수단별 과세 합산",()=>{
  const b=store("general");
  put(b,[["안내"],["세금신고일","과세매출금액","면세매출금액","신용카드","현금영수증","기타"],
    ["","","","매출전표","",""],["2026.08",55000,0,33000,11000,11000],
    ["2026년 9월",-11000,0,-11000,0,0],["합계",44000,0,22000,11000,11000],["※ 내려받기 안내"]],"스마트스토어.xlsx");
  expect(b.entries.map(e=>e.date)).toEqual(["2026-08-31","2026-08-31","2026-08-31","2026-09-30"]);
  expect(calculateIncome(b).revenue).toBe(40000);
  expect(calculateVat(b).lines["3"]).toMatchObject({supply:30000,vat:3000});
  expect(calculateVat(b).lines["4"]).toMatchObject({supply:10000,vat:1000});
});

it("과면세가 섞이거나 총액이 맞지 않는 줄은 근거가 있는 합계에 더하지 않는다",()=>{
  const b=store("general");
  put(b,[smart,["2026-09-03",11000,0,11000,0,0],["2026-09-04",11000,2000,12000,1000,0],
    ["2026-09-05",22000,0,11000,0,0]],"스마트스토어.csv");
  expect(calculateIncome(b).revenue).toBe(10000);
  expect(b.entries.some(e=>e.check?.includes("면세"))).toBe(true);
  expect(b.entries.some(e=>e.check?.includes("합계"))).toBe(true);
});

it("토스페이먼츠는 결제수단 상세와 소계를 한 번만 센다",()=>{
  const b=store();
  put(b,[["조회기간","2026년 9월"],["구분","결제수단","합계"],["신용·체크카드","신용·체크카드",21449],["","신용·체크카드 합계",21449],
    ["현금영수증 발행분","토스머니",10000],["","네이버페이 충전포인트",-357],["","현금영수증 별도발급",127833],["","현금영수증 발행분 합계",137476],
    ["기타 (정규영수증 외 매출분)","계좌이체",700],["","토스포인트",400],["","기타 합계",1100]],"토스페이먼츠 부가세신고 자료.xlsx");
  expect(b.entries.map(e=>e.total)).toEqual([21449,137476,1100]);
  expect(calculateIncome(b).revenue).toBe(160025);
});

it("포스의 실매출에는 이미 할인이 반영돼 있다",()=>{
  const b=store();
  put(b,[["일자","총매출","할인","실매출","카드","현금","간편결제"],["2026-09-02",40000,5000,35000,35000,0,0]],"토스포스 매출 리포트.xlsx");
  expect(calculateIncome(b).revenue).toBe(35000);
});

it("정산 파일의 입금액을 매출이나 매입으로 잘못 읽지 않는다",()=>{
  for(const name of ["배달의민족 정산.csv","쿠팡 정산.xlsx","11번가 정산","요기요 정산","PG 정산"]){
    const r=parseTable([["거래일","상호","금액","수수료","정산금액"],["2026-09-01","합성",9000,1000,9000]],name);
    expect(r?.rows).toEqual([]);
    expect(r?.issue).toContain("부가세");
  }
});
