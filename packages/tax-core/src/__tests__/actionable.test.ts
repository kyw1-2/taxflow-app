import { it, expect } from "vitest";
import { createPersonalBook, calculatePersonal, personalQuestions, type Pay } from "../index";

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
it("단순경비율이 이미 제외되면 적용 여부와 업종을 또 묻지 않는다",()=>{
  const b=createPersonalBook(day);
  const row=income("freelance",75_000_000);
  b.pays=[row];
  expect(keys(b)).not.toContain("bigFreelance");
  expect(keys(b)).not.toContain("freelanceCode");
  row.gross--;
  expect(keys(b)).toContain("bigFreelance");
  b.answers.bigFreelance=true;
  expect(keys(b)).not.toContain("freelanceCode");
  b.answers.bigFreelance=false;
  expect(keys(b)).toContain("freelanceCode");
});
