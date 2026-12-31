# 2.7 개인 신고 화면을 만들 때 본 사례

2026-12-31에 검색으로 찾은 120개 주소다. 원문 전체가 아니라 검색 결과가 보여 준 발췌를 읽었다. 코드, 그림, 문구는 가져오지 않았다. 세금 계산의 근거로 쓰지 않았다. 근거는 [personal-law.md](personal-law.md)와 [hometax-autofill.md](hometax-autofill.md)에 있다.

## 바꾼 것과 이유

| 화면 | 바꾼 것 | 기댄 사례 |
|---|---|---|
| 신고서 | 모르는 값만 한 화면에서 묻고 저장한 뒤에는 단추만 남긴다 | 5, 12, 24, 27 |
| 신고서 | 주민등록번호를 왜 묻고 어디에 두는지 칸보다 먼저 말한다 | 41, 43, 45, 48 |
| 신고서 | 번호는 나누지 않은 한 칸으로 받고 줄표가 있어도 된다. 저장된 번호는 다시 보여 주지 않는다 | 41, 46, 47, 53 |
| 신고서 | 가족마다 제목이 붙은 묶음으로 나누고, 답한 인원만큼만 편다 | 61, 63, 65, 67 |
| 신고서 | 환급 계좌는 선택이다. 홈택스에서 등록할 수도 있다 | 42, 44, 50 |
| 홈·신고서 | 기한이 지나면 아직 신고하지 않았는지부터 묻고, 이미 했다면 경정청구라고 알린다 | 82, 83, 88, 99 |
| 홈·설정 | 자주 빠뜨리는 공제를 질문으로 묻는다 | 105, 111, 114, 119 |

## 환급 앱의 흐름

아는 값은 채워 두고 모르는 것만 묻는다. 결과 금액을 먼저 보여 준다.

