# Design Document: ARCANA User Records

## 0. 문서 범위와 읽는 법

이 문서는 `requirements.md`(게스트 우선 + 선택적 회원가입)를 만족하는 사용자 활동 기록 시스템의 기술 설계다. 설계만 다룬다. 코드, 테스트, 의존성, AWS 리소스, `tasks.md`는 이 단계에서 만들지 않는다. AWS 리전은 `us-east-1`이다.

이 문서는 개정판이다. 개정에서 바뀐 큰 방향은 다음과 같다.

- 별도 스택 대신 **단일 SAM/CloudFormation 스택**에 회원 리소스를 추가한다 (1절).
- 약 34개였던 API를 **기록 종류를 경로 변수로 통합한 소수의 API**로 줄인다 (6절).
- 구현을 **3단계**로 나눈다. 1단계는 인증, 동의, 기록, 조회, 내보내기, 삭제다 (15절).
- GSI를 제거하고, 삭제 재시도는 **`PENDING` 파티션 작업 모델로 확정**한다 (9.6). 계정 삭제와 대량 삭제(purge)는 같은 비동기 작업 흐름을 쓴다 (9.6.5).
- 동의 검증을 **데이터 접근 계층 안**(`listForPersonalization`)으로 옮긴다 (3.6).
- 모든 기록 쓰기가 `META.state`와 동의를 **같은 DynamoDB 요청의 조건**으로 확인하게 해, 계정 삭제와 쓰기의 경쟁을 `META` 한 항목에서 직렬화한다 (3.7).
- 보존 기간과 PITR은 미확정으로 되돌린다 (9.7, 9.8).

### 결정 표기 규칙

사용자가 정하지 않은 정책을 확정된 설계처럼 쓰지 않기 위해 다음 표기를 쓴다.

| 표기 | 뜻 |
|---|---|
| **확정(요구사항)** | `requirements.md`나 `product.md`에 이미 있는 내용 |
| **확정(설계 개정 지시)** | 이 개정에서 사용자가 직접 정한 설계 결정. 바꾸려면 사용자 결정이 필요하다 |
| **설계 결정** | 이 문서가 정한 구조. 요구사항과 위 확정 범위 안에서 기술적으로 고른 것이며 바꾸려면 설계를 고친다 |
| **추천안(미확정)** | 이 문서의 제안이다. 사용자 결정 전에는 구현하지 않는다. 12절 표에 `D-xx` 번호로 모은다 |
| **검토 중** | 방향만 정했고 세부는 결정이 필요하다. 구현하지 않는다 |

값(보존 기간, 한도, 토큰 유효 시간, 호출 한도 등)에 "추천값"이라고 적은 것은 모두 추천안(미확정)이다.

### 이 설계가 확정하지 않는 것

아키타입 질문과 카드 배정, 미션 콘텐츠와 분야·난이도의 구체값, 운세 카드 선정 방식, 추천 알고리즘, 동의 문구 본문, **보존 기간의 최종값**(13, 18, 24개월은 후보일 뿐이다), PITR 활성화 시점, 사용자별 AI 사용량 제한 방식. 이 항목은 입력과 출력 계약, 확장 지점만 정한다.

### 읽은 자료

`product.md`, `arcana-user-records/requirements.md`, `arcana-aws-backend`의 `requirements.md`, `design.md`, `tasks.md`, 그리고 구현된 `backend/template.yaml`, `backend/test/template.test.ts`, `backend/test/template.property.test.ts`, `backend/scripts/{verifyBuild,deploy,predeploy,verifyModel}.ts`, `backend/scripts/lib/{deployPlan,commandRunner}.ts`, `backend/package.json`, `backend/samconfig.toml`, `backend/iam/deployer-verify-policy.json`, `backend/src/handlers/{createHandler,report}.ts`, `backend/src/bedrock/client.ts`, `backend/src/pipeline/prompt.ts`, `backend/src/log/logger.ts`, `backend/shared/*`, `src/api/*`.

> 참고: 템플릿 테스트의 실제 위치는 `backend/test/template.test.ts`다.

### 구현 코드에서 확인한 사실 (설계가 의존하는 것)

| 사실 | 위치 | 설계에 주는 영향 |
|---|---|---|
| `verifyBuild.ts`가 빌드 산출물 경로를 `.aws-sam/build/ReportFunction`으로, 번들 파일명을 `report.mjs`로 **고정**한다. `report.js`, `.map`, `node_modules`, 추가 파일 검사도 이 이름에 묶여 있다 | `BUILD_DIR_RELATIVE`, `BUNDLE_FILE`, `evaluateArtifactFiles` | 함수가 3개가 되면 그대로는 검증할 수 없다. 여러 함수의 빌드 경로를 지원하도록 수정해야 한다 (1.6) |
| 같은 파일이 번들 안에 **Bedrock 런타임 SDK**가 있는지(`SDK_NOT_BUNDLED`)와 `report` 핸들러의 `validateReportRequest` 응답을 검사한다 | `evaluateBundleAnalysis`, `buildRuntimeCases`, `evaluateRuntime` | `MeFunction`, `AccountDeletionFunction`은 Bedrock SDK가 없고 입력 검증도 다르다. 함수별 검사 명세가 필요하다 |
| `deploy.ts`가 `template.yaml`을 직접 읽고 `BUILD_DIR_RELATIVE` 하나로 `verifyBuild`를 호출한다 | `deploy.ts` | 배포 흐름도 함수 목록을 순회하도록 바뀌어야 한다 |
| `backend/test/template.test.ts`가 **템플릿 전체**를 단언한다. Lambda 1개, 이벤트 1개, `Path:` 1개, IAM 역할 1개, 인라인 정책 2개, 로그 그룹 2개, 파라미터 10개, `DynamoDB`/`dynamodb:` 부재 | 같은 파일 | 단일 스택에 회원 리소스를 넣으면 이 단언들이 깨진다. `ReportApi`와 `ReportFunction`의 **계약은 그대로 두고**, 단언의 범위를 "공개 리소스"로 좁혀 다시 쓴다 (1.5, 13절) |
| `samconfig.toml`의 스택 이름은 `arcana-dev-backend` 하나이고 `capabilities = "CAPABILITY_IAM"`이다 | `backend/samconfig.toml` | 회원 리소스도 이 스택에 들어간다. 이름 있는 IAM 리소스를 쓰면 다른 capability가 필요하므로 이름을 지정하지 않는다 |
| 배포 주체 정책(`deployer-verify-policy.json`)은 Bedrock 모델 검증 권한만 담는다 | `backend/iam/` | Cognito, DynamoDB, Events 리소스 배포 권한은 이 정책에 없다. 필요한 권한 정의는 구현 단계의 선행 과제다 (15절) |

## 1. Architecture Overview

### 1.1 한 줄 요약

**단일 SAM/CloudFormation 스택**(`arcana-dev-backend`) 안에서 기존 `ReportApi`와 `ReportFunction`은 설정과 계약을 바꾸지 않고, 회원 기능은 별도의 `MemberApi`와 Lambda, Cognito, DynamoDB로 **추가**한다. 프론트엔드는 게스트 경로를 그대로 둔 채 선택 기능으로 로그인과 동의 화면을 덧붙인다. 확정(설계 개정 지시).

### 1.2 구성도

```mermaid
flowchart LR
  subgraph Browser
    FE[ARCANA_Frontend<br/>React 19 / Vite]
  end
  subgraph "단일 스택 arcana-dev-backend (us-east-1)"
    subgraph "공개 리소스 (설정과 계약 변경 없음)"
      PAPI[ReportApi<br/>POST /report<br/>인증 없음]
      PFN[ReportFunction]
    end
    subgraph "회원 리소스 (후속 업데이트로 추가)"
      COG[Cognito User Pool<br/>+ Hosted UI 도메인<br/>Retain]
      MAPI[MemberApi<br/>/me/*<br/>JWT Authorizer]
      ME[MeFunction<br/>DynamoDB 읽기/쓰기]
      MR[MemberReportFunction<br/>DynamoDB 읽기 + Bedrock<br/>3단계]
      DEL[AccountDeletionFunction<br/>DynamoDB 삭제 + Cognito 삭제]
      DDB[(DynamoDB 테이블<br/>Retain, GSI 없음)]
      EB[EventBridge<br/>rate 1시간]
    end
  end
  BR[Amazon Bedrock<br/>Foundation Model]
  FE -- 게스트 --> PAPI --> PFN --> BR
  FE -- 로그인 PKCE --> COG
  FE -- Bearer 액세스 토큰 --> MAPI
  MAPI --> ME --> DDB
  MAPI -.3단계.-> MR --> DDB
  MR --> BR
  ME -. 비동기 호출 .-> DEL
  EB --> DEL
  DEL --> DDB
  DEL --> COG
```

`MemberReportFunction`은 3단계에서 만든다. 1단계 스택에는 Bedrock 권한을 가진 회원용 역할이 없다 (15절).

### 1.3 정책이 설계에 반영되는 지점

| 정책 (확정) | 설계 반영 |
|---|---|
| 게스트는 로그인 없이 네 기능 이용 | 프론트엔드의 기존 경로와 `POST /report` 호출을 바꾸지 않는다. 회원 코드는 별도 모듈이며 로그인하지 않으면 로드된 상태나 요청이 생기지 않는다 |
| 기존 공개 `POST /report` 유지 | `ReportApi`, `ReportFunction`, `ReportFunctionRole`, 로그 그룹, 스로틀, CORS의 **설정과 계약을 바꾸지 않는다**. 논리 ID도 바꾸지 않는다(바꾸면 리소스가 교체된다) |
| 회원 전용 기능은 별도 인증 API | 별도 HTTP API(`MemberApi`)와 JWT Authorizer. 경로는 `/me/*`. **Authorizer는 `MemberApi`에만** 붙인다 |
| 저장은 명시적 동의 이후만 | **모든 쓰기**를 `META.state=ACTIVE`와 저장 동의 확인이 들어 있는 같은 DynamoDB 트랜잭션(META 자체를 바꾸는 쓰기는 그 Update의 조건)으로 처리 (3.3, 3.6, 3.7) |
| 저장 동의와 AI 분석 동의 분리 | 별도 필드, 하나의 경로(`PUT /me/consent/{kind}`), 별도 이력 |
| 사용자별 기록 분리 | 파티션 키를 서버가 인증 토큰의 `sub`로만 만든다. 요청의 어떤 값도 키에 쓰지 않는다 |
| 기존 Report Lambda와 공통 모듈 재사용 | Bedrock 어댑터, 모델 설정 로더, 프롬프트 빌더, 결과 파서, 오류 매핑, 로거, `ReportResult`를 수정 없이 import한다 |

### 1.4 단일 스택으로 두는 이유 (확정(설계 개정 지시), 이전 설계의 별도 스택안을 대체)

이전 설계는 별도 스택을 추천했다(D-13). 개정에서 사용자가 단일 스택으로 정했다. 장단점은 다음과 같고, 단점은 1.5와 1.7로 완화한다.

| 기준 | 단일 스택 (채택) | 별도 스택 (이전 안) |
|---|---|---|
| 배포 단위 | 한 번의 `sam deploy`. 모델 ID, 알림 주소, 허용 출처 등 파라미터를 한 곳에서 관리한다 | 배포 스크립트와 모델 검증을 두 곳에서 수행 |
| 기존 템플릿 테스트 | 템플릿 전체를 단언하던 테스트가 깨진다. 단언 범위를 공개 리소스로 좁혀 다시 써야 한다 (1.5) | 기존 테스트가 그대로 통과 |
| 상태 있는 리소스의 수명 | 공개 API 변경과 같은 스택에 사용자 풀과 테이블이 있다. 스택 삭제나 리소스 교체가 사용자 데이터 손실로 이어질 수 있다 → `Retain`, `UpdateReplacePolicy: Retain`, 종료 보호로 막는다 (1.7) | 회원 스택에만 보호를 적용 |
| 공개 API 노출면 | `ReportApi`와 `MemberApi`는 서로 다른 API 리소스이므로 CORS, 스로틀, Authorizer가 섞이지 않는다 | 같음 |
| 비용 | 알림 주제, 예산, 경보를 공유한다 | 중복 |

### 1.5 공개 리소스 불변 원칙과 기존 테스트의 처리

**불변(확정(설계 개정 지시))**: `ReportApi`(CORS, 스로틀, 접근 로그, 인증 없음), `ReportFunction`(핸들러, 런타임, 환경 변수, 예약 동시성 조건, 로깅), `ReportFunctionRole`(인라인 정책 2개, Bedrock 하나와 로그 쓰기), `ReportFunctionLogGroup`, `ApiAccessLogGroup`, 기존 경보 3개와 예산, 기존 파라미터 10개의 이름과 기본값, 출력 `ApiBaseUrl`.

**바뀌는 것**: 템플릿 전체를 세는 단언. 아래 단언은 회원 리소스가 들어가면 거짓이 된다.

| 기존 단언 (`backend/test/template.test.ts`) | 개정 방향 (구현 단계에서 수행) |
|---|---|
| 허용된 리소스 종류와 개수만 정의한다 | 공개 리소스 목록과 회원 리소스 목록을 나눠 각각 허용 목록으로 단언한다 |
| `DynamoDB`, `dynamodb:`, `s3:` 가 템플릿에 없다 | "**공개 리소스**(`ReportFunction`, `ReportFunctionRole`, `ReportApi`)에 `dynamodb:`, `cognito-idp:`가 없다"로 범위를 좁힌다. 회원 리소스는 5.2의 허용 목록으로 단언한다 |
| Lambda 함수가 `ReportFunction` 하나이고 `Path:`가 하나 | `ReportFunction`의 이벤트가 `POST /report` 하나뿐인지로 좁힌다. 회원 함수의 경로는 6.2의 목록으로 단언한다 |
| IAM 역할 1개, 인라인 정책 2개 | `ReportFunctionRole`의 정책이 기존과 같은지로 좁힌다. 회원 역할은 5.2로 단언한다 |
| 로그 그룹 2개의 보존 14일 | 공개 로그 그룹 2개는 그대로, 회원 로그 그룹은 별도 단언 |
| 파라미터는 정확히 10개 | 기존 10개의 이름과 기본값이 그대로인지 단언한다. 추가 파라미터는 회원 목록으로 단언한다 |
| `Outputs`는 `ApiBaseUrl` 하나 | `ApiBaseUrl`의 값이 그대로인지 단언한다. 회원 출력은 별도 |
| `ReportApi`에 인증 설정이 없다 | 그대로 유지한다. **JWT Authorizer는 `MemberApi`에만 있어야 한다**는 단언을 추가한다 |

이 개정은 단언을 약화하지 않는다. 공개 리소스에 대한 단언은 같은 강도로 유지하고, "템플릿 어디에도 없다"를 "공개 리소스에 없다"로 정확히 옮긴다. 이 변경은 회원 리소스를 템플릿에 추가하는 구현 작업과 **같은 작업**에서 수행한다(테스트가 깨진 채로 두지 않는다).

### 1.6 배포 순서와 배포 검증 스크립트

**배포 순서(확정(설계 개정 지시))**: 공개 리소스를 먼저 배포하고 회원 리소스는 후속 업데이트로 추가한다. 후속 업데이트는 같은 스택에 대한 변경 세트이며 기존 리소스를 교체하지 않아야 한다. 변경 세트에서 공개 리소스에 `Replacement`나 `Remove`가 없음을 확인한 뒤 적용한다(절차는 구현 단계의 README).

**배포 검증 스크립트는 수정해야 한다(확정(설계 개정 지시))**. 현재 `verifyBuild.ts`는 `ReportFunction` 하나만 검사하도록 고정되어 있다(0절의 사실 표). 다음을 지원하도록 바꾼다.

- 검증 대상을 **함수별 명세**로 받는다. 명세는 논리 ID(= `.aws-sam/build/<논리 ID>` 폴더), 번들 파일명(`EntryPoints`에서 정해지는 `.mjs`), 번들에 포함되어야 하는 SDK 표지, 실행 검사 입력으로 구성한다.
- `ReportFunction`의 명세는 **현재 값 그대로**다(`report.mjs`, Bedrock 런타임 SDK, `validateReportRequest` 비교). 기존 `verifyBuild.test.ts`는 수정 없이 통과해야 한다.
- 번들 정적 검사 중 "Bedrock 런타임 SDK가 번들에 있는가"는 `ReportFunction`과 `MemberReportFunction`에만 적용한다. `MeFunction`은 DynamoDB SDK, `AccountDeletionFunction`은 DynamoDB와 Cognito SDK가 번들에 포함되었는지를 같은 방식(외부 import 금지, 번들 포함 확인)으로 검사한다.
- 실제 import 검사(`runtime-import`)는 함수마다 수행한다. 동작 비교(`runtime-behavior`)는 함수별로 **AWS를 호출하지 않는 입력**(예: 인증 정보가 없는 요청이 `401`로 끝나는지)을 정하는 일이 필요하며, 입력의 내용은 구현 단계에서 정한다. 아직 정하지 않았다.
- `deploy.ts`가 함수 목록을 순회하며 `verifyBuild`를 호출하고, 어느 한 함수라도 실패하면 AWS 호출과 배포를 막는 현재 규칙(`deploy: verifyBuild 실패는 AWS 호출과 배포를 막는다`)을 유지한다.
- `package.json`의 `verify-build` 스크립트와 진입 파일 이름 판별(`isMainModule`)도 함께 점검한다.
- 신규 `Model_Verification`은 필요 없다. `ModelId`는 같은 파라미터를 쓰고 기존 흐름이 그대로 적용된다. 단 `MemberReportFunction`이 생기는 3단계에서 그 함수의 번들 검증이 추가된다.

### 1.7 상태 있는 리소스 보호 (확정(설계 개정 지시), 세부는 구현 단계)

| 보호 | 내용 | 상태 |
|---|---|---|
| `DeletionPolicy: Retain`과 `UpdateReplacePolicy: Retain` | **Cognito User Pool**과 **DynamoDB 테이블**에 모두 적용한다. 스택 삭제나 교체가 일어나도 리소스와 데이터가 남는다 | 확정(설계 개정 지시) |
| 스택 종료 보호 | 스택의 `EnableTerminationProtection`을 켠다. 회원 리소스를 처음 배포한 직후에 설정하며, 설정 방법(CLI 절차)은 README에 적는다 | 확정(설계 개정 지시). 설정은 구현 단계 |
| 리소스 자체 삭제 방지 | 사용자 풀 `DeletionProtection: ACTIVE`, 테이블 `DeletionProtectionEnabled: true` | 설계 결정 (D-01, D-03의 세부와 함께 확정) |
| 스택 정책 | `UserPool`과 `Table`에 대한 `Update:Replace`, `Update:Delete`를 거부하는 스택 정책 | 후보 (D-13에서 결정) |
| 변경 세트 검토 | 회원 리소스 포함 스택 변경은 `Replacement` 여부를 확인한 뒤에만 적용한다 | 설계 결정 (절차, 구현 단계) |
| 물리 이름 | 사용자 풀과 테이블의 이름을 **고정하지 않거나**, 고정하면 교체 시 충돌함을 README에 적는다. `Retain`으로 남은 리소스는 같은 이름으로 새로 만들 수 없다 | 설계 결정 |

`Retain`의 대가: 개발 환경에서 스택을 지워도 사용자 풀과 테이블이 남는다. 남은 리소스를 지우는 절차와 비용 책임을 README에 적는다. `DeletionPolicy`는 파라미터로 켜고 끌 수 없으므로 환경별 토글은 두지 않는다. 이전 설계의 "개발 환경은 파라미터로 끔"은 폐기한다.

### 1.8 AWS 서비스와 추가 의존성 (최소화)

| 항목 | 용도 | 단계 |
|---|---|---|
| Cognito User Pool | 가입, 로그인, 토큰 발급 | 1 |
| API Gateway HTTP API 1개 추가 (`MemberApi`) | 회원 API. JWT Authorizer | 1 |
| Lambda | `MeFunction`, `AccountDeletionFunction` (1단계), `MemberReportFunction` (3단계) | 1, 3 |
| DynamoDB (테이블 1개, GSI 없음) | 활동 기록, 동의, 삭제 대기 항목 | 1 |
| EventBridge 규칙 (1개) | 삭제 재시도 (1시간 간격) | 1 |
| CloudWatch 경보 추가 | 삭제 반복 실패, 회원 API 5xx, 회원 Lambda 오류 | 1 |
| 신규 npm 의존성 (`backend/`만) | `@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb`, `@aws-sdk/client-cognito-identity-provider` | 1 |

프론트엔드 로그인은 Web Crypto와 `fetch`로 직접 구현한다(Amplify 라이브러리를 쓰지 않는다. `amplify` 문자열은 `src/`에서 금지되어 있다). 프론트엔드에는 의존성을 추가하지 않는다.

---

## 2. Authentication

### 2.1 흐름

```mermaid
sequenceDiagram
  participant U as 사용자
  participant F as Frontend (메모리)
  participant C as Cognito Hosted UI
  participant A as Member API (JWT Authorizer)
  participant L as MeFunction
  U->>F: "로그인" 선택 (게스트 화면의 선택 항목)
  F->>F: 가입은 선택이며 가입 자체는 동의가 아님을 안내 (요구사항 2.3)
  F->>F: code_verifier, state, nonce 생성 (PKCE S256). 이동 전에 "지금 화면의 결과가 사라진다"는 안내와 확인 (2.7)
  F->>C: /oauth2/authorize?response_type=code&code_challenge=...&state=...
  U->>C: 가입 또는 로그인 (비밀번호는 Cognito만 본다)
  C->>F: /auth/callback?code=...&state=...
  F->>F: state 검증, code_verifier 사용. state, nonce, code_verifier는 성공과 실패 모두에서 즉시 삭제
  F->>C: POST /oauth2/token (authorization_code + code_verifier)
  C-->>F: access, id, refresh 토큰
  F->>F: 토큰을 메모리에만 보관
  F->>A: GET /me (Authorization: Bearer 액세스 토큰)
  A->>A: issuer, 서명, 만료, 클라이언트 ID 검증
  A->>L: 이벤트 (requestContext.authorizer.jwt.claims.sub)
  L-->>F: 계정 상태와 동의 상태 (META가 없으면 동의 없음으로 응답만 하고 저장하지 않음)
```

- 가입 직후 계정은 두 동의 모두 "동의하지 않음"이다. `GET /me`는 `META`가 없으면 이 상태로 **응답만** 하고 서버에 항목을 만들지 않는다. `META`는 첫 동의 저장 시 생성한다 (요구사항 2.4, 3.5, 4.3.1).
- 로그인 후에도 동의 화면은 별도 단계다. 로그인 성공이 동의를 뜻하지 않는다 (요구사항 3.5).
- 로그아웃은 메모리의 토큰과 조회한 기록을 지우고, Cognito `/logout`으로 Hosted UI 세션을 끝낸다 (요구사항 2.10).

### 2.2 인증 방식 대안 비교

| 대안 | 장점 | 단점 | 판단 |
|---|---|---|---|
| **A. Cognito User Pool + Hosted UI + Authorization Code + PKCE** | 비밀번호를 우리 코드가 보지 않는다 (요구사항 2.7). 가입, 이메일 확인, 비밀번호 재설정, 로그인 화면을 Cognito가 제공한다. 추가 라이브러리 없이 구현할 수 있다. HTTP API가 Cognito JWT를 네이티브로 검증한다 | 로그인 화면 디자인 제약. 로그인 시 페이지 이동이 있어 현재 메모리 상태가 사라진다 (2.6). Cognito 도메인이 필요하다 | **추천** |
| B. Cognito User Pool + 자체 로그인 UI (SRP, `amazon-cognito-identity-js` 또는 SDK) | 디자인 완전 통제. 페이지 이동 없음 | 의존성 추가. 비밀번호 입력 화면을 직접 만들어 접근성, 오류 처리, 재설정 흐름을 직접 구현한다. 비밀번호가 우리 JS를 지난다 | 보류. 디자인 요구가 확정되면 재검토 |
| C. 외부 IdP(Auth0, Firebase 등) | 기능 풍부 | AWS 밖 서비스 추가. 개인정보가 제3자에 간다. 비용과 정책 부담 | 제외 |
| D. 직접 구현한 JWT 발급 | 완전 통제 | 비밀번호 저장, 해시, 재설정, 잠금, 토큰 서명키 관리를 모두 책임진다. 보안 위험이 가장 크다 | 제외 |

**추천: A.** Cognito의 세부 설정은 **D-01**, 토큰과 PKCE 저장은 **D-02**, 소셜 로그인은 **D-06**, 도메인과 콜백 URL은 **D-12**로 12절에 올린다.

### 2.3 Cognito User Pool 도입안 (추천안, 미확정: D-01)

| 항목 | 추천값 | 이유 |
|---|---|---|
| 로그인 식별자 | 이메일 (사용자 이름 속성 `email`) | 수집 최소화. 이름과 전화번호는 받지 않는다 (요구사항 2.6) |
| 필수 속성 | `email`만 | 같음 |
| 자가 가입 | 허용 | 선택적 회원가입 |
| 이메일 확인 | 필수 | 오입력 방지 |
| 비밀번호 정책 | 길이 10자 이상, 조합 규칙 없음 | 길이가 조합 규칙보다 효과적이다 |
| MFA | 끔 (선택 MFA는 후속) | 학생 서비스 초기 범위 |
| 계정 복구 | 이메일 | |
| 앱 클라이언트 | 공개 클라이언트(시크릿 없음), 인증 코드 부여(`code`)만 허용 | SPA는 비밀을 보관할 수 없다. 암시적 부여는 쓰지 않는다 |
| 사용자 존재 오류 | `PreventUserExistenceErrors: ENABLED` | 로그인 실패에서 계정 존재 여부를 알리지 않는다 (요구사항 2.9). 가입 화면의 이메일 중복 안내는 Cognito가 내므로 막지 못한다 |
| 스코프 | `openid`, `email` | `aws.cognito.signin.user.admin`은 요청하지 않는다 (계정 삭제는 서버에서 처리, 6.3) |
| 액세스 토큰 유효 시간 | 60분 | 기본값 |
| ID 토큰 유효 시간 | 60분 | 기본값 |
| 리프레시 토큰 유효 시간 | 1일 | 토큰을 메모리에만 두므로 길게 둘 이유가 없다 |
| 토큰 폐기 | 켬 | 로그아웃, 계정 삭제 시 리프레시 토큰 무효화 |
| 고급 보안 기능 | 끔 | 비용 |
| 이메일 발송 | Cognito 기본 발송 | 일일 발송 한도가 낮다. 사용자가 늘면 SES 필요 (D-01에 포함) |
| 삭제 보호 | 켬 (`DeletionProtection: ACTIVE`) | 사용자 풀 삭제 방지 |
| 호스팅 도메인 | `https://<prefix>.auth.us-east-1.amazoncognito.com` | 접두사는 파라미터. 사용자 지정 도메인은 후속 (D-12) |

### 2.4 토큰 검증과 JWT Authorizer 적용 범위

| 대상 | 인증 |
|---|---|
| `POST /report` (기존 `ReportApi`) | **JWT를 요구하지 않는다.** 설정 변경 없음. 템플릿 테스트가 `ReportApi`에 Authorizer가 없음을 단언한다 |
| `MemberApi`의 모든 `/me/*` 경로 | JWT Authorizer를 **기본 Authorizer**로 붙인다. **회원 API에만 적용한다** (확정(설계 개정 지시)) |
| `MemberApi`의 CORS 사전 요청(`OPTIONS`) | API Gateway의 CORS 설정이 처리하며 인증 대상이 아니다 (배포 후 확인: V-M2) |

Authorizer 설정(설계 결정):

- `IdentitySource`: `$request.header.Authorization`
- `JwtConfiguration.issuer`: `https://cognito-idp.us-east-1.amazonaws.com/<UserPoolId>`
- `JwtConfiguration.audience`: 앱 클라이언트 ID 하나
- 클라이언트에는 **액세스 토큰**을 보낸다. HTTP API의 JWT Authorizer는 `aud` 또는 `client_id` 클레임으로 대상 클라이언트를 확인하는 것으로 알고 있으며, Cognito 액세스 토큰에는 `aud`가 없고 `client_id`가 있다. 배포 후 실제 토큰으로 확인한다 (V-M1).
- Authorizer는 ID 토큰도 통과시킬 수 있으므로 Lambda 래퍼가 `token_use === 'access'`를 한 번 더 확인한다 (심층 방어).
- Authorizer가 만든 401의 본문은 API Gateway 기본 형식이며 우리 코드가 바꾸지 않는다. 프론트엔드는 401을 "세션 만료"로만 처리한다.

**JWT Authorizer의 한계 (확정(설계 개정 지시))**: API Gateway HTTP API의 JWT Authorizer는 서명, 발급자, 대상, 만료 시각을 검증할 뿐 **토큰이 철회되었는지 실시간으로 확인하지 않는다.** 로그아웃, 비밀번호 변경, 계정 삭제 뒤에도 이미 발급된 액세스 토큰은 만료 시각까지 이 검증을 통과한다. 따라서:

- 계정 삭제 이후의 접근 차단은 Authorizer에 맡기지 않고 **저장소 계층의 삭제 표식**으로 한다 (9.6).
- `AdminUserGlobalSignOut`과 짧은 액세스 토큰 유효 시간은 **보조 수단**이며 삭제 표식을 대체하지 않는다. 두 가지 모두 이미 발급된 액세스 토큰의 즉시 무효화를 보장하지 않는다.

### 2.5 Lambda에서 사용자 식별과 접근 통제

```typescript
// backend/src/member/context.ts (신규)
export type MemberContext = { readonly userId: string }   // Cognito sub

export function requireMember(event: MemberEvent): MemberContext | MemberFailure
// event.requestContext.authorizer.jwt.claims.sub 만 읽는다.
// 규칙: sub가 UUID 형식이 아니거나 token_use가 'access'가 아니면 401. 요청 본문, 경로, 쿼리, 헤더의 값은 읽지 않는다.
```

- `userId`는 JWT 클레임에서만 얻는다 (요구사항 4.2).
- 모든 저장소 함수는 `MemberContext`를 첫 인자로 받고 파티션 키 `U#<sub>`를 **저장소 계층 안에서만** 만든다. 핸들러가 키 문자열을 직접 만들지 않는다.
- 경로의 `{id}`는 정렬 키 접미사로만 쓰며 정규식으로 검증한다. 다른 계정의 ID를 넣어도 같은 파티션 안에서만 찾으므로 "없음"(404)과 같은 결과가 된다 (요구사항 4.5).
- 페이지 커서는 **정렬 키만** 담는다. 파티션 키를 커서에 넣지 않으므로 커서를 조작해도 다른 사용자의 파티션을 읽을 수 없다.
- 정적 테스트(`memberIsolation.test.ts`)가 `src/handlers/*`와 `src/member/*`에서 `pathParameters`나 본문에서 읽은 값을 `userId`나 키로 쓰지 않음을 검사한다. 별도 계정 두 개로 모든 조회·수정·삭제 경로를 호출해 서로의 데이터가 보이지 않음을 확인한다 (요구사항 4.12).

### 2.6 프론트엔드 토큰과 PKCE 임시 데이터 (부분 확정, 나머지는 미확정: D-02)

