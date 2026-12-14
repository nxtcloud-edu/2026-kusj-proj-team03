# Implementation Plan: ARCANA AWS Backend

## Overview

승인된 requirements.md와 design.md를 구현 작업으로 나눈다. 의존성 순서는 공유 검증 함수, 프론트엔드 API 클라이언트, Lambda 파이프라인, Bedrock 연동, SAM 템플릿(API Gateway 포함), 빌드와 배포 스크립트, 테스트, 문서화, 최종 검증이다. 속성 테스트는 fast-check로 `backend/`에서 실행하며 속성당 100회 이상(Property 1은 300회 이상) 반복한다.

## Notes

- **Git**: 모든 변경은 `feature/taro` 브랜치에서만 한다. `main`에 커밋하거나 병합하지 않는다. 각 체크포인트에서 `git branch --show-current`가 `feature/taro`인지 확인한다.
- **범위 제외**: 신년 리포트 입력 폼과 결과 화면의 구현, 그리고 화면 수준 테스트는 이번 Spec에서 하지 않는다. 후속 UI Spec에서 수행한다. 이번 Spec의 프론트엔드 범위는 `src/api/` 클라이언트, 공통 검증 사용, `sourceRules.test.ts` 조정까지다.
- **배포 순서(design.md "배포 구조"와 같다)**: 로컬 검사 → `sam validate --lint` → `sam build` → `verifyBuild.ts` → AWS 계정 및 리전 검사 → `Model_Verification` → 모델 ID 및 검증 증거 일치 확인 → `sam deploy`. 최종 배포는 모든 단계가 통과한 경우에만 실행한다. `sam validate`, `sam build`, `verifyBuild.ts` 중 하나라도 실패하면 AWS 계정 검사, `Model_Verification`, `sam deploy`를 실행하지 않는다.
- **모델 ID 일관성**: 모델 ID는 `deploy.ts`가 시작 시 한 번만 결정하고, `Model_Verification`, 증거 일치 확인, `sam deploy --parameter-overrides ModelId=...`가 같은 값을 쓴다.
- **스모크 규칙**: `--skip-smoke`는 `InvokeModel` 스모크 호출에만 적용한다. 모델 메타데이터 검증(`GetFoundationModel`)과 계정별 접근 권한 검증(`GetFoundationModelAvailability`)은 항상 수행한다. 첫 배포(스택 없음)와 모델 변경(배포된 `ModelId`와 요청한 값이 다름)에서는 스모크가 필수이며 `--skip-smoke`를 거부한다. 배포된 모델과 요청한 모델이 같은 재배포에서만 생략할 수 있다.
- **검증 증거**: 증거 파일은 배포 실행마다 새로 만든다. 실행 시작 시 이전 파일을 삭제하고 재사용하지 않는다. 배포 직전에 `runId`, 모델 ID, 리전, AWS 계정 ID, 스모크 실행 여부를 확인한다.
- **AWS 자격 증명**: 작업 1~12는 AWS 자격 증명 없이 수행하며, `verifyModel.ts`와 계정 검사 등 AWS를 호출하는 스크립트는 구현과 모킹 테스트까지만 한다. 실제 AWS 자격 증명으로 `Model_Verification`을 실행하는 것은 작업 13에서만 하고, 사용자의 명시적 승인 후에 수행한다.

## Tasks

- [x] 1. 작업 환경 준비
  - [x] 1.1 브랜치 확인과 backend 패키지 골격 만들기
    - `git branch --show-current`가 `feature/taro`인지 확인하고, 아니면 중단한다.
    - `backend/package.json`(`"type": "module"`, 스크립트 `test`, `typecheck`, `lint` 자리), `backend/tsconfig.json`(`src`, `scripts`, `test`, `shared` 포함), `backend/vitest.config.ts`(node 환경, `test/**` 포함)를 만든다.
    - 의존성: `typescript`, `esbuild`, `vitest`, `fast-check`, `yaml`, `@types/node`, `@aws-sdk/client-bedrock`, `@aws-sdk/client-bedrock-runtime`. 루트 `package.json`은 바꾸지 않는다.
    - `backend/` 디렉터리 구조(`shared/`, `src/handlers/`, `src/pipeline/`, `src/config/`, `src/log/`, `src/bedrock/`, `scripts/`, `iam/`, `test/`)를 만든다.
    - _Requirements: 1.1, 2.1, 2.5, 2.8_
  - [x] 1.2 루트 설정 변경과 기존 테스트 유지 확인
    - `vite.config.ts`에 `test.include: ['src/**/*.test.{ts,tsx}']`를 추가한다.
    - `tsconfig.app.json`의 `include`를 `["src", "backend/shared"]`로 바꾼다.
    - `eslint.config.js`에서 `backend/.aws-sam`, `backend/node_modules`, `backend/build`를 무시하고, `backend/**`에 Node 전역과 `no-console`(로거 파일 제외)을 적용한다. `backend/shared/**`는 Node 전역을 허용하지 않는다.
    - `.gitignore`에 `backend/.aws-sam`, `backend/node_modules`, `backend/build`를 추가한다.
    - `npm run test`, `npm run lint`, `npm run build`가 기존대로 통과하는지 확인한다.
    - _Requirements: 2.7, 11.8_

