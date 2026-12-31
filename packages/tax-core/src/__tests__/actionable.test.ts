import { it, expect } from "vitest";
import { createBook, buildQuestions, calculateVat, type Entry, createPersonalBook, calculatePersonal, personalQuestions, type Pay } from "../index";

const day = "2026-12-30";
const wages = (gross: number) => {
  const b = createPersonalBook(day);
  b.answers.gross = gross;
  return b;
};
const keys = (book: ReturnType<typeof wages>) => personalQuestions(book).map(q => q.key);
function income(kind:Pay["kind"], gross:number): Pay {
  return {kind, gross, id:"p", docIds:[], payer:"합성", date:"2026-06-01", pension:0, employment:0, health:0, tax:0};
}
it("총급여 0원이면 월급 세금과 감면을 묻지 않는다", () => {
  const b=wages(0);
  b.answers.job="employee";
  expect(keys(b).filter(k=>["withheld","smallCompany","noHouse"].includes(k))).toEqual([]);
  b.answers.gross=50_000_000;
  expect(keys(b)).toContain("withheld");
  expect(keys(b)).toContain("smallCompany");
});
it("월세·청약이 반영될 때만 무주택 질문을 연다", () => {
  const b=wages(50_000_000);
  expect(keys(b)).not.toContain("noHouse");
  b.items.push({id:"rent",docIds:[], name:"월세",category:"rent",date:day,reason:"",source:"manual",amount:6_000_000,pay:null});
  expect(keys(b)).toContain("noHouse");
  const before=calculatePersonal(b);
  b.answers.noHouse=true;
  expect(calculatePersonal(b).refund).toBeGreaterThan(before.refund);
  b.answers.noHouse=null;
  b.answers.gross=90_000_000;
  expect(keys(b)).not.toContain("noHouse");
});
it("소득세가 없는 월급은 중소기업 감면을 묻지 않는다",()=>{
  expect(keys(wages(1_000_000))).not.toContain("smallCompany");
});
it("단순경비율이 이미 제외되면 적용 여부는 묻지 않고, 기준경비율에 쓸 업종만 묻는다",()=>{
  const b=createPersonalBook(day);
  const row=income("freelance",75_000_000);
  b.pays=[row];
  expect(keys(b)).not.toContain("bigFreelance");
  expect(keys(b)).toContain("freelanceCode");
  row.gross--;
  expect(keys(b)).toContain("bigFreelance");
  b.answers.bigFreelance=true;
  b.answers.freelanceCode="940926";
  expect(keys(b)).not.toContain("freelanceCode");
  expect(keys(b)).not.toContain("bigFreelance");
  b.answers.freelanceCode=null;
  expect(keys(b)).toContain("freelanceCode");
});

function sale(patch: Partial<Entry> = {}): Entry {
  return { id:"s", date:"2026-09-02", docIds:[], merchant:"합성", account:"sales", use:"business",
    reason:"", direction:"sale", evidence:"cash_receipt_personal", supply:1_000_000, vat:100_000, total:1_100_000, ...patch };
}
it.each([1,2] as const)("일반 %i기 소득공제용 현금영수증 매출에도 발행공제 질문이 있다",half=>{
  const b=createBook(day);
  b.period={year:2026,half};
  b.entries=[sale({date:half===1?"2026-04-02":"2026-09-02"})];
  expect(buildQuestions(b).map(q=>q.answerKey)).toContain("consumerFacing");
  const before=calculateVat(b).payable;
  b.answers.consumerFacing=true;
  expect(calculateVat(b).payable).toBeLessThan(before);
});
it("반기가 다르거나 공제할 카드 매출이 없으면 업종 질문을 하지 않는다",()=>{
  const b=createBook(day);
  b.period={year:2026,half:2};
  for(const patch of [{date:"2026-02-01"},{vat:0},{vat:1},{vat:100,supply:1000,total:1100}]){
    b.entries=[sale({evidence:"card",...patch})];
    expect(buildQuestions(b)).toHaveLength(0);
    expect(calculateVat(b).review.join()).not.toContain("대상 업종");
  }
});
it.each(["general","simplified"] as const)("%s 차량 종류로 공제가 달라지는 거래만 묻는다",taxpayer=>{
  const b=createBook(day);
  Object.assign(b.profile,{taxpayer,bizType:"소매업"});
  const e=sale({account:"vehicle",direction:"purchase",evidence:"card",vatBlocked:"불공제"});
  b.entries=[e];
  expect(buildQuestions(b)).toHaveLength(0);
  delete e.vatBlocked;
  expect(buildQuestions(b)[0]?.answerKey).toBe("vehicle");
});