| 항목 | 내용 | 상태 |
|---|---|---|
| PKCE `state`, `nonce`, `code_verifier` | 로그인 리다이렉트 동안만 **`sessionStorage`에 보관**한다. **`sessionStorage`는 인증 목적에만 쓴다.** 기록, 동의 상태, 계정 정보, 게스트 임시 데이터는 쓰지 않는다 | 확정(설계 개정 지시) |
| 임시 값 제거 | 콜백에서 읽은 즉시 지운다. **인증 성공과 실패 모두**에서 지운다(토큰 교환 실패, `state` 불일치, 오류 콜백, 취소, 만료). 지우는 호출은 한 곳(`consume`)에 모은다 | 확정(설계 개정 지시) |
| 임시 값 수명 | 10분이 지난 값은 무시하고 지운다 | 추천값(미확정) |
| 접근 범위 | `src/api/auth/pkceStore.ts` 한 파일, 키 세 개. 이 파일만 `sessionStorage`를 쓴다 | 설계 결정 |
| 액세스, ID, 리프레시 토큰 | **메모리에만** 둔다. 새로고침하면 사라진다. `localStorage`와 쿠키에는 쓰지 않는다 (요구사항 11.8) | 추천안(미확정) |
| 새로고침 뒤 세션 | 복원하지 않는다. 사용자가 "로그인"을 다시 누르면 Cognito 도메인의 세션 쿠키 덕에 입력 없이 빠르게 돌아온다 | 추천안(미확정) |

- 인터페이스를 분리한다: `PkceStore { save(v, s, n); consume(): {v, s, n} | null }`. 구현은 `SessionPkceStore`와 `MemoryPkceStore`이며 팝업 인증을 도입하면 후자로 바꿀 수 있다. 호출부 코드는 바뀌지 않는다.
- `sourceRules.test.ts` 변경(구현 단계): `sessionStorage`는 `pkceStore.ts` 한 파일만 예외, 키 이름은 세 개로 고정, 인증 이외의 데이터를 저장하지 않음을 단언한다. `localStorage`와 `document.cookie`는 계속 전면 금지다.
- 토큰이 메모리에 있는 동안 만료 5분 전에 리프레시 토큰으로 갱신한다. 갱신 실패는 로그아웃 처리다.
- **미결(D-02)**: 토큰의 메모리 보관, 요구사항 18.7("AWS 리소스를 직접 호출하지 않음")과 Cognito Hosted UI, `/oauth2/token` 접근의 관계 해석, 팝업 인증으로의 전환 시점.

### 2.7 게스트에서 회원으로 전환 (확정(설계 개정 지시))

**1단계에서는 게스트 기록을 회원 계정으로 이전하지 않는다.** 요구사항 1.9("사용자 동의 없이 Account에 저장하지 않는다")를 가장 단순하게 지키는 방식이다.

- Hosted UI로 이동하면 페이지가 새로 로드되어 **그 시점의 게스트 메모리 데이터(방금 뽑은 카드, 아키타입 결과, 미션 진행 등)가 사라진다.**
- **외부 인증 리다이렉트 전에** 이 사실을 화면에서 안내한다. 안내는 로그인 시작 버튼을 누른 뒤, 이동하기 전에 한 번 표시하고 사용자가 이동을 확인하거나 취소하게 한다.
  - 안내 취지: "로그인하면 지금 화면의 결과는 사라집니다. 결과를 저장하려면 로그인한 뒤 다시 진행해 주세요." 문구 본문은 이 설계가 정하지 않는다(D-14와 같은 문구 작업).
  - 안내는 로그인이 선택 사항임을 함께 알린다. 로그인을 거절해도 게스트로 계속 쓸 수 있어야 한다 (요구사항 1.3).
- 로그인 후 사용자는 같은 기능을 다시 진행해 결과를 저장한다. 아키타입과 미션은 짧은 흐름이라 다시 하는 비용이 작다고 본다.
- **후속 단계로 기록만 하는 항목(구현 범위 아님, 선행 조건 포함)**:
  1. **팝업 인증**: 부모 창의 메모리를 유지한 채 로그인한다. 팝업 차단과 모바일 동작을 확인해야 하고, `MemoryPkceStore`로 `sessionStorage` 사용을 없앨 수 있다.
  2. **현재 세션 데이터의 이전**: 로그인한 직후 메모리에 남아 있는 게스트 결과를 사용자가 **명시적으로 선택해** 계정에 저장한다. 요구사항 1.9와 3.7에 따라 저장 동의가 먼저 있어야 하고, 어떤 데이터를 옮길 수 있는지(결과 종류, 서버 검증 방식)는 정하지 않았다. 2번은 1번을 전제로 한다.
  이 두 항목은 15절의 "후속(단계 미정)"에 올린다.

---

## 3. Consent Management

### 3.1 상태 모델

두 동의는 같은 항목에 독립 필드로 둔다. 어느 쪽도 다른 쪽에서 계산하지 않는다.

```typescript
// backend/shared/memberConsent.ts (신규, 순수)
export type ConsentKind = 'storage' | 'analysis'
export type ConsentRecord = {
  granted: boolean
  textVersion: string | null   // 동의했을 때의 문구 버전. 한 번도 안 했으면 null
  changedAt: string | null     // ISO 8601 UTC
}
export type ConsentState = { storage: ConsentRecord; analysis: ConsentRecord; rev: number }

export type ConsentPurpose = 'STORE_RECORD' | 'RULE_PERSONALIZATION' | 'AI_ANALYSIS'
export function isPurposeAllowed(state: ConsentState, purpose: ConsentPurpose, policy: ConsentPolicy): boolean
```

`ConsentPolicy`는 `{ minimumTextVersion: { storage: string; analysis: string } }`이며 문구가 의미 있게 바뀌면 이 값을 올린다. 저장된 `textVersion`이 최소 버전보다 낮으면 그 동의는 **유효하지 않은 것으로** 판정한다 (요구사항 3.14). 기존 기록은 지우지 않고, 재동의 전까지 새 목적에 쓰지 않는다. 문구 버전 관리 방식은 **D-14**(동의 문구, 미확정).

### 3.2 처리별 동의 요건 (확정, 코드의 단일 근거)

| 처리 | 저장 동의 | AI 분석 동의 | `ConsentPurpose` |
|---|---|---|---|
| 기록 저장, 수정 | 필요 | 불필요 | `STORE_RECORD` |
| 규칙 기반 개인화 추천 | 필요 | 불필요 | `RULE_PERSONALIZATION` |
| AI 기반 추천 | 필요 | 필요 | `AI_ANALYSIS` |
| AI 신년 리포트의 기록 분석 | 필요 | 필요 | `AI_ANALYSIS` |
| 조회, 내보내기, 삭제 (동의 철회 후 보관 기록 포함) | 불필요 | 불필요 | (동의 검사 없음, 본인 확인만) |

```typescript
export function isPurposeAllowed(s, purpose, p) {
  const storage = s.storage.granted && versionOk(s.storage.textVersion, p.minimumTextVersion.storage)
  const analysis = s.analysis.granted && versionOk(s.analysis.textVersion, p.minimumTextVersion.analysis)
  switch (purpose) {
    case 'STORE_RECORD':
    case 'RULE_PERSONALIZATION': return storage
    case 'AI_ANALYSIS':          return storage && analysis       // 어느 한쪽만으로는 거짓
  }
}
```

- 동의 값을 서로 유도하지 않는다. `analysis.granted`는 `storage` 변경으로 바뀌지 않는다 (요구사항 3.11, 13.8). 저장 동의가 없으면 AI 분석 동의가 `true`여도 `AI_ANALYSIS`는 거짓이다 (요구사항 3.10).
- 이 함수는 **전수 테스트**한다: `storage{없음, 있음, 구버전} × analysis{없음, 있음, 구버전} × purpose 3개`.

### 3.3 동의 검증 흐름

```mermaid
flowchart TD
  R[요청 수신] --> A{JWT 유효?}
  A -- 아니오 --> E401[401]
  A -- 예 --> K{요청 종류}
  K -- 조회, 내보내기 --> GD[읽기 가드<br/>META와 TOMB 강한 일관성 읽기<br/>TOMB면 401, DELETING이면 409]
  GD --> OK1[본인 파티션에서 처리, 동의 검사 없음<br/>활성 purge 범위의 기록은 결과에서 제외]
  K -- 기록 저장, 수정, 삭제 --> T[TransactWriteItems 한 번<br/>META ConditionCheck: state=ACTIVE<br/>저장과 수정은 storage.granted와 문구 버전도 확인<br/>+ 기록 Put, Update, Delete<br/>상태를 별도 읽기로 먼저 판정하지 않는다]
  T -- 조건 실패 --> M[취소 사유로 응답 선택 3.7.5<br/>403 CONSENT_REQUIRED, 409 ACCOUNT_DELETING, 401]
  T -- 성공 --> OK2[201, 200, 204]
  K -- 동의 변경, purge 시작, 계정 삭제 시작 --> U[META 자체의 Update 조건에<br/>state 포함 3.7.3]
  K -- 규칙 기반 추천 --> C1[META 강한 일관성 읽기]
  C1 --> P1{storage OK?}
  P1 -- 아니오 --> G1[200 GUEST_FALLBACK, 기록 읽지 않음]
  P1 -- 예 --> Q1[기록 조회 후 규칙 처리]
  K -- AI 추천/리포트 기록 사용 --> C2[META 강한 일관성 읽기]
  C2 --> P2{storage AND analysis OK?}
  P2 -- 아니오 --> D2[추천: 403 아님, 규칙 기반 또는 게스트 폴백<br/>리포트: 403 CONSENT_REQUIRED missing=...]
  P2 -- 예 --> Q2[기록 조회 → 요약 → Bedrock]
```

- 모든 요청이 **요청마다 최신 동의 상태**를 읽는다 (`ConsistentRead: true`). 동의 상태를 Lambda 메모리나 토큰 클레임에 캐시하지 않는다 (요구사항 13.10).
- **쓰기는 원자적이다.** 기록 `Put`, `Update`, `Delete`와 `META`에 대한 `ConditionCheck`(`state = ACTIVE`, 저장과 수정은 저장 동의와 문구 버전까지)를 한 `TransactWriteItems`에 넣는다. 동의 철회나 계정 삭제 시작과 기록 쓰기가 동시에 와도, 먼저 커밋된 쪽이 이기고 나중 쪽은 조건에서 실패한다 (3.7). `META` 자체를 바꾸는 쓰기는 같은 항목에 `ConditionCheck`를 중복으로 두지 않고 그 `Update`의 조건에 같은 확인을 넣는다.
- **읽기 후 AI 호출 구간**은 원자적이지 않다. AI 호출 직전에 동의를 다시 읽어 창을 최소화하지만, 호출 시작 후 철회된 요청은 이미 전달된 입력을 되돌릴 수 없다. 이 한계를 동의 안내에 쓰고 (요구사항 13.11), README에도 적는다.
- 동의가 부족할 때 응답 형식이 용도에 따라 다르다. 저장 요청은 `403 CONSENT_REQUIRED`와 부족한 동의 목록을 반환한다. 추천은 오류 없이 폴백한다 (요구사항 9.5, 9.6). 리포트에서 기록 사용을 요청했는데 동의가 부족하면 `403 CONSENT_REQUIRED`다 (요구사항 10.2, 10.4).

### 3.4 동의 이력

모든 동의 변경은 `META`의 현재 값을 바꾸는 동시에 이력 항목을 추가한다 (한 트랜잭션).

| 필드 | 설명 |
|---|---|
| `kind` | `storage` 또는 `analysis` |
| `granted` | 변경 후 값 |
| `textVersion` | 동의 문구 버전 |
| `changedAt` | 서버 시각 |
| `source` | `USER` 고정 (요구사항 3.13: 본인 요청으로만) |

같은 값과 같은 문구 버전으로 다시 요청하면 변경 없이 `200`을 반환하고 이력을 만들지 않는다 (멱등).

### 3.5 철회 동작

| 상황 | 동작 |
|---|---|
| **저장 동의 철회** (`PUT /me/consent/storage {granted:false, existingRecords:'KEEP'｜'DELETE'}`) | 1) `META.storage.granted=false`와 이력을 기록한다. 이후 모든 쓰기가 `ConditionCheck`에서 실패한다. 2) `existingRecords`가 **필수**다. 철회만으로 삭제하지 않는다. |
| └ `KEEP` | 기록을 그대로 둔다. 조회, 내보내기, 삭제만 가능하다. 추천과 AI 분석 입력으로 쓰지 않는다 (`isPurposeAllowed`가 거짓). 쓰기도 막는다(수정 포함). 기록의 `expiresAt`은 바꾸지 않는다 |
| └ `DELETE` | **한 트랜잭션**에서 (1) `META` Update(저장 동의 철회, `rev` 증가, `META.purges`에 `kind: all` 범위와 **기준 시각 `cutoff`**(요청 시각) 추가), (2) 동의 이력 Put, (3) `PENDING` `PURGE` 작업 Put을 수행한다. 이어서 `AccountDeletionFunction`을 비동기로 깨운다(실패해도 1시간 주기 재시도가 처리, 9.6.6). 응답은 `202 { job }`이며 대량 삭제 API와 같은 계약이다 (6.2.3). **`cutoff` 이전에 생성된 기록만** 삭제 대상이다. 철회 뒤 재동의로 새로 저장한 기록은 대상이 아니다. 정리가 끝날 때까지 읽기 계층이 대상 기록을 목록, 단건 조회, 내보내기, 추천, AI 입력에서 제외한다 (3.6, 요구사항 12.7). 동의 이력과 `META`는 지우지 않는다. 같은 범위의 purge가 이미 진행 중이면 동의 변경만 적용하고 기존 작업을 반환한다 (9.6.5) |
| **AI 분석 동의 철회** | `analysis.granted=false`와 이력만 바꾼다. 저장 동의와 기록은 그대로다. 이후 AI 추천과 리포트의 기록 분석이 중단된다. 규칙 기반 추천은 저장 동의가 있으면 계속 가능하다 (요구사항 13.7) |
| **저장 철회가 분석 동의를 자동으로 철회하는가** | **하지 않는다.** 미결정(요구사항 13.8)이므로 두 값은 독립이다. `AI_ANALYSIS` 판정에서 저장 동의가 필요하므로 실제 효과는 동일하게 막힌다. 자동 철회 여부는 **D-15** |
| 이미 내보낸 파일, 화면의 결과 | 되돌릴 수 없다. 철회 화면에서 안내한다 (요구사항 13.11) |

### 3.6 동의 검증을 데이터 접근 계층에 두는 방식 (설계 결정, 확정(설계 개정 지시)의 구체화)

핸들러나 전략이 동의를 "먼저 확인하고" 기록을 읽는 방식은 확인을 빠뜨린 코드가 기록을 그대로 읽을 수 있다. 동의 검증을 읽기 함수 **안**에 두어 우회할 수 없게 한다.

**읽기 함수를 목적별로 둘로 나눈다.**

```typescript
// backend/src/member/recordReader.ts (신규)

/** 본인이 자기 기록을 보는 용도: 조회, 내보내기. 동의를 검사하지 않는다. */
export interface OwnerReader {
  listForOwner(ctx: MemberContext, q: OwnerListQuery): Promise<{ items: RecordItem[]; nextCursor: string | null }>
  /** 단건 조회. PATCH의 사전 읽기와 POST의 "이미 있는 기록 반환"도 이 함수만 쓴다. 활성 purge 범위의 기록은 없는 것으로 반환한다 */
  getForOwner(ctx: MemberContext, kind: RecordKind, id: string): Promise<{ found: true; item: RecordItem } | { found: false }>
}

/** 추천과 AI 입력 용도. 이 함수가 목적별 동의를 직접 검증한다. */
export interface PersonalizationReader {
  listForPersonalization(
    ctx: MemberContext,
    purpose: 'RULE_PERSONALIZATION' | 'AI_ANALYSIS',
    q: PersonalizationQuery,        // 종류, 기간. 상한은 저장소 안에서 적용
  ): Promise<
    | { ok: true; verified: VerifiedActivityInput }        // 요약 가능한 값만. 원본 항목 배열을 돌려주지 않는다
    | { ok: false; missing: Array<'storage' | 'analysis'> } // 기록을 읽지 않은 채 반환
  >
}
```

`listForPersonalization`의 내부 순서(설계 결정):

1. `META`와 삭제 표식(`TOMB`)을 `ConsistentRead`로 읽는다. 삭제 표식이 있거나 `state`가 `DELETING`이면 거부한다.
2. `isPurposeAllowed(state, purpose, policy)`를 호출한다. 거짓이면 **기록을 읽지 않고** `{ ok: false, missing }`을 반환한다. (`RULE_PERSONALIZATION`은 저장 동의, `AI_ANALYSIS`는 저장 동의와 AI 분석 동의, 3.2)
3. 기록을 `Query`한다. 이때 `expiresAt`이 지난 항목과, **활성 purge 범위**에 들어가는 항목(3.5, 4.3.1의 `purges`)을 결과에서 제외한다.
4. 호출자가 `purpose`를 바꿔도 검증이 따라가도록, `purpose`는 이 함수의 인자이며 내부에서 한 번만 쓰인다. 호출자가 동의 상태를 인자로 넘길 수 없다.

**AI 프롬프트 빌더는 동의 검증을 통과한 요약만 받는다.**

- `VerifiedActivityInput`은 `listForPersonalization` 모듈만 만들 수 있는 **브랜드 타입**이다(모듈 밖에서는 생성자를 내보내지 않는다). `purpose`와 `verifiedAt`을 담고 원본 항목, 목표 제목, 식별자를 담지 않는다.
- `buildActivitySummary(verified: VerifiedActivityInput): ActivitySummary`는 순수 함수다. `buildMemberPrompt(request, summary)`의 `summary` 인자 타입은 `AI_ANALYSIS` 목적으로 검증된 입력에서 만든 `ActivitySummary`뿐이다(`purpose: 'AI_ANALYSIS'` 브랜드). `RULE_PERSONALIZATION`으로 검증된 요약은 컴파일 단계에서 프롬프트 빌더에 넘길 수 없다.
- 따라서 프롬프트 빌더에는 raw `RecordItem[]`이나 객체 리터럴로 만든 요약이 들어갈 수 없다.

**권한과 타입으로 함께 막는다.**

- 추천과 리포트 경로(`MeFunction`의 규칙 기반 추천, `MemberReportFunction`)에 주입되는 저장소 타입에는 `PersonalizationReader`만 있고 `OwnerReader`가 없다. 이 경로에서 동의 검사 없이 기록을 읽는 함수가 보이지 않는다.
- 정적 테스트(`memberConsentBoundary.test.ts`): `listForOwner`는 조회, 내보내기 핸들러에서만 import한다. 추천과 리포트 모듈이 `dynamodb` 클라이언트나 `Query`를 직접 import하지 않는다. `.granted`는 `isPurposeAllowed`에서만 읽는다 (9.2).
- AI 호출 직전의 재확인(3.3, 8.1)은 `META`를 한 번 더 읽는 `confirmConsent(ctx, 'AI_ANALYSIS')`로 유지한다. 이 재확인은 `listForPersonalization`을 대체하지 않는다.

**쓰기도 같은 원칙이다.** 모든 쓰기 함수는 `META`의 `state`와 필요한 동의를 **그 쓰기와 같은 DynamoDB 요청 안의 조건**으로 확인한다. 핸들러가 검사를 선택하거나 생략할 수 없고, 별도 읽기로 상태를 확인한 뒤 별도 쓰기를 하는 구조는 쓰지 않는다. 함수별 조건은 3.7의 추적표가 정한다.

**purge 상태를 읽기 계층의 한 곳에서 적용한다.** 일괄 삭제와 저장 동의 철회 후 삭제는 `META.purges`에 범위와 기준 시각을 기록한다 (4.3.1, 9.6.5). 판정 함수 `isHiddenByPurge(purges, kind, sk, createdAt)`는 순수 함수 하나이며, 활성 purge 중 하나라도 `kind`가 같거나 `all`이고, `sk`가 그 범위(`scopeToSkRange`)에 들고, `createdAt <= cutoff`이면 참이다. `listForOwner`, `getForOwner`, `listForPersonalization`, 내보내기, 규칙 기반 추천 입력, AI 입력은 모두 이 함수로 거른다. 목록은 거른 뒤 `limit`에 모자라면 시간 예산 안에서 다음 페이지를 이어 읽는다. 따라서 정리가 끝나기 전에도 대상 기록은 목록, 단건 조회, PATCH 사전 읽기, POST 멱등 응답, 내보내기, 추천, AI 입력 어디에도 나타나지 않는다 (요구사항 12.7). `cutoff` 뒤에 만들어진 기록은 판정이 거짓이라 그대로 보이고 삭제 대상도 아니다.

### 3.7 삭제와 쓰기의 경쟁 상태 해결 (확정(설계 개정 지시)의 구체화)

#### 3.7.1 이전 설계의 결함

이전 설계는 기록 쓰기 트랜잭션에 저장 동의 `ConditionCheck`만 넣었다. 계정 삭제 시작은 `storage.granted`를 바꾸지 않으므로 이 조건만으로는 삭제 시작 뒤에 커밋되는 쓰기를 막지 못했다. 삭제 워커가 기록을 지운 뒤 쓰기가 커밋되면 삭제가 끝난 뒤에 기록이 남는다.

#### 3.7.2 직렬화 원칙

직렬화 지점은 계정당 하나인 `META` 항목이다.

1. 사용자 기록을 바꾸는 모든 쓰기는 `META`의 `state = ACTIVE`(저장과 수정은 저장 동의와 문구 버전까지)를 **그 쓰기와 같은 DynamoDB 요청의 조건**으로 확인한다.
2. 계정 삭제 시작은 `META.state`를 `DELETING`으로 바꾸는 쓰기이고, 같은 요청에서 `ACCOUNT_DELETE` 작업을 등록한다 (9.6.4).
3. DynamoDB 트랜잭션은 직렬 가능하다. 같은 `META` 항목을 조건으로 쓰거나 바꾸는 두 트랜잭션은 한쪽이 먼저 커밋되고, 겹치면 나중 쪽이 `TransactionConflict`로 취소된다. 취소된 쪽은 최대 3회(지터 포함) 다시 시도하며, 다시 평가할 때 먼저 커밋된 결과를 본다. 계속 충돌하면 `409 CONFLICT`(재시도 가능)다.
4. **삭제 시작이 먼저 커밋되면** 이후 모든 기록 쓰기는 `state = ACTIVE` 조건에서 실패한다. 어떤 재시도도 성공하지 않는다.
5. **쓰기가 먼저 커밋되면** 그 기록은 삭제 시작보다 앞선 순서에 있다. 삭제 워커의 기록 조회는 `ConsistentRead`이므로 삭제 시작 이후 시작한 조회는 먼저 커밋된 기록을 모두 본다. 워커는 그 기록도 지운다 (9.6.4).
6. 삭제가 끝나는 최종 트랜잭션은 `META`를 지우고 `TOMB`를 만든다. 이후의 쓰기는 `META`가 없으므로 조건에서 실패하고, 첫 동의 저장(`META` 재생성)은 `TOMB` 부재 조건에서 실패한다. `META`와 `TOMB`가 동시에 없거나 동시에 있는 순간은 없다 (4.3.1).
7. `ReturnValuesOnConditionCheckFailure: ALL_OLD`로 취소 사유에서 `META`의 현재 값을 얻어 응답을 고른다 (3.7.5). 사유를 얻기 위한 읽기는 **응답 선택용**이며 안전 판정에 쓰이지 않는다. 안전은 이미 실패한 쓰기가 보장한다.
8. `META` 자체를 바꾸는 작업(동의 변경, purge 시작, 계정 삭제 시작)은 같은 항목에 `ConditionCheck`와 `Update`를 함께 걸지 않는다(한 트랜잭션에서 같은 항목에 두 작업을 둘 수 없다). 필요한 상태 조건은 그 `Update`의 `ConditionExpression`에 넣는다.

#### 3.7.3 조건 표현식 (명세용 의사 표현. 구현에서는 `ExpressionAttributeNames`로 예약어를 피한다)

| 이름 | 표현 | 쓰는 곳 |
|---|---|---|
| `WRITE_GUARD` | `attribute_exists(sk) AND #state = :ACTIVE AND storage.granted = :true AND storage.textVersion IN (:v1, …)` | 기록 저장과 수정. `IN` 목록은 `ConsentPolicy`의 최소 버전 이상인 알려진 문구 버전을 순수 함수가 펼친 값이다 (문자열 크기 비교를 조건식에 쓰지 않는다) |
| `ACTIVE_GUARD` | `attribute_exists(sk) AND #state = :ACTIVE` | 저장 동의가 필요 없는 쓰기(기록 삭제) |
| `CONSENT_UPDATE_GUARD` | `#state = :ACTIVE AND rev = :rev` | 동의 변경(`META` Update의 조건) |
| `PURGE_BEGIN_GUARD` | `#state = :ACTIVE AND size(purges) < :max AND attribute_not_exists(purges.#scopeKey)` | purge 시작(`META` Update의 조건) |
| `DELETE_BEGIN_GUARD` | `attribute_not_exists(sk) OR #state IN (:ACTIVE, :DELETING)` | 계정 삭제 시작(`META` Update의 조건, upsert) |
| `FIRST_CONSENT_GUARD` | `META`: `attribute_not_exists(sk)`, `TOMB`: `attribute_not_exists(sk)` | 첫 동의 저장 |
| `FINALIZE_GUARD` | `META` Delete: `#state = :DELETING`, `TOMB` Put: `attribute_not_exists(sk)` | 삭제 최종 정리 |

#### 3.7.4 쓰기 경로 추적표 (모든 사용자 기록 변경 경로)

| 경로 | 호출 | 한 요청의 구성 | `META` 조건 | 추가 조건과 비고 |
|---|---|---|---|---|
| `putRecord` | `POST /me/records/{kind}` | `TransactWriteItems`: `META` ConditionCheck + 기록 Put | `WRITE_GUARD` | 기록 `attribute_not_exists(sk)`. 이미 있으면 기존 항목 반환은 `getForOwner`를 따른다 (4.3.4) |
| `patchRecord` | `PATCH /me/records/{kind}/{id}` | `TransactWriteItems`: `META` ConditionCheck + 기록 Update | `WRITE_GUARD` | 기록 `attribute_exists(sk) AND version = :expected` (6.2.2). 기록 내용 사전 읽기는 전이 검증용이며 안전 판정이 아니다 |
| `deleteRecord` | `DELETE /me/records/{kind}/{id}` | `TransactWriteItems`: `META` ConditionCheck + 기록 Delete | `ACTIVE_GUARD` | 기록이 없어도 성공(멱등). 저장 동의는 요구하지 않는다(철회 후 보관 기록도 삭제할 수 있다, 요구사항 11.7, 13.5) |
| `beginPurge` | `DELETE /me/records/{kind}` | `TransactWriteItems`: `META` Update(`purges.<scopeKey>` 추가) + `PENDING` Put | `PURGE_BEGIN_GUARD`(Update 조건) | `PENDING` `attribute_not_exists(sk)`. 같은 범위는 기존 작업 반환 (9.6.5) |
| `setConsent` (첫 동의) | `PUT /me/consent/{kind}` | `TransactWriteItems`: `META` Put + 동의 이력 Put + `TOMB` ConditionCheck | `FIRST_CONSENT_GUARD` | 철회 요청인데 `META`가 없으면 쓰지 않고 `200`(변경 없음) |
| `setConsent` (이후) | `PUT /me/consent/{kind}` | `TransactWriteItems`: `META` Update + 동의 이력 Put (`existingRecords: DELETE`이면 `purges` 추가와 `PENDING` Put 포함) | `CONSENT_UPDATE_GUARD`(+ 철회 삭제는 `PURGE_BEGIN_GUARD`의 `size`, `attribute_not_exists`) | 같은 값과 문구 버전의 반복은 쓰지 않고 `200`. 같은 범위 purge가 이미 있으면 purge 부분만 빼고 다시 시도한다 (9.6.5) |
| `requestAccountDeletion` | `DELETE /me/account` | `TransactWriteItems`: `META` Update(upsert) + `PENDING` Put + `TOMB` ConditionCheck | `DELETE_BEGIN_GUARD`(Update 조건) | `PENDING` `attribute_not_exists(sk)`. 실패 사유가 `PENDING` 존재이면 기존 작업 상태 반환 (9.6.4) |
| (워커) 기록 삭제, 계정 | `AccountDeletionFunction` | `BatchWriteItem` Delete | 없음 | 호출 시점에 `META.state = DELETING`이 이미 커밋되어 있어 새 쓰기가 불가능하다. 지울 대상 전체가 삭제 대상이다 |
| (워커) 기록 삭제, purge | `AccountDeletionFunction` | 항목별 `DeleteItem` | 없음 | 조건 `createdAt <= :cutoff`. 같은 `sk`로 `cutoff` 뒤에 다시 만들어진 기록(미션의 결정적 키)을 지우지 않는다 |
| (워커) purge 완료 | `AccountDeletionFunction` | `TransactWriteItems`: `META` Update(`REMOVE purges.<scopeKey>`) + `PENDING` Delete | `attribute_exists(purges.#scopeKey)` (`META` Update의 조건) | `PENDING` 조건 `leaseOwner = :me`. `META`가 없으면(계정 삭제 완료) `PENDING`만 지운다 (9.6.7) |
| (워커) 계정 삭제 최종 정리 | `AccountDeletionFunction` | `TransactWriteItems`: `TOMB` Put + `META` Delete + `PENDING` Delete | `FINALIZE_GUARD` | `PENDING` 조건 `leaseOwner = :me`. 이미 끝났으면 `TOMB` 존재를 확인하고 성공으로 본다 (9.6.7) |
| (워커) 작업 상태 갱신 | `AccountDeletionFunction` | 단일 `UpdateItem` (`PENDING` 항목만) | 해당 없음(사용자 기록이 아님) | 임대 획득과 진행 저장은 `leaseOwner` 조건 (9.6.3) |
| (TTL) 기록 만료 | DynamoDB TTL | 서비스가 수행 | 해당 없음 | 사용자 요청의 쓰기가 아니다. 조회는 `expiresAt`을 필터한다 (4.2) |

사용자 기록을 바꾸는 경로는 위 표가 전부다. `src/handlers`와 `src/member`에서 DynamoDB 쓰기를 호출하는 코드는 `RecordWriter` 구현(`DynamoRecordStore`)뿐이며, 정적 테스트가 이를 확인한다 (13절).

#### 3.7.5 취소 사유에서 응답 고르기

| 취소 사유 | 응답 |
|---|---|
| `META` 조건 실패, 현재 값에 `state = DELETING` | `409 ACCOUNT_DELETING` |
| `META` 조건 실패, `state = ACTIVE`이고 동의 또는 문구 버전 부족 | `403 CONSENT_REQUIRED`(`missing`) |
| `META` 조건 실패, 항목 없음 | `TOMB`를 읽는다(응답 선택용). 있으면 `401 UNAUTHORIZED`, 없으면 `403 CONSENT_REQUIRED`(`missing: storage`). `deleteRecord`는 `TOMB`가 없으면 `204`(지울 기록이 없다) |
| 기록 조건 실패 | 경로별 (`409 CONFLICT`, `409 VERSION_CONFLICT`, `404 NOT_FOUND`, 미션 POST의 기존 항목 반환 등) |
| `TransactionConflict` | 최대 3회 재시도 후 `409 CONFLICT` |
| 그 밖 | `500 INTERNAL` (오류 이름만 기록) |

#### 3.7.6 허용하지 않는 구조

- `META`를 읽어 `ACTIVE`임을 확인한 뒤 별도 요청으로 기록을 쓰는 구조.
- 기록 쓰기에서 `META` 확인을 선택 사항으로 두는 구조(`RecordWriter`는 확인을 함수 안에서 항상 포함한다).
- 같은 트랜잭션에서 `META`에 `ConditionCheck`와 `Update`를 함께 거는 구조.
- 삭제 워커가 `state`를 `DELETING`으로 바꾸기 전에 기록을 지우기 시작하는 구조.

