import { describe, expect, it } from "vitest";
import { calculatePersonal, createPersonalBook, extractDocument, ingestPersonal, personalForms, personalMaterials, personalQuestions } from "../index";
import { incomeBlock } from "../../../../services/api/src/efile-income";
const slip = (...lines:string[]) => extractDocument([["거주자의 사업소득 원천징수영수증","징수의무자 법인명 합성사",...lines]]);
const labelled = (paid:string, code:string, tax:number, other:string[] = []) => slip("귀속연도 2026년", "업종구분 " + code, "지급일 " + paid,
  `지급총액 1,000,000 소득세 ${tax.toLocaleString("en-US")} 지방소득세 ${tax / 10}`, ...other);
describe("실지급 증빙과 귀속을 분리한다", () => {
  it.each([
    ["2026-12-31","940926",30_000,true], ["2026-12-31","940926",20_000,false],
    ["2027-01-01","940926",20_000,true], ["2027-01-01","940926",30_000,true],
    ["2027-01-01","940906",30_000,true], ["2027-01-01","940906",20_000,false],
    ["2027-01-01","940907",20_000,false], ["2027-01-01","940908",30_000,true],
    ["2027-01-01","",20_000,true], ["2027-01-01","940909",20_000,true], ["2027-01-01","940926",25_000,false], ["2027-01-01","940904",200_000,false],
  ] as const)("%s %s %i원의 원본값을 보존하고 적용 근거를 점검한다", (day, code, tax, ok) => {
    const r = labelled(day,code,tax,["출력일 2027-02-02", "문서번호 2027001"]);
    expect(r.date).toBe("2026-12-31");
    expect(r.pay).toMatchObject({gross:1_000_000, tax, paidOn:day});
    expect(!r.check).toBe(ok);
  });
  it("실지급일이 누락되거나 서로 모순될 때 다른 날짜로 메우지 않는다", () => {
    for (const dates of [["인쇄일 2027-01-01"], ["지급일 2027-02-30"], ["지급일 2026-12-31","지급일자 2027-01-03"],["지급일 2026-12-31~2027-01-01"]]) {
      expect(slip("귀속연도 2026년","업종구분 940926",...dates,"지급총액 1000000 소득세 20000").check).toBeTruthy();
    }
    const solo = slip("업종구분 940926","지급일 2027-01-03","지급총액 1000000 소득세 20000");
    const b = createPersonalBook("2027-01-04"); ingestPersonal(b,solo,"one","2027-01-04");
    expect(b.pays[0]).toMatchObject({paidOn:"2027-01-03",dateMissing:true});expect(b.pays[0]?.check).toBeTruthy();
  });
  it("양식의 실제 지급일 세 칸과 귀속연월 두 칸을 구분한다", () => {
    const b = createPersonalBook("2027-01-04");
    const r = slip("업종구분 940926","2027 01 01 2026 12 1,000,000 2 20,000 2,000 22,000");
    expect(r.check).toBeUndefined();expect(r.date).toBe("2026-12-01");
    ingestPersonal(b,r,"one","2027-01-04");
    expect(b.pays[0]).toMatchObject({paidOn:"2027-01-01",date:"2026-12-01",tax:20000});
    const compact = slip("업종구분 940926","2026 12 1000000 2 20000 2000 22000");
    expect(compact.pay?.withholdingNote).toContain("지급일");
    expect(slip("2026 07 1000000 3 30000 3000 33000").pay?.withholdingNote).toBeUndefined();
    expect(compact.pay?.paidOn).toBeUndefined();expect(compact.check).toBeUndefined();
  });
  it("분리한 원본값과 표의 합계가 다르면 보류하고 주변 숫자로 바꾸지 않는다", () => {
    const conflict = labelled("2027-01-01","940926",30_000,["다른 숫자 2,000,000 40,000"]);
    expect(conflict.pay).toMatchObject({gross:1_000_000,tax:30_000});expect(conflict.check).toBeTruthy();
    const multi = labelled("2027-01-01","940926",20_000,["지급총액 1,500,000 소득세 30,000"]);
    expect(multi.check).toBeTruthy();
    const zero = labelled("2027-01-01","940926",0,["기타 20,000"]);
    expect(zero.pay?.tax).toBe(0);expect(zero.check).toBeTruthy();
  });
  it("한 장에 여러 달이 적히면 줄마다 확인해 더하고, 되풀이된 줄과 실지급액은 세지 않는다", () => {
    const rows = ["2026 08 05 2026 7 1,000,000 3 30,000 3,000 33,000", "2026 09 05 2026 8 2,000,000 3 60,000 6,000 66,000"];
    const both = slip("업종구분 940909", ...rows, ...rows);
    expect(both).toMatchObject({ date: "2026-12-31", pay: { gross: 3_000_000, tax: 90_000 } });
    expect(both.check).toBeUndefined();
    expect(slip("업종구분 940909", ...rows, "지급총액 5,000,000 소득세 150,000").check).toBeTruthy();
    expect(slip("업종구분 940909", rows[0]!, "2027 01 05 2027 1 2,000,000 2 40,000 4,000 44,000").check).toBeTruthy();
    expect(labelled("2026-12-31","940926",30_000,["차인지급액 967,000", "소득자 보관용", "지급총액 1,000,000 소득세 30,000"]).check).toBeUndefined();
  });
  it("2027년 일반 지급증빙을 3.3%로 잘못 표시하지 않는다", () => {
    const b = createPersonalBook("2027-01-03"); b.year=2026;
    const result=ingestPersonal(b,labelled("2027-01-01","940926",20_000),"general","2027-01-03");
    expect(result.doc.message).toContain("사업소득");
    expect(result.doc.message).not.toContain("3.3%");
    expect(result.doc.fields).toContainEqual({label:"실제 지급일", value:"2027-01-01"});
    expect(personalMaterials(b,"2027-01-03").find(m=>m.id==="freelance")?.title).toBe("사업소득 원천징수영수증");
  });
  it("다른 숫자 10,000개를 지급총액-원천세 쌍과 대조하지 않는다", () => {
    const r = labelled("2027-01-01","940926",20000,Array.from({length:1000},()=> "참고 101 202 303 404 505 606 707 808 909 1010"));
    expect(r.pay).toMatchObject({gross:1_000_000,tax:20_000});expect(r.check).toBeUndefined();
  });
});
it("순액은 그해 일반 비율로 어림하고, 고른 비율이 있으면 따르고, 섞였다고 하면 영수증을 기다린다", () => {
  const b = createPersonalBook("2027-01-03"); b.year=2026;
  Object.assign(b.answers,{job:"freelancer",freelanceCode:"940926",freelanceNet:978000});
  b.answers.freelanceNet=967000;
  expect(calculatePersonal(b)).toMatchObject({ready:true, freelanceNetHeld:false, freelance:1000000,withheld:30000,freelanceGuess:true});
  expect(personalQuestions(b).some(q=>q.key==="freelanceNetRate")).toBe(false);
  expect(incomeBlock(b)).toContain("원천징수영수증");
  for (const rate of ["2.2","mixed","3.3"] as const) {
    b.answers.freelanceNetRate=rate;
    if (rate==="mixed") {
      expect(personalForms(b)[0]?.result).toBeNull();
      expect(calculatePersonal(b)).toMatchObject({ready:false,freelanceNetHeld:true});
    } else {
      b.answers.freelanceNet=rate==="2.2"?978000:967000;
      expect(calculatePersonal(b)).toMatchObject({freelance:1000000,withheld:rate==="2.2"?20000:30000,freelanceGuess:true,freelanceNetHeld:false});
      expect(personalForms(b)[0]?.estimateOnly).toBe(true);
    }
  }
  Object.assign(b.answers,{freelanceNetRate:"2.2", freelanceCode:"940906",gross:20000000,job:"both"});
  expect(calculatePersonal(b)).toMatchObject({ready:false,freelanceNetHeld:true,filing:"income_tax"});
  ingestPersonal(b,labelled("2027-01-01","940906",30000),"proof","2027-01-04");
  expect(calculatePersonal(b)).toMatchObject({ready:true,freelance:1000000,freelanceGuess:false,freelanceNetHeld:false});
});

it("영수증을 확인하기 전까지는 받은 돈으로 어림하고 확인할 곳을 알린다", () => {
  const b = createPersonalBook("2027-01-03");
  Object.assign(b.answers,{job:"freelancer",freelanceCode:"940926", freelanceNet:978000, freelanceNetRate:"2.2"});
  ingestPersonal(b,labelled("2026-12-31","940926",20000),"bad","2027-01-04");
  const result = calculatePersonal(b);
  expect(result).toMatchObject({ready:true,freelanceNetHeld:false,freelance:1000000,withheld:20000,freelanceGuess:true});
  expect([...result.reviewReasons].join()).toContain("확인할 금액");
  expect(incomeBlock(b)).toBeTruthy();
});
