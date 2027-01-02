import { expect, it, vi } from "vitest";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { PDFFont, PDFPage } from "pdf-lib";
import { renderForm, renderAllForms } from "../../../../services/api/src/forms-pdf";
import type { Workspace } from "../../../../services/api/src/store";
import { addManual, settleManual, businessForms, createBook, createPersonalBook, personalForms, type Entry, type FormId } from "../index";

const date = "2026-09-21";
const fresh = (): Workspace => ({ version: 2, mode: "business", business: createBook(date), personal: createPersonalBook(date) });
function entry(i: number, patch: Partial<Entry> = {}): Entry {
  const vat = 10_000 - i;
  return { id: String(i), docIds: [], date, direction: "purchase", merchant: `합성${i}`, merchantNo: `000-00-${String(i).padStart(5, "0")}`,
    evidence: "tax_invoice", electronic: false, account: "goods", use: "business", reason: "", supply: vat * 10, vat, total: vat * 11, ...patch };
}

// 저장된 PDF의 마지막 글꼴(서식 위에 쓴 값)만 읽고 원본 그림의 좌표로 환산한다.
async function read(id: FormId, state: Workspace) {
  const { bytes } = await renderForm(id, state, "2027-01-20");
  const task = getDocument({ data: bytes, verbosity: 0 });
  try {
    const doc = await task.promise;
    const pages = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const scale = id === "income" ? (n === 1 ? 1.4 : 1.5) : id === "ledger" ? 1.5 : 1.7;
      const text = (await page.getTextContent()).items.filter(t => "str" in t).filter(t => t.str.trim());
      const cells = text.filter(t => t.fontName === text.at(-1)?.fontName).map(t => ({
        value: t.str.replace(/[ ,]/g, ""), left: t.transform[4] * scale, right: (t.transform[4] + t.width) * scale,
        y: (page.view[3]! - t.transform[5] - t.height * 0.35) * scale, size: t.height,
      }));
      const at = (y: number, left = 0, right = 1000) => cells.filter(c => Math.abs(c.y - y) < 4 && c.left >= left && c.right <= right).map(c => c.value).join("");
      pages.push({ cells, at });
    }
    return pages;
  } finally { await task.destroy(); }
}

it("개업일과 12자리 부가세 금액, 긴 이름을 원본 칸 안에 찍는다", async () => {
  const state = fresh();
  Object.assign(state.business.profile, { name: "아주긴합성상호".repeat(4) + "🌼끝", owner: "Example Long English Family Name", openDate: "2026-08-19", industryCode: "123456" });
  state.business.entries.push(entry(1, { direction: "sale", supply: 888_888_888_888, vat: 88_888_888_888 }));
  const [vat] = await read("vat", state);
  expect.soft(vat!.at(181)).toBe("202628191231");
  expect.soft(vat!.at(1227, 372, 449)).toBe("888888888888");
  expect.soft(vat!.cells.every(c => c.size >= 5.99 && c.right < 915)).toBe(true);
  expect(vat!.cells.filter(c => c.left >= 235 && c.right <= 393 && Math.abs(c.y - 206) < 10).map(c => c.value).join("")).toMatch(/^아주긴.*끝$/);
});

