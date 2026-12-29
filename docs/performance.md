# 성능 설계와 측정 기록

- 측정일: 2026-12-29
- 환경: MacBook 로컬, Headless Chrome, Node 26.13.1, production 빌드(`apps/web/dist`)를 Fastify가 정적 서빙

## 1. 설계 목표

- 첫 화면은 **AI 호출을 기다리지 않는다**.
- 첫 화면 데이터는 **한 번의 요청**으로 가져온다.
- 법령·규칙이 늘어도 기준일 조회가 전체 선형 탐색이 되지 않는다.
- 무거운 화면과 오버레이는 **필요할 때 로드**한다.
- 표·검색 입력은 입력 지연을 UI 스레드에 올리지 않는다.

## 2. 현재 구현에서 적용한 최적화

| 영역 | 방식 | 구현 위치 |
|---|---|---|
| 첫 화면 데이터 | `/api/bootstrap` 한 응답에 사례·평가·법령 카탈로그·기한·AI 모드를 포함 | `services/api/src/server.ts` |
| AI 분리 | 문서팩 생성·준비 평가 경로에 외부 AI 호출 없음. 도우미는 사용자가 열 때만 호출 | `services/api/src/assistant.ts`, `workbook.ts` |
| 규칙 시간축 | 세목별 인덱스 + 시행일 이진 탐색 + `(세목, 기준일)` 메모이제이션 | `packages/tax-core/src/rules.ts` `RuleIndex` |
| 상태 저장 | 단일 사례의 인메모리 스냅샷 + 원자적 파일 저장, 요청마다 전체 재파싱하지 않음 | `services/api/src/store.ts` |
| API 캐시 | TanStack Query `staleTime` 15초, mutation 성공 시 캐시 응답으로 즉시 교체 | `apps/web/src/state.tsx` |
| 검색 입력 | `useDeferredValue`로 거래 검색 필터링을 지연 | `apps/web/src/pages/TransactionsPage.tsx` |
| 목록 계산 | `useMemo`로 파생 목록·필터 결과 캐시 | 대시보드·증빙·거래·할 일 페이지 |
| 코드 분할 | 대시보드만 초기 로드. 나머지 6개 페이지는 route-level lazy, 모달·드로어·명령 팔레트는 열 때 로드 | `apps/web/src/App.tsx`, `AppShell.tsx` |
| 정적 자산 | 파일명 해시가 있는 `/assets/*`는 1년 immutable, HTML은 no-cache | `services/api/src/server.ts` |
| 그래픽 | 차트 라이브러리 없이 SVG 진행 링·CSS 막대 사용 | `components/ui.tsx`, `app.css` |
| 문서 생성 | 외부 서비스 없이 로컬 ExcelJS로 12시트 생성 | `services/api/src/workbook.ts` |

## 3. 실측 결과

### API

`GET /api/bootstrap`을 로컬에서 순차 100회 측정:

| 지표 | 값 |
|---|---:|
| 평균 | 0.80 ms |
| p50 | 0.49 ms |
| p95 | 1.25 ms |

100회 반복에는 네트워크 지연이 없으므로 순수 로컬 처리 비용만 반영한다. 원격 서버·대용량 사례에서는 별도 측정이 필요하다.

### 첫 화면 로드

Headless Chrome, viewport 1440×1000, `networkidle` 기준:

| 지표 | 값 |
|---|---:|
| DOMContentLoaded | 86 ms |
| load | 97 ms |
| 리소스 수 | 7 |
| 초기 JavaScript (minified) | 366 KB + React chunk 123 KB |
| 초기 JavaScript (gzip 기준 빌드 리포트) | 113.2 KB + 40.2 KB = 153.4 KB |
| CSS (gzip) | 19.8 KB |
| Pretendard 폰트 자산 | 약 2.0 MB (전체 전송의 약 80%) |
| 초기 전송 합계 | 약 2.5 MB |

