import { expect, it } from "vitest";
import { addEntries, addManual, changeProfile, calculateIncome, calculateVat, createBook, entriesFromTable, needsCheck, parseTable, patchEntry, removeDoc, type Cell, type Book } from "../index";

const smart = ["세금신고기준일", "과세매출금액", "면세매출금액", "신용카드 매출전표", "현금영수증", "기타"];
const eats = ["주문번호", "Store ID", "매출인식 시점", "신용카드(판매)", "현금(판매)", "기타(판매)", "상점부담할인(판매)", "컵보증금(판매)",
  "신용카드(환불)", "현금(환불)", "기타(환불)", "상점부담할인(환불)", "컵보증금(환불)"];
const store = (taxpayer: Book["profile"]["taxpayer"] = "simplified") => {
  const b = createBook("2026-09-04");
  b.profile.taxpayer = taxpayer;
  return b;
};
function put(b: Book, rows: Cell[][], name: string) {
  const table = parseTable(rows, name);
  expect(table?.rows.length).toBeGreaterThan(0);
  return addEntries(b, entriesFromTable(b, table!.rows, name));
}

it("쿠팡이츠 판매에서 환불만 차감하고 상점할인·보증금·정산액을 더하지 않는다", () => {
  const b = store();
  put(b, [[...eats, "정산금액"], ["가", "A", "2026-09-03 14:24:22", 30000, 10000, 3000, 5000, 300, 5000, 0, 0, 0, 0, 33000],
    ["나", "A", "2026-09-04", 0, 0, 0, 0, 0, 0, -2000, 0, 0, 0, 0]], "쿠팡이츠.xlsx");
  expect(b.entries.map(e => [e.evidence, e.total])).toEqual([["card", 25000], ["cash_receipt", 10000], ["etc", 3000], ["cash_receipt", -2000]]);
  expect(calculateIncome(b).revenue).toBe(36000);
});

it("스마트스토어 월별 두 줄 머리글·안내문·합계와 취소, 결제수단별 과세 합산", () => {
  const b = store("general");
  put(b, [["안내"], ["세금신고일", "과세매출금액", "면세매출금액", "신용카드", "현금영수증", "기타"],
    ["", "", "", "매출전표", "", ""], ["2026.08", 55000, 0, 33000, 11000, 11000],
    ["2026년 9월", -11000, 0, -11000, 0, 0], ["합계", 44000, 0, 22000, 11000, 11000], ["※ 내려받기 안내"]], "스마트스토어.xlsx");
  expect(b.entries.map(e => e.date)).toEqual(["2026-08-31", "2026-08-31", "2026-08-31", "2026-09-30"]);
  expect(calculateIncome(b).revenue).toBe(40000);
  expect(calculateVat(b).lines["3"]).toMatchObject({ supply: 30000, vat: 3000 });
  expect(calculateVat(b).lines["4"]).toMatchObject({ supply: 10000, vat: 1000 });
});

it("과면세가 섞이거나 총액이 맞지 않는 줄은 근거가 있는 합계에 더하지 않는다", () => {
  const b = store("general");
  put(b, [smart, ["2026-09-03", 11000, 0, 11000, 0, 0], ["2026-09-04", 11000, 2000, 12000, 1000, 0],
    ["2026-09-05", 22000, 0, 11000, 0, 0]], "스마트스토어.csv");
  expect(calculateIncome(b).revenue).toBe(10000);
  expect(b.entries.some(e => e.check?.includes("면세"))).toBe(true);
  expect(b.entries.some(e => e.check?.includes("합계"))).toBe(true);
});