- [x] 2. 공유 모듈 만들기 (`backend/shared/`)
  - [x] 2.1 한도 상수와 요청 검증 함수 구현
    - `reportLimits.ts`에 `REPORT_LIMITS`(`fieldMin 1`, `fieldMax 600`, `totalMax 1500`, `bodyMaxBytes 16384`)를 만든다.
    - `reportRequest.ts`에 `ReportRequest`, `Violation`, `ValidationResult` 타입, `countCodePoints`, `validateReportRequest`를 만든다. 정확히 세 키만 허용하고, 문자열 타입과 공백만 있는 값(`required`), 필드 초과(`too_long`), 합계 초과(`total_too_long`), 추가 필드(`unknown_field`)를 검사한다. 결과에 입력 값을 담지 않는다.
    - 상수 관계(`totalMax < fieldMax × 3`) 단언 테스트를 만든다.
    - _Requirements: 4.1, 4.3, 4.7, 4.9, 4.10, 4.11, 4.12, 4.16, 4.17_
  - [x] 2.2 Write property test for Property 1: 요청 검증은 기준 모델과 일치한다
    - **Property 1: 요청 검증은 기준 모델과 일치한다**
    - 기준 모델 구현과 `validateReportRequest`의 판정을 비교한다. 생성기는 BMP 밖 문자, 결합 문자, 공백, 개행, 추가 필드, 누락, 잘못된 타입을 포함하고 300회 이상 반복한다. 실패 시 `violations`가 입력 문자열을 포함하지 않는지도 단언한다.
    - **Validates: Requirements 4.1, 4.3, 4.7, 4.9, 4.10, 4.12**
  - [x] 2.3 API 규약과 Retry-After 해석 구현
    - `apiContract.ts`에 `ErrorCode` 합집합, 상태 코드 매핑, `ApiErrorBody`, `ReportResult` 타입을 만든다.
    - `retryAfter.ts`에 `parseRetryAfter`를 만든다. 1~120의 양의 정수 문자열만 그 값을 쓰고 나머지는 기본값 15를 반환한다. `DEFAULT_RETRY_AFTER_SECONDS`, `MAX_RETRY_AFTER_SECONDS` 상수를 둔다.
    - _Requirements: 3.6, 3.7, 4.4, 4.5, 4.6, 4.8, 8.8, 8.12, 8.13, 11.10, 11.11, 11.13_
  - [x] 2.4 Write property test for Property 10: Retry-After 해석
    - **Property 10: Retry-After 해석은 유효한 정수만 따르고 나머지는 기본값을 쓴다**
    - 없음, 빈 문자열, 음수, 0, 소수, 날짜 문자열, 120 초과, 매우 큰 수, 1~120 정수 문자열을 생성해 결과가 항상 1 이상 120 이하의 정수이고 규칙대로인지 단언한다.
    - **Validates: Requirements 11.10, 11.11, 11.13**
  - [x] 2.5 모델 ID 검증과 ARN 생성 구현
    - `modelId.ts`에 `isFoundationModelId`(지역 접두사 `us`, `us-gov`, `eu`, `apac`, `jp`, `au`, `ca`, `global`, `arn:`, `/` 거부)와 `foundationModelArn`(`arn:aws:bedrock:us-east-1::foundation-model/<id>`, 검증을 통과하지 못하면 예외)을 만든다.
    - CloudFormation `AllowedPattern`으로 쓸 정규식 문자열 상수 `MODEL_ID_ALLOWED_PATTERN`을 같은 파일에서 내보낸다.
    - _Requirements: 7.3, 7.4, 9.5, 9.6, 9.7, 9.11_
  - [x] 2.6 Write property test for Property 4: 모델 ID 판정과 ARN
    - **Property 4: 모델 ID 판정은 직접 호출 Foundation Model ID만 허용하고 권한 ARN은 같은 ID에서 만들어진다**
    - 거부 집합(접두사, `arn:`, `/`, 형식 오류)과 허용 집합(`provider.model-name-vN:M`)을 생성해 판정을 단언하고, 허용된 ID의 ARN이 정확한 형식이며 다른 리전이나 `inference-profile`을 포함하지 않는지 단언한다.
    - **Validates: Requirements 7.3, 7.4, 9.5, 9.6, 9.7, 9.11**
  - [x] 2.7 Model_Verification 판정 함수 구현과 전수 테스트
    - `modelVerification.ts`에 `VerificationFailure` 코드와 `evaluateModelVerification`을 만든다. 모델 ID 형식, `ON_DEMAND`, `TEXT`, `ACTIVE`, 가용성 네 필드(`AVAILABLE`/`AUTHORIZED`만 통과), 호출 실패(`null` 입력), 스모크 결과(`passed`/`failed`/`skipped`)를 판정한다. 스모크 `skipped`는 판정 함수가 허용 여부를 결정하지 않고 결과에 그대로 반영한다(허용 여부는 작업 9.3의 `decideSmoke`가 정한다).
    - 입력 조합을 전수로 나열한 예시 테스트를 만든다. `ok`는 `failures`가 비어 있을 때만 참이다.
    - _Requirements: 9.9, 9.10_
  - [x] 2.8 공유 모듈 순수성 테스트
    - `backend/test/sharedPurity.test.ts`가 `backend/shared/**`의 import 문을 검사해 AWS SDK, Node 내장 모듈(`node:`와 `fs`, `path` 등), DOM 전역, `import.meta.env` 사용이 없음을 확인한다.
    - _Requirements: 14.2_

- [x] 3. 체크포인트: 공유 모듈 검증
  - `npm --prefix backend run test`와 `npm --prefix backend run typecheck`를 실행하고, 루트 `npm run test`, `npm run lint`, `npm run build`가 통과하는지 확인한다. `git branch --show-current`가 `feature/taro`인지 확인한다. 문제가 있으면 사용자에게 묻는다.

- [x] 4. 프론트엔드 API 클라이언트 (`src/api/`)
  - [x] 4.1 API 설정과 클라이언트 구현
    - `src/api/config.ts`가 `import.meta.env.VITE_API_BASE_URL`만 읽고 끝 슬래시를 정리한다. 이 파일만 `import.meta.env`를 쓴다.
    - `src/api/reportClient.ts`에 `submitReport(request, signal?)`와 `ReportApiResult`(`ok`, `invalid`, `rate_limited`, `unavailable`, `network`)를 만든다. `../../backend/shared/reportRequest`의 `validateReportRequest`로 먼저 검증하고 실패하면 요청을 보내지 않는다.
    - 429에서 `Retry-After`가 있으면 `source: 'model'`, 없으면 `'gateway'`로 반환하고 대기 시간은 `parseRetryAfter`로 정한다. 응답 본문은 검증된 `ReportResult`일 때만 반환한다. 30초 `AbortController` 제한 시간, 재시도 없음, 기본 주소가 비어 있으면 `unavailable`을 반환한다.
    - `fetch`, `XMLHttpRequest`, `localStorage`, `sessionStorage`, `document.cookie`와 `aws`, `amplify`, `bedrock` 문자열을 이 폴더에서 새로 쓰지 않는다(`fetch(`는 `reportClient.ts`에서만 허용).
    - _Requirements: 4.14, 5.8, 11.1, 11.2, 11.3, 11.9, 11.10, 11.11, 11.12, 11.13, 11.14_
  - [x] 4.2 API 클라이언트 단위 테스트
    - `src/test/reportClient.test.ts`에서 `fetch`를 모킹해 다음을 확인한다. 정상 응답, 검증 실패 시 요청 없음, `Retry-After`가 있는 429(`model`)와 없는 429(`gateway`), 유효하지 않은 `Retry-After`는 기본값, 네트워크 오류와 시간 초과는 `network`, 500·502·503은 `unavailable`, 기본 주소 없음은 `unavailable`, 서버 응답 본문이 결과에 새지 않음, 사용 중 웹 저장소 접근 없음.
    - _Requirements: 4.14, 5.8, 11.9, 11.10, 11.11, 11.12, 11.13, 11.14_
  - [x] 4.3 `sourceRules.test.ts` 안전하게 조정
    - `allFiles`에서 `src/api/` 파일을 뺀 `nonApiFiles`를 만들어 `fetch(`와 `import.meta.env` 규칙에만 쓴다. `framer-motion`, `XMLHttpRequest`, `aws`, `amplify`, `bedrock` 규칙은 `src/` 전체(`src/api/` 포함)에 그대로 적용한다.
    - 신규 규칙을 추가한다. `localStorage`, `sessionStorage`, `document.cookie`는 `src/` 전체 금지, `src/api/` 안에서 `import.meta.env`는 `config.ts`의 `VITE_API_BASE_URL`에서만 허용.
    - 값 없이 키 이름만 적은 `.env.example`(`VITE_API_BASE_URL=`)을 루트에 추가한다. 규칙 변경 전후로 `npm run test`가 통과하는지 확인한다.
    - _Requirements: 5.8, 11.2, 11.4, 11.5, 11.6, 11.7_
  - [x] 4.4 프론트엔드 환경의 공통 검증 동작 테스트
    - `src/test/sharedImport.test.ts`가 `backend/shared/reportRequest.ts`와 `reportLimits.ts`를 직접 import해 경계값(600자 통과, 601자 거부, 합계 1500 통과, 1501 거부, 공백만 거부, 추가 필드 거부)을 jsdom 환경에서 단언한다.
    - _Requirements: 4.14, 4.16, 11.8_