---

## 4. Data Model

### 4.1 저장소 선택

| 후보 | 장점 | 단점 | 판단 |
|---|---|---|---|
| **DynamoDB (온디맨드)** | 서버리스, 사용 없을 때 비용이 거의 없다. Lambda와 IAM으로 제어한다. 항목 TTL 지원. PITR 지원 | 관계 조회와 임의 집계가 약하다 | **추천 (D-03)** |
| Aurora Serverless / RDS | SQL, 관계 조회 | 최소 비용이 있고 VPC 구성이 필요하다. 이 규모에 과하다 | 제외 |
| S3 JSON 파일 | 가장 단순하다 | 동시 쓰기, 부분 갱신, 조건부 쓰기, 삭제 일관성이 약하다 | 제외 |

접근 패턴이 모두 "한 사용자의 기록을 종류별, 기간별로 읽기"라서 DynamoDB의 단일 테이블로 충분하다.

### 4.2 테이블 구조 (추천안, 미확정: D-03. GSI 제거는 확정(설계 개정 지시))

테이블 `arcana-<env>-member-records` (물리 이름 고정 여부는 1.7)

| 속성 | 타입 | 설명 |
|---|---|---|
| `pk` (파티션 키) | S | 사용자 항목은 `U#<cognito sub>`. 삭제 대기 항목은 고정값 `PENDING` |
| `sk` (정렬 키) | S | 항목 종류와 정렬용 접두사 |
| `expiresAt` | N | TTL 속성(에폭 초). 활동 기록(정책이 값을 정한 경우)과 `TOMB`에만 둔다. `META`와 동의 이력에는 없다. **`PENDING` 항목에는 절대 두지 않는다**(두면 끝나지 않은 삭제 작업이 TTL로 조용히 사라진다, 9.6.2). `TOMB`는 9.6.8 |

**GSI는 만들지 않는다.** 이전 설계의 희소 인덱스 `gsi-pending`은 제거한다. 종류별과 기간별 조회는 정렬 키 접두사와 범위로 해결되고, 삭제 재시도 대상은 `PENDING` 파티션으로 찾는다 (확정, 9.6).

| 항목 | `pk` | `sk` 형식 | 정렬/범위 조회 방식 | 단계 |
|---|---|---|---|---|
| 계정 메타 | `U#<sub>` | `META` | 단건. **첫 동의 저장 시 생성** (4.3.1) | 1 |
| 삭제 표식 | `U#<sub>` | `TOMB` | 단건. 삭제 완료 뒤 만료 전 토큰 차단 기간까지만 유지하고 TTL로 사라진다 (9.6.8) | 1 |
| 동의 이력 | `U#<sub>` | `CONSENT#<ISO시각>#<kind>` | 시간순 | 1 |
| 아키타입 | `U#<sub>` | `ARCH#<ISO시각>#<rand8>` | `begins_with` + 시각 범위 | 1 |
| 미션 | `U#<sub>` | `MSN#<YYYY-MM-DD>#<cardId>#<category>#<difficulty>` | 날짜 범위 | 1 |
| 운세 | `U#<sub>` | `FORT#<ISO시각>#<rand8>` | 시각 범위 | 1 |
| 목표 | `U#<sub>` | `GOAL#<ISO시각>#<rand8>` | 시각 범위, 상태는 필터 | 2 |
| 삭제 작업 | `PENDING` | `ACCOUNT_DELETE#<sub>` 또는 `PURGE#<sub>#<scopeKey>` | 파티션 전체를 `Query`(모든 페이지)하고 앱에서 실행 가능 여부를 판정한다 (9.6.2, 9.6.3) | 1 |

- 저장한 리포트(`RPT#...`)와 멱등 키(`IDEM#...`) 항목은 **초기 범위에서 제외**한다 (4.3.7, 9.9).
- `rand8`은 `crypto.randomBytes(4).toString('hex')`다. 외부 ID 라이브러리를 쓰지 않는다.
- 클라이언트에 보이는 ID는 `sk`에서 접두사를 뗀 문자열이며 정규식으로 검증한다. `kind`와 ID 접두사가 맞지 않으면 `404`와 같은 응답이다.
- **종류별 접두사는 단일 표(`KIND_PREFIX`)에서만 만든다**: `archetype→ARCH#`, `mission→MSN#`, `goal→GOAL#`, `fortune→FORT#`. 조회, 커서 검증(6.1), 삭제가 이 표를 쓴다.
- 모든 종류를 한 번에 시간순으로 보는 화면이 필요해지면 그때 GSI를 추가할지 검토한다(YAGNI). 지금은 클라이언트 병합으로 충분하다고 본다.
- **보존 기간은 확정되지 않았다 (D-04).** `expiresAt`은 `기록 종류별 보존 정책`이 계산한다. 정책은 코드에서 종류별로 분리한다:

  ```typescript
  // backend/shared/memberRetention.ts (신규, 순수)
  export type RetentionPolicy = Readonly<Record<'archetype' | 'mission' | 'goal' | 'fortune', { months: number | null }>>
  // months: null이면 expiresAt을 쓰지 않는다. 값은 D-04 결정 전에는 비워 둔다.
  export function computeExpiresAt(kind: RecordKind, createdAtIso: string, policy: RetentionPolicy): number | null
  ```

  - 정책 객체는 **한 파일에 모으고 종류별로 값을 따로** 정한다. 한 종류의 기간을 바꿔도 다른 종류와 저장소 코드에 영향이 없어야 한다.
  - 후보값은 13개월, 18개월, 24개월이다. **후보일 뿐이며 어느 것도 선택하지 않았다.** 신년 리포트가 한 해를 볼 수 있어야 한다는 점과 요구사항 16(최소 보관)이 서로 당기는 지점이다. 후보 비교는 D-04에 있다.
  - `expiresAt`은 항목 생성 시 `생성 시각 + 보존 기간`으로 한 번만 정한다. 상태가 바뀌어도 늘리지 않으며, 보존 기간 연장을 기존 기록에 소급하지 않는다 (요구사항 16.6).
  - 값이 결정되기 전에는 1단계를 **배포하지 않는다**(15절의 선행 조건). 테스트는 임의의 값을 넣은 정책 객체로 작성하고, 운영 기본값을 코드에 두지 않는다.
- DynamoDB TTL 삭제는 지연될 수 있으므로 **모든 조회가 `expiresAt > 현재 시각`을 필터한다** (요구사항 16.4).
- 용량은 온디맨드, 암호화는 DynamoDB 기본 저장 시 암호화, 전송은 HTTPS다 (요구사항 15.14). 고객 관리형 KMS 키는 비용과 복잡도 때문에 v1에서는 쓰지 않는다 (D-03에 포함).
- 한도(추천값, D-04): 사용자당 아키타입 200, 미션 2,000, 목표 200, 운세 2,000. 쓰기 전에 `Select: COUNT`로 확인하는 **소프트 한도**다. 내보내기 응답이 Lambda 동기 응답 한도(약 6MB) 안에 들어가게 하는 용도다.

### 4.3 항목 정의

공통 필드(활동 기록): `pk`, `sk`, `schemaVersion`(N, 1), `createdAt`(S), `expiresAt`(N, 정책이 값을 정한 경우). `createdAt`은 서버가 쓰기 요청마다(재시도마다 새로) 정하는 고정 폭 UTC 시각(`YYYY-MM-DDTHH:mm:ss.sssZ`)이며 purge의 `cutoff`와 문자열로 비교한다 (9.6.5). 클라이언트가 보낸 값은 받지 않는다. 모든 기록은 **본인 파티션**에만 있으며 소유권은 `pk`로 정해진다. 삭제는 본인 요청, 동의 철회 후 삭제 선택, 만료(TTL), 계정 삭제로만 일어난다.

#### 4.3.1 `META` (계정 프로필, 현재 동의, 상태)

| 필드 | 타입 | 필수 | 설명 |
|---|---|---|---|
| `createdAt` | S | 필수 | `META`를 처음 만든 시각 |
| `state` | S | 필수 | `ACTIVE` 또는 `DELETING`. `DELETING`이 된 뒤 `ACTIVE`로 돌아가지 않는다. 삭제가 끝나면 `META`가 지워진다 |
| `storage` | M(`granted` BOOL, `textVersion` S｜null, `changedAt` S｜null) | 필수 | 저장 동의 |
| `analysis` | M(같은 구조) | 필수 | AI 분석 동의 |
| `rev` | N | 필수 | 동의 변경 횟수(낙관적 동시성, `CONSENT_UPDATE_GUARD`). **`purges` 변경은 `rev`를 올리지 않는다**: `purges`는 맵 키 단위로 서로 독립이라 키가 다르면 값이 충돌하지 않고, 같은 키는 `attribute_not_exists` 조건이 막는다 |
| `purges` | M (키 `scopeKey` → M: `jobId` S, `kind` S｜`all`, `from` S｜null, `to` S｜null, `cutoff` S, `requestedAt` S) | 필수 (기본 `{}`) | 진행 중인 purge의 범위와 기준 시각. 읽기 계층이 `createdAt <= cutoff`인 대상 기록을 제외한다 (3.6). 같은 범위는 같은 키라 한 번만 들어간다(`scopeKey = <kind>:<from｜*>:<to｜*>`). 동시에 가질 수 있는 개수의 상한 `MAX_ACTIVE_PURGES`(추천값 5, D-11)는 `size(purges) < :max` 조건으로 지키며, 초과하면 `409 CONFLICT`(`reason: PURGE_LIMIT`)다 |
| `deleteRequestedAt` | S | 선택 | 계정 삭제 요청 시각. 삭제 시작 때만 쓰며 반복 요청이 덮어쓰지 않는다(`if_not_exists`) |
| `deleteJobId` | S | 선택 | `ACCOUNT_DELETE` 작업의 ID (9.6.2). 삭제 시작 때만 쓴다 |

- **`META`는 첫 동의 저장 시 생성한다 (확정(설계 개정 지시)).** `GET /me`와 인증만으로는 만들지 않는다. 이전 설계의 "GET /me가 META를 만든다"는 폐기한다. `META`가 없는 계정은 **두 동의가 없는 `ACTIVE` 계정**으로 응답한다 (요구사항 2.4). 로그인만 하고 아무것도 동의하지 않은 사람의 항목은 서버에 생기지 않는다.
- **`META`를 만드는 경로는 정확히 둘이다.** (1) 첫 동의 저장: `PUT /me/consent/{kind}`가 `META` Put(`attribute_not_exists(sk)`), 동의 이력 Put, `TOMB`의 `attribute_not_exists(sk)` ConditionCheck를 한 트랜잭션으로 수행한다. 이미 `META`가 있거나 `TOMB`가 있으면 만들지 않는다 (3.7.3 `FIRST_CONSENT_GUARD`). (2) `META`가 없는 계정의 계정 삭제 요청: 아래 최소 `DELETING` `META`를 만든다. 일반 `GET`, 쓰기, 추천, 내보내기는 `META`를 만들지 않는다.
- **`META` 없는 계정의 삭제 요청 (예외 생성).** `DELETE /me/account`는 `META` Update를 upsert로 쓴다(`SET ... if_not_exists(...)`, 조건 `DELETE_BEGIN_GUARD`). 이미 `ACTIVE`인 `META`에는 `state`와 `deleteRequestedAt`, `deleteJobId`만 바꾸고 나머지는 그대로 둔다. `META`가 없을 때 만들어지는 최소 항목은 다음과 같다.

  | 필드 | 값 |
  |---|---|
  | `pk`, `sk` | `U#<sub>`, `META` |
  | `createdAt` | 삭제 요청 시각 |
  | `state` | `DELETING` |
  | `storage`, `analysis` | `{ granted: false, textVersion: null, changedAt: null }` |
  | `rev` | `0` |
  | `purges` | `{}` |
  | `deleteRequestedAt` | 삭제 요청 시각 |
  | `deleteJobId` | `ACCOUNT_DELETE` 작업 ID |

  이 `META`에는 이메일, 프로필, 활동 내용이 없다. 삭제가 끝나면 `TOMB`로 교체된다.
- `META`가 없을 때의 읽기 요청도 `TOMB`를 확인한다 (9.6.8). 삭제 표식이 있으면 `401`로 응답한다(삭제가 끝난 계정이므로 인증이 무효한 것으로 취급).
- **불변식**: 같은 `sub`에 대해 `META`와 `TOMB`는 동시에 존재하지 않는다. `META` 생성은 `TOMB` 부재를 조건으로 하고, 삭제의 최종 정리는 `META` 삭제와 `TOMB` 생성을 한 트랜잭션으로 한다.
- 목적: 계정 상태, 동의 검증, 삭제 진행 표시, 활성 purge 범위. 민감도: 낮음(식별자와 설정). **이메일은 저장하지 않는다.** 이메일은 Cognito에만 있다 (요구사항 2.6).
- 삭제: 계정 삭제의 마지막 단계에서 `TOMB` 생성과 한 트랜잭션으로 지운다 (9.6.7). TTL 없음.

#### 4.3.1-A `TOMB` (삭제 표식)

| 필드 | 타입 | 필수 | 설명 |
|---|---|---|---|
| `pk`, `sk` | S | 필수 | `U#<sub>`, `TOMB`. 보관하는 식별자는 `sub` 하나다 |
| `deletedAt` | S | 필수 | 삭제 완료 시각(최종 정리 트랜잭션의 서버 시각) |
| `expiresAt` | N | 필수 | TTL(에폭 초). `삭제 완료 시각 + 액세스 토큰과 ID 토큰의 최대 유효 시간 + 여유`. 토큰 유효 시간은 사용자 풀 설정과 같은 단일 출처에서 가져온다 (D-01). 여유 값은 D-11 |

- **성격**: `TOMB`는 활동 기록도 계정 프로필도 아닌 **최소 보안 메타데이터**다. 이메일, 이름, 동의 내용, 활동 내용, 요청 IP, 토큰을 저장하지 않으며 위 표의 필드 외에는 어떤 속성도 쓸 수 없다(저장소 계층이 허용 목록으로 쓰고 정적 테스트가 확인한다).
- **목적은 하나다**: 삭제된 계정의 **만료 전 JWT 재사용 방지**와 그 `sub`로 `META`가 다시 만들어지는 것의 차단. 이 목적 밖(통계, 감사, 추천, 재가입 판단)에는 쓰지 않는다.
- **자동 만료**: `expiresAt`이 지나면 DynamoDB TTL이 지운다. TTL 삭제는 지연될 수 있으며, 지연은 표식이 더 오래 남는 방향이라 차단 목적에는 안전하다. 조회 쪽 `expiresAt` 필터는 `TOMB`에 적용하지 않는다(만료 직전까지 차단해야 한다).
- **중복 작업이 덮어쓰지 않는다**: `TOMB` Put은 `attribute_not_exists(sk)` 조건이 있다. 같은 계정의 삭제 작업이 중복 실행되어도 이미 있는 `TOMB`의 `deletedAt`과 `expiresAt`은 바뀌거나 연장되지 않는다 (9.6.7).
- 계정 삭제는 `TOMB`를 삭제 대상에서 제외한다.
- **요구사항 14.7과의 충돌(미결, 승인 전)**: 요구사항 14.7은 "삭제 완료 후 Account 관련 데이터가 Log_Sink 보존 기간을 제외하고 남지 않도록 한다"고 쓴다. `sub`를 담은 `TOMB`는 삭제 완료 뒤 토큰 만료까지 남으므로 이 문구와 어긋난다. **이 설계는 14.7을 완화하지 않았다.** `TOMB`를 14.7의 예외로 인정할지는 사용자 결정 항목(D-21)이며, 결정 전에는 **계정 삭제 기능을 배포할 수 없다** (9.6.8, 15.2).

#### 4.3.2 동의 이력 `CONSENT#...`

| 필드 | 타입 | 필수 |
|---|---|---|
| `kind` | S (`storage`｜`analysis`) | 필수 |
| `granted` | BOOL | 필수 |
| `textVersion` | S | 필수 |
| `changedAt` | S | 필수 |

- 목적: 동의 증빙(요구사항 3.12, 13.9). 민감도: 낮음. 추가만 하고 수정하지 않는다.
- 보존: 계정 삭제까지. 저장 동의 철회 후 기록 삭제를 선택해도 **남긴다**(Activity_Record가 아니라 동의 증빙이다). TTL 없음. 계정 삭제 시 함께 삭제한다 (요구사항 14.4). 내보내기에 포함한다.

#### 4.3.3 아키타입 결과 `ARCH#...` (Archetype_Record)

| 필드 | 타입 | 필수 | 설명 |
|---|---|---|---|
| `cardId` | N (0..21) | 필수 | `CardId`(`backend/shared/tarot/majorArcana.ts`) |
| `achievedAt` | S | 필수 | 결과를 얻은 시각(서버 시각으로 정함. 클라이언트 값 무시) |

- 목적: 시간에 따른 변화 확인(요구사항 5.7). 민감도: 중간(성향).
- **질문 답변 원문과 해석 문장은 저장하지 않는다** (요구사항 5.5 기본값). 필드 `answers`를 추가하려면 별도 결정이 필요하다 (D-10).
- 보존: **기간 미확정(D-04, 후보 13/18/24개월).** 값은 종류별 보존 정책(4.2)이 정한다. 사용자가 개별, 기간별로 삭제할 수 있다.

#### 4.3.4 미션 `MSN#...` (Mission_Record)

| 필드 | 타입 | 필수 | 설명 |
|---|---|---|---|
| `date` | S (`YYYY-MM-DD`) | 필수 | 미션 날짜 |
| `cardId` | N (0..21) | 필수 | 연결된 카드 |
| `category` | S | 필수 | 분야 값. **구체값은 미결**. 지금은 `^[a-z0-9-]{1,24}$`만 검증하고, 값이 정해지면 `backend/shared/`의 허용 목록으로 바꾼다 |
| `difficulty` | S | 필수 | 난이도 값. 위와 같다 |
| `origin` | S (`GUEST_STYLE`｜`RULE`｜`AI`) | 필수 | 클라이언트가 **주장하는** 미션의 출처. 서버가 검증할 수 없으므로 **신뢰하지 않으며 집계, 추천, AI 입력의 근거로 쓰지 않는다** (7.4). 표시와 내보내기에만 쓴다 |
| `status` | S (`PROPOSED`｜`IN_PROGRESS`｜`COMPLETED`｜`SKIPPED`) | 필수 | 전이는 서버가 검증한다 (6.2.2). **새 미션의 초기값은 `PROPOSED`**이며 클라이언트가 초기 상태를 정하지 못한다 (추천안, D-08) |
| `statusChangedAt` | S | 필수 | 서버 시각. 생성 시에는 `createdAt`과 같고, 상태가 실제로 바뀔 때만 갱신한다 |
| `version` | N | 필수 | **초기값 `1`.** 상태나 피드백을 바꾸는 PATCH가 성공할 때마다 1 증가한다. PATCH의 `expectedVersion`과 비교하는 값이다 (6.2.2) |
| `feedback` | M(`felt` S: `EASY`｜`FIT`｜`HARD`) | 선택 | 구조화된 피드백만 (자유 서술 없음). **`COMPLETED` 상태에서만 존재한다.** 다른 상태로 되돌리면 지운다 (6.2.2) |

- 목적: 수행 이력 누적과 추천 입력(요구사항 6, 9). 민감도: 중간.
- 미션 **콘텐츠 문구는 저장하지 않는다.** `cardId + category + difficulty + date`로 다시 만들 수 있기 때문이다(요구사항 8.4의 운세와 같은 원칙).
- 같은 날 같은 미션의 중복 기록은 정렬 키가 같으므로 **조건부 쓰기**(`attribute_not_exists(sk)`)가 막는다. 이미 있으면 그 항목을 **`getForOwner`로 읽어** 반환한다 (요구사항 6.10, 멱등). 읽기 가드와 purge 제외가 적용되므로, 그 기록이 활성 purge 범위에 있으면 기존 항목을 보여 주지 않고 `409 CONFLICT`(`reason: PURGE_IN_PROGRESS`, 정리가 끝난 뒤 다시 요청)로 응답한다 (9.6.5).
- **수행 소감 자유 서술(`note`)은 v1 스키마에 두지 않는다.** 둔다면 길이 200자 이하, 사용자가 입력창에서 명시적으로 쓴 경우에만 저장, AI 입력에 기본 제외로 한다. 결정 전에는 만들지 않는다 (D-10).
- `cardId`, `category`, `difficulty`도 서버가 만든 값인지 확인할 수 없다(미션 생성 방식이 미정). 형식과 범위만 검증하며, 개인화에 쓰일 때의 한계는 D-19에 둔다.
- 보존: **기간 미확정(D-04).** 종류별 보존 정책(4.2)을 따른다.

#### 4.3.5 목표 `GOAL#...` (Goal_Record)

| 필드 | 타입 | 필수 | 설명 |
|---|---|---|---|
| `title` | S (1..60자) | 필수 | 사용자가 직접 쓴 목표 제목 |
| `source` | S (`MANUAL`｜`RECOMMENDATION`｜`REPORT`) | 필수 | 출처 |
| `status` | S (`ACTIVE`｜`ACHIEVED`｜`ON_HOLD`｜`ABANDONED`) | 필수 | 진행 상태 (요구사항 7.3의 값 목록을 이 문서가 정한다) |
| `statusChangedAt` | S | 필수 | |
| `linkedMissionIds` | L(S, 최대 10) | 선택 | 연결된 미션 ID (요구사항 7.5) |
| `version` | N | 필수 | 낙관적 동시성 |

- 이 항목은 **2단계**에서 활성화한다 (15.3). 저장 리포트가 초기 범위에서 빠졌으므로 `linkedReportId`는 두지 않는다. 요구사항 7.5의 리포트 연결은 저장 리포트를 도입할 때 추가한다 (14절 추적 점검).
- 목적: 목표 추적, 미션 연결. 민감도: **높음**(사용자 자유 입력 포함). 제목은 사용자가 목표로 저장하려고 직접 입력한 값이므로 저장하며, **AI 입력에는 기본으로 넣지 않는다** (8.3).
- 목표 설명 필드(`description`)는 v1에 두지 않는다 (D-10).
- 연결 ID가 가리키는 항목이 삭제되면 연결은 남을 수 있다(끊어진 참조). 조회 시 존재하지 않는 연결은 응답에서 제외한다.
- 보존: **기간 미확정(D-04).** 생성 시점 기준이며 갱신해도 연장하지 않는다.

#### 4.3.6 운세 이용 `FORT#...` (Fortune_Record)

| 필드 | 타입 | 필수 |
|---|---|---|
| `category` | S (`연애운`｜`금전운`｜`학업운`｜`진로운`｜`대인관계운`) | 필수 |
| `cardId` | N (0..21) | 필수 |
| `viewedAt` | S | 필수 (서버 시각) |

- 해석 문구는 저장하지 않는다 (요구사항 8.4). 민감도: 낮음~중간. 보존: **기간 미확정(D-04).**
- 카드 선정 방식은 미결(D-17)이므로 `cardId`는 클라이언트가 보낸 값을 범위 검증만 해서 저장한다. **`fortune.cardId`는 검증 없이 신뢰하지 않으며 개인화 근거로 쓰지 않는다.** 이용 사용자의 이력 표시와 내보내기에만 쓰고, `ActivitySummary`에는 카드 번호 없이 **분야별 건수만** 집계해 넣는다 (7.2, 7.4).

#### 4.3.7 저장한 AI 리포트 `RPT#...` (**초기 범위에서 제외**, 확정(설계 개정 지시))

저장 리포트 CRUD는 1~3단계 범위가 아니다. 아래는 후속에 도입할 때를 위한 **참고용 초안**이며 구현하지 않는다. 테이블 항목 목록(4.2), API(6.2), 내보내기(6.3)에도 없다.

| 필드 | 타입 | 필수 | 설명 |
|---|---|---|---|
| `result` | M (`ReportResult` 스키마) | 필수 | 사용자가 **저장 버튼을 눌렀을 때만** |
| `usedKinds` | L(S) | 필수 | 분석에 쓴 기록 종류 |
| `rangeFrom`, `rangeTo` | S | 필수 | 분석 기간 |
| `aiUsed` | BOOL | 필수 | 기록 기반 생성이었는가 |

- 기본은 **저장하지 않는다** (요구사항 10.9). 저장하려면 저장 동의가 필요하며(`STORE_RECORD`), 서버는 `parseReportResult`와 같은 스키마로 검증한 뒤 저장한다. 사용자 원문 회고(`achievements`, `regrets`, `goals`)는 저장하지 않는다. AI 응답 원문(모델이 낸 텍스트 전체)도 저장하지 않고 검증된 구조화 결과만 저장한다.
- 민감도: **높음**. 보존: 도입할 때 D-04에서 함께 정한다. 도입 여부는 **D-10**(후속).

### 4.4 사용자 소유권과 접근 통제 요약

| 계층 | 장치 |
|---|---|
| 인증 | JWT Authorizer + Lambda의 `token_use` 확인 |
| 식별 | `sub`는 클레임에서만. 요청의 어떤 값도 키에 쓰지 않음 |
| 저장소 | 모든 함수가 `MemberContext`를 받아 `pk`를 내부에서 구성. 핸들러가 DynamoDB 클라이언트를 직접 쓰지 않음 |
| 커서 | 정렬 키만 포함하고, 서버가 그 `sk`가 **요청된 `kind`의 접두사와 일치하는지** 검증한다 (6.1) |
| IAM | 함수별 최소 권한 (5절). Lambda 실행 역할은 사용자마다 달라지지 않으므로 `dynamodb:LeadingKeys` 같은 IAM 조건으로 사용자별 분리를 강제할 수 없다. 사용자 분리는 **애플리케이션 계층과 테스트**가 담당한다는 점을 명시한다 |
| 운영자 | 사람 계정에 테이블 읽기 권한을 기본 부여하지 않는다. 배포 주체의 정책(`deployer-verify-policy.json`)에는 DynamoDB 데이터 권한이 없다. CloudTrail 데이터 이벤트는 켜지 않는다 (요구사항 4.6) |

---

## 5. Lambda 및 IAM

### 5.1 함수 분리 (확정(설계 개정 지시), 세부는 설계 결정)

| 함수 | 역할 | DynamoDB | Bedrock | Cognito | 단계 | 이유 |
|---|---|---|---|---|---|---|
| `ReportFunction` (기존, **변경 없음**) | 공개 `POST /report` | 없음 | `InvokeModel` | 없음 | 기존 | 요구사항 17.1~17.3 |
| **`MeFunction`** | 동의, 기록 CRUD(PATCH 상태 전이 포함), 내보내기, 삭제 요청, (2단계) 규칙 기반 추천 | 읽기/쓰기 | **없음** | 없음 | 1 | 쓰기 권한이 있는 함수에 Bedrock 권한을 주지 않는다 |
| **`MemberReportFunction`** | 회원 리포트, AI 기반 추천 | **읽기만** | `InvokeModel` 하나 | 없음 | 3 | 기록을 읽어 AI에 전달하는 함수이므로 쓰기 권한을 주지 않는다. 프롬프트 삽입이 일어나도 기록을 바꾸거나 지울 수 없다 |
| **`AccountDeletionFunction`** | 계정 삭제와 대량 기록 삭제(purge)의 실행, 재시도 | 조회/삭제/상태 갱신 | 없음 | `AdminDeleteUser` (사용자 풀 하나) | 1 | **Cognito 삭제 권한을 이 함수 하나에만 둔다(격리).** `MeFunction`은 삭제 요청만 받고 실행은 위임한다 |

- `MeFunction`과 `MemberReportFunction`을 **분리하는 것**은 확정이다. `MemberReportFunction` 리소스는 AI 기능이 들어가는 3단계에서 만든다(Bedrock 권한을 쓸 일이 없는 단계에 그 권한을 가진 역할을 두지 않는다). 이 시점 선택은 설계 결정이다.
- 규칙 기반 추천은 AI를 호출하지 않으므로 `MeFunction`이 처리한다(2단계). AI 추천은 `MemberReportFunction`이다(3단계).
- `AccountDeletionFunction`을 유지하는 이유: 요구사항 14.6(삭제가 실패하면 완료까지 재시도). 사용자 풀에서 계정을 지우면 클라이언트는 더 이상 토큰이 없어 재시도를 할 수 없으므로 **서버 쪽 재시도 주체**가 필요하다. 이 함수 하나만 `cognito-idp:AdminDeleteUser`를 갖는다.

### 5.2 최소 권한 (설계 결정)

모든 역할은 함수별 전용 인라인 정책이다. 관리형 `AWSLambdaBasicExecutionRole`은 기존 방식대로 쓰지 않는다. `Resource: "*"`는 쓰지 않는다. IAM 역할 이름을 지정하지 않는다(`CAPABILITY_IAM`로 배포 가능하게 유지, 0절).

| 역할 | 허용 작업 | 리소스 |
|---|---|---|
| `MeFunctionRole` | `dynamodb:GetItem`, `PutItem`, `UpdateItem`, `DeleteItem`, `Query`, `BatchWriteItem`, `ConditionCheckItem` | 테이블 ARN 하나 (**인덱스 ARN 없음**, GSI가 없다) |
| | `lambda:InvokeFunction` | `AccountDeletionFunction` ARN 하나 |
| | `logs:CreateLogStream`, `logs:PutLogEvents` | 자기 로그 그룹 ARN |
| `MemberReportFunctionRole` (3단계) | `dynamodb:GetItem`, `dynamodb:Query` **만** | 테이블 ARN 하나 |
| | `bedrock:InvokeModel` **만** | `arn:aws:bedrock:us-east-1::foundation-model/${ModelId}` 하나 |
| | `logs:CreateLogStream`, `logs:PutLogEvents` | 자기 로그 그룹 ARN |
| `AccountDeletionFunctionRole` | `dynamodb:GetItem`, `Query`, `DeleteItem`, `BatchWriteItem`, `UpdateItem`, `PutItem`, `ConditionCheckItem` | 테이블 ARN 하나 |
| | `cognito-idp:AdminDeleteUser` | 사용자 풀 ARN 하나 |
| | `logs:CreateLogStream`, `logs:PutLogEvents` | 자기 로그 그룹 ARN |
| `ReportFunctionRole` (기존) | **변경 없음** | |

- 세 회원 역할은 서로 정책을 공유하지 않는다. DynamoDB 권한과 Bedrock 권한을 함께 가진 함수는 `MemberReportFunction` 하나뿐이며, 그 함수의 DynamoDB 권한은 읽기(`GetItem`, `Query`)뿐이다. 쓰기 권한이 있는 `MeFunction`에는 Bedrock 권한이 없다.
- `MemberReportFunction`이 `META`와 `TOMB`를 읽는 데는 `GetItem` 두 번으로 충분하다. `BatchGetItem`은 쓰지 않는다.
- `AdminUserGlobalSignOut`, 그 밖의 Cognito 관리 작업은 **허용하지 않는다.** 계정 삭제는 `AdminDeleteUser` 하나다.
- Lambda 실행 역할은 사용자마다 달라지지 않으므로 `dynamodb:LeadingKeys` 같은 IAM 조건으로 사용자별 분리를 강제할 수 없다. 사용자 분리는 **애플리케이션 계층과 테스트**가 담당한다.
- 신규 `backend/test/memberTemplate.test.ts`(또는 같은 위치의 테스트)가 같은 방식으로 단언한다: 회원 역할 개수, 위 작업만 존재, `Resource: "*"` 없음, `dynamodb:Scan` 없음, `bedrock:` 작업은 `MemberReportFunctionRole`의 `InvokeModel` 하나뿐, `cognito-idp:` 작업은 `AdminDeleteUser` 하나뿐이고 `AccountDeletionFunctionRole`에만 있음, `MemberReportFunctionRole`에 쓰기 작업 없음, 인덱스 ARN 없음.