it("스마트스토어가 모두 면세로 적어 준 간이과세자의 매출은 과세로 센다. 과세가 섞인 자료와 다른 유형은 그대로 확인한다", () => {
  const head = [["세금신고기준일", "총 매출금액", "과세매출금액", "면세매출금액", "신용카드 매출전표", "현금영수증", "", "", "기타"],
    ["", "", "", "", "", "소득공제", "지출증빙", "발행 제외", ""]];
  const free = ["2026-11-02", 33000, 0, 33000, 11000, 10000, 1000, 0, 11000], taxed = ["2026-11-03", 11000, 11000, 0, 11000, 0, 0, 0, 0];
  const small = store("simplified");
  put(small, [...head, free], "부가세신고내역.xlsx");
  expect(small.entries.map(e => [e.evidence, e.total, e.vat, e.check])).toEqual([["card", 11000, 1000, undefined], ["cash_receipt", 11000, 1000, undefined], ["etc", 11000, 1000, undefined]]);
  const mixed = store("simplified");
  put(mixed, [...head, free, taxed], "부가세신고내역.xlsx");
  expect(mixed.entries.filter(e => e.check)).toHaveLength(3);
  const general = store("general");
  put(general, [...head, free], "부가세신고내역.xlsx");
  expect(general.entries.every(e => e.check && e.vat === 0)).toBe(true);
});

it("토스페이먼츠는 결제수단 상세와 소계를 한 번만 센다", () => {
  const b = store();
  put(b, [["조회기간", "2026년 9월"], ["구분", "결제수단", "합계"], ["신용·체크카드", "신용·체크카드", 21449], ["", "신용·체크카드 합계", 21449],
    ["현금영수증 발행분", "토스머니", 10000], ["", "네이버페이 충전포인트", -357], ["", "현금영수증 별도발급", 127833], ["", "현금영수증 발행분 합계", 137476],
    ["기타 (정규영수증 외 매출분)", "계좌이체", 700], ["", "토스포인트", 400], ["", "기타 합계", 1100]], "토스페이먼츠 부가세신고 자료.xlsx");
  expect(b.entries.map(e => e.total)).toEqual([21449, 137476, 1100]);
  expect(calculateIncome(b).revenue).toBe(160025);
});

it("포스의 실매출에는 이미 할인이 반영돼 있다", () => {
  const b = store();
  put(b, [["일자", "총매출", "할인", "실매출", "카드", "현금", "간편결제"], ["2026-09-02", 40000, 5000, 35000, 35000, 0, 0]], "토스포스 매출 리포트.xlsx");
  expect(calculateIncome(b).revenue).toBe(35000);
});

it("정산 파일의 입금액을 매출이나 매입으로 잘못 읽지 않는다", () => {
  for (const name of ["배달의민족 정산.csv", "쿠팡 정산.xlsx", "11번가 정산", "요기요 정산", "PG 정산"]) {
    const r = parseTable([["거래일", "상호", "금액", "수수료", "정산금액"], ["2026-09-01", "합성", 9000, 1000, 9000]], name);
    expect(r?.rows).toEqual([]);
    expect(r?.issue).toContain("부가세");
  }
});

const cardHead = ["순번", "승인년월", "자료구분", "건수", "매출액계", "신용카드 결제", "구매전용카드 결제", "비과세금액"];
const cardRow = (date: string, n: number) => [1, date, "신용카드 자료", 2, n, n, 0, 0];
const cashHead = ["거래년월", "거래건수", "총금액", "공급가액", "세액", "봉사료"];
it("홈택스 분기 표지·월별 카드 자료·하단 합계를 중복 없이 읽는다", () => {
  const b = store("general");
  put(b, [["신용카드 / 판매(결제)대행 매출자료 조회"], ["현금영수증 발행금액 제외"],
    ["순번", "승인분기", "자료구분", "건수", "매출액합계"], [1, "2026-3분기", "신용카드 자료", 4, 55000],
    cardHead, cardRow("2026-08", 33000), cardRow("2026-09", 22000), ["합계", "", "", 4, 55000, 55000, 0, 0], ["※ 안내"]], "홈택스.xlsx");
  expect(b.entries.map(e => [e.date, e.evidence, e.total])).toEqual([["2026-08-31", "card", 33000], ["2026-09-30", "card", 22000]]);
  expect(calculateIncome(b).revenue).toBe(50000);
});

