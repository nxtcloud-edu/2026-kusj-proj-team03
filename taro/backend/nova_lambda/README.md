# Nova 리포트 Lambda (Python)

AI 신년 리포트용 Lambda입니다. 기존 `kusj-dl-28-nova`의 `lambda_function.py`(Function URL 요청 파싱, boto3 `converse` 호출)를 바탕으로, DB 연결을 빼고 리포트 계약(입력 검증, 프롬프트, 응답 검증, 오류 매핑)을 TypeScript 핸들러와 똑같이 맞췄습니다. 두 구현이 같은 결과를 내는지는 `backend/test/novaLambda.test.ts`가 확인합니다.

- 모델: `amazon.nova-lite-v1:0` (us-east-1). `MODEL_ID` 환경 변수로 바꿀 수 있습니다.
- 저장: 입력, 모델 응답, 오류 메시지를 저장하거나 로그에 남기지 않습니다. 로그는 `status=200`, `status=429 error=ThrottlingException` 같은 한 줄뿐입니다.
- 패키지: boto3만 씁니다(Lambda 런타임에 포함).

## 현재 배포 상태

`kusj-dl-28-nova`(us-east-1)에 이 코드를 덮어써서 배포했습니다(안 쓰던 디저트 추천 코드는 교체).
- 구성: 런타임 변경 없음(`python3.15`), 핸들러 `lambda_function.lambda_handler`, 메모리 256MB, 제한 시간 30초, 환경 변수 `MODEL_ID`만 남김
- 제거: DB 접속 환경 변수(`DB_*`)와 `nxt-pymysql` 레이어
- 실행 역할: 기존 `Nxt-Lambda-Bedrock-Role` 그대로. DB 등 다른 권한이 남아 있다면 정리를 권합니다
- Function URL: 기존 것 그대로(`AuthType: NONE`). 누구나 호출해 모델 비용이 생길 수 있으니 예약 동시성 제한과 예산 경보를 권합니다
- 이전 코드 백업: 작업 폴더 상위의 `kusj-dl-28-nova-original-code.zip`

## 올리는 방법

```bash
npm --prefix backend run pack-nova-lambda     # backend/build/nova_lambda.zip 생성
```

콘솔 또는 CLI에서 아래처럼 설정합니다. 기존 `kusj-dl-28-nova`를 덮어쓰면 디저트 앱이 깨지므로 **새 함수**(예: `kusj-dl-28-arcana-report`)로 만드는 것을 권합니다.

| 항목 | 값 |
|---|---|
| 런타임 | Python 3.12 이상 |
| 핸들러 | `lambda_function.lambda_handler` |
| 메모리, 제한 시간 | 256MB, 30초 (Bedrock 호출 제한 22초 + 여유) |
| 실행 역할 | `bedrock:InvokeModel`(`arn:aws:bedrock:us-east-1::foundation-model/amazon.nova-lite-v1:0`)과 CloudWatch 로그 쓰기만. 기존 `Nxt-Lambda-Bedrock-Role`을 쓸 수도 있지만 DB 접근 등 다른 권한이 함께 있으면 새 역할을 권합니다 |
| Function URL | `AuthType: NONE`이면 누구나 호출해 모델 비용이 생깁니다. 공개하려면 예약 동시성 제한과 예산 경보를 함께 두세요 |

## 환경 변수 (모두 선택)

| 이름 | 기본값 | 설명 |
|---|---|---|
| `MODEL_ID` | `amazon.nova-lite-v1:0` | 지역 접두사(`us.`)와 ARN은 거부합니다 |
| `MAX_OUTPUT_TOKENS` | `2000` | 256~4000 |
| `TEMPERATURE` | `0.4` | 0~1 |
| `BEDROCK_TIMEOUT_MS` | `22000` | 1000~25000 |
| `RETRY_AFTER_SECONDS` | `15` | 429 응답의 `Retry-After` |
| `ALLOWED_ORIGINS` | 없음 | 쉼표로 구분한 출처. 목록에 있는 출처에만 CORS 헤더를 붙입니다(와일드카드 불가). 개발 중 프런트엔드를 vite proxy로 연결하면 필요 없습니다 |

## 프런트엔드 연결

로컬 개발에서는 vite 프록시가 서버 쪽에서 Lambda를 호출하므로 CORS 설정이 필요 없습니다.

```bash
DEV_API_TARGET=https://<function-url> npm run dev    # .env.development 의 VITE_API_BASE_URL=/api 와 함께 사용
```

배포한 프런트엔드에서 직접 부른다면 `VITE_API_BASE_URL`을 Function URL(끝 슬래시 없음)로 두고, 프런트엔드 출처를 `ALLOWED_ORIGINS`에 넣으세요. 프런트엔드는 `<기본 주소>/report`로 POST합니다. 이 Lambda는 경로를 보지 않으므로 Function URL에서도 그대로 동작합니다.
