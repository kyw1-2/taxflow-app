# 2.4 화면을 고칠 때 본 사례

2026-12-30에 검색으로 찾은 주소들이다. 처음 125개(79와 84는 같은 글)에 전 화면 점검 때 130~210번을 더했다. 원문 전체가 아니라 검색 결과가 보여 준 발췌를 읽었다. 요점은 그 발췌에서 이 앱에 쓸 만한 것을 우리 말로 적은 것이다. 코드와 그림은 가져오지 않았다. 세금 계산의 근거는 여기가 아니라 [references-review.md](references-review.md)와 [evidence.md](evidence.md)에 있다.

## 바꾼 것과 이유

| 화면 | 바꾼 것 | 기댄 사례 |
|---|---|---|
| 홈 | 금액과 기한 바로 아래에 남은 질문을 둔다. 전에는 자료 목록과 올리기 아래에 있어 휴대폰 첫 화면에 보이지 않았다 | 7, 12, 23, 80, 95 |
| 홈 | 홈택스·카드사에서 받을 자료를 받은 것과 남은 것으로 나눠 버튼을 누르기 전부터 보인다. 다 받으면 한 줄로 줄인다 | 8, 11, 15, 27, 47 |
| 홈 | 끝난 자료와 계산 근거는 할 일보다 아래에 접어 둔다 | 30, 47, 106 |
| 자료 | 올리기, 홈택스에서 받기, 직접 적기를 한 줄로 모아 거래가 먼저 보인다 | 54, 60, 68 |
| 신고서 | 신고 전에 남은 일을 줄마다 누르는 목록으로 바꾸고, 꼭 할 일과 골라서 할 일의 굵기를 다르게 했다 | 27, 28, 36, 47 |
| 신고서 | 여러 파일 내려받기는 제목보다 큰 자리를 차지하지 않게 줄였다. 신고서 이름은 모두 보인다 | 83, 91, 103 |
| 설정 | 신고할 기간을 맨 위로, 가끔 쓰는 장부 옮기기를 아래로 옮겼다. 짧은 칸은 휴대폰에서 두 개씩 놓는다 | 105, 108, 121, 129 |

## 생김새: 토스 디자인을 따라 다시 짰다

토스가 공개한 디자인 문서와 토스 화면을 분석한 글을 읽고 색·글자·목록·버튼의 규칙을 정했다. 토스의 로고, 전용 글꼴, 아이콘, 부품 코드는 쓰지 않았다. 앱인토스용 부품은 앱인토스 서비스 안에서만 쓸 수 있어서 모두 직접 만들었다.

