| 자료 | 들어오는 길 → 읽기 | 선택한 장부에 남는 것 | 계산·안내에서 쓰는 곳 |
|---|---|---|---|
| 영수증 | 직접·ZIP → `readDocument` → `extractDocument` | 사업 `Entry.docIds`·`sources` / 개인 `DeductItem.receiptProofs` | 사업 비용·매입세액 / 개인 `itemStatus`·카드표 대조 |
| 카드 명세 | `parseTable` → `entriesFromTable` / `ingestPersonalTable` | 사업 승인·취소 줄 / 개인 연도별 공제 묶음과 `purchases` | 사업용 여부·누락 월 안내 / `reconcilePersonalCards`·`reconcileReceiptCards`로 사용액 중복 제외 |
| 은행 내역 | `bankPages` 또는 표 → `bankTable` | 사업 비용 이체 / 개인 월세 등 공제 후보 | 사업 `reconcileBank`는 계산서와 겹친 이체를 별도 보존하고 계산에서 제외, 카드 대금은 제외 사유 표시 |
| 세금계산서 | 낱장 `extractDocument` / 목록 `parseTable` | 사업 `ingestExtraction`·`addEntries`로 매출·매입과 원본 연결 | 부가세·소득세, `businessMaterials`의 매입 계산서 안내 |
| 홈택스 자료 | 수신·직접 → `ingestUpload` → `apply` | 같은 장부의 동일 파일은 SHA-256 대조, 다른 파일은 거래·지급·공제별 대조 | `refreshTables`로 원본별 확인 상태 갱신, 장부별 신고·절세 안내 |
| 간소화 PDF | `extractDocument` → `bundle` | 사업 `answers`·`applied` / 개인 귀속연도·항목·결제수단별 `bundleAmounts` | 사업 종합소득세 / 개인 `bundleIndex`로 중복 제외, `personalMaterials`로 수신 안내 |
| 엑셀·CSV | 직접·수신 또는 2.16 열 매핑 미리보기·확정 → `apply` → 시트별 `parseTable` | 거래·공제 줄과 원본, 매핑·복구용 `rowIds` | 위 자료별 계산과 같은 경로, 삭제 줄은 `recoveryPositions`, 백업은 `transfer.ts`에서 원본 ID 재연결 |
