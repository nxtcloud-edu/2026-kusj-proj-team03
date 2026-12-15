"""Amazon Bedrock(Nova) 해석 Lambda (Python 3.13).
EC2 백엔드가 비동기 Invoke(InvocationType=Event) 또는 IAM 인증 Function URL로 {readingId, requestId}를 보낸다.
pymysql은 Lambda Layer로 제공한다(lambda/layers/pymysql). boto3는 Lambda 런타임에 들어 있다.
해석 규칙(프롬프트, 파싱, 정규화, request_id 검증)은 lambda/gemini/lib/*.js 와 같다. 규격은 lambda/shared/ 에 있다.
"""
from __future__ import annotations

import base64
import json
import logging
import os
import re
import ssl
import time
from pathlib import Path
from typing import Any, Callable

import pymysql

log = logging.getLogger()
log.setLevel(logging.INFO)

MODEL_ID = os.environ.get("BEDROCK_MODEL_ID", "amazon.nova-lite-v1:0")
BEDROCK_REGION = os.environ.get("BEDROCK_REGION") or os.environ.get("AWS_REGION")
AI_TIMEOUT_S = float(os.environ.get("AI_TIMEOUT_MS", "20000")) / 1000
MOCK = os.environ.get("MOCK_AI") == "true"
UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", re.I)

_here = Path(__file__).resolve().parent


def _load_shared(name: str) -> str:
    # ZIP 안에서는 ./shared, 저장소에서 바로 실행할 때는 ../shared 에 있다.
    for p in (_here / "shared" / name, _here.parent / "shared" / name):
        if p.is_file():
            return p.read_text(encoding="utf-8")
    raise RuntimeError(f"{name}를 찾을 수 없습니다.")


PROMPT_TEMPLATE = _load_shared("reading-prompt.txt")
DATA = json.loads(_load_shared("tarot-prompt-data.json"))


class BadRequest(Exception):
    pass


def jlog(level: str = "info", **kw: Any) -> None:
    print(json.dumps({"level": level, "fn": "nova", **kw}, ensure_ascii=False, default=str))


# ---------------- 공통 해석 규격 ----------------
def _clean(v: Any, mx: int = 200) -> str:
    return re.sub(r"[<>]", "", str(v if v is not None else ""))[:mx]  # 태그로 프롬프트 구조를 깨지 못하게 한다


def build_prompt(r: dict) -> str:
    if r["topic"] == "classic":
        values = {"NAME": "루나", "TITLE": "클래식 타로", "PERSONA": "차분하고 다정한 해설자",
                  "TONE": "위치별 의미를 이어서 5~8문장으로 설명하세요.",
                  "DOMAIN": "질문 " + _clean(r.get("question"), 300), "CARD": _clean(r["base_reading"], 1200),
                  "DIRECTION": "각 카드의 표시를 따름", "KEYWORDS": "카드별 키워드 참고"}
        return re.sub(r"\{\{(\w+)\}\}", lambda m: values.get(m.group(1), ""), PROMPT_TEMPLATE)
    ch = DATA["characters"].get(r["topic"])
    topic = DATA["topics"].get(r["topic"])
    if not ch or not topic:
        raise ValueError(f"알 수 없는 주제입니다: {_clean(r['topic'], 20)}")
    tones = DATA["tones"]
    tier = int(r["tier"])
    values = {
        "NAME": ch["name"],
        "TITLE": ch["title"],
        "PERSONA": ch["persona"],
        "TONE": tones[tier] if 0 <= tier < len(tones) else tones[0],
        "DOMAIN": topic["domain"],
        "CARD": _clean(r["card_name"], 64),
        "DIRECTION": "역방향" if r["reversed"] else "정방향",
        "KEYWORDS": _clean(r["card_keywords"], 255),
    }
    return re.sub(r"\{\{(\w+)\}\}", lambda m: values.get(m.group(1), ""), PROMPT_TEMPLATE)


