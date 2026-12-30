import assert from "node:assert/strict";
import { calculatePersonal, createPersonalBook, ingestPersonal } from "@taxflow/tax-core";

export async function payConflict({page, base, state, seed, api}) {
  state.mode = "personal";
  const b = state.personal = createPersonalBook("2026-12-30");
  const stub = { type:"wage_statement", date:"2026-12-31", hint:"" };
  const pay = {gross:50_000_000,tax:1_500_000,pension:0,health:0,employment:0,payer:"합성직장"};
  for (const settledTax of [0,600_000]) {
    ingestPersonal(b, {...stub, pay:{...pay,settledTax}}, "w"+settledTax,"2026-12-30");
  }
  ingestPersonal(b, {...stub,type:"freelance_statement",pay:{...pay,gross:8_000_000,tax:240_000,payer:"합성거래처"}},"f","2026-12-30");
  assert.ok(b.pays[0].check);
  await seed();
  await page.goto(base+"/files?show=review");
  await page.locator(".rows button").first().click();
  const sheet=page.getByRole("dialog");
  const tax=sheet.locator('[name="settledTax"]');
  assert.equal(await tax.count(),1,"상충하는 결정세액을 확인할 칸");
  assert.equal(await tax.inputValue(),"");
  await tax.fill("600000");
  await sheet.getByRole("button",{name:"원본과 대조했어요"}).click();
  await sheet.waitFor({state:"hidden"});
  const after=(await api("/api/state")).personal;
  assert.equal(after.pays[0].check,undefined);
  assert.equal(calculatePersonal(after).withheld,840_000);
}

export async function invoiceType({page,base,state,seed,api}) {
  const { createBook, exemptStatus, groupInvoices } = await import("@taxflow/tax-core");
  const b=state.business=createBook("2026-11-03");
  b.profile.taxpayer="exempt";
  b.entries.push({id:"i", docIds:[], date:"2026-02-03", merchant:"합성계산서", use:"business", direction:"purchase",
    supply:200_000, vat:0, total:200_000, account:"goods", reason:"", evidence:"invoice"});
  await seed();
  await page.goto(base+"/forms/exempt-status");
  await page.getByRole("link",{name:"거래·증빙 확인"}).first().click();
  await page.getByText("합성계산서",{exact:true}).first().click();
  const sheet=page.getByRole("dialog");
  await sheet.locator("details").last().locator("summary").click();
  const evidence=sheet.getByRole("combobox",{name:/증빙/});
  assert.equal(await evidence.locator('option[value="invoice:paper"]').count(),1);
  const saved=page.waitForResponse(r=>r.url()===base+"/api/entries/i");
  await evidence.selectOption("invoice:paper");
  assert.ok((await saved).ok());
  const after=(await api("/api/state")).business;
  assert.equal(exemptStatus(after).paper,200_000);
  assert.equal(exemptStatus(after).review.length,0);
  assert.equal(groupInvoices(after,"purchase","invoice").paper[0].supply,200_000);
}

export async function partialTable({page, base, state, seed, api}) {
  const { createBook, calculateIncome } = await import("@taxflow/tax-core");
  state.business=createBook("2026-12-30");
  await seed();
  await page.goto(base);
  const upload = text => page.getByTestId("file-input").setInputFiles({name:"홈택스 매출.csv",mimeType:"text/csv",
    buffer:Buffer.from("승인년월,자료구분,매출액계,신용카드 결제,구매전용카드 결제,비과세금액\n2026-09,신용카드 자료,330000,330000,0,0\n"+text)});
  await upload("2026-10,신용카드 자료,,110000,0,0");
  const report=page.locator(".report");
  await report.getByText(/금액이 비어/).waitFor();
  assert.equal(calculateIncome((await api("/api/state")).business).revenue,300_000);
  assert.equal(await report.locator('a[href="/files?show=review"]').count(),0,"확인할 행이 없으면 원본 목록으로");
  await report.locator('a[href="/files?show=docs"]').click();
  await page.locator(".docs").getByText(/금액이 비어/).waitFor();
  const done=page.waitForResponse("**/api/documents");
  await upload("2026-10,신용카드 자료,110000,110000,0,0");
  assert.equal(calculateIncome((await (await done).json()).state.business).revenue,400_000);
}

export async function culturePayment({page,base,state,seed,api}) {
  const b=state.personal=createPersonalBook("2026-12-30");
  state.mode="personal";
  b.answers.gross=80_000_000;
  b.items=[
    {id:"c",docIds:[],source:"hometax",date:"2026-12-31",amount:1_000_000,pay:"card",category:"culture",reason:"",name:"합성문화비"},
    {id:"u",docIds:[],source:"hometax",date:"2026-12-31",amount:20_000_000,pay:"card",category:"usage",reason:"",name:"합성일반"}
  ];
  const before=calculatePersonal(b);
  assert.match(before.reviewReasons.join(),/문화체육 합계/);
  await seed();
  await page.goto(base+"/files");
  await page.getByText("합성문화비",{exact:true}).click();
  const response=page.waitForResponse("**/api/items/c");
  await page.getByRole("button",{name:"체크카드",exact:true}).click();
  await response;
  const after=calculatePersonal((await api("/api/state")).personal);
  assert.ok(after.refund>before.refund);
  assert.doesNotMatch(after.reviewReasons.join(),/문화체육 합계/);
}

