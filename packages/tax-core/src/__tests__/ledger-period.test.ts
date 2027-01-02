import { expect, it } from "vitest";
import { addManual, patchEntry, businessFilings, businessForms, changeProfile, createBook, exemptInvoices, lastYearIncomeDue,
  lateBusiness, markFiled, selectPeriod, vatClosingConflict } from "../index";

it("폐업 뒤로 분류한 계산서는 본표·그림의 89·90에서도 빠지고 소득 장부에는 남는다", () => {
  const b = createBook("2026-12-31");
  changeProfile(b, { closeDate: "2026-10-15" });
  for (const direction of ["sale", "purchase"] as const) {
    for (const day of [15,16]) addManual(b, { date: "2026-10-" + day, direction, merchant: "합성", evidence: "invoice", total: day * 1000 });
  }
  b.answers.afterClose = false;
  expect(exemptInvoices(b)).toEqual({ sale: 15000, purchase: 15000 });
  const forms = businessForms(b);
  expect(forms.find(f => f.id === "vat")!.lines.filter(l => ["89","90"].includes(l.no)).map(l => l.amount)).toEqual([15000,15000]);
  expect(forms.find(f => f.id === "ledger")!.lines.find(l => l.no === "13")?.amount).toBe(31000);
});

it("폐업일을 앞당기면 종전 날짜에 대한 답을 새로 걸린 거래에 적용하지 않는다", () => {
  const b = createBook("2026-12-31");
  changeProfile(b, { closeDate: "2026-11-30" });
  for (const date of ["2026-11-01","2026-12-01"]) addManual(b, { date, direction:"sale", merchant:"합성", evidence:"etc", total:11000 });
  b.answers.afterClose = false;
  changeProfile(b, { closeDate: "2026-11-30" });
  expect(vatClosingConflict(b)).toBe(false);
  selectPeriod(b, { year:2025, half:2 });
  changeProfile(b, { closeDate: "2026-10-01" });
  selectPeriod(b, { year:2026, half:2 });
  expect(vatClosingConflict(b)).toBe(true);
  expect(businessFilings(b)[0]!.amount).toBeNull();
});

it("개업일이 다음 반기로 옮겨지면 없는 부가세 서식의 기한·기한후 안내도 사라진다", () => {
  const b = createBook("2026-06-30");
  changeProfile(b, { openDate:"2026-08-01" });
  expect(businessForms(b).some(f => f.id === "vat")).toBe(false);
  expect(businessFilings(b).map(f => f.id)).toEqual(["income"]);
  expect(lateBusiness(b, "vat", "2026-08-10")).toBeNull();
  changeProfile(b, { openDate:"2026-04-15" });
  expect(businessFilings(b)[0]).toMatchObject({id:"vat",start:"2026-04-15"});
  changeProfile(b, {taxpayer:"simplified"});
  expect(lateBusiness(b, "vat", "2026-08-10")).toBeNull();
});

it("이미 신고한 작년 소득세는 올해 기한 안내에 다시 나오지 않는다", () => {
  const b = createBook("2026-12-31");
  addManual(b, {date:"2026-11-01",direction:"sale",merchant:"합성",evidence:"etc",total:11000});
  markFiled(b, "income", true, 0);
  selectPeriod(b, {year:2027,half:1});
  expect(lastYearIncomeDue(b, "2027-05-03")).toBeNull();
});

it("상호만 고친 매출도 유형 전환을 따르고 직접 고친 금액은 유지한다", () => {
  const b=createBook("2026-12-31");
  changeProfile(b,{taxpayer:"simplified"});
  for (const id of ["name","amount"]) b.entries.push({id,docIds:[id],date:id==="name"?"2026-11-01":"2026-12-01",merchant:"합성",direction:"sale",
    sales:{source:"스마트스토어",tax:"exempt",allExempt:true},evidence:"card",use:"business",account:"sales",reason:"",
    supply:10000,vat:1000,total:11000});
  patchEntry(b,"name",{merchant:"수정한 합성"});
  patchEntry(b,"amount",{supply:10500,vat:500});
  changeProfile(b,{taxpayer:"exempt"});
  expect(b.entries[0]).toMatchObject({supply:11000,vat:0,merchant:"수정한 합성"});
  expect(b.entries[1]).toMatchObject({supply:10500,vat:500});
  changeProfile(b,{taxpayer:"general"});
  expect(b.entries[0]?.check).toContain("과세·면세");
  changeProfile(b,{taxpayer:"simplified"});
  expect(b.entries[0]?.check).toBeUndefined();
  expect(b.entries[0]).toMatchObject({supply:10000,vat:1000});
});