1. [2천만의 환급서비스 - 삼쩜삼, 앱·모바일 UI·UX 포트폴리오 - 크몽](<https://kmong.com/portfolio/view/308086>)
2. [0→1 세금신고 서비스 런칭 — Savetax Direct Jay Pyo](<https://www.jaypyo.com/std>)
3. [(깊게 이해하기) 삼쩜삼 앱 서비스 분석](<https://velog.io/@jjoljjolla/3.3>)
4. [인터랙션 개선으로 매출 100% 성장 — Hidden Money Jay Pyo](<https://www.jaypyo.com/hm-02>)
5. [삼쩜삼 간편환급 원리 톺아보기](<https://blog.3o3.co.kr/230404-library/>)
6. [쩜 다르게, 쩜 쉽게, 쩜 많이 유도되는 페이지](<https://brunch.co.kr/@2902c1f0270046b/26>)
7. [삼쩜삼, AARRR 해적지표로 알아보기.](<https://brunch.co.kr/@e6b24f6f7c6949f/27>)
8. [Ep5. 빌런즈 인터뷰: 프로덕트 디자이너 편](<https://blog.3o3.co.kr/240716-culture-4/>)
9. [국민의 세무사](<https://www.plat.studio/work/taxmate>)
10. [삼쩜삼 UIUX 레퍼런스 유아이볼](<https://uibowl.io/name/%EC%82%BC%EC%A9%9C%EC%82%BC>)
11. [환급은 빠르게 디자인은 직관적으로, 세금환급 앱디자인](<https://brunch.co.kr/@loudsourcing/4603>)
12. [환급 동선 1단계로 압축한 삼쩜삼…'월세 사각지대' 정조준 산업일반 경제 기사본문 - 굿모닝경제](<https://www.goodkyung.com/news/articleView.html?idxno=293621>)
13. [삼쩜삼이 지난 2년간 걸어온 발자취 삼쩜삼 기술블로그 요약 - Velopers](<https://velopers.kr/post/5174>)
14. [국세청 적극행정 우수사례 ① 세금 신고부터 환급까지! 이렇게 개선했습니다 : 네이버 블로그](<https://m.blog.naver.com/ntscafe/223986750222>)
15. [버즈빌 앱 파헤치기(1) - '삼쩜삼', 세금 환급앱이 고객을 묶어두는 법](<https://www.buzzvil.com/resources/6EHPmVoQXhcwojVmF0yknw>)
16. [손택스가 홈택스 앱으로, AI 검색과 맞춤 세무 일정 10일 개통 - THE SHIFT](<https://theshiftkorea.com/news/60-%EC%86%90%ED%83%9D%EC%8A%A4%EA%B0%80-%ED%99%88%ED%83%9D%EC%8A%A4-%EC%95%B1%EC%9C%BC%EB%A1%9C-ai-%EA%B2%80%EC%83%89%EA%B3%BC-%EB%A7%9E%EC%B6%A4-%EC%84%B8%EB%AC%B4-%EC%9D%BC%EC%A0%95-10%EC%9D%BC-%EA%B0%9C%ED%86%B5>)
17. [덧셈 컴퍼니 종합 소득 세금 신고 사용 후기 feat. 국세청 손택스 원클릭 환급 대상이 아니에요](<https://newtoaster.com/entry/%EB%8D%A7%EC%85%88-%EC%BB%B4%ED%8D%BC%EB%8B%88-%EC%A2%85%ED%95%A9-%EC%86%8C%EB%93%9D-%EC%84%B8%EA%B8%88-%EC%8B%A0%EA%B3%A0-%EC%82%AC%EC%9A%A9-%ED%9B%84%EA%B8%B0-feat-%EA%B5%AD%EC%84%B8%EC%B2%AD-%EC%86%90%ED%83%9D%EC%8A%A4-%EC%9B%90%ED%81%B4%EB%A6%AD-%ED%99%98%EA%B8%89-%EB%8C%80%EC%83%81%EC%9D%B4-%EC%95%84%EB%8B%88%EC%97%90%EC%9A%94>)
18. [생존을 위한 피봇팅이 만든 성공…삼쩜삼 탄생 비하인드 스토리](<https://blog.3o3.co.kr/220328-insight/>)
19. [종합소득세 원클릭 환급 방법과 후기 - 머니핏 Money fit](<https://money.kulcon.com/%ec%a2%85%ed%95%a9%ec%86%8c%eb%93%9d%ec%84%b8-%ec%9b%90%ed%81%b4%eb%a6%ad-%ed%99%98%ea%b8%89-%eb%b0%a9%eb%b2%95%ea%b3%bc-%ed%9b%84%ea%b8%b0/>)
20. [올해도 해야하는 5월 종합소득세 신고 환급 시즌... 삼쩜삼 으로 쩜 쉽게 해보았다는 후기 : 네이버 블로그](<https://m.blog.naver.com/kokoa2100/222719798453>)

## 세금 신고 화면

쉬운 말로 한 번에 하나씩, 필요한 때에만 칸을 연다.

21. [TaxAct Simply State Flow — Jake Etheridge](<https://jakeux.com/work/taxact-stateflow>)
22. [Get To Know Me (GTKM) at TurboTax Armin Tabrizi](<https://www.armintabrizi.com/case-studies/turbotax-gtkm>)
23. [Reimagining State taxes - Coming soon — Denise Orozco (Diaz)](<https://www.deniseanddesign.com/new-page-97>)
24. [Direct File Design System Wiki ¶](<https://docs.openfile.tax/en/latest/design/design-system.html>)
25. [Direct File Design Guidelines & Processes ¶](<https://docs.openfile.tax/en/latest/design/guidelines-and-processes.html>)
26. [Tax Checklist — Robin Kuang](<https://www.robinkuang.com/project/checklist>)
27. [Progressive Disclosure - TurboTax Human Standards](<https://www.humanstandards.org/examples/cognitive-load/progressive-disclosure-turbotax/>)
28. [Tax Refund Estimator · Yolani Olivas](<https://yolaniolivas.com/work/tax-estimator>)
29. [case-study-fileeasy Rizwan UX](<https://www.rizwanux.com/fileeasy-casestudy>)
30. [TurboTax Personalized Onboarding – Shaira Tuazon](<https://shairatuazon.com/portfolio/turbotax-personalized-onboarding>)
31. [IRS Direct File](<https://taxpayer-rights.org/wp-content/uploads/2025/06/2025-14762.pdf>)
32. [How TurboTax turns a dreadful user experience into a delightful one](<https://www.appcues.com/blog/how-turbotax-makes-a-dreadful-user-experience-a-delightful-one>)
33. [IRS Direct File](<https://www.taxequityfunders.org/wp-content/uploads/2025/06/IRS-2025-Direct-File-Report.pdf>)
34. [Iknoor Rawal Portfolio](<https://iknoor.me/t4-extraction>)
35. [TaxAct](<https://lauraknysak.com/taxact>)
36. [Publication 5969 (5-2024)](<https://www.irs.gov/pub/irs-pdf/p5969.pdf>)
37. [Simplifying the universally hated tax filing experience](<https://sarharibhakti.substack.com/p/simplifying-the-universally-hated>)
38. [Redesigning Flyfin’s Onboarding Flow & Establishing Web Design System ](<https://medium.com/@barun2122/redesigning-flyfins-onboarding-flow-ui-ux-case-study-41780dc26db9>)
39. [Simplified tax interview (US Patent 10867356)](<https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/10867356>)
40. [Direct File is Open Source! - by Alex Mark](<https://alexthemark.substack.com/p/direct-file-is-open-source>)

## 신분·계좌 칸

왜 필요한지 칸 앞에서 말하고, 번호는 한 칸으로 받고, 줄표가 있어도 받는다.

41. [Social security or VA file number - VA.gov Design System](<https://design.va.gov/patterns/ask-users-for/social-security-number>)
42. [Bank details – GOV.UK Design System](<https://design-system.service.gov.uk/patterns/bank-details/>)
43. [Social Security Number U.S. Web Design System (USWDS)](<https://designsystem.digital.gov/patterns/create-a-user-profile/social-security-number/>)
44. [Direct deposit - VA.gov Design System](<https://design.va.gov/patterns/ask-users-for/direct-deposit>)
45. [Creating Government Forms that Build Trust — Code for America](<https://codeforamerica.org/news/creating-government-forms-that-build-trust/>)
46. [Input mask U.S. Web Design System (USWDS)](<https://designsystem.digital.gov/components/input-mask/>)
47. [National Insurance numbers – GOV.UK Design System](<https://design-system.service.gov.uk/patterns/national-insurance-numbers/>)
48. [Establish trust U.S. Web Design System (USWDS)](<https://designsystem.digital.gov/patterns/complete-a-complex-form/establish-trust/>)
49. [Bank details - Unified Design System - gov.cy](<https://gov-cy.github.io/govcy-design-system-docs/patterns/bank_details/>)
50. [Ask a user for direct deposit information - GoA Design System](<https://design.alberta.ca/examples/ask-a-user-for-direct-deposit-information/>)
51. [Zuko Optimizing Financial Forms - Specific Issues](<https://www.zuko.io/optimizing-financial-forms-section-2-specific-issues>)
52. [Bank Details - Kaharagia Design System](<https://design.kaharagia.org/patterns/bank-details>)
53. [Label-Masked Field - CMS Design System](<https://design.cms.gov/v/9.0.0/components/text-field/label-masked-field/>)
54. [Common form fields](<https://www.bristol.gov.uk/bristol-style/form-style/common-form-fields>)
55. [Form Design Playbook Human Standards](<https://www.humanstandards.org/checklists-playbooks/form-design-playbook/>)
56. [The Definitive Fintech UI/UX Design Guide — The Skins Factory UI/UX De](<https://www.theskinsfactory.com/definitive-fintech-ui-ux-design-guide>)
57. [Specialiserade inmatningsfält - FK Designsystem](<https://designsystem.forsakringskassan.se/latest/components/input/textfield-specialized.html>)
58. [Text Input Accessibility Checklist - New York State Design System](<https://designsystem.ny.gov/components/textinput/accessibility-tests/>)
59. [Bank details](<https://uxpatternsguide.com/agent/patterns/bank-details.md>)
60. [Padrão Digital de Governo - Padrões - undefined](<https://www.gov.br/ds/padroes/design/formulario>)

## 여러 사람 추가

사람마다 제목을 붙인 묶음으로 나누고, 이미 아는 인원만큼만 편다.

61. [Add another - MOJ Design System](<https://design-patterns.service.justice.gov.uk/components/add-another/>)
62. [Add another - GovBB Design System](<https://design-system.service.alpha.gov.bb/components/add-another/>)
63. [Design notes - Add another thing - Patterns - DWP Design System](<https://design-system.dwp.gov.uk/patterns/add-another-thing/design-notes>)
64. [Add more fields - Design System](<https://designsystem.gov.scot/patterns/add-more-fields>)
65. [Add multiple things - Home Office User-Centred Design Manual](<https://design.homeoffice.gov.uk/design-system/patterns/help-users-to/add-multiple-things>)
66. [Add-another (repeatable fields) form UI design](<https://envydesign.jp/patterns/en/form-add-another/>)
67. [Multiple responses - VA.gov Design System](<https://design.va.gov/patterns/ask-users-for/multiple-responses/>)
68. [Repeatable Fieldset — Lily Design System](<https://lilydesignsystem.com/components/repeatable-fieldset/>)
69. [Add to a list - MoJ Design System](<https://moj-frontend-prototype-50db274c1858.herokuapp.com/patterns/add-to-a-list/>)
70. [Multiple responses - Design decisions - VA.gov Design System](<https://design.va.gov/patterns/ask-users-for/multiple-responses/design-decisions/>)
71. [Add... 'another' / 'to a list', Edit/Change... Remove](<https://github.com/alphagov/govuk-design-system-backlog/issues/217>)
72. [How to design a form with a list to add more users in the same form?](<https://ux.stackexchange.com/questions/152869/how-to-design-a-form-with-a-list-to-add-more-users-in-the-same-form>)
73. [Add multiple things - Design System - gov.cy](<https://gov-cy.github.io/govcy-design-system-docs-v2/patterns/multiple_things/>)
74. [Add another - smbc-digital/patterns GitHub Wiki](<https://github-wiki-see.page/m/smbc-digital/patterns/wiki/Add-another>)
75. [Repeat Fields and Pages for Multiple Entries - Formsite](<https://www.formsite.com/blog/repeat-fields-multiple-entries/>)
76. [Repeater Group Field MakeForms](<https://makeforms.io/docs/form-fields/repeater-group-field>)
77. [Add another - MoJ Design System](<https://moj-frontend-prototype-50db274c1858.herokuapp.com/components/add-another/>)
78. [The FormAssembly Guide to Forms FormAssembly Resource Center](<https://help.formassembly.com/help/the-formassembly-guide-to-forms>)
79. [Repeater field - Gravity Forms](<https://www.gravityforms.com/feature/repeater-field/>)
80. [Build a Form with Repeatable Group of Questions Using Dynamic Panel](<https://surveyjs.io/stay-updated/blog/form-with-repeatable-form-fields-dynamic-panel>)

## 기한 뒤 신고

기한 후 신고와 경정청구를 먼저 가른다. 환급이면 무신고가산세가 없다.

81. [국세청](<https://www.nts.go.kr/nts/cm/cntnts/cntntsView.do?cntntsId=239072>)
82. [3.3 환급 놓친 프리랜서라면, 종합소득세 환급 기한후신고·신청기간·가산세 - 택스집](<https://taxzip.co.kr/freelancer-33-refund-late/>)
83. [종합소득세 기한후 신고: 늦었을 때 환급·가산세·홈택스 순서 클린택스](<https://cleantax.co.kr/blog/income-tax-late-filing-2026/>)
84. [종합소득세 신고를 놓쳤어요. 어떻게 하나요? - 선한세무노트](<https://blog.sunhantax.com/pit-028/>)
85. [종합소득세 기한후신고의 대상·감면기간·세액 계산 호원 세무회계사무소](<https://howontax.co.kr/insight-naver-224435667148>)
86. [종합소득세 기한 후 신고 가산세｜늦게 신고하면 얼마나 부담될까? - 택스빔](<https://taxbim.com/income-tax-late-filing-penalty-guide/>)
87. [프리랜서 3.3 환급, 5월 놓쳤을 때 받는 절차 (2026) - 돈사전](<https://moneydict.com/freelancer-3-3-late-tax-refund-2026/>)
88. [3.3% 떼인 세금 돌려받기 — 5월 종합소득세 신고·놓쳤을 때 기한 후 신고·경정청구 절차.kr](<https://www.jeolcha.kr/guide/woncheon-jingsu-3-3-hwangeup>)
89. [프리랜서 3.3% 환급 지금도 가능할까?｜기한 후 신고·최대 5년 환급 확인방법](<https://dmcmm.com/entry/%ED%94%84%EB%A6%AC%EB%9E%9C%EC%84%9C-33-%EC%A2%85%ED%95%A9%EC%86%8C%EB%93%9D%EC%84%B8-%ED%99%98%EA%B8%89-%EB%B0%9B%EC%9D%84-%EC%88%98-%EC%9E%88%EC%9D%84%EA%B9%8C-%EB%8C%80%EC%83%81%EC%9E%90%EC%99%80-%EC%8B%A0%EA%B3%A0%EB%B0%A9%EB%B2%95>)
90. [종합소득세 기한후신고 방법 총정리 (2026년 최신) 신고기한 놓쳤다면? OneStop Tax Lab](<https://onestoptaxlab.com/%ec%a2%85%ed%95%a9%ec%86%8c%eb%93%9d%ec%84%b8-%ea%b8%b0%ed%95%9c%ed%9b%84%ec%8b%a0%ea%b3%a0-%eb%b0%a9%eb%b2%95-%ec%b4%9d%ec%a0%95%eb%a6%ac/>)
91. [종합소득세 환급금 조회 방법과 환급 시기, 예상액 계산](<https://segeumsajeon.com/income-tax/refund/>)
92. [삼쩜삼 수수료 없이 홈택스 직접 신고하는법, 신고 유형·환급 접수 확인 2027 준비 SAVE TAX](<https://save-tax.kr/guides/hometax-direct-refund-filing-without-service-fee>)
93. [기한후신고 - 종합소득세·부가세·증여세 기한후신고 방법, 가산세 감면율 디마툴즈](<https://dima.tools/gov_links/late-tax-return/>)
94. [종합소득세 기한후신고, 가산세 감면율과 결정 통지 기간 2026 ETFstyle](<https://www.etfstyle.com/guide/tax/income-tax-late-filing>)
95. [종합소득세 기한후신고 방법 2026: 홈택스 손택스 신청, 무신고가산세 20%, 환급 가능 여부 정리](<https://money.make2t.kr/2026/03/comprehensive-income-tax-late-filing.html>)
96. [종합소득세 기한후신고 방법 — 지금 하면 가산세 최대 50% 감면 불독택스](<https://tax.bulldogwealth.co.kr/income-tax/late-filing/>)
97. [2026 프리랜서 3.3% 환급 신고 방법｜홈택스·기한 후 신고까지](<https://www.coguy.kr/2026/05/freelancer-33-tax-refund-filing.html>)
98. [종합소득세 기한 후 신고, 가산세 감면 어떻게 받나요?](<https://www.heumtax.com/contents/posts/income-tax-late-filing-penalty>)
99. [종합소득세 기한후 환급 신고방법, 경정청구와 구분해 홈택스에서 신고하기 - TJmoney](<https://tjinmoney.com/income-tax-late-refund-filing/>)
100. [종합소득세 기한후신고, 지금 해도 감면되나요? 담연 세무회계](<https://www.damyeontax.com/blog/income-tax-late-filing-30pct-window>)

## 놓치는 공제

한부모·부녀자, 형제자매, 장애인, 주택대출, 난임 시술비가 자주 빠진다.

101. [연말정산](<https://call.nts.go.kr/call/taxInfo/selectTaxInfo.do?mi=1317>)
102. [한국납세자연맹](<http://koreatax.org/tax/taxpayers/work/video_new.php>)
103. [연말정산 종합 안내](<https://www.nts.go.kr/nts/cm/cntnts/cntntsView.do?cntntsId=239021&mi=2304>)
104. [연말정산 안내](<https://nts.go.kr/comm/nttFileDownload.do?fileKey=eb079dcdb9aedea1fe391cc9cbd9569c>)
105. [이에 국세청(청장 김창기)은 근로자가 한 번 더 확인해야 할 항목을 안내해 드리니, 꼼꼼히 살펴보시고 누락 했거나 과다 적용한](<https://www.nts.go.kr/comm/nttFileDownload.do?fileKey=290d07b87dca652598392b94dddcb73b>)
106. [연말정산 종합 안내](<https://www.nts.go.kr/nts/cm/cntnts/cntntsView.do?cntntsId=239033&mi=2304>)
107. [개인 종합소득세 신고 시 누락하기 쉬운 소득공제 항목 정리](<https://jandmtaxes.com/easy-to-miss-income-deductions-for-comprehensive-income-tax-return/>)
108. [자주묻는Q&A](<https://call.nts.go.kr/call/qna/selectQnaInfo.do?ctgId=CTG11786&mi=1441>)
109. [종합소득세 절세하는 방법 - 소득공제·세액공제 항목 총정리 (2026년) - 세무조사 가업승계 세무기장 전문 청담택스 블로그](<https://blog.cheongdam.group/comprehensive-income-tax-deduction-guide>)
110. [2024년 귀속 근로소득 연말정산 요약](<https://www.nts.go.kr/comm/nttFileDownload.do?fileKey=9462a32e6f8d9b448e28dae3c2ff1c6f>)
111. [한국납세자연맹 보도자료 연말정산때 놓치기 쉬운 소득∙세액 공제 16가지](<https://www.koreatax.org/taxboard/bbs/board.php?bo_table=outboard2&wr_id=8227>)
112. [종합소득세 절세 위한 소득공제 항목 총정리 세무법인 세이브택스](<https://www.savetax.co.kr/blog/%EC%A2%85%ED%95%A9%EC%86%8C%EB%93%9D%EC%84%B8-%EC%A0%88%EC%84%B8-%EC%9C%84%ED%95%9C-%EC%86%8C%EB%93%9D%EA%B3%B5%EC%A0%9C-%ED%95%AD%EB%AA%A9-%EC%B4%9D%EC%A0%95%EB%A6%AC>)
113. [종합소득세 공제 항목 총정리: 인적·소득·세액공제 마스터 일공삼택스](<https://tax103.com/faq/income-tax-deduction-summary>)
114. [연말정산 놓치기 쉬운 공제 항목 16가지 총정리](<https://www.taxlifetips.com/16>)
115. [국세청](<https://www.nts.go.kr/nts/na/ntt/selectNttInfo.do?nttSn=1348212>)
116. [2025년 귀속 종합소득세 절세 체크리스트 14가지 ㅣ TaxEasy 세무칼럼](<https://taxeasy.co.kr/blog/2025-income-tax-deduction-checklist.html>)
117. [연말정산 공제항목 30개 · 공제율·한도·근거 조문 비교 불독택스](<https://tax.bulldogwealth.co.kr/deductions/>)
118. [연말정산 소득공제 — 항목과 한도, 세액공제와 다른 점](<https://yeonmal.kangdaejong.com/guide/income-deduction/>)
119. [한국납세자연맹 연말정산HOT정보 놓치기 쉬운 소득·세액공제 16가지](<https://www.koreatax.org/taxboard/bbs/board.php?bo_table=jungsanHot&wr_id=2008>)
120. [체크리스트](<https://call.nts.go.kr/call/cm/cntnts/cntntsView.do?cntntsId=7042&mi=2764>)
