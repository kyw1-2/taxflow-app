# TaxFlow 실용 기능 전수 기회 검토 및 구현 명세
2027-01-02 KST · 현재 코드 기반 개선 제안 · 1~4차 완료 기반 `1725b602196ed3f6d7c91394956475de3daecea5` 및 5차 변경 검토

## 1. 결론: 도구 수보다 신고 흐름을 완결하는 것이 먼저다

TaxFlow는 이미 OCR, CSV/엑셀/PDF, 은행/카드 자료, 매출과 정산표, 종소세·부가세·면세/간이 서식, 공제와 장려금, 원본 재등록, 백업, 홈택스 파일 생성 지원과 공식 법령 검색을 제공한다. 따라서 같은 영수증 스캔 도구, 단순 세금 계산기, 월별 다운로드 알림을 새 기능이라고 중복 추천하지 않는다.

**가장 가치 있는 순서**: ① 실제 거래와 여러 증빙을 한 번에 대조하는 확인 작업대, ② 신고에 사용한 확정 판본과 이후 변경량 비교, ③ 파일 등록 전 열/금액/기간을 재검토하는 가져오기 미리보기. 이 세 가지는 사용자가 매번 거치는 작업의 재검토와 이중 합산 위험을 줄인다. 이후 입출금과 발생주의의 연결, 원본·판본 보존·자산원장·OCR 근거를 붙인다. ERP·급여대행·자동 홈택스 제출로 제품 범위를 무작정 넓히지 않는다.

## 2. 점검 범위 및 참조 증거

