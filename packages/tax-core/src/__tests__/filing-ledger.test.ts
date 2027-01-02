import { expect, it } from "vitest";
import { addEntries, createBook, entriesFromTable, needsCheck, patchEntry, reconcileLedger, removeDoc, type TableRow } from "../index";

const date = "2026-11-17";
function cards() {
  const b = createBook(date);
  const put = (id: string, total: number, patch: Partial<TableRow> = {}) => {
    const vat = total / 11;
    const rows = entriesFromTable(b, [{date, total, supply:total-vat, vat, direction:"purchase", merchant:"합성문구",
      hint:"", evidence:"card", approvalNo:"00871234", cardNo:"****-1234", ...patch}], id);
    addEntries(b,rows);
    return rows[0]!;
  };
  return {b,put};
}

it("같은 카드 승인에 서로 다른 양수 금액이 오면 한 번만 계산하고 확인이나 삭제를 반영한다",()=>{
  const {b,put}=cards();
  const first=put("a",11000), second=put("b",22000,{approvalNo:"871234"});
  expect(b.entries.filter(needsCheck)).toEqual([second]);
  expect(b.entries.filter(e=>!e.check)).toEqual([first]);
  removeDoc(b,"a");
  expect(second.check).toBeUndefined();
  const third=put("c",33000);
  patchEntry(b,third.id,{confirm:true});
  reconcileLedger(b);
  expect(b.entries.filter(needsCheck)).toEqual([]);
});

it("다른 승인·다른 카드·같은 표의 분할 결제와 부분 취소를 보류하지 않는다",()=>{
  const {b,put}=cards();
  put("a",11000); put("a",22000); put("b",33000,{approvalNo:"871235"});
  put("c",44000,{cardNo:"****-5678"}); put("d",-5500,{partialRefund:true});
  expect(b.entries.filter(needsCheck)).toEqual([]);
});

it("명세 줄 용도는 거래처 답보다 우선하고 직접 수정은 명세보다 우선한다",()=>{
  const {b,put}=cards();
  const first=put("a",11000), privateRow=put("b",22000,{approvalNo:"871235",cardPurpose:"personal"});
  expect(patchEntry(b,first.id,{use:"business"})?.also).toBe(0);
  expect(privateRow.use).toBe("personal");
  patchEntry(b,first.id,{use:"personal"});
  const work=put("c",33000,{approvalNo:"871236",cardPurpose:"business"});
  expect(work.use).toBe("business");
  patchEntry(b,privateRow.id,{use:"business"});
  patchEntry(b,first.id,{use:"personal"});
  expect(privateRow.use).toBe("business");
});

it("합친 원본 중 용도가 적힌 표를 우선하고 지우면 남은 원본을 쓴다",()=>{
  const {b,put}=cards();
  const row=put("a",11000);
  const previous=row.use;
  put("b",11000,{cardPurpose:"personal"});
  expect(row.use).toBe("personal");
  removeDoc(b,"b");
  expect(b.entries[0]!.use).toBe(previous);
});
