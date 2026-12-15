"""novaLambda.test.ts가 쓰는 보조 스크립트. 표준 입력의 JSON 명령을 실행하고 결과를 JSON으로 출력한다.
Bedrock은 부르지 않는다. `handle`은 가짜 클라이언트를 쓴다."""

import contextlib
import io
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "nova_lambda"))

import lambda_function as fn  # noqa: E402


class _Error(Exception):
    def __init__(self, code):
        super().__init__("redacted")
        self.response = {"Error": {"Code": code}}


class FakeClient:
    """mode: {"text": str, "stop": str} 또는 {"raise": 오류 코드} 또는 {"raiseNoResponse": 클래스 이름}"""

    def __init__(self, mode):
        # 목록이면 호출 순서대로 하나씩 쓰고, 마지막 값을 반복한다.
        self.modes = mode if isinstance(mode, list) else [mode]
        self.calls = []

    def converse(self, **kwargs):
        mode = self.modes[min(len(self.calls), len(self.modes) - 1)]
        self.calls.append(kwargs)
        if "raise" in mode:
            raise _Error(mode["raise"])
        if "raiseNoResponse" in mode:
            raise type(mode["raiseNoResponse"], (Exception,), {})("redacted")
        return {
            "output": {"message": {"content": [{"text": mode.get("text", "")}]}},
            "stopReason": mode.get("stop", "end_turn"),
        }


def main():
    cmd = json.load(sys.stdin)
    kind = cmd["cmd"]
    if kind == "prompt":
        out = [list(fn.build_prompt(i)) for i in cmd["inputs"]]
    elif kind == "validate":
        out = []
        for i in cmd["inputs"]:
            value, violations = fn.validate_request(i)
            out.append({"ok": not violations, "violations": violations})
    elif kind == "parse":
        out = [fn.parse_report_result(t) for t in cmd["texts"]]
    elif kind == "systemPrompt":
        out = fn.SYSTEM_PROMPT
    elif kind == "handle":
        out = []
        for case in cmd["cases"]:
            client = FakeClient(case.get("model", {}))
            logs = io.StringIO()
            if "monotonic" in case:
                ticks = iter(case["monotonic"])
                fn.time.monotonic = lambda: next(ticks)
            # Lambda가 print하는 로그가 결과 JSON과 섞이지 않게 따로 받는다.
            with contextlib.redirect_stdout(logs):
                response = fn.handle(case["event"], env=case.get("env", {}), client=client)
            out.append({"response": response, "calls": client.calls, "logs": logs.getvalue()})
    elif kind == "config":
        out = []
        for env in cmd["envs"]:
            try:
                out.append({"ok": True, "config": fn.load_config(env)})
            except ValueError as error:
                out.append({"ok": False, "error": str(error)})
    else:
        raise SystemExit("unknown command")
    sys.stdout.write(json.dumps(out, ensure_ascii=False))


main()