- 기준 Git의 직접 작성 백엔드: `packages/tax-core/src` 직하 34개 TS, `services/api/src` 직하 22개 TS, 합계 56개·17,371 물리적 줄(목록화 수치이며 모든 줄의 정확성 증명은 아님). 모델·계산·기간·증빙·입출금·OCR/표 파서·저장/복원·공식 법령 말뭉치·서식/Excel/PDF·전자신고 파일 준비의 기존 구조를 병렬로 비교했다. 화면은 `App.tsx`, 각 Home/Files/Forms/Law/Settings/Savings와 UI·API 연결 코드 기준으로 검토했으며 실제 Mac/VoiceOver/홈택스 접수 화면까지 실행 검증한 것은 아니다.
- **Oracle Ghidra 자료**: 권한 있는 기존 `rea` 파일명(깊이 5)과 40개 앱 catalog의 한정된 읽기 전용 확인에서 직접 유사한 세무/회계 앱 또는 TaxFlow의 Ghidra 자료를 발견하지 못했다. 따라서 Ghidra 구현을 바탕으로 세금 산식을 만들었다는 주장은 하지 않는다.
  - TextSniper, app 25: `full/25/0000100.tsv.gz`, 10000724c에서 `VNRecognizeTextRequest`, `customWords`, `usesLanguageCorrection`; 100007874의 `recognitionLanguages`. OCR의 도메인 어휘·언어 설정이라는 일반적인 설계 착안점만 사용한다.
  - ForkLift, app 33: `full/33/0022700.tsv.gz`, 100491280의 `NSFileCoordinator`; `full/33/0019900.tsv.gz`, 1003fd7c8의 `resourceValuesForKeys`, `NSURLVolumeIdentifierKey`. 파일 경로 외의 자원 식별·동시 변경 처리에 대한 착안점이다. 외부 앱의 실행 동작, 내부 세부 알고리즘, 동작 보장이나 코드 복제를 뜻하지 않는다.
  - [Apple Vision customWords](https://developer.apple.com/documentation/vision/vnrecognizetextrequest/customwords?language=_5), [Apple 파일 자원 식별 API](https://developer.apple.com/documentation/foundation/urlresourcekey/fileresourceidentifierkey). macOS 파일 식별값은 복사·다른 볼륨·다른 기기에서 영구 전역 ID가 아니므로 원본 내용 digest와 거래 ID의 보조 근거로만 쓴다.
- **실제 업무의 공식 근거**: [국세청 간편장부 작성요령](https://www.nts.go.kr/nts/cm/cntnts/cntntsView.do?cntntsId=7670), [국세청 부가세 신고 도움서비스·미리채움 안내](https://www.nts.go.kr/nts/na/ntt/selectNttInfo.do?nttSn=1355405), [국세기본법 제85조의3](https://www.law.go.kr/lsLinkProc.do?joNo=008503&lsClsCd=L&lsNm=%EA%B5%AD%EC%84%B8%EA%B8%B0%EB%B3%B8%EB%B2%95&mode=11), [같은 법 시행령 제65조의7](https://law.go.kr/LSW/lumLsLinkPop.do?chrClsCd=010202&lspttninfSeq=69912). 거래 발생일 기준과 지급·정산일을 분리하고, 원장과 원증빙을 보존·검색·검토할 수 있게 설계한다. 단지 앱 백업을 만든 것만으로 법정 전자 보관 요건을 충족한다고 안내하지 않는다.
- **유사 공개 제품의 검증 가능한 UX 참조**: [Xero Find & Match](https://central.xero.com/0/article/Reconcile-a-bank-statement-line-using-Find-Match?userregion=true), [Xero CSV 열 매핑](https://central.xero.com/0/article/Change-the-way-Xero-imports-CSV-bank-statements), [Xero 계좌 대조](https://central.xero.com/0/article/Reconcile-your-bank-account), [QuickBooks 거래 변경 이력](https://quickbooks.intuit.com/learn-support/en-us/help-article/audit-log/view-transaction-changes-audit-history/L7obVhic2_US_en_US). 공개 제품 화면 흐름/기능 설명만 참조하며 한국 세법이나 TaxFlow 현재 제공 기능과 동일하다고 주장하지 않는다.

## 3. 기능 우선순위와 실제 코드 차이

| ID | 추천 기능 / 사용자 행동 | 현재 보유 기능과 실제 차이 | 추천 순서 |
|---|---|---|---|
| TF-F01 | **증빙 대조 작업대**: 이번 신고에 실제로 포함된 결제·수입과 여러 원본을 한 화면에서 검토 | `Entry.sources`, `Pay.details`, `DeductItem.receiptProofs/purchases` 및 `FilesPage` 확인 필터가 존재하나 자료 형식마다 부분 대조, 보류·중복·확인 정보가 흩어져 있다. 업무별 공통 확인 상태·원천 금액과 대조 완료 총합을 제공한다. | P0 |
| TF-F02 | **신고 스냅샷과 차액**: 당시 내려고 만든 서식/증빙과 오늘 값 비교 | `Book.filed`, `PersonalBook.filed`는 신고했다고 사용자가 적은 금액과 키이며 계산에는 쓰지 않는다. immutable 신고판본의 규칙 버전·원단위 항목·원본 연결은 저장하지 않는다. 현재 신고 여부 자동안내를 중복 만들지 않는다. | P0 |
| TF-F03 | **가져오기 사전 검사/열 매핑**: 파일 읽기 → 계정·날짜·금액 열 확인 → 원장 반영 | `read.ts/table.ts/bank.ts/upload.ts`는 많은 파일을 자동 판독하고 실패/누락시트/제외 건수 안내가 있음. 실제 열 매핑 수정·사용자가 승인한 파일 해시/스키마 결합 dry-run 및 적용 전후 대조 총액이 없다. | P0 |
| TF-F04 | **정산/현금흐름 대조**: 카드·배달·은행 입출금과 매출/비용·미수금 연결 | `bank.ts`는 비용 출금과 입금 집계, `sales.ts` 정산/매출 중복 처리를 지원한다. 은행 원행은 모두 독립 자산으로 추적하지 않고 입금/부분 지급을 세무 원장과 연결하는 별도 상태가 없다. | P1 |
| TF-F05 | **변경 이력과 검증된 백업 복원 미리보기**: 무엇이 바뀌고 어떤 원본이 살아 있는지 | `store.ts` 단일 undo와 ZIP backup/restore, 5차 무결성 체크가 존재한다. 사용자가 보는 거래 변경 히스토리, 신고판본과 원본 보관 확인, 복원 전 영향차 확인이 부족하다. | P1 (F02 의존) |
| TF-F06 | **OCR 근거 보기 / 도메인 글로서리**: 인식된 금액·귀속일을 원본 위치와 대조 | `read.ts`에서 좌표 단위 인식 후 텍스트 줄로 정리, `extract.ts`에서 필드 추출과 검토 경고. 사용자에게 각 금액의 정확한 페이지/영역·표 셀 위치와 후보를 연결하고 숫자 자동 확정을 별도로 차단하는 데이터 구조가 없다. Oracle OCR 참고. | P1 |
| TF-F07 | **사업자 자산·지급/귀속 전용 기록**: 비품·자동차의 취득/업무 사용 시작·처분/폐업과 상각 근거 | `assets.ts` 기존 거래 기반 계산, 감가·부동산·재고 일부 기능 있음. 독립 자산별 이력 및 과거 실제 공제액·세법상 상각 시부인과 검토 사유가 기록되지 않는다. 지급일·귀속 분리 1차 변경을 실제 지급기록과 연계. | P1 |
| TF-F08 | **계산 근거·연도 비교 작업대**: 왜 세금이 바뀌는지, 법 적용이 바뀐 항목 | `rates.ts/tax.ts/personal.ts`, 절세 안내의 법조문, `LawPage` 검색 및 연도별 답변 보존이 이미 있다. 새 기능은 추정의 근거·법 적용연도·소득/공제/감면의 구성요소·원본과 사용자 확인을 각 서식값에 연결하고, 다른 설정과 비파괴 비교한다. | P2 |
| TF-F09 | **지급·원천세·명세 연동 달력**: 지급 발생에서 명세 접수까지 연결 | 급여/원천세 집계와 기한 안내는 존재, 실제 지급별 귀속·제출·납부·접수 증빙 연결이 부족하다. | P1 |
| TF-F10 | **이월결손금 대장**: 발생·사용·잔액과 원 신고 근거 추적 | 공제 입력값이 있지만 발생연도별 사용·잔여 및 판본 관계 관리가 부족하다. | P1 (F02 의존) |

## 4. 구현 상세와 수용 기준

### TF-F01 · 증빙을 중심으로 하는 확인 작업대
- UX: 자료 탭에 새 만능 채팅을 넣기보다 기존 `확인할 자료` 필터를 **동일 거래 후보 묶음**으로 확장한다. 원본 두 장, 날짜/승인/금액이 같거나 다른 근거, 예상 산입액과 보류·취소 이유를 나란히 보여준다. 결정을 내리기 전에는 양쪽 모두 원본으로 남는다. 승인할 때 해당 거래, 현재 원본 버전, 차액을 명시하고 취소/수정 가능해야 한다.
- 데이터: `EvidenceRecord`(원본 docId+page/cell, 해시·시트·원래 날짜/귀속/지급일·통화/금액/원승인·검토상태), `MatchGroup`(복수 원본/대상 rowId, 겹침 근거, occurrence 수, 승인 revision, 사용자 결정). 기존 증빙 배열에서 legacy 연결은 unknown으로 읽고 강제 이전하지 않는다.
- 백엔드: `GET /api/reconcile?period=...`, `POST /api/reconcile/confirm`(현재 workspace revision, 후보 key, 실제 근거 및 의사결정), 사람이 승인한 근거의 삭제·변경은 기존 확인을 무효화. 자동 후보 선별은 세액 확정과 별개이며 생략한 원본 원행 개수/총액을 제공한다.
- 검증: 같은 월표/연간표/종이영수증 11,000원 중복은 한 번, 다른 승인/카드 두 건은 각각, 4,000원 부분취소·복수 파일·분할 지급·원본 단독 삭제와 되돌리기/백업에서 합계가 보존된다. 결제·업종·귀속이 불확실한 상태에서 자동 공제 금지. 과거 신규 원본이 나타나면 자동으로 기존 신고판본을 고치지 않는다.

### TF-F02 · 신고 스냅샷과 변경 비교
- UX: 신고서 화면의 기존 `신고했어요` 옆에 '이번 판본 저장'을 둔다. 사용자가 실제 낸 자료/준비한 초안/접수증을 구분하고, 이후 바뀐 신고서 줄과 증빙을 명시한다. 제출 여부는 사용자 입력 또는 실제 제공한 접수증에 근거하며 접수 자동 성공으로 표시하지 않는다.
- 모델: `FilingSnapshot{id,mode,taxKind,period,workspaceRevision,engineVersion,ruleVersion,formCells,sourceRefs,heldReasonIDs,status,createdAt,receiptDocId?,digest}`. 원본은 기존 저장소의 참조를 유지하고 같은 개인정보 원문을 무한히 복제하지 않는다. 스냅샷과 현재 원장은 분리.
- API: `POST /api/filing-snapshots`(확인한 판본), `GET /api/filing-snapshots/:id/diff`, 서식의 번호별 값·원본 해시·불일치 근거를 계산한다. 옛 `filed` 표시는 기존 금액만 보존하고 존재하지 않는 판본을 위조하지 않는다.
- 검증: V1의 30,000원에서 자료 하나가 바뀌어 현재 35,000원이 되면 V1은 불변, 정확히 5,000원과 해당 줄/자료를 표시. 원본 삭제 시 판본 연결의 상태를 밝혀 주고 사용자가 보관/삭제를 선택. 다른 연도/유형의 신고서와 섞이지 않는다.

### TF-F03 · 파일 가져오기 미리보기와 열 매핑
- UX: 기존 '올리기'를 유지하며 애매한 표만 미리보기 단계로 안내한다. 원래 표 행·날짜열·금액열·입금/출금·통화·시트별 읽지 못한 행/합계 차이를 표시한다. 정상 포맷은 기존처럼 빠르게 등록할 수 있다.
- 모델: `ImportPreview{fileHash,parserVersion,formatFingerprint,proposedMapping,sourceWindow,rawTotals,accepted/held/skipped/duplicates,workspaceRevision,expiresAt}`. 사용자 승인한 열 규칙은 계좌/자료 유형의 헤더 fingerprint가 동일할 때만 재사용. 원본과 계산에 쓴 행, 수정된 해석을 분리한다.
- API: 읽기 전용 preview를 시간 제한으로 생성하고 apply에는 file hash·revision·mapping hash를 전송한다. 서로 다른 파일·만료된 승인은 재검토. 동일 apply 요청을 재시도해도 이중 등록되지 않는다. 비밀번호/원본의 외부 전송을 요구하지 않는다.
- 검증: 열 순서 변경, 합계 행, 숨긴 음수, 천원 표기, 원화/외화 혼합, 날짜 누락, 복수 시트·헤더 변경·중간 취소에서 잘못된 자동등록 금지. preview 호출만으로 원장/undo/실제 파일 승인 상태를 바꾸지 않는다.

### TF-F04 · 정산·현금흐름 대조
- UX: 사업자 자료의 기존 거래와 별도로 '입금/출금 대조'를 제공. 매출 발생과 현금 입금의 날짜·차이를 월별로 보여 주고 결제/정산 수수료/부분 지급/미수 잔액을 연결. 세액과 현금잔액을 다른 지표로 표시한다.
- 모델: `BankStatementFact{id,docId,rowLocator,date,direction,amount,maskedAccount,linkStatus}`, `SettlementLink{factId,entryId,appliedAmount,feeEvidence?,confirmedAt}`. 은행 행은 세무 거래와 별도 저장, 원래 개수·합계를 대조. 계좌 이체를 기계적으로 매출/비용으로 만들지 않는다.
- 검증: 11,000원 발생 거래를 5,000+6,000원 입금으로 연결해도 매출을 두 번 계상하지 않음. 배달앱 정산금이 총 매출과 다를 때 수수료/환불 근거 없이 금액을 보정하지 않음. 개인계좌 이체·부분지급·연도 경계는 자동 귀속 판단하지 않는다.

### TF-F05 · 변경 이력 / 검증된 백업 복원
- UX: 기존 백업/복원 버튼 바로 아래 '검사만 하기'와 '최근 변경'을 둔다. 예상 문서/거래/금액과 보존·변경·누락 범위, 검사 시각/실패 이유를 보여준 뒤 명시적인 복원 선택. 오래된 검사가 새 장부에 그대로 적용되지 않는다.
- 모델: `ChangeEvent{scope,targetId,kind,at,beforeDigest,afterDigest,evidenceRefs,actorKind,reason}`, `BackupManifest{schemaVersion,mode,period,docHashes,optionalPreviewHashes,counts,generatedAt}`. 원문·개인식별자는 최소 저장, 액션 로그에 주민번호/계좌 원문/파일 내용을 중복 남기지 않는다. 앱의 세션/임의 보존 기간을 법정 보존 기간이라고 표시하지 않는다.
- API: backup 검증 결과와 restore plan revision을 구분, 실제 복원은 현재 원장과 대조한 뒤 단일 commit. 미리보기 유실과 필수 원본 손상은 구분. 유효한 해시와 결합한 작업 이력은 감사 편의를 위한 것이지 국세기본법의 법정 전자문서 보관을 인증하는 것은 아니다.
- 검증: 깨진 JSON/문서 연결, 누락 원본, 동일 길이 원본 변경, 틀린 preview, 이전 버전 백업, 복원 중 새 입력을 합성 자료에서 확인. 취소/실패 때 원장은 그대로, 이전 체크포인트를 임의 삭제하지 않는다.

### TF-F06 · OCR 근거·세무 어휘
- 현재 Vision에 한국어/영어와 언어교정은 설정돼 있으나 `customWords` 적용과 좌표에 근거한 영수증 값 확인은 확인되지 않는다. 표는 실제 시트/셀 위치, OCR은 페이지 및 normalized rectangle을 별도로 보존한다. `EvidenceField{docId,field,sourcePage/cell,rawText,bounds?,candidate,parserVersion,confirmed}`와 공개 세무 라벨 사전(예: 공급가액·세액·지원금)을 사용한다. 사람 이름·주민번호·카드번호·원문 거래 금액을 어휘 사전에서 배제한다.
- 사용자에게 원본상 후보 위치와 주변 값을 보여 주고 수정 값과 원본을 구별한다. 수정 내용을 다음 원본 검증의 근거로 사용할 수는 있어도 숫자를 임의 생성하지 않는다. OCR 엔진이 confidence를 제공하지 않으면 '미측정'으로 표시한다.
- 수용: 합성 스캔/PDF/셀 200+개, 동일 문서/엔진/version의 어휘 사용 전후 라벨·날짜·원단위 exact-match 및 잘못 자동 승인한 수를 비교한다. 과장 성능 목표 금지, 금액 근거가 약하면 보류한다. macOS Vision 실제 실행은 클라우드 확인 범위 밖이므로 승인된 Mac 시험으로 후속 검증한다.

### TF-F07 · 자산 생애주기와 지급/귀속 자료
- UX: 기존 장비/재고·임대 입력에서 '자산명세'로 연결한다. 취득·업무사용 시작·가액/공제 매입세액·과거 확정 상각·처분/폐업을 연도별로 표시하고 서식에 연결. 지급자료의 지급일과 소득 귀속연도·실제 원천징수 근거도 한 곳에서 확인.
- 모델: `AssetRecord{entryRefs,acquiredOn,inServiceOn,dispositionOn,costBasis,vatEvidence,method,lifetime,priorConfirmedDepreciation,yearAdjustments,legalRuleVersion}`. 출처 없는 법정 내용연수와 과거 실공제액을 만들지 않는다. [5차 폐업상각 교정](depreciation-closure-2027.md)의 한정된 범위를 확장 검토하되 근거 없이 다른 방법을 확정하지 않는다.
- 수용: 합성 취득/부분 사용/폐업/연도 이동/수동확인/처분/전기 확정액을 따로 처리, 매입세액·비품 가액·소득세 경비·서식 줄이 일치. 감가상각률·시부인·잔존/감면은 적용연도와 명시 법 근거를 검증한 것만 사용한다.

### TF-F08 · 서식 값의 근거와 시나리오 비교
- 현재 법령 검색/절세 안내 및 단순경비율·기준경비율/가족 공제 비교와 혼동하지 않는다. **사용자가 왜 이 값이 나왔는지 직접 추적 가능한 읽기 전용 비교**를 더한다.
- 모델: `RuleVersion{id,article,sourceURL,authority,effectiveFrom/effectiveTo,attributionRule,scope,checkedAt}`, `CalculationTrace{formID,line,amount,ruleIDs,inputRefs,assumptions,reviewRequired}`. 공식 원문 링크, 적용일, 증빙/수기/미확인 분리. 법령 말뭉치가 미조회/부분 상태라면 표시하고 현재 법처럼 단정하지 않는다.
- UX/API: 신고서 줄 클릭 → 원본·답변·적용연도·합계 구성 및 공식 근거. A/B 가정 비교는 읽기 전용 copy를 사용하고 확정 적용과 분리, eligibility unknown이면 예상액을 확정값으로 제시하지 않는다.
- 수용: 다른 귀속연도, 과세유형, 공제 제한, 2027 지급 시점 경계, 원천세 예외, 확인 미완료 상태의 합성 시나리오에서 근거와 계산이 일치. 비교만 실행할 때 장부가 바뀌지 않고 법적 해석을 만들어내지 않는다.

### TF-F09 · 지급·원천세·지급명세서 연동 달력 (P1)
- 현재의 급여 집계·원천세·일정 기능과 5차 폐업 지급명세 기한 보완을 재사용한다. 지급 대상자별 실제 지급일/귀속기간/지급명세 제출 근거의 연결을 추가하여 연말·연초 지급 혼동을 줄인다.
- 모델: `PayEvent{id,payeeRef,employmentClass,attributionPeriod,paidOn,gross,nationalTax,localTax,evidenceRefs,ruleVersion,reviewState}`, `StatementTask{period,kind,payEventRefs,statutoryDue,graceCondition,status,receiptRef}`. 개인 식별자료는 별도 권한 및 마스킹, 지급일·업종이 없으면 확인 대기.
- UX/API: 지급 자료를 원천징수, 납부, 간이/연간 지급명세서, 접수결과와 연결한 달력. 법정 제출기한과 조건부 가산세 특례를 구분하고 수동 확인을 기록한다. 실제 HomeTax 로그인을 자동화하거나 자료를 전송하지 않는다.
- 법 근거: [소득세법 제128조](https://www.law.go.kr/lsLinkCommonInfo.do?chrClsCd=010202&lsJoLnkSeq=1033409869), 제164조·제164조의3 및 [국세청 연간·간이 지급명세서 안내](https://www.nts.go.kr/nts/cm/cntnts/cntntsView.do?cntntsId=239032). 2027 월별 의무 및 유예 등은 적용일/직원 유형/규칙 검증 후 표시한다.
- 수용: 2026 폐업시 월말·공휴일 순연, 연도 경계의 동일 귀속 다른 지급, 부분지급, 지급일·업종 불명, 실제 접수 미확인 합성 상황에서 잘못된 확정 세율·기한·접수 완료를 표시하지 않는다.

### TF-F10 · 이월결손금 발생·사용·잔액 대장 (P1)
- 현재 공제 입력값을 단순 대체하지 않고 그 값의 연도별 발생·이전 사용·잔액·확정 근거를 추적하게 한다. 배분 대상 소득 및 미사용 잔액 확인 전에는 공제를 임의로 확정하지 않는다.
- 모델: `LossCarryforward{id,originYear,originIncomeClass,confirmedAmount,sourceSnapshot,ruleVersion,carryforwardEnd?,state}`, `LossUse{lossID,filingSnapshot,claimYear,incomeClass,amount,status}`. 합계와 이미 확정된 사용액, 환입/경정 차액을 일치시킨다. 역사법을 확인하지 않은 연도는 만료일 null 및 검토 대기.
- UX/API: 발생 연도별 사용·남은 금액·증빙·기한을 한 화면에서 비교. 연도별 시뮬레이션은 읽기 전용, 실제 배분 확정은 명시적인 승인 단계 및 이전 신고 판본과 함께 보관.
- 법 근거: [소득세법 제45조를 포함하는 2027년 시행 법령](https://www.law.go.kr/LSW/lsInfoP.do?ancYnChk=0&chrClsCd=010202&efYd=20270101&lsId=&lsiSeq=292829&urlMode=lsEfInfoR&viewCls=lsRvsDocInfoR). 발생연도별 적용법·경과규정·소득유형별 제한을 최초 구현 전에 별도 대조한다.
- 수용: 두 발생연도의 합성 결손금, 부분 사용, 이전 신고판본 경정/취소, 다른 소득유형, 중복 요청 및 오래된 미확인 역사법에서 잔액 및 원본이 일치하고 동일 손실을 중복 공제하지 않는다.

## 5. 단계별 출시·검증 계획과 5차 구현의 구분

1. 기반: F01·F03의 evidence/control-total 스키마 및 F02 immutable 신고 판본. 레거시 자료를 자동 확정하거나 원본을 지우지 않는 migration과 백업/restore round trip 먼저.
2. 검토 흐름: F05 변경 이력 및 복원 사전검사, F04 정산/현금 대조, 사람이 승인하는 자료/금액 확인 작업대.
3. 확장: F06 실제 macOS OCR 실험·좌표/셀 추적, F07 자산 전용 근거·F08 적용 법령 trace, F09 지급/명세 연동·F10 결손금 대장.

5차의 실제 코드는 **원본 보존/오류 내용 검증, 카드 증빙 교차 대조, 검증한 세법 경계 수정**에 한정한다. 위 TF-F01~10은 다음 개발 명세이지 모두 실행 가능한 신규 기능이 아니다. 법정 유효일·세율·예외 조건과 실제 홈택스 접수는 공식 법령/국세청 최신 자료를 포함해 승인된 테스트를 별도 진행한다. 앱에서 사용자 자료를 외부 API로 기본 전송하거나 암호/계정 자격을 자동 관리하지 않는다. 공유 체험의 임시 보관과 사용자의 법정 보존 요구는 분리한다.