- [x] 5. Lambda 파이프라인 (`backend/src/`, AWS SDK 없이 동작)
  - [x] 5.1 Model_Config 로더 구현
    - `config/modelConfig.ts`에 `loadModelConfig(env)`를 만든다. 환경 변수 `MODEL_ID`, `MAX_OUTPUT_TOKENS`(256~4000), `TEMPERATURE`(0~1), `BEDROCK_TIMEOUT_MS`(1000~25000이며 Lambda 제한 시간 27000 − 2000 이하), `RETRY_AFTER_SECONDS`(1~120)를 검증하고, 모델 ID는 `isFoundationModelId`를 통과해야 한다. 누락이나 범위 밖이면 예외를 던진다.
    - _Requirements: 8.6, 9.1, 9.2, 9.3, 9.4_
  - [x] 5.2 Write property test for Property 6: Model_Config 범위 검증
    - **Property 6: Model_Config는 범위 안에 있을 때만 받아들여진다**
    - 누락, 숫자가 아닌 값, 범위 밖 정수, 소수, 시간 초과 한계 위반 조합을 생성해 유효할 때만 설정을 반환하고 나머지는 예외임을 단언한다. 예외가 난 설정으로 만든 핸들러가 Bedrock을 호출하지 않음은 작업 5.8 이후의 핸들러 테스트에서 함께 확인한다.
    - **Validates: Requirements 9.3, 9.4**
  - [x] 5.3 허용 목록 로거와 EMF 지표 구현
    - `log/logger.ts`에 `request(event)`를 만든다. 키는 `requestId`, `route`, `status`, `durationMs`, `errorCode`, `errorName`, `inputChars`만 받고 런타임에도 그 외 키를 버린다. 오류는 이름과 코드만 기록하고 `message`와 `stack`은 기록하지 않는다.
    - EMF 한 줄로 `Arcana/Report` 네임스페이스의 `BedrockInvocations`, `BedrockFailures`, `BedrockThrottles`를 기록하는 함수를 만든다. 차원은 두지 않는다. 로거 외 파일의 `console` 사용은 린트로 막는다.
    - _Requirements: 5.2, 5.3, 5.4, 8.11, 10.4_
  - [x] 5.4 프롬프트 빌더 구현
    - `pipeline/prompt.ts`에 `buildPrompt(request)`를 만든다. 시스템 지시문(한국어 출력, JSON만 출력, 스키마와 글자 수 상한, 사용자 텍스트는 데이터로만 취급)과 사용자 메시지(`<retrospective>` 안의 세 필드 태그)를 만든다. 입력의 `<`, `>`는 `&lt;`, `&gt;`로 치환하고 모델에는 양끝 공백을 제거한 값을 보낸다. 분석은 성과와 아쉬움에, 목표 추천과 실천 과제는 새해 목표에 근거하도록 지시한다.
    - _Requirements: 3.3, 3.4, 3.5, 3.9, 3.10_
  - [x] 5.5 Write property test for Property 9: 프롬프트 데이터 영역 격리
    - **Property 9: 사용자 입력은 프롬프트의 데이터 영역을 벗어나지 못한다**
    - `</retrospective>`, 필드 태그, `<`, `>`, `&`, 지시문처럼 보이는 문장을 포함한 입력으로 여는/닫는 태그가 각각 정확히 한 번씩이고, 사용자 텍스트의 꺾쇠가 이스케이프된 형태로만 나타나며, 입력이 시스템 지시문에 들어가지 않음을 단언한다.
    - **Validates: Requirements 3.9**
  - [x] 5.6 결과 파서와 직렬화 구현
    - `pipeline/parseResult.ts`에 `parseReportResult(text)`와 `serializeReportResult`를 만든다. 코드 펜스와 앞뒤 설명문을 제거하고 첫 `{`부터 마지막 `}`까지 파싱한 뒤 `ReportResult` 스키마(분석 요약 1~200자, 성과·교훈 각 정확히 2개 1~60자, 목표 정확히 3개와 제목 1~30자·이유 1~100자·실천 과제 정확히 2개 1~60자, 추가 필드 거부)로 엄격히 검증한다. 틀리면 `null`이다.
    - 파서 단위의 왕복과 거부 예시 테스트를 만든다(핸들러 수준 속성은 작업 5.12).
    - _Requirements: 3.2, 3.4, 3.5, 3.6_
  - [x] 5.7 Bedrock 오류 매핑 구현
    - `pipeline/errors.ts`에 `mapBedrockError`를 만든다. `ThrottlingException`은 429 `MODEL_THROTTLED`와 `Retry-After`, 시간 초과·서비스 오류·모델 준비 안 됨·할당량 초과·모델 오류는 503 `MODEL_UNAVAILABLE`, 접근 거부·검증 오류·알 수 없는 오류는 500 `INTERNAL`로 변환한다. 429가 아닌 응답에는 `Retry-After`를 붙이지 않는다. 본문에는 입력이나 모델 응답을 담지 않는다.
    - _Requirements: 3.7, 8.8, 8.12, 8.13_
  - [x] 5.8 핸들러 팩토리 구현
    - `handlers/createHandler.ts`에 `createHandler(deps)`를 만든다. `deps`는 `BedrockPort`, `ModelConfig`, `Logger`, 시계다. AWS SDK를 import하지 않는다.
    - 처리 순서는 Content-Type(415), 본문 크기와 base64 디코딩(413, 본문 없음은 400), JSON 파싱(400 `INVALID_JSON`), `validateReportRequest`(400 `VALIDATION_FAILED`), 프롬프트 생성, `converse`(`maxTokens`, `temperature`, `timeoutMs` 전달), `stopReason`이 `max_tokens`이면 502, 결과 파싱(502), 200이다. 검증 단계 어디서든 실패하면 Bedrock을 호출하지 않는다.
    - 모든 응답에 `Content-Type: application/json`과 `Cache-Control: no-store`를 붙이고, 최상위 `try/catch`로 예외를 `500 INTERNAL`로 바꾼다. 요청마다 로거에 한 줄만 기록하고 CORS 헤더는 직접 만들지 않는다. 본문과 모델 응답을 로그나 오류 응답에 넣지 않는다.
    - _Requirements: 3.1, 3.5, 3.6, 3.7, 4.1, 4.2, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10, 4.13, 4.15, 5.1, 8.6, 14.1_
  - [x] 5.9 핸들러 단위 테스트(예시와 경계)
    - 가짜 `BedrockPort`로 정상 200, 본문 16384바이트 통과와 16385바이트 413, `application/json; charset=utf-8`과 대소문자 변형 통과, 다른 Content-Type 415, 본문 없음·JSON 아님 400, `maxTokens`/`temperature`/`timeoutMs`가 설정값 그대로 전달됨, 프롬프트에 JSON 지시와 한국어 지시 포함, `stopReason: 'max_tokens'` 502, 응답 헤더 확인을 테스트한다.
    - _Requirements: 3.1, 3.5, 3.10, 4.2, 4.5, 4.6, 4.8, 8.6, 14.1_
  - [x] 5.10 Write property test for Property 2: 위반 입력은 Bedrock을 호출하지 않는다
    - **Property 2: 위반 입력은 Bedrock을 호출하지 않고 입력을 되풀이하지 않는다**
    - 길이 초과, 합계 초과, 누락, 추가 필드, 잘못된 JSON, 본문 크기 초과, 잘못된 Content-Type 요청을 생성해 해당 상태(400, 413, 415), Bedrock 목 호출 횟수 0, 응답 본문에 고유 표식이 없음을 단언한다.
    - **Validates: Requirements 4.4, 4.13, 4.15**
  - [x] 5.11 Write property test for Property 3: 로그 안전성
    - **Property 3: 로그는 허용된 필드만 담고 입력, 모델 응답, 오류 메시지를 담지 않는다**
    - 고유 표식을 넣은 입력과 처리 경로(성공, 검증 실패, 각 Bedrock 오류, 파싱 실패, 메시지에 표식이 든 예외)를 생성해 `console` 출력 전체에 표식이 없고, 모든 로그 객체의 키가 허용 목록 안에 있으며 지표 차원이 비어 있음을 단언한다. 요청자 IP 필드가 로그에 없음도 확인한다.
    - **Validates: Requirements 5.2, 5.3, 5.4, 8.11, 10.4, 14.3**
  - [x] 5.12 Write property test for Property 7: 결과 파싱 왕복과 거부
    - **Property 7: 결과 파싱은 왕복하고 형식이 틀린 출력은 거부한다**
    - 유효한 `ReportResult`를 순수 JSON, 코드 펜스, 앞뒤 설명문으로 감싸 `parseReportResult`가 원래 값을 돌려주는지 단언한다. 스키마를 어기는 출력(개수 불일치, 글자 수 초과, 추가 필드, 잘못된 타입, JSON 아님)은 파서가 `null`을 돌려주고 핸들러가 502 `MODEL_OUTPUT_INVALID`를 반환하며 응답 본문에 모델 출력이 없음을 단언한다.
    - **Validates: Requirements 3.2, 3.4, 3.6**
  - [x] 5.13 Write property test for Property 8: Bedrock 오류 매핑
    - **Property 8: Bedrock 오류는 정해진 상태와 429 규격으로 변환된다**
    - 모든 Bedrock 실패 종류와 `RETRY_AFTER_SECONDS` 1~120을 생성해 오류 매핑 표의 상태와 코드가 나오고, 429에서만 `Retry-After`가 설정값과 같은 양의 정수 문자열이며 본문 코드가 `MODEL_THROTTLED`이고, 그 외 응답에는 `Retry-After`가 없으며 본문에 입력이나 모델 응답이 없음을 단언한다.
    - **Validates: Requirements 3.7, 8.8, 8.12, 8.13**

