# Requirements Document

## Introduction

ARCANA는 타로를 중심으로 사용자의 자기 성찰과 목표 설정을 돕는 웹 서비스다. 현재 프론트엔드(React 19, TypeScript, Vite 8)는 네 기능을 "준비 중" 화면으로만 연결한다. 이 Spec은 AWS 서버리스 백엔드와 AI 신년 리포트 기능을 추가하기 위한 요구사항을 정의한다.

범위와 가정은 다음과 같다.

- 이번 Spec 단계에서는 문서(requirements, design, tasks)만 작성한다. AWS 리소스를 만들지 않고 프론트엔드 코드를 수정하지 않는다.
- AWS 리전은 `us-east-1`(미국 동부, 버지니아 북부)로 확정한다. 서울 리전 `ap-northeast-2`는 쓰지 않는다. SAM 배포, API Gateway, Lambda, Bedrock, CloudWatch 모두 `us-east-1`을 기준으로 한다.
- Bedrock 모델은 `us-east-1`에서 직접 호출할 수 있는 모델을 우선 검토한다. 교차 리전 추론(inference profile)은 사용하지 않는다.
- 백엔드는 프론트엔드 `src/`와 분리된 `backend/` 디렉터리와 인프라 코드로 구성한다.
- MVP의 백엔드는 AI 신년 리포트 Lambda 하나다. Bedrock은 이 기능에만 사용한다.
- 아키타입, 미션, 타로 운세는 초기에 정적 데이터와 일반적인 백엔드 로직(또는 프론트엔드 계산)으로 구현한다. Bedrock을 쓰지 않는다.
- 투표, 익명 피드백, DynamoDB는 MVP 범위에서 제외한다. 이 Spec은 해당 API, 데이터 모델, 테이블을 정의하지 않는다. 저장이 필요한 사용 사례가 확정되면 별도 Spec으로 다룬다.
- CORS는 로컬 개발 출처와 향후 Amplify의 `feature/taro` 배포 출처만 허용한다. 실제 Amplify 주소는 배포 후에 확정하며, 그 전에는 배포 파라미터를 로컬 출처만으로 둔다.
- 인프라 관리 도구는 AWS SAM을 권장안으로 삼는다. 선정 이유와 Lambda, API Gateway 배포 구조는 design.md에 설명한다.
- 기존 `product.md`와 `tech.md` steering은 AWS와 Bedrock을 "하지 않는 것"으로 적고 있으므로, 구현 단계에서 갱신한다.

## Glossary

