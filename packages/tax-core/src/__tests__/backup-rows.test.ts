import { expect, it } from "vitest";
import JSZip from "jszip";
import { createDemoBook, createDemoPersonal } from "../index";
import { readBackup } from "../../../../services/api/src/transfer";
import { ArchiveError } from "../../../../services/api/src/archive";

const books = () => ({
  version: 2, mode: "business",
  business: createDemoBook("2026-12-31"),
  personal: createDemoPersonal("2026-12-31"),
});
async function restore(state: ReturnType<typeof books>) {
  const zip = new JSZip();
  zip.file("workspace.json", JSON.stringify(state));
  return readBackup(await zip.generateAsync({ type: "nodebuffer" }), 1024 * 1024);
}

it.each(["entries", "items", "pays", "tenants"])("번호가 겹친 줄도 버리지 않고 서로 다른 번호로 복원한다 (%s)", async list => {
  const state = books();
  const { business, personal } = state;
  if (list === "tenants") {
    const tenant = { id: "unit", name: "", no: "", floor: "", unit: "", area: "", deposit: null, rent: null };
    business.tenants = [tenant, { ...tenant, name: "다른 임차인" }];
  } else if (list === "entries") business.entries[1]!.id = business.entries[0]!.id;
  else if (list === "items") personal.items[1]!.id = personal.items[0]!.id;
  else personal.pays.push({ ...personal.pays[0]!, payer: "다른 회사" });
  const { books: restored } = await restore(state);
  const rows = ({ entries: restored.business?.entries, tenants: restored.business?.tenants, items: restored.personal?.items, pays: restored.personal?.pays } as Record<string, { id: string }[] | undefined>)[list]!;
  expect(rows).toHaveLength(list === "tenants" ? 2 : list === "entries" ? business.entries.length : list === "items" ? personal.items.length : personal.pays.length);
  expect(new Set(rows.map(row => row.id)).size).toBe(rows.length);
});

it("서로 다른 목록은 행 번호가 같아도 복원한다", async () => {
  const state = books();
  state.personal.items[0]!.id = state.business.entries[0]!.id;
  expect((await restore(state)).books.personal?.items).toHaveLength(state.personal.items.length);
});

it.each(["business", "personal"])("복원 순서에 상관없이 다른 장부의 원본을 가리키는 행을 거절한다 (%s)", async mode => {
  const state = books();
  const { business, personal } = state;
  if (mode === "business") business.entries[0]!.docIds = [personal.docs[0]!.id];
  else personal.pays[0]!.docIds = [business.docs[0]!.id];
  await expect(restore(state)).rejects.toBeInstanceOf(ArchiveError);
});
