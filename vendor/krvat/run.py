#!/usr/bin/env python3
"""TaxFlow 어댑터. 표준입력의 JSON 하나를 받아 전자신고 파일을 만들고, 결과를 표준출력에 JSON 하나로 알린다.

입력은 krvat.build 의 입력에 TaxFlow 가 붙인 두 가지를 더한 것이다.
  _out_dir  파일을 둘 폴더(서버가 정한다)
  _expect   {"레코드": {"칸 이름": 금액}}. TaxFlow 계산과 한 칸이라도 다르면 파일을 쓰지 않는다
신고 내용은 표준오류에 쓰지 않는다. 인터넷도 쓰지 않는다.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import krvat  # noqa: E402


def reply(**out):
    # 윈도우의 기본 글자 표와 상관없이 읽히도록 ASCII 로만 쓴다.
    print(json.dumps(out))


def main():
    payload = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    out_dir, expect = payload.pop("_out_dir"), payload.pop("_expect")
    try:
        result = krvat.build(payload)
    except krvat.KrvatError as error:
        return reply(ok=False, issues=error.issues)
    issues = result["issues"]
    if krvat.errors(issues):
        return reply(ok=False, issues=krvat.errors(issues))
    different = []
    for record, fields in expect.items():
        made = next((r["fields"] for r in result["records"] if r["record"] == record), {})
        different += [{"name": name, "expected": value, "got": made.get(name) or 0}
                      for name, value in fields.items() if (made.get(name) or 0) != value]
    if different:
        return reply(ok=False, different=different)
    name = result["filename"]
    target = os.path.join(out_dir, name)
    # 같은 날 다시 만들면 새 것으로 바꾼다. 쓰다 만 파일이 남지 않게 다 쓴 뒤에 옮긴다.
    draft = f"{target}.{os.getpid()}.tmp"
    with os.fdopen(os.open(draft, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as handle:
        handle.write(result["bytes"])
    os.replace(draft, target)
    return reply(ok=True, filename=name, bytes=len(result["bytes"]), issues=issues)


if __name__ == "__main__":
    main()