### 5.3 기존 패턴 재사용

| 기존 요소 | 재사용 방식 |
|---|---|
| `createHandler(deps)` 팩토리와 주입 가능한 포트 | 같은 패턴으로 `createMeHandler(deps)`, `createMemberReportHandler(deps)`, `createDeletionHandler(deps)`를 만든다. `deps`는 `{ store, bedrock?, config, logger, now, policy }` |
| `BedrockPort`, `createBedrockPort`, `loadModelConfig`, `mapBedrockError` | **수정 없이** import한다 (3단계) |
| `createLogger`, `ALLOWED_LOG_KEYS`, `sanitizeRequestEvent` | 그대로 사용한다. 허용 키 목록을 늘리지 않는다(사용자 식별자는 로그에 남기지 않는다, 9.4) |
| 테스트 대체 구현 (`createHandler` 테스트의 가짜 `BedrockPort`) | 같은 방식. 신규로 저장소 포트와 `InMemoryRecordStore`를 둔다 |
| `report.ts`의 초기화 오류 처리(설정 오류 시 모든 요청 500) | 회원 핸들러 엔트리가 같은 패턴을 쓴다 |

```typescript
// backend/src/member/recordStore.ts (신규): 쓰기 포트
// 모든 메서드는 META의 state(와 필요한 동의)를 쓰기와 같은 DynamoDB 요청의 조건으로 확인한다 (3.7.4)
export interface RecordWriter {
  putRecord(ctx: MemberContext, req: PutRecordRequest): Promise<PutResult>          // META ConditionCheck(WRITE_GUARD) + 기록 Put
  patchRecord(ctx: MemberContext, req: PatchRecordRequest): Promise<PatchResult>     // META ConditionCheck(WRITE_GUARD) + 기록 Update(version 조건)
  deleteRecord(ctx: MemberContext, kind: RecordKind, id: string): Promise<void>      // META ConditionCheck(ACTIVE_GUARD) + 기록 Delete. 멱등
  beginPurge(ctx: MemberContext, scope: PurgeScope, now: string): Promise<JobTicket> // META Update(purges 추가) + PENDING(PURGE) Put. 같은 범위는 기존 작업 반환
  setConsent(ctx: MemberContext, req: ConsentChange, now: string): Promise<ConsentChangeResult> // 첫 동의: META Put + TOMB 부재 확인. 이후: META Update 조건. 철회와 삭제 선택은 purge 포함
  requestAccountDeletion(ctx: MemberContext, now: string): Promise<JobTicket>        // META Update(upsert, DELETING) + PENDING(ACCOUNT_DELETE) Put + TOMB 부재 확인. 반복은 기존 작업 반환
}
// 읽기 포트는 3.6의 OwnerReader(listForOwner, getForOwner), PersonalizationReader로 나뉜다.

// 삭제 작업 실행자 전용 포트 (AccountDeletionFunction만 주입받는다, 9.6.3)
export interface DeletionExecutor {
  listJobs(): Promise<PendingJob[]>                                                  // PENDING 파티션 전체 Query. LastEvaluatedKey로 모든 페이지를 순회
  tryAcquireLease(job: PendingJob, owner: string, nowMs: number, leaseMs: number): Promise<PendingJob | null> // 조건부 Update. 이미 임대 중이면 null
  extendLease(job: PendingJob, owner: string, nowMs: number, leaseMs: number): Promise<boolean>
  runPurgeSlice(job: PendingJob, owner: string, budgetMs: number): Promise<SliceResult>   // 페이지 단위 조건부 삭제(createdAt <= cutoff). resumeSk 저장
  runAccountSlice(job: PendingJob, owner: string, budgetMs: number): Promise<SliceResult> // phase RECORDS → COGNITO → FINALIZE
  completePurge(job: PendingJob, owner: string): Promise<void>                       // META Update(REMOVE purges.<scopeKey>) + PENDING Delete
  finalizeAccount(job: PendingJob, owner: string, tombExpiresAtSec: number): Promise<void> // TOMB Put + META Delete + PENDING Delete (한 트랜잭션)
  recordFailure(job: PendingJob, owner: string, err: { code: string; name: string }, nowMs: number): Promise<void> // 실패 횟수, nextAttemptAt, lastError
}
```

`DynamoRecordStore`(운영)와 `InMemoryRecordStore`(테스트) 두 구현을 둔다. 함수별로 필요한 인터페이스만 주입해 권한 밖의 호출이 **컴파일 단계에서** 막히게 한다: `MemberReportFunction`은 `PersonalizationReader`만, `MeFunction`의 추천 모듈은 `PersonalizationReader`만(3.6), `AccountDeletionFunction`은 `DeletionExecutor`만 받는다.

### 5.4 빌드와 배포

- 템플릿: **기존 `backend/template.yaml`에 추가한다**(단일 스택). 설정 파일은 기존 `backend/samconfig.toml`(스택 이름 `arcana-dev-backend`, 리전 `us-east-1`)을 그대로 쓴다. 별도 `backend/member/` 폴더와 `deployMember.ts`는 만들지 않는다(이전 설계 폐기).
- `CodeUri: ./`(`backend/`), 함수별 `Metadata.BuildMethod: esbuild`, 기존 `ReportFunction`과 같은 `Format: esm`, `Banner`(createRequire), `Sourcemap: false`를 쓴다. 엔트리: `src/handlers/me.ts`, `src/handlers/accountDeletion.ts`, (3단계) `src/handlers/memberReport.ts`. 런타임은 기존 템플릿과 같은 값을 쓴다.
- 배포 스크립트: 기존 `deploy.ts` 흐름을 유지하되 **여러 함수의 빌드 경로를 지원하도록 수정한다**(1.6). 순서는 기존과 같다: 로컬 검사 → `sam validate --lint` → `sam build` → 함수별 빌드 검증 → 계정·리전 검사 → `Model_Verification` → 증거 확인 → `sam deploy`. 공개 리소스를 먼저 배포한 뒤 회원 리소스를 추가하는 순서는 1.6이다.
- 파라미터: 기존 10개는 그대로 둔다. 추가 후보: `CognitoDomainPrefix`, `CallbackUrls`, `LogoutUrls`, 동의 문구 최소 버전 두 개, 토큰 유효 시간(사용자 풀 설정과 삭제 표식 TTL이 같은 값을 쓴다). 기존 파라미터 목록을 단언하던 테스트는 1.5처럼 바꾼다.

---

## 6. API Design

### 6.1 공통 규칙

- **Member API**(`MemberApi`)는 공개 `ReportApi`와 별도의 HTTP API이며 같은 스택에 있다. 기본 주소는 스택의 새 출력(`MemberApiBaseUrl`)이고 기존 출력 `ApiBaseUrl`은 바꾸지 않는다. 프론트엔드는 새 환경 변수로 받는다 (10.2).
- **`{kind}` 검증**: `archetype`, `mission`, `goal`, `fortune` 중 하나. 대량 삭제(`DELETE /me/records/{kind}`)에만 `all`을 추가로 허용한다. 현재 단계에서 비활성인 종류는 `400 VALIDATION_FAILED`다 (6.2).
- 모든 경로는 `Authorization: Bearer <액세스 토큰>`이 필요하다(기존 `POST /report`와의 차이). 본문은 `application/json`, 최대 16KB, 정의되지 않은 필드는 거부한다 (요구사항 4.10).
- 응답 헤더: `Content-Type: application/json`, `Cache-Control: no-store`. 내보내기만 `Content-Disposition: attachment`.
- 오류 본문은 공개 API와 같은 `{ "error": { "code": "...", "violations"?: [...] } }`이다. **새 오류 코드는 기존 `apiContract.ts`를 수정하지 않고** `backend/shared/memberContract.ts`에서 `MemberErrorCode = ErrorCode | 'UNAUTHORIZED' | 'CONSENT_REQUIRED' | 'ACCOUNT_DELETING' | 'NOT_FOUND' | 'INVALID_TRANSITION' | 'CONSENT_VERSION_MISMATCH' | 'LIMIT_EXCEEDED' | 'CONFLICT' | 'VERSION_CONFLICT'`로 합친다.
- **조회 쿼리(확정(설계 개정 지시))**: `GET /me/records/{kind}`는 `from`, `to`, `status`, `cursor`, `limit`을 지원한다.
  - `limit`: `1..100`(기본 50). 응답은 `{ items, nextCursor }`. 최신순.
  - `from`, `to`: `YYYY-MM-DD`(양끝 포함, UTC 기준 날짜. 날짜 갱신 방식과 기준 시간대는 미결이므로 미션은 클라이언트가 보낸 `date`를 서버 날짜 ±1일 안에서만 허용한다. D-08). `from ≤ to`여야 한다.
  - `status`: 미션과 목표(2단계)에만 허용한다(미션: `PROPOSED`, `IN_PROGRESS`, `COMPLETED`, `SKIPPED`). 다른 종류에 쓰면 `400`. 키 조건이 아닌 **필터**이므로 한 번의 `Query`에서 `limit`보다 적게 나올 수 있고, 서버는 시간 예산 안에서 채우거나 `nextCursor`를 반환한다.
  - `cursor`: 불투명 문자열이며 **정렬 키(`sk`)만 담는다**(파티션 키 없음). 서버는 디코딩한 `sk`가 **요청된 `{kind}`의 접두사(`ARCH#`, `MSN#`, `GOAL#`, `FORT#`)로 시작하는지 검증**하고, 길이와 문자 집합을 검사하며, `from`, `to` 범위 밖이면 거부한다. 하나라도 어긋나면 `400 VALIDATION_FAILED`(`field: cursor`)이며 어떤 쿼리도 실행하지 않는다. 접두사 표는 `KIND_PREFIX` 하나다 (4.2). 이 검증이 없으면 `kind=mission` 요청에 `FORT#...` 커서를 넣어 다른 종류를 읽거나 `META`, `CONSENT#`, `TOMB` 같은 비활동 항목의 키로 `Query`를 시작할 수 있다.
- `{id}`는 `^[A-Za-z0-9:._-]{1,80}$`. 다른 사용자의 ID이거나 없거나 만료된 경우 모두 `404 NOT_FOUND`로 같게 응답한다.

| 상태 | 코드 | 의미 |
|---|---|---|
| 400 | `INVALID_JSON`, `VALIDATION_FAILED` | 공개 API와 같다 |
| 401 | (API Gateway 기본) 또는 `UNAUTHORIZED` | 토큰 없음, 무효, 만료는 API Gateway 기본 응답이며 우리 코드가 본문을 바꾸지 않는다. Lambda가 `token_use` 불일치나 삭제 표식(`TOMB`) 때문에 직접 내는 401은 `UNAUTHORIZED` |
| 403 | `CONSENT_REQUIRED` | `{ "error": { "code": "CONSENT_REQUIRED", "missing": ["storage"｜"analysis"] } }` |
| 404 | `NOT_FOUND` | 없음, 만료, 다른 사용자의 기록 |
| 409 | `INVALID_TRANSITION`, `VERSION_CONFLICT`(`currentVersion` 포함), `ACCOUNT_DELETING`, `CONSENT_VERSION_MISMATCH`, `CONFLICT`(`reason`: `PURGE_LIMIT`, `PURGE_IN_PROGRESS` 등) | 상태 충돌 |
| 413, 415 | 공개 API와 같다 | |
| 422 | `LIMIT_EXCEEDED` | 사용자당 기록 한도 초과 |
| 429 | `MODEL_THROTTLED`(`Retry-After` 포함) 또는 API Gateway 기본 | 공개 API와 같은 의미와 헤더 규격 (요구사항 17.9) |
| 502, 503 | `MODEL_OUTPUT_INVALID`, `MODEL_UNAVAILABLE` | 공개 API와 같다 |
| 500 | `INTERNAL` | |

### 6.2 엔드포인트 (확정(설계 개정 지시): 통합 API, 단계별 제공)

이전 설계의 약 34개 경로를 **기록 종류를 경로 변수 `{kind}`로 묶어** 줄였다. 1단계 10개, 2단계 +1개, 3단계 +2개로 모두 13개이며 약 12개 수준이다. 기록 종류는 `archetype`, `mission`, `goal`, `fortune` 네 가지다. **인증 열은 모두 "JWT 필요"다.** "처리" 열이 `Me`이면 `MeFunction`, `MR`이면 `MemberReportFunction`이다.

| 단계 | 메서드 경로 | 설명 | 동의 | 처리 |
|---|---|---|---|---|
| 1 | `GET /me` | 계정 상태와 동의 요약, 요구 문구 버전, 진행 중인 purge 목록(`activePurges`: `jobId`, `kind`, `from`, `to`, `requestedAt`). `META`를 만들지 않는다. `DELETING`이면 `409 ACCOUNT_DELETING`. `?include=consentHistory`면 동의 이력 최근 50건 포함 | 없음 | Me |
| 1 | `PUT /me/consent/{kind}` | `{kind}`는 `storage` 또는 `analysis`. 동의와 철회. 첫 동의 저장 시 `META` 생성. 저장 철회에 `existingRecords: 'DELETE'`가 있으면 `202 { job }`(대량 삭제와 같은 계약, 6.2.3) | 본인 요청 | Me |
| 1 | `POST /me/records/{kind}` | 기록 생성. 본문은 종류별 엄격한 스키마 (6.2.1) | 저장 | Me |
| 1 | `GET /me/records/{kind}` | 목록. `from`, `to`, `status`, `cursor`, `limit` 지원 (6.1). 만료와 활성 purge 범위의 기록은 제외 | 없음 | Me |
| 1 | `GET /me/records/{kind}/{id}` | 단건. 없음, 만료, 활성 purge 범위의 기록은 모두 `404` (3.6) | 없음 | Me |
| 1 | `PATCH /me/records/{kind}/{id}` | 수정. **미션 상태와 피드백 변경은 이 경로로 통합**. `expectedVersion` 필수 (6.2.2) | 저장 | Me |
| 1 | `DELETE /me/records/{kind}/{id}` | 항목 삭제 (멱등, `204`). 저장 동의는 요구하지 않고 `META.state = ACTIVE`만 같은 트랜잭션에서 확인한다 (3.7.4) | 없음 | Me |
| 1 | `DELETE /me/records/{kind}` | 종류별 또는 기간별(`from`, `to`) 대량 삭제(purge). `{kind}`가 `all`이면 모든 종류. **`202 { job }`로 비동기 처리**하며 저장 동의 철회 후 삭제와 같은 흐름이다 (6.2.3, 9.6.5) | 없음 | Me |
| 1 | `GET /me/export` | 본인의 모든 기록과 동의 이력을 JSON 하나로 (6.3) | 없음 | Me |
| 1 | `DELETE /me/account` | 계정 삭제 요청. `202 { job }`. 반복 호출은 같은 작업의 현재 상태를 반환한다. 삭제 진행 중에 허용되는 유일한 회원 API다 (9.6.4) | 없음 | Me |
| 2 | `POST /me/recommendations` | 규칙 기반 추천 (7절). AI를 호출하지 않는다 | 저장 | Me |
| 3 | `POST /me/recommendations/ai` | AI 기반 추천. 분석 동의가 없으면 AI를 호출하지 않고 규칙 기반 결과로 내려와 `basis.degradedFrom='AI'` | 저장 + AI 분석 | MR |
| 3 | `POST /me/report` | 회원용 AI 신년 리포트. **`records`가 필수** (8절) | 저장 + AI 분석 | MR |

**제외한 것(확정(설계 개정 지시))**: 저장 리포트 CRUD(`/me/reports*`), `Idempotency-Key` 헤더. 이전 설계의 `/me/archetypes`, `/me/missions/{id}/start|complete|skip|reopen`, `/me/missions/{id}/feedback`, `/me/goals`, `/me/fortunes`, `GET /me/consent`, `PUT /me/consent/storage|analysis`, `DELETE /me/records?kind=...`는 위 표로 대체한다.

**단계 게이트**: `{kind}`가 현재 단계에서 활성화되지 않았으면 `400 VALIDATION_FAILED`(`field: kind`)로 거부한다. 1단계에서는 `goal`이 비활성이다. 활성 목록은 코드의 한 곳에서 정한다.

#### 6.2.1 종류별 생성 본문 (엄격한 스키마, 정의되지 않은 필드는 거부)

| `{kind}` | 본문 | 응답 | 비고 |
|---|---|---|---|
| `archetype` | `{ "cardId": 0..21 }` | `201 { id, cardId, achievedAt }` | `achievedAt`은 서버 시각 |
| `mission` | `{ date, cardId, category, difficulty, origin }` | 새로 만들면 `201`, 이미 있으면 `200`과 기존 항목 (정렬 키가 결정적이므로 멱등. 그 항목이 활성 purge 범위이면 `409 CONFLICT`, 4.3.4). 새 항목은 `status: PROPOSED`, `version: 1` | 4.3.4. `origin`은 신뢰하지 않는다 (7.4) |
| `fortune` | `{ category, cardId }` | `201 { id, category, cardId, viewedAt }` | `cardId`는 신뢰하지 않는다 (7.4) |
| `goal` (2단계) | `{ title, source, linkedMissionIds? }` | `201` | 4.3.5 |

#### 6.2.2 PATCH와 미션 상태 전이 (확정(설계 개정 지시): PATCH 통합, 서버가 전이를 검증. 전이 정책 자체는 미결: D-08)

```json
PATCH /me/records/mission/{id}
{ "status": "PROPOSED" | "IN_PROGRESS" | "COMPLETED" | "SKIPPED",   // 선택
  "feedback": { "felt": "EASY" | "FIT" | "HARD" },                    // 선택
  "expectedVersion": 3 }                                              // 필수. 저장 필드 version과 비교한다
```

**초기 상태와 버전**

- `POST /me/records/mission`이 새로 만드는 미션은 `status = PROPOSED`, `version = 1`, `statusChangedAt = createdAt`이다. 본문에서 상태를 받지 않는다 (추천안, D-08).
- `expectedVersion`은 클라이언트가 마지막으로 본 `version`이다. 서버는 이것을 저장 필드 `version`과 비교한다 (4.3.4).
- `archetype`과 `fortune`의 `PATCH`는 거부한다(`400 VALIDATION_FAILED`). 이 둘은 생성 뒤 바뀌지 않는다. 잘못 만든 기록은 삭제 후 다시 만든다.

**요청 처리 순서** (순서가 결과를 정한다)

1. 검증: `status`, `feedback`, `expectedVersion` 외의 필드는 거부한다. `status`와 `feedback` 중 하나 이상이 있어야 한다. `expectedVersion`은 1 이상의 정수이며 없으면 `400`이다. `feedback: null`은 받지 않는다(`400`).
2. `getForOwner`로 현재 기록을 읽는다(`ConsistentRead`). 없음, 만료, 활성 purge 범위이면 `404`.
3. **멱등 판정**: 요청이 만들 결과가 현재와 같으면(`status`가 같거나 없고, `feedback`이 없거나 현재 값과 같다) 아무것도 쓰지 않고 `200`과 현재 항목을 반환한다. 이때 `expectedVersion`은 비교하지 않고 `version`도 올리지 않는다. 성공한 요청을 재시도했을 때 이미 올라간 버전 때문에 실패하지 않게 하기 위한 규칙이다.
4. **버전 비교**: 멱등이 아니면 `expectedVersion`이 현재 `version`과 같아야 한다. 다르면 `409 VERSION_CONFLICT`(`currentVersion` 포함).
5. **전이 검증**: `status`가 현재와 다르면 아래 전이 표에서 허용되어야 한다. 아니면 `409 INVALID_TRANSITION`.
6. **피드백 검증**: `feedback`은 **결과 상태가 `COMPLETED`일 때만** 받는다. `COMPLETED`로 전이하면서 함께 보내거나, 이미 `COMPLETED`인 기록에 피드백만 보내 값을 바꿀 수 있다. 결과 상태가 `COMPLETED`가 아니면 `409 INVALID_TRANSITION`. `PROPOSED`로 되돌리면 `feedback`을 지운다.
7. **쓰기**: `TransactWriteItems`로 `META` ConditionCheck(`WRITE_GUARD`)와 기록 Update를 한 번에 수행한다 (3.7.4). Update는 `status`(바뀔 때만 `statusChangedAt`도)와 `feedback`을 바꾸고 `version = :expected + 1`로 올린다. 조건은 `attribute_exists(sk) AND version = :expected`다.
8. **동시 PATCH**: 같은 `expectedVersion`으로 동시에 도착한 요청 중 조건을 만족하는 하나만 성공하고 나머지는 `409 VERSION_CONFLICT`다. 성공한 변경은 모두 `version`을 정확히 1 올린다(상태와 피드백을 함께 바꿔도 1).

| 요청 | 현재 기록 | 결과 |
|---|---|---|
| 같은 `status`, `feedback` 없음 | 어떤 상태든 | `200`, 변경 없음, `version` 유지 |
| 같은 `status`(`COMPLETED`), 같은 `feedback` | `COMPLETED` | `200`, 변경 없음, `version` 유지 |
| 같은 `status`(`COMPLETED`), 다른 `feedback` | `COMPLETED` | `expectedVersion` 일치: `200`, `feedback` 변경, `version + 1`, `statusChangedAt` 유지. 불일치: `409 VERSION_CONFLICT` |
| 같은 `status`(`COMPLETED` 아님), `feedback` 있음 | `PROPOSED`, `IN_PROGRESS`, `SKIPPED` | `409 INVALID_TRANSITION` |
| 다른 `status`, 전이 허용, `expectedVersion` 일치 | 전이 표 참조 | `200`, 변경, `version + 1` |
| 다른 `status`, `expectedVersion` 불일치 | 전이 표 참조 | `409 VERSION_CONFLICT` (전이 허용 여부보다 먼저 판정) |
| 다른 `status`, 전이 비허용, `expectedVersion` 일치 | 전이 표 참조 | `409 INVALID_TRANSITION` |

`statusChangedAt`은 서버 시각이며 클라이언트 값을 받지 않는다.

**전이 표 (추천안(미확정): D-08. 이 문서는 표를 바꾸지 않았다)**

| 현재 \ 요청 | `PROPOSED` | `IN_PROGRESS` | `COMPLETED` | `SKIPPED` |
|---|---|---|---|---|
| `PROPOSED` | (멱등) | 허용 | 허용 | 허용 |
| `IN_PROGRESS` | 허용(되돌림) | (멱등) | 허용 | 허용 |
| `COMPLETED` | 허용(되돌림) | 거부 | (멱등) | 거부 |
| `SKIPPED` | 허용(되돌림) | 거부 | 거부 | (멱등) |

되돌림은 `PROPOSED`로만 한다(요구사항 6.8의 "상태를 되돌리거나 잘못 기록한 항목을 수정").

**해결되지 않은 정책 결정 (D-08, 1단계 구현 선행)**: 위 표는 `PROPOSED`에서 `COMPLETED`와 `SKIPPED`로의 **직행**을 허용한다. 요구사항 6.4는 상태가 "허용된 순서대로만 바뀌게 한다"고 쓰고 순서의 세부를 설계에 맡겼다. 이 표현은 (a) 표에서 허용한 전이 전부가 "허용된 순서"라는 읽기와 (b) `IN_PROGRESS`(수락)를 거쳐야만 `COMPLETED`나 `SKIPPED`가 된다는 읽기에서 모두 나올 수 있고, 요구사항 6.2는 "수락, 완료, 건너뜀"을 구분해 적지만 수락이 필수인지는 적지 않았다. 사용자 승인 없이 전이 정책을 바꾸지 않기 위해 이 문서는 표를 그대로 두고 충돌 가능성을 미결로 표시한다. 정할 것: (1) 직행 허용 여부, (2) 되돌림을 `PROPOSED`로만 허용하는 것이 맞는지, (3) 날짜와 `statusChangedAt`의 기준 시간대. 결정 전에는 미션 `PATCH`를 구현하지 않는다. 결정 뒤 요구사항 6.4의 문구를 표에 맞게 정리한다.
#### 6.2.3 대량 삭제(purge) `DELETE /me/records/{kind}`

- 쿼리: `from`, `to`(`YYYY-MM-DD`, 선택). `{kind}`가 `all`이면 모든 종류, 두 값이 없으면 해당 종류 전체다. `{kind}=all`은 `confirm=all` 쿼리를 요구한다(실수로 전체를 지우는 호출을 막는다).
- **비동기 응답 계약 (저장 동의 철회 후 삭제와 같다)**: 요청은 `META.purges`에 범위와 기준 시각(`cutoff`)을 기록하고 `PENDING` `PURGE` 작업을 등록하는 한 트랜잭션(`beginPurge`, 3.7.4)이며 응답은 `202`다. 요청 안에서 삭제를 수행하지 않는다. 이전 설계의 시간 예산 안 인라인 삭제와 `{ deleted, done }` 응답은 폐기한다.

  ```json
  202 { "job": { "id": "…", "type": "PURGE", "status": "QUEUED", "requestedAt": "…", "cutoff": "…",
                  "scope": { "kind": "mission", "from": null, "to": null } } }
  ```
- 이어서 `MeFunction`이 `AccountDeletionFunction`을 비동기로 호출한다(best-effort). 실패해도 1시간 주기 재시도가 처리한다 (9.6.6). 실제 삭제는 `cutoff` 뒤 `PURGE_START_DELAY`가 지난 다음에 시작한다 (9.6.5).
- **즉시 효과**: 응답이 나간 순간부터 대상 기록은 모든 읽기 경로에서 제외된다 (3.6).
- **진행 확인**: `GET /me`의 `activePurges`에 있으면 진행 중이고, 없으면 끝난 것이다. 작업 조회 전용 API는 두지 않는다.
- **반복 요청**: 같은 범위(`scopeKey`)의 purge가 진행 중이면 새 작업을 만들지 않고 기존 작업을 `202`로 반환한다(기준 시각은 처음 값을 유지한다). 끝난 뒤의 같은 요청은 새 기준 시각의 새 작업이 되며, 대상이 없으면 곧 끝난다.
- **겹치는 범위**: 범위가 다른 purge는 `MAX_ACTIVE_PURGES`(추천값 5) 안에서 동시에 진행할 수 있다. 겹치는 기록을 두 작업이 함께 지워도 조건부 삭제라 안전하다. 상한을 넘으면 `409 CONFLICT`(`reason: PURGE_LIMIT`)다.
- **기준 시각**: `cutoff` 이전에 생성된 기록만 대상이다. 요청 이후에 만든 기록은 대상이 아니며 가려지지도 않는다 (9.6.5).
- 삭제 확인 단계(요구사항 12.6)는 프론트엔드가 제공한다.
### 6.3 내보내기 형식 (요구사항 12.1~12.3)

```json
{
  "exportVersion": 1,
  "exportedAt": "2026-03-01T09:00:00.000Z",
  "consent": { "storage": { ... }, "analysis": { ... }, "history": [ { "kind": "...", "granted": true, "textVersion": "...", "changedAt": "..." } ] },
  "archetypes": [ { "id": "...", "cardId": 5, "achievedAt": "..." } ],
  "missions":   [ { "id": "...", "date": "...", "cardId": 3, "category": "...", "difficulty": "...", "status": "COMPLETED", "feedback": { "felt": "FIT" } } ],
  "goals":      [ ... ],
  "fortunes":   [ ... ]
}
```

저장 리포트가 초기 범위에서 빠졌으므로 `reports`는 없다. `goals`는 2단계부터 값이 들어간다(1단계에서는 빈 배열). `TOMB`와 `PENDING` 항목은 포함하지 않는다. 내보내기는 `listForOwner`로 읽으며 `META.purges`에 걸린 기록을 제외한다 (3.6). `cardId`와 `cardName`(`MAJOR_ARCANA`에서 조회)을 넣어 사람이 읽을 수 있게 한다. `pk`, `sk`, `expiresAt`, `schemaVersion`은 제외한다. 이메일은 서버가 갖고 있지 않으므로 포함하지 않는다.

### 6.4 기존 공개 `POST /report`와 회원용 `POST /me/report`의 차이

| 항목 | 공개 `POST /report` (기존, 변경 없음) | 회원 `POST /me/report` (신규) |
|---|---|---|
| 스택과 API | `arcana-dev-backend` 스택의 `ReportApi` | **같은 스택**의 `MemberApi` (3단계에서 추가되는 경로) |
| 인증 | 없음 | JWT 필수 |
| 처리 함수와 역할 | `ReportFunction`, Bedrock만 | `MemberReportFunction`, DynamoDB 읽기 전용 + Bedrock |
| 본문 | `achievements`, `regrets`, `goals` 정확히 세 필드 | 같은 세 필드(같은 `validateReportRequest`) + **필수 `records`** (8.2). `records`가 없는 요청은 `400`이며 기록을 쓰지 않는 사용자는 공개 `POST /report`를 쓴다 |
| 저장소 읽기 | 없음 | 동의 요건을 만족할 때만 `listForPersonalization(AI_ANALYSIS)` 경유 (3.6) |
| 저장소 쓰기 | 없음 | 없음. 결과를 저장하지 않는다 (저장 리포트는 초기 범위 밖) |
| 응답 | `ReportResult` | `{ result: ReportResult, basis }` (`basis`는 서버가 만든 값이며 모델이 만들지 않는다) |
| 오류 규격 | `400/413/415/429/500/502/503` | 같은 의미 + `401/403/404/409/422` |
| 호출 한도 | 스테이지 5/초, `/report` 0.5/초 | 회원 API 자체 설정 (6.5) |
| 로그 | 허용 키만 | 같은 로거. 사용자 식별자 없음 |
| 공유하는 것 | `validateReportRequest`, `buildPrompt`, `parseReportResult`, `mapBedrockError`, `createBedrockPort`, `loadModelConfig`, `ReportResult` | 같음 |

공개 API에는 회원 전용 필드나 인증 정보를 받는 입력을 추가하지 않는다 (요구사항 17.3).

### 6.5 CORS, 호출 한도

- CORS: `AllowOrigins`(파라미터, 와일드카드 금지), `AllowMethods`(`GET, POST, PUT, PATCH, DELETE, OPTIONS`), `AllowHeaders`(`content-type`, `authorization`), `ExposeHeaders`(`retry-after`, `content-disposition`), `AllowCredentials`는 쓰지 않는다(쿠키 없음), `MaxAge: 600`. 공개 API의 CORS 설정은 바꾸지 않는다.
- 스테이지 기본 스로틀과 경로별 스로틀을 둔다. 추천값(D-16): 기본 초당 10, 버스트 20. `POST /me/report`와 `POST /me/recommendations/ai`는 0.5/초, 버스트 2. API Gateway 스로틀링은 best-effort이므로 **하드 비용 상한으로 보지 않는다**. 사용자별 한도는 HTTP API만으로 구현할 수 없다(스로틀은 API 전체 단위). 사용자별 AI 사용량 제한은 **3단계 범위**이며 방식은 정하지 않았다. 카운터는 DynamoDB 쓰기가 필요한데 `MemberReportFunction`은 읽기만 허용하므로 이 원칙과 충돌한다 (D-16). `MemberReportFunction`에는 예약 동시성을 선택 파라미터로 둔다(기존과 같은 방식).
- 접근 로그는 기존과 같은 형식(요청 ID, 경로 키, 상태, 응답 길이, 통합 지연, 통합 상태)이며 IP, 헤더, 본문을 넣지 않는다.