- **ARCANA_Frontend**: `src/`에 있는 React 19 + TypeScript + Vite 8 웹 애플리케이션.
- **Backend**: `backend/` 디렉터리의 TypeScript Lambda 함수와 공용 코드의 총칭.
- **Infra_Template**: AWS SAM 템플릿(`template.yaml`)과 배포 설정. 모든 AWS 리소스를 코드로 정의한다.
- **Target_Region**: AWS 리전 `us-east-1`.
- **API**: Amazon API Gateway HTTP API. Target_Region에 배포한다.
- **Report_Function**: AI 신년 리포트를 생성하는 AWS Lambda 함수. MVP의 유일한 Lambda다.
- **Bedrock_Model**: Target_Region에서 직접 호출 가능한 Amazon Bedrock 파운데이션 모델.
- **Foundation_Model_Id**: Bedrock 파운데이션 모델 ID(예: `provider.model-name-v1:0` 형식). 추론 프로필 ID와 ARN은 포함하지 않는다.
- **Inference_Profile_Reference**: 시스템 정의 추론 프로필 ID(`us.`, `global.` 등 접두사), 추론 프로필 ARN, 애플리케이션 추론 프로필을 가리키는 모든 값.
- **Foundation_Model_Arn**: Target_Region의 Bedrock_Model을 가리키는 ARN(`arn:aws:bedrock:us-east-1::foundation-model/<Foundation_Model_Id>`).
- **Model_Verification**: Bedrock_Model이 Target_Region에서 직접(on-demand) 호출 가능하고 계정 접근이 허용되었는지 배포 전에 확인하는 검증 단계.
- **Gateway_Throttle_Response**: API Gateway의 스로틀링이 만든 `429` 응답. API Gateway 기본 응답을 쓰며 Lambda를 거치지 않는다.
- **Model_Throttle_Response**: Report_Function이 Bedrock throttling을 감지해 반환하는 `429` 응답. `Retry-After` 헤더를 포함한다.
- **Model_Config**: 모델 ID, 최대 출력 토큰 수, temperature, Bedrock 호출 제한 시간 등 모델 호출 설정값의 묶음. 코드 상수가 아니라 배포 파라미터와 Lambda 환경 변수로 관리한다.
- **Report_Request**: 신년 회고 입력. 올해의 성과, 아쉬움, 새해 목표 텍스트를 포함한다.
- **Field_Max_Length**: Report_Request의 필드 하나가 가질 수 있는 최대 글자 수. 값은 design.md에서 확정한다.
- **Total_Max_Length**: Report_Request의 세 필드 글자 수 합계의 최대값. 값은 design.md에서 확정한다.
- **Report_Result**: Bedrock_Model이 생성한 회고 분석, 목표 추천, 실천 과제를 담은 응답.
- **Allowed_Origin**: CORS가 허용하는 프론트엔드 출처. 로컬 개발 출처(`http://localhost:5173`)와 Amplify의 `feature/taro` 배포 출처로 한정한다.
- **Log_Sink**: Amazon CloudWatch Logs의 Lambda 로그 그룹.
- **Hosting**: AWS Amplify Hosting에서 ARCANA_Frontend를 배포하는 앱.
- **Budget_Alert**: AWS Budgets의 비용 알림.
- **Source_Rules_Test**: `src/test/sourceRules.test.ts`. 프론트엔드 소스의 금지 문자열을 검사한다.
- **Work_Branch**: Git 브랜치 `feature/taro`.

## Requirements

### Requirement 1: Git 브랜치 운영

**User Story:** 팀 구성원으로서, 모든 ARCANA 변경이 `feature/taro`에서만 이루어지길 원한다. 그래야 `main`이 보호된다.

#### Acceptance Criteria

1. THE Backend SHALL 모든 커밋을 Work_Branch에서 만든다.
2. THE Hosting SHALL Work_Branch만 연결한다.
3. THE Infra_Template SHALL 배포 대상 브랜치로 Work_Branch 외의 값을 포함하지 않는다.
4. IF 현재 Git 브랜치가 Work_Branch가 아니면, THEN THE Backend SHALL 배포 스크립트 실행을 거부하고 오류를 출력한다.

### Requirement 2: 백엔드 구조와 인프라 코드

**User Story:** 개발자로서, 백엔드와 인프라를 코드로 관리하고 싶다. 그래야 같은 환경을 반복해서 만들고 팀이 유지보수할 수 있다.

#### Acceptance Criteria

1. THE Backend SHALL `backend/` 디렉터리에 두고 ARCANA_Frontend의 `src/`와 분리한다.
2. THE Infra_Template SHALL API, Report_Function, 로그 그룹, IAM 역할, Budget_Alert를 정의한다.
3. THE Infra_Template SHALL 모든 리소스를 Target_Region에 배포하도록 지정한다.
4. THE Infra_Template SHALL `ap-northeast-2`를 리소스와 배포 설정에 사용하지 않는다.
5. THE Backend SHALL TypeScript로 작성하고 esbuild로 번들한다.
6. THE Backend SHALL 비밀 값과 AWS 자격 증명을 소스 코드에 포함하지 않는다.
7. WHEN 개발자가 ARCANA_Frontend 빌드를 실행하면, THE ARCANA_Frontend SHALL Backend 코드의 영향 없이 빌드된다.
8. THE Backend SHALL 자체 `package.json`, `tsconfig.json`, 테스트 설정을 가진다.
9. THE Infra_Template SHALL DynamoDB 테이블을 정의하지 않는다.

