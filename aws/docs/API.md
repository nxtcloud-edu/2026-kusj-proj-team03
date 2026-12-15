# API 명세

- 기본 주소: 운영 `https://<CloudFront 도메인>/api`, 로컬 `http://localhost:3000` (`/api` 접두사는 있어도 없어도 같습니다)
- 본문: `Content-Type: application/json`, 최대 10KB
- 오류 형식(모든 4xx/5xx): `{"error": {"code": "문자열", "message": "사람이 읽는 한국어 메시지"}}`
- 모든 응답에 `x-request-id` 헤더가 붙습니다(CloudFront 경유 시 `x-amz-cf-id`). 로그 검색에 씁니다.

## 공통 오류 코드

| HTTP | code | 상황 |
|---|---|---|
| 400 | `invalid_json`, `invalid_sid`, `invalid_choice`, `invalid_topic`, `invalid_pick`, `invalid_share_id` | 입력 형식 오류 |
| 403 | `forbidden` | CloudFront 비밀 헤더 없음, 또는 다른 세션이 AI 해석 요청 |
| 404 | `not_found` | 없는 결과, 없는 경로 |
| 409 | `already_answered`, `invalid_state`, `quiz_not_done`, `analysis_in_progress` | 순서가 맞지 않는 요청, AI 해석 진행 중 |
| 410 | `session_expired` | 퀴즈 세션 없음·만료(1시간). 처음부터 다시 시작 |
| 413 | `too_large` | 본문이 10KB 초과 |
| 429 | `rate_limited` | AI 요청 IP당 분당 한도(기본 10) 초과 |
| 502 | `dispatch_failed` | Lambda 호출 접수 실패. 상태는 `failed`로 남고 재요청 가능 |
| 500 | `internal` | 예상하지 못한 서버 오류 |

---

## 상태

### `GET /health`
DB 연결을 확인합니다. 200 `{"status":"ok","db":"ok","time":"…"}`, DB에 연결할 수 없으면 503 `{"status":"degraded","db":"unreachable"}`.
CloudFront 비밀 헤더 검사에서 제외됩니다(EC2 내부 점검용).

### `GET /config`
`{"ai":["gemini","nova"],"draw_count":9,"quiz_limit_ms":3000,"tiers":[{name,title,color,range}…],"topics":{"love":"연애 랭크전",…}}`

## 배치고사

### `POST /quiz/start`
본문 없음. 200
```json
{ "sid": "Vq3…22자", "i": 0, "total": 10, "q": "왕이 넘어지면?", "choices": ["킹크랩","킹콩","킹다운","킹슬레이어"], "limit_ms": 3000 }
```
보기 순서는 세션마다 섞입니다. 정답은 응답에 없습니다.

### `POST /quiz/answer`
`{"sid": "…", "choice": 0`3 | null}` (`null`은 시간 초과). 서버가 문제를 낸 시각부터 3초 + 여유 1.2초가 지나면 정답이어도 오답 처리합니다.
200
```json
{ "correct": true, "timed_out": false, "answer": 1, "explain": "…", "done": false }
```
마지막 문제면 `"done": true, "result": {"score": 7, "tier": 3, "name": "DIAMOND", "title": "두뇌 풀가동", "msg": "…"}`.
같은 문제에 다시 답하면 409 `already_answered`.

### `POST /quiz/next`
`{"sid": "…"}` → 200 다음 문제(`/quiz/start`와 같은 모양, `sid` 제외). 답하기 전이나 끝난 뒤에는 409.

## 리딩

### `POST /reading/draw`
`{"sid": "…", "topic": "love" | "money" | "career" | "daily"}`. 배치고사를 끝낸 세션만 가능합니다(아니면 409 `quiz_not_done`). 다시 부르면 새 카드 9장을 뽑습니다.
200
```json
{ "count": 9, "topic": "love", "topic_name": "연애 랭크전",
  "character": { "name": "루나", "title": "달빛 연애 점술가", "accent": "#e79bc0", "intro": ["…","…"], "image": "/characters/love.jpg" } }