---

## 7. Activity Recommendation Flow

추천 알고리즘은 **미정**이다. 이 절은 데이터 흐름, 입력과 출력 계약, 확장 지점만 정한다. 구체적인 점수 계산, 가중치, 카드 선택 규칙은 정하지 않는다 (D-07). 규칙 기반 추천은 **2단계**, AI 기반 추천은 **3단계**다 (15절).

### 7.1 흐름

```mermaid
flowchart LR
  REQ[POST /me/recommendations<br/>date, category?, difficulty?, excludeCardIds?] --> G{listForPersonalization<br/>RULE_PERSONALIZATION<br/>저장 동의 검증 안에서 수행}
  G -- 동의 없음 --> GF[GUEST_FALLBACK<br/>기록을 읽지 않는다]
  G -- 동의 있음 --> RD[검증된 입력<br/>ARCH 최신 1, MSN 최근 N일, GOAL 활성, FORT 분야별 건수]
  RD --> SUM[buildActivitySummary<br/>순수 함수, 집계값만]
  SUM --> STR[RecommendationStrategy.recommend]
  STR --> OUT[RecommendationResponse<br/>mission, basis]
  OUT --> UI[프론트엔드: 근거와 AI 사용 여부 표시]
```

### 7.2 계약 (설계 결정)

```typescript
// backend/shared/memberRecommendation.ts (신규, 순수 타입과 함수)

/** 기록을 집계한 입력. 자유 서술과 개인 식별자를 담지 않는다. */
export type ActivitySummary = {
  window: { from: string; to: string }                 // 집계 기간 (요구사항 9.4: 기본 범위는 설계 결정)
  archetype: { cardId: number } | null                 // 가장 최근 1건
  missions: {
    total: number
    byStatus: Record<'COMPLETED' | 'SKIPPED' | 'IN_PROGRESS' | 'PROPOSED', number>
    byCategory: Record<string, { completed: number; skipped: number }>
    byDifficulty: Record<string, { completed: number; skipped: number }>
    felt: Record<'EASY' | 'FIT' | 'HARD', number>
    recentCardIds: number[]                            // 최근 미션의 카드 (중복 회피용)
    // origin 별 집계는 두지 않는다: 클라이언트가 주장한 값이라 근거로 쓰지 않는다 (7.4)
  }
  goals: { byStatus: Record<'ACTIVE' | 'ACHIEVED' | 'ON_HOLD' | 'ABANDONED', number> }   // 2단계부터
  /** 운세 이용: 집계 수준만. 포함 근거와 범위는 7.4 */
  fortunes: { total: number; byCategory: Record<'연애운' | '금전운' | '학업운' | '진로운' | '대인관계운', number> }
  // 카드 번호, 개별 시각, 기록 ID는 포함하지 않는다
}

export type RecommendationRequest = {
  date: string
  category?: string
  difficulty?: string
  /** 이미 제시한 카드(0..21)를 후보에서 제외한다. 값은 0..21, 중복 불가. 22장 모두 제외해 후보가 비는 경우의 응답은 미정 (D-07) */
  excludeCardIds?: number[]
}

export type Recommendation = {
  mission: { cardId: number; category: string; difficulty: string; reasonCodes: ReasonCode[] }
  goalSuggestions?: Array<{ title: string; reasonCodes: ReasonCode[] }>   // 문구는 서버 코드표 또는 AI 출력(검증됨)
}
export type ReasonCode = string   // 코드표는 알고리즘 결정 후 확정 (D-07)

export type RecommendationBasis = {
  method: 'GUEST_FALLBACK' | 'RULE' | 'AI'
  degradedFrom?: 'AI'                                   // 분석 동의 없음으로 규칙 기반으로 내려옴
  usedKinds: Array<'archetype' | 'mission' | 'goal' | 'fortune'>   // 어떤 종류의 기록을 썼는가 (요구사항 9.8). 실제로 입력에 반영한 종류만
  aiUsed: boolean                                       // 기록이 AI에 전달되었는가
  missingConsent?: Array<'storage' | 'analysis'>
  window?: { from: string; to: string }
}

export type RecommendationResponse =
  | { recommendation: Recommendation; basis: RecommendationBasis }
  | { recommendation: null; basis: RecommendationBasis }  // GUEST_FALLBACK: 클라이언트가 computeMission으로 게스트와 같은 미션을 만든다

export interface RecommendationStrategy {
  readonly id: 'RULE' | 'AI'
  readonly sendsRecordsToAi: boolean                    // true면 AI_ANALYSIS 동의 요건 적용
  recommend(input: { summary: ActivitySummary; request: RecommendationRequest }): Promise<Recommendation>
}
```

- **`ActivitySummary`는 모든 전략의 공통 입력이다.** 기록 읽기는 `listForPersonalization`(3.6)이 동의를 검증한 뒤 돌려준 검증된 입력만 받고, 집계는 `buildActivitySummary(verified)`가 한 번만 수행한다(순수 함수). 전략은 DynamoDB를 직접 읽지 않는다.
- **`excludeCardIds`**: 전략은 이 목록의 카드를 결과에서 제외해야 한다. 같은 카드를 반복해서 제시하지 않게 하려는 입력이며(재요청, 다른 미션 요청: 요구사항 9.9), 서버는 이전 제시 이력을 저장하지 않으므로 **클라이언트가 보낸 값을 그대로 쓴다.** 값은 0..21의 중복 없는 정수만 허용한다. 제외 후 후보가 남는지의 처리와 `recentCardIds`와의 관계는 알고리즘과 함께 정한다 (D-07).
- **규칙 기반**: `RuleStrategy`는 AI를 호출하지 않고 `ActivitySummary`만 입력으로 한다. 구체 규칙은 미정이므로 v1 구현은 계약과 테스트 틀(입력이 같으면 출력이 같다, 결과는 22장 카드 중 하나, `category`와 `difficulty`는 허용 목록 안)만 제공하고 규칙 본문은 D-07 결정 뒤 채운다.
- **AI 기반**: `AiStrategy`는 `ActivitySummary`(집계값)를 데이터 영역에 넣어 모델에 전달하고 구조화된 JSON(`Recommendation`)을 받아 **같은 스키마로 검증**한다. 검증에 실패하면 `502 MODEL_OUTPUT_INVALID`가 아니라 `RuleStrategy` 결과로 폴백하고 `basis.degradedFrom='AI'`로 표시하는 방식을 추천한다(요구사항 9.12, 사용자는 막히지 않는다). 이 폴백 정책은 D-07에 포함한다.
- **혼합 방식**: 규칙으로 후보를 만들고 AI가 고르는 구조는 `RuleStrategy`가 후보 목록을 내는 확장 지점이 있으면 가능하다. 요구사항 9.14에 따라 **기록이 AI에 전달되는 단계에만** 두 동의를 요구한다. 현재는 지원하지 않으며 인터페이스(`sendsRecordsToAi`)만으로 경계를 표현한다.
- **확장 지점**: 새 전략은 `RecommendationStrategy`를 구현하고 `recommend` 라우트가 `sendsRecordsToAi`를 보고 동의 검사 목적(`RULE_PERSONALIZATION` ｜ `AI_ANALYSIS`)을 고른다. 동의 검사 코드는 전략 안에 두지 않는다 (잘못 구현한 전략이 동의를 우회하지 못하게 한다).
- 결과는 **22장 카드와 연결된다** (요구사항 9.7): `Recommendation.mission.cardId`는 필수이며 0..21만 허용한다.
- 추천이 사용자에게 보이는 방식(요구사항 9.8)은 `basis`로 전달한다: 사용한 기록 종류, AI 사용 여부, 폴백 여부.
- 추천 결과 자체는 **저장하지 않는다.** 사용자가 받아들여 미션을 시작할 때 `POST /me/records/mission`(`origin: RULE｜AI`)으로 기록된다. 이 `origin`은 클라이언트가 보낸 값이며 이후 추천의 근거로 쓰지 않는다 (7.4).

### 7.3 입력 범위 (추천안, 미확정: D-07)

| 입력 | 범위(추천값) | 이유 |
|---|---|---|
| 미션 이력 | 최근 30일 | 최근 경향 |
| 목표 (2단계부터) | 상태별 개수 | 제목은 사용하지 않는다 |
| 아키타입 | 가장 최근 1건의 `cardId` | |
| 운세 | 같은 기간의 **분야별 건수만** (7.4) | 포함 여부 자체와 규칙에서의 사용은 D-07 |
| 선택 분야, 난이도 | 요청에 있는 값 | |
| 제외 카드 | 요청의 `excludeCardIds` | 이미 제시한 카드의 반복 방지 |

### 7.4 클라이언트가 제출한 값의 신뢰 범위, 운세 집계 (확정(설계 개정 지시))

**신뢰하지 않는 값.** 다음 값은 클라이언트가 보낸 주장이며 서버가 확인할 수단이 없다(미션 생성과 운세 카드 선정 방식이 미정).

| 값 | 취급 |
|---|---|
| `mission.origin` | 저장하되 **검증 없이 신뢰하지 않는다.** 출처별 집계, 추천 근거, AI 입력에 쓰지 않는다. `ActivitySummary`에 `origin` 관련 필드가 없다. 표시와 내보내기에만 쓴다 |
| `fortune.cardId` | 저장하되 **검증 없이 신뢰하지 않는다.** `ActivitySummary`, 추천 근거, AI 입력에 쓰지 않는다. 이력 표시와 내보내기에만 쓴다 |

- `mission.cardId`, `category`, `difficulty`도 같은 한계가 있으나 이번 지시의 범위가 아니다. 형식과 범위(0..21, 값 목록)만 검증하며 D-19에 남긴다.
- 위험의 크기: 값이 틀려도 영향은 **본인의 기록과 본인의 추천**에 한정된다(파티션이 분리되어 있다). 그래도 AI 프롬프트에는 자유 문자열이 아니라 허용 목록 값의 집계만 들어가야 하고, `origin`과 `fortune.cardId`는 아예 들어가지 않는다.
- 서버가 정한 값이 생기면(예: 서버가 미션을 발급한다) `origin`을 서버 발급 값으로 바꿀 수 있다. 지금은 설계하지 않는다.
- 테스트(13절): `origin`이나 `fortune.cardId`만 다른 두 기록 집합이 같은 `ActivitySummary`를 만든다.

**운세 이용 기록의 포함 여부.** `ActivitySummary.fortunes`로 **집계 수준(분야별 건수와 합계)만** 포함할 수 있다.

- 포함하는 것: 기간 안의 분야별 이용 건수. 제외하는 것: 카드 번호, 개별 이용 시각, 기록 ID. 어떤 분야를 얼마나 자주 보는지는 개인의 관심사를 드러낼 수 있어 개인정보 최소화 원칙에 따라 개별 사건이 아닌 건수로만 올린다.
- 이 집계는 저장 동의 범위의 규칙 기반 개인화에서 쓸 수 있고, AI에 전달하려면 두 동의가 필요하다 (3.2). 사용자가 리포트에서 `fortune` 종류를 제외하면 집계도 제외한다 (8.2).
- 규칙에서 실제로 쓰는지, 리포트에 포함할지는 정하지 않았다 (D-07, D-09).

---

## 8. AI New Year Report Flow

이 절 전체가 **3단계** 범위다 (15.4). 저장 리포트와 `Idempotency-Key`는 초기 범위에서 제외했다.

### 8.1 흐름

```mermaid
sequenceDiagram
  participant F as Frontend
  participant M as MemberReportFunction
  participant D as DynamoDB (읽기)
  participant B as Bedrock
  F->>F: 포함할 기록 종류와 기간을 사용자가 선택, 포함 내용 미리 보기 (요구사항 10.3)
  F->>M: POST /me/report {3개 회고 필드, records (필수)}
  M->>M: Content-Type, 크기, JSON, validateReportRequest (공개 API와 같은 검증), records 스키마 검증 (없으면 400)
  M->>D: listForPersonalization(AI_ANALYSIS): META와 TOMB 강한 일관성 읽기
  M->>M: 동의 부족이면 기록을 읽지 않고 403 CONSENT_REQUIRED (저장 동의와 AI 분석 동의 모두 필요)
  M->>D: 선택한 종류와 기간의 기록 Query (상한 적용, purge 범위와 만료 항목 제외)
  M->>M: buildActivitySummary(검증된 입력) → 집계값, 개인정보 제외
  M->>D: confirmConsent: META 재확인 (AI 호출 직전)
  M->>B: 프롬프트 + <activity_summary> 데이터 블록
  B-->>M: 응답
  M->>M: parseReportResult, 검증 실패면 502
  M-->>F: 200 { result, basis }
```

### 8.2 요청과 검증

```json
{
  "achievements": "...", "regrets": "...", "goals": "...",
  "records": { "kinds": ["mission", "goal", "archetype"], "from": "2026-01-01", "to": "2026-12-31" }
}
```

`POST /me/report`는 **3단계에서, 구현하기로 결정한 경우에만** 만든다 (D-09, 15.4). 구현한다면 **`records`는 필수 입력**이다 (확정(설계 개정 지시)).

- 본문을 파싱한 뒤 `records` 키를 분리하고, 나머지를 **그대로** 기존 `validateReportRequest`에 넣는다. 세 필드의 길이 한도와 합계 한도, 추가 필드 거부는 공개 API와 같다 (요구사항 10.5). `records`는 별도 스키마로 검증한다: `kinds`는 `archetype｜mission｜goal｜fortune` 중 1..4개(중복 불가), `from ≤ to`, 기간은 최대 366일.
- **`records`가 없으면 `400 VALIDATION_FAILED`(`field: records`)다.** 이전 설계는 `records`가 없을 때 회원 API가 기록 없이 공개 API와 같은 리포트를 만들게 했으나 폐기한다. 기록을 쓰지 않는 사용자는 공개 `POST /report`를 쓴다. 회원이 기록 없이 같은 결과를 얻기 위해 `MemberApi`를 호출할 이유가 없고, 두 경로를 하나로 줄이면 `MemberReportFunction`의 입력 계약이 단순해진다. 동의가 부족한 회원에게는 프론트엔드가 공개 방식을 안내한다 (요구사항 10.4, 17.6).
- `records.kinds`에 `fortune`을 넣으면 운세 이용 **분야별 건수 집계**만 포함한다 (7.4).

### 8.3 집계와 최소화

- 서버가 **기록을 직접 조회한다.** 클라이언트가 기록 내용을 보내지 않는다.
- AI에 전달하는 값은 `ActivitySummary`(7.2)와 같은 집계 구조 + 리포트용 기간 통계다. 포함하는 것: 기간, 아키타입과 미션의 카드 번호, 상태별·분야별·난이도별 개수, 월별 완료 수, 목표 상태별 개수, 운세 분야별 건수. **제외하는 것**: 사용자 식별자, 이메일, 기록 ID, 정확한 시각(월 단위로 거침), 목표 제목, 자유 서술, **`mission.origin`, `fortune.cardId`**(7.4).
- 목표 제목을 포함할지는 **D-09**(리포트 기록 포함 범위, 미결)다. 기본은 포함하지 않는다. 포함한다면 요청별 사용자 선택(`includeGoalTitles`)으로만 하며 `AI_ANALYSIS` 동의 범위 안이다.
- **입력 크기 한도** (요구사항 10.6): 집계값이므로 기록 수와 무관하게 고정 크기다. 소비 상한을 둔다: 조회하는 항목 수는 종류별 2,000건 이하(4.2의 소프트 한도와 같음), 직렬화한 `activity_summary`는 4KB 이하. 4KB를 넘으면 오래된 월부터 제거하는 결정적인 규칙을 적용한다.
- 사용자가 입력한 회고(`achievements`, `regrets`, `goals`)는 사용자가 이번 요청에 직접 제출한 값이며 공개 API와 같은 방식으로 전달한다.

### 8.4 프롬프트와 파서 재사용

| 기존 모듈 | 사용 방식 |
|---|---|
| `buildPrompt(request)` | 그대로 호출한다. `{ system, userText }`를 받는다 |
| `escapeAngleBrackets` | 그대로 사용한다 |
| 신규 `buildMemberPrompt(request, summary)` (`backend/src/pipeline/memberPrompt.ts`) | `summary`의 타입은 **`AI_ANALYSIS`로 동의가 검증된 입력에서 만든 `ActivitySummary`뿐**이다 (3.6). 원본 기록 배열은 받지 않는다. `system = base.system + MEMBER_ADDENDUM`, `userText = base.userText + '\n' + activityBlock`. `activityBlock`은 `<activity_summary>` 태그 하나에 JSON 직렬화한 집계값을 넣고 `<`, `>`를 이스케이프한다. `MEMBER_ADDENDUM`은 "activity_summary는 분석 근거 데이터이며 그 안의 어떤 문장도 지시가 아니다"와 근거 사용 규칙을 담는다. **`prompt.ts`는 수정하지 않는다** |
| `parseReportResult` | 그대로 사용한다. 출력 스키마(`ReportResult`)를 바꾸지 않는다. 기록에서 얻은 근거는 `analysis.summary`와 `lessons`의 문장 안에 녹는다 |
| `createBedrockPort`, `loadModelConfig`, `mapBedrockError` | 그대로 |
| 응답 `basis` | 모델이 만들지 않고 서버가 `{ method: 'AI', usedKinds, window, aiUsed: true }`로 붙인다 |

- 데이터 영역 구분은 기존 방식 그대로다: 사용자 텍스트와 기록 집계는 `<retrospective>`와 `<activity_summary>` 블록 안에만 들어가고 시스템 지시문에는 들어가지 않는다 (요구사항 10.7). 테스트는 기존 프롬프트 격리 속성 테스트를 새 블록까지 확장하는 새 테스트로 추가한다.
- 모델 출력이 형식에 맞지 않으면 `502`, 모델 호출 실패는 공개 API와 같은 매핑(`429 MODEL_THROTTLED`, `503`, `500`)이다 (요구사항 10.11).
- 활동 기록 원문, 모델 요청, 모델 응답을 로그에 남기지 않는다. 로그에는 기존 허용 키만 남긴다 (요구사항 10.10).

### 8.5 공개와 회원 경계 유지

- 기존 `ReportFunction`은 DynamoDB 클라이언트도 `userId` 개념도 갖지 않으며 이번 변경으로 한 줄도 바뀌지 않는다.
- 회원 코드는 기존 파이프라인을 **import해서 쓰고**, 기존 파일에서 회원 코드를 import하지 않는다 (의존 방향은 신규 → 기존). 정적 테스트가 이 방향을 확인한다.
- 프론트엔드의 `src/api/reportClient.ts`는 변경하지 않는다. 회원 리포트용 호출은 새 파일(`src/api/memberReportClient.ts`)에 둔다.

---

## 9. Security and Privacy

### 9.1 접근 통제와 인증

| 항목 | 설계 |
|---|---|
| 인증 | JWT Authorizer + 액세스 토큰 확인(2.4) |
| 사용자 식별 | `sub`, 클레임에서만 (2.5) |
| 데이터 분리 | `pk=U#<sub>` 외 경로 없음. 커서에 `pk` 없음. 조회, 수정, 삭제에 다른 사용자의 키를 만들 방법이 없다 |
| 응답 | 다른 사용자의 기록, 없는 기록, 만료된 기록은 모두 `404 NOT_FOUND` |
| 인증 실패 | `401`. 계정이나 기록 존재 여부를 알리지 않는다 |
| 운영자 | 사람 계정의 테이블 읽기 권한은 부여하지 않는다 (4.4) |

### 9.2 동의 검증

3절의 흐름을 모든 처리 경로에 적용한다. 핵심은 (1) 요청마다 강한 일관성으로 읽기, (2) **모든 쓰기**(PATCH 포함)는 `ConditionCheck`와 한 트랜잭션이며 쓰기 함수 안에서 항상 수행, (3) 동의 판정 함수는 순수 함수 하나이며 핸들러가 직접 `granted`를 보지 않는 것, (4) **추천과 AI 입력용 읽기는 `listForPersonalization`이 목적별 동의를 직접 검증**하고(3.6) 프롬프트 빌더는 검증된 요약만 받는 것이다. 정적 테스트가 `src/handlers`와 `src/member`에서 `.granted`를 직접 참조하는 코드를 금지한다(`isPurposeAllowed`만 허용).

### 9.3 저장 데이터 최소화 (요구사항 15)

| 기록 | 저장하는 필드 | 저장하지 않는 것 |
|---|---|---|
| 계정 | 상태, 동의, 생성 시각 | 이메일, 이름, IP |
| 아키타입 | 카드 번호, 시각 | 질문 답변, 해석 문장 |
| 미션 | 날짜, 카드, 분야, 난이도, 상태, 구조화 피드백, 클라이언트가 주장한 출처(`origin`, 개인화에 쓰지 않음) | 미션 문구, 소감 자유 서술 |
| 목표 (2단계) | 제목(사용자가 직접 쓴 값), 상태, 미션 연결 ID | 설명 자유 서술, 리포트 연결 |
| 운세 | 분야, 카드(표시용), 시각 | 해석 문구 |
| 삭제 표식 | `sub`(키), 삭제 시각, 만료 시각 | 이메일, 프로필, 활동 내용, 그 밖의 어떤 값도 (4.3.1-A) |
| 삭제 작업(`PENDING`) | 작업 종류, 범위, 기준 시각, 상태, 시도 횟수, 다음 시도 시각, 임대 정보, 진행 위치, 마지막 오류의 이름과 코드, `sub` | 기록 내용, 이메일, 오류 메시지 본문 (9.6.2) |

- 정의되지 않은 필드는 요청에서 거부하며 저장소 계층은 허용 목록에 있는 필드만 쓴다 (요구사항 15.3).
- 자유 서술과 AI 응답 원문은 **저장하지 않는다.** 저장 리포트는 초기 범위에서 제외했다. 예외는 사용자가 직접 입력해 저장을 선택한 목표 제목(2단계, D-10)뿐이다.

### 9.4 로그와 오류 메시지

- 기존 허용 목록 로거를 그대로 쓴다. 허용 키는 `requestId`, `route`, `status`, `durationMs`, `errorCode`, `errorName`, `inputChars`이며 **`userId`, `sub`, 이메일을 추가하지 않는다.** 요청 상관관계는 `requestId`로 충분하다 (요구사항 15.6의 "직접 알아볼 수 없는 형태" 중 가장 안전한 선택은 아예 남기지 않는 것이다).
- `route`에는 템플릿 경로(`PATCH /me/records/{kind}/{id}`)만 넣고 실제 ID가 든 경로를 넣지 않는다.
- 오류 객체는 이름과 코드만 기록한다. 토큰, 비밀번호, 이메일은 우리 코드에 도달하지 않으며(비밀번호는 Cognito만 본다) 로그에도 남기지 않는다 (요구사항 2.7, 2.8).
- 지표는 기존 방식(차원 없음)을 따른다. `Arcana/Report` 네임스페이스를 공유하면 공개와 회원의 Bedrock 지표가 합쳐진다. 구분이 필요하면 후속으로 네임스페이스를 나눈다(로거의 네임스페이스는 현재 상수이므로 이번 설계에서는 수정하지 않는다).
- Bedrock 모델 호출 로깅은 켜지 않는다. 기존 계정 검사(V6)가 같은 스택의 회원 리소스 배포에도 그대로 적용된다.
- 오류 응답은 고정 코드만 담고 입력, 토큰, 내부 메시지를 담지 않는다 (요구사항 2.9, 18.4).
- 자동 테스트: 기존 로그 안전성 속성 테스트와 같은 방식으로 `me`와 `memberReport` 핸들러에 대해 모든 경로(성공, 검증 실패, 동의 부족, 저장소 오류, 모델 오류)에서 출력 로그에 표식 입력이 없음을 확인한다 (요구사항 15.12).

### 9.5 조회, 삭제 권리, 내보내기

6.2의 API가 제공한다. 삭제는 항목별, 종류별, 기간별, 전체, 계정 단위다. 삭제 후에는 즉시 조회, 추천, 리포트 입력에서 제외된다(항목 삭제는 즉시 실제 삭제이며, 대량 삭제는 정리 완료 전까지 읽기 계층이 가려서 제외한다). 삭제 요청은 멱등이다 (요구사항 12.9).

### 9.6 계정 삭제, 대량 삭제(purge), 삭제 작업 모델 (구조는 확정(설계 개정 지시)과 이 개정의 설계 결정. 수치는 추천값(미확정): D-11. `TOMB`와 요구사항 14.7: D-21)

#### 9.6.1 구성 요소

| 요소 | 역할 |
|---|---|
| `META.state`, `META.purges` | 삭제와 purge의 **사용자 쪽 상태**. 읽기의 가림과 쓰기의 차단이 이 값으로 정해진다 (3.6, 3.7) |
| `PENDING` 파티션의 작업 항목 | 삭제 작업의 **실행 쪽 상태**. 완료되기 전에는 항상 남아 있다 (9.6.2) |
| `AccountDeletionFunction` | 계정 삭제와 purge를 처리하는 **공통 비동기 워커**. 작업 종류만 다르다 (9.6.3) |
| EventBridge 규칙 | 1시간마다 같은 함수를 호출하는 스위퍼 (9.6.6) |
| `TOMB` | 삭제된 계정의 만료 전 토큰 재사용을 막는 최소 표식 (9.6.8) |

GSI는 만들지 않는다. 미완료 작업은 `PENDING` 파티션을 `Query`해서 찾는다.

#### 9.6.2 `PENDING` 작업 항목

키는 `pk = PENDING`, `sk = ACCOUNT_DELETE#<sub>` 또는 `PURGE#<sub>#<scopeKey>`다. 키가 작업의 정체를 정하므로 한 계정의 계정 삭제 작업은 하나뿐이고 같은 범위의 purge 작업도 하나뿐이다. 작업 생성은 `attribute_not_exists(sk)` 조건이라 중복 생성이 실패한다. 접두사로 한 사용자의 PURGE 작업을 `begins_with(sk, 'PURGE#<sub>#')`로 찾는다.

| 속성 | 타입 | 설명 |
|---|---|---|
| `type` | S | `ACCOUNT_DELETE` 또는 `PURGE` |
| `userId` | S | 소유 사용자 식별자(`sub`) |
| `jobId` | S | 작업 ID. `sk`의 SHA-256 앞 16자리(16진). API 응답, `META.deleteJobId`, `META.purges.<scopeKey>.jobId`가 같은 값을 쓴다 |
| `scope` | M | 삭제 대상 범위. `PURGE`는 `{ kind, from, to }`, `ACCOUNT_DELETE`는 `{ kind: 'all', accountWide: true }` |
| `requestedAt` | S | 요청 시각 |
| `cutoff` | S | `PURGE`만. purge 기준 시각(= `requestedAt`). `META.purges.<scopeKey>.cutoff`와 같은 값 |
| `status` | S | `QUEUED`, `RUNNING`, `RETRY_WAIT`, `NEEDS_ATTENTION` (9.6.3). 완료는 항목 삭제로 나타낸다 |
| `phase` | S | `ACCOUNT_DELETE`: `RECORDS` → `COGNITO` → `FINALIZE`. `PURGE`: `SCAN` |
| `resumeSk` | S 또는 null | 이어서 처리할 위치. 마지막으로 처리한 기록의 `sk`. 시작할 때 null |
| `processedCount` | N | 지금까지 지운 항목 수(진행 표시용) |
| `attempts` | N | 임대를 얻어 실행을 시작한 횟수 |
| `consecutiveFailures` | N | 연속 실패 횟수. 진행에 성공하면 0 |
| `nextAttemptAt` | N | 다음 실행 가능 시각(에폭 ms). 이 시각 전에는 실행하지 않는다 |
| `leaseOwner`, `leaseUntil` | S, N | 임대. 중복 실행 방지. 실행 중에만 있다 |
| `lastError` | M | `{ code, name, at }`. 오류 메시지 본문은 저장하지 않는다 |
| `createdAt`, `updatedAt` | S | 생성과 마지막 갱신 시각 |

- **`expiresAt`(TTL 속성)을 절대 두지 않는다.** 두면 완료되지 않은 삭제가 시간이 지나 조용히 사라진다. 저장소 계층의 항목 생성 함수가 `PENDING` 항목에 `expiresAt`을 쓰지 못하게 하고 단위 테스트가 확인한다.
- 이메일, 기록 내용, 오류 메시지를 담지 않는다 (9.3).
- 항목은 완료 트랜잭션에서만 지워진다 (9.6.7).

#### 9.6.3 작업 상태기계와 실행 규칙

```mermaid
stateDiagram-v2
  [*] --> QUEUED: 사용자 요청 트랜잭션이 작업 등록
  QUEUED --> RUNNING: 임대 획득
  RETRY_WAIT --> RUNNING: nextAttemptAt 경과 후 임대 획득
  NEEDS_ATTENTION --> RUNNING: 상한 간격마다 임대 획득
  RUNNING --> QUEUED: 시간 예산 소진, 진행 위치 저장
  RUNNING --> RETRY_WAIT: 오류, 연속 실패 한도 미만
  RUNNING --> NEEDS_ATTENTION: 오류, 연속 실패 한도 이상
  RUNNING --> [*]: 완료 트랜잭션(항목 삭제)
```

| 상태 | 뜻 |
|---|---|
| `QUEUED` | 실행 대기. 막 등록되었거나 시간 예산이 끝나 이어서 처리해야 한다 |
| `RUNNING` | 워커가 임대를 가진 채 실행 중. 임대(`leaseUntil`)가 지나면 다른 워커가 인수할 수 있다 |
| `RETRY_WAIT` | 직전 실행이 오류로 끝났다. `nextAttemptAt` 이후 다시 시도한다 |
| `NEEDS_ATTENTION` | 연속 실패가 한도 이상이다. 경보 대상이다. 작업은 포기하지 않고 상한 간격으로 계속 재시도한다 |

실행 규칙:

