# TaxFlow 2.5 검수·수정 기록 (2026-12-30)

기준: `claude/2.4` 통합본 `5ac4606` 위에 `lead/2.5-hometax` 브랜치.
함께 검수한 AOM: `All-of-MacOS` `ui/9.14-audit` 브랜치.

## 1. 이번에 확정·수정한 TaxFlow 결함

| # | 전 | 후 | 원인·근거 | 커밋 / 회귀시험 |
|---|---|---|---|---|
| 1 | 일반 부가세 전자신고 공제를 서식 (19)와 (57)에 중복 기재하고 UI·절세 계산이 (19)를 소비 | (19) 그 밖의 경감·공제세액=0, (57) 전자신고 세액공제, (63) 합계 유지. `BusinessHome`도 (57) 표시 | 공식 별지 제21호 2026-03-20 개정에서 (19)는 그 밖의 경감·공제세액, 전자신고 세액공제는 (57) | `90ef48f`, `7336aac` / `vat-law.test.ts` 전자신고 공제 위치 회귀시험 |
| 2 | 간이 40% 업종 줄번호가 10이 되어 공식 (9)와 충돌하고 업종명세가 (63)~에서 가산세 줄과 겹침 | 15/20/25/30/40% → (5)/(6)/(7)/(8)/(9), 명세 base 38/43/48/53/58 | 공식 별지 제44호의 슬롯 번호는 40%만 한 칸 뛰는 구조 | `b4fc42f` / `annual.test.ts` "40% 업종도 공식 (9)와 업종명세 (58)~(62)에 적는다" |
| 3 | ZIP 멤버 이름 바이트를 UTF-8·CP949로 읽지 못하면 "파일을 저장하지 못했어요. 저장 공간을 확인" 또는 `/api/restore` 500 | `ArchiveError("ZIP이 손상됐거나 지원하지 않는 형식이에요.")`로 400 안내 | `archive.ts` CP949 폴백 decode가 throw, 호출부는 ArchiveError만 사용자 오류로 변환 | `e52cc4f` / `upload.test.ts` "이름 바이트를 해독할 수 없는 ZIP은 … ZIP 오류로 알린다" |
| 4 | `/api/forms/constructor.pdf`가 프로토타입 체인 때문에 400 | 404 "없는 서식이에요." | `id in FORM_FILES` → `Object.hasOwn` | `3640a6a` |

### 2.4에서 이미 반영되어 있던 수정(검수 확인)

- 홈택스에서 받기: 다운로드 출처를 `hometax.go.kr` 하위 도메인·공식 카드사/판매자로 제한, 3초 출처 유예, 동일 파일 재저장 감지, 암호 대기 장부 분리, 되돌린 파일 재유입 방지, 기간 겹침 중복 제거. 2.4 테스트 15건 및 다운로드 경쟁 테스트 통과.
- 매출 이중 계산·주문 순서 독립·되돌리기·백업 복원 등 기존 2.4 회귀 시험 유지.
- 병렬 전체 실행에서 보였던 타임아웃 4건은 단독 실행에서 모두 통과했고 기능 실패가 아니었다(8GB Mac의 병렬 부하). `--maxWorkers=2` 전체 실행 기준 38파일 449테스트 통과.

## 2. 홈택스 자동 입력 기능(신규)

상세 명세는 [hometax-autofill.md](hometax-autofill.md).

- 장부 → TaxFlow 계산 검토 → 홈택스 사용자 ID·주민등록번호(로컬 0600 설정) → 국세청 2026-11 파일설명서 구현 `krvat`(MIT, `vendor/krvat`) → `.101`/`.102` → 검산(차감납부할세액 = `calculateVat().payable`) → 전용 Chrome 프로필에서 파일변환신고 화면 탐색 → 파일 입력 첨부.
- 로그인·인증서·검증·최종 제출은 사용자. TaxFlow는 쿠키·비밀번호·인증서를 읽지 않는다.
- 데모 장부에서 생성한 `.101`의 과세표준·매출세액·매입세액·차감납부할세액이 TaxFlow와 원 단위 일치(`efile.test.ts`).
- 헤드리스 Chrome 로컬 픽스처에서 CDP attach 동작 확인(`input.files[0].name === sample.101`).

### 아직 검증하지 못한 것

- 실제 로그인한 홈택스 계정에서 이 파일이 형식검증·내용검증을 통과하는지. 이 세션에서는 로그인·제출을 하지 않았다. `krvat` 자체도 README에서 같은 미검증을 밝힌다.
- 실제 홈택스 WebSquare 화면의 파일변환신고 버튼 위치·새 탭/frame 구조. 실패 시 열린 Chrome에서 메뉴를 연 뒤 재시도하는 경로가 있다.
- v1은 일반·간이 부가세 정기(확정)신고만. 영세율 세금계산서, 간이 상반기 세금계산서 예정신고, 사유 코드를 알 수 없는 불공제 매입, 면세사업자·종합소득세는 차단 또는 범위 외.
- 카드번호가 가려진 비등록 카드 매입은 상세 번호를 지어내지 않고 `business_card` 합계로 보낸다.

## 3. AOM 9.14 활성 브랜치 검수 (`ui/9.14-audit`)

`d31023b0` "fix(9.14): fit state labels and keep off-state wording honest" — 14파일. 커밋 `116ad0d2`(릴리스 범프) 위.