```

### `POST /reading/pick`
`{"sid": "…", "pick": 0`8}` → 201 `Location: /readings/{share_id}`, 본문은 아래 **Reading**. 한 번 뽑은 카드 묶음에서 두 번 고르면 409.

### `GET /readings/{shareId}` (별칭: `GET /share/{shareId}`)
200 **Reading**. 랭크 결과는 링크로 공개 조회합니다. 클래식 결과에는 아래 세션 검사를 적용합니다.

**Reading**
```json
{
  "share_id": "aB3dE5fG",
  "tier": { "index": 3, "name": "DIAMOND", "title": "두뇌 풀가동" },
  "score": 7,
  "topic": "love",
  "topic_name": "연애 랭크전",
  "card": { "id": 3, "name": "여황제", "reversed": false, "keywords": "풍요, 양육, 감성" },
  "base_reading": "여황제(정방향)가 나왔다. …",
  "master": "전략적 해석을 해도 되겠어.",
  "quest": "새로운 모임이나 활동 한 가지 찾아보기",
  "ai_status": "idle | pending | processing | completed | failed",
  "ai_type": "gemini | nova | null",
  "request_id": "UUID | null",
  "error_message": "string | null",
  "ai_result": "AiResult | null (completed일 때만)",
  "created_at": "ISO 8601", "updated_at": "ISO 8601"
}
```

## AI 해석

### `POST /gemini-readings`, `POST /nova-readings`
`{"shareId": "aB3dE5fG", "sid": "<리딩을 만든 세션>"}`

202
```json
{ "share_id": "aB3dE5fG", "request_id": "6f1c…", "ai_type": "gemini", "ai_status": "pending", "status_url": "/readings/aB3dE5fG/status" }
```
- 다른 세션이거나 기존 서비스에서 옮겨 온(세션 없는) 결과면 403
- 이미 `pending`/`processing`이면 409 `analysis_in_progress`(Gemini·Nova 공통)
- Lambda 접수 실패면 502, 상태는 `failed`
- `failed`나 `completed` 뒤에는 다시 요청할 수 있습니다(새 `request_id`). 결과는 새 요청의 것으로 바뀝니다.

### `GET /readings/{shareId}/status`
`Cache-Control: no-store`. 프론트는 10초 간격으로 부르고 `completed`/`failed`면 멈춥니다.
```json
{ "share_id": "aB3dE5fG", "ai_status": "completed", "ai_type": "nova", "request_id": "6f1c…",
  "error_message": null,
  "ai_result": { "version": 1, "reading": "…", "advice": "…", "keywords": ["풍요","돌봄"], "model": "amazon.nova-lite-v1:0" },
  "updated_at": "…" }
```
`pending`/`processing`이 120초(`AI_STALE_SECONDS`) 넘게 바뀌지 않으면 이 조회에서 `failed`("AI 해석 시간이 초과되었습니다")로 바뀝니다.

## AI 결과 공통 규격 (`lambda/shared/reading-schema.json`)

| 필드 | 형식 | 설명 |
|---|---|---|
| `version` | `1` | 규격 버전 |
| `reading` | string ≤ 2000 | 해석 본문(티어별 말투) |
| `advice` | string ≤ 400 | 지금 할 행동 한 가지 |
| `keywords` | string[] ≤ 5 | 핵심 키워드 |
| `model` | string | 실제 호출한 모델 ID |

두 Lambda가 같은 정규화 규칙(`normalizeReading` / `normalize_reading`)으로 이 모양을 맞춘 뒤 `ai_note`에 저장합니다. 모델을 바꿔도 이 규격만 지키면 백엔드·프론트는 고칠 필요가 없습니다. JSON이 아닌 일반 텍스트가 저장돼 있으면 `reading`에 담고 `model: "legacy"`로 읽습니다.

## Lambda 이벤트 (EC2 → Lambda)

`{"readingId": 12, "requestId": "UUID v4"}`. 비동기 Invoke는 이 객체 그대로, Function URL은 HTTP 본문으로 보냅니다. Lambda는 둘 다 받습니다.
반환: `{"status": "completed" | "failed" | "skipped" | "rejected", "reason"?: "not_found" | "stale_request" | "not_pending" | "superseded"}` (Function URL이면 HTTP 200/400으로 감쌈).

## 클래식 타로

| 요청 | 본문 또는 옵션 | 성공 |
|---|---|---|
| `GET /draw?spread=three` | `one` 또는 `three`. 생략 시 세 장 | 200 카드 배열. 각 항목에 위치, 번호, 이름, 상징, 방향, 키워드 포함 |
| `POST /classic` | `{"question":"이번 주 집중할 일은?","cards":[{"id":3,"reversed":false}]}` | 201 `{sid,cards,reading}`. 모델을 부르기 전 기본 결과 저장 |
| `POST /interpret` | 위 본문에 `ai_type`을 추가. 기본값 `gemini`, 선택값 `nova` | 202 상태 응답과 `sid`. 새로운 리딩을 만들고 AI 요청 |
| `GET /readings/{shareId}` 또는 `/share/{shareId}` | `X-Reading-Session: <sid>` | 200 클래식 결과 |
| `GET /readings/{shareId}/status` | 같은 헤더 필수 | 200 현재 AI 상태 |

카드는 중복 없는 1장 또는 3장입니다. `id`는 0–77의 정수이고 `reversed`는 불리언입니다. 질문은 300자까지 허용합니다. 카드 정보는 서버가 복원합니다. 잘못된 입력은 400, 권한이 없으면 403, 유효 기간을 넘긴 세션은 410입니다.

같은 결과에 재요청할 때는 `POST /gemini-readings` 또는 `POST /nova-readings`에 `sid`와 `shareId`를 전송합니다. 기존 FastAPI의 동기식 해석 클라이언트는 202 응답에서 받은 `status_url`을 기본 API 경로에 붙이고 세션 헤더와 함께 조회하도록 변경해야 합니다. 세션 값은 URL에 넣지 마세요.
