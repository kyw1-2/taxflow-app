import type { Book } from "./model";
import type { PersonalBook, PersonalReturn } from "./personal";
import type { Saving } from "./savings";
import { PROFESSION } from "./bookkeeping";
import { basis } from "./rates";
import { afterMonths } from "./late";
import { incomeDue } from "./tax";
import { short } from "./parse";

/** 혼자, 한 사람만 버는 집, 둘 다 버는 집 (조세특례제한법 제100조의3⑤) */
export type Household = "alone" | "one" | "two";
const MAN = 10_000;
/** 만원 단위: 다 오르는 소득, 줄기 시작하는 소득, 끝나는 소득, 최대 금액 (제100조의5①). 2027년 소득부터 오른다 (법률 제22152호 부칙 제61조). */
const WORK: Record<"old" | "new", Record<Household, [number, number, number, number]>> = {
  old: { alone: [400, 900, 2200, 165], one: [700, 1400, 3200, 285], two: [800, 1700, 4400, 330] },
  new: { alone: [400, 900, 2600, 180], one: [700, 1400, 3700, 310], two: [800, 1800, 5200, 360] },
};
const workRow = (year: number, home: Household) => WORK[year >= 2027 ? "new" : "old"][home];
export const incentiveLimit = (year: number, home: Household) => workRow(year, home)[2] * MAN;

/** 근로장려금. 너무 적으면 없애거나 올려 준다 (제100조의7③). 국세청은 산정표를 써서 조금 다를 수 있다. */
export function workIncentive(year: number, home: Household, pay: number): number {
  const [full, down, end, most] = workRow(year, home), p = pay / MAN;
  if (pay <= 0 || p >= end) return 0;
  const amount = Math.floor((p < full ? p * most / full : p < down ? most : most - (p - down) * most / (end - down)) * MAN);
  if (amount < 15_000) return 0;
  return p < full ? Math.max(amount, 100_000) : p >= down ? Math.max(amount, 30_000) : amount;
}

/** 자녀장려금 (제100조의29). 18세 미만 자녀마다 100만원까지다. */
export function childIncentive(home: Household, pay: number, kids: number): number {
  if (home === "alone" || kids <= 0 || pay <= 0 || pay >= 7000 * MAN) return 0;
  const down = home === "two" ? 2500 : 2100, over = Math.max(0, pay / MAN - down);
  return kids * Math.floor((100 - over * 50 / (7000 - down)) * MAN);
}

/** 매출에서 소득으로 치는 비율 (시행령 제100조의3①4). 앞자리가 긴 업종코드부터 본다. 임대업은 빠지는 소득이 있어 알리지 않는다. */
const BY_CODE: [RegExp, number | null][] = [
  [/^701/, null], [/^703/, 40], [/^70/, 75], [/^511/, 60], [/^51/, 20], [/^(0|52)/, 25], [/^(1[0-4]|50)/, 30], [/^(221|37)/, 55],
  [/^(1[5-9]|2|3)/, 40], [/^4/, 45], [/^(551|5522)/, 55], [/^55/, 40], [/^(630304|71|94|95)/, 90], [/^6[0-4]/, 55], [/^65/, 70],
  [/^(6[67]|72)/, 60], [/^(73|74|80|85)/, 75], [/^(90|921[1-3])/, 55], [/^9[23]/, 70],
];
const BY_WORD: [RegExp, number][] = [
  [/도매/, 20], [/소매|통신판매|전자상거래|농업|어업|임업/, 25], [/제조|음식|커피|카페|분식|제과/, 40], [/건설|공사/, 45], [/주점|숙박|운수|운송|택배|화물|출판|방송/, 55],
  [/소프트웨어|정보통신|프로그램|보험|중개/, 60], [/미용|세탁|수리|예술|스포츠|여가|개인서비스/, 70], [/교육|학원|보건|복지|디자인|전문|사업지원/, 75], [/프리랜서|인적용역/, 90],
];
export function incentiveRate({ profile }: Pick<Book, "profile">): number | null {
  const text = (profile.bizType + profile.bizItem).replace(/\s/g, "");
  if (PROFESSION.test(text) || /임대/.test(text)) return null;
  if (/^\d{6}$/.test(profile.industryCode)) return BY_CODE.find(([code]) => code.test(profile.industryCode))?.[1] ?? null;
  // 여러 업종이 섞였으면 가장 높은 비율로 본다. 받을 수 있다고 넘겨짚지 않는다.
  const rates = BY_WORD.filter(([word]) => word.test(text)).map(([, rate]) => rate);
  return rates.length ? Math.max(...rates) : null;
}

interface Income { year: number; home: Household; pay: number; /** 자격을 볼 때만 더하는 강연료·원고료 소득 */ extra: number; kids: number; /** 계산에 넣은 자녀세액공제 */ childCredit: number; notes: string[]; unsure?: boolean; wageOnly?: boolean }

