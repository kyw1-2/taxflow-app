// data/law-corpus.json (2027-01-01) 두 법률 본문만 사용. 앱이나 세율 모듈을 가져오지 않는다.
// 제47·55·59조 표는 본문에서 빠져 있으므로 소득금액·산출세액·근로세액공제는 검산의 입력이다.
export function samples() {
  let state = 0x15012027;
  const rand = (n: number) => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32 * n) | 0;
  const edge = (n: number) => n + rand(3) - 1;
  const choose = (...values: number[]) => values[rand(values.length)]!;
  return Array.from({ length: 1000 }, (_, i) => {
    const year = i % 2 ? 2027 : 2026;
    const gross = edge(choose(18, 25, 33, 55, 70, 80, 120) * 1_000_000);
    // 2026년판이 없는 조항은 양쪽에 공통인 사례로 한정. 자녀 나이 경과조치 구간도 제외.
    const childAge = choose(0, 5, 13, 20, 21);
    const parentAge = choose(59, 60, 61);
    const income = year === 2027 ? edge(3_000_000) : 0;
    const wagesOnly = year === 2027 ? edge(7_500_000) : 0;
    const child = childAge <= 20 && income <= 3_000_000;
    const parent = parentAge >= 60 && wagesOnly <= 7_500_000;
    const prior = rand(1000) * 10_000;
    return { year, gross, child, parent, older: child && childAge >= 13, prior,
      credit: rand(3500) * 10000, debit: rand(2000) * 10000, market: rand(year === 2027 ? 1200 : 100) * 10000,
      transit: year === 2027 ? rand(500) * 10000 : 0, culture: year === 2027 ? rand(800) * 10000 : 0,
      family: choose(0, 100000, 9_000_000, 12_000_000), self: rand(500) * 10000,
      lenses: rand(51) * 10000, premature: child && childAge === 0 ? 3_000_000 : 0, fertility: rand(500) * 10000,
      savings: choose(0, edge(6_000_000)), retirement: choose(0, edge(3_000_000), edge(9_000_000)),
      homeless: !!rand(2), rent: year === 2027 ? edge(14_000_000) : choose(0, 6_000_000),
      gift: choose(0, edge(10_000_000), 40_000_000), carry: !rand(3) ? 1_000_000 : 0,
    };
  });
}

type Person = ReturnType<typeof samples>[number];
// 조특법 제126조의2②·⑩·⑪. 교통은 2027년 신용 결제, 전년 대비 증가분은 2024년에만 적용.
function card(p: Person) {
  const a = p.credit + p.transit, b = p.debit + p.culture;
  const minimum = Math.floor(p.gross / 4);
  const weighted = 15 * a + 30 * b + 40 * p.market;
  const offset = minimum <= a ? 15 * minimum : minimum <= a + b ? 30 * minimum - 15 * a : 40 * minimum - 25 * a - 10 * b;
  const low = p.gross <= 70_000_000;
  const limit = low ? (p.child ? 3500000 : 3000000) : (p.child ? 2750000 : 2500000);
  const extra = Math.min(low ? 2000000 : 1000000, (40 * p.market + 30 * p.culture) / 100);
  return Math.floor(Math.max(0, Math.min((weighted - offset) / 100, limit + extra)));
}

export function check(p: Person, income: number, tax: number, wage: number) {
  const basic = (1 + Number(p.child) + Number(p.parent)) * 1_500_000; // 소득세법 제50조
  const used = Math.min(card(p), income);
  const base = Math.max(0, income - basic - used);
  const child = p.older ? 250000 : 0;
  const account = Math.min(9000000, Math.min(6000000, p.savings) + p.retirement);
  const pension = Math.floor(account * (p.gross <= 55000000 ? 15 : 12) / 100); // 제59조의3, 청년 특례 제외
  // 제59조의4②: 가족→본인 등→미숙아→난임 순으로 3% 소진. 안경은 인정액만 입력.
  let threshold = 3 * p.gross;
  const excess = (amount: number) => {
    const paid = amount * 100;
    const exempt = Math.min(threshold, paid);
    threshold -= exempt;
    return paid - exempt;
  };
  const ordinary = Math.min(700000000, excess(p.family)) + excess(p.self + p.lenses);
  const medical = Math.floor((ordinary * 15 + excess(p.premature) * 20 + excess(p.fertility) * 30) / 10000);
  const rent = !p.homeless || p.gross > 80000000 || income > 70000000 ? 0 :
    Math.floor(Math.min(14000000, p.rent) * (p.gross <= 55000000 && income <= 45000000 ? 17 : 15) / 100);
  // 제59조의4④·⑨, 제60·61조: 비종교 일반기부금, 공제 가능한 전기분부터.
  const giftLimit = Math.floor(income * 30 / 100);
  const carried = Math.min(giftLimit, p.carry);
  const gifts = carried + Math.min(giftLimit - carried, p.gift);
  const giving = Math.floor((gifts + Math.max(0, gifts - 10000000)) * 15 / 100);
  const special = medical + rent + giving;
  const finalTax = Math.max(0, tax - wage - child - pension - Math.max(130000, special));
  // 제61조②는 근로세액공제·월세를 제외하고, ③은 연금계좌 미공제로 처리한다.
  const standardWins = Math.max(0, tax - wage - child - pension - special) > finalTax;
  const giftRoom = Math.max(0, tax - child - pension - medical);
  const donation = standardWins ? 0 : Math.max(0, Math.min(giving, giftRoom, tax - wage - child - medical - rent));
  const accountUsed = Math.min(pension, Math.max(0, tax - wage - child - (standardWins ? 130000 : medical + rent + donation)));
  return { basic, card: used, base, donation, pension: accountUsed, finalTax };
}
