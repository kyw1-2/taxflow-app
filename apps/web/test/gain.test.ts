import { expect, it } from "vitest";
import { type Entry, type Pay, createBook, createDemoPersonal, createPersonalBook } from "@taxflow/tax-core";
import type { Box } from "../src/lib/box";
import { addGain, gainOf } from "../src/lib/gain";

const today = "2026-02-10";
const box = (mode: "personal" | "business", change: (b: Box) => void = () => {}): Box => {
  const b = { mode, business: createBook(today), personal: createPersonalBook(today), today, hometax: null, shared: false, appVersion: "" } as Box;
  b.personal.year = 2025;
  change(b);
  return b;
};
const pay = (gross: number, tax: number): Pay => {
  const { check: _check, ...row } = createDemoPersonal(today).pays[0]!;
  return { ...row, id: `pay-${gross}`, kind: "yearly", date: "2025-12-31", gross, tax, pension: 0, health: 0, employment: 0 };
};
const donated = (b: Box, amount: number) => {
  const { check: _check, ...row } = createDemoPersonal(today).items[0]!;
  b.personal.items.push({ ...row, id: `gift-${amount}`, category: "donation", date: "2025-06-01", amount });
};
const buy = (total: number, patch: Partial<Entry> = {}): Entry => ({ id: String(total), docIds: ["d"], date: "2026-02-01", merchant: "문구",
  direction: "purchase", evidence: "tax_invoice", supply: Math.round(total / 1.1), vat: total - Math.round(total / 1.1), total, account: "supplies", reason: "", use: "business", ...patch });

it("공제 자료를 올리면 줄어든 결정세액만큼만 센다", () => {
  const before = box("personal", b => b.personal.pays.push(pay(60_000_000, 5_000_000)));
  const after = box("personal", b => { b.personal.pays.push(pay(60_000_000, 5_000_000)); donated(b, 1_000_000); });
  // 특별세액공제 15만원에서 표준세액공제 13만원을 뺀 만큼
  expect(gainOf(before, after)).toBe(20_000);
  expect(gainOf(after, before)).toBe(-20_000);
});

it("소득이나 이미 낸 세금을 새로 안 것은 절세로 세지 않는다", () => {
  const empty = box("personal"), known = box("personal", b => b.personal.pays.push(pay(60_000_000, 5_000_000)));
  const more = box("personal", b => b.personal.pays.push(pay(30_000_000, 5_000_000)));
  const paid = box("personal", b => b.personal.pays.push(pay(60_000_000, 9_000_000)));
  expect([gainOf(empty, known), gainOf(known, more), gainOf(more, known), gainOf(known, paid)]).toEqual([0, 0, 0, 0]);
});

it("이어서 올리다 소득이 바뀌면 앞에서 센 절세액을 버린다", () => {
  const known = box("personal", b => b.personal.pays.push(pay(60_000_000, 5_000_000)));
  const gift = box("personal", b => { b.personal = structuredClone(known.personal); donated(b, 1_000_000); });
  const more = box("personal", b => { b.personal = structuredClone(gift.personal); b.personal.pays.push(pay(30_000_000, 0)); });
  const total = [known, gift, more].reduce((sum, _, i, all) => i ? addGain(sum, all[i - 1]!, all[i]!) : 0, 0);
  expect([addGain(0, known, gift), addGain(addGain(0, box("personal"), known), known, gift), total]).toEqual([20_000, 20_000, 0]);
});

it("예시 자료나 다른 연도와는 견주지 않는다", () => {
  const known = box("personal", b => b.personal.pays.push(pay(60_000_000, 5_000_000)));
  const demo = box("personal", b => { b.personal = structuredClone(known.personal); b.personal.demo = true; });
  const other = box("personal", b => { b.personal = structuredClone(known.personal); b.personal.year = 2024; });
  const after = box("personal", b => { b.personal = structuredClone(known.personal); donated(b, 1_000_000); });
  expect([gainOf(demo, after), gainOf(other, after)]).toEqual([0, 0]);
});

it("일반과세자는 이번 신고의 부가세가 줄어든 만큼이고 간이과세자는 세지 않는다", () => {
  const shop = (taxpayer: "general" | "simplified", ...entries: Entry[]) => box("business", b => {
    b.business.profile.taxpayer = taxpayer;
    b.business.period = { year: 2026, half: 1 };
    b.business.entries = entries;
  });
  const sale = buy(11_000_000, { id: "s", direction: "sale", account: "sales" });
  expect(gainOf(shop("general", sale), shop("general", sale, buy(1_100_000)))).toBe(100_000);
  expect(gainOf(shop("simplified", sale), shop("simplified", sale, buy(1_100_000)))).toBe(0);
});
