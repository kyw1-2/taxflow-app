#!/usr/bin/env python3
"""TaxFlow adapter for the vendored krvat library.

Reads one JSON object on stdin and writes the generated e-filing file into
`out_dir` (0700, chosen by the server). The result is JSON on stdout. No
secrets or tax data are written to stderr.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import krvat  # noqa: E402


def fail(message, issues=None):
    print(json.dumps({"ok": False, "message": message, "issues": issues or []}, ensure_ascii=False))


def main():
    try:
        payload = json.load(sys.stdin)
    except Exception:
        fail("전자신고 입력을 읽지 못했습니다.")
        return
    out_dir = payload.pop("_out_dir", None)
    try:
        result = krvat.build(payload)
    except krvat.KrvatError as error:
        issues = error.issues if hasattr(error, "issues") else []
        fail("국세청 전자신고 규격에 맞지 않아 파일을 만들지 않았습니다.", issues)
        return
    errors = krvat.errors(result.get("issues", []))
    if errors:
        fail("국세청 전자신고 규격에 맞지 않아 파일을 만들지 않았습니다.", result.get("issues", []))
        return
    if not out_dir or not os.path.isdir(out_dir):
        fail("파일을 저장할 폴더가 없습니다.")
        return
    name = result["filename"]
    if not name.replace(".", "").isdigit():
        fail("파일 이름이 올바르지 않습니다.")
        return
    target = os.path.join(out_dir, name)
    with open(target, "xb") as handle:
        handle.write(result["bytes"])
    os.chmod(target, 0o600)
    print(json.dumps({"ok": True, "filename": name, "bytes": len(result["bytes"]),
                      "summary": result.get("summary", {}), "issues": result.get("issues", [])}, ensure_ascii=False))


if __name__ == "__main__":
    main()
