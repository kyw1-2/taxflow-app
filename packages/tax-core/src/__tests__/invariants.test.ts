import assert from "node:assert/strict";
import { it } from "vitest";
import {
  addEntries, buildSavings, businessForms, calculateIncome, calculatePersonal, calculateVat, createBook, createPersonalBook,
  incomeTaxOn, ingestPersonal, personalForms, selectPeriod, selectPersonalYear, yellowUmbrellaCap,
  type Book, type DeductCategory, type Entry, type PersonalBook,
} from "../index";

// 실패 메시지의 반복 번호까지 같은 씨앗으로 다시 실행할 수 있다.
const seed = 23060224;
function random() {
  let n = seed;
  return (max: number) => {
    n = (Math.imul(1664525, n) + 1013904223) >>> 0;
    return Math.floor(n * max / 2 ** 32);
  };
}
type Random = ReturnType<typeof random>;
function permute<T>(input: T[], next: Random) {
  const copy = input.slice();
  for (let i = copy.length - 1; i > 0; --i) {
    const j = next(i+1);
    [copy[i],copy[j]] = [copy[j]!,copy[i]!];
  }
  return copy;
}
function amounts(value: unknown, path: string) {
  if (typeof value === "number") {
    if (!/\.(rate|pensionRate|rentRate)$/.test(path)) assert(Number.isSafeInteger(value), path);
    else assert(Number.isFinite(value), path);
  } else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) amounts(child, path+"."+key);
  }
}
function company(next: Random, year: number) {
  const book = createBook(year+"-10-01");
  Object.assign(book.answers, {
    consumerFacing: !!next(2), selfFiling: !!next(2), children: next(3), dependents: 3,
    nationalPension: next(4e6), pensionSavings: next(8e6), retirementPension: next(6e6),
    yellowUmbrella: next(7e6), incomePrepaid: next(10e6), vatPrepaid: next(3e6),
  });
  const rows: Entry[] = Array.from({ length: 8 }, (_,i) => {
    const supply = 1 + next(i < 2 ? 120e6 : 5e6);
    const vat = Math.floor(supply/10);
    const half = i % 2 ? "-11-02" : "-04-01";
    return { id: String(i), docIds: ["d"+i], merchant: "합성거래처"+i, date: year+half,
      direction: i < 2 ? "sale" : "purchase", use: i === 3 ? "ask" : "business", reason: "",
      evidence: next(2) ? "card" : "tax_invoice", approvalNo: String(100000+i),
      account: i < 2 ? "sales" : (["goods","vehicle","entertain","supplies","asset"] as const)[next(5)]!,
      supply, vat, total: supply+vat };
  });
  if (year === 2026) {
    const stock = rows[2]!;
    stock.account = "goods";
    stock.gift = { date: "2026-10-01", kind: "private", market: next(2e6)+1, incomeValue: next(2e6)+1,
      basis: "합성", deducted: true, ordinary: true, ownRisk: true };
  }
  addEntries(book, rows);
  return book;
}

function person(next: Random, year: number) {
  const book = createPersonalBook(year+"-10-01");
  Object.assign(book.answers,{ gross: 1+next(140e6), withheld: next(15e6), noHouse: !!next(2), olderChildren: next(3),
    smallCompany: [null,"youth","other"][next(3)], married: !!next(2), bigFreelance: false, freelanceCode: "940926" });
  if (next(2)) {
    for (let i=0; i<2; i++) {
      const gross = 1 + next(45e6);
      book.pays.push({ id: "p"+i, docIds: [], kind: "freelance", date: year+"-06-01", payer: "합성"+i,
        gross, tax: Math.floor(gross*3/100), pension: 0, employment: 0, health: 0 });
    }
  }
  const categories: DeductCategory[] = ["usage","retirementPension","rent","insurance","healthInsurance","publicPension",
    "educationSelf","medicalSelf","donation","housingSavings","hometown","market","culture","pensionSavings","yellowUmbrella"];
  for (const category of permute(categories,next).slice(0,8)) spend(book,category,next(15e6));
  return book;
}
function spend(book: PersonalBook, category: DeductCategory, amount: number) {
  book.items.push({ id: String(book.items.length), docIds: [], date: book.year+"-10-01", category, amount,
    source: "manual", name: "합성", reason: "", pay: category === "usage" || category === "culture" ? "card" : null });
}