def parse_ai_json(text: str) -> dict:
    if not isinstance(text, str) or not text.strip():
        raise ValueError("AI 응답이 비어 있습니다.")
    s = re.sub(r"^```(?:json)?\s*", "", text.strip(), flags=re.I)
    s = re.sub(r"```\s*$", "", s)
    start, end = s.find("{"), s.rfind("}")
    if start == -1 or end <= start:
        raise ValueError("AI 응답에서 JSON을 찾지 못했습니다.")
    try:
        return json.loads(s[start : end + 1])
    except json.JSONDecodeError as e:
        raise ValueError("AI 응답 JSON 파싱에 실패했습니다.") from e


def _s(v: Any, mx: int) -> str:
    if v is None:
        return ""
    return (v.strip() if isinstance(v, str) else str(v))[:mx]


def normalize_reading(raw: Any, model: str) -> dict:
    if not isinstance(raw, dict):
        raise ValueError("AI 응답이 JSON 객체가 아닙니다.")
    kw = raw.get("keywords")
    kw = kw if isinstance(kw, list) else ([kw] if isinstance(kw, str) and kw else [])
    out = {
        "version": 1,
        "reading": _s(raw.get("reading", raw.get("interpretation")), 2000),
        "advice": _s(raw.get("advice"), 400),
        "keywords": [k for k in (_s(x, 40) for x in kw) if k][:5],
        "model": _s(model, 100),
    }
    if not out["reading"]:
        raise ValueError("AI 응답에 해석 내용이 없습니다.")
    return out


def safe_error_message(err: BaseException) -> str:
    msg = str(err)
    if MOCK and msg.startswith("Mock AI 실패"):
        return "Mock AI 실패"
    if msg == "세션이 만료되었습니다.":
        return msg
    if re.search(r"quota|throttl|TooManyRequests", msg, re.I):
        return "AI 요청 한도에 도달했습니다. 잠시 후 다시 시도하세요."
    if "AccessDenied" in msg:
        return "AI 서비스 인증 또는 접근 권한을 확인하세요."
    if re.search(r"timeout|timed out", msg + type(err).__name__, re.I):
        return "AI 응답 시간이 초과되었습니다."
    if msg.startswith("AI 응답"):
        return "AI가 올바른 형식의 결과를 보내지 않았습니다."
    return "AI 해석을 완료하지 못했습니다. 잠시 후 다시 시도하세요."


def mock_reading(r: dict, model: str = "mock-nova") -> dict:
    fail_topic = os.environ.get("MOCK_FAIL_TOPIC")
    if fail_topic and fail_topic == r["topic"]:
        raise RuntimeError(f"Mock AI 실패(MOCK_FAIL_TOPIC={r['topic']})")
    if r["topic"] == "classic":
        return normalize_reading({"reading": "(Mock 해석) " + r["base_reading"], "advice": "지금 할 수 있는 일을 적어 보세요.", "keywords": ["성찰"]}, model)
    direction = "역방향" if r["reversed"] else "정방향" 
    kw = str(r["card_keywords"]).split("(")[0].strip()
    return normalize_reading(
        {
            "reading": f"(Mock 해석) {r['card_name']} {direction}. 핵심은 '{kw}'입니다. 로컬 테스트 모드(MOCK_AI=true)에서 만든 결과이며 실제 AI 해석이 아닙니다.",
            "advice": "오늘 미뤄 둔 일 하나를 끝내 보세요.",
            "keywords": [k.strip() for k in kw.split(",") if k.strip()][:3],
        },
        model,
    )


# ---------------- 이벤트 ----------------
def is_url_event(event: Any) -> bool:
    return isinstance(event, dict) and "requestContext" in event and "body" in event