- [x] 6. Bedrock 연동과 핸들러 연결
  - [x] 6.1 Bedrock Converse 어댑터 구현
    - `bedrock/client.ts`에 `BedrockPort` 구현을 만든다. `@aws-sdk/client-bedrock-runtime`의 `ConverseCommand`를 쓰고, 클라이언트는 `region: 'us-east-1'`, `maxAttempts: 1`(재시도 없음), 요청 제한 시간을 `BEDROCK_TIMEOUT_MS`로 설정한다. 응답에서 텍스트와 `stopReason`을 꺼내고 SDK 예외 이름을 `mapBedrockError`가 알아볼 수 있는 종류로 정규화한다. 모델 ID가 `us.`/`global.` 접두사이거나 ARN이면 호출 전에 예외를 던진다.
    - SDK를 모킹해 요청 필드, 재시도 설정, 오류 정규화, 지표 기록(호출, 실패, throttling)을 단위 테스트한다.
    - _Requirements: 3.8, 8.6, 8.9, 9.5, 9.6, 9.7, 10.4, 14.1_
  - [x] 6.2 Lambda 진입점 연결
    - `handlers/report.ts`에서 모듈 초기화 시 `loadModelConfig(process.env)`를 호출하고 운영용 `BedrockPort`와 로거를 연결해 `export const handler = createHandler(deps)`를 만든다. 설정 오류가 있으면 요청마다 `500 INTERNAL`을 반환하고 Bedrock을 호출하지 않는 테스트를 만든다.
    - _Requirements: 5.1, 6.10, 9.4, 14.1_
  - [x] 6.3 공통 검증 동일 사용 테스트 (프론트엔드와 Lambda)
    - `backend/test/sharedUsage.test.ts`(정적): `backend/src/**`와 `src/api/**`가 `validateReportRequest`를 모두 `backend/shared/reportRequest.ts`에서 import하고, `backend/shared/` 밖에 `countCodePoints` 구현이나 한도 숫자 리터럴(600, 1500)이 없으며, 한도 값을 `REPORT_LIMITS`로만 읽음을 확인한다.
    - `src/test/sharedParity.test.ts`(동작): 같은 입력 집합(빈 객체, 600/601자, 합계 1500/1501, 공백만, 추가 필드, 잘못된 타입, 이모지)으로 `submitReport`(`fetch` 모킹, 호출 여부 확인)의 `invalid` 결과와 `createHandler`(가짜 Bedrock)의 400 `violations`가 같은 `violations`이고, 프론트엔드가 통과시킨 입력은 Lambda도 통과시킴을 단언한다. `createHandler`와 그 import 대상이 AWS SDK를 import하지 않아 루트 환경에서 불러올 수 있음을 함께 확인한다.
    - _Requirements: 4.14, 4.15, 4.16_

