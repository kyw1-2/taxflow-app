import { expect, it } from "vitest";
import { businessForms, createBook } from "../index";

it("온전한 반기는 월, 개업·폐업으로 잘린 반기는 날짜로 표시한다",()=>{
  const b=createBook("2026-11-17");
  const note=()=>businessForms(b).find(f=>f.id==="vat")!.notes[0];
  expect(note()).toContain("(7~12월)");
  b.profile.openDate="2026-07-02";
  expect(note()).toContain("(2026-07-02~2026-12-31)");
  b.profile.openDate="2026-01-01";
  b.period.half=1;
  expect(note()).toContain("(1~6월)");
  b.profile.closeDate="2026-06-28";
  expect(note()).toContain("(2026-01-01~2026-06-28)");
});