def parse_event(event: Any) -> tuple[int, str]:
    payload = event
    if is_url_event(event):
        body = event.get("body") or ""
        if event.get("isBase64Encoded"):
            body = base64.b64decode(body).decode("utf-8")
        try:
            payload = json.loads(body)
        except json.JSONDecodeError as e:
            raise BadRequest("요청 본문이 JSON이 아닙니다.") from e
    if not isinstance(payload, dict):
        raise BadRequest("요청 형식이 올바르지 않습니다.")
    raw = payload.get("readingId")
    try:
        reading_id = int(raw)
    except (TypeError, ValueError):
        raise BadRequest("readingId가 올바르지 않습니다.")
    if reading_id <= 0 or reading_id > 9007199254740991 or str(raw).strip() != str(reading_id):
        raise BadRequest("readingId가 올바르지 않습니다.")
    request_id = str(payload.get("requestId") or "")
    if not UUID_RE.fullmatch(request_id):
        raise BadRequest("requestId가 올바르지 않습니다.")
    return reading_id, request_id


# ---------------- 설정 / 연결 ----------------
_secret_cache: dict[str, Any] = {}
_conn = None
_bedrock = None


def _get_secret(arn: str) -> Any:
    if arn not in _secret_cache:
        import boto3

        raw = boto3.client("secretsmanager").get_secret_value(SecretId=arn).get("SecretString", "")
        try:
            _secret_cache[arn] = json.loads(raw)
        except json.JSONDecodeError:
            _secret_cache[arn] = raw
    return _secret_cache[arn]


def db_config() -> dict:
    user, password = os.environ.get("DB_USER"), os.environ.get("DB_PASSWORD")
    if os.environ.get("DB_SECRET_ARN"):
        s = _get_secret(os.environ["DB_SECRET_ARN"])
        user, password = s.get("username", user), s.get("password", password)
    if not os.environ.get("DB_HOST") or not user:
        raise RuntimeError("DB 설정이 없습니다(DB_HOST, DB_USER 또는 DB_SECRET_ARN).")
    cfg = dict(
        host=os.environ["DB_HOST"],
        port=int(os.environ.get("DB_PORT", "3306")),
        user=user,
        password=password or "",
        database=os.environ.get("DB_NAME", "tarotapp"),
        charset="utf8mb4",
        autocommit=True,
        init_command="SET time_zone = '+00:00'",
        connect_timeout=5,
        cursorclass=pymysql.cursors.DictCursor,
    )
    if os.environ.get("DB_SSL") == "rds":
        # RDS CA 번들(global-bundle.pem)을 Layer에 넣고 경로를 지정한다.
        context = ssl.create_default_context(cafile=os.environ.get("DB_SSL_CA", "/opt/python/global-bundle.pem"))
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        context.check_hostname = True
        cfg["ssl"] = context
    return cfg


def get_conn():
    global _conn
    if _conn is None:
        _conn = pymysql.connect(**db_config())
    else:
        _conn.ping(reconnect=True)  # 웜 스타트 사이에 끊긴 연결 복구
    return _conn


class Db:
    """worker가 쓰는 최소 인터페이스: execute(sql, params) -> (rows, affected)"""

    def __init__(self, conn):
        self.conn = conn

    def execute(self, sql: str, params: tuple) -> tuple[list[dict], int]:
        with self.conn.cursor() as cur:
            affected = cur.execute(sql, params)  # 매개변수화된 SQL
            rows = cur.fetchall() if cur.description else []
        return list(rows), affected


def call_nova(reading: dict) -> dict:
    if MOCK:
        time.sleep(float(os.environ.get("MOCK_DELAY_MS", "1500")) / 1000)
        return mock_reading(reading)
    global _bedrock
    if _bedrock is None:
        import boto3
        from botocore.config import Config

        _bedrock = boto3.client(
            "bedrock-runtime",
            region_name=BEDROCK_REGION,
            config=Config(connect_timeout=3, read_timeout=min(AI_TIMEOUT_S, 20), retries={"total_max_attempts": 1, "mode": "standard"}),
        )
    resp = _bedrock.converse(
        modelId=MODEL_ID,
        messages=[{"role": "user", "content": [{"text": build_prompt(reading)}]}],
        inferenceConfig={"maxTokens": 2048, "temperature": 0.9},
    )
    text = "".join(c.get("text", "") for c in resp["output"]["message"]["content"])
    return normalize_reading(parse_ai_json(text), MODEL_ID)