- [x] 7. 체크포인트: Lambda와 공통 검증 동일성 확인
  - `npm --prefix backend run test`, `npm --prefix backend run typecheck`, 루트 `npm run test`, `npm run lint`, `npm run build`가 모두 통과하는지 확인한다. `git branch --show-current`가 `feature/taro`인지 확인한다. 문제가 있으면 사용자에게 묻는다.

- [x] 8. SAM 템플릿과 API Gateway
  - [x] 8.1 SAM 템플릿과 배포 설정 작성
    - `backend/template.yaml`에 파라미터(`EnvName`, `AllowedOrigins`(CommaDelimitedList, 기본 `http://localhost:5173`), `ModelId`(`MODEL_ID_ALLOWED_PATTERN`과 같은 `AllowedPattern`, 기본 `amazon.nova-lite-v1:0`), `MaxOutputTokens`, `Temperature`, `BedrockTimeoutMs`, `RetryAfterSeconds`, `ReportReservedConcurrency`(기본 미설정, 조건부 적용), `BudgetLimitUsd`, `AlertEmail`)를 정의한다.
    - `AWS::Serverless::HttpApi`: `POST /report` 하나, `CorsConfiguration`(`AllowOrigins`는 파라미터, `AllowMethods` POST와 OPTIONS, `AllowHeaders` content-type, `ExposeHeaders` retry-after, `MaxAge`), 스테이지 기본 스로틀(5/초, 버스트 10)과 `POST /report` 별도 스로틀(0.5/초, 버스트 2), 접근 로그(`requestId`, `routeKey`, `status`, `responseLength`, `integrationLatency`, `integrationStatus`만, IP와 본문 제외).
    - `AWS::Serverless::Function` `ReportFunction`: Node.js 22, 메모리 512, 제한 시간 27초, `Metadata.BuildMethod: esbuild`(`EntryPoints: src/handlers/report.ts`, `Target: es2022`, `External: ['@aws-sdk/*']`, `Sourcemap: true`, `Minify: false`), `CodeUri: backend/`, 핸들러 `report.handler`, 환경 변수 5개를 파라미터에서 전달, `LoggingConfig`(JSON, INFO, WARN, 명시한 로그 그룹), 예약 동시성 조건부 적용.
    - 전용 IAM 역할: 인라인 정책 두 개만(`bedrock:InvokeModel` 대상은 `arn:aws:bedrock:us-east-1::foundation-model/${ModelId}` 하나, `logs:CreateLogStream`/`logs:PutLogEvents` 대상은 지정한 로그 그룹 ARN). 관리형 `AWSLambdaBasicExecutionRole`을 쓰지 않는다.
    - 로그 그룹 두 개(함수, API 접근, 보존 14일), SNS 주제와 `AlertEmail` 구독, 경보 세 개(Lambda `Errors`, API `5xx`, `BedrockThrottles`), `AWS::Budgets::Budget`(50, 80, 100% 이메일 알림), 스택 태그 `Branch: feature/taro`. DynamoDB와 S3 리소스는 만들지 않는다. 리전 `ap-northeast-2`를 쓰지 않는다.
    - `backend/samconfig.toml`에 `region = "us-east-1"`, `resolve_s3 = true`, `capabilities = "CAPABILITY_IAM"`, 스택 이름 `arcana-dev-backend`를 지정한다. 이메일과 원점은 파일에 쓰지 않는다.
    - _Requirements: 1.3, 2.2, 2.3, 2.4, 2.5, 2.9, 3.8, 5.1, 5.5, 5.6, 5.7, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.11, 6.12, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 8.1, 8.2, 8.4, 8.10, 8.15, 9.1, 9.8, 9.11, 10.1, 10.2, 10.3, 13.1, 13.2_
  - [x] 8.2 IAM과 템플릿 정책 검증 테스트
    - `backend/test/template.test.ts`가 `yaml` 패키지(CloudFormation 단축 태그 `!Ref`, `!Sub`, `!GetAtt` 등록)로 템플릿을 읽어 단언한다. 리소스 종류(HttpApi, Function, 로그 그룹, 경보, Budget, 역할)와 `AWS::DynamoDB::Table` 없음, IAM의 `bedrock:` 작업이 `InvokeModel` 하나이며 대상이 Foundation Model ARN 하나, 정책에 `Resource: "*"` 없음(허용 예외 문서화), DynamoDB·S3 권한 없음, Lambda 역할에 `GetFoundationModel` 계열 권한 없음, 함수별 전용 역할.
    - CORS(출처는 파라미터, 와일드카드 없음, 메서드·헤더·`ExposeHeaders` 정확히 일치), 라우트 `POST /report` 하나, 스로틀(`/report` 값이 기본값보다 낮음), 보존 14일 이하, 접근 로그 형식에 본문·IP 없음, Bedrock 호출 로깅 리소스 없음, 리전 문자열 `ap-northeast-2` 없음, 환경 변수가 파라미터에서 전달됨, 리소스 이름에 환경 접두사, 태그 `Branch: feature/taro`와 다른 브랜치 값 없음, 모델 ID 하드코딩이 `backend/src`에 없음, Bedrock 제한 시간이 Lambda 제한 시간보다 짧음, 메모리·제한 시간 명시.
    - _Requirements: 1.3, 2.2, 2.3, 2.4, 2.9, 3.8, 5.1, 5.5, 5.6, 5.7, 6.1, 6.2, 6.4, 6.5, 6.6, 6.7, 6.12, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 8.1, 8.2, 8.10, 8.15, 9.1, 9.2, 9.11, 10.1, 10.2, 10.3, 13.1, 13.2_
  - [x] 8.3 Write property test for Property 5: 템플릿 AllowedPattern과 코드 판정 일치
    - **Property 5: 템플릿의 모델 ID 패턴과 코드의 판정은 일치한다**
    - 템플릿 `ModelId` 파라미터의 `AllowedPattern`으로 만든 정규식과 `isFoundationModelId`가 생성된 후보 문자열(접두사 조합, `arn:`, 정상 ID, 형식 오류)에서 같은 판정을 내는지 단언한다.
    - **Validates: Requirements 9.8**
  - [x] 8.4 `sam validate --lint` 실행과 결과 확인
    - `sam validate --lint --template-file backend/template.yaml --region us-east-1`을 실행한다. AWS 자격 증명 없이 실행할 수 있는지 확인하고, 필요하면 안내 문서에 조건을 적는다. 스로틀 값 소수 허용(V7)에서 오류가 나면 `/report` 비율을 정수 1, 버스트 1로 올린다.
    - _Requirements: 14.5_