### Requirement 3: AI 신년 리포트 생성

**User Story:** 사용자로서, 올해 회고를 입력하면 분석과 새 목표, 구체적인 실천 과제를 받고 싶다. 그래야 새해 목표를 구체화할 수 있다.

#### Acceptance Criteria

1. WHEN API가 유효한 Report_Request와 함께 `POST /report`를 받으면, THE Report_Function SHALL Bedrock_Model을 호출해 Report_Result를 생성한다.
2. THE Report_Result SHALL 회고 분석, 새 목표 추천 목록, 실천 과제 목록을 포함한다.
3. THE Report_Function SHALL 입력한 성과와 아쉬움을 근거로 회고를 분석한다.
4. THE Report_Function SHALL 입력한 새해 목표를 근거로 목표를 추천하고 각 목표에 실천 과제를 연결한다.
5. THE Report_Function SHALL Bedrock_Model에게 구조화된 JSON 응답을 요청한다.
6. IF Bedrock_Model 응답이 Report_Result 형식에 맞지 않으면, THEN THE Report_Function SHALL 응답을 사용자에게 전달하지 않고 `502` 상태와 일반 오류 코드를 반환한다.
7. IF Bedrock 호출이 시간 초과되거나 Bedrock 서비스 오류로 실패하면, THEN THE Report_Function SHALL `503` 상태와 재시도 안내 코드를 반환한다.
8. THE Report_Function SHALL Bedrock 호출 제한 시간을 Lambda 제한 시간보다 짧게 설정한다.
9. THE Report_Function SHALL 사용자 입력을 모델 지시문과 구분되는 데이터 영역에 넣어 지시문 삽입을 완화한다.
10. THE Report_Function SHALL 한국어로 Report_Result를 생성한다.

### Requirement 4: 입력 유효성 검사와 길이 제한

**User Story:** 운영자로서, 모든 API 입력이 검증되길 원한다. 그래야 오류와 비용 악용을 줄일 수 있다.

#### Acceptance Criteria

1. THE Backend SHALL 모든 API 요청 본문을 스키마로 검증한다.
2. THE Backend SHALL 요청 본문 크기를 16KB 이하로 제한한다.
3. THE Backend SHALL Report_Request의 성과, 아쉬움, 새해 목표 필드를 각각 1자 이상 Field_Max_Length 이하로 제한한다.
4. IF 요청이 스키마를 위반하면, THEN THE Backend SHALL `400` 상태와 필드별 오류 코드를 반환하고 입력 원문을 응답에 되풀이하지 않는다.
5. IF 요청 `Content-Type`이 `application/json`이 아니면, THEN THE Backend SHALL `415` 상태를 반환한다.
6. IF 본문이 JSON으로 해석되지 않으면, THEN THE Backend SHALL `400` 상태를 반환한다.
7. THE Backend SHALL 스키마에 정의되지 않은 추가 필드를 거부한다.
8. IF 요청 본문 크기가 제한을 넘으면, THEN THE Backend SHALL `413` 상태를 반환한다.
9. THE Backend SHALL Report_Request의 세 필드 글자 수 합계를 Total_Max_Length 이하로 제한한다.
10. THE Backend SHALL Field_Max_Length와 Total_Max_Length를 모두 적용하고, 둘 중 하나라도 넘으면 요청을 거부한다.
11. THE Backend SHALL Total_Max_Length를 Field_Max_Length의 세 배보다 작게 정한다.
12. THE Backend SHALL 글자 수를 공백 포함 유니코드 코드 포인트 수로 센다.
13. IF 필드 하나가 Field_Max_Length를 넘거나 글자 수 합계가 Total_Max_Length를 넘으면, THEN THE Report_Function SHALL Bedrock을 호출하지 않고 `400` 상태와 초과 항목을 가리키는 오류 코드를 반환한다.
14. THE ARCANA_Frontend SHALL 같은 Field_Max_Length와 Total_Max_Length를 입력 단계에서 검증하고 초과 시 요청을 보내지 않는다.
15. THE Backend SHALL Lambda에서 프론트엔드 검증과 무관하게 같은 제한을 다시 검증한다.
16. THE Backend SHALL 두 제한 값을 하나의 공유 설정 파일에 정의해 프론트엔드와 Lambda가 같은 값을 쓰게 한다.
17. THE Backend SHALL Field_Max_Length와 Total_Max_Length를 Design 단계에서 Bedrock_Model의 입력 토큰 예산과 Model_Config의 최대 출력 토큰 수를 고려해 확정한다.

