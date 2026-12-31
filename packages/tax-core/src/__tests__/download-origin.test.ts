import { expect, it } from "vitest";
import { sourceOf, zoneUrls } from "../../../../services/api/src/hometax";

it("출처는 다운로드 주소의 호스트로 판단하고 쿼리·다른 사이트의 참조 주소는 제외한다", () => {
  for (const url of ["https://example.org/?url=https://hometax.go.kr/", "https://hometax.go.kr.example.org",
      "https://hometax.go.kr@example.org", "file:///https://hometax.go.kr/a"]) {
    expect(sourceOf([url, "https://hometax.go.kr/"], "홈택스.csv")).toBeNull();
  }
  expect(sourceOf(["blob:https://TET.HOMETAX.GO.KR/a"], "조회.xlsx")).toBe("hometax");
  expect(sourceOf(["https://hometax.go.kr/한글"], "신고.pdf")).toBe("hometax");
  expect(sourceOf(["https://www.ibk.co.kr"], "계좌.csv")).toBeNull();
  expect(sourceOf(["https://www.ibk.co.kr"], "카드.csv")).toBe("card");
});

it("Zone.Identifier의 HostUrl을 우선하고 URL이 없는 브라우저 표식만 참조 주소를 본다", () => {
  const zone = "[ZoneTransfer]\r\nZoneId=3\r\nReferrerUrl=https://www.hometax.go.kr/\r\n";
  const choose = (host: string) => sourceOf(zoneUrls(Buffer.from(zone+host)), "자료.xlsx");
  expect(choose("HostUrl=https://example.org/file")).toBeNull();
  expect(choose("HostUrl=about:internet")).toBe("hometax");
  expect(choose("")).toBe("hometax");
  expect(choose("Other=https://kbcard.com/\nHostUrl=https://card.kbcard.com/file")).toBe("card");
  expect(sourceOf(zoneUrls(Buffer.from("\ufeff[ZoneTransfer]\nhosturl=https://hometax.go.kr/", "utf16le")), "거래.csv")).toBe("hometax");
  expect(sourceOf(zoneUrls(Buffer.from("[Other]\nHostUrl=https://hometax.go.kr/")), "기타.csv")).toBeNull();
});

it("공식 판매자 주소의 표만 받는다", () => {
  for (const host of ["self.baemin.com", "store.coupangeats.com", "sell.smartstore.naver.com", "app.tosspayments.com"]) {
    const url = "https://" + host + "/reports";
    expect(sourceOf([url], "매출.xlsx")).toBe("seller");
    expect(sourceOf(["blob:" + url], "매출.csv")).toBe("seller");
    expect(sourceOf([url], "설명.pdf")).toBeNull();
    expect(sourceOf([url], "사진.zip")).toBeNull();
    expect(sourceOf(["https://other." + host], "매출.xlsx")).toBeNull();
  }
});

it("앱이 저장소 주소로 내려준 표는 누른 화면으로, 주소가 없는 파일은 이름으로 가린다", () => {
  const storage = "https://files.example.net/a.xlsx?sig=1";
  expect(sourceOf([storage, "https://self.baemin.com/orders"], "부가세.xlsx")).toBe("seller");
  expect(sourceOf([storage, "https://www.shinhancard.com/a"], "내역.xlsx")).toBe("card");
  expect(sourceOf([storage, "https://example.org/?u=https://self.baemin.com/"], "부가세.xlsx")).toBeNull();
  expect(sourceOf([], "홈택스 카드.xlsx")).toBe("hometax");
  expect(sourceOf(["about:internet"], "신한카드 이용내역.xls")).toBe("card");
  expect(sourceOf([], "신한카드 이용내역.pdf")).toBeNull();
  expect(sourceOf([], "사진.zip")).toBeNull();
  expect(sourceOf(["https://obank.kbstar.com/x"], "거래내역조회.xls")).toBe("card");
  expect(sourceOf(["https://www.kebhana.com/x"], "입출금 내역.xlsx")).toBe("card");
  expect(sourceOf(["https://obank.kbstar.com/x"], "환율표.xls")).toBeNull();
  expect(sourceOf(["https://kbstar.com.example.org/x"], "거래내역.xls")).toBeNull();
});
