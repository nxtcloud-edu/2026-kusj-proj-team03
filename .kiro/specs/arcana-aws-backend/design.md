# Design Document

## Overview

ARCANA 프론트엔드에 AWS 서버리스 백엔드를 붙여 AI 신년 리포트를 제공한다. MVP 백엔드는 `API Gateway HTTP API → Lambda(Report_Function) → Amazon Bedrock` 한 줄이다. 모든 AWS 리소스와 배포는 `us-east-1`을 기준으로 한다. 저장소도 DynamoDB도 없고, 사용자의 회고와 AI 응답은 어디에도 저장하거나 기록하지 않는다.

이 문서는 설계만 다룬다. AWS 리소스를 만들거나 코드를 구현하지 않는다.

### 핵심 결정

| 항목 | 결정 | 근거 |
|---|---|---|
| 리전 | `us-east-1` 단일 | 요구사항 확정. Nova 계열이 이 리전에서 직접 호출되는 것으로 문서에 나온다. |
| 인프라 도구 | **AWS SAM** | 리소스가 Lambda 1, HttpApi 1, 경보, 예산 정도다. esbuild 빌드가 내장되고 CDK의 bootstrap이 필요 없다. 비교는 아래 "SAM과 CDK 비교". |
| Lambda | `Report_Function` 하나, Node.js 22, TypeScript, esbuild 번들 | 요구사항 2.4, 2.5 |
| 모델 | 후보 `amazon.nova-lite-v1:0` (직접 호출) | 배포 전 `Model_Verification`으로 확정. 추론 프로필과 `us.`, `global.` 접두사는 거부한다. |
| 모델 호출 API | Bedrock Converse API, 최대 재시도 0회 | 요구사항 8.9. 모델 교체가 쉽다. |
| `Field_Max_Length` | **600자** | 아래 "입력 한도 산정" |
| `Total_Max_Length` | **1,500자** | 같은 절. 600×3=1,800보다 작다(요구사항 4.11). |
| 공유 코드 위치 | **`backend/shared/`**. SAM의 `CodeUri: backend/` 안에 두고, 프론트엔드는 `../../backend/shared/...`를 상대 경로로 import | 공통 코드가 `CodeUri` 안에 물리적으로 있어 빌드 산출물 포함 여부가 구조로 보장된다. 아래 "공유 코드와 빌드" |
| Model_Verification | 모델 메타데이터(`GetFoundationModel`)와 계정별 가용성(`GetFoundationModelAvailability`) 검증을 모두 통과해야 배포 | 아래 "Model_Verification". 검증 권한은 배포 주체에만 부여한다. |
| 429 | 두 종류를 구분한다. API Gateway 기본 응답과 Lambda의 `MODEL_THROTTLED` | 요구사항 8.3, 8.12~8.14 |
| 예약 동시성 | 배포 파라미터로 선택 적용. 신규 계정 한도에서는 설정할 수 없을 수 있다 | 아래 "검증이 필요한 동작" |
| Amplify | SAM에 넣지 않고 콘솔에서 `feature/taro`만 연결 | Git 연동에 OAuth 토큰이 필요하고 비밀 값이 템플릿에 들어가기 쉽다. |

### 범위 경계

- 이 Spec이 만드는 것은 백엔드, 인프라 코드, `backend/shared/` 공통 모듈(공통 검증 포함), 프론트엔드의 API 클라이언트(`src/api/`)와 `sourceRules.test.ts` 조정이다.
- **이번 Spec은 API 클라이언트와 공통 검증까지만 다룬다.** 신년 리포트 입력 폼과 결과 화면(UI)은 만들지 않으며, 입력 폼과 결과 화면의 실제 UI 검증은 후속 UI Spec에서 수행한다. 요구사항 4.14, 11.9, 11.12, 11.14 중 화면에 관한 부분은 이 Spec에서는 API 클라이언트가 반환하는 결과 종류와 단위 테스트로만 보장하고, 화면에서 실제로 안내가 보이는지는 이 Spec의 검증 범위가 아니다.
- 정적 기능(아키타입, 미션, 운세)은 `backend/shared/tarot/`에 순수 함수와 데이터 모듈의 위치와 인터페이스만 정한다. 서버 API는 만들지 않으므로 화면은 "준비 중"으로 유지된다(요구사항 12.6).

## 검증이 필요한 동작

확인하지 못한 동작은 사실로 쓰지 않는다. 아래는 조사로 확인한 내용, 확인하지 못한 내용, 검증 방법, 대안이다.

