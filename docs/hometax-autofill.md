# 홈택스 자동 입력(파일변환신고) 명세 v1

작성일: 2026-12-30 · 대상: TaxFlow 로컬 서버(macOS/Windows/Linux)

## 1. 목적과 범위

TaxFlow 장부의 부가가치세 계산 결과를 **국세청 홈택스 부가가치세 파일변환신고**에 자동으로 넣는다.
사람이 홈택스에 숫자를 옮겨 적지 않고, TaxFlow가 만든 공식 전자신고 파일(`.101` 일반, `.102` 간이)을
로그인된 Chrome의 `파일변환신고(회계프로그램)` 화면에 첨부하는 것이 이 기능의 핵심이다.

- 대상: 일반과세자·간이과세자의 **부가가치세 정기(확정)신고**
- 대상 아님(v1): 종합소득세, 원천세, 면세사업자, 수정·기한후·조기환급 신고, 법인
- 로그인·공동인증서/간편인증·최종 검증·제출·납부는 사용자가 열린 Chrome 창에서 한다.
  TaxFlow는 비밀번호·인증서·쿠키를 읽거나 저장하지 않는다.

## 2. 공식 근거(2026-12-30 확인)

- 국세청 『2026년 제1기 확정 부가가치세 신고안내 매뉴얼』: 로그인 → `세금신고` → `부가가치세 신고` →
  `부가가치세 과세신고(일반·간이·대리납부)` → 회계프로그램은 `파일변환신고`.
- 홈택스 공개 메뉴 API `https://www.hometax.go.kr/userAthEvtxMenuUtil`: 1,003개 메뉴 행에서
  - 부가세 과세신고 `menuId 4102080000`, `scrnId UTERNEAA99`, 화면 경로 `/ui/rn/z/UTERNAAZ0Z11.xml&itrfCd=41&...`
  - 부가세 화면 안의 `파일 변환신고(회계프로그램)` 선택지(별도 자식 메뉴 없음)
- 국세청 『부가가치세 전자신고 파일설명서』 2026-06-30 공지 + 2026-11-13 은행코드 추가(2026-12-01 게시).
- 공개 구현 `hyunki85/kr-vat-efile` v0.2.0(MIT, 2026-12-25): 위 설명서의 레코드 115/116개를 구현.
  TaxFlow는 이 구현을 `vendor/krvat`에 그대로 넣고 라이선스를 보존한다.

## 3. 데이터 흐름

```text
TaxFlow 장부(workspace.json)
  └─ businessForms(book) 검토: 필수 빈칸·원본 확인·예상치가 남아 있으면 중단
  └─ buildKrvatInput(book, settings, today)
       ├─ calculateVat(): 매출·매입·공제·예정고지
       ├─ groupInvoices(): 전자/종이 세금계산서 합계표, 면세 계산서
       ├─ cardSlips(): 카드 수령명세서
       └─ 사업장현황(premises, 설정한 경우)
  └─ vendor/krvat/run.py → krvat.build() → 사업자번호+작성일.101/.102
  └─ 요약의 차감납부할세액 == TaxFlow calculateVat().payable 인지 확인
  └─ DATA_DIR/efile/<파일명> (0600)
  └─ hometax-bridge: 전용 Chrome 프로필(~DATA_DIR/hometax-browser)로 홈택스 이동
       → 파일변환신고 화면 → input[type=file]에 파일 첨부(change 이벤트 발생)
  └─ 사용자가 Chrome에서 형식검증·내용검증·제출
```

## 4. 구성 요소

| 경로 | 역할 |
|---|---|
| `services/api/src/efile.ts` | 설정 파일, 필수값 검사, TaxFlow→krvat 입력 변환, 파일 생성 |
| `vendor/krvat/` | MIT 라이선스 krvat + 표준입출력 어댑터 `run.py` |
| `services/api/src/hometax-bridge.ts` | Node 내장 WebSocket CDP 클라이언트, 전용 Chrome 실행·탐색·파일 첨부 |
| `apps/web/src/ui/efile.tsx` | 설정 카드, 신고서 화면의 자동 첨부 버튼·결과 |
| `services/api/src/server.ts` | `/api/hometax/efile*` 로컬 전용 엔드포인트 |

### 4.1 설정 파일

`DATA_DIR/hometax-efile.json` (0600, 로컬 서버에서만 접근)