| 규칙 | 이 앱에서 | 읽은 곳 |
|---|---|---|
| 회색 바탕 위에 흰 카드, 테두리와 구분선 없음 | 모든 화면. 넓은 화면의 홈은 할 일과 계산을 두 칸으로 나눈다 | [색](https://tossmini-docs.toss.im/tds-mobile/foundation/colors/), [홈 화면 분석](https://velog.io/@wl3dms/TIL-%ED%94%BC%EA%B7%B8%EB%A7%88.-%ED%86%A0%EC%8A%A4%ED%99%88-%ED%81%B4%EB%A1%A0-%EB%94%94%EC%9E%90%EC%9D%B8) |
| 금액이 가장 크고 설명은 그 옆의 회색 글자 | 홈과 신고서의 금액 | [화면 규칙 분석](https://kdesignmd.com/designs/toss/), [글자 단계](https://tossmini-docs.toss.im/tds-mobile/foundation/typography/) |
| 파랑은 누를 수 있는 것에만. 진한 버튼은 한 곳, 나머지는 연한 버튼 | 자료 올리기만 진하고 홈택스·신고서 보기는 연하다. 들어온 돈의 금액은 예외로 파랗다 | [버튼](https://tossmini-docs.toss.im/tds-mobile/components/button/), [화면 규칙 분석](https://kdesignmd.com/designs/toss/) |
| 목록은 왼쪽 그림, 가운데 글, 오른쪽 값 | 거래, 공제, 파일, 절세 | [목록 줄](https://tossmini-docs.toss.im/tds-mobile/components/ListRow/list-row-overview/), [목록 줄의 구성](https://tossmini-docs.toss.im/tds-mobile/components/ListRow/list-row-components/) |
| 큰 버튼은 높이 56, 모서리 16 | 큰 버튼과 고르는 답 | [수치 정리](https://oh-my-design.kr/design-systems/toss) |

토스와 다르게 한 것: 파랑은 흰 글자가 잘 읽히도록 조금 진하게 했다. 글자는 16px보다 작게 쓰지 않는다. 한 화면에 일 하나씩 나누는 방식은 누르는 횟수가 늘어 쓰지 않았다.

쓰지 않은 것: 한 화면에 질문 하나만 두고 넘기는 방식(1, 89, 95)은 홈의 질문 카드에만 쓴다. 전체를 단계로 나누면 누르는 횟수가 늘어난다. 확인 창과 진행률 막대도 넣지 않았다.

## 사례

### 세금 신고 앱

- **1** [How TurboTax turns a dreadful user experience into a delightful one](https://www.appcues.com/blog/how-turbotax-makes-a-dreadful-user-experience-a-delightful-one) — 복잡한 신고를 한 번에 한 가지 일로 나눠 묻는다
- **2** [TurboTax Mobile - Tax Home](https://dribbble.com/shots/15672937-TurboTax-Mobile-Tax-Home) — 홈에서 지금 어디쯤인지 알고 원하는 곳으로 바로 간다
- **3** [HubSync SaaS UX Case Study – Extending Enterprise Workflows Tenscope](https://www.tenscope.com/case-studies/hubsync) — 휴대폰 화면은 데스크톱을 줄인 것이 아니라 따로 짠다
- **4** [The future of tax filing](https://imjiwoo.com/tt-vision) — 대신 채워 주고 사람은 확인만 하게 한다
- **5** [Taxfix onboarding redesign - Silvia Zerosi](https://www.silviazerosi.com/en/taxfix-onboarding-redesign/) — 첫 단계가 길면 떠난다. 약속을 앞에 둔다
- **6** [Sabrina Chan Portfolio Bench Tax Case Study](https://sabrinacly.com/work/bench-tax/) — 자료·질문·신고 상태를 한 창구에 모은다
- **7** [Improving TurboTax Completion Rate](https://www.elhamsep.com/projects/improving-turbotax) — 진행 상태에 따라 다음 갈 곳을 앞에 보인다
- **8** [Optimizing Tax Prep: Dynamic Document Checklist — MR](https://www.madisonread-designs.com/document-checklist) — 낼 자료를 사람마다 다른 체크 목록으로 보인다
- **9** [TaxRise Client Platform Tanvir Ahassan](https://www.tanvirux.com/work/taxrise-platform) — 고객이 거치는 순서 하나로 화면을 묶는다
- **10** [쩜 다르게, 쩜 쉽게, 쩜 많이 유도되는 페이지](https://brunch.co.kr/@2902c1f0270046b/26) — 환급액을 먼저 보이고 할 일을 뒤에 둔다
- **11** [SendTax filer experience · Holly Marie Gibbs](https://www.hollymariegibbs.com/work/sendtax-filer-web/) — “정확히 무엇을 올릴지”를 목록으로 안내한다
- **12** [Levy Home screen: tax app design · DraftScreens](https://draftscreens.com/templates/levy/screens/home) — 첫 화면은 “다음에 얼마를 내나” 하나에 답한다
- **13** [Emunah Kennard Portfolio - UX for EXPAT TAX Online Portal](https://emunahkennard.myportfolio.com/expat-tax) — 구역이 40개를 넘는 긴 입력은 사람을 지치게 한다
- **14** [IRS2Go case study — Shomitro Kumar Ghosh](https://www.shomitro.com/irs2go) — 할 일을 앱 밖으로 내보내지 않는다
- **15** [Ledgerly (concept) KudoCraft](https://kudocraft.com/work/customer-portal-dashboard) — “6개 중 4개 받음”처럼 받은 것과 남은 것을 함께 센다
- **16** [TaxAct](https://lauraknysak.com/taxact) — 중요한 설명은 도움말 뒤에 숨기지 않는다
- **17** [Taxfix Spain](https://www.dianaswebsite.com/work/taxfix-spain) — 세법 용어를 답하기 쉬운 질문으로 바꾼다
- **18** [Ruch — Portfolio](https://ruchithagk.com/index.php/elitenine/) — 내부 도구의 복잡함을 사용자에게 넘기지 않는다
- **19** [Taxfix Italian Tax Filing Landing Page CRO Breakdown](https://www.apexure.com/landing-page-examples/taxfix-landing-page) — 보안 설명과 예상 금액을 가까이 둔다
- **20** [Iknoor Rawal Portfolio](https://iknoor.me/t4-extraction) — 서류를 올려 칸을 채우는 길을 앞에 둔다
- **21** [Jack Willis Design](https://jackwillis.design/credit-karma) — 자기 세금을 이해하게 하는 것도 신고의 일부다
- **22** [‎Taxfix: Tax return for Germany App - App Store](https://apps.apple.com/ua/app/taxfix-tax-return-for-germany/id1163776422) — 서식 대신 쉬운 질문에 답하게 한다
- **23** [Product Tour — every screen of the real app — FinishTax](https://finish.tax/tour/) — 오늘 볼 것, 빠진 자료, 다음 기한을 한 화면에 둔다
- **24** [Muhammad Haseeb](https://linkedin.com/in/muhammad-haseeb-ux) — 안내 없는 메뉴와 전문 용어가 실수를 만든다
- **25** [월세 계약서 사진 찍으면 AI가 특약 분석…삼쩜삼, 사내 해커톤 아이디어로 월세지원센터 열었다 VS AI](https://vsai.kr/articles/1129949) — 가장 많이 쓰는 환급을 맨 앞에 둔다

### 할 일 목록

- **27** [Task list – GOV.UK Design System](https://design-system.service.gov.uk/components/task-list/) — 할 일 이름은 왼쪽, 상태는 오른쪽. 끝난 것과 남은 것이 바로 구분된다
- **28** [Complete multiple tasks – GOV.UK Design System](https://design-system.service.gov.uk/patterns/complete-multiple-tasks/) — 할 일과 순서를 보여 주되, 먼저 일 자체를 줄인다
- **29** [Tag – GOV.UK Design System](https://design-system.service.gov.uk/components/tag/) — 상태 표시는 상태가 여럿일 때만 쓴다
- **30** [Working as a community to iterate the task list pattern – Design in go](https://designnotes.blog.gov.uk/2023/12/15/working-as-a-community-to-iterate-the-task-list-pattern/) — 줄 전체를 누를 수 있게 하고 끝난 일은 눈에 덜 띄게 한다
- **31** [Task list - Design System](https://designsystem.gov.scot/patterns/task-list) — 긴 신청을 목록과 현재 상태로 나눈다
- **32** [Task list Nunjucks macro options – GOV.UK Design System](https://design-system.service.gov.uk/components/task-list/nunjucks/) — 끝난 상태는 꾸미지 않은 글자로도 충분하다
- **33** [Status tags in Task list pages - HMRC patterns for services - Design r](https://design.tax.service.gov.uk/hmrc-design-patterns/status-tags-in-task-list-pages/) — 상태를 “완료”와 “미완료” 둘로 줄였다
- **34** [We’ve published the task list pattern – Design in government](https://designnotes.blog.gov.uk/2017/04/04/weve-published-the-task-list-pattern/) — 상태 이름은 확실하게 읽히는 말로 쓴다
- **35** [Task List Ontario Design System](https://designsystem.ontario.ca/components/detail/task-list.html) — 한 일과 남은 일을 같은 목록에서 보인다
- **36** [Task list Agriculture Design System](https://design-system.agriculture.gov.au/components/task-list) — 목록은 필요한 입력으로 데려가는 길이다
- **37** [Task list examples - GOV Studio - GOV.UK](https://govstudio.design/examples/task-list) — 완료와 미완료만으로 목록이 읽힌다
- **38** [Task list](https://github.com/alphagov/govuk-design-system/issues/5990) — 화면 읽기 사용자에게도 통하는 상태 말을 고른다
- **39** [Direct File Design System Wiki ¶](https://docs.openfile.tax/en/latest/design/design-system.html) — 세금 신고 서비스도 정해 둔 부품만으로 화면을 짠다
- **40** [Complete multiple tasks – NHS digital service manual](https://service-manual.nhs.uk/design-system/patterns/complete-multiple-tasks) — 목록을 만들기 전에 서비스를 먼저 단순하게 한다
- **41** [Progress indicator Agriculture Design System](https://design-system.agriculture.gov.au/components/progress-indicator) — 몇 단계 중 어디인지와 남은 양을 보인다
- **42** [Admiralty Design System](https://designsystem.admiralty.co.uk/components/progress-tracker) — 순서가 있으면 단계 표시, 없으면 할 일 목록을 쓴다
- **43** [Atlassian Design System — OpenDesign Application Guide](https://open-design.ai/design-system-assets/DESIGN-atlassian.md) — 색은 뜻이 있을 때만 쓴다
- **44** [Task list - GOV.UK Components for Ruby on Rails](https://govuk-components.x-govuk.org/components/task-list/) — 아직 못 하는 일은 이유를 옆에 적는다
- **45** [Task List · VegaStack Design](https://design.vegastack.com/docs/components/task-list) — 사람을 기다리는 일은 그렇다고 말한다
- **46** [Task list page - Unified Design System - gov.cy](https://gov-cy.github.io/govcy-design-system-docs/patterns/task-list-page/) — 목록이 있으면 하던 일을 나눠서 할 수 있다
- **47** [Task list UX Pattern UX Patterns Guide](https://uxpatternsguide.com/patterns/task-list/) — 끝난 줄보다 손댈 줄을 강조한다
- **48** [Task list – NHS digital service manual](https://service-manual.nhs.uk/design-system/components/task-list) — 한 번에 못 끝내는 신고에 목록을 쓴다
- **49** [Task list · alphagov/govuk-design-system · Discussion #6251 · GitHub](https://github.com/alphagov/govuk-design-system/discussions/6251) — “안 봄”과 “보았지만 빠짐”은 다르다
- **50** [Task list Arabesque](https://design.arabesquelabs.com/docs/components/task-list/) — 이름은 링크, 상태는 그 옆의 짧은 말
- **51** [Task list - NotGovUK](https://not-gov.uk/components/task-list) — 상태는 색과 짧은 말을 함께 쓴다

### 장부 앱

- **53** [Found Free Bookkeeping for Small Businesses](https://found.com/bookkeeping) — 거래는 자동으로 나누고 사람은 확인만 한다
- **54** [Overview of the Transactions page – Help Center](https://support.waveapps.com/hc/en-us/articles/208621646-Overview-of-the-Transactions-page) — 거래 화면은 찾기·거르기·고치기가 중심이다
- **55** [Your Xero homepage – Xero Central](https://central.xero.com/0/article/Your-Xero-dashboard?userregion=true) — 홈은 요약과 할 일로 짠다
- **56** [The Bank workspace in Dext Dext Help Centre](https://help.dext.com/en/articles/105726-the-bank-workspace-in-dext) — 가져온 거래·명세서·계좌를 한곳에 나눠 둔다
- **57** [Guideline for Accountable users - Accountable](https://www.accountable.eu/en-be/help-center/guideline-for-accountable-users/) — 설정은 처음 한 번, 필요한 것부터 채운다
- **58** [How to switch your bookkeeping to Found Found](https://found.com/help/getting-started/how-to-switch-your-bookkeeping-to-found) — 다른 은행과 카드의 내역도 한곳에 모은다
- **59** [Accounting made easy – Help Center](https://support.waveapps.com/hc/en-us/articles/214250983-Accounting-made-easy) — 핵심 일은 분류 하나라고 분명히 말한다
- **60** [Overview of your Wave account – Help Center](https://support.waveapps.com/hc/en-us/articles/32453204338324-Overview-of-your-Wave-account) — 자주 하는 일은 어디서나 한 번에 시작한다
- **61** [Dext: Expense Tracker UI Breakdown ScreensDesign Showcase](https://screensdesign.com/showcase/dext-expense-tracker-app) — 처음에는 업종처럼 꼭 필요한 것만 묻는다
- **62** [Ledgent banking: accounts, cards and intercompany](https://ledgentbooks.com/banking) — 연결 대신 명세서를 올려도 된다. 상태를 함께 보인다
- **63** [ClearBooks Docs](https://clearbooks.xyz/docs) — 영수증을 넣으면 칸을 채워 두고 사람이 확인한다
- **64** [Ledgent product: the main screens in the app](https://ledgentbooks.com/product) — 앱이 볼 수 있는 것과 못 하는 것을 옆에 적는다
- **65** [Banking — LineLedger documentation — LineLedger](https://lineledger.com/docs/banking) — 확인할 거래는 따로 모아 두고 나중에 처리해도 된다
- **66** [Tour the Banking dashboard · EazeAccounts Docs](https://dev-docs.eazeaccounts.com/banking/tour-the-banking-dashboard) — 계좌별 상태와 확인할 거래를 함께 보인다
- **67** [Transactions screen · Billables](https://www.billables.app/library/screens/transactions) — 분류 제안과 남은 일을 거래 옆에 둔다
- **68** [How to use the Overview page in a business account Dext Help Centre](https://help.dext.com/en/articles/775265-how-to-use-the-overview-page-in-a-business-account) — 첫 화면은 주의가 필요한 일부터 보인다
- **69** [Xero Bank Reconciliation 2026: What The Screen Actually Does - Marc An](https://marcandrews.com/xero-bank-reconciliation-tutorial-uk-step-by-step-guide/) — 실제 화면을 열어 확인한 것과 아닌 것을 나눠 적는다
- **70** [To review screen · Billables](https://www.billables.app/library/screens/review-queue) — 확인할 것을 한 줄로 세우고 확신이 낮은 것을 보인다
- **71** [PeakBooks — Smart Bookkeeping](https://app.peakbooksapp.com/) — 비어 있을 때는 다음 행동 하나를 보인다
- **72** [The dashboard Financica Docs · Financica](https://financica.app/docs/dashboard) — 급한 일에는 고칠 곳으로 가는 길을 붙인다
- **73** [A&B ACCOUNTANCY XERO](https://abaccounts.co.uk/docs/Xero_User_Guide_AB.pdf) — 카드·대출도 같은 방법으로 자료를 가져온다
- **74** [quickbooks.intuit.com](https://quickbooks.intuit.com/content/dam/intuit/quickbooks/i18n/en/Australia/pdf/QuickBooks-Small-Business-User-Guide.pdf) — 홈은 요약, 회사 설정은 오른쪽 위에 둔다
- **75** [Work the inbox · LedgerIt](https://ledgerit.ai/docs/inbox) — 끝내지 못한 것은 짐작하지 않고 묻는다
- **76** [How UK Accountants Use Dext: What A Practice Account Shows](https://marcandrews.com/how-uk-accountants-use-dext-to-save-time-on-bookkeeping/) — 비용·매출·은행을 일의 이름으로 나눈다
- **77** [Dext And Xero 2026: Both Tested, The Pairing Not](https://marcandrews.com/how-to-use-dext-with-xero-uk-bookkeeping-automation-2026/) — 받은 자료는 읽는 중·확인할 것·준비됨으로 흐른다

### 국내 서비스와 문구

- **79** [토스의 8가지 라이팅 원칙들](https://toss.tech/article/8-writing-principles-of-toss) — 말은 분명하고 짧고 다음 행동을 알려야 한다
- **80** [토스 디자인 원칙, Easy to answer](https://toss.tech/article/insurance-claim-process) — 바로 답할 수 있게 물으면 떠나는 사람이 준다
- **81** [거꾸로 입력하는 가입 화면, 처음에 어떻게 떠올렸을까?](https://toss.tech/article/toss-signup-process) — 한 번에 한 칸씩 묻되 앞서 적은 것은 남긴다
- **82** [토스는 왜 단순함에 집착할까? - 금융이 알고 싶을 때, 토스피드](https://toss.im/tossfeed/article/importance-simplicity) — 인증과 입력이 많을수록 어렵다
- **83** [2초만에 불필요한 클릭 없애는 4가지 방법](https://toss.tech/article/4-ways-for-minimum-input) — 누르는 횟수를 줄이는 작은 배려가 쌓인다
- **84** [토스의 8가지 라이팅 원칙들](https://toss.tech/article/21022) — 어조보다 뜻이 먼저다
- **85** [토스 디자인 원칙 Value first, Cost later](https://toss.tech/article/21023) — 부담을 말하기 전에 얻는 것을 먼저 보인다
- **86** [토스가 금융을 더 쉽게 만드는 또 하나의 방법, UX Writing - 금융이 알고 싶을 때, 토스피드](https://toss.im/tossfeed/article/UXwriter-interview) — 일을 하지 않는 낱말은 지운다
- **87** [What makes a good product? - 금융이 알고 싶을 때, 토스피드](https://toss.im/tossfeed/article/tossproductprinciples) — 하나의 화면, 분명한 행동, 최소 기능
- **88** [시니어 사용자가 어려워하는 UX 5가지](https://toss.tech/article/senior-usability-research) — 작은 글씨와 숨은 버튼은 나이 든 사용자를 막는다
- **89** [UX 원칙 - One thing per page](https://brunch.co.kr/@chulhochoiucj0/31) — 작은 화면에서는 질문을 나누면 실수가 준다
- **90** [크고 복잡한 제품, 과감하게 갈아엎기](https://toss.tech/article/mydoc) — 기능이 늘면 순서를 다시 짜야 한다
- **91** [토스는 어떻게 금융을 쉽게 만들었을까?](https://brunch.co.kr/@uniher/18) — 고를 것이 많으면 결정이 늦어진다
- **92** [11화 잘 녹인 UX Writing, 열 구구절절 안 부럽다.](https://brunch.co.kr/@positive-kim/58) — 절차를 줄인 뒤에 문구를 줄인다
- **93** [한 화면에 하나만 묻는 이유 세컨드펭귄 블로그](https://secondpenguin.agency/blog/one-question-per-screen) — 긴 신청서보다 질문 하나가 덜 지친다
- **94** [요즘 잘 나가는 모바일 앱들은 문구를 어떻게 쓸까?](https://brunch.co.kr/@ifeelsunny/36) — 화면이 묻고 사용자가 답하는 대화처럼 쓴다
- **95** [토스의 UX 철학: One page - One thing Disquiet*](https://disquiet.io/articles/bBs9DB) — 한 화면에서 한 가지만 요청한다
- **96** [토스 디자이너들의 프로덕트 원칙](https://brunch.co.kr/@figmaster/8) — 3초 안에 답할 수 있게 묻고, 기억하기 힘든 것은 찾아 준다
- **97** [토스의 제품 문구에서 배우기 누르기 전에 결과를 알 수 있게 쓴다](https://motionlab.world/library/guides/korean-rewrite/platforms/toss.md) — 누르기 전에 결과를 알 수 있게 쓴다
- **98** [그냥 넘기던 약관, 제대로 이해하게 만들 수 있을까?](https://toss.tech/article/55787) — 단계를 줄이는 것보다 이해가 먼저일 때도 있다
- **99** [(UXD) ① 토스는 한 가지 질문만 남겼다 < 테크일반 < IT·과학 < 기사본문 - 블로터](https://www.bloter.net/news/articleView.html?idxno=26605) — 꼭 필요한 질문만 남긴다
- **100** [삼쩜삼 환급 광고, 평균 금액에 집계 기준 붙이고 '확정'으로 읽힐 표현 뺀다 - 플래텀](https://platum.kr/archives/302450) — 예상 금액은 확정으로 읽히지 않게 쓴다
- **101** [첫 UX writer는 무슨 일을 해야 할까](https://toss.tech/article/1st_uxwriter) — 문구 규칙은 실제 예에서 뽑는다
- **102** [삼쩜삼, 환급금 오인 막는다…광고 문구 852건 사전 검토](https://www.edaily.co.kr/News/Read?mediaCodeNo=257&newsId=03578486645683440) — “예상”과 “확정”을 분명히 나눈다
- **103** [토스 디자인 가이드: 컴포넌트와 화면을 단순하게 만드는 생각 Doyou's Blog](https://dustfactory.dev/blog/posts/toss-design-guide/) — 버튼은 다음에 일어날 일을 말한다

### 설정과 긴 입력

- **105** [Settings - Patterns - Material Design](https://m1.material.io/patterns/settings.html) — 자주 쓰는 설정을 위에, 드문 것은 묶어서 아래에 둔다
- **106** [Progressive Disclosure - NN/G](https://www.nngroup.com/articles/progressive-disclosure/) — 드물게 쓰는 것은 한 단계 뒤로 미룬다
- **107** [Forms Royal Navy Design System](https://design-system.navy.digital.mod.uk/patterns/forms) — 입력을 줄이고, 길면 쓰는 상황부터 살핀다
- **108** [Android settings design guidelines Android OS core topics Android](https://source.android.google.cn/docs/core/settings/settings-guidelines) — 설정과 지금 값을 한눈에 보이고 중요한 것을 위에 둔다
- **109** [Overview Forms Octopus Design System](https://www.octopus.design/latest/patterns/ui-patterns/forms/overview-CfFzgYY4) — 선택 항목과 이미 채운 구역은 접어도 된다
- **110** [Forms Carbon Design System](https://www.carbondesignsystem.com/building-blocks/core/patterns/forms) — 긴 입력은 묶음으로 나눈다
- **111** [Forms - Maersk Design System](https://designsystem.maersk.com/guidelines/forms/) — 필요한 것만 묻는다
- **112** [Essential Design Principles - WWDC17 - Videos - Apple Developer](https://developer.apple.com/videos/play/wwdc2017/802/) — 먼저 볼 것과 나중에 볼 것을 나눈다
- **113** [Form Page - Ant Design](https://ant-design.antgroup.com/docs/spec/research-form) — 설정은 바꾸면 바로 저장하거나 한 번에 저장하거나 하나로 통일한다
- **114** [Helsinki Design System Building forms](https://hds.hel.fi/patterns/forms/form-building/) — 긴 입력을 나누면 틀린 곳도 고치기 쉽다
- **115** [BEST PRACTICES FOR WEB FORM DESIGN](http://static.lukew.com/ui12_lukew_webforms.pdf) — 모두에게 필요하지 않은 선택은 필요할 때 보인다
- **116** [mongodb.design](https://www.mongodb.design/foundations/forms) — 처음 설정과 나중 설정은 다른 화면이다
- **117** [Progress easily U.S. Web Design System (USWDS)](https://designsystem.digital.gov/patterns/complete-a-complex-form/progress-easily/) — 긴 신청에서는 앞으로 갈 길을 보여 준다
- **118** [Interactions - Form - Infor Design System](https://design.infor.com/patterns/interactions/form/) — 꼭 필요한 칸을 먼저, 나머지는 접는다
- **119** [Forms Grafana Labs Design System](https://grafana.com/developers/saga/patterns/forms/) — 칸은 필요할 때 더한다
- **120** [Settings management Pajamas Design System](https://design.gitlab.com/patterns/settings-management) — 저장 방식은 바꾸는 일의 무게에 맞춘다
- **121** [Settings pages — essentials first, the rest on demand](https://docs.omniscio.com/library/settings-progressive-disclosure.html) — 설정은 가장 찾는 것 몇 개로 시작한다
- **122** [How to Improve App Settings UX Toptal®](https://www.toptal.com/designers/ux/settings-ux) — 기본 설정과 자세한 설정을 나눈다
- **123** [Designing forms - CFPB Design System](https://cfpb.github.io/design-system/guidelines/designing-forms) — 나누면 덜 길어 보이지만 오가는 일이 많으면 맞지 않는다
- **124** [PatternFly • Form](https://www.patternfly.org/components/forms/form/design-guidelines/) — 고른 답에 따라 필요한 칸만 보인다
- **125** [Forms](https://www.marigold-ui.io/patterns/user-input/forms) — 서로 상관없는 설정은 따로 묶는다
- **126** [Forms and settings · Raft Design System](https://raft-design.botiverse.build/patterns/forms/) — 모든 설정 줄을 같은 모양으로 그린다
- **127** [Form — UI Bible](https://ui.skylanex.com/form) — 설정은 칸마다 저장하고 그 자리에서 알린다
- **128** [Filling in the Blanks foreword by Jared Spool](https://theswissbay.ch/pdf/Gentoomen%20Library/The%20Actually%20Useful%20Programming%20Library/Design/Web%20Form%20Design%20Filling%20in%20the%20Blanks%20-%20Wroblewski%20-%20Rosenfeld%20%282008%29.pdf) — 주로 쓰는 것은 보이게, 나머지는 한 번 눌러서
- **129** [Progressive Disclosure: Examples from Xerox Star to GOV.UK](https://theconceptlibrary.com/concept/progressive-disclosure) — 많이 쓰는 기능을 첫 단계에 두고 실제 행동으로 확인한다

## 전 화면을 다시 점검해 바꾼 것

2026-12-30에 개인·사업자의 모든 화면을 390과 1280 너비로 찍어 하나씩 보고 고쳤다. 새로 찾은 주소는 130~210번이고, 앞과 같이 검색 결과의 발췌만 읽었다.

| 화면 | 문제 | 바꾼 것 | 기댄 묶음 |
|---|---|---|---|
| 홈 | 신고 기간을 바꾸려면 설정까지 가야 했다 | 금액 위에서 바로 고른다 | 세금 앱 |
| 홈 | 부가세 계산과 소득세 예상이 한 목록에 섞였다 | ‘다른 신고’로 나눴다 | 세금 앱 |
| 자료 | 거르는 칩이 화면 밖에 숨었다 | 줄을 바꿔 모두 보이고 확인할 것의 개수를 적는다 | 칩 |
| 자료 | 달마다 얼마인지 알 수 없었다 | 달 이름 옆에 판 돈과 업무에 쓴 돈을 적는다. 확인 전이거나 개인용인 거래는 더하지 않는다 | 거래 목록 |
| 자료 | 자료를 다 받았는데도 받는 방법이 계속 나왔다 | 받을 것이 남았을 때만 나온다 | 세금 앱 |
| 절세 | 지금 할 일과 조건을 볼 일이 섞였다 | 두 묶음으로 나누고 한 달 안에 끝나는 것은 남은 날을 붙인다 | 줄일 수 있는 세금 |
| 절세 | 금액을 모르는 줄에 모두 ‘조건 확인’이라고만 나왔다 | 금액 적기, 자료 올리기, 거래 확인처럼 할 일을 적는다 | 줄일 수 있는 세금 |
| 신고서 | 이름이 길어 휴대폰에서 옆으로 밀어야 했다 | 짧은 이름으로 모두 보인다. 공식 이름은 카드에 있다 | 칩 |
| 신고서 | PDF를 홈택스에 올리는 것으로 오해할 수 있었다 | 숫자를 복사해 옮긴다고 적고 홈택스 여는 버튼을 붙였다 | 세금 앱 |
| 신고서 | 휴대폰에서 복사할 숫자가 작았다 | 숫자 칸 전체를 누르고 금액과 세액을 나란히 둔다 | 입력칸 |
| 세법 찾기 | ‘접대비’처럼 흔히 쓰는 말로는 결과가 없었다 | 법에 적힌 말로 바꿔 찾고, 소득세·부가세 조문을 먼저 보인다. 자주 찾는 말을 누를 수 있다 | 결과 없음 |
| 설정 | 부가세 신고일이 기간이 아니라 계산에 쓰는 값인데 위에 있었다 | 계산에 쓰는 값으로 옮기고, 빈칸에는 적는 형식을 보인다 | 설정 |
| 가족 공제 | 켜고 끄는 표시가 ✓와 ＋라 뜻이 분명하지 않았다 | 스위치 모양으로 바꿨다 | 설정 |

### 세금 앱과 장부 앱의 사례

어려운 말을 풀고, 올릴 자료를 먼저 보이고, 남은 일을 한 곳에 모은다.

- **130** [Redesigning the Virtual Tax Organizer for 1-800Accountant](https://brewihongi.com/1-800accountant-tax-organizer-redesign)
- **131** [Redesigning a Tax Software for People Who Don’t Speak “Tax”](https://devanshu.framer.ai/work/ftj)
- **132** [TurboTax AI Agents: Product Case Study · Kaci Nguyen](https://www.kacinguyen.com/work/turbotax-ai-innovation)
- **133** [Scaling with Systems & Automation — Jacob Cotten](https://jacobcotten.com/uplinq/systems)
- **134** [Annual Taxes](https://josuedesigns.com/work/annual-taxes)
- **135** [Improving document collection completion for bookkeepers from 38% to 90%](https://alexyra.com/work/qblive)
- **136** [UX Design Case Studies & Projects · Twist Open UX](https://twistopen.in/project/repositax)
- **137** [Medium](https://medium.com/design-bootcamp/redesigning-a-tax-software-for-people-who-dont-speak-tax-97cdf0a228f0)
- **138** [Tax filing made simple: an online funnel redesign - MINDWORX](https://mindworx.net/tax-filing-made-simple-an-online-funnel-redesign/)
- **139** [Supplier Invoices · Jacopo Contin](https://www.jacopocontin.com/case-studies/qonto-supplier-invoices)
- **140** [Intuit Financial Expert Dashboard Web](https://feliciatu.design/intuit)
- **141** [Simplifying Tax Filing for 6M+ Indians · NetBramha Studios](https://www.netbramha.com/work/cleartax-design-case-study)

### 고르는 칩

휴대폰에서는 옆으로 숨기지 말고 줄을 바꿔 모두 보인다. 개수를 함께 적는다.

- **142** [Filter Chip: Design · Components · Design System · eBay Playbook](https://playbook.ebay.com/design-system/components/filter-chip)
- **143** [Tag chips and filter bars: overflow handling, wrap, scroll, selected states – cr](https://cr0x.net/en/tag-chips-filter-bars-overflow/)
- **144** [Chip · DX Playbook](https://dx-playbook.toyota-europe.com/cds/components/chip/)
- **145** [Chips · Components · Visa Product Design System](https://design.visa.com/components/chips/usage/)
- **146** [How to Design a Product Filter for an E-commerce Site: Sidebar vs Top Bar Patter](https://www.fatcowwebdesign.com/how-to-design-a-product-filter-for-an-e-commerce-site-sidebar-vs-top-bar-patterns/)
- **147** [Guidelines · Chip · Red Hat design system](https://ux.redhat.com/elements/chip/guidelines/)
- **148** [Wise Design - Chip](https://wise.design/components/chip)
- **149** [Chip: Usage](https://www.skyscanner.design/latest/components/chip/usage-H4bNCMyW)
- **150** [Chip — UI Bible](https://ui.skylanex.com/chip)
- **151** [Counted horizontal filter chips – HTML, CSS & JS component](https://dev-components.com/components/filter-chips-scroll-counts)
- **152** [Filter](https://www.marigold-ui.io/patterns/user-input/filter)
- **153** [Danny Skelley - Product Designer](https://dannyskelley.com/design-system/chips)
- **154** [Chips / Tags · Bugwise](https://bugwise.kairoom.dev/components/chips/)
- **155** [Chips — Usage · Volvo Cars Web Design System](https://designsystem.volvocars.com/web/components/chips/usage/)
- **156** [Chip selection UX Pattern · UX Patterns Guide](https://uxpatternsguide.com/patterns/chip-selection/)

### 달마다 묶은 거래 목록

달 이름 옆에 들어온 돈과 나간 돈의 합계를 둔다.

- **157** [Transaction history: finance app design · gluestack](https://gluestack.io/patterns/transaction-history)
- **158** [src/components/MTransactionList.vue](https://github.com/m3ui-vue/m3ui-vue/blob/main/src/components/MTransactionList.vue)
- **159** [LBG Online Statement page — UX Psych Design](https://www.thoughtfuldesign.online/lbg-statement)
- **160** [Patterns - Account history](https://www.svenskaspel.design/patterns/account-history)
- **161** [Marigold Transactions list screen: mobile banking app design](https://draftscreens.com/templates/marigold/screens/transactions)
- **162** [Transaction List — Free HTML CSS JS Snippet](https://webdevpuneet.com/ui-snippets/transaction-list/)
- **163** [Spending](https://cassdesigns.webflow.io/case-studies/cinch-financial/spending)
- **164** [Pocket dashboard · Flow](https://flow.donta.io/screens/dashboard/pocket)
- **165** [Hysab Kytab: Finance App UX · Muhammad Maavia](https://mmaavia.com/case-hysab-kytab.html)
- **166** [vise-app/app/(tabs)/transactions.tsx](https://github.com/passionchips/vise/blob/main/vise-app/app/%28tabs%29/transactions.tsx)
- **167** [Billfold Transactions list screen: digital wallet app design](https://draftscreens.com/templates/billfold/screens/transactions)
- **168** [src/components/tabs/transactions-tab.tsx](https://github.com/kalmux1/kalcy/blob/main/src/components/tabs/transactions-tab.tsx)
- **169** [TransactionList · Quillo UI](https://quillolang.org/components/transaction_list/)
- **170** [Transactions - MX Documentation](https://docs.mx.com/products/experience/mobile/features/transactions)
- **171** [Tally Transactions list screen: budget app design](https://draftscreens.com/templates/tally/screens/transactions)

### 설정과 입력칸

관련된 값은 한 묶음으로, 칸 너비는 들어갈 값의 길이에 맞춘다.

- **172** [Settings panel · Borneo Design System](https://nexbooth.app/docs/patterns/settings-panel)
- **173** [Forms › GOV.UK Elements › Styleguide](http://ministryofjustice.github.io/bower-playground/GOV.UK/forms.html)
- **174** [Saving · Primer](https://primer.github.io/design/ui-patterns/saving/)
- **175** [Settings page - Wallarm Design](https://design.wallarm.com/patterns/settings-page)
- **176** [GitHub](https://shoreline.vtex.com/components/select/best-practices)
- **177** [Form elements · Digital pattern library v1.27.2](https://www.st-andrews.ac.uk/dpl/1.27.2/patterns/form-elements/index.html)
- **178** [Settings](https://shopify.dev/docs/api/app-home/v1.0/patterns/templates/settings)
- **179** [Settings & Profile Standard · Development Standards](https://development-standards.infiwebsolutions.com/html/standards/frontend-settings.html)
- **180** [Form Design: Layout, Validation and Steppers for SaaS](https://joineryui.com/patterns/form-design)
- **181** [How to Build a Settings Page That Does Not Suck · Threshline](https://threshline.com/blog/settings-page-ux-design)

### 찾기와 결과 없음

찾은 말을 다시 보여 주고 다른 말을 바로 누르게 한다. 비슷한 말을 알아듣는다.

- **182** [Search results list - Design System](https://designsystem.gov.scot/patterns/search-results)
- **183** [Handling no results - Maersk Design System](https://designsystem.maersk.com/guidelines/search-filter-and-sort/handling-no-results/)
- **184** [5 Proven UX Strategies For "No Results" Pages – Baymard](https://baymard.com/research-articles/no-results-page)
- **185** [3 Guidelines for Search Engine "No Results" Pages - NN/G](https://www.nngroup.com/articles/search-no-results-serp/)
- **186** [Using Zero-Result SERPs to Teach Users to Search](https://www.tdcommons.org/cgi/viewcontent.cgi?article=4154&context=dpubs_series)
- **187** [GOOD SEARCH USER EXPERIENCE](https://redlink.at/docs/Redlink-2023-Good-Search-User-Experience.pdf)
- **188** [EmptyState](https://dev.wix.com/docs/wix-design-system/components/empty-state-component)
- **189** [Spell correction and query suggestion UX patterns · RelevantSearch.AI](https://relevantsearch.ai/patterns/spell-correction-and-query-suggestion-ux-patterns/)
- **190** [3 ways to optimize ‘no results’ search pages · Algolia](https://www.algolia.com/blog/ux/3-examples-to-help-you-transform-the-no-results-search-results-page)
- **191** [No results state (zero results) · pattern · vocab.design](https://vocab.design/no-results-state)
- **192** [Search Empty State UX: Design Useful No-Results Recovery](https://pixso.net/articles/search-empty-state-ux/)
- **193** [Search · Primer](https://primer.style/product/scenario-patterns/search/)
- **194** [The empty state hierarchy and graceful failure patterns · RelevantSearch.AI](https://relevantsearch.ai/patterns/the-empty-state-hierarchy-and-graceful-failure-patterns/)
- **195** [No Results UX: Turning Dead Ends Into Next Steps](https://figr.design/blog/no-results-ux)
- **196** [Design ‘No Results Found’ Pages that Get Results](https://uxbooth.com/articles/design-no-results-found-pages-that-get-results/)

### 줄일 수 있는 세금의 순서

지금 할 일과 조건을 볼 일을 나누고, 금액과 마감이 먼저 보인다.

- **197** [Direct File Design Guidelines & Processes](https://docs.openfile.tax/en/latest/design/guidelines-and-processes.html)
- **198** [Agastya Doolam — Product Designer](https://www.agastya.design/work/taxaly)
- **199** [Tax Checklist — Robin Kuang](https://www.robinkuang.com/project/checklist)
- **200** [Check a service is suitable – GOV.UK Design System](https://design-system.service.gov.uk/patterns/check-a-service-is-suitable/)
- **201** [Uswitch AI Product – Adrian Abacioaei – Designer](https://pencilage.co.uk/portfolio/uswitch/)
- **202** [Tax Deductions Checklist: Find Every Write-Off · Warren](https://www.heywarren.com/resources/tax-planning/tax-deductions-checklist)
- **203** [docs/design/Direct%20File%20Content%20Style%20Guide.md](https://github.com/IRS-Public/direct-file/blob/main/docs/design/Direct%20File%20Content%20Style%20Guide.md)
- **204** [Interactive guidance (in-page) - Design resources for HMRC — GOV.UK](https://design.tax.service.gov.uk/interactive-guidance/)
- **205** [CardFinder — NerdWallet — Charron Matthews](https://charronmatthews.com/artifacts/cardfinder)
- **206** [Deductsy — see what you'll owe, and how to owe less](https://deductsy.com/)
- **207** [Unifying the](https://ruchawairkar.com/work/unifying-ux)
- **208** [TAX-IMPLICATION PAYOFF ANALYSIS (US Patent Application 20190114721)](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/20190114721)
- **209** [IRS Direct File](https://taxpayer-rights.org/wp-content/uploads/2025/06/2025-14762.pdf)
- **210** [Year End Tax Checklist: an AI skill for personal finance · Murage](https://murage.ai/skills/year-end-tax-checklist)