it.each([1, 5, 6, 15, 16, 21, 42])("%i건의 매입처·카드 명세와 표지 합계, 연속 번호가 화면과 같다", async count => {
  const state = fresh();
  for (let i = 1; i <= count; i++) state.business.entries.push(entry(i), entry(i, { evidence: "card" }));
  const forms = businessForms(state.business);
  const spy = vi.spyOn(PDFFont.prototype, "getCharacterSet");
  try {
    for (const id of ["purchase-invoices", "card-slips"] as const) {
      const card = id === "card-slips";
      const pages = await read(id, state);
      const [first, rest] = card ? [15, 26] : [5, 15];
      expect(pages).toHaveLength(1 + Math.ceil(Math.max(0, count - first) / rest));
      const lines = forms.find(f => f.id === id)!.lines;
      const total = lines.at(-1)!;
      const cover = pages[0]!.at;
      expect(cover(card ? 493 : 584, card ? 513 : 418, card ? 694 : 668)).toBe(String(total.amount));
      expect(cover(card ? 493 : 584, card ? 694 : 668)).toBe(String(total.tax));
      let sum = 0, tax = 0;
      for (let i = 0; i < count; i++) {
        const back = i >= first;
        const page = pages[back ? 1 + Math.floor((i - first) / rest) : 0]!;
        const y = back ? (card ? 458 : 404) + (i - first) % rest * (card ? 29.95 : 45.4) : (card ? 805 : 1068) + i * (card ? 34.8 : 34.75);
        if (back) expect(page.at(y, 98, 143)).toBe(String(i + 1));
        const middle = card ? (back ? 790 : 783) : (back ? 616 : 626);
        const amount = Number(page.at(y, card ? 610 : 407, middle));
        const vat = Number(page.at(y, middle, card ? 915 : 835));
        expect([amount, vat]).toEqual([entry(i + 1).supply, entry(i + 1).vat]);
        if (!card) expect.soft(lines[i]).toMatchObject({ no: String(i + 1), amount, tax: vat });
        sum += amount;
        tax += vat;
      }
      expect([sum, tax]).toEqual([total.amount, total.tax]);
    }
    expect(spy).toHaveBeenCalledTimes(2);
  } finally { spy.mockRestore(); }
}, 15000);

it("일반과세·단순경비율 대상이 아니거나 다른 장부이면 PDF를 만들지 않는다", async () => {
  const state = fresh();
  for (const taxpayer of ["simplified", "exempt"] as const) {
    state.business.profile.taxpayer = taxpayer;
    await expect(renderForm("vat", state)).rejects.toMatchObject({ statusCode: 400 });
  }
  await expect(renderForm("deduction", state)).rejects.toMatchObject({ statusCode: 400 });
  state.mode = "personal";
  state.personal.answers.job = "freelancer";
  state.personal.answers.bigFreelance = true;
  await expect(renderForm("income-simple", state)).rejects.toMatchObject({ statusCode: 400 });
  await expect(renderForm("income", state)).rejects.toMatchObject({ statusCode: 400 });
});

it.each([0, 100_000_000, 100_000])("매출 %i원: 부가세·매출처·간편장부·소득세 서식 줄을 화면과 대조한다", async supply => {
  const state = fresh();
  state.business.period.half = 1;
  state.business.entries.push(entry(1, { direction: "sale", date: "2026-03-10", supply, vat: supply / 10, total: supply * 1.1 }));
  if (supply) state.business.entries.push(entry(2, { date: "2026-04-10", supply: 200000, vat: 20000, total: 220000 }));
  for (const form of businessForms(state.business)) {
    if (form.id === "purchase-invoices") continue;
    const [one, two] = await read(form.id, state);
    const line = (no: string) => form.lines.find(l => l.no === no);
    if (form.id === "vat") {
      expect(one!.at(181)).toBe("2026111630");
      for (const [no, y] of [[9, 519], [16, 659], [18, 699], [30, 962]] as const) {
        expect.soft(one!.at(y, 695)).toBe(String(line(String(no))?.tax));
      }
    } else if (form.id === "sales-invoices") {
      expect(Number(one!.at(598, 423, 673))).toBe(form.result!.amount);
    } else if (form.id === "ledger") {
      expect.soft(two!.at(495)).toBe(String(line("13")?.amount));
      expect.soft(two!.at(1151)).toBe(String(line("41")?.amount));
      expect.soft(one!.at(851)).toBe(String(line("22")?.amount));
    } else if (form.id === "income") {
      for (const [no, y] of [[19, 440], [23, 529], [37, 855]] as const) expect(one!.at(y)).toBe(String(line(String(no))?.amount));
    }
  }
});

