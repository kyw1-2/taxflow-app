# krvat 0.2.0에서 고친 곳

원본: https://github.com/hyunki85/kr-vat-efile (MIT, `LICENSE`)

- `krvat/__init__.py`: 파이썬 3.9에서도 돌도록 `from __future__ import annotations`를 넣고 `Source` 형 별칭을 `Any`로 바꿨다.
- `krvat/filing.py`: 파이썬 3.9에 없는 `zip(strict=True)` 한 곳을 뺐다. 두 목록의 길이는 규격 파일로 정해져 있다.
- `run.py`는 TaxFlow가 쓴 연결 부분이다.