/** 해가 끝난 뒤부터 늦은 신청(여섯 달)이 끝날 때까지만 알린다. */
function offer({ year, home, pay, extra, kids, childCredit, notes, unsure, wageOnly }: Income, today: string): Saving[] {
  const due = incomeDue(year), last = afterMonths(due, 6), next = year + 1;
  if (year < 2025 || today <= `${year}-12-31` || today > last) return [];
  // 자녀장려금과 자녀세액공제는 겹쳐 못 받는다 (제100조의30②).
  // 받을 금액은 일해서 번 돈으로 정하고, 자격은 기타소득까지 더한 총소득으로 본다 (제100조의3①2·제100조의28①2, 시행령 제100조의3①7).
  const total = pay + extra;
  const work = total < incentiveLimit(year, home) ? workIncentive(year, home, pay) : 0;
  const child = total < 7000 * MAN ? Math.max(0, childIncentive(home, pay, kids) - childCredit) : 0;
  const whole = work + child, late = today > due, open = today >= `${next}-05-01`;
  if (!whole) return [];
  const got = Math.floor((late ? whole * 0.95 : whole) / MAN) * MAN, name = work && child ? "근로·자녀장려금" : work ? "근로장려금" : "자녀장려금";
  const limit = child && !work ? 7000 * MAN : incentiveLimit(year, home);
  const day = (date: string) => `${Number(date.slice(5, 7))}월 ${Number(date.slice(8))}일`;
  return [{
    id: "incentive", title: `${name} 신청하기`, amount: null, hint: `${unsure ? "최대 " : ""}약 ${short(got)}`,
    why: `${year}년에 번 돈이 적으면 나라에서 주는 돈이에요. ${home === "alone" ? "혼자 사는 사람은" : home === "one" ? "홑벌이 가구는" : "맞벌이 가구(각자 총급여액 등 300만원 이상)는"} 한 해 소득이 ${short(limit)}보다 적으면 받을 수 있고, 낸 세금이 없어도 줘요.`,
    state: open ? "todo" : "check", action: { type: "guide" }, ...(open ? { deadline: late ? last : due } : {}),
    steps: [
      late ? `지금 신청하면 5%를 빼고 줘요. ${day(last)}까지 홈택스에서 신청하세요. 표시 금액은 뺀 값이에요.`
        : `${next}년 5월 1일부터 ${day(due)}까지 홈택스의 '장려금' 메뉴에서 신청해요. 소득세 신고와 따로 해야 해요.`,
      ...(wageOnly && today <= `${next}-03-15` ? [`월급만 받았다면 ${next}년 3월 1일부터 15일 사이에 먼저 신청할 수 있어요.`] : []),
      `${year}년 6월 1일에 온 가족의 집·땅·전세금·차·예금을 더해 2억4천만원보다 적어야 해요. 빚은 빼 주지 않고, 1억7천만원부터는 절반만 줘요.`,
      ...notes,
    ],
    basis: [...(work ? [basis("조세특례제한법", "제100조의3"), basis("조세특례제한법", "제100조의5")] : []), ...(child ? [basis("조세특례제한법", "제100조의28"), basis("조세특례제한법", "제100조의29")] : [])],
  }];
}

export function personalIncentive(book: PersonalBook, result: PersonalReturn, today: string): Saving[] {
  const { answers } = book;
  // 월급이 한 달 평균 500만원 이상이면 신청할 수 없다 (시행령 제100조의2④2).
  if (!result.ready || result.gross >= 60_000_000 || (!result.gross && !result.freelance)) return [];
  // 기본공제를 받는 배우자에게도 급여가 있을 수 있다 (제100조의3①2·제100조의28①2).
  const kids = (answers.olderChildren ?? 0) + (answers.youngerChildren ?? 0), other = answers.spouseGross ?? 0;
  // 제100조의3⑤3: 부부의 총급여액 등이 각각 300만원 이상일 때만 맞벌이 가구다.
  // 배우자 소득만으로 판정하면 신청자의 소득이 적은 가구에 높은 한도·장려금을 잘못 안내한다.
  const own = result.gross + Math.floor(result.freelance * 0.9);
  const home: Household = own >= 3_000_000 && other >= 3_000_000 ? "two" : answers.spouse || other || kids ? "one" : "alone";
  return offer({ year: result.year, home, kids, extra: result.other.income, pay: own + other, childCredit: result.credits.child,
    wageOnly: result.gross > 0 && !result.freelance && !result.other.gross,
    notes: [
      ...(other ? [] : ["배우자 소득이 있으면 기본공제 여부와 관계없이 두 사람 소득을 더해 확인하세요."]),
      ...(kids ? ["부양자녀는 연 소득금액이 100만원 이하이고 그해 18세 미만인 날이 있어야 해요. 법에서 정한 장애인은 나이 제한이 없어요."] : []),
      ...(result.freelance ? ["프리랜서 수입은 90%만 소득으로 쳐요."] : []),
      ...(result.other.income ? ["강연료·원고료는 비용을 뺀 소득을 더해서 자격을 봐요."] : []),
    ] }, today);
}

export function businessIncentive(book: Book, revenue: number, childCredit: number, today: string): Saving[] {
  const rate = incentiveRate(book), wage = book.answers.wageGross ?? 0, year = book.period.year;
  if (rate === null || revenue <= 0 || wage >= 60_000_000) return [];
  const kids = book.answers.children ?? 0, family = Math.max(kids, book.answers.dependents ?? 0);
  return offer({ year, home: family ? "one" : "alone", kids, extra: book.answers.otherIncome ?? 0, pay: Math.floor(revenue * rate / 100) + wage, childCredit, unsure: family > kids,
    notes: [`사업은 매출의 ${rate}%를 소득으로 쳐요.`, `배우자도 벌면 두 사람 소득을 더하고, ${short(incentiveLimit(year, "two"))}보다 적으면 돼요.`,
      ...(kids ? ["자녀는 18세 미만만 세요."] : [])] }, today);
}