### Requirement 5: 개인정보와 로그

**User Story:** 사용자로서, 내 회고 내용과 AI 응답이 저장되거나 로그에 남지 않길 원한다. 그래야 안심하고 솔직하게 쓸 수 있다.

#### Acceptance Criteria

1. THE Report_Function SHALL Report_Request와 Report_Result를 어떤 영구 저장소에도 저장하지 않는다.
2. THE Backend SHALL Report_Request, Bedrock 요청, Bedrock 응답, Report_Result의 원문을 Log_Sink에 기록하지 않는다.
3. THE Backend SHALL 로그에 요청 ID, 경로, 상태 코드, 처리 시간, 오류 코드, 입력 글자 수만 기록한다.
4. THE Backend SHALL 오류 객체를 로그에 기록할 때 오류 이름과 코드만 남기고 메시지 본문을 제외한다.
5. THE Infra_Template SHALL Log_Sink 보존 기간을 30일 이하로 설정한다.
6. THE Infra_Template SHALL API Gateway 접근 로그에 요청 본문과 응답 본문을 포함하지 않는다.
7. THE Infra_Template SHALL Bedrock 모델 호출 로깅을 켜지 않는다.
8. THE ARCANA_Frontend SHALL 회고 입력과 Report_Result를 `localStorage`, `sessionStorage`, 쿠키에 저장하지 않는다.

### Requirement 6: CORS와 접근 제어

**User Story:** 운영자로서, 승인된 출처만 API를 호출하길 원한다.

#### Acceptance Criteria

1. THE API SHALL CORS 허용 출처를 Allowed_Origin 목록으로 한정하고 와일드카드(`*`)를 쓰지 않는다.
2. THE API SHALL `POST /report`를 유일한 업무 경로로 정의한다.
3. THE API SHALL CORS 사전 요청(`OPTIONS`)을 API Gateway의 CORS 설정으로 처리하고 Report_Function을 호출하지 않는다.
4. THE API SHALL CORS 허용 메서드를 `POST`와 `OPTIONS`로 한정한다.
5. THE API SHALL CORS 허용 헤더를 `Content-Type`으로 한정한다.
6. THE Infra_Template SHALL Allowed_Origin 목록을 배포 파라미터로 받는다.
7. THE Infra_Template SHALL Allowed_Origin 기본값을 `http://localhost:5173`으로 둔다.
8. WHEN Amplify의 `feature/taro` 배포 주소가 확정되면, THE Infra_Template SHALL 그 주소를 배포 파라미터로 추가해 Allowed_Origin에 포함한다.
9. THE API SHALL 정의된 경로 외의 요청에 `404` 상태를 반환한다.
10. THE Backend SHALL AWS 자격 증명과 Bedrock 호출을 ARCANA_Frontend에 노출하지 않는다.
11. THE API SHALL CORS `exposeHeaders`에 `Retry-After`를 포함해 브라우저의 ARCANA_Frontend가 이 헤더를 읽을 수 있게 한다.
12. THE API SHALL CORS `exposeHeaders`에 `Retry-After` 외의 헤더를 포함하지 않는다.

### Requirement 7: 최소 권한

**User Story:** 보안 담당자로서, Lambda가 필요한 권한만 갖길 원한다.

#### Acceptance Criteria