it("홈택스 현금영수증 건별 발급·취소와 월 누계의 금액을 보존한다", () => {
  const b = store("general");
  put(b, [cashHead, ["2026-08", 50, 110000, 99995, 10005, 0], ["하반기 합계", 50, 110000, 99995, 10005, 0]], "현금영수증 매출내역누계.xlsx");
  put(b, [["발행구분", "매출일시", "공급가액", "부가세", "봉사료", "총금액", "승인번호", "발급수단", "거래구분", "용도구분", "비고"],
    ["일반", "2026-09-02 10:30:11", 10000, 1000, 0, 11000, "111111", "", "승인", "소득공제", ""],
    ["일반", "2026-09-03 10:30:11", 10000, 1000, 0, 11000, "111112", "", "취소", "소득공제", ""]], "내역.xlsx");
  expect(b.entries.map(e => [e.evidence, e.total])).toEqual([["cash_receipt", 110000], ["cash_receipt_personal", 11000], ["cash_receipt_personal", -11000]]);
  expect(calculateIncome(b).revenue).toBe(99995);
});

it("여신금융협회 가맹점 승인내역은 매입으로 뒤집히지 않는다", () => {
  const t = parseTable([["승인번호", "카드구분", "카드종류", "승인금액", "거래일자", "거래시간", "할부기간"],
    ["123456", "개인", "신용", 33000, "20260915", "112233", "일시불"]], "여신금융협회 승인내역.csv");
  expect(t?.unsure).toBe(false);
  expect(t?.rows[0]).toMatchObject({ direction: "sale", total: 33000, evidence: "card" });
});

it.each([true, false])("홈택스 카드와 배달앱은 따로 세고 겹친 현금영수증은 한 번만 세며 삭제하면 복원 (카드 먼저 %s)", first => {
  const b = store();
  const card = () => put(b, [cardHead, cardRow("2026-09", 110000)], "홈택스 카드.xlsx");
  const delivery = () => put(b, [eats, ["가", "A", "2026-09-08", 33000, 11000, 4400, 2000, 0, 0, 0, 0, 0, 0],
    ["나", "A", "2026-08-20", 5500, 0, 0, 0, 0, 0, 0, 0, 0, 0]], "쿠팡이츠.xlsx");
  for (const f of first ? [card, delivery] : [delivery, card]) f();
  expect(calculateIncome(b).revenue).toBe(163900);
  expect(b.entries.filter(e => e.check)).toEqual([]);
  put(b, [cashHead, ["2026-09", 7, 22000, 20000, 2000, 0]], "현금영수증 매출내역.xlsx");
  expect(calculateIncome(b).revenue).toBe(174900);
  removeDoc(b, "홈택스 카드.xlsx");
  expect(calculateIncome(b).revenue).toBe(64900);
  const cash = b.entries.find(e => e.check)!;
  patchEntry(b, cash.id, { confirm: true });
  expect(calculateIncome(b).revenue).toBe(75900);
});
it("월 합계와 일별 매출은 한 번, 다른 플랫폼과 다른 수단의 같은 금액은 각각", () => {
  const b = store();
  put(b, [smart, ["2026-09-08", 22000, 0, 11000, 0, 11000]], "일별.xlsx");
  put(b, [smart, ["2026-09", 22000, 0, 11000, 0, 11000]], "월별.xlsx");
  expect(calculateIncome(b).revenue).toBe(22000);
  put(b, [eats, ["가", "A", "2026-09-08", 11000, 0, 0, 0, 0, 0, 0, 0, 0, 0]], "쿠팡이츠.xlsx");
  expect(calculateIncome(b).revenue).toBe(33000);
  removeDoc(b, "월별.xlsx");
  expect(calculateIncome(b).revenue).toBe(33000);
});
it("업체가 다른 승인과 취소는 짝이 되지 않는다", () => {
  const b = store();
  put(b, [["거래일자", "매출금액", "거래구분", "승인번호"], ["2026-09-01", 11000, "승인", "123456"]], "홈택스 매출내역.csv");
  put(b, [["거래일자", "매출금액", "거래구분", "승인번호"], ["2026-09-02", 11000, "취소", "123456"]], "다른 가맹점 매출내역.csv");
  expect(b.entries[1]?.check).toBeTruthy();
});