- `ownerIdNo`: 주민등록번호 13자리. 전자신고 헤더의 납세자번호. 응답·로그·명세서에 출력하지 않는다.
- `hometaxId`: 홈택스 사용자 아이디. 파일 헤더에 들어간다.
- `premises`: 사업장현황명세서(음식·숙박업 등 필수). `owned`, `tables`, `chairs`, `employees`, 선택 `floor_area_m2`.
- `simplifiedPreliminaryFiled`: 예약 필드. 현재 v1에서는 상반기 세금계산서가 있는 간이는 명시적으로 차단한다.

공개 API `/api/hometax/efile/settings`는 `ownerIdSet` 불리언만 돌려주고 주민등록번호 값을 돌려주지 않는다.

### 4.2 API

| 메서드·경로 | 동작 |
|---|---|
| `GET /api/hometax/efile/settings` | 설정 상태(주민번호 마스킹) |
| `PUT /api/hometax/efile/settings` | 설정 저장 |
| `POST /api/hometax/efile` | 파일 생성만 함. `{filename, bytes, summary, issues}` |
| `GET /api/hometax/efile/:name` | 생성된 파일 내려받기 (`^\d{18}\.\d{3}$`) |
| `POST /api/hometax/efile/upload` | 파일 생성 + Chrome에서 홈택스 파일변환신고에 첨부 |
| `POST /api/hometax/efile/open` | 전용 Chrome으로 홈택스 홈 열기 |
| `GET /api/hometax/efile/status` | Chrome 실행·CDP 연결 상태 |

모두 `SHARED=1` 공개 체험 서버에서는 404다. 파일 경로·URL을 클라이언트가 지정하지 않는다.

### 4.3 Chrome 브리지

- 전용 프로필 `DATA_DIR/hometax-browser`, 디버그 포트는 루프백 `127.0.0.1:9333`(환경변수로 변경 가능).
- 실행 파일 탐색: `TAXFLOW_CHROME_PATH` → macOS의 Chrome/Edge/Chromium/Brave → Windows/Linux 표준 경로.
- `Page.getFrameTree`의 모든 프레임에 격리 월드(isolated world)를 만들어 파일 입력을 찾는다.
  보이지 않는 입력은 누르지 않는다. 파일은 CDP `DOM.setFileInputFiles`로 첨부하고 `input`·`change`를 보낸다.
- `파일변환신고(회계프로그램)`·`파일 변환신고` 텍스트를 접근 가능한 DOM에서 먼저 찾아 누르고,
  없으면 현재 화면의 파일 입력을 직접 찾는다.
- 로그인 화면(`input[type=password]`)이 보이면 첨부를 중단하고 `needsLogin: true`를 돌려준다.
- **최종 제출·검증 버튼은 누르지 않는다.** 첨부 후 사용자가 금액을 확인하고 홈택스에서 제출한다.

### 4.4 오류 처리

| 상황 | 결과 |
|---|---|
| 과세기간 종료 전 | 파일 생성 중단(`과세기간이 끝난 뒤에 만들 수 있어요`) |
| 필수 프로필·원본 확인·질문 미완료 | 파일 생성 중단, 빠진 항목을 문구에 나열 |
| 주민번호/홈택스 ID 미설정 | 400 + 설정으로 안내 |
| 거래처 사업자등록번호 없음 | 400 + 거래처명 |
| 공제 못 받을 매입 사유 코드 불명 | 400 + 가맹점·날짜. 이유를 지어내지 않음 |
| 영세율 세금계산서 | v1 미지원 안내(홈택스 직접 작성) |
| krvat 규격 오류 | 400 + krvat 오류 메시지(파일 미생성) |
| Chrome 없음/CDP 실패 | 파일은 생성되고 첨부 결과 `ok:false` + 안내 |
| 홈택스 미로그인 | 파일은 생성되고 `needsLogin:true` + Chrome 유지 |
| 파일변환신고 화면 미발견 | `ok:false`, 열린 Chrome에서 메뉴를 연 뒤 재시도 안내 |

## 5. 계산 매핑

### 5.1 일반과세자

