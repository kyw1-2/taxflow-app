import { expect, it } from "vitest";
import { businessMaterialScope, businessMaterials, personalMaterials, createBook, createPersonalBook, type Entry } from "../index";
const today = "2026-12-10";
it("앞뒤 내역이 뚜렷한 카드 공백만 제안하고 개업 전·미래·신고분 제외", () => {
  const b = createBook(today);
  const list = () => businessMaterials(b, today);
  const gap = () => list().some(m => m.title.includes("9월") && m.state === "maybe");
  for (const month of ["08","10","11"]) {
    b.entries.push({ date: "2026-"+month+"-02", direction: "purchase", evidence: "card", total: 100 } as Entry);
  }
  expect(gap()).toBe(true);
  expect(list().length).toBeLessThanOrEqual(5);
  expect(businessMaterials(b,"2026-09-20").some(m=>m.title.includes("9월"))).toBe(false);
  b.profile.openDate = "2026-10-01";
  expect(gap()).toBe(false);
  b.vatFilingDates = {"2026-2":"2027-01-12"};
  expect(businessMaterials(b,"2027-01-13")).toEqual([]);
});
it("직업과 귀속연도에 맞는 지급 자료만 안내", () => {
  const b = createPersonalBook(today);
  b.year = 2025;
  b.answers.job = "freelancer";
  expect(personalMaterials(b,today).map(m=>m.id)).toEqual(["freelance"]);
  b.answers.job = "both";
  expect(personalMaterials(b,today).map(m=>m.id)).toEqual(expect.arrayContaining(["wages","freelance","bundle"]));
});

const todo = (items: ReturnType<typeof businessMaterials>) => items.filter(m=>m.state!=="done").map(m=>m.id);
it.each(["general","simplified","exempt"] as const)("카드 매출 안내도 개업일·반기·신고 여부를 따른다 — %s",taxpayer => {
  const b = createBook(today);
  Object.assign(b.profile,{ taxpayer, openDate:"2026-04-01" });
  const list = businessMaterials(b,today);
  const sales = list.find(m=>m.id==="sales")!;
  expect(sales.state).toBe("maybe");
  expect(sales.how).toContain("앱 결제는 앱에서 따로");
  if (taxpayer === "exempt") {
    expect(sales.how).not.toContain("세금계산서");
    expect(list.find(m=>m.id==="purchases")?.how).not.toContain("매입세액 공제");
  }
  b.entries = ["03-01","05-02","09-01","12-31"].map(date => ({date:"2026-"+date,direction:"sale",evidence:"card"} as Entry));
  expect(businessMaterialScope(b,today)?.rows.length).toBe(taxpayer === "general" ? 1 : 2);
  b.vatFilingDates = { [taxpayer === "general" ? "2026-2" : `2026-${taxpayer}`]:"2027-01-13" };
  expect(businessMaterialScope(b,"2027-01-14")).toBeNull();
});
it.each([
  ["막 개업","2026-12-08",[],[]],
  ["개업 전","2026-12-25",[],[]],
  ["폐업한 달까지 내역","2026-07-01",["s07","c07","c08","c09"],[]],
  ["한 달만 장사","2026-08-01",["s08","c08"],[]],
  ["계산서만 발급·수취","2026-07-01",["s07","i07"],[]],
  ["매입만 있음","2026-07-01",["i08"],["sales"]],
  ["면세","2026-07-01",["i08"],["sales"]],
  ["카드 공백","2026-07-01",["s08","c08","c10","c11"],["card-9"]],
  ["개인 지출은 공백의 근거 아님","2026-07-01",["s08","c08","p10","c11"],[]],
  ["올리고 확인 중","2026-07-01",["s08","c08","?09","c10","c11"],[]],
  ["카드가 서로 다름","2026-07-01",["s08","c08","d10","d11"],[]],
] as const)("사업자 안내 — %s",(title,openDate,rows,expected)=>{
  const b=createBook(today);
  Object.assign(b.profile,{name:"합성",bizNo:"0000000000",openDate,taxpayer:title==="면세"?"exempt":"general"});
  b.entries=rows.map((row,i)=>({
    date:"2026-"+row.slice(1)+"-02", direction:row[0]==="s"?"sale":"purchase",
    evidence:row[0]==="i" || row[0]==="s" ? "tax_invoice":"card",
    use:row[0]==="p"?"personal":"business", check:row[0]==="?"?"확인":undefined,
    id:String(i),docIds:["d"],merchant:"테스트",account:"etc",reason:"",total:11000,supply:10000,vat:1000,
    cardNo:row[0]==="d"?"2222":"1111"
  } as Entry));
  const list=businessMaterials(b,today);
  expect(todo(list)).toEqual(expected);
  if(title==="면세") expect(list.find(m=>m.id==="sales")!.title).not.toContain("세금계산서");
});

it.each([
  ["월급만","employee",["yearly"],["bundle"]],
  ["3.3%만","freelancer",["freelance"],[]],
  ["둘 다","both",["yearly","freelance"],["bundle"]],
  ["이직","employee",["yearly","yearly","payslip"],["bundle"]],
  ["연봉·세금 직접 입력","employee",[],["bundle"]],
  ["무급","employee",[],[]],
  ["간소화 대조 중","employee",["yearly"],[]],
  ["지급 자료 확인 중","freelancer",["freelance"],[]],
] as const)("개인 안내 — %s",(title,job,kinds,expected)=>{
  const p=createPersonalBook(today);
  p.year=2025;
  p.answers.job=job;
  if(title==="연봉·세금 직접 입력") Object.assign(p.answers,{gross:36000000,withheld:0});
  if(title==="무급") p.answers.gross=0;
  if(title==="간소화 대조 중") p.items.push({id:"i",name:"합성",docIds:["d"],date:"2025-12-31",category:"usage",
    amount:1000,source:"hometax",pay:"card",check:"확인",reason:""});
  p.pays=kinds.map((kind,i)=>({id:String(i),payer:"회사"+i,docIds:["d"],date:"2025-11-01",kind,
    gross:3000000,tax:90000,pension:0,health:0,employment:0,check:title==="지급 자료 확인 중"?"확인":undefined}));
  expect(todo(personalMaterials(p,today))).toEqual(expected);
});
