import { type Book, bookkeepingDuty, businessForms, calculateIncome, certifiedDuty, childCutoff, ledgerLines, letsProperty, type IncomeReturn } from "@taxflow/tax-core";
import { BANKS, EfileError } from "./efile";
import {
  INCOME_SPEC_YEAR, type IncomeFile, type IncomeSettings, type Member, RELATION, type Role, TOTAL_NO, UNREGISTERED,
  born, digits, flag, isBizNo, isLate, keepIncomeFile, nums, num, personName, phone, plain, readSettings, record, reread, sum, tenth, text,
} from "./efile-income";
import { todayKst } from "./store";

/**
 * 간편장부대상자의 종합소득세를 홈택스 파일변환신고에 올리는 파일로 만든다.
 *
 * 개인 장부와 같은 국세청 「종합소득세 전자신고 파일설명서」를 따른다. 장부면 신고유형 20(간편장부 소득금액계산서와
 * 총수입금액·필요경비명세서), 단순경비율이면 32다. 명세가 더 필요한 신고는 어림하지 않고 이유를 말하고 멈춘다.
 */

/** 중소기업 특별세액감면의 한도. 직원이 줄면 한 사람에 500만원씩 낮아진다 (조특법 제7조①3). */
const RELIEF_CAP = 100_000_000;
/** 한도는 지난해보다 줄어든 직원 수로 정하므로 두 해의 급여를 함께 본다. */
const hasStaff = (book: Book) => book.entries.some(e => e.direction === "purchase" && e.account === "payroll" && e.use !== "personal"
  && [book.period.year, book.period.year - 1].includes(Number(e.date.slice(0, 4))));

/** 기한이 지났으면 감면과 전자신고 공제 없이 셈한다. 확인을 받기 전에도 낼 세금이 있는지 이 금액으로 본다. */
const returnOf = (book: Book, today: string) =>
  calculateIncome(isLate(book.period.year, today) ? { ...book, answers: { ...book.answers, lateFiling: true } } : book);

/** 지금 만들 수 없는 까닭. 사용자가 할 다음 일을 함께 말한다. */
export function ownerBlock(book: Book, today = todayKst(), r = returnOf(book, today)): string | null {
  const { year } = book.period, { profile } = book;
  const byHand = "아래 숫자를 홈택스에 옮겨 적어 주세요.";
  if (year < INCOME_SPEC_YEAR) return `${INCOME_SPEC_YEAR}년 귀속부터 만들 수 있어요.`;
  if (year > INCOME_SPEC_YEAR) return `${today < `${year + 1}-05-01` ? `${year}년 귀속 신고는 ${year + 1}년 5월에 시작해요. ` : ""}국세청이 ${year}년 귀속 파일 규격을 내놓으면 업데이트로 열려요.`;
  if (today < `${year + 1}-05-01`) return `${year + 1}년 5월 1일부터 신고할 수 있어요.`;
  const missing = businessForms(book).find(form => form.id === "income")?.missing ?? [];
  if (missing.length) return `위의 빈칸 ${missing.length}개를 채우면 만들 수 있어요.`;
  if (!r.revenue) return "매출 자료를 먼저 올려 주세요.";
  if (!/^\d{6}$/.test(profile.industryCode)) return "설정에서 업종코드를 먼저 골라 주세요.";
  if (certifiedDuty(book, year)?.sure || bookkeepingDuty(book, year).kind !== "simple") return "재무제표를 함께 내야 하는 사업자라 이 파일로는 신고할 수 없어요. 세무대리인이나 홈택스의 복식부기 신고를 이용해 주세요.";
  if (letsProperty(book)) return `부동산 임대는 보증금 명세서를 함께 내야 해요. ${byHand}`;
  if (r.simple?.standard) return `기준경비율 신고는 재료·임차료·급여 명세서를 함께 내야 해요. ${byHand}`;
  if (r.wage.gross || r.other.joined) return `월급이나 강연료를 합친 신고는 준 곳마다 명세가 필요해요. ${byHand}`;
  if (book.answers.carriedLoss && !r.simple) return `지난 손실은 해마다 나눈 명세서를 함께 내야 해요. ${byHand}`;
  if (r.relief?.amount) {
    const { kind, rate, amount } = r.relief;
    if (kind === "startup") return `창업 세액감면은 감면세액계산서를 함께 내야 해요. ${byHand}`;
    if (hasStaff(book)) return `직원이 있는 가게의 세액감면은 달마다 직원 수를 적는 명세가 필요해요. ${byHand}`;
    if (amount !== Math.min(Math.floor(r.tax * Math.round(rate * 100) / 100), RELIEF_CAP)) return `감면이 최저한세에 걸려 조정 명세서를 함께 내야 해요. ${byHand}`;
  }
  if (isLate(year, today) && r.payable > 0) return "기한이 지났고 더 낼 세금이 있어요. 가산세를 계산해야 해서 홈택스에서 직접 신고해 주세요.";
  if (r.penalty) return `장부를 쓰지 않은 가산세가 있는 신고예요. ${byHand}`;
  if (r.ruralTax) return `농어촌특별세가 붙는 공제가 있어요. ${byHand}`;
  if (r.expenses.donation || r.gifted.hometown) return `기부금은 받은 곳마다 명세서를 함께 내야 해요. ${byHand}`;
  return null;
}