| krvat 입력 | TaxFlow 원천 |
|---|---|
| `period` | `book.period`(연도·반기), `stage: final` |
| `sales.tax_invoices` | `groupInvoices(book, "sale", "tax_invoice")`의 전자/종이 합계 |
| `sales.card_cash` | `calculateVat().lines["3"]` + 카드/현금영수증 매출 총액(gross) |
| `sales.other` | `calculateVat().lines["4"]` |
| `purchases.tax_invoices` | `groupInvoices(book, "purchase", "tax_invoice")` 전체(고정자산 포함) |
| `purchases.fixed_assets.other` | 매입 세금계산서 중 `account === "asset"` |
| `purchases.non_deductible` | `vatStatus().ok === false`인 매입 세금계산서, 사유 코드 03/04/05/06/08 매핑 |
| `purchases.cards` | `vatStatus().ok`인 카드·현금영수증 매입. 등록 카드·번호 가려진 카드는 `business_card` 합계로, 전체 번호가 있으면 `other_cards` |
| `credits.efiling` | `lines["19"].vat > 0` |
| `credits.card_sales` | `lines["20"].vat` |
| `prepaid.preliminary_notice` | `lines["24"].vat` |
| `exempt_invoices` | `groupInvoices(book, direction, "invoice")` 거래처별 |
| `premises` | 설정 값(있을 때만) |

### 5.2 간이과세자

- `sales.by_industry[0]`: `simpleVat(book)`의 `rate`, `invoice`(세금계산서 매출 총액), `slips`(카드·현금영수증 총액), `other = total - invoice - slips`
- `purchases`: 적격 매입(공급대가)을 세금계산서/카드로 나누고 적격하지 않은 매입은 `non_deductible`에 공급가액·세액 합계로
- `credits.card_sales = issueCredit`, `credits.efiling = filingCredit > 0`, `prepaid.preliminary_notice = prepaid`
- 상반기 세금계산서 매출이 있는 간이는 예정신고 내역이 필요하므로 v1에서 중단한다.

### 5.3 생성 후 검산

krvat 결과의 `summary["차감납부할세액"]`은 TaxFlow `calculateVat(book).payable`과 같아야 한다.
`packages/tax-core/src/__tests__/efile.test.ts`가 데모 장부에서 이 불변식을 검사한다.

## 6. 검증과 현재 한계

**검증됨**

- TaxFlow 데모 장부 → `.101` 파일 생성, 파일 크기 > 1,000바이트, 요약의 과세표준·매출세액·매입세액·차감납부할세액이 TaxFlow 계산과 일치.
- 2026-12-30 공개 홈택스 메뉴 API에서 부가세 과세신고 및 파일변환신고 경로 확인.
- krvat 0.2.0이 국세청 2026-11 파일설명서 기준으로 자체 테스트를 가진 MIT 구현임을 확인.
- `npm run typecheck` 통과.

**검증되지 않음(사용자 수용 전 확인 필요)**

- 로그인된 실제 홈택스 계정에서 v1 `.101` 파일이 **형식검증·내용검증을 통과하는지**는 이 세션에서 로그인·제출을 하지 않았으므로 미검증이다. krvat 자체도 README에서 같은 한계를 밝힌다.
- 실제 홈택스 화면에서 `파일변환신고(회계프로그램)` 텍스트·파일 입력이 어느 프레임에 있는지는 비로그인 상태로 확인할 수 없다. DOM 탐색이 실패하면 열린 Chrome에서 메뉴를 연 뒤 다시 시도하는 경로가 있다.
- 카드번호가 가려진 비등록 카드 매입은 상세 카드번호를 지어내지 않고 `business_card` 합계로 보낸다. 홈택스가 상세 수령명세서를 별도로 요구하면 검증 오류가 날 수 있다.
- 공제받지 못할 매입의 `vatBlocked` 사유가 일반 문구이면 자동 생성하지 않는다.

**다음 단계**

1. 실제 계정으로 `.101`/`.102` 형식·내용검증 통과 사례를 기록하고 회귀 fixture로 고정.
2. 종합소득세(2026-09-14 설명서 5차) 변환파일 생성기 추가.
3. 간이 예정신고·영세율·카드 상세 수령명세서·불공제 사유 UI 보완.
4. 국세청 파일설명서 개정 감지와 krvat 판본 갱신 절차 자동화.

## 7. 사용 방법

1. `사업자 설정 → 홈택스 자동 신고 설정`에서 주민등록번호·홈택스 아이디(음식·숙박업은 사업장 현황)를 한 번 저장한다.
2. `신고서 → 부가가치세 신고서`에서 `홈택스 창 열기` 후 열린 Chrome에서 홈택스에 직접 로그인한다.
3. `전자신고 파일 만들어 올리기`를 누른다. Chrome이 부가세 과세신고 화면의 파일변환신고로 이동해 파일을 첨부한다.
4. 열린 Chrome에서 형식검증·내용검증·금액 확인 후 **직접 제출**한다.

전제: Node.js 22.13+, Python 3.10+, Chrome/Edge. 패키지 릴리스에 `vendor/krvat`가 포함된다.