1. THE Infra_Template SHALL Report_Function에 전용 IAM 실행 역할을 부여한다.
2. THE Infra_Template SHALL Report_Function의 Bedrock 권한을 `bedrock:InvokeModel` 하나로 한정한다.
3. THE Infra_Template SHALL Bedrock 권한의 리소스를 직접 호출할 Bedrock_Model의 Foundation_Model_Arn 하나로 한정한다.
4. THE Infra_Template SHALL Inference_Profile_Reference와 다른 리전의 모델 ARN을 Bedrock 권한에 포함하지 않는다.
5. THE Infra_Template SHALL IAM 정책에 `Resource: "*"`를 사용하지 않는다. 로그 전달 등 서비스가 요구하는 경우는 예외로 한다.
6. THE Infra_Template SHALL Report_Function에 DynamoDB와 S3 접근 권한을 부여하지 않는다.

### Requirement 8: 요청 제한과 비용 악용 방지

**User Story:** 운영자로서, 공개 API가 비용 폭탄이 되지 않길 원한다.

#### Acceptance Criteria

1. THE API SHALL 스테이지 수준에서 초당 요청 수와 버스트 한도를 제한한다.
2. THE API SHALL `POST /report` 경로에 스테이지 기본값보다 낮은 별도 제한을 적용한다.
3. IF 요청이 API Gateway 제한을 초과하면, THEN THE API SHALL API Gateway 기본 응답으로 `429` 상태를 반환한다(Gateway_Throttle_Response).
4. THE Infra_Template SHALL Report_Function의 예약 동시성을 설정하고, 계정의 동시 실행 할당량 안에서 설정 가능한 값인지 설계 단계에서 검토한다.
5. IF Report_Function이 동시성 제한으로 호출되지 못하면, THEN THE API SHALL 클라이언트에 `429` 또는 `503` 상태를 반환한다.
6. THE Report_Function SHALL Model_Config의 최대 출력 토큰 수를 Bedrock 호출에 설정한다.
7. THE Report_Function SHALL Bedrock 입력 토큰이 한도를 넘지 않도록 Report_Request 글자 수 합계를 제한한다.
8. IF Bedrock이 호출 제한(throttling) 오류를 반환하면, THEN THE Report_Function SHALL Model_Throttle_Response를 반환한다.
9. THE Report_Function SHALL Bedrock 호출을 재시도하지 않거나 최대 1회로 제한한다.
10. THE Infra_Template SHALL Report_Function의 메모리와 제한 시간을 명시한다.
11. THE Backend SHALL 요청자 IP 원문을 저장하지 않는다.
12. THE Model_Throttle_Response SHALL `Retry-After` 헤더에 재시도까지 기다릴 초 단위 정수를 담는다.
13. THE Model_Throttle_Response SHALL JSON 본문에 오류 코드 `MODEL_THROTTLED`를 담고 요청 입력이나 모델 응답 내용을 담지 않는다.
14. THE API SHALL Gateway_Throttle_Response에 `Retry-After` 헤더를 추가하지 않고 응답 본문을 바꾸지 않는다.
15. THE API SHALL HTTP API 유형을 유지하고 REST API 유형으로 바꾸지 않는다.

### Requirement 9: 모델 설정 관리

**User Story:** 개발자로서, 코드를 고치지 않고 모델과 생성 설정을 바꾸고 싶다. 그래야 모델 교체와 비용 조절이 쉽다.

#### Acceptance Criteria