- [x] 9. 빌드 검증과 배포 스크립트
  - [x] 9.1 verifyBuild 구현
    - 빌드 기준: ESM 번들 `report.mjs`, 소스맵 없음(`Sourcemap: false`), AWS SDK는 번들에 포함(`External` 없음). `backend/scripts/verifyBuild.ts`와 순수 판정 함수를 만들고 `.aws-sam/build/ReportFunction/` 산출물을 다음 순서로 검사한다. 검사마다 `passed`, `failed`, `skipped`를 따로 보고하고 실행하지 못한 검사를 통과로 표시하지 않는다.
    - (1) `report.mjs`가 있고 `report.js`, `*.map`, `node_modules`가 없다. (2) 번들이 비어 있지 않은 올바른 UTF-8 텍스트다. (3) 번들을 구문 분석해 ESM이고 `handler`를 export하며, `sourceMappingURL` 참조가 없고, `@aws-sdk/*`, `@smithy/*`, 다른 외부 패키지, 번들 밖 파일을 불러오는 import/require가 없으며, Bedrock 런타임 SDK가 번들 안에 있다는 근거(선언 또는 모듈 경로 주석)가 있다. 문자열 검색만으로 판정하지 않는다.
    - (4) 별도 Node 프로세스에서 `report.mjs`를 실제로 `import()`해 `handler`가 함수인지 확인한다(템플릿 파라미터 기본값에서 만든 `Model_Config`만 넘기고 AWS 자격 증명은 넘기지 않는다. import 중 AWS API를 호출하지 않는다). (5) 같은 프로세스에서 빈 객체, 601자 필드, 합계 초과, 추가 필드 입력으로 핸들러를 호출하고 응답의 상태·코드·`violations`가 소스 `validateReportRequest` 결과와 같은지 비교한다. 이 입력들은 Bedrock을 호출하지 않는다.
    - 오류 메시지는 고정 문구이며 번들 내용, 환경 변수, 하위 프로세스 stderr를 담지 않는다. 존재하지 않는 번들, 빈 파일, 잘못된 UTF-8, ESM export 누락, handler export 오류, 소스맵 파일과 참조, AWS SDK 외부 import, 정상 번들, 실제 import 성공과 실패를 가짜 산출물과 실제 파일·Node 프로세스로 테스트한다. 실패하면 종료 코드 1이다(`npm --prefix backend run verify-build`).
    - _Requirements: 2.5, 4.15, 4.16, 14.4_
  - [x] 9.2 배포 전 로컬·계정 검사 구현
    - `backend/scripts/predeploy.ts`와 순수 판정 함수를 만든다. (a) `git rev-parse --abbrev-ref HEAD`가 `feature/taro`가 아니면 거부(`branchGuard`), (b) `AWS_REGION`, `AWS_DEFAULT_REGION`이 설정되어 있고 `us-east-1`이 아니면 거부, (c) `ARCANA_ALLOWED_ORIGINS` 검사(`*` 거부, `http://localhost:<포트>` 외에는 `https://`로 시작하고 경로·끝 슬래시 없음), (d) 계정 검사: `get-model-invocation-logging-configuration`이 켜져 있으면 거부, `get-account-settings`로 예약 동시성 설정 가능 여부를 판단해 불가능하면 파라미터를 비우고 안내를 출력.
    - 순수 판정 부분(branchGuard, 리전, 원점 목록, 로깅 설정, 동시성 가능 여부)을 예시로 테스트한다. 계정 검사는 AWS 호출을 주입 가능한 함수로 만들어 모킹한다.
    - _Requirements: 1.4, 5.7, 6.1, 6.6, 6.7, 8.4_
  - [x] 9.3 모델 ID 단일 결정, 스모크 규칙, 검증 증거 구현
    - `backend/scripts/lib/deployPlan.ts`에 다음을 만든다. (a) `resolveModelId`: `ARCANA_MODEL_ID` 환경 변수 또는 템플릿 기본값에서 시작 시 한 번만 값을 정하고 `isFoundationModelId`로 검증한다. (b) `decideSmoke(deployedModelId, requestedModelId, skipFlag)`: 스택이 없거나 존재 여부를 알 수 없거나(`deployedModelId` 없음) 모델이 다르면 스모크 필수이고 `skipFlag`가 있으면 거부, 같은 모델이면 `skipFlag`가 있을 때만 생략을 허용하고 생략 사실을 결과에 담는다. `skipFlag`는 스모크에만 영향을 주며 메타데이터와 가용성 검증 여부에는 영향을 주지 않는다.
    - (c) 검증 증거(`backend/.aws-sam/model-verification.json`): `startRun()`이 `runId`(무작위 UUID)를 만들고 기존 증거 파일을 삭제한다. 증거에는 `runId`, `modelId`, `region`, `accountId`, 단계 1·2 통과 여부, `smoke.executed`, `smoke.skipped`, 생성 시각을 담는다. 순수 함수 `checkEvidence(evidence, expected)`가 배포 직전 확인을 한다. `runId` 일치, `modelId`가 배포 파라미터와 일치, `region`이 `us-east-1`, `accountId`가 배포 직전에 다시 조회한 호출자 계정 ID와 일치, 스모크가 필수인 실행이면 `smoke.executed`가 참(생략이 허용된 실행이면 `smoke.skipped`가 참), 생성 시각이 30분 이내이다. 하나라도 어긋나면 거부하며 이유를 모두 반환한다. 실행 종료 시(성공과 실패 모두) 증거 파일을 삭제하는 `endRun()`도 만든다.
    - 첫 배포, 모델 변경, 모델 동일 재배포 × 스킵 플래그 유무의 모든 조합과, 증거 거부 사유(다른 `runId`, 다른 모델, 다른 리전, 다른 계정, 스모크 미실행, 오래된 시각, 파일 없음)를 예시 테스트로 나열한다.
    - _Requirements: 9.1, 9.9, 9.10, 9.11_
  - [x] 9.4 Model_Verification 실행기와 배포 주체 권한 문서
    - `backend/scripts/verifyModel.ts`가 `@aws-sdk/client-bedrock`의 `GetFoundationModel`과 `GetFoundationModelAvailability`를 `us-east-1`로 **항상** 호출하고, `maxTokens: 5`의 Converse 호출로 스모크를 수행한 뒤(`decideSmoke`가 생략을 허용한 경우에만 스모크 호출을 생략) 결과를 `evaluateModelVerification`에 넘긴다. `--skip-smoke`는 스모크 호출에만 영향을 주며 메타데이터와 가용성 호출은 건너뛰지 않는다. 어떤 호출이라도 실패하면 `CHECK_CALL_FAILED`로 처리해 통과시키지 않는다. 실패 이유를 모두 출력하고 종료 코드 1을 반환하며, 통과 시 현재 `runId`로 작업 9.3의 증거를 쓴다. 계정 ID는 `sts get-caller-identity`로 조회해 증거에 넣는다.
    - 이 작업에서는 AWS 호출을 주입 가능한 함수로 만들고 **모킹 테스트까지만** 수행한다(실제 AWS 호출 금지). 테스트 항목은 단계 1·2 각 실패, 호출 `AccessDeniedException`, 스모크 실패, 스모크 생략 시 메타데이터·가용성 호출이 여전히 일어남, 스모크 생략 표시와 증거 기록이다. 실제 AWS 자격 증명으로 실행하는 것은 작업 13.1이다.
    - `backend/iam/deployer-verify-policy.json`에 배포 주체용 최소 정책(`bedrock:GetFoundationModel`, `bedrock:GetFoundationModelAvailability`, 스모크용 `bedrock:InvokeModel`을 `us-east-1` Foundation Model ARN으로 한정하되, 조회 작업의 리소스 수준 지원 여부는 AWS 서비스 승인 참조에서 확인하고 지원하지 않으면 그 작업에만 `*`를 쓰고 이유를 주석 문서에 기록)을 만든다.
    - 이 작업은 작업 9.1의 `verifyBuild` 구현 이후에 시작한다(`Model_Verification`은 빌드 검증 뒤에 실행되기 때문).
    - _Requirements: 9.9, 9.10, 9.12_
  - [x] 9.5 배포 오케스트레이터와 순서 보장 테스트
    - `backend/scripts/deploy.ts`와 npm 스크립트(`npm --prefix backend run deploy`, `--skip-smoke` 지원)를 만든다. 실행 순서는 고정이며 design.md "배포 구조"와 같다. (0) `startRun()`: `runId` 생성과 이전 증거 삭제, (1) 로컬 검사(브랜치, `AWS_REGION` 환경 변수, 허용 출처, 모델 ID 형식), (2) `sam validate --lint`, (3) `sam build`, (4) `verifyBuild`, (5) AWS 계정 및 리전 검사(호출자 계정 ID, 모델 호출 로깅, 예약 동시성, 배포된 스택의 `ModelId` 조회), (6) `Model_Verification`(스모크 규칙 적용), (7) 모델 ID 및 검증 증거 일치 확인(`checkEvidence`, 계정 ID는 이 시점에 다시 조회), (8) `sam deploy --parameter-overrides ModelId=<같은 값> ...`. 모델 ID는 작업 9.3의 `resolveModelId`가 정한 한 값을 (6), (7), (8)이 같이 쓴다. 종료 시 `endRun()`으로 증거를 삭제한다.
    - 한 단계라도 실패하면 이후 단계는 실행하지 않는다. 특히 (2), (3), (4) 중 하나라도 실패하면 AWS 호출(5)과 `Model_Verification`(6), `sam deploy`(8)를 실행하지 않는다. 배포된 스택의 `ModelId`는 `aws cloudformation describe-stacks`로 읽는다. 스택이 없다는 것이 명확하게 확인될 때(CLI가 `Stack with id ... does not exist` 검증 오류를 낸 경우)만 첫 배포로 본다. 권한 부족, 네트워크 오류, 알 수 없는 오류, 응답 해석 실패는 스택 미존재로 보지 않고 배포를 중단한다(fail closed).
    - 명령 실행기와 AWS 호출을 주입 가능한 형태로 만들어 **모킹 테스트까지만** 수행한다. 호출 순서, 단계 실패 시 후속 호출 없음(validate 실패, build 실패, verifyBuild 실패 각각에서 AWS 호출이 0건, 모델 검증 실패), `Model_Verification`, 증거 확인, `sam deploy`에 전달된 모델 ID가 동일함, 첫 배포·모델 변경에서 스모크 생략 거부, 동일 모델 재배포에서만 `--skip-smoke` 허용(이때도 메타데이터·가용성 검증은 수행), 이전 실행이 남긴 증거 파일은 삭제되고 재사용되지 않음, 증거의 `runId`·모델·리전·계정·스모크 여부가 어긋나면 배포 거부, 실행 종료 시 증거 삭제를 단언한다. 이 작업에서는 실제 AWS 호출과 실제 `sam deploy`를 하지 않는다.
    - _Requirements: 1.4, 9.1, 9.8, 9.9, 9.10, 9.11, 13.2, 14.4_

