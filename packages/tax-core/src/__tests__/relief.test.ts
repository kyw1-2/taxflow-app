import { expect, it } from "vitest";
import { type Book, buildSavings, businessForms, calculateIncome, createBook, lateIncome } from "../index";
import { regionOf, smallOffer, startupOffer } from "../relief";

function shop(patch: Partial<Book["profile"]> = {}, sales = 200_000_000): Book {
  const book = createBook("2026-12-31");
  Object.assign(book.profile, { taxpayer: "general", bizType: "음식점업", bizItem: "한식", openDate: "2024-03-02", birth: "1970-01-01", address: "대전광역시 유성구 예시로 12", ...patch });
  for (const [id, direction, supply] of [["s", "sale", sales], ["p", "purchase", sales / 2]] as const)
    book.entries.push({ id, docIds: [], date: "2026-08-01", merchant: "합성", direction, evidence: "tax_invoice", account: direction === "sale" ? "sales" : "goods", use: "business", reason: "", supply, vat: supply / 10, total: supply * 1.1 });
  return book;
}
const young = { birth: "1995-05-05" };
const taxOf = (book: Book, relief?: "startup" | "small") => { book.answers.relief = relief ?? null; return calculateIncome(book, 2026); };

it("과밀억제권역은 별표 1을 따른다", () => {
  for (const at of ["서울특별시 마포구", "경기도 수원시 팔달구", "경기 성남시 분당구", "(13529) 경기도 성남시 분당구", "대한민국 서울특별시 마포구"]) expect(regionOf(at)).toEqual({ region: "crowded", sure: true });
  for (const at of ["인천광역시 연수구", "경기도 남양주시", "경기 시흥시"]) expect(regionOf(at)).toEqual({ region: "crowded", sure: false });
  for (const at of ["경기도 화성시", "경기도 용인시 수지구", "경기 김포시", "인천광역시 강화군"]) expect(regionOf(at).region).toBe("metro");
  expect(regionOf("부산광역시 해운대구").region).toBe("local");
});

it("도로명·상호가 아닌 시군과 남양주 법정동으로 감면 권역을 가린다", () => {
  expect.soft(regionOf("대전광역시 중구 예시로 1 서울빌딩")).toEqual({ region: "local", sure: true });
  expect.soft(regionOf("경기 남양주시 호평동")).toEqual({ region: "crowded", sure: true });
  expect.soft(regionOf("경기도 남양주시 와부읍")).toEqual({ region: "metro", sure: true });
  expect.soft(regionOf("용인시 수지구")).toEqual({ region: "metro", sure: true });
  const maker = shop({ bizType: "제조업", bizItem: "가구" }).profile;
  expect.soft(smallOffer({ ...maker, address: "수원시 팔달구" }, 2026)?.rate).toBe(0.2);
  expect.soft(smallOffer({ ...maker, address: "대전광역시 예시로 1 서울빌딩" }, 2026)?.rate).toBe(0.3);
});

it("창업감면 비율은 창업한 해, 지역, 나이로 갈린다 (조특법 제6조①1)", () => {
  const rate = (openDate: string, address: string, birth = "1970-01-01", revenue = 200_000_000) => startupOffer({ ...shop().profile, openDate, address, birth }, 2026, revenue)?.rate ?? 0;
  const [seoul, hwaseong, gapyeong, busan] = ["서울특별시 중구", "경기도 화성시", "경기도 가평군", "부산광역시 중구"] as const;
  const row = (open: string, birth?: string, revenue?: number) => [seoul, hwaseong, gapyeong, busan].map(at => rate(open, at, birth, revenue));
  expect(row("2025-12-31", "1995-05-05")).toEqual([0.5, 1, 1, 1]);
  expect(row("2025-12-31")).toEqual([0, 0.5, 0.5, 0.5]);
  expect(row("2026-01-01", "1995-05-05")).toEqual([0.5, 0.75, 1, 1]);
  expect(row("2026-01-01")).toEqual([0, 0.25, 0.5, 0.5]);
  // 제6조⑥: 한 해로 환산해 1억400만원 이하면 청년과 같다.
  expect(row("2025-03-01", undefined, 104_000_000)).toEqual([0.5, 1, 1, 1]);
  expect(row("2026-07-01", undefined, 52_000_000)).toEqual([0.5, 0.75, 1, 1]);
  expect(row("2026-07-01", undefined, 52_000_001)).toEqual([0, 0.25, 0.5, 0.5]);
  expect(row("2021-12-31", "1995-05-05")).toEqual([0, 0, 0, 0]);
  // 창업일에 만 34세까지다.
  expect(rate("2024-03-02", seoul, "1989-03-03")).toBe(0.5);
  expect(rate("2024-03-02", seoul, "1989-03-02")).toBe(0);
});