/** 공제받는 가족. 관계는 사람마다 묻는다. */
const slotsOf = (r: IncomeReturn) => Array.from({ length: r.deductions.people - 1 }, (_, i) => ({ key: `owner-${i + 1}`, label: r.deductions.people > 2 ? `가족 ${i + 1}` : "가족" }));

/** 화면이 물을 것. 주민등록번호와 계좌는 저장했는지만 알려 준다. */
export async function ownerView(book: Book, today = todayKst()) {
  const settings = await readSettings(), r = returnOf(book, today);
  const slots = slotsOf(r).map(({ key, label }) => {
    const saved = settings.family?.[key];
    return { key, label, name: saved?.name ?? "", idSet: !!saved?.idNo, relation: saved?.relation ? (saved.inlaw ? "inlaw" : saved.relation) : "", disabled: !!saved?.disabled };
  });
  return {
    block: ownerBlock(book, today, r), late: isLate(book.period.year, today), lateFiling: book.answers.lateFiling === true, year: book.period.year, refund: -r.payable, idSet: !!settings.idNo, hometaxId: settings.hometaxId ?? "", disabled: !!settings.disabled,
    home: settings.home ?? "", askMobile: !digits(book.profile.mobile), bank: settings.bank ?? "", accountSet: !!settings.account, askDisabled: r.deductions.extras.disabled > 0, slots,
    ready: !!settings.idNo && !!settings.hometaxId && !!settings.home?.trim() && !!digits(book.profile.mobile) && slots.every(slot => slot.idSet && slot.name && slot.relation),
  };
}

/** 적은 주민등록번호가 가족 공제의 답과 맞는지 본다. */
function membersOf(book: Book, r: IncomeReturn, settings: IncomeSettings): Member[] {
  const { year } = book.period, { extras } = r.deductions, hint = "설정의 가족에서 고쳐 주세요.";
  const self = born(settings.idNo!, "대표자");
  const list: Member[] = [{ role: "self", name: personName(book.profile.owner, "대표자"), idNo: settings.idNo!, inlaw: false, disabled: !!settings.disabled, age: year - self.year, born: self.year }];
  for (const { key, label } of slotsOf(r)) {
    const row = settings.family?.[key] ?? {}, name = personName(row.name ?? "", label), idNo = row.idNo ?? "", when = born(idNo, label);
    if (!row.relation) throw new EfileError(`${name} 님과의 관계를 골라 주세요.`);
    if (when.year > year) throw new EfileError(`${name} 님은 ${year}년 뒤에 태어나서 이번 신고에서 공제받을 수 없어요.`);
    list.push({ role: row.relation, name, idNo, inlaw: !!row.inlaw, disabled: !!row.disabled, age: year - when.year, born: when.year });
  }
  if (new Set(list.map(row => row.idNo)).size !== list.length) throw new EfileError("같은 주민등록번호를 두 번 적었어요.");
  if (list.filter(row => row.role === "spouse").length > 1) throw new EfileError("배우자는 한 명만 고를 수 있어요.");
  if (extras.woman && self.male) throw new EfileError(`부녀자 공제는 여성만 받을 수 있어요. ${hint}`);
  const allowed: Record<Role, (age: number) => boolean> = { spouse: () => true, child: age => age <= 20, parent: age => age >= 60, sibling: age => age <= 20 || age >= 60 };
  for (const row of list) if (row.role !== "self" && !row.disabled && !allowed[row.role](row.age)) throw new EfileError(`${row.name} 님은 나이가 맞지 않아 공제를 받을 수 없어요. ${hint}`);
  const same = (what: string, found: number, used: number) => {
    if (found !== used) throw new EfileError(`${what} 수가 주민등록번호로는 ${found}명인데 계산에는 ${used}명이에요. ${hint}`);
  };
  const cutoff = childCutoff(year);
  same(`${cutoff}년까지 태어난 자녀`, list.filter(row => row.role === "child" && row.born <= cutoff).length, Math.min(book.answers.children ?? 0, r.deductions.people - 1));
  same("70세 이상 가족", list.filter(row => row.age >= 70).length, extras.elder);
  same("장애인 공제를 받는 사람", list.filter(row => row.disabled).length, extras.disabled);
  return list;
}