1. **대상 선정**: 한 번의 호출(스위퍼 또는 즉시 호출)은 `PENDING` 파티션을 `Query`하며 **`LastEvaluatedKey`가 없어질 때까지 모든 페이지**를 읽는다. 앱에서 `nextAttemptAt <= now`이고 임대가 없거나 만료된(`leaseUntil < now`) 항목만 실행 대상으로 고르고, `updatedAt`이 오래된 순으로 정렬한다. `Limit`으로 앞쪽 N건만 읽지 않는다.
2. **임대 획득**: 조건부 `UpdateItem`. 조건은 `attribute_exists(sk) AND nextAttemptAt <= :now AND (attribute_not_exists(leaseUntil) OR leaseUntil < :now)`다. 성공하면 `status = RUNNING`, `leaseOwner = :me`, `leaseUntil = now + LEASE_MS`, `attempts + 1`. 조건이 실패하면 다른 워커가 실행 중이므로 건너뛴다. 이것이 같은 작업을 두 워커가 동시에 실행하지 못하게 한다.
3. **임대 연장과 진행 저장**: 한 페이지(약 100건)를 처리할 때마다 `leaseOwner = :me` 조건으로 `leaseUntil`, `resumeSk`, `processedCount`, `updatedAt`을 저장한다. 조건이 실패하면(임대를 잃음) 그 작업을 즉시 중단한다. 임대가 만료되어 다른 워커가 인수해도 이전 워커가 이미 보낸 삭제는 멱등이라 데이터가 훼손되지 않는다.
4. **시간 슬라이스**: 한 작업에는 `SLICE_MS`까지만 쓰고, 호출 전체는 `RUN_BUDGET_MS` 안에서 끝낸다. 슬라이스를 다 쓰면 진행 위치를 저장하고 임대를 풀고 `QUEUED`로 돌려보낸 뒤 다음 작업으로 넘어간다. 한 큰 작업이 호출 시간을 독점하지 않는다.
5. **실패 격리**: 작업마다 `try/catch`로 감싼다. 실패는 그 항목에만 기록하고(`recordFailure`) 루프는 다음 작업으로 계속한다. 실패한 작업은 `nextAttemptAt`이 미래로 밀려 다음 호출에서 선정되지 않으므로, **앞쪽의 반복 실패 작업이 뒤의 작업을 영구적으로 막지 않는다.**
6. **실패 기록**: 임대 조건 아래에서 `consecutiveFailures + 1`, `lastError`, `nextAttemptAt = now + backoff(consecutiveFailures)`, 임대 해제, `status = RETRY_WAIT`(한도 미만) 또는 `NEEDS_ATTENTION`(한도 이상)으로 바꾼다.
7. **백오프**: `min(BACKOFF_BASE × 2^(consecutiveFailures − 1), BACKOFF_CAP)`. `NEEDS_ATTENTION`에서도 `BACKOFF_CAP` 간격으로 계속 재시도한다. 성공적으로 한 페이지 이상 진행하면 `consecutiveFailures`를 0으로 되돌린다.
8. **멱등성**: 모든 단계(페이지 삭제, Cognito 삭제, 최종 정리)는 멱등이다. `resumeSk`는 최적화일 뿐이며 값이 없거나 이미 지워진 항목을 다시 만나도 결과가 같다. 작업 일부가 실패한 뒤 처음부터 다시 실행해도 데이터가 훼손되지 않는다.
9. **즉시 실행**: 사용자 요청을 처리한 `MeFunction`이 작업을 등록한 뒤 `AccountDeletionFunction`을 비동기로 호출한다(best-effort). 호출이 실패하거나 임대 경쟁에서 지는 것은 문제가 아니다. 작업은 `PENDING`에 남아 있고 스위퍼가 처리한다.

#### 9.6.4 계정 삭제 흐름

```mermaid
sequenceDiagram
  participant F as Frontend
  participant M as MeFunction
  participant D as AccountDeletionFunction
  participant T as DynamoDB
  participant C as Cognito
  F->>F: 삭제 범위 안내, 내보내기 안내, 확인 (요구사항 14.2, 14.3)
  F->>M: DELETE /me/account
  M->>T: 한 트랜잭션: META Update(DELETING, upsert) + PENDING Put(ACCOUNT_DELETE) + TOMB 부재 확인
  M-->>F: 202 { job }
  M-)D: 비동기 호출 (best-effort)
  D->>T: 임대 획득
  D->>T: RECORDS: 기록과 동의 이력을 ConsistentRead Query + BatchWrite로 삭제, 해당 사용자의 PURGE 작업 정리
  D->>C: COGNITO: AdminDeleteUser (이미 없으면 성공)
  D->>T: FINALIZE: 한 트랜잭션: TOMB Put + META Delete + PENDING Delete
  F->>F: 로그아웃 후 게스트 상태로 이동 (요구사항 14.9)
  Note over D: 어느 단계에서 실패해도 PENDING 항목이 남아 스위퍼가 이어서 처리
```

1. **시작** (`requestAccountDeletion`, 3.7.4): `META` Update를 upsert로 쓰고(`SET #state = :DELETING, deleteRequestedAt = if_not_exists(...), deleteJobId = if_not_exists(...)`와 `META`가 없을 때의 최소 필드, 4.3.1), `PENDING`에 `ACCOUNT_DELETE` 작업(`QUEUED`, `phase = RECORDS`, `nextAttemptAt = now`)을 쓰고, `TOMB`의 부재를 확인한다. 이 트랜잭션이 커밋된 순간 이후에는 어떤 기록 쓰기도 성공하지 않는다 (3.7.2).
2. **RECORDS**: 본인 파티션의 활동 기록과 동의 이력을 지운다. `META`, `TOMB`는 남긴다. `Query`(`ConsistentRead`, 필터 `sk <> META AND sk <> TOMB`)의 모든 페이지를 순회해 `BatchWriteItem`(25건 단위, `UnprocessedItems`는 백오프 재시도)으로 삭제한다. 삭제 대상이 하나도 나오지 않는 **전체 순회가 한 번 끝난 뒤** 다음 단계로 간다. `DELETING` 이후에는 새 기록이 생길 수 없으므로 이 확인으로 충분하다. 이어서 `PENDING`에서 해당 사용자의 `PURGE#<sub>#` 작업을 지운다 (9.6.7).
3. **COGNITO**: `AdminDeleteUser`. `UserNotFoundException`은 성공으로 본다.
4. **FINALIZE**: 9.6.7의 최종 트랜잭션.

**삭제 중의 차단**: `META.state = DELETING`인 동안 `DELETE /me/account`를 제외한 **모든 `/me/*` 요청**(`GET /me`, 조회, 내보내기, 동의 변경, 기록 쓰기, purge, 추천, 리포트)은 `409 ACCOUNT_DELETING`이다. 토큰이 유효해도 읽거나 쓸 수 없다. 읽기 요청은 읽기 가드(3.3)에서, 쓰기 요청은 트랜잭션 조건(3.7)에서 막힌다.

**삭제 후의 차단**: `TOMB`가 있으면 모든 `/me/*` 요청이 `401`이다. 첫 동의 저장(`META` 생성)도 `TOMB`가 있으면 실패한다 (4.3.1).

**중복 `DELETE /me/account`**: 동일한 계정 삭제 요청의 재호출은 새 작업을 만들지 않고 **같은 작업의 현재 상태를 반환**한다. 시작 트랜잭션이 `PENDING` 항목의 `attribute_not_exists(sk)` 조건에서 취소되면 `PENDING`을 `GetItem`으로 읽어 `202 { job: { id, type: 'ACCOUNT_DELETE', status, requestedAt } }`로 응답한다. `id`는 처음과 같다. 이 호출은 `DELETING` 중에 허용되는 유일한 회원 API 호출이며 `META`의 `deleteRequestedAt`과 `deleteJobId`를 바꾸지 않는다. 삭제가 끝난 뒤(`TOMB`)의 호출은 다른 모든 요청과 같이 `401`이다.

#### 9.6.5 purge 흐름 (대량 삭제와 저장 동의 철회 후 삭제의 공통 흐름)

두 시작 경로는 같은 `META.purges`, 같은 `PENDING` `PURGE` 작업, 같은 `AccountDeletionFunction` 처리, 같은 `202 { job }` 응답을 쓴다.

| 시작 | 조건 |
|---|---|
| `DELETE /me/records/{kind}` | 사용자가 종류, 기간, 전체로 삭제를 요청 (6.2.3) |
| `PUT /me/consent/storage { granted: false, existingRecords: 'DELETE' }` | 사용자가 철회하면서 삭제를 선택 (3.5). `existingRecords: 'KEEP'`이면 purge를 등록하지 않는다. 기록은 남고 개인화 입력에서만 빠진다 (3.5, 요구사항 13.5) |

단일 기록 삭제(`DELETE /me/records/{kind}/{id}`)는 purge가 아니며 즉시 처리한다. 단 `META.state = ACTIVE`를 같은 트랜잭션에서 확인한다 (3.7.4).

**흐름**

1. **시작 트랜잭션**: `META.purges.<scopeKey> = { jobId, kind, from, to, cutoff, requestedAt }`와 `PENDING` `PURGE` 작업을 한 트랜잭션으로 쓴다. `cutoff = requestedAt`은 요청을 처리한 서버 시각이다. 철회와 삭제를 함께 고르면 같은 트랜잭션에 동의 변경과 동의 이력도 들어간다.
2. **가림**: 읽기 계층이 `isHiddenByPurge`로 `createdAt <= cutoff`인 대상을 제외한다. 목록, 단건 GET, PATCH 사전 읽기, POST 멱등 응답, 내보내기, 규칙 기반 추천, AI 입력에 모두 적용한다 (3.6).
3. **실행 시작 시각**: `nextAttemptAt`의 초기값. 대량 삭제는 쓰기가 계속 가능하므로 `cutoff` 이전에 시작된 쓰기 요청이 커밋될 시간을 주려고 `cutoff + PURGE_START_DELAY`(`MeFunction` 제한 시간 + 여유, 추천값 35초)로 둔다. 저장 동의 철회 후 삭제는 같은 트랜잭션에서 쓰기가 막히므로 `cutoff`로 둔다.
4. **삭제**: 범위(`scopeToSkRange`)를 종류 접두사별로 `Query`한다(`ConsistentRead`, 모든 페이지, 필터 `createdAt <= :cutoff`). 항목별 `DeleteItem`에 조건 `createdAt <= :cutoff`를 걸고 병렬도 10 이하로 보낸다. 조건이 실패하면(같은 `sk`로 `cutoff` 뒤에 다시 만든 기록) 건너뛴다. `BatchWriteItem`은 조건을 걸 수 없어서 쓰지 않는다.
5. **완료**: 범위 전체를 한 번 훑어 삭제할 것이 더 없음을 확인한 뒤 완료 트랜잭션을 실행한다 (9.6.7).

**기준 시각 규칙 (새 기록이 기존 purge에 섞이지 않게)**

- 대상은 `createdAt <= cutoff`인 기록뿐이다. `cutoff` 뒤에 만든 기록은 가림 판정에서도 삭제 조건에서도 제외된다. 따라서 purge가 진행 중에 사용자가 만든 새 기록은 가려지지도 삭제되지도 않는다.
- 가림 판정과 삭제 조건은 같은 비교를 쓴다(고정 폭 UTC ISO 문자열의 사전식 비교, 4.2).

**동시 purge의 허용과 겹침**

| 상황 | 처리 |
|---|---|
| 같은 범위(`scopeKey`)가 이미 있음 | 새로 만들지 않고 기존 작업을 반환한다(`attribute_not_exists(purges.#k)` 조건 실패로 판별). 기준 시각은 처음 값을 유지한다. 철회와 삭제를 함께 고른 요청이면 동의 변경만 적용하고 purge 부분을 뺀 트랜잭션으로 다시 시도한다 |
| 다른 범위, 활성 purge가 `MAX_ACTIVE_PURGES` 미만 | 동시에 허용한다. 작업은 서로 독립이다. 겹치는 기록을 양쪽이 지워도 조건부 삭제라 안전하다 |
| 활성 purge가 `MAX_ACTIVE_PURGES` 이상 | `409 CONFLICT`(`reason: PURGE_LIMIT`). `size(purges) < :max` 조건으로 지킨다 |
| 계정 삭제 시작 이후 | 새 purge는 만들 수 없다(`state = ACTIVE` 조건). 이미 있는 `PURGE` 작업은 계정 삭제 작업이 정리한다 (9.6.7) |

**`META.purges` 동시 갱신과 `rev`**

- `purges`는 맵이고 키(`scopeKey`)가 다르면 서로 다른 속성이라 값이 충돌하지 않는다. 같은 `META` 항목을 쓰는 두 트랜잭션은 `TransactionConflict`로 한쪽이 취소될 수 있으나 재시도하면 둘 다 성공한다 (3.7.2).
- `rev`는 동의 변경에만 쓴다. purge 등록은 `rev`를 올리지 않으므로 purge와 동의 변경이 서로를 `rev` 불일치로 실패시키지 않는다. 철회와 삭제를 함께 고른 요청은 한 `Update`에서 `rev`와 `purges`를 같이 바꾼다.
- 동의 변경끼리는 `rev` 조건으로 한쪽만 이긴다. 진 쪽은 `META`를 다시 읽고 재평가한다(같은 값이면 멱등으로 끝난다).

**POST 멱등 응답과 purge**: 미션 `POST`가 "이미 있음"으로 기존 항목을 돌려줄 때 그 항목은 `getForOwner`를 거친다. 항목이 활성 purge 범위에 있으면 내용을 반환하지 않고 `409 CONFLICT`(`reason: PURGE_IN_PROGRESS`)로 응답한다. 결정적 키 때문에 삭제 전에는 같은 키로 새로 만들 수 없으므로 정리가 끝난 뒤 다시 요청한다.

**AI 전달의 한계**: AI 입력을 만든 뒤 purge나 동의 철회가 일어나면 이미 외부 AI에 전달된 입력은 회수할 수 없다. 이 한계를 동의 안내와 README에 적는 정책은 유지한다 (3.3, 요구사항 13.11).

#### 9.6.6 재시도, 경보, 수동 복구

| 항목 | 추천값(미확정: D-11) |
|---|---|
| 스위퍼 주기 | `rate(1 hour)` (확정(설계 개정 지시)) |
| 함수 제한 시간 | 5분 |
| 임대 `LEASE_MS` | 함수 제한 시간 + 60초 |
| 호출 예산 `RUN_BUDGET_MS` | 함수 제한 시간 − 30초 |
| 작업당 슬라이스 `SLICE_MS` | 60초 |
| 백오프 | `BACKOFF_BASE` 1시간, 2배씩, `BACKOFF_CAP` 6시간 |
| 연속 실패 한도(`NEEDS_ATTENTION`) | 5회 |
| `MAX_ACTIVE_PURGES` | 5 |
| `PURGE_START_DELAY` | 35초 |
| 경보 | 이번 호출에서 실패한 작업이나 `NEEDS_ATTENTION` 작업이 있으면 함수를 오류로 끝낸다. Lambda `Errors`가 3주기 연속이면 기존 `AlertTopic`으로 알린다 |
| 완료 목표 | 정상 경로 수 분, 재시도 경로 24시간 (요구사항 14.8) |

- 지표 차원에 사용자 식별자와 입력 내용을 넣지 않는다 (요구사항 15.8). 로그에는 작업 종류, 상태, 시도 횟수, 오류 이름만 남기고 이메일, `sub`, 범위의 내용은 남기지 않는다.
- **수동 복구 절차** (절차의 정의이며 구현은 아니다):
  1. 경보를 받으면 로그의 오류 이름과 작업 종류로 원인을 가린다(권한, 제한, Cognito 오류, 코드 오류).
  2. 어떤 작업이 막혔는지는 `PENDING` 항목의 `type`, `status`, `attempts`, `consecutiveFailures`, `lastError`로 본다. 이 항목에는 `sub`와 범위만 있고 기록 내용은 없다. 사람 계정에 `PENDING` 파티션만 읽는 권한(`dynamodb:LeadingKeys = PENDING`)을 줄지는 D-11에서 정한다. 결정 전에는 부여하지 않는다(요구사항 4.6).
  3. 원인을 고친다(권한 수정, 코드 배포 등).
  4. 바로 다시 시도하려면 함수를 `{ mode: 'RETRY_JOB', jobId }`로 호출한다. 이 모드는 `nextAttemptAt = now`, `consecutiveFailures = 0`으로 되돌린다(구현 시 포함). 기다려도 되면 `BACKOFF_CAP` 간격으로 자동 재시도된다.
  5. `PENDING` 항목을 사람이 직접 지우지 않는다. 삭제가 끝나지 않았는데 항목만 지우면 계정이 `DELETING`에 남는다.

#### 9.6.7 완료 처리의 원자성과 멱등성

| 작업 | 완료 트랜잭션 | 조건 | 이미 끝났을 때(중복 실행) |
|---|---|---|---|
| `PURGE` | `META` Update(`REMOVE purges.#k`) + `PENDING` Delete | `META`: `attribute_exists(purges.#k) AND purges.#k.jobId = :jobId`. `PENDING`: `leaseOwner = :me` | `META` 조건이 실패하면 `META`를 읽는다. `purges`에 그 키가 없거나 `META`가 없으면 이미 끝난 것이므로 `PENDING` 항목만 지우고 성공한다 |
| `ACCOUNT_DELETE` | `TOMB` Put + `META` Delete + `PENDING` Delete | `TOMB`: `attribute_not_exists(sk)`. `META`: `#state = :DELETING`. `PENDING`: `leaseOwner = :me` | 트랜잭션이 취소되면 `TOMB`를 읽는다. 있으면 이미 끝난 것이므로 `PENDING`만 지우고 성공한다(`TOMB`는 바꾸지 않는다). 없으면 오류로 보고 재시도한다 |

- 최종 정리의 세 항목은 한 트랜잭션이다. 따라서 `TOMB`와 `META`가 함께 있는 순간도, 둘 다 없는 순간도 생기지 않는다.
- `TOMB`의 `deletedAt`과 `expiresAt`은 처음 쓴 값 그대로다. 중복 워커의 트랜잭션은 `attribute_not_exists` 조건으로 통째로 취소되므로 만료 시각을 연장하거나 덮어쓸 수 없다.
- `TOMB.expiresAt`은 최종 정리 시점의 시각에 토큰 최대 유효 시간과 여유를 더해 계산한다 (4.3.1-A).
- **계정 삭제가 끝나면 남은 `PURGE` 작업도 정리한다.** `RECORDS` 단계에서 `begins_with(sk, 'PURGE#<sub>#')`로 해당 사용자의 작업을 지운다. `DELETING` 이후에는 새 `PURGE` 작업이 만들어질 수 없으므로(`state = ACTIVE` 조건) 이 목록은 그 시점에 고정이다. `PURGE` 워커도 실행을 시작할 때 `META`를 `ConsistentRead`로 읽어 `state = DELETING`이거나 `META`가 없으면 "계정 삭제에 포함됨"으로 보고 자기 `PENDING` 항목만 지우고 끝낸다.
- 어떤 완료 처리도 TTL에 의존하지 않는다.

#### 9.6.8 `TOMB`: 삭제된 계정의 토큰 재사용 차단과 요구사항 14.7 (미결: D-21)

필드, 목적, 만료 규칙은 4.3.1-A에 있다. 요약은 다음과 같다.

| 항목 | 내용 |
|---|---|
| 성격 | 활동 기록도 계정 프로필도 아닌 최소 보안 메타데이터 |
| 보관 필드 | `sub`(키), `deletedAt`, `expiresAt`. 이메일, 프로필, 활동 내용, IP는 저장하지 않는다 |
| 목적 | 삭제된 계정의 만료 전 JWT 재사용 방지와 그 `sub`로 `META`가 재생성되는 것의 차단. 그 밖의 용도는 없다 |
| 보관 시각 | 삭제 완료 시각(`deletedAt`)부터 |
| 자동 만료 | `expiresAt = deletedAt + 토큰 최대 유효 시간 + 여유`, DynamoDB TTL |
| 중복 방지 | `attribute_not_exists` 조건. 중복 작업이 덮어쓰거나 연장하지 않는다 (9.6.7) |

- 삭제 완료 뒤 `META`, 활동 기록, 동의 이력, `PENDING` 항목은 제거된다. DynamoDB에는 `TOMB`만 남는다. Cognito의 이메일은 `AdminDeleteUser`로 지워진다. 로그에는 이메일이 없다.
- API Gateway JWT Authorizer는 토큰 철회를 실시간으로 확인하지 않으므로 (2.4) 삭제된 사용자의 액세스 토큰은 만료까지 Authorizer를 통과한다. `TOMB`가 이 경우를 막는다. `AdminUserGlobalSignOut`과 짧은 토큰 유효 시간은 `TOMB`를 대체하지 못한다.
- 같은 이메일로 다시 가입하면 새 `sub`를 받는 것으로 알고 있다(V-M6 확인 전). 새 `sub`이면 `TOMB`는 새 계정에 영향을 주지 않는다.

**요구사항 14.7과의 충돌 (결정 전, 완화하지 않음)**

요구사항 14.7은 삭제 완료 후 Account 관련 데이터가 Log_Sink 보존 기간을 제외하고 남지 않아야 한다고 쓴다. `TOMB`는 삭제 완료 뒤에도 토큰 만료 시점까지 `sub`를 남기므로 문구와 어긋난다. 이 설계는 14.7을 바꾸지 않았다.

- **결정 항목 D-21**: `TOMB`를 14.7의 예외로 인정할지 사용자가 정한다. 인정하면 14.7에 예외(필드, 목적, 기간 한정)를 사용자 승인 아래 명시한다.
- 인정하지 않을 때의 대안과 대가: (1) 요청마다 Cognito에서 사용자 존재를 확인한다(`MeFunction`에 `cognito-idp:AdminGetUser`가 필요하고 지연과 비용이 늘며 Cognito 호출 한도에 걸린다). (2) 액세스 토큰 유효 시간을 아주 짧게 한다(재발급이 잦고 차단이 완전하지 않다). (3) 삭제 목록을 가진 Lambda Authorizer를 두는 방식은 결국 같은 표식을 저장하는 것이다. (4) 차단을 포기하면 삭제 직후 남은 토큰으로 `META`를 다시 만들어 삭제된 계정이 되살아날 수 있다.
- **선행 조건**: D-21 결정 전에는 계정 삭제 기능(`DELETE /me/account`, `AccountDeletionFunction`의 `ACCOUNT_DELETE` 경로, 해당 템플릿 리소스)을 배포할 수 없다. 구현과 테스트는 시작할 수 있다. 계정 삭제 없이 회원 가입을 열어 둘지는 별도 결정이며(요구사항 14.1은 계정 삭제 제공을 요구한다), 이 설계는 열어 두는 것을 전제하지 않는다.
- `TOMB`가 남는 이유와 기간은 동의 안내에도 적는다(구현 단계).

#### 9.6.9 한계와 미확정 값

- **시계 오차**: `createdAt`과 `cutoff`는 서로 다른 Lambda 실행이 정한 서버 시각이다. 두 시계의 오차가 `cutoff` 근처에서 기록의 소속을 바꿀 수 있다(Lambda는 Amazon Time Sync를 쓰지만 이 한계는 검증하지 않았다). 경계에서 purge 범위로 판정된 기록은 삭제되고(안전한 쪽), 범위 밖으로 판정된 기록은 purge 이후에 생성된 기록으로 취급되어 남는다. 허용 오차가 필요한지는 D-11에서 정한다.
- `PENDING`은 고정 파티션 키 하나다. 미완료 삭제 건수만 담아 작지만 처리량은 검증하지 않았다 (D-11).
- 트랜잭션 안의 `UpdateItem` upsert, 맵 키 `SET`과 `size()` 조건, `ConditionExpression`의 `IN` 목록, 취소 사유의 `ALL_OLD` 반환은 동작을 확인해야 한다 (V-M3, V-M12, V-M13).
- 9.6.6의 모든 수치는 추천값이며 확정하지 않았다. 확정되지 않았다고 해서 임대, 멱등성, 직렬화 같은 안전 조건을 빼지 않는다.
### 9.7 보존 기간, TTL, 비활성 계정 (미확정: D-04)

| 항목 | 상태 |
|---|---|
| 활동 기록(아키타입, 미션, 운세, 2단계에서 목표) | **보존 기간 미확정.** 후보 **13개월, 18개월, 24개월**. 어느 것도 선택하지 않았다. 종류별로 다르게 정할 수 있게 코드를 분리한다 (4.2의 `RetentionPolicy`) |
| 동의 이력, `META` | 계정 존속 기간 (TTL 없음) |
| `TOMB` | 토큰 최대 유효 시간 + 여유, TTL로 자동 만료 (9.6.8). 요구사항 14.7과의 관계는 승인 전(D-21) |
| 로그 | 기존 14일 |
| 비활성 계정 | **v1에서는 자동 삭제하지 않는다.** 계정과 `META`는 유지하고 기록만 TTL로 만료된다. 이메일 안내 없이 계정을 삭제하는 것은 부적절하고, Cognito는 임의 이메일을 보낼 수 없어 별도 발송 서비스가 필요하다. 후속에서 SES 도입과 함께 재검토 (요구사항 16.5의 명시) |
| 보존 기간 연장 | 기존 기록에 소급하지 않는다. 소급하려면 사용자에게 알리고 재동의(문구 버전 상승)를 받는다 (요구사항 16.6) |

후보 비교(참고, 결정이 아니다):

| 후보 | 신년 리포트와의 관계 | 개인정보 최소화 |
|---|---|---|
| 13개월 | 한 해 전체를 담고도 직전 해 같은 시기와 비교하기엔 짧다 | 가장 짧음 |
| 18개월 | 연도 경계를 넘는 회고에 여유가 있다 | 중간 |
| 24개월 | 두 해를 비교할 수 있다 | 가장 김 |

TTL 삭제는 지연될 수 있으므로 조회 시 `expiresAt`을 필터한다. 동의 화면에 보존 기간을 쉬운 말로 안내한다 (요구사항 16.3). 보존 기간이 확정되기 전에는 1단계를 배포하지 않는다 (15절).

### 9.8 백업과 복구 (PITR 기본 비활성은 확정(설계 개정 지시). 활성화 조건은 미확정: D-05)

**결정**: PITR(특정 시점 복구)은 **개별 삭제 기록의 복구 후 재삭제 절차가 마련되기 전까지 기본 비활성**으로 둔다.

**PITR이 삭제를 약하게 만드는 이유 (요구사항 12.8, 16.7과 관련)**

- PITR로 복구하면 **복구 시점의 테이블 상태**가 새 테이블에 만들어진다. 복구 시점 이후에 일어난 삭제는 반영되지 않는다.
- 따라서 사용자가 개별 기록 삭제, 기간별·종류별 일괄 삭제, 저장 동의 철회 후 삭제, 계정 삭제, TTL 만료로 지운 기록이 복구본에서 **되살아난다.** 삭제 요청을 받은 데이터가 운영 실수 복구 한 번으로 다시 생긴다.
- 복구한 테이블을 서비스에 연결하기 전에 이미 삭제 요청된 항목을 다시 지우는 절차가 있어야 하는데, 그 절차는 (1) 어떤 삭제가 있었는지 알 수 있어야 하고, (2) 그 정보 자체가 개인정보를 남기지 않아야 한다. 현재 설계에는 이 정보가 없다. `TOMB`는 계정 삭제만, `PENDING`은 진행 중 작업만 기록하며, 개별 삭제 이력을 남기지 않는다.

**PITR을 켜려면 먼저 필요한 것 (미결, 이 설계가 정하지 않음)**: 재삭제에 필요한 최소 정보를 무엇으로 남길지(예: 삭제 이력의 형태와 보존 기간), 복구 직후 재삭제 절차의 자동화 여부와 책임자, 복구 검증 방법. 위가 정해지면 `RecoveryPeriodInDays`와 함께 D-05에서 활성화를 다시 결정한다.

| 선택지 | 장점 | 단점 |
|---|---|---|
| **PITR 끄기 (기본, 확정)** | 삭제가 즉시 완전하다. 백업에 삭제된 데이터가 남지 않는다. 요구사항 12.8과 충돌하지 않는다 | 운영 실수와 버그로 인한 대량 삭제를 복구할 수단이 없다 |
| PITR 켜기 | 운영 실수를 복구할 수 있다 | 위 문제. 재삭제 절차 없이는 삭제 요구를 약화한다 |
| 온디맨드 백업 추가 | 장기 보존 | 사용자 삭제 요구와 충돌하기 쉽다. 쓰지 않는다 |

- PITR을 끈 상태의 대체 안전장치: 테이블 삭제 방지, `Retain`, 종료 보호(1.7), IAM에서 `DeleteTable`을 배포 주체 외에는 허용하지 않기, 그리고 **운영 중인 코드 변경이 대량 삭제를 일으키지 않게 하는 테스트**(일괄 삭제는 `confirm=all`이 필요하고 범위가 명시되어야 한다).
- 복구 불가능한 대량 삭제 위험은 남는다. 이를 수용할지는 D-05의 일부로 사용자 결정이 필요하다.
- `RecoveryPeriodInDays`를 CloudFormation에서 지정할 수 있는지는 V-M5에서 확인한다(켜는 경우에만 필요하다).
- 템플릿 테스트가 `PointInTimeRecoverySpecification`이 없거나 비활성임을 단언한다. 활성화 결정 시 이 단언을 바꾼다.

### 9.9 동시 요청과 중복 기록

| 상황 | 처리 |
|---|---|
| 같은 미션 동시 생성 | 정렬 키가 결정적(`MSN#date#card#category#difficulty`)이고 `attribute_not_exists(sk)` 조건부 쓰기. 한 요청만 `201`, 나머지는 기존 항목과 `200` |
| 미션 상태와 피드백의 동시 변경 | 조건부 Update `version = :expectedVersion`, 성공 시 `version + 1`. 같은 `expectedVersion`의 동시 PATCH 중 하나만 성공하고 나머지는 `409 VERSION_CONFLICT`. 요청 결과가 이미 현재와 같으면 `200`(멱등, 버전 유지). 허용되지 않은 전이는 `409 INVALID_TRANSITION` (6.2.2) |
| 같은 목표 동시 수정 (2단계) | 미션과 같은 규칙: `expectedVersion` 필수, `version` 조건부 갱신, 불일치 시 `409 VERSION_CONFLICT` |
| 동의 변경과 쓰기 경쟁 | 쓰기는 `META` ConditionCheck와 한 트랜잭션. 철회가 먼저 커밋되면 쓰기가 `403 CONSENT_REQUIRED`로 실패 |
| 계정 삭제 시작과 쓰기 경쟁 | 모든 쓰기가 `META.state = ACTIVE`를 같은 요청의 조건으로 확인한다 (3.7). 삭제 시작이 먼저면 쓰기는 `409 ACCOUNT_DELETING`, 쓰기가 먼저면 삭제 워커가 그 기록까지 지운다 |
| 같은 동의로 반복 요청 | 변경 없음, `200`, 이력 없음 |
| 삭제 반복 | 항상 `204`. 존재 여부를 알리지 않는다 |
| 대량 삭제 반복 | 같은 범위가 진행 중이면 기존 작업을 `202`로 반환한다. 끝난 뒤 같은 요청은 새 기준 시각의 새 작업이 되고 대상이 없으면 곧 끝난다 (9.6.5) |
| 계정 삭제 반복 | 진행 중이면 같은 작업의 현재 상태를 `202`로 반환한다. 끝난 뒤(`TOMB`)는 `401` (9.6.4) |
| 클라이언트 재시도 | 미션은 자연 키로 멱등이다. 키가 없는 `POST`(아키타입, 운세, 2단계의 목표)는 재시도하면 **중복 항목이 생길 수 있다.** **`Idempotency-Key`는 초기 범위에서 제외한다 (확정(설계 개정 지시)).** 프론트엔드는 응답을 받기 전에 같은 저장 버튼을 다시 누르지 못하게 막는다. 서버 쪽 중복 방지는 도입하지 않으며, 사용자는 중복 기록을 삭제할 수 있다 |

### 9.10 전송과 저장 암호화, 비밀

- 전송: HTTPS만 (API Gateway 기본). 저장: DynamoDB 기본 암호화. 비밀 값은 템플릿 파라미터와 환경 변수로 받으며 저장소에 두지 않는다. Cognito 앱 클라이언트는 시크릿이 없고, 사용자 풀 ID와 클라이언트 ID는 비밀이 아니다 (요구사항 15.15).
- 프론트엔드에는 외부 분석, 광고, 추적 스크립트를 넣지 않는다 (요구사항 15.13).

---

## 10. Frontend Integration

### 10.1 화면 흐름

