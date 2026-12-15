"""로컬 Bedrock(Nova) Lambda 에뮬레이터: lambda/bedrock/lambda_function.py를 Function URL 형식으로 실행한다.
사용: python scripts/local/bedrock-lambda-server.py  (기본 포트 9002)
필요한 환경변수: DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME, MOCK_AI(true면 AWS 없이 동작)
"""
import json
import os
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "lambda" / "bedrock"))
import lambda_function  # noqa: E402

PORT = int(os.environ.get("NOVA_LAMBDA_PORT", "9002"))


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("content-length", "0") or 0)).decode("utf-8")
        event = {"version": "2.0", "requestContext": {"http": {"method": "POST", "path": self.path}}, "headers": dict(self.headers), "body": body, "isBase64Encoded": False}
        try:
            out = lambda_function.lambda_handler(event, None)
            code, payload = out.get("statusCode", 200), out.get("body", "")
        except Exception as e:  # noqa: BLE001
            print(json.dumps({"level": "error", "fn": "nova-local", "error": str(e)}, ensure_ascii=False), flush=True)
            code, payload = 500, json.dumps({"error": "lambda error"})
        data = payload.encode("utf-8")
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):  # 기본 접근 로그 끔
        pass


if __name__ == "__main__":
    # Lambda는 요청을 하나씩 처리하므로 DB 연결 공유 문제를 피하려고 단일 스레드 서버를 쓴다.
    print(json.dumps({"msg": "nova_lambda_local_listening", "port": PORT, "mock": lambda_function.MOCK}), flush=True)
    HTTPServer((os.environ.get("NOVA_LAMBDA_HOST", "127.0.0.1"), PORT), Handler).serve_forever()