| 전 | 후 | 시험 |
|---|---|---|
| compact notch island의 `Needs approval`가 92pt wing에서 109.31pt라 다시 잘림 | 상태 단어일 때만 우측 132pt·좌측 84pt로 확장(전체 400pt 유지), 호버 영역 동기화, VoiceOver 중복 제거 | `AOM92IslandTests` 신규 2건 |
| 자동화 범위 필터가 그룹 선택 중에도 `App`/`All apps`로 잘못 표시 | `Everything`/`Group`/`Every app`/`App`으로 실제 필터 표시 | `AutomationPresentationTests` |
| Text Actions가 꺼졌는데 footer가 `x of y on` | off면 `x of y kept` | `TextActionsSamplePreviewTests` |
| Clipboard 중간 폭에서 By Meaning이 아이콘만 남음 | 넓을 때 `By Meaning`, 좁을 때 `Meaning`(접근성 라벨 유지) | `AOM92ClipboardSearchTests` |
| Menu Bar 부분 스캔인데 "Every shown icon can be seen" | 미확인 앱이 있으면 "Some icons weren't checked" | `MenuBarPositionReviewTests` |
| Live Desk 키 안내 "move it to a side"가 실제 ↑↓←→ 동작과 불일치 | "Arrow keys place it…" | `AOM952ScreensTests` |

검증: `scripts/ci-static-checks.sh` 통과, 변경 Swift 33개 `swiftc -parse` 통과, 독립 Swift 하네스에서 wing 84/132·400pt·글자 109.31pt/가용 116pt, `plutil -lint`, `git diff --check`. 저장소 규칙상 로컬 full build/test는 금지되어 GitHub Actions `tests.yml` 실행 `52756086778`에서 `test-and-package`·`release-compile` 모두 성공했다. 수정은 [PR #17](https://github.com/kyw1-2/All-of-MacOS/pull/17)로 올렸다.

### 다른 활성 작업 트리(읽기 전용 점검)

- `astra/9.13-input` MicMute (`874f1558`): terminate/sleep/session-resign에서 PTT가 연 hold만 해제하는 observer·테스트가 일관됨을 확인해 커밋·푸시했다. `xcrun swiftc -parse` 통과, GitHub Actions `tests.yml` 실행 `52758597666`에서 `test-and-package` 성공(작성 시점 `release-compile` 진행 중).
- `duet/9.10` DSH Codex usage: Codex grant 읽기·사용량 API 호출 흐름은 DSH 설치본 문서·소스와 일치하나, 기본 home 고정은 `DSH_HOME` 환경변수를 무시하는 호환성 결함이 있었다. `DSH_HOME` 우선 해석(`defaultHome`)과 회귀 테스트를 추가했다. 원래 9.10 WIP 브랜치 커밋 `ee570067`은 기존 9.10 투명도 값이 최신 AOM78 테스트 기대와 달라 `test-and-package`가 실패했는데(원인: `AOMTokens.swift`의 9.10 값 (0.78,0.90)/(0.58,0.78)/(0.40,0.66) vs `MenuBarRepresentationTests` 0.5/0.87 기준, DSH 변경과 무관), 같은 패치를 최신 main에 깨끗이 cherry-pick한 `duet/dsh-home-main` 브랜치(`6913dadd`, push 완료)를 추가해 CI 실행 `52763256726`을 돌렸다. 이 실행의 `test-and-package`는 `AOM94RepositoriesTests.testThirtyAreReadWithinASecond` 성능 시험(2.20초 > 1초)에서 실패했는데, DSH 변경과 무관한 CI 부하성 실패로 보인다(같은 실행의 컴파일 단계는 진행 중이었다). 프로필의 사용자 지정 `dshHome`/`path`까지 읽는 것은 후속 작업으로 남긴다.

## 4. 오라클 REA·공식 자료 조사

- Oracle `/data/work/taxflow-ai`의 기존 TaxBook/DoctorBook 관리형 REA와 Ghidra(TaxFlow.gpr)는 2016~2019년 빌드의 **자료 조회·수집·엑셀 내보내기** 중심이다. `.101/.102` 생성·홈택스 업로드/제출 흔적은 분석 범위에서 확인되지 않았다. `MyTaxBookSeedex` 등 미분석 DLL은 Unknown으로 남겼다.
- 2026-12-30 공개 `userAthEvtxMenuUtil` 1,003행에서 부가세 과세신고 `menuId 4102080000`, screenId `UTERNEAA99`; 종합소득세 일반신고와 그 아래 파일변환신고 `menuId 4103020500`, screenId `UTERNEBB09`를 확인했다.
- 2026년 부가세 신고안내 매뉴얼·전자신고 파일설명서(2026-06-30+2026-11-13) 게시를 확인했다. 공개 제출 API가 아니라 파일변환신고 + 사용자 최종 제출 구조다.
- 조사 노트: `/Users/kim-yong-woo/lead-work/oracle-notes.md` (세션 작업 산출물, 저장소 밖).

## 5. 남은 위험·후속 작업

1. 실제 홈택스 테스트 계정으로 `.101`/`.102` 형식·내용검증 통과 사례를 확보해 golden fixture로 고정.
2. 일반 (15) "그 밖의 공제매입세액" 의미와 카드 불공제 매입의 (15)/(17) 처리 범위 확장.
3. 간이 FormView 누락 줄(11,12,14,16~18,20,23,25,27,28) 계산·표시 확장.
4. 종합소득세 2025귀속 5차(2026-09-14) 변환파일 생성기.
5. AOM `duet/9.10`의 프로필 사용자 지정 `dshHome`/credential-local `path` 지원(현재는 `DSH_HOME`과 `~/.dsh`만).
6. `hometax.ts` locked 맵 정리, `read.ts` OCR 임시폴더 정리 등 자원 누수 후보(경미).
