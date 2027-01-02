| 장부 칸 (사업자 Entry) | 계산 | 신고서 표·PDF | 신고 파일 | 확인·안내·기한 |
|---|---|---|---|---|
| date, dateMissing, check | inPeriod·inYear, 중복·보류 제외 | 일반 반기, 간이·면세·소득 연간 | 해당 기간만, 미확인 검사 | 원본 확인, vatPeriod·annualRange·incomeDue |
| direction, supply, vat, total | calculateVat·simpleVat·exemptStatus·calculateIncome | 일반 1·3~5·9·16~18·30, 간이 13·15·29, 현황 ①, 장부 13·22, 소득 19·37 | 매출·매입·납부액, 사업소득 명세 | 매출 규모별 기장·성실신고 기한, 예정고지·기한 후·신고 후 차이 |
| evidence, grossConfirmed, vatMissing, vatBlocked | 과세·면세, 매입 공제·의제매입 | 일반 44~46·53·85·89·90, 간이 37, 현황 ②③ | 계산서합계표·수령명세·불공제 | 증빙 확인, 본 신고 기한 |
| merchant, merchantNo, cardNo, registered | 거래처·카드별 합산, 임대료 추출 | 합계표, 전표 4·5·7·8, 임대 명세 | 거래처·미등록 카드 상세 | 번호·세입자 확인, 본 신고 기한 |
| electronic, issuedOn, sentOn | 발급 공제·지연 가산세 | 일반 58·65·66·29, 간이 20·28 | 전자분·그 외, 공제·가산세 명세 | 발급·전송일, 신고 기한과 대조 |
| use, account, serves, donation | 업무비·안분·상각·한도 | 일반 10·12·45·54, 장부 15·25~41, 소득 25 | 자산·공통매입·필요경비 | 용도 확인, 급여 원천세·지급명세서, 환급일 |
| gift (date·kind·market·incomeValue·basis·deducted·ordinary·ownRisk) | 재고 사용·증여 조정 | 일반 4, 장부 수입·비용 | 기타 매출 또는 보류 | 사용일 귀속, 재고 확인 |
| sales, bank, approvalNo, originalApprovalNo, partialRefund, separateSale | 매출·이체·취소 대조 | 반영된 줄만 위 칸에 합산 | 동일 | 겹침·원승인 확인, 거래일 귀속 |
| id, docIds, sources, manual, edited, amountEdited, evidenceEdited, electronicEdited, dateEdited, merchantNoEdited, reason | 원본별 복원·수정값 우선 | 계산 근거 → 거래 → 원본 | 원본 키는 내보내지 않음 | 확인 표시·삭제·되돌리기, 별도 기한 없음 |
| profile.taxpayer·openDate·closeDate, period, answers, tenants | 적용 기간·기납부·보증금 이자 | 서식 선택·기간, 일반 4·24, 간이 26, 소득 32 | 기간·임대·예납, 폐업 시 제한 | 신고·납부·폐업 기한, 휴일 보정 |
