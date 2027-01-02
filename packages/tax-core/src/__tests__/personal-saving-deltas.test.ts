import { expect, it } from "vitest";
import { calculatePersonal, createPersonalBook, personalSavings, type DeductCategory, type PayMethod, type PersonalBook } from "../index";

const day = "2027-10-01";
function worker(gross = 60_000_000) {
  const b = createPersonalBook(day);
  b.year = 2027;
  Object.assign(b.answers, { gross, job: "employee", smallCompany: "no", parents: 0, noHouse: true });
  return b;
}
function put(b: PersonalBook, category: DeductCategory, amount: number, pay: PayMethod | null = null) {
  b.items.push({ id: String(b.items.length), docIds: [], category, date: day, amount, name: "합성", source: "manual", pay, reason: "" });
}
const tip = (b: PersonalBook, id: string, today = day) => personalSavings(b, today).find(s => s.id === id);
const tax = (b: PersonalBook) => calculatePersonal(b).finalTax;

it("체크카드 전환 효과는 같은 지출을 신용카드로 할 때와의 차이다", () => {
  const b = worker();
  put(b, "usage", 16_000_000, "card");
  const credit = structuredClone(b), debit = structuredClone(b);
  put(credit, "usage", 1_000_000, "card");
  put(debit, "usage", 1_000_000, "debit");
  expect(tip(b, "card-switch")?.amount).toBe(tax(credit) - tax(debit));
  b.items[0]!.pay = "debit";
  expect(tip(b, "card-switch")).toBeUndefined(); // 신용으로 내도 문턱 안에서 대체된다.
});

it("지난해 카드는 누락 자료만 안내하고 새 소비를 권하지 않는다", () => {
  const threshold = tip(worker(), "card-threshold", "2028-01-15")!;
  expect(threshold.action.type).toBe("upload");
  expect(threshold.steps.join()).not.toContain("체크카드로");
});

it("간소화 교육비와 학원 카드 내역이 겹칠 수 있으면 추가 절세액을 단정하지 않는다", () => {
  const b = worker();
  b.answers.youngerChildren = 1;
  put(b, "educationChild", 1_200_000);
  b.items[0]!.source = "hometax";
  put(b, "usage", 1_200_000, "card");
  Object.assign(b.items[1]!, { source: "receipt", name: "가상피아노학원" });
  expect(tip(b, "academy")?.amount).toBeNull();
  b.items[0]!.amount = 3_000_000;
  expect(tip(b, "academy")).toBeUndefined();
});

it("무주택 확인에 딸려 온 청약 공제를 월세·전세대출 절세액으로 또 세지 않는다", () => {
  const b = worker();
  put(b, "housingSavings", 3_000_000);
  b.answers.noHouse = null;
  const eligible = structuredClone(b);
  eligible.answers.noHouse = true;
  for (const [id, category, amount] of [["rent", "rent", 6000000], ["home-loan", "leaseLoan", 3000000]] as const) {
    const added = structuredClone(eligible);
    put(added, category, amount);
    expect(tip(b, id)?.amount).toBe(tax(eligible) - tax(added));
  }
  b.pays.push({ id: "x", kind: "other", date: day, docIds: [], payer: "가상", gross: 80_000_000, cost: 50_000_000,
    tax: 6000000, pension: 0, health: 0, employment: 0 });
  expect(tip(b, "rent")).toBeUndefined(); // 종합소득 7천만원 초과
  b.answers.noHouse = false;
  b.answers.mortgage = "no";
  expect(tip(b, "home-loan")).toBeUndefined();
});

it("연금과 기부를 함께 하면 결정세액 한도에서 멈추고 이미 채운 한도를 권하지 않는다", () => {
  const b = worker(25_000_000);
  const pension = tip(b, "pension")!, donation = tip(b, "hometown")!;
  expect(pension.amount! + donation.amount!).toBeGreaterThan(tax(b));
  expect(pension.steps.join()).toContain("함께");
  const before = tax(b);
  put(b, "hometown", 100000);
  expect(before - tax(b)).toBe(donation.amount);
  const remaining = tip(b, "pension")!.amount!;
  put(b, "retirementPension", 9000000);
  expect(before - tax(b)).toBe(donation.amount! + remaining);
  expect(tip(b, "pension")).toBeUndefined();
  expect(tip(b, "hometown")).toBeUndefined();
  b.answers.gross = 60000000;
  expect(tip(b, "pension")).toBeUndefined();
});

it("IRP 추가 납입은 합계로 덮어쓰는 직접 입력과 원본 금액을 구분한다", () => {
  const b = worker();
  put(b, "retirementPension", 2_000_000);
  b.items[0]!.source = "hometax";
  put(b, "retirementPension", 1_000_000);
  const offer = tip(b, "pension")!;
  expect(offer.steps.join()).toContain("700만원");
  const before = tax(b);
  b.items[1]!.amount = 7_000_000;
  expect(before - tax(b)).toBe(offer.amount);
});