function companyTax(book: Book) {
  return [calculateIncome(book).payable, calculateVat(book).payable, calculateVat(book,{year:book.period.year,half:1}).payable];
}
it("고정 씨앗 사업자 1000건 · 순서, 반기, 환급, 절세, 신고서", () => {
  const next = random();
  for (let i=0; i<1000; ++i) {
    const year = 2025+next(2);
    const book = company(next,year);
    const msg = "사업자 "+i;
    const income = calculateIncome(book);
    const vat = calculateVat(book);
    amounts([income,vat], msg);
    assert(income.finalTax >= 0 && income.payable >= -income.prepaid, msg);
    assert.equal(income.tax-income.credits.total, income.finalTax, msg);
    assert.equal(income.payable, income.finalTax-income.prepaid, msg);
    assert.equal(vat.payable, vat.outputVat-vat.inputVat-vat.lines["21"]!.vat-vat.lines["24"]!.vat+vat.lines["29"]!.vat, msg);
    assert(-vat.payable <= vat.inputVat + vat.lines["24"]!.vat + vat.lines["19"]!.vat, msg);
    const forms = businessForms(book);
    const annual = forms.find(x => x.id === "income")!;
    const half = forms.find(x => x.id === "vat")!;
    assert.equal(annual.result!.amount,Math.abs(income.payable),msg);
    assert.equal(half.result!.amount,Math.abs(vat.payable),msg);
    for (const line of half.lines) assert.equal(line.tax,vat.lines[line.no === "다" ? "net" : line.no]!.vat,msg);
    for (const [no,value] of Object.entries({19:income.income,20:income.deductions.total,21:income.base,23:income.tax,
      25:income.credits.total,32:income.prepaid,37:income.payable})) {
      assert.equal(annual.lines.find(l => l.no === no)?.amount ?? 0,value,msg);
    }
    const expected = companyTax(book);
    const shuffled = { ...book, entries: permute(book.entries,next) };
    assert.deepEqual(companyTax(shuffled),expected,msg);
    const uploaded: Book = { ...book, entries: [] };
    for (const e of structuredClone(shuffled.entries)) addEntries(uploaded,[e]);
    assert.deepEqual(companyTax(uploaded),expected,msg);
    const original = { ...book.answers };
    selectPeriod(book,{ year, half:1 });
    book.answers.vatPrepaid = next(1e6);
    selectPeriod(book,{year:year-1,half:2});
    book.answers.children = 5;
    selectPeriod(book,{year,half:2});
    assert.deepEqual(book.answers,original,msg);
    assert.deepEqual(companyTax(book),[expected[0],expected[1],expected[2]! - book.pastVat![year+"-1"]!],msg);
    const extra = (patch: Partial<Book["answers"]>) => income.finalTax - calculateIncome({ ...book, answers: {...original,...patch} }).finalTax;
    assert(extra({ nationalPension: original.nationalPension! + next(5e5) }) >= 0,msg);
    const offers = buildSavings(book,year+"-10-01");
    const pension = Math.max(0,9e6-Math.min(original.pensionSavings!,6e6)-original.retirementPension!);
    const umbrella = Math.max(original.yellowUmbrella!,yellowUmbrellaCap(income.income,year));
    assert.equal(offers.find(x=>x.id==="pension")?.amount ?? 0,extra({retirementPension: original.retirementPension!+pension}),msg);
    // 만원 단위로 권하므로 그 아래만큼의 세금은 덜 줄어들 수 있다.
    const short = extra({yellowUmbrella:umbrella}) - (offers.find(x=>x.id==="yellow-umbrella")?.amount ?? 0);
    assert(short >= 0 && short <= 10_000 * 0.45,msg);
    const sale = book.entries[0]!;
    sale.total++; sale.supply++;
    const delta = calculateIncome(book).finalTax - income.finalTax;
    // 경계 자체는 아래의 별도 시험에서 전후 금액을 대조한다.
    if (![40e6,45e6,60e6,100e6].includes(income.income)) assert(delta >= 0 && delta <= 1,msg);
  }
});

it("고정 씨앗 개인 1000건 · 소득 1원, 공제, 순서, 연도, 환급, 신고서", () => {
  const next = random();
  for (let i=0; i<1000; ++i) {
    const msg = "개인 "+i;
    const year = 2025+next(2);
    const book = person(next,year);
    const r = calculatePersonal(book);
    amounts(r,msg);
    assert(r.finalTax >= 0 && r.refund <= r.withheld,msg);
    assert.equal(r.tax-r.reduction-r.credits.total,r.finalTax,msg);
    assert.equal(r.refund,r.withheld-r.finalTax,msg);
    const form = personalForms(book)[0]!;
    assert.equal(form.result!.amount,Math.abs(r.refund),msg);
    const fields = form.id === "income-simple"
      ? { "과세표준": r.base, "산출세액": r.tax, "근로소득자 감면 합계": r.reduction, "세액공제 합계": r.credits.total, "결정세액": r.finalTax, "이미 뗀 세금": r.withheld }
      : { "국민연금": r.deductions.pension, "건강·고용보험": r.deductions.health, "카드·현금영수증": r.card.total };
    for (const [label,value] of Object.entries(fields)) {
      assert.equal(form.lines.find(l => l.label === label)?.amount ?? 0,value,msg);
    }
    const original = { ...book.answers };
    book.items = permute(book.items,next);
    book.pays = permute(book.pays,next);
    selectPersonalYear(book,year-1);
    book.answers.gross = next(1e7);
    selectPersonalYear(book,year);
    assert.deepEqual(book.answers,original,msg);
    assert.equal(calculatePersonal(book).refund,r.refund,msg);
    book.answers.gross!++;
    const more = calculatePersonal(book);
    const delta = more.finalTax-r.finalTax;
    // 소득세법 제59조·제61조, 조특법 제30조. 근로분 안분, 감면, 공제를 따로 절사한다.
    if (delta < 0) {
      assert(r.freelance > 0 || r.reduction > 0,msg);
      assert(more.wageTax !== r.wageTax || more.reduction !== r.reduction,msg);
      assert(more.credits.total + more.reduction > r.credits.total + r.reduction,msg);
    }
    assert(delta >= -2 && delta <= 3,msg+" 증감 "+delta);
    book.answers.gross = r.gross;
    const category = (["pensionSavings","educationSelf","insurance","medicalSelf","publicPension","usage"] as const)[next(6)]!;
    spend(book,category,1+next(1e6));
    assert(calculatePersonal(book).finalTax <= r.finalTax,msg+" 추가 "+category);
  }
});