- [ ] 10. 정적 기능 모듈 (`backend/shared/tarot/`)
  - [x] 10.1 22장 메이저 아르카나와 운세 데이터 작성
    - `majorArcana.ts`에 22장(`id`, 이름, 키워드)을 만들고 `fortune.ts`에 22장 × 5분야(연애운, 금전운, 학업운, 진로운, 대인관계운) 조합마다 해석 문구를 작성한다. 전수 테스트로 22개, 110개 조합이 모두 비어 있지 않은지 확인한다. 문구는 한국어로 짧게 쓰고 제품 톤을 따른다.
    - 외부 상태, 시각, 난수에 의존하지 않고 AWS SDK를 import하지 않는다. 순수성 테스트(작업 2.8)가 이 폴더도 검사한다.
    - _Requirements: 12.1, 12.2, 12.5_
  - [ ] 10.2 아키타입과 미션 계산 함수 구현
    - `archetype.ts`의 `computeArchetype(answers)`와 `mission.ts`의 `computeMission(date, cardId, options)`를 순수 함수로 만든다. 날짜는 `YYYY-MM-DD` 문자열로 받는다. 서버 API는 만들지 않고 프론트엔드 화면은 "준비 중"으로 유지한다.
    - _Requirements: 12.1, 12.3, 12.4, 12.6_
  - [ ] 10.3 Write property test for Property 11: 정적 계산의 결정성
    - **Property 11: 정적 계산은 같은 입력에 항상 같은 결과를 낸다**
    - 유효한 날짜, 카드 ID, 옵션, 답변 배열을 생성해 같은 입력으로 두 번 호출한 `computeMission`과 `computeArchetype`의 결과가 같고, 아키타입 결과가 22장 중 하나임을 단언한다.
    - **Validates: Requirements 12.3, 12.4**