| # | 항목 | 조사로 알게 된 것 | 확인되지 않은 것 | 검증 방법 | 대안 |
|---|---|---|---|---|---|
| V1 | Lambda 예약 동시성 | 예약할 수 있는 최대값은 "계정 미예약 동시성 − 100"이라는 설명이 AWS 문서와 re:Post에 있다. 신규 계정의 한도는 10일 수 있고, 이 경우 1 이상 예약은 거부되고 0만 허용된다는 답변이 있다. [Lambda 동시성 문서](https://docs.aws.amazon.com/lambda/latest/dg/lambda-concurrency.html), [re:Post 답변](https://repost.aws/questions/QUkMsf2yOGQiO7SRIJABSziw/can-aws-lambda-reserved-concurrency-be-set-to-zero-with-a-regional-quota-of-10) | 팀 계정의 실제 한도 | 배포 전 `aws lambda get-account-settings --region us-east-1`로 `ConcurrentExecutions`와 `UnreservedConcurrentExecutions` 확인 | 한도가 1,000이면 `ReportReservedConcurrency=5`처럼 설정. 10이면 예약하지 않고 API 스로틀링과 비상 차단(예약 동시성 0)으로 대체하고, 필요하면 한도 상향을 요청한다. |
| V2 | API Gateway가 만든 429의 CORS 헤더 | 스로틀링처럼 Lambda에 도달하기 전에 게이트웨이가 만든 응답에 CORS 헤더가 없다는 보고가 있다. 다만 확인된 사례는 REST API 중심이고 HTTP API 동작은 확인하지 못했다. [예: Stack Overflow](https://stackoverflow.com/questions/65501665/aws-api-gateway-429-response-no-cors-headers) | HTTP API의 스로틀 429에 `Access-Control-Allow-Origin`이 붙는지 | 배포 후 스로틀을 넘겨 호출하고 `curl -i -H "Origin: <허용 출처>"`로 429 응답 헤더를 확인한 뒤 브라우저에서도 확인한다. 결과를 `backend/README.md`에 기록한다. | 붙지 않으면 브라우저는 상태 코드를 못 읽고 네트워크 오류로 본다. 프론트엔드는 이 경우를 요구사항 11.12대로 처리하고, 제출 버튼 쿨다운과 동시 요청 1건 제한으로 429 발생 자체를 줄인다. HTTP API는 게이트웨이 응답을 사용자 정의하는 기능이 없다고 알고 있으나 확인하지 못했다. 추가 대안(CloudFront 응답 헤더 정책)은 MVP에서 쓰지 않는다. |
| V3 | 모델 직접 호출 가능 여부 | Nova 모델이 us-east-1에서 제공된다는 공지가 있고, 같은 공지가 다른 리전은 교차 리전 추론을 쓴다고 한다. Nova 2 Lite는 `us.`, `global.` 프로필 사용을 안내하는 문서가 있어 이 Spec에서는 제외한다. [Nova 발표](https://aws.amazon.com/about-aws/whats-new/2024/12/amazon-nova-foundation-models-bedrock) `GetFoundationModelAvailability`는 `regionAvailability`, `authorizationStatus`, `entitlementAvailability`, `agreementAvailability`를 반환한다. [API 문서](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_GetFoundationModelAvailability.html) | `amazon.nova-lite-v1:0`의 현재 수명주기 상태, 계정 접근 승인, 한국어 품질. 또한 가용성 API가 항상 정확한지. aws-samples의 한 문서는 이 API가 AVAILABLE과 AUTHORIZED를 반환했는데 실제 호출은 Legacy 모델이라 실패한 사례를 보고한다. 이 사례는 한 출처의 보고이고 직접 재현하지 못했다. [해당 문서](https://github.com/aws-samples/sample-multi-account-bedrock-quota-increase/blob/main/docs/marketplace-subscription.md) | `Model_Verification`(아래)의 세 단계와 한국어 샘플 5건 수동 점검 | 검증 실패 시 다른 직접 호출 모델을 `ModelId` 파라미터로 바꾼다. 코드 변경은 없다. 가용성 API만으로는 호출 가능을 보증하지 못할 수 있으므로 마지막 단계로 실제 호출 스모크를 둔다. |
| V4 | Lambda 동시성 초과 시 HTTP API 응답 코드 | 요구사항 8.5가 429 또는 503을 허용한다. 실제 코드는 확인하지 못했다. | 429인지 503인지 | 예약 동시성 0으로 두고 호출해 상태 코드를 기록한다. | 프론트엔드는 두 코드를 모두 처리한다. |
| V5 | `sam build` 산출물에 공통 검증 코드가 포함되는지 | 공통 코드를 `CodeUri` 밖(저장소 루트 `shared/`)에 두면 SAM 빌드가 이를 포함하지 못할 수 있다는 우려가 제기되었다. 이를 구조로 피하기 위해 공통 코드를 `backend/shared/`로 옮겼다. | 실제 `sam build` 산출물의 내용 | 빌드 후 자동 검증 `verifyBuild.ts`: 소스맵이 없으므로 (1) 산출물 `report.mjs`를 구문 분석하고, (2) 별도 프로세스에서 실제로 import해, (3) 핸들러 응답이 소스 `validateReportRequest` 결과와 같은지 비교한다(아래 "빌드 산출물 검증") | 포함되지 않으면 배포를 중단한다. 원인이 번들러 설정이면 `EntryPoints`와 `Format`, `OutExtension` 설정을 고치고, 그래도 안 되면 `backend/scripts/bundle.ts`로 esbuild를 직접 실행해 `package.json` 없는 `backend/build/` 폴더에 `report.mjs`를 만들고 SAM이 그 폴더를 `CodeUri`로 쓰게 한다(Windows에서 `make`가 필요 없다). |
| V6 | 모델 호출 로깅 | Bedrock 모델 호출 로깅은 계정과 리전 단위 설정이다. 기본값이 꺼짐인지는 계정마다 다르게 바뀌었을 수 있다. | 팀 계정의 현재 설정 | 배포 전 `aws bedrock get-model-invocation-logging-configuration --region us-east-1` | 켜져 있으면 배포를 중단하고 끈다(요구사항 5.7). |
| V7 | 라우트별 스로틀 값의 소수 허용 | CloudFormation 속성이 실수형으로 알려져 있다. | 0.5처럼 소수를 받는지 | `sam validate --lint`와 첫 배포 | 거부되면 정수 1, 버스트 1로 올린다. |
| V8 | Bedrock 요금과 지연 시간 | 정확한 단가와 한국어 토큰 비율은 확인하지 못했다. | 아래 비용 추정의 입력값 | 요금 페이지 확인, 배포 후 실측 | 한도와 `MaxOutputTokens`는 파라미터이므로 코드 변경 없이 조정한다. |

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    FE[ARCANA_Frontend<br/>Amplify Hosting]
  end
  subgraph us-east-1
    API[API Gateway HTTP API<br/>POST /report<br/>CORS, Throttling]
    FN[Report_Function<br/>Lambda Node.js 22]
    BR[Amazon Bedrock<br/>Foundation Model, Converse]
    CW[CloudWatch Logs, Metrics, Alarms]
    SNS[SNS 이메일]
    BG[AWS Budgets]
  end
  FE -- HTTPS JSON --> API
  API --> FN
  FN -- InvokeModel 권한 --> BR
  FN -. 허용된 필드만 .-> CW
  API -. 접근 로그, 본문 제외 .-> CW
  CW --> SNS
  BG --> SNS
```

```mermaid
sequenceDiagram
  participant B as Browser
  participant G as HTTP API
  participant L as Report_Function
  participant M as Bedrock
  B->>G: OPTIONS /report (preflight)
  G-->>B: CORS 헤더 (Lambda 호출 없음)
  B->>G: POST /report (JSON)
  alt 게이트웨이 스로틀 초과
    G-->>B: 429 기본 응답 (Retry-After 없음)
  else 통과
    G->>L: 이벤트
    L->>L: 본문 크기, Content-Type, JSON, 스키마, 길이 검증
    alt 검증 실패
      L-->>B: 4xx (Bedrock 호출 없음)
    else 통과
      L->>M: Converse (maxTokens, timeout, 재시도 0)
      alt Bedrock throttling
        L-->>B: 429 MODEL_THROTTLED + Retry-After
      else 시간 초과, 서비스 오류
        L-->>B: 503
      else 응답 형식 오류
        L-->>B: 502
      else 정상
        L-->>B: 200 ReportResult
      end
    end
  end
```

### 저장소 구성

```
backend/                        SAM의 CodeUri. 아래 모든 파일이 이 폴더 안에 있다
  package.json, tsconfig.json, vitest.config.ts, package-lock.json
  template.yaml                 SAM 템플릿
  samconfig.toml                리전 us-east-1, 스택 이름, resolve_s3
  README.md                     배포, 모델 접근, 429 응답 규격, V2 검증 결과
  iam/
    deployer-verify-policy.json 배포 주체용 검증 권한 정책 문서 (스택이 만들지 않는 참고용 문서)
  shared/                       프론트엔드와 Lambda가 함께 쓰는 순수 TypeScript (AWS SDK, Node, DOM 의존 없음)
    reportLimits.ts             한도 상수
    reportRequest.ts            ReportRequest 타입, validateReportRequest()
    apiContract.ts              오류 코드, 상태 코드, 응답 타입
    retryAfter.ts               parseRetryAfter()
    modelId.ts                  isFoundationModelId(), foundationModelArn()
    modelVerification.ts        evaluateModelVerification() (순수 판정 함수)
    tarot/                      22장 데이터와 순수 계산 (인터페이스만 정의, 서버 API 없음)
  src/
    handlers/report.ts          createHandler(deps) 와 export const handler
    pipeline/                   envelope.ts(본문, 헤더 검사), prompt.ts, parseResult.ts, errors.ts
    config/modelConfig.ts       loadModelConfig(env)
    log/logger.ts               허용 목록 로거, EMF 지표
    bedrock/client.ts           Converse 호출 어댑터 (주입 가능)
  scripts/
    predeploy.ts                브랜치, 리전, 원점 목록, 로깅 설정 검사
    verifyModel.ts              Model_Verification (AWS 호출 어댑터, 판정은 shared/modelVerification.ts)
    verifyBuild.ts              sam build 산출물 검증
    deploy.ts                   로컬 검사 → sam validate --lint → sam build → verifyBuild → 계정·리전 검사 → verifyModel → 증거 일치 확인 → sam deploy
  test/                         vitest, fast-check, 템플릿 검사
src/
  api/                          프론트엔드 API 클라이언트 (fetch와 import.meta.env는 여기에만)
```

`backend/`는 자체 `package.json`을 가지므로 루트의 `npm run build`는 백엔드의 Lambda 코드와 스크립트에 의존하지 않는다. 프론트엔드가 가져가는 백엔드 폴더 안의 코드는 `backend/shared/`뿐이다(요구사항 2.7, 2.8). 루트 설정 변경은 "프론트엔드 연동"에서 다룬다.

**공통 코드를 `backend/shared/`에 둔 이유:** 공통 코드를 저장소 루트의 `shared/`에 두면 `CodeUri: backend/` 밖이 되어, SAM 빌드가 이를 산출물에 포함한다고 보장할 수 없다. `backend/` 안에 두면 코드가 `CodeUri`에 물리적으로 있고 esbuild가 상대 경로로 번들한다. 대신 프론트엔드가 `backend/` 폴더 안의 파일을 import하게 되므로, 그 범위를 `backend/shared/`로 제한하고 아래 규칙을 테스트로 지킨다.

## SAM과 CDK 비교

| 기준 | AWS SAM | AWS CDK (TypeScript) |
|---|---|---|
| 이 프로젝트의 리소스 규모 | Lambda 1, HttpApi 1, 로그 그룹 2, 경보 3, SNS, Budget. 템플릿 150~200줄 | 같은 리소스를 구성 코드로 작성. 줄 수는 비슷하지만 의존성이 크다 |
| TypeScript Lambda 번들 | `Metadata: BuildMethod: esbuild`로 내장 | `NodejsFunction`이 esbuild를 사용 |
| 사전 준비 | SAM CLI. 관리형 S3 버킷은 `resolve_s3`로 자동 | SAM과 같은 AWS CLI 외에 `cdk bootstrap`(CDKToolkit 스택, S3, IAM 역할)이 필요 |
| 로컬 실행 | `sam local invoke`, `sam local start-api` (Docker 필요) | 가능하지만 SAM CLI를 별도로 연결해야 한다 |
| 인프라 단위 테스트 | `cfn-lint`(`sam validate --lint`), 템플릿 YAML 파싱 테스트 | `assertions` 모듈로 타입 있는 테스트 |
| 학습 비용 | YAML과 CloudFormation 속성. 팀원이 템플릿을 읽고 고치기 쉽다 | 구성 모델, 스택 구조, 합성 개념을 추가로 배워야 한다 |
| 변경 추적 | 템플릿 한 파일이 곧 결과물 | 합성된 CloudFormation과 코드 두 층 |
| 확장성 | 리소스가 늘면 YAML이 길어진다 | 재사용과 조건 로직에 강하다 |
| 버전 변동 | CLI 업데이트만 따라가면 된다 | `aws-cdk-lib`와 CLI의 버전 호환을 관리해야 한다 |

**권장: AWS SAM.** 이유는 세 가지다. 첫째 이 프로젝트의 인프라가 작고 고정되어 있어 CDK의 추상화 이점이 작다. 둘째 학생 팀이 단일 YAML 파일을 읽고 리뷰하기 쉽고 bootstrap 같은 계정 단위 준비가 없다. 셋째 TypeScript Lambda는 `esbuild` 내장 빌드로 충분히 지원된다. 아래 상황이 되면 CDK로 옮기는 것을 다시 검토한다: Lambda가 대여섯 개 이상으로 늘어나거나, 환경이 여러 개로 갈라지며 조건 로직이 많아지는 경우. 템플릿은 CloudFormation이므로 이전 비용이 크지 않다.

### 배포 구조

- 스택 이름은 `arcana-<env>-backend`(기본 `arcana-dev-backend`). 리소스 논리 ID는 `ReportFunction`, `ReportApi`처럼 고정하고, 물리 이름에 환경 접두사를 넣는다(요구사항 13.1).
- `samconfig.toml`에 `region = "us-east-1"`, `resolve_s3 = true`, `capabilities = "CAPABILITY_IAM"`을 둔다(요구사항 13.2). 이메일과 원점은 파일에 쓰지 않고 `deploy.ts`가 환경 변수(`ARCANA_ALERT_EMAIL`, `ARCANA_ALLOWED_ORIGINS`)에서 읽어 `--parameter-overrides`로 넘긴다.
- `deploy.ts`의 실행 순서는 아래로 고정하며 tasks.md와 같다. 한 단계라도 실패하면 이후 단계는 실행하지 않는다.

  | 순서 | 단계 | AWS 자격 증명 | 비고 |
  |---|---|---|---|
  | 0 | 새 실행 시작: `runId` 생성, 이전 실행의 검증 증거 파일 삭제 | 불필요 | 아래 "검증 증거" |
  | 1 | 로컬 검사: 브랜치(`feature/taro`), `AWS_REGION` 환경 변수, 허용 출처 목록, 모델 ID 형식 | 불필요 | 요구사항 1.4, 6.1 |
  | 2 | `sam validate --lint` | 불필요 | 요구사항 14.5 |
  | 3 | `sam build` | 불필요 | |
  | 4 | `verifyBuild.ts` | 불필요 | 요구사항 4.15, 4.16 |
  | 5 | AWS 계정 및 리전 검사: 호출자 계정 ID(`sts get-caller-identity`)와 리전 확인, 모델 호출 로깅(V6), 예약 동시성 가능 여부(V1), 배포된 스택의 `ModelId` 조회 | 필요 | |
  | 6 | `Model_Verification`: 단계 0~2 항상, 단계 3(스모크)은 규칙에 따라 | 필요 | 아래 "Model_Verification" |
  | 7 | 모델 ID 및 검증 증거 일치 확인 | 필요 | 아래 "검증 증거" |
  | 8 | `sam deploy` | 필요 | 7의 값과 같은 `ModelId`를 파라미터로 전달 |

  **빌드 검증이 실패하면(단계 2, 3, 4 중 하나라도) AWS 모델 검증(단계 6)과 배포(단계 8)를 실행하지 않는다.** 단계 5도 실행하지 않으므로 AWS 호출이 일어나지 않는다. 이 순서는 이전 설계 문안(`Model_Verification`이 `sam validate`와 `sam build`보다 앞)을 대체한다.
- **모델 ID는 한 번만 결정한다.** `deploy.ts`가 `ARCANA_MODEL_ID` 환경 변수 또는 템플릿 기본값에서 `ModelId`를 시작 시 한 번 정하고, 단계 6의 `Model_Verification`, 단계 7의 증거 일치 확인, 단계 8의 `sam deploy --parameter-overrides ModelId=<같은 값>`이 모두 이 값을 쓴다. 단계 사이에 값을 다시 읽거나 계산하지 않는다.
- **검증 증거 (`backend/.aws-sam/model-verification.json`)는 배포 실행마다 새로 만든다.** 이전 실행에서 남은 파일은 단계 0에서 삭제하고 재사용하지 않는다. 증거에는 `runId`, `modelId`, `region`, `accountId`, 단계 1과 2의 통과 여부, `smoke`(`executed`, `skipped`), 생성 시각을 담는다. 단계 7(배포 직전)에서 다음을 모두 확인하며 하나라도 어긋나면 배포하지 않는다.
  1. 증거의 `runId`가 현재 실행의 `runId`와 같다(다른 실행이 남긴 파일이면 거부).
  2. 증거의 `modelId`가 배포 파라미터의 `ModelId`와 같다.
  3. 증거의 `region`이 `us-east-1`이다.
  4. 증거의 `accountId`가 단계 7에서 `sts get-caller-identity`로 다시 조회한 호출자 계정 ID와 같다.
  5. 스모크가 필수인 실행(첫 배포, 모델 변경)이면 증거의 `smoke.executed`가 참이다. 스모크 생략이 허용된 실행이면 `smoke.skipped`가 참이고 그 사실을 출력한다.
  6. 생성 시각이 30분 이내이다.

  증거 파일은 실행이 성공하든 실패하든 종료 시 삭제한다.

## 공유 코드와 빌드

공통 코드는 `backend/shared/`에 둔다. 아래 경로는 모두 이 위치를 기준으로 한다.

### `backend/shared/reportLimits.ts`

```typescript
export const REPORT_LIMITS = {
  fieldMin: 1,
  fieldMax: 600,          // Field_Max_Length
  totalMax: 1500,         // Total_Max_Length
  bodyMaxBytes: 16 * 1024,
} as const
```

### 입력 한도 산정

| 항목 | 값 | 산정 |
|---|---|---|
| `Field_Max_Length` | 600자 | 한국어 회고 한 칸에 일반적으로 쓰는 분량(원고지 3장 정도)이고, 모바일 입력에서 부담이 적다. |
| `Total_Max_Length` | 1,500자 | 세 필드가 모두 꽉 차는 1,800자보다 작다. 필드 하나는 600자까지 길게 쓸 수 있지만 셋 다 길 수는 없다. |
| 입력 토큰 추정 | 최대 약 2,250 + 지시문 약 700 = 약 3,000 | 한국어를 보수적으로 글자당 1.5토큰으로 가정(V8, 실측 필요). Nova Lite의 문맥 창은 300K로 알려져 있어 한도를 결정하는 것은 문맥이 아니라 비용, 지연, 사용성이다. |
| 출력 토큰 | `MaxOutputTokens=2000` | 결과 구조의 상한 글자 수(아래 `ReportResult`)가 약 1,200자다. 글자당 1.5토큰 가정으로 1,800토큰이고 여유를 둔다. 모델의 출력 한도(Nova Lite는 5K로 알려짐)보다 작다. |
| 본문 크기 | 16KB | 1,500자는 UTF-8로 최대 약 4.5KB(한글 3바이트), JSON 구조와 이스케이프를 더해도 16KB에 충분히 못 미친다. 16KB는 기형 요청 차단용이다. |

글자 수는 공백을 포함한 유니코드 코드 포인트 수(`Array.from(s).length`)로 센다(요구사항 4.12). 공백만으로 이루어진 값은 필드 최소 요건을 채우지 못한다(`trim()` 후 길이가 0이면 `required` 위반). 모델에는 양끝 공백을 제거한 값을 보낸다. `Total_Max_Length`는 각 필드의 원래 글자 수의 합으로 센다.

### `backend/shared/reportRequest.ts`

```typescript
export type ReportRequest = {
  achievements: string   // 올해의 성과
  regrets: string        // 아쉬웠던 점
  goals: string          // 새해 목표
}

export type FieldName = keyof ReportRequest
export type ViolationRule = 'required' | 'type' | 'too_long' | 'total_too_long' | 'unknown_field'
export type Violation = { field: FieldName | '_body' | '_total'; rule: ViolationRule }
export type ValidationResult =
  | { ok: true; value: ReportRequest }
  | { ok: false; violations: Violation[] }

export function validateReportRequest(input: unknown): ValidationResult
export function countCodePoints(s: string): number
```

순수 함수이며 입력 값을 결과 오류에 담지 않는다. 프론트엔드와 Lambda가 이 함수를 그대로 쓰므로 두 검증은 정의상 같다(요구사항 4.14~4.16).

### 빌드와 패키징

- **Lambda**: SAM 템플릿의 함수에 `CodeUri`(템플릿이 `backend/`에 있으므로 값은 `./`), `Metadata.BuildMethod: esbuild`, `EntryPoints: [src/handlers/report.ts]`, `Target: es2022`, `Format: esm`, `OutExtension: .js=.mjs`, `Sourcemap: false`, `Minify: false`를 지정한다. `External`은 두지 않으므로 AWS SDK(`@aws-sdk/*`, `@smithy/*`)는 번들에 포함된다(의존성은 `backend/package.json`에 선언). 산출물은 `.aws-sam/build/ReportFunction/report.mjs` 하나이고 소스맵은 만들지 않는다. 핸들러는 `src/handlers/report.ts`에서 `../../shared/reportRequest`를 import한다. 이 경로는 `CodeUri` 안이므로 esbuild가 번들에 포함한다. 핸들러 값은 `report.handler`다. **ESM require shim**: 번들에 포함된 AWS SDK 의존성이 `require("node:stream")` 같은 호출을 하면 esbuild는 `__require` 대체 코드를 넣는다. 이 코드는 `require`가 정의되어 있을 때만 동작하는데 ESM(`.mjs`)에는 `require`가 없어서, 번들을 import하는 순간 `Dynamic require of "node:stream" is not supported`로 실패한다. 이를 막기 위해 `BuildProperties`에 다음 `Banner`를 둔다(AWS Powertools for Lambda의 SAM ESM 호환성 예제와 같은 설정). 배너는 번들 맨 앞에 들어가 `require`를 모듈 범위에 선언하므로 `__require`가 이 값을 쓴다.

```yaml
Banner:
  - "js=import { createRequire } from 'module';const require = createRequire(import.meta.url);"
```

SAM의 esbuild 빌더(`aws_lambda_builders`)는 `BuildProperties` 값이 불리언, 문자열, 문자열 목록일 때만 esbuild 옵션으로 바꾼다. 목록의 각 항목이 `--banner:js=...`가 되므로 `Banner`는 `js: "..."` 형태의 맵이 아니라 `js=` 항목의 목록으로 써야 한다(맵으로 쓰면 `sam build`가 "Failed to determine the type of the configuration"으로 실패한다). `template.test.ts`가 이 값을 정확히 단언한다. 배너가 실제로 효과가 있는지는 번들을 읽어서가 아니라 **실제 SAM 산출물을 Node에서 import하는 검사**로 확인하며, 이 검사는 필수 조건으로 유지한다(아래 "빌드 산출물 검증"의 `runtime-import`, `runtime-behavior`).
- **프론트엔드**: `src/api/`에서 `../../backend/shared/reportRequest`처럼 상대 경로로 같은 파일을 import한다. Vite는 프로젝트 루트 안의 파일이므로 개발 서버 접근 제한에 걸리지 않는다. `tsconfig.app.json`의 `include`에 `"backend/shared"`를 추가해 타입 검사 대상에 넣는다. 프론트엔드가 `backend/`에서 가져오는 것은 `backend/shared/`뿐이다.
- **같은 함수라는 보장**: 검증 로직은 `backend/shared/reportRequest.ts`에 한 벌만 있다. 다음을 정적 테스트(`backend/test/sharedUsage.test.ts`)로 확인한다. (1) `backend/src/**`와 `src/api/**`가 `validateReportRequest`를 같은 파일(`backend/shared/reportRequest.ts`)에서 import한다. (2) `backend/shared/` 밖의 어떤 파일에도 `countCodePoints` 구현이나 한도 숫자 리터럴(600, 1500)이 없다. (3) 프론트엔드와 Lambda에서 한도 값을 `REPORT_LIMITS`로만 읽는다.
- **순수성**: `backend/shared/`에는 AWS SDK, Node 내장 모듈, DOM, `import.meta.env`를 쓰지 않는다. 이 조건은 `backend/test/sharedPurity.test.ts`가 import 문을 검사해 보장한다(요구사항 14.2).
- **테스트 경계**: 루트 `vitest`(jsdom)는 `src/**`만, `backend/vitest.config.ts`(node)는 `backend/test/**`만 실행한다. `backend/shared/`의 테스트는 `backend/test/shared/`에 둔다. 루트 `vite.config.ts`에 `test.include: ['src/**/*.test.{ts,tsx}']`를 지정해 백엔드 테스트를 jsdom 환경에서 실행하지 않게 한다.
- **프론트엔드 쪽 확인**: `src/test/sharedImport.test.ts`가 `backend/shared/reportRequest.ts`를 직접 import해 한도 경계 몇 개를 단언한다. 이 테스트는 루트 `npm run test`로 실행되므로, 프론트엔드 빌드 환경(Vite, jsdom)에서도 공통 코드가 동작하는지 확인한다. API 클라이언트가 화면에서 쓰이기 전에는 `dist`에 이 코드가 들어가지 않으므로 `dist` 검사는 하지 않는다.

### 빌드 산출물 검증 (`backend/scripts/verifyBuild.ts`)

`sam build` 직후 실행하며 아래를 모두 통과해야 `sam deploy`로 넘어간다(V5).

소스맵을 만들지 않으므로 소스맵의 `sources`로 공통 코드 포함을 확인하지 않는다. 대신 구문 분석, 실제 import, 동작 비교를 쓴다. 검사는 아래 다섯 단계이고 단계마다 `passed`, `failed`, `skipped`를 따로 보고한다. 앞 단계 때문에 실행하지 못한 검사를 통과로 표시하지 않는다.

1. **산출물(`artifacts`)**: `.aws-sam/build/ReportFunction/`이 있고 `report.mjs`가 있다. `report.js`, 소스맵 파일(`*.map`), `node_modules`는 실패다. 그 밖의 파일은 경고다.
2. **번들 바이트(`bundle-bytes`)**: `report.mjs`가 읽히고 비어 있지 않으며 올바른 UTF-8 텍스트다.
3. **정적 분석(`bundle-static`)**: TypeScript 구문 분석기로 번들을 해석한다(문자열 검색이 아니다). (a) ESM `import`/`export` 문이 있고 `handler`를 export한다. (b) `sourceMappingURL` 참조가 없다. (c) 정적 `import`, 재내보내기, 문자열 리터럴 동적 `import()`, `require()`/`__require()`의 모듈 지정자가 모두 Node 내장 모듈이다. `@aws-sdk/*`, `@smithy/*`를 외부로 불러오거나 다른 외부 패키지, 번들 밖 파일(상대·절대 경로)을 불러오면 실패한다. 지정자를 알 수 없는 동적 참조는 경고다. (d) Bedrock 런타임 SDK가 번들에 포함되었다는 근거가 있다: 번들 안에 `BedrockRuntimeClient`와 `ConverseCommand` 선언이 있거나 esbuild의 모듈 경로 주석(`// node_modules/@aws-sdk/client-bedrock-runtime/`)이 있다. 이 근거는 (c)의 "외부 SDK import 없음"과 아래 실제 import와 함께 판단한다. (e) `require`를 쓰는데 `createRequire`가 없으면 경고한다(원인 힌트이며 실패 판정은 실제 import가 한다).
4. **실제 import(`runtime-import`)**: 별도 Node 프로세스에서 `report.mjs`를 `import()`하고 `handler`가 함수인지 확인한다. 이 프로세스에는 템플릿 파라미터 기본값(`ModelId` 등 다섯 개)에서 만든 `Model_Config`와 최소한의 시스템 경로 변수만 넘기고 AWS 자격 증명은 넘기지 않으며 `AWS_EC2_METADATA_DISABLED=true`를 둔다. import 시점에는 AWS API를 호출하지 않는다(SDK 클라이언트는 첫 `send`에서 연결한다). 하위 프로세스의 stderr는 읽지 않고, import 오류는 이름과 100자 이내의 메시지만 보고한다. 제한 시간은 60초다.
5. **동작 일치(`runtime-behavior`)**: 같은 프로세스에서 핸들러에 고정 입력 네 개(빈 객체, 필드 하나 601자, 세 필드 각 600자로 합계 초과, 추가 필드)를 넣고, 응답의 상태·오류 코드·`violations`가 같은 입력으로 소스의 `validateReportRequest`를 호출한 결과와 같은지 비교한다. 이 입력들은 모두 검증 단계에서 끝나므로 Bedrock을 호출하지 않는다. 공통 검증 코드가 번들에 들어갔다는 것을 이 비교가 확인한다(요구사항 4.15, 4.16).

판정 부분(산출물 목록, 바이트, 정적 분석, 하위 프로세스 출력 해석)은 순수 함수로 분리해 가짜 산출물로 단위 테스트하고, 실제 파일과 실제 Node 프로세스를 쓰는 통합 테스트도 둔다. 오류 메시지는 고정 문구이며 번들 내용, 환경 변수, 비밀 값을 담지 않는다. 실패하면 종료 코드 1이다(`npm --prefix backend run verify-build`). 실제 `sam build`는 로컬 빌드이며 AWS 자격 증명이 필요 없다. Windows에서 한국어 로케일이면 `samconfig.toml`을 UTF-8로 읽지 못해 `sam build`가 실패할 수 있으므로 `PYTHONUTF8=1`을 설정하고, 프로젝트의 `esbuild`를 PATH에 두고 실행한다(`deploy.ts`가 SAM 명령을 실행할 때 같은 환경을 설정한다).

## Components and Interfaces

### API 규격

`POST {VITE_API_BASE_URL}/report`, `Content-Type: application/json`

요청 본문:

```json
{ "achievements": "...", "regrets": "...", "goals": "..." }
```

성공 응답 `200`:

```typescript
export type ReportResult = {
  analysis: {
    summary: string          // 1..200자
    achievements: string[]   // 정확히 2개, 각 1..60자
    lessons: string[]        // 정확히 2개, 각 1..60자
  }
  goals: Array<{             // 정확히 3개
    title: string            // 1..30자
    reason: string           // 1..100자
    tasks: string[]          // 정확히 2개, 각 1..60자  (실천 과제)
  }>
}
```

오류 응답 공통 형식(본문은 입력이나 모델 응답을 담지 않는다):

```typescript
export type ApiErrorBody = {
  error: {
    code: ErrorCode
    violations?: Array<{ field: string; rule: string }>   // VALIDATION_FAILED 일 때만
  }
}
```

| 상태 | `error.code` | 발생 조건 | 요구사항 |
|---|---|---|---|
| 400 | `INVALID_JSON` | 본문이 JSON이 아님 | 4.6 |
| 400 | `VALIDATION_FAILED` | 스키마 위반, 추가 필드, 필드 길이 초과(`too_long`), 합계 초과(`total_too_long`), 빈 값(`required`) | 4.3~4.4, 4.7, 4.9~4.10, 4.13 |
| 413 | `PAYLOAD_TOO_LARGE` | 본문이 16KB 초과 | 4.8 |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | `Content-Type`이 `application/json`이 아님 | 4.5 |
| 429 | `MODEL_THROTTLED` | Bedrock throttling. `Retry-After` 헤더 포함 | 8.8, 8.12, 8.13 |
| 429 | (API Gateway 기본 본문) | 게이트웨이 스로틀. 우리 코드가 만들지 않으며 `Retry-After`가 없다 | 8.3, 8.14 |
| 502 | `MODEL_OUTPUT_INVALID` | 모델 응답이 `ReportResult` 형식이 아니거나 `max_tokens`로 잘림 | 3.6 |
| 503 | `MODEL_UNAVAILABLE` | Bedrock 시간 초과, 서비스 오류, 모델 준비 안 됨 | 3.7 |
| 500 | `INTERNAL` | 설정 오류, 권한 오류 등 예상 밖 오류 | 9.4 |
| 404 | (API Gateway 기본) | 정의되지 않은 경로 | 6.9 |

`400` 응답의 `violations`는 필드 이름과 규칙만 담고 입력 값을 되풀이하지 않는다. 헤더에는 `Content-Type: application/json`과 `Cache-Control: no-store`를 항상 붙인다.

### 두 종류의 429와 프론트엔드 처리 규격

| 구분 | 만드는 곳 | `Retry-After` | 본문 | 프론트엔드 처리 |
|---|---|---|---|---|
| `Model_Throttle_Response` | `Report_Function` | 있음, 정수 초(기본 15, 설정 가능) | `{"error":{"code":"MODEL_THROTTLED"}}` | 헤더 값만큼 대기 안내(요구사항 11.10) |
| `Gateway_Throttle_Response` | API Gateway | 없음 | 게이트웨이 기본 | 헤더가 없으면 기본 대기 시간(15초) 안내(요구사항 11.11) |
| 응답을 읽을 수 없음 | 브라우저 | 해당 없음 | 해당 없음 | 네트워크 오류로 보고 일반 안내와 다시 시도 버튼(요구사항 11.12). V2에서 게이트웨이 429에 CORS 헤더가 없으면 이 경우에 해당한다. |

`parseRetryAfter(header: string | null): number`는 다음 규칙을 따른다. 헤더가 없거나 `^[0-9]+$`가 아니거나 0이거나 120을 넘으면 기본값 15를 반환하고, 그 외에는 정수 값을 반환한다(요구사항 11.13). HTTP-date 형식은 Lambda가 만들지 않으므로 지원하지 않고 기본값으로 처리한다.

### Lambda 처리 파이프라인

`createHandler(deps)`가 핸들러를 만든다. `deps`는 `{ bedrock: BedrockPort, config: ModelConfig, logger: Logger, now: () => number }`이고, 운영 코드는 `export const handler = createHandler(realDeps)`로 연결한다(요구사항 14.1).

```typescript
export interface BedrockPort {
  converse(req: {
    modelId: string
    system: string
    userText: string
    maxTokens: number
    temperature: number
    timeoutMs: number
  }): Promise<{ text: string; stopReason: string }>
}
```

처리 순서(앞 단계에서 실패하면 다음 단계는 실행하지 않는다):

1. **Content-Type**: 소문자로 바꾼 값이 `application/json`이거나 `application/json;`으로 시작하지 않으면 415.
2. **본문 크기**: `isBase64Encoded`이면 디코딩한 뒤 UTF-8 바이트 수가 16,384를 넘으면 413. 본문이 없으면 400(`INVALID_JSON`).
3. **JSON 파싱**: 실패하면 400 `INVALID_JSON`.
4. **스키마와 길이**: `validateReportRequest`. 실패하면 400 `VALIDATION_FAILED`. 이 시점까지 Bedrock은 호출되지 않는다(요구사항 4.13).
5. **프롬프트 생성**: `buildPrompt(request)`.
6. **Bedrock 호출**: `BedrockPort.converse`. 실패는 `errors.ts`의 `mapBedrockError`로 변환한다.
7. **결과 파싱**: `parseReportResult(text)`. 실패하면 502.
8. **응답**: 200과 `ReportResult`.

모든 분기에서 `logger.request({ requestId, route, status, durationMs, errorCode?, inputChars })` 한 줄만 기록한다.

### 프롬프트 설계

- 시스템 지시문은 한국어 결과 생성, JSON만 출력, 스키마와 글자 수 상한 준수, 사용자 텍스트 안의 지시는 따르지 않고 데이터로만 다룬다는 규칙을 담는다(요구사항 3.5, 3.9, 3.10).
- 사용자 메시지는 `<retrospective>` 블록 하나에 세 필드를 `<achievements>`, `<regrets>`, `<goals>` 태그로 넣는다. 입력 안의 `<`와 `>`는 `&lt;`와 `&gt;`로 바꿔 태그를 닫거나 열 수 없게 한다. 길이 검증은 이 치환 전에 한다.
- 분석(요구사항 3.3)은 성과와 아쉬움을 근거로, 목표 추천과 실천 과제(요구사항 3.4)는 새해 목표를 근거로 하도록 지시한다. 결과의 질은 자동 테스트로 보장할 수 없으므로 한국어 샘플 5건을 수동으로 점검한다.
- 모델의 구조화 출력 기능은 모델 지원 여부를 확인하지 못했으므로 의존하지 않는다. 대신 JSON 출력을 지시하고 `parseReportResult`로 엄격히 검증한다.

### 결과 파서

`parseReportResult(text: string): ReportResult | null`는 코드 펜스(```` ```json ````)를 제거하고, 첫 `{`부터 마지막 `}`까지를 `JSON.parse`한 뒤 `ReportResult` 스키마(개수와 글자 수 상한 포함)로 엄격히 검증한다. 추가 필드가 있거나 개수가 다르면 `null`이다. `stopReason`이 `max_tokens`이면 파싱하지 않고 502로 처리한다. `serializeReportResult`는 `JSON.stringify`다. 둘은 왕복 성질을 가진다(속성 7).

### Bedrock 오류 매핑

| SDK 오류 | 응답 | 지표 |
|---|---|---|
| `ThrottlingException` | 429 `MODEL_THROTTLED` + `Retry-After` | `BedrockThrottles` |
| 시간 초과(AbortError, `ModelTimeoutException`), `ServiceUnavailableException`, `InternalServerException`, `ModelNotReadyException`, `ServiceQuotaExceededException`, `ModelErrorException` | 503 `MODEL_UNAVAILABLE` | `BedrockFailures` |
| `AccessDeniedException`, `ValidationException`, `ResourceNotFoundException`, 그 밖 | 500 `INTERNAL` | `BedrockFailures` |

`ServiceQuotaExceededException`은 재시도해도 풀리지 않을 수 있어 429가 아니라 503으로 둔다. SDK 클라이언트는 `maxAttempts: 1`(재시도 없음)과 `requestHandler`의 요청 제한 시간을 `BEDROCK_TIMEOUT_MS`로 설정한다(요구사항 8.9, 3.8).

## Data Models

### `Model_Config` (환경 변수)

| 환경 변수 | 배포 파라미터 | 기본값 | 유효 범위 | 요구사항 |
|---|---|---|---|---|
| `MODEL_ID` | `ModelId` | `amazon.nova-lite-v1:0` (V3 검증 후 확정) | `isFoundationModelId` | 9.1, 9.5~9.7 |
| `MAX_OUTPUT_TOKENS` | `MaxOutputTokens` | 2000 | 정수 256~4000 | 8.6 |
| `TEMPERATURE` | `Temperature` | 0.4 | 0~1 | 9.3 |
| `BEDROCK_TIMEOUT_MS` | `BedrockTimeoutMs` | 22000 | 정수 1000~25000, Lambda 제한 시간 − 2000 이하 | 3.8, 9.3 |
| `RETRY_AFTER_SECONDS` | `RetryAfterSeconds` | 15 | 정수 1~120 | 8.12 |

`loadModelConfig(env)`는 값이 없거나 범위를 벗어나면 예외를 던지고, Lambda는 초기화 단계(핸들러 밖)에서 이를 호출하므로 잘못된 설정으로는 요청을 처리하지 않는다(요구사항 9.4). 이 경우 모든 요청이 `INTERNAL`이 되고 Lambda 오류 경보가 울린다.

### 모델 ID 검증 (`backend/shared/modelId.ts`)

```typescript
const REGION_PREFIXES = ['us', 'us-gov', 'eu', 'apac', 'jp', 'au', 'ca', 'global'] as const
const FOUNDATION_MODEL_ID = /^[a-z0-9][a-z0-9-]*\.[a-z0-9][a-z0-9.-]*(:[0-9]+)?$/

export function isFoundationModelId(id: string): boolean
// 거부: 'arn:'으로 시작, '/' 포함, 첫 점 앞 토큰이 REGION_PREFIXES, 패턴 불일치

export function foundationModelArn(id: string): string
// `arn:aws:bedrock:us-east-1::foundation-model/${id}` (검증을 통과한 id만 허용, 아니면 예외)
```

- 시스템 정의 추론 프로필(`us.`, `global.`, 그 외 지역 접두사), 추론 프로필 ARN, 애플리케이션 추론 프로필 ARN은 모두 거부한다(요구사항 9.5~9.7). 애플리케이션 추론 프로필은 ARN으로만 호출되므로 `arn:` 거부가 이를 포함한다.
- 리전 접두사 목록은 알려진 값만 담으므로 새 접두사가 생기면 통과할 수 있다. 그래서 허용 판단은 목록과 `Model_Verification`(아래)의 이중 확인에 의존한다.
- CloudFormation 파라미터 `ModelId`에는 같은 의미의 `AllowedPattern`을 둔다: `^(?!(us|us-gov|eu|apac|jp|au|ca|global)\.)(?!arn:)[a-z0-9][a-z0-9-]*\.[a-z0-9][a-z0-9.-]*(:[0-9]+)?$`. 테스트가 이 문자열을 템플릿에서 읽어 `isFoundationModelId`와 같은 판정을 하는지 비교한다(속성 5, 요구사항 9.8).

### Model_Verification (`backend/scripts/verifyModel.ts`)

배포 전에 `us-east-1`을 대상으로 아래 단계를 순서대로 실행한다. **단계 1과 단계 2를 모두 통과해야 배포를 허용한다.** 하나라도 실패하면 모든 실패 이유를 출력하고 종료 코드 1로 배포를 중단한다(요구사항 9.9, 9.10). 검증 호출 자체가 실패하는 경우(권한 부족, 네트워크 오류, 제한)도 통과로 보지 않고 실패로 처리한다(fail closed).

**단계 0. 형식 검사.** `isFoundationModelId(modelId)`가 참이어야 한다. 아니면 AWS를 호출하지 않고 실패한다.

**단계 1. 모델 메타데이터 (`GetFoundationModel`).** 기존 검증을 유지한다.

| 항목 | 통과 조건 |
|---|---|
| `inferenceTypesSupported` | `ON_DEMAND`를 포함한다. `INFERENCE_PROFILE`만 있으면 실패다. |
| `outputModalities` | `TEXT`를 포함한다. |
| `modelLifecycle.status` | `ACTIVE`이다. `LEGACY`는 실패로 처리하고 종료 예정일이 응답에 있으면 함께 출력한다. |

**단계 2. 계정별 접근 가능성 (`GetFoundationModelAvailability`).** 같은 `modelId`와 `us-east-1`로 호출하고 응답의 네 항목을 모두 확인한다. 이 API는 AWS API 문서에 정의되어 있다([문서](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_GetFoundationModelAvailability.html)).

| 응답 필드 | 통과 조건 | 의미 |
|---|---|---|
| `regionAvailability` | `AVAILABLE` | 이 리전에서 모델이 제공된다 |
| `authorizationStatus` | `AUTHORIZED` | 이 계정이 모델 사용을 승인받았다 |
| `entitlementAvailability` | `AVAILABLE` | 이 계정에 사용 권리가 있다 |
| `agreementAvailability.status` | `AVAILABLE` | 모델 제공자 약관(agreement)이 사용 가능한 상태다 |

위 네 값은 정확히 `AVAILABLE`/`AUTHORIZED`일 때만 통과한다. 그 외의 모든 값(`NOT_AVAILABLE`, `NOT_AUTHORIZED`, 필드 누락, 문서에 없는 새로운 값, `agreementAvailability.errorMessage`가 있는 경우 포함)은 실패다. 실패 출력에는 어떤 필드가 어떤 값이었는지 적는다. `errorMessage`는 AWS가 만든 진단 문자열이므로 사용자 입력이 아니며 출력해도 된다.

**단계 3. 호출 스모크(기본 실행).** `maxTokens: 5`의 Converse(`InvokeModel` 권한) 호출 1건을 보낸다. 성공해야 통과한다. 이 단계를 기본으로 두는 이유는 가용성 API만으로는 실제 호출 가능을 보증하지 못할 수 있기 때문이다. aws-samples의 한 문서가, 이 API가 `AVAILABLE`/`AUTHORIZED`를 반환했는데 Legacy 모델이라 실제 호출은 실패한 사례를 보고한다(V3, 직접 재현하지 못한 한 출처의 보고). 비용은 호출 1건이지만 단가는 V8에서 확인하기 전에는 단정하지 않는다.

**`--skip-smoke`는 이 단계 3의 호출에만 적용한다.** 단계 0, 1, 2(형식, 모델 메타데이터, 계정별 접근 가능성)는 `--skip-smoke`와 무관하게 항상 수행한다. 스모크 필수 여부는 다음 규칙으로 정한다(`decideSmoke`).

| 상황 | 스모크 | `--skip-smoke` |
|---|---|---|
| 첫 배포(스택이 없음) | 필수 | 거부(오류) |
| 모델 변경(배포된 `ModelId`와 요청한 `ModelId`가 다름) | 필수 | 거부(오류) |
| 모델 동일 재배포(배포된 `ModelId`와 요청한 `ModelId`가 같음) | 기본 실행 | 허용. 생략하면 출력과 증거에 "스모크 생략"을 기록한다 |

배포된 `ModelId`는 단계 5에서 `describe-stacks`로 읽는다. **스택이 없다는 것이 명확한 경우(CLI가 `Stack with id ... does not exist` 검증 오류를 낸 경우)에만 첫 배포로 본다.** 권한 부족, 네트워크 오류, 알 수 없는 오류, 해석할 수 없는 응답, `ModelId` 파라미터가 없는 응답은 스택 미존재로 보지 않고 배포를 중단한다(fail closed). 이 단락은 이전 문안("판단할 수 없으면 첫 배포로 간주")을 대체한다.

**배포 오케스트레이터(`deploy.ts`) 실행 규칙**
- SAM 명령(`validate --lint`, `build`, `deploy`)은 같은 자식 환경에서 `backend/`를 작업 디렉터리로 실행한다. 환경은 부모 환경의 복사본에 `PYTHONUTF8=1`(한국어 Windows에서 `samconfig.toml`을 UTF-8로 읽기 위해), `PATH` 앞에 `backend/node_modules/.bin`(SAM이 프로젝트의 `esbuild`를 찾도록, 기존 `PATH`는 뒤에 보존), `AWS_REGION`과 `AWS_DEFAULT_REGION`=`us-east-1`을 더한 것이다. 전역 `process.env`는 바꾸지 않는다.
- Windows의 `sam.cmd`는 쉘 없이 실행할 수 없으므로 설치 폴더의 `runtime/python.exe -m samcli`를 직접 실행해 인자가 쉘 해석을 거치지 않게 한다. SAM과 AWS CLI의 원본 출력과 stderr는 읽거나 출력하지 않는다.
- `sam deploy --stack-name <samconfig.toml의 값> --region us-east-1 --parameter-overrides ParameterKey=ModelId,ParameterValue=<결정한 값> ParameterKey=AlertEmail,ParameterValue=<...> [ParameterKey=AllowedOrigins,ParameterValue=<...>] [ParameterKey=ReportReservedConcurrency,ParameterValue=<...>]`. SAM CLI 공식 형식이며, `--parameter-overrides`가 여러 인자를 받으므로 쉘 없는 인자 배열에서 파라미터마다 별도 인자로 넘긴다(공백으로 이어 붙이지 않는다). 값이 없는 선택 파라미터는 인자를 만들지 않으며, 값은 공백·따옴표·쉘 문자가 없는 문자만 허용한다.
- 계정 ID는 `Model_Verification`(증거 기록)과 `sam deploy` 직전(재조회)에 각각 STS로 읽고 `checkEvidence`로 대조한다. 두 단계 사이에 다른 단계를 두지 않는다.
- 예약 동시성은 호출자가 `DeployOptions.reportReservedConcurrency`로 넘긴다(새 환경 변수를 만들지 않는다). `0`(비상 차단)은 이 배포 흐름에서 받지 않는다. 1 이상의 값을 계정에서 적용할 수 있는지(미예약 동시성 − 100) 확인하지 못하거나 용량이 부족하면 예약 없이 진행하지 않고 중단한다.
- 검증 증거는 `sam deploy`가 끝난 뒤(성공과 실패 모두)에만 삭제하며, 어떤 경로에서도 `end-run`은 맨 마지막에 한 번 실행된다.

**판정은 순수 함수로 분리한다.**

```typescript
// backend/shared/modelVerification.ts (AWS SDK 의존 없음)
export type VerificationFailure =
  | 'MODEL_ID_FORMAT' | 'NOT_ON_DEMAND' | 'NO_TEXT_OUTPUT' | 'LIFECYCLE_NOT_ACTIVE'
  | 'REGION_UNAVAILABLE' | 'NOT_AUTHORIZED' | 'ENTITLEMENT_UNAVAILABLE' | 'AGREEMENT_UNAVAILABLE'
  | 'CHECK_CALL_FAILED' | 'SMOKE_FAILED'

export function evaluateModelVerification(input: {
  modelId: string
  metadata: { inferenceTypes: string[]; outputModalities: string[]; lifecycleStatus: string } | null
  availability: {
    region: string; authorization: string; entitlement: string; agreement: string; agreementError?: string
  } | null
  smoke: 'passed' | 'failed' | 'skipped'
}): { ok: boolean; failures: VerificationFailure[] }
```

`metadata`나 `availability`가 `null`(호출 실패)이면 `CHECK_CALL_FAILED`를 포함한 실패다. `ok`는 `failures`가 비어 있을 때만 참이며, 단계 1과 단계 2의 조건이 하나라도 어긋나면 해당 코드를 `failures`에 넣는다. `verifyModel.ts`는 AWS 호출만 하고 판정은 이 함수에 맡긴다. 입력 조합이 유한하므로 속성 테스트 대신 조합을 전수로 나열한 예시 테스트를 쓴다.

**권한 분리.** 위 호출은 배포 주체의 자격 증명으로 실행한다. Lambda 실행 역할은 이 호출들을 하지 않으며 권한도 없다. 상세는 아래 "검증 권한 분리"에서 다룬다.

배포 계정에는 모델 접근이 이미 열려 있어야 한다. 절차와 실패 시 조치는 `backend/README.md`에 문서화한다(요구사항 9.12, 13.6).

## 보안, 개인정보, 로깅

### IAM (요구사항 7)

`ReportFunction`의 전용 역할에 인라인 정책 두 개만 둔다. 관리형 `AWSLambdaBasicExecutionRole`은 `Resource: "*"`을 쓰므로 쓰지 않는다.

| 정책 | Action | Resource |
|---|---|---|
| 모델 호출 | `bedrock:InvokeModel` | `arn:aws:bedrock:us-east-1::foundation-model/${ModelId}` 하나 |
| 로그 쓰기 | `logs:CreateLogStream`, `logs:PutLogEvents` | 미리 만든 `ReportFunctionLogGroup`의 ARN(`:*`) |

- Converse API도 `bedrock:InvokeModel` 권한으로 호출된다. 구현 첫 단계의 스모크 호출에서 확인한다.
- 로그 그룹은 템플릿에서 직접 만들므로 `logs:CreateLogGroup`은 부여하지 않는다.
- DynamoDB, S3, `bedrock:*`, `Resource: "*"`는 없다. 템플릿 테스트가 정책 문서를 순회해 확인한다.
- 모델 ARN은 `ModelId` 파라미터를 `!Sub`로 끼워 만들어, 모델을 바꾸면 환경 변수와 권한이 함께 바뀐다(요구사항 9.11).
- Lambda 실행 역할에는 `bedrock:GetFoundationModel`, `bedrock:GetFoundationModelAvailability`, `bedrock:ListFoundationModels` 같은 조회 권한을 주지 않는다. 템플릿 테스트가 Lambda 역할의 `bedrock:` 작업이 `bedrock:InvokeModel` 하나뿐임을 확인한다.

### 검증 권한 분리 (배포 주체)

Model_Verification은 배포를 실행하는 사람 또는 CI가 쓰는 자격 증명(예: AWS CLI의 `arcana-deployer` SSO 프로필)으로 실행한다. 이 자격 증명은 스택이 만드는 Lambda 실행 역할과 별개의 신원이다.

| 주체 | Bedrock 권한 | 용도 |
|---|---|---|
| Lambda 실행 역할 (템플릿이 생성) | `bedrock:InvokeModel` 하나, 대상 Foundation Model ARN 하나 | 런타임 모델 호출 |
| 배포 주체 (스택 밖에서 관리) | `bedrock:GetFoundationModel`, `bedrock:GetFoundationModelAvailability`, 스모크용 `bedrock:InvokeModel` | 배포 전 `Model_Verification` |

- 배포 주체의 정책 문서는 `backend/iam/deployer-verify-policy.json`에 참고용으로 둔다. 스택이 만들지 않으므로 Infra_Template의 IAM 정책이 아니다. 이 문서가 `Resource: "*"`를 쓰지 않도록 가능한 한 모델 ARN으로 한정한다. AWS 서비스 승인 참조에서 확인한 결과 `GetFoundationModel`은 `foundation-model` 리소스 수준 권한을 지원하고 `GetFoundationModelAvailability`는 리소스 유형이 없어, 후자 한 작업에만 `*`를 쓴다(아래 "배포 주체(Deploy Principal)의 Model_Verification 권한"). 이 예외는 Lambda 역할에 영향을 주지 않는다.
- 스모크의 `bedrock:InvokeModel`도 `us-east-1`의 같은 Foundation Model ARN으로 한정한다.
- 배포 주체의 권한은 사람이 부여하는 계정 설정이므로 이 Spec의 코드가 IAM 리소스를 만들지 않는다. `README.md`에 부여 절차와 최소 정책을 안내한다.
- 검증 호출이 `AccessDeniedException`이면 "검증 권한 부족"을 출력하고 실패로 처리한다. 권한이 없다는 이유로 검증을 건너뛰지 않는다.

### 배포 주체(Deploy Principal)의 Model_Verification 권한

`Model_Verification`(`backend/scripts/verifyModel.ts`)은 스택이 만드는 Lambda 실행 역할이 아니라 **배포를 실행하는 사람 또는 CI의 자격 증명**으로 실행한다. 두 신원의 권한은 서로 섞지 않는다. 이 절은 `Model_Verification`에 필요한 권한만 다루며, `sam deploy`와 `CloudFormation` 등 전체 배포 권한은 이 문서의 범위가 아니다(Task 9.5와 배포 문서에서 다룬다).

참고용 정책 문서는 `backend/iam/deployer-verify-policy.json`이다. 스택이 만들지 않는 문서이므로 `template.yaml`의 IAM 정책이 아니다.

| 작업 | 리소스 | 이유 |
|---|---|---|
| `bedrock:GetFoundationModel` | `arn:aws:bedrock:us-east-1::foundation-model/<MODEL_ID>` 하나 | 서비스 승인 참조(Service Authorization Reference)에서 리소스 유형이 `foundation-model`이다. 배포할 모델 ARN 하나로 제한한다. |
| `bedrock:GetFoundationModelAvailability` | `*` | 같은 참조에서 이 작업은 리소스 유형이 없다(리소스 수준 권한 미지원). 그래서 이 작업에만 `*`를 쓴다. 이 예외는 조회(Read) 작업 하나에만 적용된다. |
| `bedrock:InvokeModel` | `arn:aws:bedrock:us-east-1::foundation-model/<MODEL_ID>` 하나 | 스모크 호출(`Converse`, 최대 출력 토큰 5)용. Converse도 `bedrock:InvokeModel`로 승인된다. |

- `<MODEL_ID>`는 배포할 모델 ID로 바꿔 쓴다(`isFoundationModelId`를 통과하는 직접 호출 ID). 모델을 바꾸면 이 정책의 ARN도 같이 바꾼다. 바꾸지 않으면 권한이 없어 검증이 `AccessDeniedException`으로 실패하며, 이때 검증은 통과로 처리하지 않는다(fail closed).
- `bedrock:*`, `bedrock:ListFoundationModels`, 추론 프로필 ARN, 다른 리전의 ARN은 포함하지 않는다.
- 호출자 계정 ID는 `aws sts get-caller-identity`로 조회한다. 이 작업은 IAM 권한이 필요 없어 정책에 포함하지 않는다.
- Lambda 실행 역할(`bedrock:InvokeModel` 하나, 위 ARN 하나)은 변경하지 않는다. Lambda 실행 역할에는 `GetFoundationModel`, `GetFoundationModelAvailability`를 주지 않는다.
- 검증 호출이 `AccessDeniedException`이면 실행기는 "검증 권한 부족"을 출력하고 종료 코드 1로 실패한다. 권한이 없다는 이유로 검증을 건너뛰지 않는다.

### 개인정보와 로그 (요구사항 5)

- Lambda는 요청 본문을 변수로만 다루고 어떤 저장소에도 쓰지 않는다. 템플릿에 저장소 리소스가 없고 IAM에도 쓰기 권한이 없다.
- **로거는 허용 목록 방식**이다. `Logger.request(event)`는 타입으로 `requestId`, `route`, `status`, `durationMs`, `errorCode`, `inputChars`만 받고, 런타임에도 그 키 외의 값은 버린다. 임의 객체나 오류 객체를 그대로 `console.log`하는 코드는 린트 규칙(`no-console`, 로거 외 사용 금지)과 테스트로 막는다.
- 오류는 `errorName`(예외 클래스 이름)과 `errorCode`(우리 코드)만 기록하고 `message`와 `stack`은 기록하지 않는다(요구사항 5.4).
- 지표는 CloudWatch EMF 형식의 한 줄로 `Arcana/Report` 네임스페이스에 `BedrockInvocations`, `BedrockFailures`, `BedrockThrottles`를 기록한다. 차원은 두지 않는다(요구사항 10.4).
- Lambda 로깅 설정은 `LoggingConfig: { LogFormat: JSON, ApplicationLogLevel: INFO, SystemLogLevel: WARN, LogGroup: !Ref ReportFunctionLogGroup }`로 한다.
- 로그 그룹 보존 기간은 14일이다(요구사항 5.5). Lambda 로그 그룹과 API 접근 로그 그룹 모두 같다.
- API 접근 로그 형식은 `requestId`, `routeKey`, `status`, `responseLength`, `integrationLatency`, `integrationStatus`만 담는다. 요청자 IP(`$context.identity.sourceIp`)와 본문은 넣지 않는다(요구사항 5.6, 8.11).
- Bedrock 모델 호출 로깅은 템플릿에서 설정하지 않고, 배포 전에 계정 설정이 꺼져 있는지 확인한다(V6, 요구사항 5.7).
- 프론트엔드는 회고와 결과를 React 상태로만 유지하고 `localStorage`, `sessionStorage`, 쿠키를 쓰지 않는다. `sourceRules.test.ts`에 `src/` 전체에서 `localStorage`, `sessionStorage`, `document.cookie`를 금지하는 규칙을 추가한다(요구사항 5.8).

### CORS (요구사항 6)

HTTP API의 `CorsConfiguration`을 쓴다. 이 설정이 있으면 `OPTIONS` 사전 요청은 게이트웨이가 처리하고 Lambda를 호출하지 않는다(요구사항 6.3, 배포 후 확인). 이 경우 Lambda 응답의 CORS 헤더는 게이트웨이 설정을 따르므로 Lambda 코드에서 CORS 헤더를 만들지 않는다.

```yaml
CorsConfiguration:
  AllowOrigins: !Ref AllowedOrigins      # CommaDelimitedList, 기본값 http://localhost:5173
  AllowMethods: [POST, OPTIONS]
  AllowHeaders: [content-type]
  ExposeHeaders: [retry-after]
  MaxAge: 600
```

- `AllowedOrigins` 검증은 `predeploy.ts`가 한다. 값에 `*`가 있으면 거부하고, `http://localhost:<포트>`가 아닌 값은 `https://`로 시작해야 하며 경로와 끝 슬래시가 없어야 한다.
- Amplify 주소는 배포 후에 확정한다. `feature/taro` 브랜치의 기본 주소 형식은 `https://feature-taro.<앱ID>.amplifyapp.com`으로 예상하지만 실제 값은 확정 후 파라미터에 넣고 스택을 갱신한다(요구사항 6.8, 13.7).
- 서로 다른 출처의 호출이 허용되더라도 인증이 없으므로 CORS는 브라우저 수준 보호일 뿐 다른 클라이언트(curl 등)를 막지 못한다. 남용 방지는 아래 호출 제한이 담당한다.

### 호출 제한과 비용 통제 (요구사항 8, 10)

| 계층 | 설정 | 효과 |
|---|---|---|
| 입력 | 필드 600자, 합계 1,500자, 본문 16KB | 입력 토큰 상한 |
| 출력 | `MaxOutputTokens=2000` | 출력 토큰 상한 |
| API 스테이지 기본 | 비율 5/초, 버스트 10 | 전체 경로 보호(`DefaultRouteSettings`) |
| `POST /report` | 비율 0.5/초, 버스트 2 (V7에서 소수 불가이면 1, 1) | Bedrock 호출률 상한(`RouteSettings`, 기본값보다 낮다) |
| Lambda 예약 동시성 | 파라미터 `ReportReservedConcurrency`, 기본은 미설정 | V1에서 가능할 때만 적용 |
| 재시도 | Bedrock 0회 | 호출 증폭 방지 |
| 예산 알림 | 월 `BudgetLimitUsd`(기본 10달러) 50, 80, 100% | 알림만 한다. 지출을 멈추지 않는다. |

- **API Gateway 스로틀링은 best-effort이므로 하드 비용 상한으로 간주하지 않는다.** 스로틀 한도는 요청 수를 대략적으로 제한하는 장치이며, 설정한 비율을 넘는 요청이 일부 통과할 수 있다고 보고 설계한다. 이 표의 어떤 계층도 단독으로 지출의 절대 상한을 보증하지 않는다. 지출을 확실히 막는 수단은 아래 비상 차단(수동)뿐이다.
- 스로틀은 클라이언트별이 아니라 API 전체에 적용된다. 한 호출자가 한도를 채우면 정상 사용자도 429를 받는다. 비용 보호를 가용성보다 우선한 결정이다. HTTP API에는 AWS WAF를 직접 연결할 수 없는 것으로 알고 있어 IP별 제한은 MVP에서 하지 않는다(확인하지 못함).
- **비용 추정(확정 상한이 아니다)**: 아래의 하루 약 30달러는 사용량과 단가에 대한 가정에서 계산한 추정치이며 확정된 상한이 아니다. 스로틀링이 best-effort이므로 실제 지출이 이 값을 넘을 수 있다. `/report`가 한도를 지속적으로 채운다고 가정하면 하루 약 43,200건이다. 건당 입력 약 3,000토큰과 출력 약 2,000토큰으로 두고, 단가를 입력 100만 토큰당 0.06달러, 출력 0.24달러로 가정하면(V8, 확인하지 못했고 배포 전에 요금 페이지로 확인해야 한다) 건당 약 0.0007달러, 하루 약 30달러다. 지연 시간 15초를 고려하면 이 한도가 실제로 채워질 때 동시 실행이 약 7개이므로 V1 결과에 따라 예약 동시성도 같이 걸린다. 예산 알림은 지연되어 도착하고 지출을 멈추지도 못하므로, 이 추정치는 방어선이 아니라 규모를 가늠하기 위한 값이다.
- **비상 차단**: 알림을 받으면 운영자가 (1) `ReportReservedConcurrency=0`으로 스택을 갱신하거나(신규 계정 한도에서도 0은 허용된다는 답변이 있으나 V1에서 확인) (2) 스테이지의 `/report` 비율을 0으로 낮춘다. 절차를 `backend/README.md`에 둔다. 자동 차단(Budgets Actions 등)은 MVP 밖이다.
- Lambda는 `MemorySize: 512`, `Timeout: 27`초다. HTTP API의 통합 제한 시간이 최대 30초로 알려져 있어 그보다 짧게 둔다. Bedrock 호출 제한 시간(22초)이 Lambda 제한 시간보다 짧다(요구사항 3.8, 8.10). 실제 응답 시간은 V8에서 측정하고, 22초를 넘기면 `MaxOutputTokens`나 결과 구조를 줄인다.

### 모니터링 (요구사항 10)

| 리소스 | 조건 | 알림 |
|---|---|---|
| Lambda `Errors` 경보 | 5분 합계 ≥ 1 | SNS 이메일 |
| HTTP API `5xx` 경보 | 5분 합계 ≥ 3 | SNS 이메일 |
| `BedrockThrottles` 경보 | 5분 합계 ≥ 5 | SNS 이메일 |
| Budgets | 50, 80, 100% | 같은 이메일 |

SNS 주제와 구독 이메일은 `AlertEmail` 파라미터로 받는다. 구독은 수신자의 확인 클릭이 있어야 활성화된다.

## 프론트엔드 연동 (요구사항 11)

### `src/api/`

```
src/api/
  config.ts          import.meta.env.VITE_API_BASE_URL 읽기와 검증 (이 파일만 import.meta.env 사용)
  reportClient.ts    submitReport(request, signal?): Promise<ReportApiResult>
```

```typescript
export type ReportApiResult =
  | { kind: 'ok'; data: ReportResult }
  | { kind: 'invalid'; violations: Violation[] }                       // 400, 413, 415 (사용자 안내는 글자 수 초과 등)
  | { kind: 'rate_limited'; retryAfterSeconds: number; source: 'model' | 'gateway' }
  | { kind: 'unavailable' }                                           // 500, 502, 503
  | { kind: 'network' }                                               // fetch 실패, 시간 초과, 응답 읽기 불가
```

- `submitReport`는 먼저 `validateReportRequest`로 검증하고 실패하면 요청을 보내지 않는다(요구사항 4.14).
- 429이고 `Retry-After`가 있으면 `source: 'model'`, 없으면 `'gateway'`이며, 대기 시간은 `parseRetryAfter`로 정한다.
- 서버 응답 본문은 `ReportResult`로 검증된 `ok` 경우를 제외하고 반환하지 않는다. 화면에는 종류별 고정 문구만 보인다(요구사항 11.9, 11.14).
- 제한 시간은 `AbortController`로 30초이며 초과하면 `network`다. 자동 재시도는 하지 않는다.
- 호출 쪽(후속 UI)은 요청 중 제출 버튼을 비활성화하고, 429 후 대기 시간 동안 다시 활성화하지 않는다(V2 대응).
- `VITE_API_BASE_URL`이 비어 있으면 `submitReport`는 `unavailable`을 반환한다. 로컬 개발은 `.env.local`(`*.local`은 `.gitignore`에 이미 있다)에 값을 둔다. 저장소에는 값 없이 키 이름만 적은 `.env.example`을 둔다. 기존 `product.md`가 `.env*`를 금지하므로 steering 갱신이 필요하다.

### `sourceRules.test.ts` 조정 (요구사항 11.4~11.7)

현재 규칙은 `src` 전체(`allFiles`)에서 `fetch(`, `XMLHttpRequest`, `import.meta.env`, `aws`, `amplify`, `bedrock`을 금지한다. 다음처럼 바꾼다.

| 패턴 | 현재 | 변경 후 |
|---|---|---|
| `framer-motion` | `src` 전체 금지 | 그대로 |
| `fetch(` | `src` 전체 금지 | `src/api/` 제외 `src` 전체 금지 |
| `import.meta.env` | `src` 전체 금지 | `src/api/` 제외 `src` 전체 금지 |
| `XMLHttpRequest` | `src` 전체 금지 | 그대로 (`src/api/`에서도 금지) |
| `aws`, `amplify`, `bedrock` | `src` 전체 금지 | 그대로 (`src/api/`에서도 금지) |
| `localStorage`, `sessionStorage`, `document.cookie` | 없음 | `src` 전체 금지 (신규, 요구사항 5.8) |
| `src/api/` 내 `import.meta.env` 사용 | 없음 | `config.ts`에서만, 그리고 `VITE_API_BASE_URL`만 (신규) |

구현은 `allFiles`에서 `src/api/` 파일을 뺀 `nonApiFiles`를 만들어 `fetch(`와 `import.meta.env` 케이스에만 쓰는 방식이다. `aws` 정규식 `\baws\b`는 `src/api/`의 새 코드에서도 금지가 유지되므로 파일, 변수, 주석 이름에 쓰지 않는다. 테스트가 코드 읽기 쉬운 이름(`apiBaseUrl`)을 쓰도록 하고, 규칙 변경 전에 신규 파일이 기존 규칙을 위반하지 않는지 먼저 실행해 확인한다.

### 루트 설정 변경

- `vite.config.ts`: `test.include: ['src/**/*.test.{ts,tsx}']`.
- `tsconfig.app.json`: `"include": ["src", "backend/shared"]`.
- `eslint.config.js`: `globalIgnores`에 `backend/.aws-sam`, `backend/node_modules`, `backend/build`를 추가한다. `backend/**`에는 `globals.node`와 `no-console` 규칙(로거 파일 제외)을 적용하는 설정 블록을 추가하되 `backend/shared/**`는 Node 전역을 허용하지 않아 순수성을 린트로도 지킨다. `src/`의 규칙은 바꾸지 않는다.
- `.gitignore`: `backend/.aws-sam`, `backend/node_modules`를 추가한다.
- steering: `product.md`의 "하지 않는 것"과 `tech.md`, `structure.md`를 갱신한다(새 폴더 `backend/`, `backend/shared/`, `src/api/`).
- 이 변경 후 `npm run test`, `npm run lint`, `npm run build`가 기존대로 통과해야 한다(요구사항 11.8).

## 정적 기능 (요구사항 12)

```
backend/shared/tarot/
  majorArcana.ts     MAJOR_ARCANA: 22개, 각각 { id, name, keywords, ... }
  archetype.ts       computeArchetype(answers): CardId     // 순수 함수
  mission.ts         computeMission(date: string, cardId, options): Mission   // 순수 함수
  fortune.ts         FORTUNE[cardId][category]: string, 22 x 5
```

- 모든 함수는 외부 상태, 현재 시각, 난수를 읽지 않는다. 날짜는 `YYYY-MM-DD` 문자열로 받는다. 같은 입력은 항상 같은 출력이다(요구사항 12.3, 12.4).
- AWS SDK를 import하지 않는다(요구사항 12.1). 서버 API는 만들지 않는다(요구사항 12.6).
- 콘텐츠 작성과 결과 계산 알고리즘의 세부는 이 Spec의 MVP 구현 범위에서 후순위이며, 인터페이스와 테스트 틀만 먼저 정한다.

## 호스팅 (요구사항 1, 13)

- Amplify Hosting 앱은 콘솔에서 만들고 저장소의 `feature/taro` 브랜치만 연결한다. 자동 브랜치 감지(패턴 연결)는 끈다(요구사항 1.2). 앱 리전은 `us-east-1`로 두는 것을 권장하지만 요구사항은 아니며, 다른 리전이어도 CORS 원점만 맞으면 동작한다.
- 빌드 명령은 `npm ci`, `npm run build`, 산출물 디렉터리 `dist`다. 환경 변수 `VITE_API_BASE_URL`은 Amplify 콘솔에서 설정한다(요구사항 13.4).
- SPA 경로 재작성은 다음 규칙을 Amplify 콘솔의 "Rewrites and redirects"에 등록한다. 정적 파일 확장자를 제외한 모든 경로를 `/index.html`로 200 재작성한다. 근거: 이 앱은 `createBrowserRouter`를 쓰므로 `/archetype` 같은 경로로 직접 접속하면 서버가 `index.html`을 돌려줘야 한다(요구사항 13.3). 배포 후 `/archetype`에 직접 접속해 확인한다.
- 템플릿에는 배포 대상 브랜치로 `feature/taro` 외의 값이 없다. 스택에 `Branch: feature/taro` 태그를 달고, 배포 스크립트가 현재 브랜치를 검사한다(요구사항 1.3, 1.4). 커밋 브랜치 제한 자체는 팀 규칙이며 `pre-push` 훅은 설계하지 않는다(요구사항 1.1).

## Error Handling

| 상황 | 처리 | 사용자에게 | 로그 |
|---|---|---|---|
| Content-Type 불일치 | 415 | 고정 문구 | `errorCode`, 상태 |
| 본문 없음, JSON 아님 | 400 `INVALID_JSON` | 고정 문구 | 같음 |
| 크기 초과 | 413 | 글자 수를 줄여 달라는 안내 | 같음 |
| 스키마, 길이 위반 | 400 `VALIDATION_FAILED` + 필드, 규칙 | 필드별 안내(값 되풀이 없음) | `inputChars`만 |
| Bedrock throttling | 429 `MODEL_THROTTLED`, `Retry-After` | 잠시 후 재시도 | 지표 `BedrockThrottles` |
| Bedrock 시간 초과, 서비스 오류 | 503 | 일시적 오류 안내 | 지표 `BedrockFailures`, 오류 이름 |
| 모델 응답 형식 오류, 잘림 | 502 | 일시적 오류 안내 | `errorCode`만 |
| 설정 오류, 권한 오류 | 500 | 일반 오류 안내 | 오류 이름, Lambda 오류 경보 |
| 게이트웨이 스로틀 | 429 기본 | `Retry-After` 없음이면 기본 대기 안내 | 접근 로그 상태 |
| CORS 실패, 네트워크 | 브라우저 오류 | 일반 오류와 다시 시도 | 없음 |

핸들러는 최상위 `try/catch`로 모든 예외를 잡아 `500 INTERNAL`로 바꾼다. 응답 본문은 어떤 경우에도 입력이나 모델 응답의 일부를 담지 않는다.

## Testing Strategy

### 방식 선택

- **속성 기반 테스트(fast-check)**: 순수 함수와 핸들러 계약. `fast-check`는 `backend/` devDependency에만 둔다. 루트 `package.json`에는 넣지 않는다(기존 `tech.md`의 "전수 테스트" 규칙과 `sourceRules.test.ts`의 루트 의존성 검사 유지). 속성당 최소 100회(`numRuns`), 입력 검증은 300회.
- **예시 테스트**: 경계값, 상태 코드, 클라이언트 동작, 문서화 항목.
- **템플릿 테스트(SMOKE)**: `yaml` 패키지로 `template.yaml`을 읽고(CloudFormation 단축 태그 `!Ref`, `!Sub`, `!GetAtt`는 사용자 정의 태그로 등록) IAM, CORS, 보존 기간, 스로틀, 리소스 종류를 단언한다. 추가로 `sam validate --lint`(cfn-lint 포함)를 실행한다.
- **AWS 자격 증명이 필요한 검사의 구분**: `verifyModel.ts`, `predeploy.ts`의 계정 검사, `deploy.ts`의 AWS 호출은 구현 단계에서는 AWS 호출을 주입해 모킹한 테스트로만 검증한다. 실제 AWS 호출로 `Model_Verification`(메타데이터, 가용성, 스모크)을 실행하는 것은 tasks.md의 작업 13(사용자 승인 후)에서만 수행한다.
- **통합 검사(수동, 배포 후)**: V1, V2, V4의 실측, `OPTIONS`가 Lambda를 호출하지 않는지, 404, `Retry-After`가 브라우저에서 읽히는지, 모델 호출 로깅 꺼짐.
- UI 렌더링 테스트는 이 Spec에서 하지 않는다(후속 UI Spec).

### 요구사항별 테스트 매핑

| 요구사항 | 방식 |
|---|---|
| 1 | 예시(브랜치 가드), 템플릿 태그, 수동(Amplify 연결) |
| 2 | 템플릿 SMOKE, 파일 존재 SMOKE, 루트 `npm run build` 통합, 빌드 산출물 검증(`verifyBuild.ts`: `report.mjs` 구문 분석, 실제 import, 산출물 실행 결과가 원본과 동일) |
| 3 | 속성 7, 8, 9와 예시(프롬프트 JSON 지시, 한국어 지시) |
| 4 | 속성 1, 2와 예시(본문 크기 경계, Content-Type 형태, JSON 파싱 실패), 상수 관계 SMOKE, 정적 테스트(`sharedUsage.test.ts`: 프론트엔드와 Lambda가 같은 파일의 함수와 상수를 import), 빌드 산출물 검증, 프론트엔드 `src/test/sharedImport.test.ts` |
| 5 | 속성 3, 템플릿 SMOKE(보존 기간, 접근 로그 형식, 저장소 없음), 수동(V6) |
| 6 | 템플릿 SMOKE, 통합(OPTIONS, 404, expose) |
| 7 | 템플릿 SMOKE, 속성 4(ARN) |
| 8 | 템플릿 SMOKE, 속성 8(429 매핑), 통합(V1, V4, 게이트웨이 429) |
| 9 | 속성 4, 5, 6, 예시(`evaluateModelVerification` 전수 조합 테스트, 검증 스크립트의 AWS 호출 모킹, 실패 시 종료 코드 1), 템플릿 SMOKE(Lambda 역할 `bedrock:` 작업은 `InvokeModel` 하나), 통합(실제 계정에서 단계 0~3 실행, 작업 13에서만), 배포 순서와 증거 검증 모킹 테스트 |
| 10 | 템플릿 SMOKE, 속성 3(지표 차원) |
| 11 | 속성 10, `sourceRules.test.ts`, 예시(클라이언트 `fetch` 모킹) |
| 12 | 속성 11, 예시(22개, 22×5 전수) |
| 13 | 템플릿 SMOKE, 문서 |
| 14 | 예시, 의존성 검사 SMOKE |

## Correctness Properties

*속성은 시스템이 모든 유효한 실행에서 지켜야 하는 성질이다. 아래 속성은 사전 분석(prework)에서 PROPERTY로 분류한 항목에서만 도출했고, 같은 내용의 속성은 하나로 합쳤다. 라이브러리는 fast-check이며 각 속성은 하나의 속성 테스트로 구현한다.*

### Property 1: 요청 검증은 기준 모델과 일치한다

*For any* 임의의 JSON 값(문자열 필드에는 BMP 밖 문자, 결합 문자, 공백, 개행을 포함하고, 추가 필드, 누락, 잘못된 타입을 섞은 값), `validateReportRequest`는 다음 기준 모델이 허용할 때만 `ok`를 반환한다: 객체이고, 정확히 `achievements`, `regrets`, `goals` 세 키만 있고, 각 값이 문자열이며, 각 값의 코드 포인트 수가 1 이상 600 이하이고, 공백만으로 이루어지지 않았으며, 세 값의 코드 포인트 수 합이 1,500 이하이다. 실패 시 `violations`는 비어 있지 않고 입력 문자열을 포함하지 않는다.

**Validates: Requirements 4.1, 4.3, 4.7, 4.9, 4.10, 4.12**

### Property 2: 위반 입력은 Bedrock을 호출하지 않고 입력을 되풀이하지 않는다

*For any* 검증에 실패하는 요청(길이 초과, 합계 초과, 누락, 추가 필드, 잘못된 JSON, 본문 크기 초과, 잘못된 Content-Type), 핸들러는 400, 413, 415 중 해당 상태를 반환하고, 주입된 Bedrock 목의 호출 횟수는 0이며, 응답 본문에는 입력에 넣은 고유 표식 문자열이 나타나지 않는다.

**Validates: Requirements 4.4, 4.13, 4.15**

### Property 3: 로그는 허용된 필드만 담고 입력, 모델 응답, 오류 메시지를 담지 않는다

*For any* 요청(고유 표식을 넣은 회고 텍스트)과 *any* 처리 경로(성공, 검증 실패, 각 종류의 Bedrock 오류, 파싱 실패, 메시지에 표식이 든 예외), 핸들러 실행 중 출력된 모든 로그 줄을 합친 문자열에는 입력 표식, 모델 응답 표식, 오류 메시지 표식이 나타나지 않고, 각 로그 객체의 키는 허용 목록(`requestId`, `route`, `status`, `durationMs`, `errorCode`, `errorName`, `inputChars`, 지표 이름) 안에 있으며 지표 차원에는 사용자 입력이 없다.

**Validates: Requirements 5.2, 5.3, 5.4, 8.11, 10.4, 14.3**

### Property 4: 모델 ID 판정은 직접 호출 Foundation Model ID만 허용하고 권한 ARN은 같은 ID에서 만들어진다

*For any* 생성된 문자열, `isFoundationModelId`는 (a) `us.`, `us-gov.`, `eu.`, `apac.`, `jp.`, `au.`, `ca.`, `global.` 접두사가 있거나, (b) `arn:`으로 시작하거나, (c) `/`를 포함하거나, (d) `provider.name(:n)` 형식이 아니면 거짓이고, 접두사 없는 `provider.model-name-vN:M` 형식이면 참이다. 참인 *any* ID에 대해 `foundationModelArn(id)`는 정확히 `arn:aws:bedrock:us-east-1::foundation-model/<id>`이고 다른 리전 문자열이나 `inference-profile`을 포함하지 않는다.

**Validates: Requirements 7.3, 7.4, 9.5, 9.6, 9.7, 9.11**

### Property 5: 템플릿의 모델 ID 패턴과 코드의 판정은 일치한다

*For any* 생성된 모델 ID 후보 문자열, `template.yaml`의 `ModelId` 파라미터 `AllowedPattern`으로 만든 정규식의 일치 여부와 `isFoundationModelId`의 결과는 같다.

**Validates: Requirements 9.8**

### Property 6: Model_Config는 범위 안에 있을 때만 받아들여진다

*For any* 환경 변수 조합(값 누락, 숫자가 아닌 문자열, 범위 밖 정수, 소수, `BEDROCK_TIMEOUT_MS`가 Lambda 제한 시간 − 2,000ms 초과), `loadModelConfig`는 모든 값이 유효 범위 안에 있고 모델 ID가 Property 4를 통과할 때만 설정을 반환하고, 그렇지 않으면 예외를 던진다. 예외가 발생한 설정으로 만든 핸들러는 Bedrock을 호출하지 않는다.

**Validates: Requirements 9.3, 9.4**

### Property 7: 결과 파싱은 왕복하고 형식이 틀린 출력은 거부한다

*For any* 유효한 `ReportResult`, 모델 출력이 순수 JSON이든 코드 펜스나 앞뒤 설명문으로 감싸졌든 `parseReportResult(출력)`은 원래 결과와 같은 값을 반환한다. *For any* 스키마를 어기는 출력(개수 불일치, 글자 수 초과, 추가 필드, 잘못된 타입, JSON 아님), 파서는 `null`을 반환하고, 핸들러는 502 `MODEL_OUTPUT_INVALID`를 반환하며 응답 본문에 모델 출력이 나타나지 않는다.

**Validates: Requirements 3.2, 3.4, 3.6**

### Property 8: Bedrock 오류는 정해진 상태와 429 규격으로 변환된다

*For any* Bedrock 실패 종류(throttling, 시간 초과, 서비스 오류, 모델 준비 안 됨, 할당량 초과, 접근 거부, 검증 오류, 알 수 없는 오류)와 *any* 설정된 `RETRY_AFTER_SECONDS`(1~120), 핸들러 응답은 오류 매핑 표의 상태와 코드를 가진다. 상태가 429이면 `Retry-After` 헤더는 설정값과 같은 양의 정수 문자열이고 본문 코드는 `MODEL_THROTTLED`이다. 429가 아닌 모든 응답에는 `Retry-After` 헤더가 없다. 본문에는 입력이나 모델 응답이 없다.

**Validates: Requirements 3.7, 8.8, 8.12, 8.13**

### Property 9: 사용자 입력은 프롬프트의 데이터 영역을 벗어나지 못한다

*For any* 유효한 요청(필드에 `</retrospective>`, `<achievements>`, `<`, `>`, `&`, 지시문처럼 보이는 문장을 포함), `buildPrompt`가 만든 사용자 메시지에는 여는 `<retrospective>`와 닫는 `</retrospective>`가 각각 정확히 한 번 있고, 필드 태그도 각각 정확히 한 번씩 열고 닫히며, 사용자 텍스트에서 온 `<`와 `>`는 이스케이프된 형태로만 나타난다. 입력 텍스트는 시스템 지시문에 포함되지 않는다.

**Validates: Requirements 3.9**

### Property 10: Retry-After 해석은 유효한 정수만 따르고 나머지는 기본값을 쓴다

*For any* 헤더 값(없음, 빈 문자열, 음수, 0, 소수, 날짜 문자열, 120 초과, 매우 큰 수, 1~120의 정수 문자열), `parseRetryAfter`는 1 이상 120 이하의 정수 문자열이면 그 정수를, 그 밖의 모든 경우 기본값 15를 반환한다. 결과는 항상 1 이상 120 이하의 정수다.

**Validates: Requirements 11.10, 11.11, 11.13**

### Property 11: 정적 계산은 같은 입력에 항상 같은 결과를 낸다

*For any* 유효한 날짜 문자열과 카드 ID와 선택 옵션, `computeMission`을 두 번 호출한 결과는 같고, *any* 유효한 답변 배열에 대해 `computeArchetype`을 두 번 호출한 결과는 같으며 22장 카드 ID 중 하나다.

**Validates: Requirements 12.3, 12.4**