it("배민 신고 매출과 매입 세금계산서는 주문금액과 수수료로 따로 계산", () => {
  const b = store("general");
  put(b, [["매출구분", "공급가액", "부가세", "합계"], ["기타매출", 9200, 920, 10120], ["카드매출", 800000, 80000, 880000],
    ["현금매출", 100000, 10000, 110000], ["배민만나서결제 카드", 10000, 1000, 11000], ["합계", 919200, 91920, 1011120]], "2026-09 배민 부가세 신고내역.xlsx");
  expect(b.entries.map(e => e.evidence)).toEqual(["etc", "card", "cash_receipt", "card"]);
  expect(calculateIncome(b).revenue).toBe(919200);
  expect(calculateVat(b).lines["3"]!.supply).toBe(910000);
  expect(calculateVat(b).lines["4"]!.supply).toBe(9200);
  put(b, [["작성일자", "상호", "공급가액", "세액", "합계금액", "품목명"], ["2026-09-30", "합성배달", 20000, 2000, 22000, "수수료"]], "배민 매입 세금계산서.xlsx");
  expect(calculateIncome(b).expenseTotal).toBe(20000);
});

it("배민 현장 현금은 현금영수증 발행을 단정하지 않고 반기 합계를 한 달에 넣지 않는다", () => {
  const h = ["매출구분", "공급가액", "부가세", "합계"];
  const r = ["배민만나서결제 현금", 10000, 1000, 11000];
  expect(parseTable([h, r], "배민 2026년 9월.xlsx")?.rows[0]?.check).toContain("현금영수증");
  expect(parseTable([h, r], "배민 2026년 상반기.xlsx")?.rows).toEqual([]);
});