1. THE Infra_Template SHALL Model_Config의 각 값을 배포 파라미터로 받아 Report_Function 환경 변수로 전달한다.
2. THE Report_Function SHALL 모델 ID를 소스 코드에 하드코딩하지 않는다.
3. THE Report_Function SHALL 최대 출력 토큰 수, temperature, Bedrock 호출 제한 시간을 Model_Config에서 읽는다.
4. IF Model_Config 값이 누락되었거나 유효 범위를 벗어나면, THEN THE Report_Function SHALL 초기화 시 오류를 내고 Bedrock을 호출하지 않는다.
5. THE Report_Function SHALL Model_Config의 모델 ID로 Foundation_Model_Id만 허용한다.
6. IF 모델 ID가 `us.` 또는 `global.` 접두사를 가지면, THEN THE Report_Function SHALL 초기화 시 그 값을 거부하고 Bedrock을 호출하지 않는다.
7. IF 모델 ID가 ARN 형식(`arn:`으로 시작)이거나 애플리케이션 추론 프로필을 가리키면, THEN THE Report_Function SHALL 초기화 시 그 값을 거부하고 Bedrock을 호출하지 않는다.
8. THE Infra_Template SHALL 같은 규칙으로 배포 파라미터의 모델 ID를 검증하고 Inference_Profile_Reference이면 배포를 거부한다.
9. WHEN 개발자가 배포를 실행하기 전에, THE Backend SHALL Model_Verification을 실행해 Bedrock_Model이 Target_Region에서 직접 호출 가능한지 확인한다.
10. IF Model_Verification이 실패하면, THEN THE Backend SHALL 배포를 중단하고 실패 이유를 출력한다.
11. THE Infra_Template SHALL 모델 ID를 바꿔도 IAM 권한이 새 Foundation_Model_Arn으로 함께 갱신되도록 같은 파라미터에서 만든다.
12. THE Backend SHALL 선택한 모델의 Target_Region 직접 호출 가능 여부와 계정 접근 활성화 절차를 `backend/README.md`에 문서화한다.

### Requirement 10: 비용 알림과 모니터링

**User Story:** 운영자로서, 비용과 오류를 빨리 알고 싶다.

#### Acceptance Criteria

1. THE Infra_Template SHALL 월 예산을 정의하고 예산의 50%, 80%, 100% 도달 시 이메일 알림을 보내는 Budget_Alert를 만든다.
2. THE Infra_Template SHALL 알림 이메일 주소를 배포 파라미터로 받는다.
3. THE Infra_Template SHALL Lambda 오류와 API `5XX` 비율에 대한 CloudWatch 경보를 만든다.
4. THE Report_Function SHALL Bedrock 호출 수, 실패 수, 제한(throttling) 수를 사용자 지정 지표로 기록하되 요청 내용은 지표 차원에 넣지 않는다.

### Requirement 11: 프론트엔드 연동 준비

**User Story:** 프론트엔드 개발자로서, 안전하게 API를 연결하고 싶다. 그래야 기존 테스트가 유지된다.

#### Acceptance Criteria

1. THE ARCANA_Frontend SHALL API 호출 코드를 `src/api/` 한 폴더에 모은다.
2. THE ARCANA_Frontend SHALL API 기본 주소를 Vite 환경 변수 `VITE_API_BASE_URL`로 받고 소스에 하드코딩하지 않는다.
3. THE ARCANA_Frontend SHALL 브라우저에 AWS 자격 증명과 모델 ID를 포함하지 않는다.
4. WHEN API 연결 작업이 시작되면, THE Source_Rules_Test SHALL `fetch(`와 `import.meta.env`를 `src/api/` 폴더에서만 허용하도록 조정된다.
5. THE Source_Rules_Test SHALL `src/api/` 밖의 `src/` 파일에서 `fetch(`, `XMLHttpRequest`, `import.meta.env`, `framer-motion`을 계속 금지한다.
6. THE Source_Rules_Test SHALL `src/` 전체에서 `bedrock`과 `\baws\b` 문자열을 계속 금지한다.
7. THE Source_Rules_Test SHALL `amplify` 문자열을 `src/` 전체에서 계속 금지한다.
8. WHEN `npm run test`, `npm run lint`, `npm run build`를 실행하면, THE ARCANA_Frontend SHALL 기존 테스트를 모두 통과한다.
9. IF API 호출이 실패하면, THEN THE ARCANA_Frontend SHALL 일반 오류 안내를 보여주고 서버 오류 메시지 원문을 표시하지 않는다.
10. IF API가 `429` 상태를 반환하고 `Retry-After` 헤더가 있으면, THEN THE ARCANA_Frontend SHALL 그 초 값만큼 기다린 뒤 다시 시도하라는 안내를 보여준다.
11. IF API가 `429` 상태를 반환하고 `Retry-After` 헤더가 없으면, THEN THE ARCANA_Frontend SHALL Gateway_Throttle_Response로 간주하고 고정 기본 대기 시간 뒤 다시 시도하라는 안내를 보여준다.
12. IF 브라우저가 응답을 읽지 못해 네트워크 오류로 처리되면, THEN THE ARCANA_Frontend SHALL 일반 오류 안내와 다시 시도 버튼을 보여준다.
13. THE ARCANA_Frontend SHALL `Retry-After` 값이 양의 정수가 아니거나 상한(예: 120초)을 넘으면 기본 대기 시간을 쓴다.
14. THE ARCANA_Frontend SHALL 두 종류의 `429` 응답에서 사용자에게 서버 응답 본문을 표시하지 않는다.