# ---------------- 공통 작업 흐름 ----------------
def process_reading(db: Db, reading_id: int, request_id: str, ai_type: str, analyze: Callable[[dict], dict]) -> dict:
    rows, _ = db.execute(
        "SELECT id, topic, tier, card_name, card_keywords, `reversed`, ai_status, request_id, ai_type, base_reading, (SELECT state FROM quiz_sessions WHERE sid=readings.session_id AND expires_at > NOW(3) AND readings.topic='classic') AS session_data FROM readings WHERE id = %s",
        (reading_id,),
    )
    if not rows:
        jlog(msg="reading_not_found", readingId=reading_id, requestId=request_id)
        return {"status": "skipped", "reason": "not_found"}
    reading = rows[0]
    if reading["request_id"] != request_id or (reading.get("ai_type") and reading["ai_type"] != ai_type):
        jlog(msg="stale_request", readingId=reading_id, requestId=request_id, current=reading["request_id"])
        return {"status": "skipped", "reason": "stale_request"}
    _, claimed = db.execute(
        "UPDATE readings SET ai_status = 'processing', ai_type = %s, error_message = NULL "
        "WHERE id = %s AND request_id = %s AND ai_status = 'pending'",
        (ai_type, reading_id, request_id),
    )
    if claimed == 0:
        jlog(msg="not_pending", readingId=reading_id, requestId=request_id, status=reading["ai_status"])
        return {"status": "skipped", "reason": "not_pending"}
    started = time.time()
    try:
        if reading["topic"] == "classic":
            ctx = reading.get("session_data")
            if isinstance(ctx, str):
                ctx = json.loads(ctx)
            if not ctx or not ctx.get("classic"):
                raise ValueError("세션이 만료되었습니다.")
            reading["question"] = ctx["classic"]["question"]
        result = analyze(reading)
        _, done = db.execute(
            "UPDATE readings SET ai_note = %s, ai_type = %s, ai_status = 'completed', error_message = NULL "
            "WHERE id = %s AND request_id = %s AND ai_status = 'processing'",
            (json.dumps(result, ensure_ascii=False), ai_type, reading_id, request_id),
        )
        if done == 0:
            jlog(msg="superseded", readingId=reading_id, requestId=request_id)
            return {"status": "skipped", "reason": "superseded"}
        jlog(msg="completed", readingId=reading_id, requestId=request_id, model=result["model"], ms=int((time.time() - started) * 1000))
        return {"status": "completed"}
    except Exception as e:  # noqa: BLE001 - 어떤 실패든 failed 상태로 남긴다
        message = safe_error_message(e)
        db.execute(
            "UPDATE readings SET ai_status = 'failed', error_message = %s "
            "WHERE id = %s AND request_id = %s AND ai_status = 'processing'",
            (message, reading_id, request_id),
        )
        jlog("error", msg="failed", alarm="AI_READING_FAILED", readingId=reading_id, requestId=request_id, error=message, ms=int((time.time() - started) * 1000))
        return {"status": "failed", "error": message}


def lambda_handler(event, context):
    url = is_url_event(event)

    def reply(code: int, body: dict):
        if url:
            return {"statusCode": code, "headers": {"content-type": "application/json"}, "body": json.dumps(body, ensure_ascii=False)}
        return body

    try:
        reading_id, request_id = parse_event(event)
    except BadRequest as e:
        jlog("warn", msg="bad_request", error=str(e))
        return reply(400, {"status": "rejected", "error": str(e)})
    result = process_reading(Db(get_conn()), reading_id, request_id, "nova", call_nova)
    return reply(200, result)