폰트가 초기 전송의 대부분을 차지한다. 한국어 가독성과 OS 간 일관성을 위해 번들했으며 `font-display: swap`으로 텍스트가 먼저 표시되게 했다. 오프라인 로컬 사용 비중이 높다는 점도 고려했다. 후속 최적화에서는 한국어·라틴 서브셋만 포함한 커스텀 `@font-face`로 약 0.3 MB를 줄이고, 폰트가 준비되기 전 시스템 폰트로 안정적으로 표시하는 A/B 측정을 할 수 있다.

### 페이지 코드 분할

프로덕션 빌드 결과, 초기 로드에는 다음 청크만 포함된다.

- `index`(앱 코어·대시보드·공용 컴포넌트)
- `react`

나머지는 각각 gzip 2~4 KB 수준의 lazy chunk로 분리된다.

- `TransactionsPage` 2.3 KB
- `RequirementsPage` 2.5 KB
- `EvidencePage` 2.4 KB
- `SettingsPage` 3.0 KB
- `DocumentsPage` 3.0 KB
- `UpdatesPage` 4.2 KB
- `UploadModal` 2.7 KB
- `AssistantDrawer` 2.4 KB
- `CommandPalette` 2.1 KB

### 테스트

`npm test`의 25개 세법 코어 테스트는 로컬에서 약 0.28초에 완료됐다. 3,000개 규칙을 세목별 시간축 인덱스에 넣고 2026년 기준 버전 3개를 조회하는 테스트를 포함한다.

## 4. 확장 시 병목과 대응

### 4.1 사례·증빙이 커질 때

현재 프로토타입은 단일 JSON 스냅샷과 파일 시스템을 쓴다. 실제 고객 사례가 수백 건, 거래가 수만 행으로 늘어나면 다음이 필요하다.

- SQLite + SQLCipher(로컬)로 정규화하고 `(case_id, txn_date, direction, evidence_type)`, `(case_id, counterparty_biz_number)` 인덱스를 둔다.
- 업로드 파싱은 HTTP 요청 스레드에서 분리한 백그라운드 잡으로 실행한다.
- 10,000행 이상 표는 페이지네이션·가상 스크롤을 적용한다.
- `useDeferredValue` 검색을 서버 측 FTS/필터로 이전한다.

### 4.2 세법·규칙이 수천 개가 될 때

- `RuleIndex`를 앱 시작 시 한 번 만들고 재사용한다. 평가기·문서 렌더러·UI가 같은 인덱스를 공유한다.
- 규칙팩은 세목별로 나눠 로드하고, `(rulepack_id, version, effective_date)`를 키로 결과를 캐시한다.
- 요구사항 평가는 `case_snapshot_hash + rulepack_version` 단위로 캐시하고, 사례가 바뀐 부분만 무효화한다.
- 월간 업데이트 영향 분석은 `provision → rule` 역색인으로 후보를 좁힌 뒤 시뮬레이션한다.

### 4.3 문서팩 렌더링

- 12시트·수백 행은 현재 로컬에서 즉시 생성된다. 수천 행 이상은 스타일 적용을 행 단위로 최소화하고, 스트리밍 쓰기 또는 템플릿 사전 컴파일을 사용한다.
- 동일 스냅샷·템플릿 조합으로 생성한 문서팩은 `(snapshot_hash, template_version) → artifact_hash` 캐시를 둘 수 있다.
- 수식 재계산·검증은 별도 잡으로 분리해 UI 응답을 막지 않는다.

## 5. 아직 측정하지 않은 것

- 10,000행 XLSX/CSV 파싱·매핑·중복 제거 시간
- 동시 사례 100개 이상의 메모리·디스크 사용량
- 실제 외부 AI 공급자의 추출 정확도·지연·비용
- Windows 10/11 패키징 후 콜드 스타트와 설치 크기

이 항목들은 후속 스프린트의 성능 게이트로 별도 측정한다. 현재 수치는 **로컬 프로토타입·데모 기준**이며 운영 SLA로 사용하면 안 된다.
