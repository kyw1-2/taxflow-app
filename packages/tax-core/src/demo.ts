import { addEntries, entriesFromTable } from "./ledger";
import { type Book, createBook } from "./model";
import { type PersonalBook, createPersonalBook } from "./personal";
import type { TableRow } from "./table";

/** 체험용 자료. 가게와 사람은 모두 지어낸 것이고, 사업자번호는 검증식에 맞지 않는 번호다. */
export function createDemoBook(today: string): Book {
  const book = createBook(today);
  book.demo = true;
  book.profile = {
    ...book.profile,
    name: "모퉁이커피", owner: "김하늘", bizNo: "123-45-67890", birth: "1994-05-12", openDate: `${book.period.year - 1}-03-02`,
    address: "대전광역시 유성구 예시로 12", bizType: "음식점업", bizItem: "커피전문점", taxOffice: "북대전", taxpayer: "general",
  };
  const year = book.period.year;
  const rows: TableRow[] = [];
  const day = (month: number, date: number) => `${year}-${String(month).padStart(2, "0")}-${String(date).padStart(2, "0")}`;
  const add = (month: number, date: number, merchant: string, total: number, evidence: TableRow["evidence"], direction: TableRow["direction"] = "purchase", extra: Partial<TableRow> = {}) => {
    const vat = Math.round(total / 11);
    rows.push({ date: day(month, date), merchant, direction, evidence, supply: total - vat, vat, total, hint: "", electronic: evidence === "tax_invoice" ? true : undefined, ...extra });
  };
  const wave = [0, 6, -4, 3, 9, 12, 5, 8, -2, 4, 10, 7];
  for (let month = 1; month <= 12; month += 1) {
    const up = wave[month - 1]!;
    add(month, 28, "카드 매출", 7_920_000 + up * 88_000, "card", "sale");
    add(month, 28, "현금영수증 매출", 1_100_000 + up * 11_000, "cash_receipt", "sale");
    if (month % 3 === 0) add(month, 20, "한빛기획", 880_000, "tax_invoice", "sale", { hint: "단체 케이터링" });
    add(month, 5, "새벽로스터스", 1_650_000 + up * 11_000, "tax_invoice", "purchase", { hint: "원두" });
    add(month, 1, "가온빌딩", 1_320_000, "tax_invoice", "purchase", { hint: "월세" });
    if (month !== 11) add(month, 15, "KT 통신요금", 55_000, "card", "purchase", { registered: true });
    add(month, 18, "한국전력공사", 231_000 + up * 2_200, "tax_invoice", "purchase", { hint: "전기요금" });
    add(month, 9, "우유대장 마트", 198_000 + up * 1_100, "card", "purchase", { registered: true });
    add(month, 12, "다이소 유성점", 33_000, "card", "purchase", { registered: true });
    if (month % 2 === 0) add(month, 22, "네이버 검색광고", 165_000, "card", "purchase", { registered: true });
  }
  add(8, 7, "봄날한식당", 77_000, "card");
  add(9, 11, "컴포즈커피 유성점", 13_200, "card");
  add(10, 3, "서대전주유소", 88_000, "card", "purchase", { registered: true });
  add(10, 21, "행복문구", 46_000, "simple_receipt", "purchase", { supply: 46_000, vat: 0 });
  add(11, 14, "모닝글로리", 27_500, "cash_receipt_personal");
  add(12, 2, "튼튼내과의원", 12_000, "card", "purchase", { supply: 12_000, vat: 0 });
  add(9, 25, "다온상사", 396_000, "cash_receipt");
  const known = rows.filter((row) => row.date <= today);
  const file = (id: string, name: string, type: "table" | "card_receipt", message: string, count: number) =>
    book.docs.push({
      id, name, ext: name.split(".").pop()!, size: 0, sha256: id, uploadedAt: `${today}T09:00:00.000Z`, type, status: "done",
      message, fields: [], entryCount: count, duplicateCount: 0,
    });
  const { added } = addEntries(book, entriesFromTable(book, known, "demo-1"));
  file("demo-1", "예시 자료.xlsx", "table", `거래 ${added.length}건`, added.length);
  book.answers.consumerFacing = true;
  return book;
}

export function createDemoPersonal(today: string): PersonalBook {
  const book = createPersonalBook(today);
  const { year } = book;
  book.demo = true;
  book.person = { name: "이서준", company: "(주)예시상사", companyNo: "", mobile: "", address: "" };
  book.answers = { ...book.answers, job: "employee", spouse: false, olderChildren: 0, youngerChildren: 1, newborn: 0, siblings: 0, elder: 0, disabled: 0, woman: false, single: false };
  const uploadedAt = `${today}T09:00:00.000Z`;
  const doc = (id: string, name: string, type: "wage_statement" | "year_end_bundle", message: string, entryCount: number) =>
    book.docs.push({ id, name, ext: "pdf", size: 0, sha256: id, uploadedAt, type, status: "done", message, fields: [], entryCount, duplicateCount: 0 });
  book.pays.push({
    id: "demo-pay", docIds: ["demo-p1"], kind: "yearly", date: `${year}-12-25`, payer: "(주)예시상사",
    gross: 46_000_000, tax: 1_560_000, pension: 2_070_000, health: 1_840_000, employment: 414_000,
  });
  doc("demo-p1", "원천징수영수증 예시.pdf", "wage_statement", "총급여 46,000,000원", 1);
  const item = (id: string, category: PersonalBook["items"][number]["category"], amount: number, pay: PersonalBook["items"][number]["pay"] = null) =>
    book.items.push({ id, docIds: ["demo-p2"], category, pay, date: `${year}-12-31`, name: "간소화 자료", amount, source: "hometax", reason: "홈택스 간소화 자료" });
  item("demo-i1", "usage", 11_200_000, "card");
  item("demo-i2", "usage", 6_400_000, "debit");
  item("demo-i3", "usage", 1_350_000, "cash");
  item("demo-i4", "transit", 620_000, "card");
  item("demo-i5", "market", 480_000, "card");
  item("demo-i6", "medicalFamily", 1_730_000);
  item("demo-i7", "insurance", 1_180_000);
  item("demo-i8", "pensionSavings", 1_200_000);
  item("demo-i9", "donation", 120_000);
  doc("demo-p2", "연말정산 간소화 예시.pdf", "year_end_bundle", "공제 항목 9개를 채웠어요.", 9);
  return book;
}
