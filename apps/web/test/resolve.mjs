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