it("생계형 창업 기준 인상은 2025년 귀속이 아니라 2026년 귀속부터다", () => {
  const profile = shop().profile;
  const rate = (year: number, revenue: number) => startupOffer(profile, year, revenue)?.rate;
  expect([rate(2025, 80_000_000), rate(2025, 80_000_001), rate(2026, 104_000_000), rate(2026, 104_000_001)])
    .toEqual([1, 0.5, 1, 0.5]);
});

it("감면을 세액공제보다 먼저 빼고 최저한세를 지킨다", () => {
  const plain = taxOf(shop()), half = taxOf(shop(), "startup");
  expect(half.relief).toEqual({ kind: "startup", rate: 0.5, amount: Math.floor(plain.tax / 2) });
  expect(half.finalTax).toBe(plain.finalTax - half.relief!.amount);
  const all = taxOf(shop(young), "startup");
  expect(all.relief!.amount).toBe(all.tax);
  expect([all.finalTax, all.credits.total]).toEqual([0, 0]);
  // 75% 감면은 최저한세(3천만원까지 35%)에 걸려 65%까지만 준다.
  const capped = taxOf(shop({ ...young, openDate: "2026-01-02", address: "경기도 화성시" }), "startup");
  expect(capped.tax).toBeLessThan(30_000_000);
  expect(capped.tax - capped.relief!.amount).toBe(Math.ceil(capped.tax * 0.35));
  expect(capped.review.join()).toContain("35%");
  expect(capped.credits.efile).toBe(0);
});

it("월급이 있으면 사업소득 몫의 세금만 감면한다", () => {
  const book = shop(young);
  Object.assign(book.answers, { wageGross: 50_000_000, wageTax: 1_000_000 });
  const plain = taxOf(book), cut = taxOf(book, "startup");
  expect(cut.relief!.amount).toBe(plain.ownTax);
  expect(cut.finalTax).toBeGreaterThan(0);
  expect(cut.finalTax).toBeLessThan(plain.finalTax);
});

it.each([60_000_000, 600_000_000])("75퍼센트 창업감면 최저한세는 월급을 제외한 사업분에서 지킨다: 매출 %i원", sales => {
  const book = shop({ ...young, openDate: "2026-01-02", address: "경기도 화성시" }, sales);
  Object.assign(book.answers, { wageGross: 50_000_000, wageTax: 1_000_000, selfFiling: true });
  const plain = taxOf(book);
  const cut = taxOf(book, "startup");
  const own = BigInt(plain.businessIncome), whole = BigInt(plain.income);
  // 독립 산식: 종합소득산출세액 중 사업소득 안분액에 35/45%. 원 단위 감면 여유만 인정.
  const allocated = BigInt(plain.tax) * own;
  const first = 30_000_000n * whole;
  const low = allocated < first ? allocated : first;
  const floor = low * 35n + (allocated - low) * 45n;
  const room = Number((allocated * 100n - floor) / (whole * 100n));
  expect(cut.relief?.rate).toBe(0.75);
  expect(cut.relief?.amount).toBe(room);
  expect(cut.credits.efile).toBe(0);
  const form = businessForms(book).find(f => f.id === "income")!;
  expect(form.lines.find(line => line.no === "24")?.amount).toBe(room);
});

it("창업과 특별감면의 명시적 제외 업종 및 물류 예외를 구분한다", () => {
  const offers = (bizType: string, bizItem: string) => {
    const p = shop({ bizType, bizItem }).profile;
    return [startupOffer(p, 2026, 200_000_000)?.rate, smallOffer(p, 2026)?.rate];
  };
  for (const item of ["비디오물 감상실 운영업", "가상자산 매매 및 중개업"]) expect.soft(offers("정보통신업", item)).toEqual([undefined, undefined]);
  expect.soft(offers("정보통신업", "뉴스 제공업")[0]).toBeUndefined();
  expect.soft(offers("예술서비스업", "자영예술가")).toEqual([undefined, undefined]);
  expect.soft(offers("서비스업", "독서실 운영업")[1]).toBeUndefined();
  expect.soft(offers("운수업", "화물운송 중개업")).toEqual([0.5, 0.3]);
  expect.soft(offers("임대업", "파렛트 임대업")).toEqual([0.5, 0.3]);
  expect.soft(offers("도매 및 소매업", "커피 전문점용 기기 도매업")).toEqual([undefined, 0.1]);
  expect.soft(offers("제조업", "의료기기 제조업")).toEqual([0.5, 0.3]);
  expect.soft(offers("서비스업", "통관 대리 및 관련 서비스업")[1]).toBe(0.15);
});