export function ownerFile(book: Book, settings: IncomeSettings, today = todayKst()): IncomeFile {
  const r = returnOf(book, today), block = ownerBlock(book, today, r), late = isLate(book.period.year, today);
  if (block) throw new EfileError(block);
  if (late && book.answers.lateFiling !== true) throw new EfileError("아직 신고하지 않은 해인지 먼저 알려 주세요.");
  const { profile, answers } = book, { year } = r;
  if (digits(settings.idNo).length !== 13 || !settings.hometaxId) throw new EfileError("주민등록번호와 홈택스 아이디를 먼저 적어 주세요.");
  if (!settings.home?.trim()) throw new EfileError("집 주소를 적어 주세요.");
  const no = digits(profile.bizNo), shop = plain(profile.name, 60);
  if (!isBizNo(no) || !shop) throw new EfileError("설정의 상호와 사업자등록번호를 확인해 주세요.");
  const people = membersOf(book, r, settings), self = people[0]!, home = plain(settings.home, 70);
  const notes: string[] = [], stamp = today.replaceAll("-", ""), payable = r.payable, simple = !!r.simple, type = simple ? "32" : "20", detail = late ? "03" : "01";

  let bank = "", account = "";
  if (payable < 0 && settings.bank && settings.account) {
    if (-payable >= 20_000_000) notes.push("환급액이 2천만원 이상이면 파일에 계좌를 넣을 수 없어요. 세무서에 계좌개설신고서를 내 주세요.");
    else {
      if (!BANKS[settings.bank] || !/^\d{6,16}$/.test(settings.account)) throw new EfileError("환급 계좌의 은행과 계좌번호를 확인해 주세요.");
      ({ bank, account } = settings as { bank: string; account: string });
    }
  }
  if (payable < 0 && !account) notes.push("환급 계좌를 넣지 않았어요. 홈택스에서 신고한 뒤 환급계좌를 등록해 주세요.");
  // 소득세법 제77조: 1천만원을 넘으면 두 달 안에 나눠 낼 수 있다.
  const split = payable <= 10_000_000 ? 0 : payable <= 20_000_000 ? payable - 10_000_000 : Math.floor(payable / 2);
  if (split) notes.push(`${split.toLocaleString("ko-KR")}원은 두 달 안에 나눠 내도록 적었어요.`);
  if (!simple) notes.push("재고는 연초와 연말이 같다고 보고 0원으로 적었어요. 팔고 남은 물건이 많다면 홈택스에서 고쳐 주세요.");

  const { deductions: d, credits: c } = r, cut = r.relief?.amount ?? 0, profit = r.revenue - r.expenseTotal;
  if (r.loss) notes.push(`올해 손실 ${r.loss.toLocaleString("ko-KR")}원을 이월결손금 명세서에 적었어요. 다음 해부터 15년 동안 소득에서 빠져요.`);
  if (cut) notes.push("세액감면 신청서에 직원이 없다고 적었어요. 올해나 지난해에 직원이 있었다면 홈택스에서 고쳐 주세요.");
  const start = (profile.openDate.startsWith(`${year}-`) ? profile.openDate : `${year}-01-01`).replaceAll("-", ""), end = `${year}1231`;
  const out: Buffer[] = [], add = (...lines: Buffer[]) => { out.push(...lines); };
  add(record("51C110700", 400, 61, text(self.idNo, 13), text("10", 2), text("01", 2), text(detail, 2), text("A01", 3), text("1", 1), text(`${year}01`, 6), text("FA001", 5),
    text(settings.hometaxId, 20), text(stamp.slice(0, 6), 6), text(self.name, 30), text(bank, 3), text(account, 20), text("", 20),
    text("", 13), text("", 30), text("", 14), text("", 2), text("", 6), text("", 5), text("", 10), text(home, 70),
    text(`${year}0101`, 8), text(end, 8), text(`${year - 1}0101`, 8), text(`${year - 1}1231`, 8), text("9000", 4), text(stamp, 8),
    flag(simple), flag(false), flag(false)));
  add(record("52C110700", 200, 88, text("", 14), text("", 14), text(phone(profile.mobile), 14), text("", 50), text(type, 2), text("02", 2), text(detail, 2),
    text("1", 1), text("KR", 2), text("1", 1), text("2", 1)));
  add(record("53C110700", 600, 108, nums(13, r.income, d.total), num(r.base, 15), num(r.base ? Math.round(r.rate * 10_000) : 0, 5),
    nums(15, r.tax, cut, c.total, r.finalTax, 0, r.finalTax, 0), nums(13, 0, r.finalTax), nums(15, r.prepaid, payable, 0, 0, split, payable - split),
    num(0, 15), num(0, 5), nums(13, ...Array<number>(11).fill(0)), text("1", 1), nums(13, 0, 0, payable - split, 0)));

  const place = plain(profile.address, 60), trade = plain([profile.bizType, profile.bizItem].filter(Boolean).join(" "), 80);
  add(record("52C110703", 350, 66, text("40", 2), text("000001", 6), text(plain(profile.address, 70), 70), text("1", 1), text("KR", 2), text(shop, 60), text(no, 10), text("", 14),
    text("02", 2), text(type, 2), text(profile.industryCode, 6), nums(13, r.revenue, r.expenseTotal, profit), text("", 13), text("", 2), text("", 30), text(start, 8), text(end, 8)));
  // 손실은 음수로 적고 공제 뒤 금액만 0원으로 둔다. 남은 손실은 이월결손금 명세서에 적는다 (소득세법 시행규칙 별지 제40호서식(1) 작성방법).
  add(record("52C110705", 100, 14, text("40", 2), nums(15, profit, 0, 0, 0, r.income)));
  add(record("92C110705", 100, 14, text("99", 2), nums(15, profit, 0, 0, 0, r.income)));
  if (r.loss) add(record("52C110706", 200, 95, text("40", 2), text(String(year), 4), nums(15, r.loss, 0, 0, 0, 0, r.loss)));

  const deduct = (code: string, amount: number, count = 0, each = 0) => {
    if (amount || count) add(record("52C110707", 100, 59, text(code, 3), num(amount, 13), num(count, 3), num(count * each, 13)));
  };
  const spouse = people.some(row => row.role === "spouse") ? 1 : 0;
  deduct("F01", 0, 1, 1_500_000);
  deduct("F02", 0, spouse, 1_500_000);
  deduct("F03", 0, people.length - 1 - spouse, 1_500_000);
  deduct("F05", 0, d.extras.elder, 1_000_000);
  deduct("F06", 0, d.extras.disabled, 2_000_000);
  deduct("F07", 0, d.extras.woman ? 1 : 0, 500_000);
  deduct("F14", 0, d.extras.single ? 1 : 0, 1_000_000);
  deduct("F29", d.basic + d.extra);
  deduct("F31", d.pension);
  deduct("F59", d.yellowUmbrella);
  deduct("199", d.total);
  if (d.yellowUmbrella) add(record("53C110707", 100, 55, text("000001", 6), text("115", 3), text("01", 2), num(d.yellowUmbrella, 15), text(no, 10)));
  for (const row of people) {
    const [code, relation] = row.role === "parent" && row.inlaw ? ["2", "배우자의직계존속"] : RELATION[row.role], mine = row.role === "self";
    add(record("54C110707", 150, 60, text(row.idNo, 13), text(row.name, 30), text(code!, 1), text(relation!, 20), flag(row.age >= 70), flag(row.disabled),
      flag(mine && d.extras.woman), flag(false), flag(mine && d.extras.single), text("1", 1), flag(true), flag(false), flag(row.role === "spouse"), text("1", 1),
      flag(false), flag(false), flag(false), flag(false), flag(false), text("KR", 2)));
  }
  if (!simple && d.yellowUmbrella) for (const code of ["115", "197"]) add(record("55C110707", 100, 73, text(code, 3), num(d.yellowUmbrella, 15)));

  if (cut) add(record("52C110709", 100, 55, text("000001", 6), text("317", 3), text("03", 2), num(cut, 15), text(no, 10)),
    record("92C110709", 100, 55, text("000002", 6), text("399", 3), text("99", 2), num(cut, 15), text(TOTAL_NO, 10)));

  const saving = Math.min(answers.pensionSavings ?? 0, 6_000_000), retirement = Math.min(answers.retirementPension ?? 0, 9_000_000 - saving);
  const savingCredit = Math.min(c.pensionAccount, Math.floor(saving * Math.round(c.pensionRate * 100) / 100));
  const claims = ([
    ["273", Math.min(answers.children ?? 0, d.people - 1), c.child], ["290", 1, c.birth], ["280", 0, c.marriage], ["246", r.gifted.political, tenth(r.gifted.political, c.political)[0]],
    ["284", 0, c.standard], ["244", 0, c.efile], ["276", saving, savingCredit], ["275", retirement, c.pensionAccount - savingCredit],
  ] as [string, number, number][]).filter(([, , credit]) => credit > 0);
  for (const [i, [code, base, credit]] of claims.entries()) add(record("52C110710", 100, 40, text(String(i + 1).padStart(6, "0"), 6), text(code, 3), text("02", 2), nums(15, base, credit), text("", 10)));
  if (claims.length) add(record("92C110710", 100, 40, text(String(claims.length + 1).padStart(6, "0"), 6), text("299", 3), text("99", 2),
    nums(15, sum(claims, ([, base]) => base), sum(claims, ([, , credit]) => credit)), text(TOTAL_NO, 10)));
  add(record("52C110713", 300, 83, nums(13, r.prepaid, ...Array<number>(10).fill(0), r.prepaid, 0, 0, 0, 0)));

  if (!simple) {
    const { rows, goods, total } = ledgerLines(book);
    const head = [text("40", 2), text(no, 10), text(place, 60), text(profile.industryCode, 6), text(trade, 80)], range = [text(start, 8), text(end, 8)];
    const cost = total - r.entertainOver;
    add(record("52C115300", 400, 61, ...head, nums(13, r.revenue, 0, 0, r.revenue, total, r.entertainOver, 0, cost, r.revenue - cost, 0, 0, profit), ...range));
    // 부표의 순서: 급료, 제세공과금, 임차료, 지급이자, 기업업무추진비, 기부금, 기타. 나머지 여덟 줄은 기간 뒤에 온다.
    const line = (i: number) => rows[i]!.amount;
    add(record("52C115400", 650, 64, ...head, nums(13, r.revenue, 0, r.revenue, 0, goods, 0, goods, 0, 0, 0, 0, 0, 0, 0, line(1), line(2), line(3), line(4), line(5), line(6), line(15), total - goods, total), ...range,
      nums(13, line(7), line(8), line(9), line(10), line(11), line(12), line(13), line(14))));
  }

  if (cut) {
    // 감면신청서와 감면한도 계산(해당 연도, 직전 연도, 합계). 직원이 없어 사람 수는 모두 0이다.
    const shopCells = [text("40", 2), text(no, 10)], range = [text(start, 8), text(end, 8)];
    const claim = (head: string, code: string, law: string, form: string, rate: number) =>
      record(head, 200, 67, ...shopCells, text(code, 3), text(law, 40), text(form, 3), num(Math.round(rate * 10_000), 5), nums(15, r.tax, cut, cut), ...range);
    add(claim("52M100400", "317", "영 제6조제8항", "12", r.relief!.rate), claim("92M100400", "999", "XXXXXXXXXX", "30", 0));
    const staff = (head: string, part: string, from: string, to: string, months: number, limit: number) =>
      record(head, 200, 28, ...shopCells, text("01", 2), text(part, 2), text(from, 8), text(to, 8), nums(7, ...Array<number>(12).fill(0)), num(0, 10), num(months, 2), num(0, 10), num(0, 10), num(limit, 15));
    const span = (from: string) => 13 - Number(from.slice(4, 6)), opened = profile.openDate.replaceAll("-", "");
    add(staff("55M100400", "01", start, end, span(start), 0));
    if (opened < `${year}0101`) {
      const from = opened.startsWith(`${year - 1}`) ? opened : `${year - 1}0101`;
      add(staff("55M100400", "02", from, `${year - 1}1231`, span(from), 0));
    }
    add(staff("95M100400", "ZZ", start, end, 0, RELIEF_CAP));
  }

  const bytes = Buffer.concat(out), wrong = compareOwner(bytes, r);
  if (wrong) throw new EfileError(`만든 파일의 ${wrong} 칸이 TaxFlow 계산과 달라서 쓰지 않았어요. 아래 숫자를 홈택스에 옮겨 적어 주세요.`);
  return { filename: `${stamp}.C110700.${late ? "04" : "01"}`, bytes, payable, notes };
}

