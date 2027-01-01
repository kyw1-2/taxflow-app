import { expect, test } from "vitest";
import { ACCOUNTS, josa } from "../index";

test("조사는 낱말의 끝소리를 따른다", () => {
  const to = (word: string) => word + josa(word, "으로");
  expect(["소모품", "보험료", "매출", "장비·비품(100만원 초과)", "네", "없음", "3", "8", "2"].map(to))
    .toEqual(["소모품으로", "보험료로", "매출로", "장비·비품(100만원 초과)으로", "네로", "없음으로", "3으로", "8로", "2로"]);
  expect(["건강보험료", "국민연금 납부액", "전자세금계산서"].map(word => word + josa(word, "이가") + josa(word, "은는") + josa(word, "을를")))
    .toEqual(["건강보험료가는를", "국민연금 납부액이은을", "전자세금계산서가는를"]);
  expect(to("")).toBe("로");
  expect(Object.values(ACCOUNTS).map(({ label }) => to(label)).filter(text => /(품|육|반|입|통|금|증)로$/.test(text))).toEqual([]);
});