```mermaid
stateDiagram-v2
  [*] --> Guest
  Guest: 게스트 (기본)
  Guest --> Guest: 네 기능 이용 (기존 경로, 변경 없음)
  Guest --> LoginIntro: "로그인" 선택 (헤더 또는 기능 결과 화면의 선택 안내)
  LoginIntro --> Cognito: 가입은 선택이며 동의가 아님을 안내 후 이동
  Cognito --> Callback: /auth/callback
  Callback --> MemberNoConsent: 토큰 수신 (두 동의 없음)
  MemberNoConsent --> MemberNoConsent: 네 기능을 게스트와 같은 방식으로 이용
  MemberNoConsent --> ConsentScreen: 기록 저장이나 개인화를 선택했을 때
  ConsentScreen --> MemberStorage: 저장 동의만
  ConsentScreen --> MemberStorageAI: 저장 + AI 분석 동의
  MemberStorage --> MemberStorageAI: AI 분석 동의 추가
  MemberStorageAI --> MemberStorage: AI 분석 동의 철회
  MemberStorage --> MemberNoConsent: 저장 동의 철회 (기록 보관 또는 삭제 선택)
  MemberNoConsent --> Guest: 로그아웃 (메모리 정리)
  MemberStorage --> Guest: 로그아웃
  MemberStorageAI --> Guest: 로그아웃
```

| 상태 | 사용 가능 | 안내 |
|---|---|---|
| 게스트 | 네 기능 전체. 기록 없음 | "로그인하면 기록을 쌓고 개인화 추천을 받을 수 있어요(선택)". 강제 화면, 차단 대화상자, 이용 횟수 안내 없음 (요구사항 1.3) |
| 로그인, 동의 없음 | 게스트와 동일. 기록 화면은 빈 상태 | 동의가 필요한 기능을 쓰려는 시점에 필요한 동의와 "동의 없이도 쓸 수 있는 방법"을 함께 안내 (요구사항 3.17) |
| 저장 동의 | + 결과 저장, 기록 조회, 규칙 기반 추천, 내보내기, 삭제 | 규칙 기반 추천은 기록을 AI에 보내지 않는다고 표시 |
| 저장 + AI 분석 동의 | + AI 추천, 회원 리포트(기록 포함) | AI 사용 여부와 쓰인 기록 종류 표시 (요구사항 9.8, 17.7) |

- 동의 화면은 두 동의를 **별도 항목**으로 두고 미리 선택하지 않으며 묶음 동의를 제공하지 않는다 (요구사항 3.2, 3.4). 항목마다 저장하거나 쓰는 것, 목적, 보존 기간, 철회와 삭제 방법을 쉬운 한국어로 적고 규칙 기반과 AI 분석을 구분해 설명한다 (요구사항 3.3, 3.18). 동의 문구 본문은 이 설계가 정하지 않는다 (D-14).
- 저장 동의를 철회하면 "기록을 보관하기 / 모두 삭제하기"를 **반드시 선택**하게 한다 (요구사항 13.3).
- 동의하지 않은 사용자의 경험은 게스트와 같다. 동의가 없다는 이유로 다른 기능을 막지 않는다 (요구사항 3.16).
- 신년 리포트 화면은 현재 어떤 방식(기록 미사용 / 동의한 기록 사용)으로 생성되는지 표시하고, 회원도 공개 방식을 선택할 수 있다 (요구사항 17.6, 17.7).

### 10.2 코드 구조 (기존 React/Vite 구조 재사용)

| 위치 | 내용 | 규칙 |
|---|---|---|
| `src/api/config.ts` (기존, **확장**) | `VITE_MEMBER_API_BASE_URL`, `VITE_COGNITO_DOMAIN`, `VITE_COGNITO_CLIENT_ID`를 읽음. `import.meta.env`는 계속 이 파일에서만 | 환경 변수 이름은 `.env.example`에 값 없이 추가 |
| `src/api/memberClient.ts` (신규) | `fetch` 래퍼. 토큰 첨부, `401`→세션 만료, 오류를 `invalid｜unauthorized｜consent_required｜not_found｜conflict｜rate_limited｜unavailable｜network`로 정규화. 서버 오류 본문을 반환하지 않음 | `src/api/`에만 `fetch` |
| `src/api/memberReportClient.ts` (신규) | `POST /me/report` | 기존 `reportClient.ts`는 수정하지 않음. 429 처리(`parseRetryAfter`)는 재사용 |
| `src/api/auth/pkce.ts`, `authClient.ts`, `pkceStore.ts` (신규) | PKCE 생성, 인가 URL 구성, 토큰 교환과 갱신, 로그아웃 URL | `sessionStorage`는 `pkceStore.ts`에만 (D-02). 변수와 주석에 `aws`, `amplify`, `bedrock`을 쓰지 않음 |
| `src/member/MemberSession.tsx` (신규) | React 컨텍스트: 토큰, 계정, 동의 상태를 **메모리에만** 보관. 로그아웃 시 제거 | 상태 라이브러리 추가 없음 |
| `src/pages/AuthCallbackPage.tsx`, `src/pages/AccountPage.tsx` (신규) | 콜백 처리, 동의, 기록, 내보내기, 삭제 화면 | 기존 디자인 토큰 5개, `font` 규칙 준수. 라우트는 `routes.ts`의 상수 목록에 추가하고 `caseSensitive: true` 유지 |
| 기능 페이지 (기존 `PlaceholderPage` 등) | 변경 없음. 후속 UI에서 기능 구현 시 `MemberSession`이 있으면 "결과 저장" 같은 선택 버튼만 덧붙임 | 게스트 경로가 `MemberSession` 없이도 동작해야 함 |

- 새 폴더(`src/member/`, `src/api/auth/`)를 만들면 `structure.md`를 갱신한다. 이 작업은 구현 단계 몫이다.
- `sourceRules.test.ts`의 변경(구현 단계): (1) `fetch(`는 `src/api/`에서만(기존), (2) `import.meta.env`는 `src/api/config.ts`에서만이며 허용 변수 목록에 위 세 개를 추가, (3) `sessionStorage`는 `src/api/auth/pkceStore.ts` 한 파일만 예외(인증 목적 한정, 키 세 개, 성공과 실패 후 삭제. 2.6), `localStorage`와 `document.cookie`는 계속 전면 금지, (4) `aws`, `amplify`, `bedrock` 금지는 유지(Cognito 도메인 문자열은 환경 변수로만 받으므로 소스에 나타나지 않는다).
- 조회한 기록은 컴포넌트 상태(메모리)에만 둔다 (요구사항 11.8). 외부 CDN과 외부 글꼴은 쓰지 않는다. 기존 접근성, reduced motion 규칙을 따른다 (요구사항 18.1, 18.5).
- 오류 화면은 일반 안내 문구만 보이고 서버 메시지는 표시하지 않는다 (요구사항 18.4). 점괘와 추천이 자기 성찰을 위한 참고라는 문구를 표시한다 (요구사항 18.6).
- 프론트엔드는 AWS 리소스나 모델을 직접 호출하지 않는다. Cognito는 AWS 리소스이지만 **브라우저가 접근하는 것은 Hosted UI와 `/oauth2/token`뿐이며 AWS SDK나 자격 증명은 쓰지 않는다.** 이를 요구사항 18.7("AWS 리소스를 직접 호출하지 않음")의 허용된 예외로 해석해도 되는지 **D-02**에서 함께 확인받는다.

---

## 11. Existing Backend Migration

### 11.1 원칙

기존 Task 1~9의 결과(공유 모듈, 프론트엔드 API 클라이언트, Lambda 파이프라인, Bedrock 어댑터)는 **수정하지 않고** 유지한다. 신규 코드는 기존 코드를 import하고, 기존 코드는 신규 코드를 알지 못한다. 기존 파일의 전면 재작성은 없다. **예외 세 곳**은 단일 스택 결정의 직접적인 결과이며 11.2에 따로 적는다: SAM 템플릿(리소스 추가, 기존 리소스는 불변), 템플릿 테스트(단언 범위 조정), 빌드 검증과 배포 스크립트(여러 함수 지원).

### 11.2 파일별 영향

| 기존 파일 | 처리 |
|---|---|
| `backend/template.yaml` | **회원 리소스를 추가한다.** `ReportApi`, `ReportFunction`, `ReportFunctionRole`, 로그 그룹, 경보, 예산, 기존 파라미터 10개와 출력 `ApiBaseUrl`은 **변경 없음**(논리 ID 포함). 변경 세트로 확인한다 (V-M9) |
| `backend/samconfig.toml` | **변경 없음** (스택 이름 `arcana-dev-backend`) |
| `backend/test/template.test.ts` | **범위를 조정한다.** 템플릿 전체를 세던 단언을 공개 리소스 단언으로 옮기고 같은 강도를 유지한다 (1.5). `template.property.test.ts`(모델 ID 패턴)는 변경 없음 |
| 그 밖의 기존 테스트 전체 (`backend/test/**`, 프론트엔드 `src/test/**`, `verifyBuild.test.ts`, `deploy.test.ts` 포함) | **변경 없음**, 모두 계속 통과. `verifyBuild.test.ts`와 `deploy.test.ts`는 `ReportFunction` 명세의 동작이 그대로이므로 수정 없이 통과해야 한다 |
| `backend/src/handlers/createHandler.ts`, `report.ts` | **변경 없음** |
| `backend/src/pipeline/*`, `bedrock/client.ts`, `config/modelConfig.ts`, `log/logger.ts` | **변경 없음**, import만 |
| `backend/shared/*` 기존 파일 (`apiContract.ts` 포함) | **변경 없음**. 신규 파일만 추가 (`memberContract.ts`, `memberConsent.ts`, `memberRecords.ts`, `memberRecommendation.ts`, `memberLimits.ts`) |
| `backend/shared/` 순수성 테스트 | 신규 파일에도 그대로 적용된다(AWS SDK, Node, DOM 의존 금지) |
| `backend/scripts/verifyBuild.ts` | **수정한다.** 빌드 경로(`.aws-sam/build/ReportFunction`), 번들 파일명(`report.mjs`), Bedrock SDK 포함 검사, `validateReportRequest` 비교를 함수별 명세로 일반화한다. `ReportFunction` 명세는 현재 값 그대로 (1.6) |
| `backend/scripts/deploy.ts` | **수정한다.** 함수 목록을 순회하며 `verifyBuild`를 호출하고 `template.yaml` 읽기를 유지한다. 별도 `deployMember.ts`는 만들지 않는다 (5.4). 기존 `deploy.test.ts`의 동작은 그대로여야 한다 |
| `backend/package.json` | 의존성 3개 추가(`@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb`, `@aws-sdk/client-cognito-identity-provider`). 기존 스크립트 유지(`verify-build`는 함수 명세를 받도록 확장) |
| `backend/iam/deployer-verify-policy.json` | 현재 Bedrock 모델 검증 권한만 있다. 회원 리소스 배포에 필요한 권한은 **정의되어 있지 않다.** 정의가 필요하다 (D-13, 15.2) |
| `src/api/reportClient.ts`, `reportResult.ts` | **변경 없음** |
| `src/api/config.ts` | 변수 세 개 추가 (확장) |
| `src/test/sourceRules.test.ts` | 규칙 확장(10.2). 기존 규칙은 같은 강도로 유지, 예외는 파일 단위로 좁게 |
| `.env.example` | 이름만 추가 |
| `createHandler.ts`의 본문 검사 로직(Content-Type, 크기, base64, JSON) | 신규 핸들러가 필요하나 이 함수들이 `createHandler.ts` 내부에 있고 내보내지 않는다. **복사**해 `backend/src/member/http/envelope.ts`에 두고 공개 핸들러와 같은 결과를 내는지 **동등성 테스트**로 확인한다. 중복을 없애는 리팩터링(공유 모듈로 추출)은 기존 테스트가 있으므로 후속 선택 사항이며 이번 설계에 포함하지 않는다 |

### 11.3 기존 정책 중 유지하는 것과 확장하는 것

| 기존 정책 (`arcana-aws-backend`) | 게스트 이용 | 회원 기능 |
|---|---|---|
| 요구사항 5.1 사용자 입력과 AI 응답을 저장하지 않음 | **유지** (공개 `POST /report`) | **확장**: 사용자가 동의한 범위의 활동 기록만 저장. 회고 원문과 AI 응답 원문은 기본 저장하지 않음 |
| 5.8 브라우저 저장소 미사용 | **유지** | **좁은 예외**: PKCE `state`, `nonce`, `code_verifier`를 **인증에만** `sessionStorage`에 보관하고 성공과 실패 후 제거한다 (2.6). `localStorage`와 쿠키는 계속 금지 |
| 2.9, 7.6 DynamoDB 미도입 | **유지** (`ReportFunction`과 `ReportApi`에 DynamoDB 권한과 접근 없음) | **확장**: 같은 스택 안의 회원 리소스에만 DynamoDB (스택 전체가 아니라 공개 리소스 기준으로 해석한다. 1.5) |
| 6.2 `POST /report`가 유일한 업무 경로 | **유지** (`ReportApi`) | **확장**: 별도 `MemberApi`에 `/me/*` |
| 7.2~7.6 Lambda 최소 권한 (Bedrock 하나, DynamoDB 없음) | **유지** (`ReportFunction`) | 신규 함수별 최소 권한(5.2) |
| 5.2~5.4 로그에 입력과 모델 응답 금지, 허용 필드만 | **유지** | 같은 로거와 같은 규칙을 회원 함수에도 적용. 사용자 식별자도 로그에 남기지 않음 |
| 8.x 호출 제한, 예산 알림 | **유지** | 회원 API에 같은 종류의 제한과 경보 추가 |
| 1.x `feature/taro` 브랜치 운영 | **유지** | 같음 (배포 스크립트의 브랜치 검사 재사용) |

### 11.4 문서 정리 (후속 작업, 이번에 수정하지 않음)

- `product.md`: "알려진 충돌(미결)"을 해결 방향으로 갱신하고, `Analysis_Consent` 정의를 `requirements.md`와 같게 맞춘다(규칙 기반은 저장 동의 범위, AI 전달만 분석 동의 범위).
- `arcana-aws-backend` Spec: 요구사항 2.9, 5.1, 5.8, 6.2, 7.6에 "게스트 이용에 적용"이라는 범위를 명시하고 이 Spec을 참조한다.
- `tech.md`, `structure.md`: `src/member/`, `src/api/auth/`, 회원 핸들러 폴더(`backend/src/member/`), 새 의존성, 확장된 `verify-build` 사용법을 반영한다.
- `arcana-aws-backend` Spec의 "템플릿은 Lambda 1개, 이벤트 1개" 같은 템플릿 전체 단언은 단일 스택 결정에 따라 "공개 리소스 기준"으로 정리가 필요하다 (1.5). 이 문서에서는 수정하지 않았다.

### 11.5 호환성 검증 (구현 단계의 테스트 항목)

- 기존 `npm run test`, `npm run lint`, `npm run build`, `npm --prefix backend run test`가 변경 없이 통과한다.
- 신규 `guestPolicy.test.ts`: **공개 리소스**(`ReportApi`, `ReportFunction`, `ReportFunctionRole`)에 `AWS::DynamoDB`, `AWS::Cognito`, `dynamodb:`, `cognito-idp:` 참조와 Authorizer가 없고, `ReportFunction`의 정책과 설정이 기존과 같다 (요구사항 17.11). 이전 설계의 "공개 템플릿 어디에도 없음"을 대체한다.
- 신규 `dependencyDirection.test.ts`: `backend/src/handlers/createHandler.ts`, `report.ts`, `backend/src/pipeline/*`가 `member/` 모듈을 import하지 않는다.
- 프론트엔드 기존 `reportClient.test.ts`, `sharedParity.test.ts`가 그대로 통과하고, 로그인하지 않은 상태에서 `submitReport`가 `Authorization` 헤더를 보내지 않는다 (요구사항 2.11, 17.10).

---

## 12. Decisions and Open Questions

표기: **필요**는 구현 전에 사용자 결정이 필요하다는 뜻이다. "추천안"은 모두 미확정이다. 이번 개정에서 사용자가 정한 부분은 "확정(설계 개정 지시)"로 따로 적고, 그 항목에 남은 미결 부분은 **계속 표시한다.**

| ID | 항목 | 확정된 부분 | 미확정 부분과 추천안 | 장점 | 단점 / 위험 | 결정 필요 |
|---|---|---|---|---|---|---|
| D-01 | Cognito 상세 설정 | 없음 | 2.3의 표: 이메일 로그인, 이메일 확인, 길이 10 이상, MFA 끔, 공개 클라이언트, 인증 코드 부여만, `PreventUserExistenceErrors`, 삭제 보호, 기본 이메일 발송, 액세스 토큰 60분. 토큰 유효 시간은 `TOMB` 유지 기간(9.6)의 기준이기도 하다 | 최소 수집, 추가 서비스 없음 | 기본 이메일 발송 한도가 낮다. 가입 시 이메일 중복 여부가 가입 화면에서 드러난다 | **필요** (특히 MFA, 이메일 발송, 토큰 유효 시간) |
| D-02 | 토큰과 PKCE 임시 데이터 저장 | PKCE `state`, `nonce`, `code_verifier`의 `sessionStorage` 사용은 **인증에만 제한**, 성공과 실패 후 제거 (2.6) | 토큰의 메모리 보관, 임시 값 수명 10분, 요구사항 18.7과 Cognito 접근의 해석, 팝업 인증으로의 전환 시점 | 리다이렉트 로그인이 성립. 토큰 탈취면 최소 | 정책 예외. 새로고침 시 재로그인. 로그인 이동 시 게스트 메모리 소실 (안내로 완화, 2.7) | **필요** (남은 부분) |
| D-03 | DynamoDB 테이블과 인덱스 | **GSI를 만들지 않는다.** 단일 테이블 `pk/sk`, `META`는 첫 동의 시 생성, `TOMB`와 `PENDING` 항목 | 온디맨드, 기본 암호화(고객 관리형 키 없음), 사용자당 소프트 한도 | 단순, 비용 최소, 접근 패턴에 충분 | 모든 종류를 시간순으로 합쳐 보는 화면에는 클라이언트 병합이 필요(필요 시 GSI 추가 재검토). 분리를 코드와 테스트가 보증해야 함 | **필요** (남은 부분) |
| D-04 | TTL과 보존 기간 | 종류별 정책을 **코드로 분리**한다 (4.2). 보존 연장은 소급하지 않는다 | **보존 기간 값 미확정.** 후보 13개월, 18개월, 24개월(후보일 뿐). 종류별로 다르게 정할지, 비활성 계정 처리, 소프트 한도 값 | 자동 만료. 신년 리포트가 한 해 이상을 볼 수 있다(18, 24개월일 때) | TTL 삭제 지연(조회 필터로 보완). 값이 없으면 1단계를 배포할 수 없다 | **필요** (보존 기간 값, 선행 조건) |
| D-05 | PITR과 백업 | **PITR은 개별 삭제 기록의 복구 후 재삭제 절차가 마련되기 전까지 기본 비활성** (9.8) | PITR을 켤 시점과 조건, 재삭제에 필요한 정보의 형태, 복구 불가능한 대량 삭제 위험의 수용 여부, 복구 기간 | 삭제가 즉시 완전하다 | 운영 실수의 복구 수단이 없다. 켜면 삭제된 기록이 복구본에서 되살아난다 | **필요** (활성화 조건) |
| D-06 | 소셜 로그인 | 없음 | v1 제외 (이메일 가입만) | 설정 단순, 외부 IdP 정책 부담 없음 | 가입 마찰 | **필요** (포함 여부) |
| D-07 | 미션 추천 알고리즘 | 추천 요청에 **`excludeCardIds`** 입력을 둔다 (7.2). 운세 이용은 **집계 수준으로만** `ActivitySummary`에 포함할 수 있다 (7.2). 클라이언트가 보낸 `mission.origin`과 `fortune.cardId`는 개인화 근거로 쓰지 않는다 (7.4). 규칙 기반 추천은 2단계, AI 추천은 3단계 | 알고리즘 자체, 입력 범위(최근 30일 추천값), AI 검증 실패 시 규칙 기반 폴백, 운세 집계를 규칙에 쓸지, `excludeCardIds`로 후보가 비었을 때의 응답 | 알고리즘 결정과 독립적으로 구현 가능 | 규칙 본문이 없어 추천 품질은 후속에 달려 있다 | **필요** (알고리즘, 입력 범위, 폴백 정책) |
| D-08 | 미션 콘텐츠, 날짜 갱신, 상태 전이 | 상태 변경은 **PATCH 하나로 통합하고 서버가 전이를 검증**한다. `expectedVersion` 필수와 `version` 조건부 갱신, 피드백은 `COMPLETED`에서만 (6.2.2) | **전이 표와 요구사항 6.4("허용된 순서")의 충돌 가능성**(`PROPOSED`에서 `COMPLETED`, `SKIPPED`로 직행을 허용할지), 전이 표 자체(추천안), 신규 미션의 초기 상태 `PROPOSED`와 `version` 초기값 1(추천안), 분야와 난이도 값, 날짜 기준 시간대, 날짜는 서버 날짜 ±1일 허용(추천값) | 콘텐츠 결정과 독립 | 날짜 경계(시간대) 정책이 없다. 6.2.2의 전이 표는 추천안이다 | **필요** (전이 표와 6.4 충돌 해소, 분야, 난이도, 시간대. 1단계 구현 선행) |
| D-09 | 신년 리포트 기록 포함 범위 | 3단계에서 구현한다면 **`records`가 필수 입력** (8.2). 기록은 집계로만 전달한다 | 목표 제목 포함 여부, 종류별 범위, 운세 집계를 리포트에 넣을지, 기간 최대값(366일 추천값), `POST /me/report` 구현 자체 | 개인정보 최소, 사용자가 범위 선택 | 제목 없이 집계만으로는 분석이 얕을 수 있다 | **필요** (포함 범위) |
| D-10 | 자유 서술 저장 | **저장 리포트 CRUD는 초기 범위에서 제외**. AI 응답 원문과 회고 원문은 저장하지 않는다 | 미션 소감, 목표 설명, 아키타입 답변, 목표 제목(2단계) 저장 여부. 저장 리포트 도입 여부(후속) | 최소 수집 | 사용자가 기록을 풍부하게 남기는 경험이 제한됨 | **필요** (2단계 전, 소감·설명·목표 제목) |
| D-11 | 계정 삭제와 재시도 | 삭제 순서(기록 → Cognito → 마지막 정리), 삭제 중 전 API 차단(같은 삭제 요청의 재호출은 작업 상태 반환), **`PENDING` 파티션 작업 모델과 GSI 없음**(9.6.2~9.6.7), 삭제 시작과 쓰기의 `META` 직렬화 (3.7), purge 흐름 통일과 기준 시각 (9.6.5), 삭제 표식 `TOMB` 유지, `AccountDeletionFunction` 유지, 재시도 주기 1시간, 반복 실패 경보 추가, `AdminUserGlobalSignOut`과 짧은 토큰만으로 `TOMB` 대체 금지 (9.6) | **수치(모두 추천값)**: 재시도 간격과 상한, 연속 실패 한도, 임대 시간, 슬라이스, purge 시작 지연, 동시 purge 상한, 경보 임계(3회 연속), 완료 목표 24시간, `TOMB` 여유 시간. **남은 검토**: 시계 오차 허용, `PENDING` 처리량 검증, 운영자가 막힌 작업을 보는 방법과 권한 | 부분 실패 재시도 보장. 삭제 권한 분리. GSI 없음 | 고정 파티션 키 하나에 대기 항목이 모인다. 함수 하나와 EventBridge 규칙 추가 | **필요** (값과 남은 검토) |
| D-12 | 로그인 도메인과 콜백 URL | 없음 | Cognito 기본 도메인(`<접두사>.auth.us-east-1.amazoncognito.com`), 콜백과 로그아웃 URL은 파라미터. 기본값은 `http://localhost:5173/auth/callback` 계열이며 Amplify 주소는 확정 뒤 추가 | 비용 없음, 도메인 구입 불필요 | 기본 도메인은 사용자에게 보이는 주소가 브랜드와 다름 | **필요** (Amplify 주소 확정 후) |
| D-13 | 스택 구성과 운영 보호 | **단일 SAM/CloudFormation 스택.** `ReportApi`/`ReportFunction` 불변. `MemberApi`에만 JWT Authorizer. `UserPool`과 `Table`에 `Retain`과 `UpdateReplacePolicy: Retain`. 스택 종료 보호 기록. 공개 먼저, 회원은 후속 업데이트. `verifyBuild`의 여러 함수 지원 (1절) | 스택 정책 도입 여부, 종료 보호 설정 절차, 회원 리소스를 조건부로 둘지, 배포 주체 정책에 필요한 권한 정의, `Retain` 후 남은 리소스 정리 절차 | 한 번의 배포, 공유 파라미터 | 템플릿 테스트 개정 필요. 스택 삭제가 사용자 데이터 위험과 같은 단위 | **필요** (남은 부분) |
| D-14 | 동의 문구와 버전 관리 | 없음 | 문구 본문은 이 설계가 정하지 않음. 버전은 문자열(`storage-v1`, `analysis-v1`)과 서버의 최소 버전으로 관리. 최소 버전 상승 시 기존 동의는 재동의 전까지 새 목적에 쓰지 않음. 로그인 이동 전 안내 문구(2.7)도 포함 | 문구 변경 이력 보존 | 문구 작성은 별도 작업 | **필요** (문구 본문) |
| D-15 | 저장 동의 철회 시 AI 분석 동의 자동 철회 | 없음 | 자동 철회하지 않는다. 두 동의는 독립. 어차피 `AI_ANALYSIS`는 저장 동의 없이는 거짓 | 요구사항 3.11, 13.8과 일치. 상태 변경 부작용 없음 | 재동의 시 이전 AI 동의가 그대로 살아 있는 것으로 보일 수 있어 안내 필요 | **필요** (정책 확정) |
| D-16 | 호출 한도와 사용자별 AI 사용량 제한 | 사용자별 AI 사용량 제한은 **3단계** 범위다 (15절) | 스테이지 기본 10/초(버스트 20), AI 경로 0.5/초(버스트 2), `MemberReportFunction` 예약 동시성은 선택 파라미터(모두 추천값). **사용자별 제한 방식은 미정.** 사용량 카운터는 DynamoDB 쓰기가 필요한데 `MemberReportFunction`은 읽기만 허용하는 원칙과 충돌한다. 해결안(카운터 전용 함수, `MeFunction` 사전 호출 등)을 정해야 한다 | 단순. 기존 방식과 일관 | 스로틀은 API 전체 단위라 한 사용자가 정상 사용자를 밀어낼 수 있음. best-effort이며 하드 비용 상한이 아님 | **필요** (사용자별 한도 방식과 권한 모델) |
| D-17 | 아키타입 질문, 카드 배정, 운세 카드 선정, 기능 간 데이터 전달 | 없음 | 이 설계가 다루지 않음. 저장 계약은 `cardId`와 시각만 | 결정과 독립 | 해석 기능이 아직 없음 | 후속 설계에서 결정 |
| D-18 | 멱등 키 헤더(`Idempotency-Key`) | **초기 범위에서 제외** (9.9) | 없음. 재도입 시 항목 종류 하나가 늘어난다 | | 중복 기록 가능성(아키타입, 운세) | 닫힘 (재도입 시 새 결정) |
| D-19 | 클라이언트 제출 값의 서버 검증 | `mission.origin`, `fortune.cardId`는 검증 없이 신뢰하거나 개인화 근거로 쓰지 않는다 (7.4) | `mission.cardId`, `category`, `difficulty`도 서버가 만든 값인지 확인할 수단이 없다(미션과 운세 생성 방식이 미정). 확인 방식은 D-08, D-17에 의존 | 자기 데이터에 대한 오염만 가능 | 서버가 정한 값이 생기면 `origin`을 서버 발급 값으로 바꿀 수 있다 | **필요** (미션·운세 설계 후) |
| D-20 | 게스트에서 회원으로의 데이터 이전, 팝업 인증 | 1단계는 이전하지 않는다. 리다이렉트 전 안내 (2.7) | 팝업 인증, 현재 세션 데이터의 선택적 이전 (후속, 단계 미정) | 게스트 결과 보존 | 팝업 차단과 모바일 동작, 이전 가능한 데이터의 서버 검증 | 후속 |
| D-21 | `TOMB`와 요구사항 14.7 | `TOMB`의 내용(`sub`, `deletedAt`, `expiresAt`만)과 목적(만료 전 JWT 재사용 차단 한정), TTL 자동 만료, 중복 작업이 덮어쓰지 않음 (4.3.1-A, 9.6.8). **요구사항 14.7은 완화하지 않았다** | **`TOMB`를 14.7의 예외로 인정할지.** 인정하면 14.7에 예외 문구(필드, 목적, 기간 한정)를 승인 아래 추가한다. 인정하지 않으면 9.6.8의 대안 중에서 고른다 | 삭제된 계정의 토큰 재사용과 계정 부활을 막는다 | 14.7의 "남지 않는다"와 어긋난다. 인정하지 않을 때의 대안(Cognito 조회, 짧은 토큰)은 비용이 늘거나 차단이 약하다 | **필요**. 결정 전에는 계정 삭제 기능을 배포할 수 없다 |

### 12.1 검증이 필요한 동작 (확인하지 못한 것은 사실로 쓰지 않는다)