it("건별 매출과 배달 주문은 날짜가 겹칠 때만 보류한다", () => {
  const b = store();
  put(b, [["거래일자", "매출금액", "승인번호"], ["2026-09-01", 11000, "123456"]], "가맹점 매출내역.csv");
  put(b, [eats, ["가", "A", "2026-09-02", 22000, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    ["나", "A", "2026-09-01", 11000, 0, 0, 0, 0, 0, 0, 0, 0, 0]], "쿠팡이츠.xlsx");
  expect(b.entries.filter(e => e.check).map(e => e.sales?.order)).toEqual(["나"]);
  expect(calculateIncome(b).revenue).toBe(33000);
});

it("같은 주문을 두 시트에서 읽어도 중복은 보류하고 다른 매장의 같은 번호는 보존한다", () => {
  const b = store();
  const rows = ["A", "A", "B"].map(id => ["가", id, "2026-09-02", 11000, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const entries = rows.flatMap((row, sheet) => {
    const table = parseTable([eats, row], "쿠팡이츠.xlsx")!;
    table.rows[0]!.sales!.sheet = sheet;
    return entriesFromTable(b, table.rows, "한문서");
  });
  addEntries(b, entries);
  expect(calculateIncome(b).revenue).toBe(22000);
  expect(b.entries.filter(e => e.check)).toHaveLength(1);
});

it.each([true, false])("기타매출과 같은 금액을 직접 적으면 보류하고 삭제하면 복원 (직접 먼저 %s)", first => {
  const b = store();
  const manual = () => addManual(b, { direction: "sale", date: "2026-09-05", merchant: "", total: 11000, evidence: "etc" });
  if (first) manual();
  put(b, [smart, ["2026-09", 22000, 0, 11000, 0, 11000]], "월별.xlsx");
  if (!first) manual();
  expect(calculateIncome(b).revenue).toBe(22000);
  removeDoc(b, "월별.xlsx");
  expect(calculateIncome(b).revenue).toBe(11000);
});

it("정산 안내 시트와 가맹점 이름 때문에 정상 카드 지출을 거절하지 않는다", () => {
  expect(parseTable([["부가세 신고 안내"]], "배민 2026.09.xlsx 안내")).toBeNull();
  const header = ["이용일자", "가맹점", "이용금액", "승인번호"];
  const row = ["2026-09-01", "합성 정산금액 서비스", 33000, "112233"];
  for (const file of ["카드 사용내역.csv", "쿠팡 카드 사용내역.csv"])
    expect(parseTable([header, row], file)?.rows[0]).toMatchObject({ total: 33000, direction: "purchase" });
  expect(parseTable([["거래일", "상호", "금액"], ["2026-09-01", "합성", 9900]], "입금 예정.xlsx")?.rows).toEqual([]);
});

it("조회기간이 한 달 안에 있을 때만 날짜 없는 배민 합계를 사용한다", () => {
  const report = (end: string) => parseTable([["조회 기간", "2026-09-01 ~ " + end], ["매출구분", "공급가액", "부가세", "합계"],
    ["기타매출", 10000, 1000, 11000]], "배민 신고자료.xlsx");
  expect(report("2026-09-30")?.rows[0]?.date).toBe("2026-09-30");
  expect(report("2026-10-01")?.rows).toEqual([]);
});

it("홈택스 승인년월 날짜 셀도 월 합계로 처리한다", () => {
  const r = cardRow("2026-09-01", 11000);
  const row = parseTable([cardHead, r], "홈택스.xlsx")!.rows[0]!;
  expect([row.date, row.sales?.month]).toEqual(["2026-09-30", true]);
});

it("옛 장부의 카드 매출도 새 플랫폼 월 합계와 대조한다", () => {
  const b = store();
  put(b, [["거래일자", "매출금액", "승인번호"], ["2026-09-01", 11000, "123456"]], "매출내역.csv");
  delete b.entries[0]!.sales;
  put(b, [smart, ["2026-09", 11000, 0, 11000, 0, 0]], "월별.xlsx");
  expect(calculateIncome(b).revenue).toBe(11000);
  expect(b.entries[1]?.check).toBeTruthy();
});

it("간이에서 일반으로 바꾸면 결제 합계를 직접 적은 매출처럼 나눈다", () => {
  const b = store();
  put(b, [cardHead, cardRow("2026-09", 11000)], "홈택스.xlsx");
  put(b, [eats, ["가", "A", "2026-09-02", 11000, 0, 0, 0, 0, 0, 0, 0, 0, 0]], "주문.xlsx");
  changeProfile(b, { taxpayer: "general" });
  removeDoc(b, "홈택스.xlsx");
  expect(b.entries[0]).toMatchObject({ supply: 10000, vat: 1000, total: 11000 });
  expect(needsCheck(b.entries[0]!)).toBe(false);
  expect(calculateIncome(b).revenue).toBe(10000);
  changeProfile(b, { taxpayer: "exempt" });
  expect(b.entries[0]).toMatchObject({ supply: 11000, vat: 0, total: 11000 });
});

it("주문번호와 금액이 연월처럼 보여도 매출 날짜로 쓰지 않는다", () => {
  const table = parseTable([eats.filter(k => k !== "매출인식 시점"),
    ["202609", "A", 11000, 0, 0, 0, 0, 0, 0, 0, 0, 0]], "쿠팡이츠.xlsx");
  expect(table?.rows).toEqual([]);
  expect(table?.issue).toContain("날짜");
  expect(parseTable([smart.slice(1), [202609, 0, 202609, 0, 0]], "스마트스토어.xlsx")?.rows).toEqual([]);
});

it("두 번 적힌 결제수단이나 매출 날짜를 임의 선택하지 않는다", () => {
  const table = parseTable([[...smart, "세금신고기준일"], ["2026-08", 11000, 0, 11000, 0, 0, "2026-09"]], "스마트스토어.xlsx");
  expect(table?.rows).toEqual([]);
  const home = parseTable([[...cardHead, "매출액계"], [...cardRow("2026-09", 11000), 22000]], "홈택스.xlsx");
  expect(home?.rows).toEqual([]);
});

const report = (card: number, cash: number, meet = 0) => [["매출구분", "공급가액", "부가세", "합계"], ["카드매출", card, card / 10, card + card / 10],
  ["현금매출", cash, cash / 10, cash + cash / 10], ...(meet ? [["배민만나서결제 카드", meet, meet / 10, meet + meet / 10]] : [])];
it.each(["general", "simplified", "exempt"] as const)("앱 결제는 홈택스 신용카드 자료와 겹치지 않고 현금영수증은 이미 들어 있다 (%s)", taxpayer => {
  const files: [Cell[][], string][] = [[[cardHead, cardRow("2026-09", 330000)], "홈택스 카드.xlsx"],
    [[cashHead, ["2026-09", 5, 55000, 50000, 5000, 0]], "현금영수증 매출내역.xlsx"],
    [[eats, ["가", "A", "2026-09-08", 33000, 11000, 4400, 0, 0, 0, 0, 0, 0, 0]], "쿠팡이츠.xlsx"],
    [report(100000, 20000), "2026-09 배민 부가세 신고내역.xlsx"]];
  for (const order of [files, [...files].reverse()]) {
    const b = store(taxpayer);
    for (const [rows, name] of order) put(b, rows, name);
    expect(b.entries.filter(needsCheck)).toEqual([]);
    expect(b.entries.filter(e => e.check).map(e => e.total).sort()).toEqual([11000, 22000]);
    const total = 330000 + 55000 + 33000 + 4400 + 110000;
    expect(calculateIncome(b).revenue).toBe(taxpayer === "general" ? total / 11 * 10 : total);
    // 홈택스 현금영수증을 지우면 앱이 발행한 몫만 다시 센다.
    removeDoc(b, "현금영수증 매출내역.xlsx");
    expect(b.entries.filter(e => e.check)).toEqual([]);
    expect(b.entries.reduce((n, e) => n + e.total, 0)).toBe(total - 55000 + 33000);
  }
});

it("가게 단말기일 수 있는 만나서 결제와 홈택스보다 큰 현금영수증은 묻는다", () => {
  const b = store();
  put(b, [cardHead, cardRow("2026-09", 330000)], "홈택스 카드.xlsx");
  put(b, [cashHead, ["2026-09", 5, 11000, 10000, 1000, 0]], "현금영수증 매출내역.xlsx");
  put(b, report(100000, 20000, 30000), "2026-09 배민 부가세 신고내역.xlsx");
  expect(b.entries.filter(needsCheck).map(e => e.total)).toEqual([22000, 33000]);
});

it("홈택스 대행 자료는 앱 자료와 함께 두 번 더하지 않는다", () => {
  const b = store();
  put(b, [cardHead, cardRow("2026-09", 330000), [2, "2026-09", "판매(결제)대행 자료", 3, 110000, 110000, 0, 0]], "홈택스 카드.xlsx");
  put(b, report(100000, 0), "2026-09 배민 부가세 신고내역.xlsx");
  expect(calculateIncome(b).revenue).toBe(440000);
  const agency = b.entries.find(needsCheck)!;
  expect(agency.check).toContain("배달앱");
  patchEntry(b, agency.id, { confirm: true });
  expect(calculateIncome(b).revenue).toBe(440000);
});

it("카드를 쓴 이용내역은 파일 이름에 쿠팡이나 정산이 있어도 지출로 읽는다", () => {
  for (const name of ["쿠팡 와우카드 결제내역.xlsx", "쿠팡와우카드.xls 정산내역"]) {
    const table = parseTable([["이용일자", "이용가맹점", "이용금액", "승인번호"], ["2026-09-01", "합성문구", 33000, "112233"]], name);
    expect(table).toMatchObject({ unsure: false, rows: [{ direction: "purchase", total: 33000 }] });
  }
});

it("A점 월 합계는 같은 금액의 B점 주문을 덮지 않는다", () => {
  const b = store();
  put(b, [eats, ["", "A", "2026-09", 11000], ["가", "B", "2026-09-02", 11000]], "주문.csv");
  expect(calculateIncome(b).revenue).toBe(22000);
});

it("월 합계 뒤에 올린 같은 승인 두 장은 합계를 지워도 한 건이고 면세 전환 후 세액도 복원하지 않는다", () => {
  const b = store("general");
  put(b, [cardHead, cardRow("2026-09", 11000)], "월.csv");
  for (const name of ["가", "나"]) put(b, [["거래일자", "매출금액", "승인번호"], ["2026-09-02", 11000, "123456"]], `여신금융협회${name}.csv`);
  removeDoc(b, "월.csv");
  expect(calculateIncome(b).revenue).toBe(10000);
  changeProfile(b, { taxpayer: "exempt" });
  removeDoc(b, "여신금융협회가.csv");
  expect(b.entries[0]?.vat).toBe(0);
});

it("같은 결제액의 월 합계 두 장이 세액만 다르면 먼저 올린 세액으로 신고하지 않는다", () => {
  const b = store("general");
  for (const vat of [999,1000]) put(b,[cashHead,["2026-09",2,11000,11000-vat,vat,0]],`현금영수증 매출${vat}.csv`);
  expect(b.entries.every(needsCheck)).toBe(true);
  removeDoc(b,"현금영수증 매출999.csv");
  expect(calculateIncome(b).revenue).toBe(10000);
});

it("만나서 결제는 가게 카드 합계와 같아도 묻고, 따로 판 돈이라는 답을 유지한다", () => {
  const b = store();
  put(b, [cardHead, cardRow("2026-09", 11000)], "월.csv");
  put(b, report(0,0,10000), "배민 2026-09.csv");
  const row = b.entries[1]!;
  expect(needsCheck(row)).toBe(true);
  patchEntry(b, row.id, {confirm:true});
  changeProfile(b, {taxpayer:"general"});
  expect(calculateIncome(b).revenue).toBe(20000);
});

it.each([[11000,-22000,true],[-11000,-22000,true],[-22000,-11000,false],[11000,11000,false]] as const)(
  "홈택스 현금영수증 %i와 앱 순액 %i의 부호·범위와 사본을 대조", (base,net,ask) => {
    const b = store();
    put(b,[cashHead,["2026-09",2,base,base*10/11,base/11,0]],"현금영수증 매출.csv");
    for (const copy of [1,2]) put(b,report(0,net*10/11),`배민 2026-09 (${copy}).csv`);
    expect(b.entries.some(needsCheck)).toBe(ask);
    expect(calculateIncome(b).revenue).toBe(base);
  });

it("확인한 대행 합계는 앱 카드와 기타를 합쳐 한 번만 대조한다", () => {
  const b = store();
  put(b, [cardHead,[1,"2026-09","판매(결제)대행 자료",2,33000,33000,0,0]], "대행.csv");
  put(b, [smart,["2026-09",33000,0,22000,0,11000]], "스토어.csv");
  patchEntry(b,b.entries[0]!.id,{confirm:true});
  expect(b.entries.some(needsCheck)).toBe(false);
  expect(calculateIncome(b).revenue).toBe(33000);
});

it("과세 전환 뒤 승인 사본을 또 올려도 나눠 둔 부가세를 원본 세액으로 보지 않는다", () => {
  const b = store("general");
  const copy = (id: string, vat?: number) => put(b, [["거래일자","매출금액","승인번호","부가세"],
    ["2026-09-02",11000,"123456",vat ?? ""]],`여신금융협회${id}.csv`);
  copy("가"); copy("나");
  changeProfile(b,{taxpayer:"exempt"});
  copy("다");
  expect(b.entries).toHaveLength(1);
  expect(b.entries[0]?.check).toBeUndefined();
  expect(b.entries[0]?.vat).toBe(0);
  changeProfile(b,{taxpayer:"general"});
  copy("라",999);
  expect(calculateIncome(b).revenue).toBe(10001);
  removeDoc(b,"여신금융협회라.csv");
  expect(calculateIncome(b).revenue).toBe(10000);
});

it("원본으로 확인한 환불은 다시 묻지 않고 환불액을 바꾸면 재대조한다", () => {
  const b = store();
  put(b, [["거래일자","매출금액","승인번호"],["2026-09-02",-11000,"123456"]],"여신금융협회.csv");
  const row = b.entries[0]!;
  expect(row.check).toContain("원승인");
  patchEntry(b,row.id,{confirm:true});
  changeProfile(b,{taxpayer:"general"});
  expect(row.check).toBeUndefined();
  expect(row.vat).toBe(-1000);
  patchEntry(b,row.id,{supply:-11000});
  expect(row.check).toContain("원승인");
});