it("공제신고서의 연금·보험료와 합산 신고서의 감면·공제·환급을 화면과 대조한다", async () => {
  const state = fresh();
  state.mode = "personal";
  const p = state.personal;
  p.answers.smallCompany = "youth";
  const pay = { id: "w", docIds: [], date, payer: "합성", gross: 68000000, tax: 8000000, pension: 1350000, health: 650000, employment: 55000 };
  p.pays.push({ ...pay, kind: "yearly" });
  const deduction = personalForms(p)[0]!;
  const [, second] = await read(deduction.id, state);
  for (const [label, y] of [["국민연금", 257], ["건강·고용보험", 375]] as const) {
    const value = deduction.lines.find(l => l.label === label)!.amount;
    expect.soft(second!.at(y, 636, 744)).toBe(String(value));
    expect.soft(second!.at(y, 842)).toBe(String(value));
  }
  p.pays.push({ ...pay, id: "f", kind: "freelance", gross: 4000000, tax: 120000 });
  const simple = personalForms(p)[0]!;
  const [one, two, three] = await read(simple.id, state);
  expect.soft(three!.at(559, 724)).toBe("");
  expect.soft(three!.at(581, 724)).toBe("2000000"); // 제30조 청년 감면 연간 한도
  for (const [no, page, y] of [[13, one, 311], [35, one, 817], [36, one, 833], [48, one, 1322], [60, two, 747], [63, two, 841], [101, three, 581]] as const) {
    expect.soft(page!.at(y, 724), `${no}번`).toBe(String(simple.lines.find(l => l.no === String(no))?.amount));
  }
});

it("제40호(4) 두 회사 근로만 있으면 비사업자이고 (41)은 기부금 지출이 아닌 공제대상액", async () => {
  const state = fresh();
  state.mode = "personal";
  const p = state.personal;
  for (const payer of ["가상갑", "가상을"]) p.pays.push({ id: payer, payer, date, kind: "yearly", gross: 50_000_000,
    settledTax: 2_000_000, tax: 3_000_000, docIds: [], pension: 0, health: 0, employment: 0 });
  p.items.push({ id: "d", category: "donation", docIds: [], date, amount: 30_000_000, name: "합성", source: "manual", pay: null, reason: "" });
  const spy = vi.spyOn(PDFPage.prototype, "drawEllipse");
  try {
    const [one, two] = await read("income-simple", state);
    // (1억 - 1,475만) × 30% = 25,575,000. 150만원 + 15,575,000 × 30%.
    expect.soft(one!.at(1045, 627, 724)).toBe("25575000");
    expect.soft(one!.at(1045, 724)).toBe("6172500");
    expect.soft(two!.at(747, 724)).toBe("4000000");
    expect(spy.mock.calls.slice(0, 2).map(([o]) => Math.round((841 - o!.y!) * 1.7))).toEqual([210, 210]);
  } finally { spy.mockRestore(); }
});

it("제37호의 국민연금 납입액과 실제 공제액을 구분한다", async () => {
  const state = fresh();
  state.mode = "personal";
  state.personal.answers.gross = 6_000_000;
  state.personal.items.push({ id: "p", category: "publicPension", docIds: [], date, amount: 700_000, name: "합성", source: "manual", pay: null, reason: "" });
  const [, second] = await read("deduction", state);
  expect(second!.at(257, 636, 744)).toBe("700000");
  expect(second!.at(257, 842)).toBe("600000");
});