/** 다 쓴 파일을 다시 읽어 화면의 숫자, 명세의 합계와 맞춘다. 다른 칸의 이름을 돌려준다. */
export function compareOwner(bytes: Buffer, r: IncomeReturn): string | null {
  const { of, at, all } = reread(bytes);
  const main = of("53C110700")[0], shop = of("52C110703")[0], book = of("52C115300")[0], detail = of("52C115400")[0];
  const deduct = (code: string) => at(of("52C110707").find(line => line.toString("latin1", 9, 12) === code), 12, 13) || 0;
  const cells = (from: number, count: number) => Array.from({ length: count }, (_, i) => at(detail, from + i * 13, 13)).reduce((a, b) => a + b, 0);
  const checks: [string, number, number][] = [
    ["종합소득금액", at(main, 9, 13), r.income], ["소득공제", at(main, 22, 13), deduct("199")], ["과세표준", at(main, 35, 15), r.base], ["산출세액", at(main, 55, 15), r.tax],
    ["과세표준 계산", Math.max(0, at(main, 9, 13) - at(main, 22, 13)), r.base],
    ["세액감면", at(main, 70, 15), r.relief?.amount ?? 0], ["세액감면 명세", all("52C110709", 20, 15), r.relief?.amount ?? 0], ["감면신청서", all("52M100400", 102, 15), r.relief?.amount ?? 0],
    ["결정세액 계산", at(main, 55, 15) - at(main, 70, 15) - at(main, 85, 15), r.finalTax],
    ["세액공제", at(main, 85, 15), r.credits.total], ["세액공제 명세", all("52C110710", 35, 15), r.credits.total], ["결정세액", at(main, 130, 15), r.finalTax],
    ["기납부세액", at(main, 186, 15), r.prepaid], ["납부할 총세액", at(main, 201, 15), r.payable], ["기납부 합계", at(of("52C110713")[0], 152, 13), r.prepaid],
    ["총수입금액", at(shop, 184, 13), r.revenue], ["소득금액", at(shop, 184, 13) - at(shop, 197, 13), at(shop, 210, 13)], ["소득 종류별 금액", all("52C110705", 11, 15), at(shop, 210, 13)], ["공제 뒤 소득금액", all("52C110705", 71, 15), at(main, 9, 13)],
    ["올해 손실", all("52C110706", 15, 15), r.loss], ["남은 손실", all("52C110706", 90, 15), Math.max(0, -at(shop, 210, 13))],
    ["인적공제", sum(of("52C110707"), line => at(line, 28, 13)), deduct("F29")], ["소득공제 합계", deduct("F29") + deduct("F31") + deduct("F59"), deduct("199")],
    ["가족 수", of("54C110707").length, r.deductions.people],
    ...(book ? [["장부 수입금액", at(book, 206, 13), at(shop, 184, 13)], ["장부 필요경비", at(book, 258, 13), at(shop, 197, 13)], ["장부 소득금액", at(book, 310, 13), at(shop, 210, 13)],
      ["명세서 수입금액", at(detail, 193, 13), at(book, 167, 13)], ["명세서 필요경비", at(detail, 453, 13), at(book, 219, 13)],
      ["명세서 비용 줄", at(detail, 245, 13) + cells(349, 7) + cells(482, 8), at(detail, 453, 13)]] as [string, number, number][] : []),
  ];
  return checks.find(([, a, b]) => a !== b)?.[0] ?? null;
}

export async function buildOwnerEfile(book: Book, today = todayKst()) {
  const settings = await readSettings();
  return keepIncomeFile(ownerFile(book, settings, today), book, settings);
}