### Requirement 12: 정적 기능의 처리

**User Story:** 사용자로서, 아키타입, 미션, 타로 운세를 AI 없이도 빠르게 받고 싶다.

#### Acceptance Criteria

1. THE Backend SHALL 아키타입, 미션, 타로 운세 계산에 Bedrock을 호출하지 않는다.
2. THE Backend SHALL 22장 메이저 아르카나 정적 데이터를 공용 모듈에 둔다.
3. WHEN 같은 날짜와 같은 카드가 주어지면, THE 미션 계산 SHALL 항상 같은 미션을 반환한다.
4. THE 아키타입 계산 SHALL 같은 답변 입력에 대해 항상 같은 카드를 반환한다.
5. THE 운세 데이터 SHALL 22장 카드와 다섯 분야(연애, 금전, 학업, 진로, 대인관계) 조합마다 해석을 가진다.
6. WHERE 정적 기능의 서버 API가 아직 없으면, THE ARCANA_Frontend SHALL 기존 "준비 중" 화면을 유지한다.

### Requirement 13: 배포와 호스팅

**User Story:** 팀으로서, 재현 가능한 방식으로 배포하고 싶다.

#### Acceptance Criteria

1. THE Infra_Template SHALL 배포 스택 이름과 리소스 이름에 환경 접두사를 포함한다.
2. THE Infra_Template SHALL SAM 배포 설정(`samconfig.toml`)에 리전을 Target_Region으로 지정한다.
3. THE Hosting SHALL ARCANA_Frontend의 SPA 경로 fallback(`/archetype`, `/mission` 등)을 `index.html`로 재작성하도록 설정한다.
4. THE Hosting SHALL `VITE_API_BASE_URL`을 Amplify 환경 변수로 받는다.
5. THE Backend SHALL 배포 절차와 필수 파라미터를 `backend/README.md`에 문서화한다.
6. IF Bedrock 모델 접근 권한이 계정에서 활성화되지 않았으면, THEN THE 배포 문서 SHALL 활성화 절차를 안내한다.
7. WHEN Amplify 배포 주소가 확정되면, THE 배포 문서 SHALL 그 주소를 Allowed_Origin 파라미터에 반영해 스택을 갱신하는 절차를 안내한다.
8. THE 배포 문서 SHALL 두 종류의 `429` 응답(Gateway_Throttle_Response, Model_Throttle_Response)의 차이와 프론트엔드 처리 규격을 API 응답 규격으로 명시한다.

### Requirement 14: 테스트 가능성

**User Story:** 개발자로서, AWS 없이 백엔드 로직을 테스트하고 싶다.

#### Acceptance Criteria

1. THE Backend SHALL Bedrock 클라이언트를 주입 가능한 형태로 만든다.
2. THE Backend SHALL 유효성 검사, 응답 파싱, 로그 정제, Model_Config 검증을 AWS SDK 없이 실행되는 순수 함수로 만든다.
3. THE Backend SHALL 로그 출력에 입력 원문과 AI 응답 원문이 포함되지 않음을 검증하는 테스트를 가진다.
4. THE Backend SHALL `npm test`로 AWS 연결 없이 모든 단위 테스트를 실행할 수 있다.
5. THE Infra_Template SHALL 배포 전 `sam validate`로 검증된다.