export async function entryRoutes({page,base,state,seed,api}) {
  const { createBook, calculateVat }=await import("@taxflow/tax-core");
  const b=state.business=createBook("2026-12-30");
  const row={id:"s",docIds:["d"],date:"2026-09-02",merchant:"합성판매",use:"business",direction:"sale",supply:100_000,vat:10_000,total:110_000,account:"sales",reason:"",evidence:"card"};
  b.entries=[row,{...row,id:"v",direction:"purchase",merchant:"합성정비",account:"vehicle"}];
  await seed();
  await page.goto(base+"/files");
  const sheet=page.getByRole("dialog");
  const open=page.getByRole("button",{name:/거래 직접 적기/});
  await open.first().click();
  await sheet.locator('[name="total"]').fill("110000");
  await sheet.locator('[name="date"]').fill(row.date);
  await sheet.getByRole("button",{name:"저장",exact:true}).click();
  await sheet.getByText(/올린 매출과/).waitFor();
  const review=sheet.locator('a[href="/files?show=review"]');
  assert.equal(await review.count(),1,"중복 안내에서 확인할 거래로 이동");
  await review.click();
  await page.locator(".rows button").first().click();
  const done=page.waitForResponse("**/api/entries/*");
  await sheet.getByRole("button",{name:/따로 판 돈/}).click();
  await done;
  const before=(await api("/api/state")).business;
  assert.equal(calculateVat(before).outputVat,20_000);
  await page.goto(base+"/files");
  await page.getByText("합성정비",{exact:true}).first().click();
  const vehicle=sheet.locator('a[href="/settings#vehicle"]');
  assert.equal(await vehicle.count(),1,"차량 안내에서 차종 선택으로 이동");
  await vehicle.click();
  const saved=page.waitForResponse("**/api/answers");
  await page.locator("#vehicle select").selectOption("deductible");
  await saved;
  assert.equal(calculateVat((await api("/api/state")).business).inputVat,10_000);
}

export async function refundRoute({page,base,state,seed,api}) {
  state.mode="personal";
  const b=state.personal=createPersonalBook("2026-12-30");
  b.answers.gross=50_000_000;
  await seed();
  await page.goto(base+"/files");
  const file=(name,date,amount)=>({name:name+".csv",mimeType:"text/csv",buffer:Buffer.from("카드이용내역\n이용일,가맹점,이용금액,승인번호\n"+date+",합성상점,"+amount+",123456")});
  await page.getByTestId("file-input").setInputFiles(file("취소","2026-09-02",-11000));
  await page.getByRole("link",{name:"원본 확인하기"}).click();
  await page.locator(".rows button").first().click();
  const sheet=page.getByRole("dialog");
  const upload=sheet.getByRole("button",{name:"원승인 내역 올리기"});
  assert.equal(await upload.count(),1,"음수 확인 대신 원승인 파일 받기");
  const opening=page.waitForEvent("filechooser");
  await upload.click();
  const response=page.waitForResponse("**/api/documents");
  await (await opening).setFiles(file("승인","2026-09-01",11000));
  await response;
  const after=(await api("/api/state")).personal;
  assert.equal(after.items.length,2);
  assert.ok(after.items.every(i=>!i.check));
  assert.equal(calculatePersonal(after).card.total,0);
}

export async function sportsDate({page,base,state,seed,api}) {
  state.mode="personal";
  const b=state.personal=createPersonalBook("2025-12-30");
  b.answers.gross=50_000_000;
  b.items=[{id:"sport",docIds:[],source:"receipt",date:"2025-05-03",amount:100_000,pay:"card",category:"culture",sportsCandidate:true,reason:"",name:"합성수영장"}];
  assert.equal(calculatePersonal(b).card.total,0);
  await seed();
  await page.goto(base+"/files");
  await page.getByText(/합성수영장/).first().click();
  const sheet=page.getByRole("dialog");
  assert.equal(await sheet.getByText(/간소화 자료에 없어요/).count(),0,"날짜상 빠진 건에 중복 해제 버튼을 보이지 않는다");
  const saved=page.waitForResponse("**/api/items/sport");
  await sheet.getByRole("combobox").selectOption("usage");
  await saved;
  assert.equal(calculatePersonal((await api("/api/state")).personal).card.total,100_000);
}

export async function legacyDirection({page,base,state,seed,api}) {
  const { createBook, calculateIncome }=await import("@taxflow/tax-core");
  const b=state.business=createBook("2026-12-30");
  const row={id:"s",docIds:["d"],edited:true,date:"2026-09-02",merchant:"합성거래처",use:"business",direction:"purchase",supply:100_000,vat:10_000,total:110_000,account:"goods",reason:"",evidence:"card"};
  b.entries=[row,{...row,id:"o",docIds:["other"],merchant:"다른 자료"}];
  b.docs=[{id:"d",name:"예전 표",type:"table",status:"done",unsure:true,fields:[],message:"방향 확인",size:0,entryCount:1,duplicateCount:0,ext:"csv",sha256:"",uploadedAt:""}];
  await seed();
  await page.goto(base+"/files?show=docs");
  const unsure=page.locator(".unsure");
  await unsure.waitFor();
  assert.equal(await unsure.getByRole("button",{name:"판 돈",exact:true}).count(),0,"수정된 자료에 실패하는 일괄 변경을 제안하지 않는다");
  await unsure.getByRole("link",{name:"이 파일의 거래 확인"}).click();
  assert.equal(await page.locator(".rows button").count(),1);
  await page.getByText("합성거래처",{exact:true}).click();
  const sheet=page.getByRole("dialog");
  await sheet.getByText("읽은 값 고치기").click();
  const saved=page.waitForResponse("**/api/entries/s");
  await sheet.getByRole("button",{name:"판 돈",exact:true}).click();
  await saved;
  assert.equal(calculateIncome((await api("/api/state")).business).revenue,100_000);
}