it("소득 1원 경계 · 누진구간과 법정 공제 문턱을 구분", () => {
  for (const base of [14e6,50e6,88e6,150e6,300e6,500e6,1e9]) {
    assert.equal(incomeTaxOn(base+1),incomeTaxOn(base));
  }
  const book = createBook("2026-12-01");
  const sale: Entry = { id:"s",docIds:[],date:"2026-10-01",merchant:"합성",direction:"sale",evidence:"invoice",
    account:"sales",use:"business",reason:"",supply:0,vat:0,total:0 };
  book.entries = [sale];
  book.answers.yellowUmbrella = 6e6;
  book.answers.retirementPension = 9e6;
  const result = (value:number) => {
    sale.total = sale.supply = value;
    return calculateIncome(book);
  };
  // 조세특례제한법 제86조의3 제1항, 소득세법 제59조의3 제1항.
  for (const [at, change] of [[40e6,1e6],[60e6,1e6],[100e6,2e6]] as const) {
    assert.equal(result(at).deductions.yellowUmbrella - result(at+1).deductions.yellowUmbrella, change);
  }
  assert.equal(result(45e6).credits.pensionAccount - result(45e6+1).credits.pensionAccount,270000);
  const p = createPersonalBook("2026-12-01");
  p.answers.noHouse = true;
  spend(p,"retirementPension",9e6);
  spend(p,"housingSavings",3e6);
  spend(p,"usage",50e6);
  spend(p,"rent",1e6);
  const wage = (gross:number) => { p.answers.gross = gross; return calculatePersonal(p); };
  // 소득세법 제59조의3, 조특법 제87조 제2항·제126조의2·제95조의2.
  assert.equal(wage(55e6).pensionRate,0.15);
  assert.equal(wage(55e6+1).pensionRate,0.12);
  assert.equal(wage(70e6).deductions.housing,1200000);
  assert.equal(wage(70e6+1).deductions.housing,0);
  assert.equal(wage(70e6).card.limit - wage(70e6+1).card.limit,500000);
  assert.equal(wage(80e6).credits.rent,150000);
  assert.equal(wage(80e6+1).credits.rent,0);
  // 소득세법 시행령 제143조 제4항·제208조 제5항 제2호 다목. 경비율이 빠진 추정에는 검토 사유가 필요하다.
  p.pays.push({ id: "p", docIds: [], kind: "freelance", date: "2026-07-01", payer: "합성", gross: 74999999,
    tax: 0, pension: 0, health: 0, employment: 0 });
  assert(calculatePersonal(p).simpleOk);
  p.pays[0]!.gross++;
  assert(!calculatePersonal(p).simpleOk && calculatePersonal(p).reviewReasons.some(s => s.includes("단순경비율")));
});

it("고정 씨앗 원본 500쌍 · 중복과 보완 자료의 업로드 순서", () => {
  const next = random();
  for (let i=0; i<500; i++) {
    const base = company(next,2026);
    const card = base.entries[5]!;
    card.evidence = "card";
    const missing = { ...card, id: "copy", docIds: ["copy"], vatMissing: true, vat: 0, supply: card.total };
    const business = (reverse:boolean) => {
      const book = createBook("2026-11-01");
      const files = [base.entries, [missing]];
      for (const rows of structuredClone(reverse ? files.reverse() : files)) addEntries(book,rows);
      assert.equal(book.entries.length,base.entries.length);
      return companyTax(book);
    };
    assert.deepEqual(business(false),business(true),"카드 "+i);
    const gross = 20e6+next(80e6);
    const pay = { payer:"합성", gross, tax:next(1e6), pension:0, health:0, employment:0 };
    const detail = { ...pay, pension:next(1e6), settledTax:next(1e6) };
    const personal = (reverse:boolean) => {
      const book = createPersonalBook("2026-11-01");
      const docs = [pay,detail];
      for (const [index, info] of (reverse ? docs.reverse() : docs).entries()) {
        ingestPersonal(book,{ type:"wage_statement", date:"2026-11-01", merchant:"합성", evidence:"etc",
          supply:0, vat:0, total:0, hint:"", pay:info },String(index),"2026-11-01");
      }
      return calculatePersonal(book);
    };
    assert.deepEqual(personal(false),personal(true),"급여 "+i);
  }
});
