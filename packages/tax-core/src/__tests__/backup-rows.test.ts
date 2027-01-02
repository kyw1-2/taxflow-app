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

it.each(["entries", "items", "pays", "tenants"])("한 줄을 지울 때 여러 줄이 사라지는 중복 번호를 복원하지 않는다 (%s)", async list => {
  const state = books();
  const { business, personal } = state;
  if (list === "tenants") {
    const tenant = { id: "unit", name: "", no: "", floor: "", unit: "", area: "", deposit: null, rent: null };
    business.tenants = [tenant, { ...tenant, name: "다른 임차인" }];
  } else if (list === "entries") business.entries[1]!.id = business.entries[0]!.id;
  else if (list === "items") personal.items[1]!.id = personal.items[0]!.id;
  else personal.pays.push({ ...personal.pays[0]!, payer: "다른 회사" });
  await expect(restore(state)).rejects.toBeInstanceOf(ArchiveError);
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