it("공제신고서의 붙여 쓴 사업자번호와 12자리 지출, 기부금별 공제를 원본 칸에서 읽을 수 있다", async () => {
  const state = fresh();
  state.mode = "personal";
  const p = state.personal;
  p.answers.gross = 888_888_888_888;
  p.person.companyNo = "0000012345";
  for (const category of ["educationSelf", "political", "hometown", "donation"] as const) {
    p.items.push({ category, date, amount: category === "educationSelf" ? 222_222_222_222 : 300000, source: "manual", pay: null, name: "합성", reason: "", docIds: [], id: category });
  }
  const form = personalForms(p)[0]!;
  const [one, , three] = await read(form.id, state);
  expect.soft(one!.at(231, 790, 880)).toBe("12345");
  expect.soft(three!.at(612, 548, 637)).toBe(String(form.lines.find(l => l.label === "교육비")!.amount));
  for (const [label, ys] of [["정치후원금", [717, 734]], ["고향사랑기부", [752, 778, 802]], ["기부금", [886]]] as const) {
    expect.soft(ys.reduce((n, y) => n + Number(three!.at(y, 877)), 0)).toBe(form.lines.find(l => l.label === label)!.tax);
  }
});

it("면세 계산서 발급·수취액은 부가세 89·90번에만 넣고 보류분을 뺀다", async () => {
  const state = fresh();
  state.business.entries.push(entry(1, { evidence: "invoice", direction: "sale", vat: 0 }), entry(2, { evidence: "invoice", vat: 0 }), entry(3, { evidence: "invoice", check: "보류" }));
  const vat = businessForms(state.business)[0]!;
  const [one, two] = await read("vat", state);
  expect(one!.at(519, 447, 644)).toBe("0");
  for (const [no, y, i] of [["89", 1315, 1], ["90", 1338, 2]] as const) {
    expect.soft(vat.lines.find(l => l.no === no)?.amount).toBe(entry(i).supply);
    expect.soft(two!.at(y, 756)).toBe(String(entry(i).supply));
  }
});

it("제40호(4) 지급처별 급여·결정세액과 4천만원 초과율을 일반율 칸과 별지에서 대조", async () => {
  const state = fresh();
  state.mode = "personal";
  const b = state.personal;
  b.answers.freelanceCode = "940909";
  const pay = { docIds: [], date, pension: 0, health: 0, employment: 0, tax: 100 };
  for (let i=1; i<=7; i++) {
    b.pays.push({ ...pay, id: "w"+i, payer: "회사"+i, kind: "yearly", gross: i*1_000_000, settledTax: i*10 });
    b.pays.push({ ...pay, id: "f"+i, payer: "외주"+i, kind: "freelance", gross: 7_000_000 });
  }
  b.pays.push({ ...pay, id:"m", payer:"월급", kind:"payslip", gross:1_000_000 });
  const pages = await read("income-simple",state);
  expect(pages).toHaveLength(5);
  let wage = 0, cost = 0, freeTax = 0;
  for (let i=0; i<7; i++) {
    const y = 193 + 20*(i%6);
    const at = pages[2 + Math.floor(i/6)]!.at;
    expect(at(y,90,150)).toBe("51"); // 별지 제40호(4) 6쪽 15.가.1) 국내 원천징수 근로소득
    expect(at(y,204,286)).toBe("회사"+(i+1));
    expect(+at(y,406,532)).toBe((i+1)*1_000_000);
    expect(+at(y,740,828)).toBe((i+1)*10);
    wage += +at(y,661,740);
  }
  for (let i=0; i<8; i++) {
    const y = 1156 + 20*(i%6);
    const at = pages[i<6 ? 1 : 4]!.at;
    expect(at(y,507,551)).toBe(i<6 ? "64.1" : "49.7");
    expect(at(y,552,595)).toBe("");
    cost += +at(y,596,665);
    freeTax += +at(y,760,828);
  }
  expect([cost,freeTax,wage]).toEqual([30_113_000,700,18_550_000]);
});

it("같은 지급처 합산과 정확히 4천만원인 경우 초과 행 없음", async () => {
  const state = fresh();
  state.mode = "personal";
  for (const id of ["a","b"]) state.personal.pays.push({id, docIds:[], date, kind:"freelance", payer:"한곳",
    gross:20_000_000, tax:600_000, pension:0,health:0,employment:0});
  const [,page] = await read("income-simple",state);
  expect(page!.at(1156,437,506)).toBe("40000000");
  expect(page!.at(1176)).toBe("");
});