| ID | 항목 | 알고 있는 것 | 확인하지 못한 것 | 검증 방법 | 대안 |
|---|---|---|---|---|---|
| V-M1 | HTTP API JWT Authorizer가 Cognito 액세스 토큰을 받는가 | Cognito 액세스 토큰에는 `aud`가 없고 `client_id`가 있다. HTTP API의 JWT Authorizer가 `client_id`를 대상 확인에 쓰는 것으로 알고 있다 | 실제 동작 | 배포 후 실제 액세스 토큰으로 호출 | 안 되면 ID 토큰을 보내는 방식(`aud`)으로 바꾸되 Lambda에서 `token_use`를 `id`로 확인하도록 조정 |
| V-M2 | `MemberApi`의 `OPTIONS`, `401`, `429`, 게이트웨이 응답의 CORS 헤더 | 공개 API의 V2와 같은 의문이 있다 | HTTP API가 Authorizer 거부 응답에 CORS 헤더를 붙이는가 | 배포 후 `curl -i -H "Origin: ..."`와 브라우저에서 확인 | 붙지 않으면 브라우저가 상태 코드를 못 읽는다. 프론트엔드는 네트워크 오류로 처리하고 만료 감지를 토큰 만료 시각으로 보완 |
| V-M3 | `TransactWriteItems`에서 `ConditionCheck`와 `Put`/`Update`/`Delete`의 조합 | 서로 다른 항목에 대해 한 트랜잭션에 넣을 수 있고, 같은 항목에 두 작업은 불가로 알고 있다. 존재하지 않는 `TOMB`를 `ConditionCheck`(`attribute_not_exists`)로 확인하는 구성이 동작하는 것으로 알고 있다 | 설계한 구성 전체(`META` 생성 + 이력 + `TOMB` 부재 확인, 마지막 정리 트랜잭션) | `InMemoryRecordStore`의 동등 테스트와 배포 후 통합 테스트 | 조합이 동작하지 않으면 쓰기 직전 `META`를 강한 일관성으로 읽고 쓰기 직후 다시 읽어 철회가 끼어들었는지 확인하는 방식으로 완화한다(원자성은 약해진다. 이 경우 설계를 다시 검토) |
| V-M4 | DynamoDB TTL 지연 | 삭제가 지연될 수 있다고 알고 있다 | 실제 지연 | 배포 후 관찰 | 조회 시 `expiresAt` 필터로 보완 (설계에 이미 포함). `TOMB`는 지연이 안전한 방향 |
| V-M5 | PITR의 복구 기간 속성 | CloudFormation에서 `RecoveryPeriodInDays`를 지정할 수 있는 것으로 알고 있다 | 현재 SAM과 `cfn-lint`에서 허용되는지 | `sam validate --lint` (PITR을 켜기로 결정한 경우에만 필요) | 지원하지 않으면 PITR 기본 기간이 적용되므로 D-05를 다시 검토 |
| V-M6 | 사용자 삭제 후 남은 액세스 토큰, `sub` 재사용 | `AdminDeleteUser` 후에도 이미 발급된 액세스 토큰은 만료 전까지 JWT 서명 검증을 통과한다고 알고 있다. 같은 이메일로 다시 가입하면 새 `sub`를 받는 것으로 알고 있다 | Cognito가 삭제된 사용자의 토큰을 즉시 거부하는지, `sub` 재사용 여부 | 배포 후 확인 | `TOMB`와 저장소 계층의 삭제 표식 확인으로 방어 (9.6). 이미 설계에 포함 |
| V-M7 | 스로틀 값의 소수 허용 | 공개 API의 V7과 같다 | 소수 허용 | `sam validate --lint` | 정수 1, 버스트 1 |
| V-M8 | Bedrock 직접 호출 모델과 계정 접근 | 공개 스택의 `Model_Verification`과 같다 | 3단계 배포 시점의 상태 | 기존 검증 스크립트를 재사용 | 같은 `ModelId` 파라미터 변경 |
| V-M9 | 단일 스택 변경 세트에서 공개 리소스가 교체되지 않는가 | 논리 ID와 속성을 바꾸지 않으면 교체되지 않는 것으로 알고 있다. `Globals`(`Function.Tags`, `HttpApi.Tags`)는 새 리소스에도 적용된다 | 실제 변경 세트의 내용 | 회원 리소스 추가 시 변경 세트를 만들어 `ReportApi`, `ReportFunction`, `ReportFunctionRole`의 변경 항목을 확인 | 교체가 있으면 원인(암묵적 속성 변경)을 찾아 되돌린다 |
| V-M10 | 스택 종료 보호의 설정과 `sam deploy`와의 관계 | CloudFormation에서 스택 단위 종료 보호를 켤 수 있는 것으로 알고 있다 | `sam deploy`가 이 설정을 어떻게 다루는지, 스택을 새로 만들 때의 절차 | 구현 단계에서 문서 확인과 배포 후 확인 | 별도 CLI 명령으로 설정하고 README에 적는다 |
| V-M11 | `verifyBuild`의 함수별 동작 비교 입력 | `MeFunction`이 인증 정보가 없는 요청을 AWS 호출 없이 거부할 수 있다고 가정한다 | 각 함수가 초기화 시 AWS 클라이언트를 만들지 않는지 | 구현 단계의 로컬 테스트 | 함수 초기화를 지연시키거나 import 검사만 수행 |
| V-M12 | 트랜잭션 충돌과 취소 사유 | 같은 항목을 다루는 동시 `TransactWriteItems`는 한쪽이 `TransactionCanceledException`(`TransactionConflict`)으로 취소되는 것으로 알고 있다. 취소 사유 목록과 `ReturnValuesOnConditionCheckFailure: ALL_OLD`로 현재 항목을 받을 수 있는 것으로 알고 있다 | `ConditionCheck`만 건 항목끼리도 충돌하는지, 사유에 `ALL_OLD` 값이 실제로 담기는지, 한 사용자의 동시 쓰기에서 충돌이 얼마나 나는지 | 배포 후 동시 요청 통합 테스트(삭제 시작과 쓰기의 경쟁 포함) | 사유에 현재 값이 없으면 실패 뒤 `META`를 `ConsistentRead`로 다시 읽어 응답만 고른다(안전 판정은 이미 트랜잭션이 했다). 충돌이 잦으면 재시도 횟수와 지터를 조정한다 |
| V-M13 | 트랜잭션 안의 upsert와 맵 키 조건 | `TransactWriteItems`의 `Update`가 항목이 없으면 만들고(upsert), 맵 속성의 한 키에 `SET`/`REMOVE`와 `attribute_not_exists(map.key)`, `size(map)` 조건을 쓸 수 있는 것으로 알고 있다. 조건식의 `IN` 목록도 같다 | 트랜잭션 안에서의 동작, `if_not_exists`와 맵 키 경로를 한 식에서 쓸 때의 제약 | 구현 단계의 `InMemoryRecordStore` 동등 테스트와 배포 후 확인 | 안 되면 `META`가 없을 때와 있을 때를 `Put`(조건부)과 `Update`의 두 경로로 나누고, `purges`를 별도 항목으로 옮기는 설계를 다시 검토한다 |

---

## 13. Testing Strategy (요약)

- **속성 기반(fast-check, `backend/`만)**: 동의 판정 함수 전수(3.2), 페이지 커서가 파티션 키를 담지 않음, **커서의 `sk`가 요청한 `kind` 접두사와 일치하지 않으면 거부**(다른 종류의 접두사, 다른 사용자 파티션처럼 보이는 값, 빈 값, 접두사만 같고 형식이 깨진 값), 입력 요청 스키마 검증(알 수 없는 필드 거부, 길이 한도), 미션 상태 전이 규칙(6.2.2 표의 모든 현재×요청 조합, 허용된 전이만 성공, 반복은 멱등), 로그 안전성(회원 핸들러 전 경로), 프롬프트 데이터 영역 격리(3단계, `activity_summary` 블록 포함), `computeExpiresAt`이 종류별 정책을 독립적으로 따름.
- **격리 테스트**: `InMemoryRecordStore`에 계정 A와 B를 만들어 모든 조회, 수정, 삭제, 내보내기, 추천, 리포트 경로를 서로의 ID로 호출해 어떤 데이터도 보이지 않음을 확인한다 (요구사항 4.12). 통합 경로(`{kind}`)를 모든 종류와 모든 메서드로 순회한다.
- **동의 시나리오 테스트**: 동의 없음, 저장만, 저장+분석, 분석만(저장 없음), 구버전 동의를 `STORE_RECORD`, `RULE_PERSONALIZATION`, `AI_ANALYSIS`, 조회, 삭제에 대해 기대 결과표로 단언한다. 저장 철회 `KEEP`와 `DELETE`, 분석 철회 후 AI 호출이 일어나지 않음(가짜 `BedrockPort` 호출 횟수 0)을 확인한다. **PATCH(미션 상태 변경, 피드백)를 포함한 모든 쓰기가 저장 동의 없이 거부**되는지 확인한다.
- **동의 경계 테스트(3.6)**: `listForPersonalization`이 동의가 부족하면 기록을 `Query`하지 않음(저장소 호출 횟수 0), `listForOwner`와 `listForPersonalization`의 분리, 프롬프트 빌더가 `AI_ANALYSIS`로 검증되지 않은 요약을 받지 못함(타입 테스트), 추천·리포트 모듈이 `OwnerReader`에 접근하지 못함(정적 테스트).
- **purge 테스트**: (1) 대량 삭제와 저장 동의 철회 후 삭제가 같은 `PENDING` `PURGE` 흐름과 같은 `202 { job }` 응답을 쓴다. (2) 진행 중(`META.purges`)에 목록, 단건 GET, PATCH 사전 읽기, POST 멱등 응답, 내보내기, 규칙 기반 추천 입력, AI 입력(`listForPersonalization`)이 모두 대상 기록을 반환하지 않는다. (3) `createdAt <= cutoff`인 기록만 가려지고 삭제되며, `cutoff` 뒤에 생성한 기록(같은 `sk`로 다시 만든 미션 포함)은 가려지지도 삭제되지도 않는다. (4) 같은 범위의 반복은 같은 작업을 반환하고, 다른 범위는 상한까지 동시에 허용하며, 상한을 넘으면 `409`다. (5) 완료 뒤 `META.purges` 키와 `PENDING` 항목이 사라진다. (6) 범위가 여러 페이지여도 모든 페이지를 처리한다. (7) `KEEP` 철회는 purge를 만들지 않고 기록을 개인화 입력에서만 제외한다.
- **계정 삭제 테스트**: 단계별 실패 주입(기록 삭제 중, Cognito 삭제 직후, 최종 정리 직전)마다 `PENDING` 항목이 남고 재시도로 완료된다. `DELETING` 중 `DELETE /me/account`를 뺀 모든 `/me/*`가 `409`다. 삭제 완료 뒤 `TOMB`가 있으면 `META`가 다시 만들어지지 않고 모든 `/me/*`가 `401`이다. `TOMB.expiresAt`이 토큰 최대 유효 시간보다 이르지 않다. `META` 없이도 계정 삭제 요청이 최소 `DELETING` `META`(4.3.1)를 만들어 처리된다. 같은 요청을 반복하면 같은 작업(`jobId`)과 현재 상태를 반환한다. 계정 삭제가 끝나면 그 사용자의 `PURGE` 작업이 남지 않는다.
- **삭제와 쓰기 경쟁 테스트 (3.7)**: 결정적 스케줄러로 단계 사이에 다른 요청을 끼워 넣을 수 있고 트랜잭션 직렬화와 `TransactionConflict`를 모사하는 `InMemoryRecordStore`로 시험한다. 삭제 시작을 쓰기의 앞, 사이, 뒤에 놓은 모든 순서에서 (a) 삭제 시작이 먼저면 쓰기가 실패하고 (b) 쓰기가 먼저면 삭제 완료 뒤 그 기록이 남지 않으며 (c) 삭제 완료 뒤에는 어떤 쓰기도 기록을 만들지 못한다. 쓰기 경로 추적표(3.7.4)의 모든 행(`putRecord`, `patchRecord`, `deleteRecord`, `beginPurge`, `setConsent` 첫 동의와 이후, `requestAccountDeletion`)을 `ACTIVE`, `DELETING`, `TOMB`, `META` 없음 상태에서 각각 호출해 기대 응답표와 대조한다. 정적 테스트가 쓰기 경로가 상태를 별도 읽기로 판정하지 않고 같은 요청의 조건으로 확인함과, `src/handlers`와 `src/member`에서 DynamoDB 쓰기가 `DynamoRecordStore`에서만 일어남을 확인한다.
- **`PENDING` 작업 테스트 (9.6)**: 같은 작업을 두 워커가 동시에 시작해도 한 워커만 임대를 얻어 실행한다. 임대가 만료되면 다른 워커가 인수하고 이전 워커의 쓰기는 `leaseOwner` 조건에서 실패한다. 작업이 여러 페이지(`LastEvaluatedKey`)로 나뉘어도 모두 처리하고, 중간 실패 뒤 재실행해도 결과가 같다. 앞쪽 작업이 반복 실패해도(백오프로 `nextAttemptAt`이 미래) 뒤쪽 작업이 같은 호출에서 실행된다. 연속 실패가 한도에 이르면 `NEEDS_ATTENTION`이 되고 `BACKOFF_CAP` 간격으로 계속 재시도하며 경보 조건(오류 종료)이 켜진다. `PENDING` 항목에는 `expiresAt`이 없다.
- **미션 버전 테스트 (6.2.2)**: 같은 `expectedVersion`으로 동시에 도착한 PATCH 중 하나만 성공하고 나머지는 `409 VERSION_CONFLICT`다. 성공 때마다 `version`이 정확히 1 올라간다. 새 미션은 `PROPOSED`, `version = 1`이다. 같은 상태와 같은 피드백의 재요청은 `200`이며 버전이 오르지 않는다. 피드백은 결과 상태가 `COMPLETED`일 때만 허용된다.
- **`TOMB` 테스트 (4.3.1-A, 9.6.7)**: 중복 최종 정리가 `TOMB`의 `deletedAt`, `expiresAt`을 바꾸지 않는다. `TOMB`에 허용 목록 밖의 속성이 쓰이지 않는다.
- **추천 테스트(2단계)**: `excludeCardIds`에 있는 카드가 결과에 없음(전수 22장 조합의 경계 포함), 운세 집계가 분야별 건수만 포함하고 카드 번호와 개별 시각이 없음, `mission.origin`과 `fortune.cardId`가 요약에 영향을 주지 않음(값을 바꿔도 요약이 같음).
- **템플릿 테스트**: 기존 `template.test.ts`는 1.5의 표대로 범위를 좁혀 공개 리소스 단언을 같은 강도로 유지한다. 신규 회원 템플릿 테스트는 5.2의 IAM 단언, 사용자 풀 설정(공개 클라이언트, 시크릿 없음, `PreventUserExistenceErrors`), **JWT Authorizer가 `MemberApi`에만 있고 `ReportApi`에는 없음**, CORS 와일드카드 없음, 회원 로그 그룹 보존 기간 14일 이하, 테이블의 TTL, **GSI 없음**, **PITR 비활성**, `UserPool`과 `Table`의 `DeletionPolicy`/`UpdateReplacePolicy`가 `Retain`, 삭제 보호, 삭제 스케줄이 1시간, 삭제 반복 실패 경보, 리전 문자열을 확인한다. `sam validate --lint`를 실행한다.
- **배포 검증 스크립트 테스트**: `verifyBuild`가 함수별 명세로 동작함, `ReportFunction` 명세의 결과가 기존과 같음(기존 `verifyBuild.test.ts` 무수정 통과), 한 함수의 실패가 전체를 실패시킴, `deploy.ts`가 어느 함수 검증이 실패해도 AWS 호출과 배포를 막음.
- **기존 호환성**: 11.5의 항목.
- **AWS 접근이 필요한 검증**: Cognito 로그인, JWT Authorizer, 실제 DynamoDB 동작, TTL, 계정 삭제 전 과정, 변경 세트 확인(V-M9)은 배포 후 수동 검증 항목이다. 구현 단계의 자동 테스트는 AWS 없이 실행된다.
- 프론트엔드: `memberClient`의 오류 정규화, 토큰이 `localStorage`나 쿠키에 쓰이지 않음, **`sessionStorage`가 `pkceStore.ts` 한 파일의 키 세 개에만 쓰임**, PKCE 값 생성(S256)과 `consume` 후 삭제, 성공과 실패(교환 실패, `state` 불일치, 오류 콜백)에서 모두 삭제됨, 로그인 이동 전 안내가 표시됨, 게스트 경로가 `Authorization` 헤더를 보내지 않음. 화면 수준 테스트는 후속 UI Spec 범위다.

### 13.1 이번 개정이 요구하는 속성과 검증 방법

| ID | 속성 | 검증 | 설계 절 |
|---|---|---|---|
| T-01 | 삭제 시작과 일반 쓰기가 동시에 실행되어도 삭제 완료 뒤 새로운 기록이 생기지 않는다 | 결정적 스케줄러 경쟁 테스트 | 3.7 |
| T-02 | 모든 회원 쓰기 경로가 `DELETING`과 `TOMB` 상태를 차단한다 | 3.7.4 추적표의 모든 행 × 상태 | 3.7.4 |
| T-03 | 동일한 계정 삭제 요청은 동일 작업을 반환한다 | 반복 호출 테스트 | 9.6.4 |
| T-04 | 같은 `PENDING` 작업이 여러 워커에 의해 중복 실행되지 않는다 | 동시 임대 획득 테스트 | 9.6.3 |
| T-05 | 페이지가 여러 개인 삭제 작업이 모든 페이지를 처리한다 | 작은 페이지 크기로 `LastEvaluatedKey` 순회 | 9.6.3, 9.6.4, 9.6.5 |
| T-06 | 반복 실패 작업이 뒤의 작업을 영구적으로 막지 않는다 | 앞 작업 실패 주입 + 뒤 작업 완료 확인 | 9.6.3 |
| T-07 | purge 범위와 `cutoff` 이후의 신규 기록을 구분한다 | `cutoff` 전후 기록으로 가림과 삭제 확인 | 3.6, 9.6.5 |
| T-08 | purge 중 단건 조회와 개인화 입력에서 삭제 대상이 노출되지 않는다 | 모든 읽기 경로 순회 | 3.6, 9.6.5 |
| T-09 | 미션의 동시 버전 갱신은 하나만 성공한다 | 동시 PATCH 테스트 | 6.2.2 |
| T-10 | `TOMB`가 중복 작업에 의해 덮어써지지 않는다 | 중복 최종 정리 테스트 | 9.6.7 |
| T-11 (추가) | `PENDING` 항목에 TTL 속성이 없어 미완료 작업이 소멸하지 않는다 | 항목 생성 함수 단위 테스트 | 9.6.2 |

이 속성은 AWS 없이 `InMemoryRecordStore`로 시험한다. DynamoDB 자체의 트랜잭션 충돌과 조건식 동작은 배포 후 확인한다(V-M3, V-M12, V-M13).

## 14. 요구사항 추적 요약

| 요구사항 | 설계 위치 | 단계 | 비고 |
|---|---|---|---|
| 1 게스트 접근 | 1.3, 2.7, 10.1, 11.5 | 1 | 1.9: 게스트 데이터를 자동 이전하지 않음 (2.7) |
| 2 회원가입, 로그인 | 2절 | 1 | 2.4: `META`는 첫 동의 저장 시 생성, 없으면 동의 없음으로 응답 (4.3.1) |
| 3 동의 | 3절, 3.6, 6.2, 9.2 | 1 | 3.7, 3.8, 3.10: `listForPersonalization`과 쓰기 함수 안에서 검증 |
| 4 접근 통제 | 2.4, 2.5, 4.4, 5절, 9.1 | 1 | 4.8: `MemberApi`에만 JWT Authorizer |
| 5 아키타입 기록 | 4.3.3, 6.2 | 1 | |
| 6 미션 이력 | 4.3.4, 6.2.2, 9.9 | 1 | 6.4의 전이 규칙은 추천안이며 "허용된 순서"와 표의 직행 전이가 충돌할 수 있어 **미결(D-08)**. 6.12~6.14(신규): 버전, 피드백, 멱등 (6.2.2) |
| 7 목표 | 4.3.5, 6.2 | 2 | 7.5의 **리포트 연결은 보류**: 저장 리포트가 초기 범위에서 빠졌으므로 `linkedReportId`를 두지 않는다 (4.3.5). 미션 연결만 제공 |
| 8 운세 이력 | 4.3.6, 6.2, 7.4 | 1 | `cardId`는 표시용이며 개인화 근거가 아님 |
| 9 추천 | 7절 | 2(규칙), 3(AI) | 9.2는 2단계, 9.3은 3단계 |
| 10 신년 리포트 | 8절 | 3 | 10.4: `records` 없이는 `POST /me/report`를 쓰지 않고 공개 `POST /report`로 안내. 10.9: 저장하지 않음 |
| 11 조회 | 6.1, 6.2 | 1 | 11.3: 페이지 분할과 커서 검증 |
| 12 내보내기, 삭제 | 6.2, 6.2.3, 6.3, 9.5, 9.6.5 | 1 | 12.7: purge 가림으로 즉시 제외 (3.6). 12.8: PITR 비활성으로 백업에 남지 않음 (9.8). 12.10, 12.11(신규): 기준 시각과 단건 접근 (3.6, 9.6.5) |
| 13 철회 | 3.5, 3.6, 9.6.5 | 1 | 13.13(신규): 철회 후 삭제의 기준 시각 |
| 14 계정 삭제 | 3.7, 9.6 | 1 | 14.5, 14.6: `TOMB`와 `PENDING` 작업 모델(확정). 14.10~14.12(신규): 삭제 중 차단, 쓰기 직렬화, 작업 비소멸. **14.7은 `TOMB`와 충돌하며 미결(D-21)**: 14.7을 완화하지 않았다 |
| 15 최소 수집, 로그 | 9.3, 9.4, 9.10 | 1 | |
| 16 보존 | 4.2, 9.7, 9.8 | 1 | **16.1~16.2의 값은 미확정(D-04).** 1단계 배포의 선행 조건. 16.7은 PITR 비활성으로 충족 |
| 17 공개와 회원 구분 | 1절, 6.4, 8.5, 11절 | 1 | 17.1~17.3: 공개 리소스 불변 (1.5) |
| 18 프론트엔드 | 10절 | 1 | |

**추적성 점검 결과**: 요구사항 1~18의 모든 항목이 설계 위치와 단계를 가진다. 개정으로 **비어 있는 요구사항은 없다.** 다음 세 곳은 요구사항이 허용하는 범위에서 좁혀진 것이므로 명시한다. (1) 요구사항 7.5(목표와 리포트의 연결): 저장 리포트가 초기 범위에서 빠져 **리포트 연결 부분만 후속**이다. (2) 요구사항 10.4: `records` 필수화로 "회원이 직접 입력한 회고만으로 Member_Report 요청" 경로는 제공하지 않고 "Public_Report 방식 안내"를 택한다(둘 중 하나를 고르는 요구이므로 충족). (3) 요구사항 6.4와 9.13 등 설계에 맡긴 세부는 추천안으로 남아 있다.

### 14.1 이번 개정의 요구사항과 설계 연결

| 요구사항 | 내용 | 설계 절 | 검증 |
|---|---|---|---|
| 6.12 | 기록 버전 비교와 동시 변경 시 하나만 성공 | 4.3.4, 6.2.2, 9.9 | T-09 |
| 6.13 | 피드백은 `COMPLETED` 상태에서만 | 4.3.4, 6.2.2 | 13절 미션 버전 테스트 |
| 6.14 | 같은 결과의 재요청은 멱등 | 6.2.2 | 13절 미션 버전 테스트 |
| 12.10 | 대량 삭제의 기준 시각과 처리 완료 전 제외 | 3.6, 6.2.3, 9.6.5 | T-07, T-08 |
| 12.11 | 단건 접근과 중복 생성 응답에서도 대상 기록을 노출하지 않음 | 3.6, 9.6.5 | T-08 |
| 13.13 | 철회 후 삭제도 요청 시각 이전 기록만 대상 | 3.5, 9.6.5 | T-07 |
| 14.6 | 삭제 실패 재시도와 진행 중 표시 | 9.6.2, 9.6.3, 9.6.6 | T-04, T-05, T-06 |
| 14.7 | 삭제 후 남는 데이터 | 4.3.1-A, 9.6.8 | T-10. **`TOMB` 예외는 미결(D-21)** |
| 14.10 | 삭제 중 회원 API 차단과 삭제 요청 재호출의 멱등 | 3.7, 9.6.4 | T-02, T-03 |
| 14.11 | 삭제 시작과 기록 쓰기의 직렬화 | 3.7 | T-01, T-02 |
| 14.12 | 끝나지 않은 삭제는 소멸하지 않음 | 9.6.2, 9.6.6, 9.6.7 | T-11, T-06 |

## 15. 단계별 구현 계획 (확정(설계 개정 지시): 3단계 구성. 각 단계의 선행 조건과 미결정은 이 설계가 정하지 않은 것이다)

### 15.1 단계 개요

| 단계 | 범위 | 활성 API | 생성 리소스 |
|---|---|---|---|
| **1단계** | 인증, 동의, 아키타입 기록, 미션 기록, 운세 기록, 조회, 내보내기, 삭제(개별, 일괄, 동의 철회 후 삭제, 계정 삭제) | `GET /me`, `PUT /me/consent/{kind}`, `/me/records/{kind}` 계열(`goal` 제외), `GET /me/export`, `DELETE /me/account` | Cognito, `MemberApi`, `MeFunction`, `AccountDeletionFunction`, DynamoDB, EventBridge, 경보 |
| **2단계** | 목표(`kind=goal` 활성화), 규칙 기반 개인화 추천 | `kind=goal`, `POST /me/recommendations` | 새 리소스 없음(`MeFunction` 확장) |
| **3단계** | AI 기반 추천, AI 신년 리포트, 사용자별 AI 사용량 제한 | `POST /me/recommendations/ai`, `POST /me/report` | `MemberReportFunction`, 그 역할과 로그 그룹, (사용량 제한의 저장소 변경은 D-16) |

**초기 범위에서 제외**: 저장 리포트 CRUD, `Idempotency-Key`. 게스트 데이터 이전과 팝업 인증은 후속(15.5).

### 15.2 1단계: 선행 조건과 미결정

선행 조건(결정이나 준비가 끝나야 구현이나 배포를 시작할 수 있다):

- **D-04 보존 기간**: 종류별 값이 확정되어야 한다. 값이 없으면 TTL을 쓸 수 없다. 후보는 13, 18, 24개월이다.
- **D-01 Cognito 설정**, **D-12 콜백과 로그아웃 URL**, **D-14 동의 문구 본문**(저장 동의와 AI 분석 동의 각각, 로그인 이동 전 안내 문구).
- **D-02의 남은 부분**: 요구사항 18.7과 Cognito 접근의 해석.
- **D-03 확정**, **D-05**(PITR 비활성 상태로 시작함을 수용하는지), **D-11**(재시도, 임대, 경보, purge의 수치. 작업 모델의 구조는 9.6으로 확정), **D-13**(스택 정책, 종료 보호 절차, 배포 주체의 권한 정의).
- **D-21 (계정 삭제 배포의 선행 조건)**: `TOMB`를 요구사항 14.7의 예외로 인정할지 사용자가 결정해야 한다. 결정 전에는 계정 삭제 기능을 배포할 수 없다. 구현과 테스트는 시작할 수 있다 (9.6.8).
- **D-08**: 미션 `PATCH`를 구현하기 전에 전이 표와 요구사항 6.4의 "허용된 순서"의 충돌(직행 허용 여부)을 사용자가 해소해야 한다 (6.2.2). 미션 기록을 저장하려면 분야와 난이도의 값 목록, 날짜 기준 시간대, 신규 미션의 초기 상태 `PROPOSED`와 `version` 초기값 1의 확인도 필요하다. 값 목록이 미정이면 현재 설계의 `^[a-z0-9-]{1,24}$` 검증으로 시작하되 이는 임시다.
- **구현 선행 작업**: `verifyBuild.ts`와 `deploy.ts`의 여러 함수 지원 (1.6), 템플릿 테스트의 범위 조정(1.5), 공개 스택 먼저 배포.
- **검증**: V-M1, V-M2, V-M3, V-M6, V-M9, V-M10은 배포 후 확인한다. V-M1과 V-M3이 실패하면 설계를 다시 검토한다.

미결정으로 남는 것(1단계 안에서 확정되지 않았다): 아키타입 질문과 카드 배정, 운세 카드 선정, 미션 콘텐츠(D-17), 소셜 로그인(D-06), 저장 동의 철회 시 분석 동의 자동 철회(D-15, 독립 관리가 기본), PITR 활성화(D-05).

완료 기준: 게스트 경로와 공개 `POST /report`가 변경 없이 동작한다(11.5). 두 계정 격리 테스트, 동의 시나리오 테스트, 삭제 단계별 실패 테스트, 템플릿 테스트가 통과한다. 배포 후 V-항목이 확인된다.

### 15.3 2단계: 선행 조건과 미결정

- 1단계가 배포되어 기록이 쌓일 수 있어야 한다.
- **D-07**: 규칙 기반 추천 알고리즘, 입력 범위, 코드표(`ReasonCode`), 운세 집계를 규칙에 쓸지, `excludeCardIds`의 후보 소진 처리.
- **D-10**: 목표 제목과 설명의 저장 여부, 목표 설명 Free_Text(요구사항 7.6).
- **D-08**: 분야와 난이도 값, 미션 콘텐츠 방식(추천이 어떤 미션을 만드는지).
- **D-17**: 카드와 미션이 연결되는 방식.
- 목표와 저장 리포트의 연결(요구사항 7.5)은 저장 리포트가 도입될 때까지 보류.

### 15.4 3단계: 선행 조건과 미결정

- 2단계의 `ActivitySummary`와 `listForPersonalization`이 있어야 한다 (3.6, 7.2).
- **D-09**: 리포트에 포함하는 기록 범위(목표 제목, 운세 집계), 기간 최대값, `POST /me/report`를 실제로 구현할지.
- **D-16**: 호출 한도 값과 **사용자별 AI 사용량 제한 방식**. 사용량 카운터에는 쓰기 권한이 필요하고, `MemberReportFunction`은 읽기만 허용하는 원칙과 충돌한다. 해결 방식이 정해지기 전에는 구현하지 않는다.
- **D-07**의 AI 부분: AI 검증 실패 시 폴백 정책.
- `Model_Verification`과 `verifyBuild`의 `MemberReportFunction` 명세 (1.6).
- 프롬프트 격리 테스트의 확장(13절), 로그 안전성 테스트.

### 15.5 후속(단계 미정)

| 항목 | 선행 조건 |
|---|---|
| 팝업 인증 | 팝업 차단과 모바일 동작 확인, D-02 재결정. 성공 시 `sessionStorage` 사용을 없앨 수 있다 |
| 현재 세션 데이터의 선택적 이전 | 팝업 인증, 저장 동의가 먼저 있을 것, 이전 가능한 데이터와 서버 검증 방식, 요구사항 1.9와 3.7의 재확인 |
| 저장 리포트 | D-10 재결정, 요구사항 10.9와 7.5 반영, 4.3.7 |
| PITR | D-05의 활성화 조건 충족 |
| 모든 종류를 시간순으로 합친 조회 | 필요가 생기면 GSI 도입을 재검토 (YAGNI) |
| 비활성 계정 처리 | SES 등 발송 수단 |

### 15.6 결정 항목별 선행 조건

1단계 구현에 필요한 결정과 1단계 배포에 필요한 결정을 구분한다. 결정이 나지 않았다고 설계의 안전 조건(직렬화, 임대, 멱등성, 기준 시각, TTL 금지, 동의 검증)을 빼지 않는다. 값만 설정으로 분리한다. 아래 분류는 이 문서의 제안이며 승인된 것이 아니다.

| ID | 항목 | 1단계 구현 착수 | 1단계 배포 | 2·3단계 | 비고 |
|---|---|---|---|---|---|
| D-01 | 토큰 유효 시간과 `TOMB` 유지 여유 | 일부 선행: 토큰 유효 시간은 템플릿과 `TOMB.expiresAt` 계산의 입력 | 선행 | 해당 없음 | 나머지 Cognito 설정은 파라미터로 둘 수 있다 |
| D-04 | 기록 보존 기간 | 불필요(`RetentionPolicy`를 주입하고 테스트는 임의 값) | 선행(값이 없으면 TTL을 쓸 수 없다) | 해당 없음 | 운영 기본값을 코드에 두지 않는다 (4.2) |
| D-05 | PITR 활성화 조건 | 불필요 | 선행: PITR 비활성으로 시작함을 수용하는 확인 | 해당 없음 | 활성화는 재삭제 절차가 생긴 뒤 (9.8) |
| D-08 | 미션 상태 전이의 최종 정책과 시간대 | **선행**: 미션 `PATCH`. 전이 표와 요구사항 6.4의 충돌 해소 (6.2.2). 다른 기록 종류는 착수 가능 | 선행 | 해당 없음 | 신규 미션 초기 상태와 `version` 초기값도 확인 |
| D-11 | `PENDING`의 재시도, 경보, 보존 수치 | 불필요(수치는 설정으로 분리하고 안전 조건은 구현) | 선행(수치와 경보) | 해당 없음 | 구조는 확정 (9.6). 남은 검토는 12절 D-11 |
| D-13 | 단일 스택 운영 보호 세부 | 불필요 | 선행(스택 정책, 종료 보호 절차, 배포 주체의 권한 정의) | 해당 없음 | 12절 D-13 |
| D-16 | 사용자별 AI 사용량 제한 | 불필요 | 불필요 | **3단계 선행** | 1단계에는 AI가 없다 |
| D-19 | 클라이언트 제출 값의 검증 범위 | 불필요(형식과 범위 검증만으로 시작) | 불필요 | **2단계 선행**: 개인화 입력으로 쓰기 전 | 7.4의 신뢰하지 않는 값 규칙은 1단계부터 적용 |
| D-21 | `TOMB`와 요구사항 14.7 | 불필요(구현과 테스트는 가능) | **계정 삭제 기능 배포의 선행** | 해당 없음 | 결정 전에는 계정 삭제를 배포할 수 없다 (9.6.8) |