it("특별세액감면은 도소매·의료 10%, 수도권 20%, 지방 30%다", () => {
  const rate = (bizType: string, bizItem: string, address = "서울특별시 중구") => smallOffer({ ...shop().profile, bizType, bizItem, address }, 2026)?.rate;
  expect([rate("소매업", "의류"), rate("보건업", "치과의원"), rate("제조업", "가구"), rate("제조업", "가구", "대구광역시 중구"), rate("음식점업", "한식")]).toEqual([0.1, 0.1, 0.2, 0.3, undefined]);
  const maker = taxOf(shop({ bizType: "제조업", bizItem: "가구", openDate: "2015-01-01" }), "small");
  expect(maker.relief!.amount).toBe(Math.floor(maker.tax * 0.3));
});

it("고른 감면은 신고서와 절세 화면에 들어가고, 대상이 아니게 되면 빠진다", () => {
  const book = shop();
  const offer = buildSavings(book, "2026-12-31").find(s => s.id === "startup")!;
  const before = calculateIncome(book, 2026).finalTax;
  book.answers.relief = "startup";
  const income = calculateIncome(book, 2026);
  expect(before - income.finalTax).toBe(offer.amount);
  expect(buildSavings(book, "2026-12-31").find(s => s.id === "startup")).toMatchObject({ state: "done", amount: offer.amount });
  const form = businessForms(book).find(f => f.id === "income")!;
  expect(form.lines.find(line => line.no === "24")).toMatchObject({ amount: income.relief!.amount });
  expect(form.notes.join()).toContain("세액감면신청서");
  book.profile.bizItem = "커피전문점";
  const off = calculateIncome(book, 2026);
  expect(off.relief).toBeNull();
  expect(businessForms(book).find(f => f.id === "income")!.notes.join()).toContain("대상이 아니라");
});

it("전액 감면으로 세금이 0원이 되어도 다시 뺄 수 있다", () => {
  const book = shop({ address: "대전광역시 유성구", birth: "1998-01-01" });
  const before = calculateIncome(book, 2026).finalTax;
  book.answers.relief = "startup";
  expect(calculateIncome(book, 2026).finalTax).toBe(0);
  expect(buildSavings(book, "2026-12-31").find(s => s.id === "startup")).toMatchObject({ state: "done", amount: before });
});

it("기한을 넘긴 신고에는 감면이 없어 가산세도 감면 전 세금으로 셈한다 (조특법 제128조②)", () => {
  const book = shop(); taxOf(book, "startup");
  const on = calculateIncome(book, 2026), off = calculateIncome({ ...book, answers: { ...book.answers, relief: null } }, 2026);
  expect(on.relief!.amount).toBeGreaterThan(0);
  expect(lateIncome(book, on, on.due)).toBeNull();
  const late = lateIncome(book, on, "2027-06-20")!;
  expect(late.lost).toBe(off.finalTax - on.finalTax);
  expect(late.penalty).toBe(lateIncome({ ...book, answers: { ...book.answers, relief: null } }, off, "2027-06-20")!.penalty);
});

it("2027년에 지방에서 창업하면 권역이 정해지기 전까지 가장 낮은 비율로 둔다", () => {
  const at = (address: string, openDate: string, revenue = 200_000_000) => startupOffer({ ...createBook("2027-12-31").profile, bizType: "음식점업", bizItem: "한식", birth: "1970-01-01", address, openDate }, 2027, revenue);
  expect(at("전라남도 해남군", "2027-03-01")).toMatchObject({ rate: 0.5, sure: false });
  expect(at("전라남도 해남군", "2026-03-01")).toMatchObject({ rate: 0.5, sure: true });
  expect(at("전라남도 해남군", "2027-03-01", 50_000_000)).toMatchObject({ rate: 1, sure: true });
  expect(at("경기도 연천군", "2027-03-01")).toMatchObject({ rate: 0.25, sure: false });
  expect(at("경기도 화성시", "2027-03-01")).toMatchObject({ rate: 0.25, sure: true });
});