it("장부를 고르기 전에는 묶음 신고서를 만들지 않는다", async () => {
  expect(await renderAllForms({...fresh(),mode:null})).toBeNull();
});

it("수기 매출의 4번·총수입과 묶음 PDF 전 페이지를 개별 서식 순서대로 대조", async () => {
  const state = fresh();
  const book = state.business;
  addManual(book,{ date, direction:"sale", total:110000, merchant:"", evidence:"etc" });
  const [vat] = await read("vat",state);
  expect(vat!.at(408,460,645)).toBe("100000");
  expect(vat!.at(408,700)).toBe("10000");
  const [,income] = await read("income",state);
  expect(income!.at(395,280,421)).toBe("100000");
  const text = async (bytes: Uint8Array) => {
    const task = getDocument({data:bytes,verbosity:0});
    try {
      const pdf = await task.promise;
      const pages = [];
      for (let i=1; i<=pdf.numPages; i++) {
        const p = await pdf.getPage(i);
        pages.push((await p.getTextContent()).items.map(t=>"str" in t ? t.str : "").join(""));
      }
      return pages;
    } finally { await task.destroy(); }
  };
  for (const mode of ["business","personal"] as const) {
    state.mode = mode;
    const all = await renderAllForms(state);
    const expected = [];
    for (const f of mode==="business" ? businessForms(book) : personalForms(state.personal)) {
      expected.push(...await text((await renderForm(f.id,state)).bytes));
    }
    expect(await text(all!.bytes)).toEqual(expected);
  }
  book.profile.taxpayer = "exempt";
  settleManual(book);
  state.mode = "business";
  expect(businessForms(book).some(f=>f.id==="vat")).toBe(false);
  expect((await read("income",state))[1]!.at(395,280,421)).toBe("110000");
},15000);

it("제44호 본문과 3쪽 업종 명세에 두 반기가 한 번씩 들어간다", async () => {
  const state = fresh(), b = state.business;
  Object.assign(b.profile, { taxpayer: "simplified", bizType: "소매업", openDate: "2026-01-07", industryCode: "525101" });
  b.entries.push(entry(1, { date: "2026-02-01", direction: "sale", evidence: "card", total: 33_000_000, supply: 30_000_000, vat: 3_000_000 }),
    entry(2, { direction: "sale", evidence: "etc", total: 22_000_000, supply: 20_000_000, vat: 2_000_000 }),
    entry(3, { total: 11_000_000, supply: 10_000_000, vat: 1_000_000 }));
  const [one, three] = await read("vat-simple", state);
  expect(one!.at(196)).toBe("2026171231");
  expect(one!.at(379)).toBe("55000000825000");
  expect(one!.at(603)).toBe("1100000055000");
  expect(one!.at(836)).toBe("336000");
  expect(three!.at(297)).toBe("33000000");
  expect(three!.at(323)).toBe("22000000");
  expect(three!.at(350)).toBe("55000000");
  b.answers.taxpayerChanged = true;
  await expect(renderForm("vat-simple", state)).rejects.toMatchObject({ statusCode: 400 });
});

it("제19호 결제수단과 제29호 매출·매입 갑을 연속번호 및 합계", async () => {
  const state = fresh(), b = state.business;
  b.profile.taxpayer = "exempt";
  for (let i = 1; i <= 19; i++) for (const direction of ["purchase", "sale"] as const)
    b.entries.push(entry(i, { direction, evidence: "invoice", supply: 100_000, vat: 0, total: 100_000 }));
  b.entries.push(entry(20, { direction: "sale", evidence: "card", total: 800_000, date: "2026-03-05" }));
  const [status] = await read("exempt-status", state);
  expect(status!.at(518, 690, 802)).toBe("2700000");
  expect(status!.at(650, 301, 381)).toBe("1900000");
  expect(status!.at(650, 462, 604)).toBe("800000");
  expect(status!.at(799, 343, 424)).toBe("1900000");
  for (const sale of [true, false]) {
    const pages = await read(sale ? "exempt-sales" : "exempt-purchases", state);
    expect(pages).toHaveLength(3);
    expect(pages[0]!.at(sale ? 555 : 637, sale ? 466 : 447)).toBe("1900000");
    expect(pages[2]!.at(sale ? 352 : 397, 110, 172)).toBe("19");
  }
});