- [ ] 11. 문서화와 steering 갱신
  - [ ] 11.1 `backend/README.md` 작성
    - 배포 절차(`npm --prefix backend run deploy`, 필수 환경 변수 `ARCANA_ALERT_EMAIL`, `ARCANA_ALLOWED_ORIGINS`, `ARCANA_MODEL_ID`, 검사 순서와 중단 조건, `--skip-smoke`는 같은 모델의 재배포에서만 가능함), 배포 주체 권한 부여 절차(`deployer-verify-policy.json`), Bedrock 모델 접근 활성화 절차와 직접 호출 확인 방법, 모델 호출 로깅이 꺼져 있어야 함, 예약 동시성 확인 방법과 대안, 비상 차단 절차(예약 동시성 0, `/report` 스로틀 0)를 적는다.
    - API 응답 규격: 요청·응답 형식, 오류 코드 표, 두 종류의 429(`MODEL_THROTTLED`와 `Retry-After`, 게이트웨이 기본 응답)의 차이와 프론트엔드 처리 규격, 응답을 읽을 수 없는 경우의 처리.
    - Amplify 안내: `feature/taro` 브랜치만 연결하고 자동 브랜치 감지를 끔, 빌드 명령과 `dist` 산출물, 환경 변수 `VITE_API_BASE_URL`, SPA 경로 재작성 규칙, 배포 주소가 확정되면 `ARCANA_ALLOWED_ORIGINS`에 추가해 스택을 갱신하는 절차.
    - 검증 결과 기록 칸(V2 게이트웨이 429의 CORS 헤더, V4 동시성 초과 응답 코드, V8 응답 시간과 단가)과 비용 추정은 확정 상한이 아니며 API Gateway 스로틀링은 best-effort로 하드 비용 상한이 아니라는 문구, UI는 후속 Spec이라는 문구를 포함한다.
    - _Requirements: 6.8, 9.12, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8_
  - [ ] 11.2 steering 문서 갱신
    - `.kiro/steering/product.md`의 "하지 않는 것"에서 AWS, Bedrock, `.env*`에 관한 문장을 이번 범위에 맞게 고치고(실제 UI와 입력 양식은 여전히 제외), `tech.md`와 `structure.md`에 `backend/`, `backend/shared/`, `src/api/`, 루트 설정 변경, 새 명령(`npm --prefix backend run test`, `deploy`), 공통 검증 규칙과 `sourceRules.test.ts`의 새 규칙을 반영한다. 새 폴더를 만들면 `structure.md`를 갱신한다는 기존 규칙을 따른다.
    - _Requirements: 2.1, 11.2_

- [ ] 12. 체크포인트: 오프라인 최종 검증 (AWS 자격 증명 없이)
  - 루트에서 `npm run test`, `npm run lint`, `npm run build`를 실행하고, `npm --prefix backend run test`, `typecheck`, `lint`를 실행한다. `sam validate --lint`, `sam build`, `verifyBuild`가 통과하는지 확인한다(자격 증명 없이 가능한 범위). `git branch --show-current`가 `feature/taro`이고 `main`에는 커밋이 없는지(`git log main..feature/taro`만 증가) 확인한다. 문제가 있으면 사용자에게 묻는다.
  - _Requirements: 1.1, 2.7, 11.8, 14.4, 14.5_

- [ ] 13. 첫 배포와 배포 후 검증 (실제 AWS 자격 증명 필요, 사용자 승인 후에만 수행)
  - [ ] 13.1 첫 배포 실행
    - 이 작업이 **실제 AWS 자격 증명으로 `Model_Verification`(`GetFoundationModel`, `GetFoundationModelAvailability`, 호출 스모크)을 처음 실행하는 지점**이다. 작업 1~12는 모킹 테스트까지만 했다.
    - 사용자가 AWS 자격 증명(배포 주체 권한 포함), 알림 이메일, 허용 출처를 제공하고 배포를 명시적으로 승인한 경우에만 `npm --prefix backend run deploy`를 실행한다. 첫 배포이므로 `--skip-smoke`는 거부되고 스모크를 반드시 수행한다. 모든 사전 검증(`sam validate`, `sam build`, `verifyBuild`, 계정 검사, `Model_Verification`, 증거 일치 확인)이 통과한 경우에만 `sam deploy`까지 진행한다. 실패하면 이유를 보고하고 중단한다.
    - _Requirements: 1.4, 9.9, 9.10, 13.2_
  - [ ] 13.2 배포 후 동작 검증과 기록
    - 배포된 API에서 다음을 확인하고 `backend/README.md`의 기록 칸을 채운다. `OPTIONS /report`가 CORS 헤더로 응답하고 Lambda를 호출하지 않음, 허용되지 않은 출처, 정의되지 않은 경로 404, `Retry-After`가 `Access-Control-Expose-Headers`에 있음, 게이트웨이 스로틀 429에 CORS 헤더가 붙는지(V2, `curl -i -H "Origin: ..."`와 브라우저), Lambda 동시성 초과 시 응답 코드(V4), 한국어 샘플 5건의 결과 품질과 응답 시간(V8), 모델 호출 로깅이 꺼져 있음, CloudWatch 로그에 입력과 모델 응답이 없음.
    - Amplify 앱을 `feature/taro`만 연결해 만들고 `VITE_API_BASE_URL`과 SPA 재작성 규칙을 설정한 뒤, `/archetype` 직접 접속과 확정된 Amplify 주소를 `ARCANA_ALLOWED_ORIGINS`에 반영한 재배포(같은 모델이므로 `--skip-smoke` 사용 가능)를 확인한다.
    - _Requirements: 1.2, 5.7, 6.3, 6.8, 6.9, 6.11, 8.3, 8.5, 8.14, 13.3, 13.4, 13.7_

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["2.1", "2.3", "2.5", "2.7"] },
    { "id": 3, "tasks": ["2.2", "2.4", "2.6", "2.8"] },
    { "id": 4, "tasks": ["3"] },
    { "id": 5, "tasks": ["4.1", "5.1", "5.3", "5.4", "5.6", "5.7"] },
    { "id": 6, "tasks": ["4.2", "4.3", "4.4", "5.2", "5.5", "5.8", "6.1"] },
    { "id": 7, "tasks": ["5.9", "5.10", "5.11", "5.12", "5.13", "6.2", "6.3"] },
    { "id": 8, "tasks": ["7"] },
    { "id": 9, "tasks": ["8.1", "9.2", "9.3", "10.1"] },
    { "id": 10, "tasks": ["8.2", "8.3", "8.4", "9.1", "10.2"] },
    { "id": 11, "tasks": ["9.4", "10.3"] },
    { "id": 12, "tasks": ["9.5"] },
    { "id": 13, "tasks": ["11.1", "11.2"] },
    { "id": 14, "tasks": ["12"] },
    { "id": 15, "tasks": ["13.1"] },
    { "id": 16, "tasks": ["13.2"] }
  ]
}
```
