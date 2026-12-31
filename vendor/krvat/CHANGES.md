# krvat 0.2.0에서 고친 곳

원본: https://github.com/hyunki85/kr-vat-efile (MIT, `LICENSE`)

- `krvat/__init__.py`: 파이썬 3.9에서도 돌도록 `from __future__ import annotations`를 넣고 `Source` 형 별칭을 `Any`로 바꿨다.
- `krvat/filing.py`: 파이썬 3.9에 없는 `zip(strict=True)` 한 곳을 뺐다. 두 목록의 길이는 규격 파일로 정해져 있다.
- `krvat/filing.py`: 신고서 (1) 세액을 세금계산서 세액 합계 대신 공급가액 × 10%로 적는다(별지 제21호 작성방법 3.가). 합계표의 세액은 그대로다.
- `krvat/inputs.py`·`filing.py`·`checks.py`: 대표자·업태·종목을 설명서의 신고서 머리 폭까지 받고, 더 좁은 명세서 칸에서만 줄인다. 전화번호 공란과 음식·숙박 업종 범위를 설명서에 맞췄다.
- `krvat/filing.py`: 개인 음식점 의제매입 공제율 9/109의 끝을 2028년 12월 31일로 늘렸다(부가가치세법 제42조, 법률 제22149호).
- `run.py`는 TaxFlow가 쓴 연결 부분이다.