it("내려받는 신고서 이름은 연간·반기를 구분한다", async () => {
  const state = fresh();
  const show = async (id: FormId) => (await renderForm(id, state)).name;
  expect(await show("vat")).toMatch(/^2026년 2기 /);
  Object.assign(state.business.profile, { taxpayer:"simplified", bizType:"소매업", openDate:"2025-01-01" });
  expect.soft(await show("vat-simple")).toMatch(/^2026년 간이/);
  state.business.profile.taxpayer = "exempt";
  expect(await show("exempt-status")).toMatch(/^2026년 사업장/);
});

// 소득세법 시행규칙 별지 제19호(2023.3.20. 개정) 작성방법 4.나
// https://www.law.go.kr/LSW/flDownload.do?flSeq=164462337
it("사업장현황신고서 수취액은 1월 11일과 12일 전송분을 구분한다",async()=>{
  const state=fresh();
  state.business.profile.taxpayer="exempt";
  for(const evidence of ["invoice","tax_invoice"] as const){
    for(const [i,sentOn] of ["2027-01-11","2027-01-12"].entries()){
      const supply=(i+1)*10000,vat=evidence==="invoice"?0:supply/10;
      state.business.entries.push(entry(state.business.entries.length,{evidence,electronic:true,sentOn,supply,vat,total:supply+vat}));
    }
  }
  const [page]=await read("exempt-status",state);
  expect([page!.at(799,260,340),page!.at(799,341,420),page!.at(799,505,578),page!.at(799,580,670)])
    .toEqual(["10000","20000","11000","22000"]);
});

it.each(["vat","vat-simple"] as const)("%s 세입자가 바뀌면 각 보증금 이자를 수입금액 제외 칸에 모은다",async id=>{
  const state=fresh(),b=state.business,simple=id==="vat-simple";
  Object.assign(b.profile,{taxpayer:simple?"simplified":"general",industryCode:"701201",bizType:"부동산업",bizItem:"상가 임대"});
  b.tenants=["2026-07-01","2026-10-01"].map((from,i)=>({id:String(i),name:"합성",no:"",unit:"101",floor:"1",area:"30",
    deposit:3650000*(1+i),rent:0,from,to:i?"2026-12-31":"2026-09-30"}));
  b.entries.push(entry(1,{direction:"sale",account:"sales",supply:1000000,vat:100000,total:1100000}));
  const [p]=await read(id,state);
  const rent=simple?1100000:1000000,interest=310*92*3;
  const cells=(simple?[903,936,953]:[1227,1294,1314]).map(y=>Number(p!.at(y,simple?765:372,simple?912:449)));
  expect(cells).toEqual([rent,interest,rent+interest]);
});

it("매출처 합계표에 16자리 합계와 이어지는 쪽의 음수 부호를 금액 칸 안에 보존한다",async()=>{
  const state=fresh();
  const amounts:number[]=Array.from({length:22},(_,i)=>i===21?-123456789010:50000000000000);
  amounts.forEach((supply,i)=>state.business.entries.push(entry(i,{direction:"sale",merchant:"㈜가&나(합성)☆"+i,
    account:"sales",supply,vat:supply/10,total:supply+supply/10})));
  const pages=await read("sales-invoices",state);
  const rows=amounts.map((_,i)=>i<5?pages[0]!.at(1060+i*34.75,423,631):
    pages[1+Math.floor((i-5)/15)]!.at(404+(i-5)%15*45.4,413,621));
  expect(rows.map(Number).sort()).toEqual([...amounts].sort());
  expect(pages[0]!.at(598,423,674)).toBe(String(amounts.reduce((a,b)=>a+b)));
});
