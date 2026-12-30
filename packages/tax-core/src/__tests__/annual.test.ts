import { expect, it } from "vitest";
import { buildQuestions, businessFilings, businessMaterials, calculateIncome, createBook, extractDocument,
  ingestExtraction, removeDoc, selectPeriod, simpleVat, type Book, type Entry } from "../index";

function store(taxpayer: Book["profile"]["taxpayer"] = "simplified", year = 2026) {
  const b = createBook("2026-08-01");
  b.period = { year, half: 2 };
  Object.assign(b.profile, { taxpayer, bizType: "소매업", openDate: "2018-01-01" });
  return b;
}
function row(total: number, patch: Partial<Entry> = {}): Entry {
  return { id: "row", date: "2026-02-04", docIds: ["sale"], merchant: "합성", account: "sales", use: "business",
    reason: "", direction: "sale", evidence: "etc", supply: total, vat: 0, total, ...patch };
}

it.each([["소매업",15],["소화물 전문 운송업",20],["숙박업",25],["정보통신업",30],["부동산임대업",40],
  ["인물사진 촬영업",30],["전문·과학 및 기술서비스업",40]] as const)("업종별 연간 공급대가 %s", (name,rate)=>{
  const b = store();
  b.profile.bizType = name;
  b.entries.push(row(40_000_000),row(10_000_000,{date:"2026-08-01"}));
  expect(simpleVat(b).output).toBe(50_000 * rate);
  expect(businessFilings(b)[0]).toMatchObject({id:"vat-simple",amount:50_000 * rate-5000,due:"2027-01-25"});
});

it("업종코드와 한 번의 업종 선택, 연도별 답변",()=>{
  const b=store();
  b.profile.bizType="";
  b.entries.push(row(50_000_000));
  const q=buildQuestions(b).filter(q=>q.answerKey==="simpleIndustry");
  expect(q).toHaveLength(1);
  expect(q[0]!.options).toHaveLength(5);
  expect(simpleVat(b).payable).toBeNull();
  b.answers.simpleIndustry="20";
  selectPeriod(b,{year:2025,half:1});
  expect(b.answers.simpleIndustry).toBeUndefined();
  selectPeriod(b,{year:2026,half:1});
  expect(simpleVat(b).output).toBe(1_000_000);
  delete b.answers.simpleIndustry;
  b.profile.industryCode="525101";
  expect(simpleVat(b).output).toBe(750_000);
  expect(buildQuestions(b)).toHaveLength(0);
});

it("4,800만원 경계와 한 달 미만 개업, 면제여도 신고",()=>{
  const b=store();
  b.entries=[row(47_999_999)];
  expect(simpleVat(b)).toMatchObject({exempt:true,payable:0});
  b.entries=[row(48_000_000)];
  expect(simpleVat(b).payable).toBe(715_000);
  b.profile.openDate="2026-12-31";
  b.entries=[row(4_000_000,{date:b.profile.openDate})];
  expect(simpleVat(b).payable).toBe(55_000);
  b.entries=[row(3_999_999,{date:b.profile.openDate})];
  expect(businessFilings(b)[0]).toMatchObject({form:"vat-simple",amount:0});
});

it("매입 → 전자신고 → 발행 공제, 이미 낸 금액까지만 환급",()=>{
  const b=store();
  const buy = {direction:"purchase",account:"goods",evidence:"tax_invoice",vat:2_000_000,supply:20_000_000} as const;
  b.entries=[row(50_000_000,{evidence:"card"}),row(22_000_000,buy),row(22_000_000,{...buy,vatBlocked:"불공제"}),
    row(40_000,{direction:"purchase",account:"tax",merchant:"납부한 부가가치세"})];
  b.answers.vatPrepaid=500_000;
  expect(simpleVat(b)).toMatchObject({purchaseCredit:110_000, filingCredit:5000, issueCredit:635_000, payable:-500_000});
  expect(calculateIncome(b)).toMatchObject({revenue:50_000_000,expenseTotal:44_040_000});
  b.entries.push(row(154_000_000,{...buy,supply:140_000_000,vat:14_000_000}));
  expect(simpleVat(b)).toMatchObject({credits:750_000,filingCredit:0,issueCredit:0,payable:-500_000});
});

it("예정부과 고지는 반기를 바꿔도 한 번만, 원본 삭제 시 해제",()=>{
  const b=store();
  b.entries=[row(70_000_000)];
  const x=extractDocument([["부가가치세 예정부과 고지서","2026년 귀속","예정부과세액 500,000원"]]);
  const {doc}=ingestExtraction(b,x,"d","2026-07-01");
  expect(doc.status).toBe("done");
  b.docs.push({...doc,id:"d",name:"합성",ext:"pdf",sha256:"",size:1,uploadedAt:""});
  selectPeriod(b,{year:2026,half:1});
  expect(simpleVat(b).payable).toBe(545_000);
  removeDoc(b,"d");
  selectPeriod(b,{year:2026,half:2});
  expect(simpleVat(b).payable).toBe(1_045_000);
});

it("7월 발급 기준 변경과 상반기 예정신고, 전환·겸업은 보류",()=>{
  const b=store();
  b.entries=[row(48_000_000,{date:"2024-01-01"}),row(30_000_000,{date:"2025-01-01"}),
    row(50_000_000,{evidence:"tax_invoice",supply:45_454_545,vat:4_545_455})];
  expect(simpleVat(b).notes.join(" ")).toMatch(/상반기.*세금계산서.*하반기.*영수증/);
  expect(simpleVat(b).review.join(" ")).toContain("예정신고");
  b.entries.push(row(80_000_000,{date:"2025-02-01"}));
  expect(simpleVat(b).payable).toBeNull();
  b.entries.pop();
  b.profile.bizType="제조업 및 소매업";
  expect(simpleVat(b).payable).toBeNull();
});

it("간이·면세 자료는 연간, 일반은 반기",()=>{
  for(const type of ["simplified","exempt","general"] as const){
    const b=store(type);
    b.entries.push(row(100));
    expect(businessMaterials(b,"2027-01-01").find(m=>m.id==="sales")?.state).toBe(type==="general"?"maybe":"done");
  }
});
