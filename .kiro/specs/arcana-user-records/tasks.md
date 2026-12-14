# Implementation Plan: ARCANA User Records

> **중단됨: 로그인과 회원 기능은 서비스 범위에서 제거되었다.** 이 계획으로 만든 코드는 저장소에서 삭제했고(백업: `arcana-before-login-removal.tar.gz`), 아래 체크 상태는 삭제 시점의 기록이다. 다시 도입하려면 이 문서를 처음부터 재검토한다.

## 이 문서의 위치

- 이 문서는 `design.md`(3.7, 4.3, 5.3, 6.2~6.4, 9.6, 12~15절)와 `requirements.md`를 구현 순서로 옮긴 **작업 목록**이다. 설계 내용을 다시 설명하지 않는다. 세부 계약은 각 작업이 가리키는 절을 따른다.
- 이 문서를 만드는 단계에서는 코드, 테스트, AWS 접근, 커밋, 푸시, 배포를 하지 않았다. 아래 "검증" 명령은 구현 단계에서 개발자가 실행한다.
- 브랜치는 `feature/taro`에서만 작업한다 (`git branch --show-current`로 확인).

## 기존 `arcana-aws-backend` 작업과의 관계 (중복 없음)

| 기존 작업 | 상태 | 이 계획에서의 처리 |
|---|---|---|
| Task 1~9 (공유 모듈, 프런트 API 클라이언트, Lambda 파이프라인, Bedrock 어댑터, SAM 템플릿, 빌드 검증과 배포 스크립트) | 완료 | **다시 만들지 않는다.** import해서 재사용하고, 수정이 필요한 세 곳(`template.yaml`, `template.test.ts`, `verifyBuild.ts`/`deploy.ts`)만 Phase 0에서 확장한다 |
| Task 10 (`backend/shared/tarot/` 정적 기능 모듈) | 미완료 | 이 계획이 건드리지 않는다. 이 계획의 카드 번호(0..21) 검증은 이미 있는 `backend/shared/tarot/majorArcana.ts`를 읽기만 한다. Task 10이 그 파일을 바꾸면 영향 확인만 한다 |
| Task 11~12 (문서화, 오프라인 최종 검증) | 미완료 | 독립. 이 계획의 Phase 5가 회원 기능 범위의 검증을 따로 수행한다 |
| Task 13 (첫 배포) | 미완료, 사용자 승인 필요 | **회원 리소스 배포의 선행 조건이다** (공개 리소스 먼저 배포, design 1.6). 이 계획은 Task 13을 대신하지 않는다 |

공개 `POST /report`, `ReportApi`, `ReportFunction`, `ReportFunctionRole`, 두 로그 그룹, 기존 경보와 예산, 기존 파라미터 10개, 출력 `ApiBaseUrl`은 **어떤 작업에서도 바꾸지 않는다** (논리 ID 포함, 요구사항 17.1~17.3).

## 표기와 공통 규칙

- 체크박스 `- [ ]`는 작업 하나이며 한 번에 하나씩 실행한다. 여러 작업을 묶어 실행하지 않는다.
- **선행**: 먼저 끝나야 하는 작업 번호. **게이트**: 아래 "결정 게이트"의 코드.
- **`[HOLD: …]`**: 결정 전에는 구현하지 않는 작업이다. 다른 작업은 이 때문에 막지 않는다.
- **`[DEPLOY-HOLD: …]`**: 구현과 테스트는 진행하되 운영 배포는 결정 전까지 금지한다.
- 검증 명령의 약어 (모두 AWS 접근이 필요 없다):
  - `BT <path>`: `npm --prefix backend run test -- <path>`
  - `BTC`: `npm --prefix backend run typecheck`
  - `FT <path>`: `npm run test -- <path>`, `FALL`: `npm run test && npm run lint && npm run build`
  - `SAMV`: `sam validate --lint --template-file backend/template.yaml` (로컬 검사, 자격 증명 불필요)
- 코드 스타일은 기존 steering을 따른다 (작은따옴표, 세미콜론 없음, 2칸 들여쓰기, `import type`, `enum` 금지).
- 새 쓰기 경로를 만드는 작업은 항상 design 3.7.4의 추적표에 행이 있어야 하고, `META` 상태 확인을 **같은 DynamoDB 요청의 조건**으로 넣는다. 상태를 별도 읽기로 판정하지 않는다.
- 로그에는 기존 허용 키만 쓴다. 사용자 식별자(`sub`), 기록 내용, 이메일을 로그에 남기지 않는다 (요구사항 15).
- 새 폴더 `backend/src/member/`, `src/member/`, `src/api/auth/`를 만든 시점의 steering 갱신은 Phase 5의 문서 동기화 작업이 맡는다 (사용자 승인 후).

## 결정 게이트

세 게이트로 나눈다. **미결정 항목은 해당 기능만 막고 다른 독립 작업은 막지 않는다.** 결정이 없어도 설계의 안전 조건(직렬화, 임대, 멱등, 기준 시각, `PENDING`의 TTL 금지, 동의 검증)은 빼지 않고, 값만 설정으로 분리한다 (design 15.6).

- **G1 = 코드 구현 전**: 이 결정 없이는 해당 작업의 코드를 쓰지 않는다.
- **G2 = 통합 테스트 전**: 구현은 가능하나, 이 결정 없이는 여러 모듈을 묶는 통합 테스트(Phase 5)의 기대값을 확정할 수 없다.
- **G3 = AWS 배포 전**: 구현과 오프라인 테스트는 가능하나, 이 결정 없이는 운영 배포를 하지 않는다.

| ID | 항목 | G1 (구현 전) | G2 (통합 테스트 전) | G3 (배포 전) | 영향 작업 |
|---|---|---|---|---|---|
| D-01 | 액세스 토큰 유효 시간, `TOMB` 유지 여유 | **토큰 유효 시간 값**은 `TOMB.expiresAt` 계산과 사용자 풀 설정의 입력이다. 값은 주입 파라미터로 받아 구현을 시작할 수 있으나, 이 값을 쓰는 작업(1.19, 1.28)을 끝내려면 값이 필요하다 | 테스트는 임의 값으로 가능 | 확정 필수. 나머지 Cognito 설정(MFA, 이메일 발송, 가입 화면 동작)도 확정 | 1.19, 1.27, 1.28 |
| D-02 | PKCE 임시 값 `sessionStorage` 사용의 남은 부분 (요구사항 18.7과 Cognito 접근 해석) | **프런트 인증 작업(4.3~4.8)의 G1.** 확정된 부분(인증에만 사용, 키 세 개, 성공과 실패 후 제거)만 구현한다 | | 확정 필수 | 4.2~4.8 |
| D-03 | 테이블 세부(온디맨드, 소프트 한도, GSI 없음 확정) | 확정 부분(단일 테이블, GSI 없음)으로 구현 | | 남은 부분 확정 | 1.26 |
| D-04 | 기록 보존 기간 | 불필요. `RetentionPolicy`를 주입하고 테스트는 임의 값 | | **확정 필수** (값이 없으면 TTL을 쓸 수 없다. 운영 기본값을 코드에 두지 않는다) | 0.15, 1.26 |
| D-05 | PITR 비활성으로 시작함을 수용 | 불필요 | | 확인 필수 | 1.26 |
| D-07 | 추천 알고리즘, 입력 범위, 폴백 | 계약과 테스트 틀(2.6~2.9)은 불필요 | | **규칙 본문(2.8)의 G1.** 3단계 AI 폴백(3.8)의 G1 | 2.8, 3.8 |
| D-08 | 미션 상태 전이표와 요구사항 6.4(직행 허용 여부, 되돌림, 시간대) | **미션 PATCH(1.13)의 G1.** 미션 생성(1.12)은 임시 값 검증(`^[a-z0-9-]{1,24}$`)으로 진행 | 전이 통합 테스트(5.6의 T-09 일부)의 G2 | 분야와 난이도 값 목록, 날짜 시간대 확정 | 1.12, 1.13, 5.6 |
| D-09 | 리포트 기록 포함 범위, `POST /me/report` 구현 여부 | | | **3.3~3.7의 G1** | 3.3~3.7 |
| D-10 | 목표 제목, 소감, 설명 저장 | **2.1~2.3의 G1** (목표 제목 저장 여부). `note`와 `description`은 만들지 않는다 | | | 2.1~2.3 |
| D-11 | `PENDING` 재시도, 임대, 경보, purge 수치, 시계 오차, 처리량, 운영자 확인 방법 | 불필요. 구조는 확정(9.6)이며 수치는 설정으로 분리 | 수치 확정 시 재시도 시나리오 기대값 확정 | **확정 필수** (수치와 경보) | 1.17~1.19, 1.29 |
| D-12 | 로그인 도메인과 콜백/로그아웃 URL | 불필요(파라미터) | | Amplify 주소 확정 후 | 1.27 |
| D-13 | 단일 스택 운영 보호 세부 (스택 정책, 종료 보호 절차, 배포 주체 권한 정의) | 불필요 | | **확정 필수** | 1.26, 5.8 |
| D-14 | 동의 문구 본문, 최소 버전, 로그인 이동 전 안내 문구 | 서버 버전 비교 로직은 불필요 | | UI 문구(4.9, 4.11)의 G1이며 배포 전 확정 | 4.9, 4.11 |
| D-15 | 저장 철회 시 분석 동의 자동 철회 | 기본은 **독립 관리**로 구현 | | 정책 확정 | 1.6, 1.24 |
| D-16 | 사용자별 AI 사용량 제한과 `MemberReportFunction`의 읽기 전용 권한 충돌 | | | **3.9의 G1.** 그 외 3단계 작업은 막지 않는다 | 3.9 |
| D-19 | 클라이언트 제출 값의 검증 범위 | 1단계는 형식과 범위 검증만 (7.4의 신뢰하지 않는 값 규칙은 1단계부터 적용) | | | **2.8(규칙에 `mission.cardId`, `category`, `difficulty`를 쓰기 전) G1** |
| D-21 | `TOMB`가 요구사항 14.7의 예외로 인정되는지 | 구현과 테스트는 가능 | | **계정 삭제 기능 배포 금지** (미승인 시 `DELETE /me/account` 경로를 배포 템플릿에서 제외) | 1.19, 1.20, 1.29, 4.15 |
| V-M12 | 트랜잭션 충돌과 취소 사유 (`ConditionCheck` 간 충돌, `ALL_OLD`) | **공식 문서 확인(0.2)**. `InMemoryRecordStore`는 충돌 모사 규칙을 문서 확인 결과에 맞춘다. 사유에 현재 값이 없을 때의 대안(`META` 재읽기)을 구현에 포함 | InMemory 모사는 실제 DynamoDB와 다를 수 있음을 5.6에 명시 | **배포 후 실제 동시 요청 통합 테스트 통과가 계정 삭제와 동시성 기능의 운영 선언 조건** | 0.2, 0.16, 1.4, 1.15, 5.9 |
| V-M13 | 트랜잭션 안 upsert와 맵 키 조건 (`purges`, `if_not_exists`) | **공식 문서 확인(0.2)** 후 `setConsent`, `beginPurge`, `requestAccountDeletion`의 Dynamo 구현(1.4, 1.15, 1.20)에 착수. 안 되면 해당 3개 작업은 설계 재검토로 전환하고 다른 작업은 계속 | | 배포 후 확인. 실패 시 design 12.1의 대안 검토 | 0.2, 1.4, 1.15, 1.20, 5.9 |
| 기타 | D-06(소셜 로그인 v1 제외), D-17(아키타입 질문과 카드 배정, 운세 카드 선정), D-18(닫힘), D-20(후속) | 이 계획의 범위 밖. 아무 작업도 이들에 의존하지 않는다 | | | |

---

## Phase 0. 구현 기반 및 공통 계약

범위: 단일 스택 준비, 빌드·배포 스크립트의 함수별 명세, 공통 오류·인증 주체·저장소 계층. 이 Phase에서 **AWS 리소스 정의는 추가하지 않는다** (템플릿 추가는 1.26 이후).

- [x] 0.1 기준선 확인과 공개 리소스 불변 목록 고정
  - 파일: 변경 없음 (확인만)
  - 변경: `feature/taro` 브랜치와 기존 테스트가 모두 통과하는 상태를 구현 시작 전에 기록한다. 기존 `backend/test/**`, `src/test/**`를 이후 어떤 작업에서도 수정하지 않는다는 규칙을 PR 설명에 적는다. 예외는 0.5(`template.test.ts`)와 4.2(`sourceRules.test.ts`) 둘뿐이다
  - 요구사항: 17.1~17.3, 17.11
  - 선행: 없음
  - 검증: `git branch --show-current` → `feature/taro`, `FALL`, `BTC`, `BT` (backend 전체)

- [x] 0.2 V-M12, V-M13 공식 문서 확인 메모
  - 파일: 코드 변경 없음. 결과는 PR 설명과 사용자 보고에 적는다 (`design.md`는 승인 없이 수정하지 않는다)
  - 변경: DynamoDB `TransactWriteItems`에서 (a) 서로 다른 항목의 `ConditionCheck` + `Put`/`Update`/`Delete` 조합, (b) 존재하지 않는 항목의 `attribute_not_exists` 확인, (c) 트랜잭션 안 upsert, (d) 맵 키 조건(`attribute_not_exists(purges.#k)`, `size(purges)`)과 `if_not_exists`를 한 식에서 쓸 수 있는지, (e) `ReturnValuesOnConditionCheckFailure`와 취소 사유를 공식 문서로 확인한다. **확인하지 못한 것은 사실로 쓰지 않고 "미확인"으로 표시한다**
  - 요구사항: 14.11, 14.12, 12.10
  - 선행: 없음
  - 검증: 확인 결과 표(항목, 근거 URL, 확인됨/미확인). 미확인 항목이 있으면 1.4, 1.15, 1.20 착수 전에 사용자에게 보고
  - 게이트: V-M12, V-M13
  - 완료 메모 (DynamoDB 공식 문서 확인):
    - `TransactWriteItems`에서 같은 항목에 `ConditionCheck`와 `Update`를 동시에 적용할 수 없다. 한 항목에는 작업 하나만 둔다.
    - `Update`는 조건부 upsert를 지원한다.
    - 중첩 Map 경로 조건식을 지원한다. 단, 상위 Map이 존재해야 한다.
    - `ReturnValuesOnConditionCheckFailure`는 `ALL_OLD`를 지원한다.
    - 트랜잭션 작업은 항목별 조건과 취소 사유(`CancellationReasons`)를 구분해 처리해야 한다.

- [x] 0.3 `verifyBuild.ts`를 함수별 빌드 명세로 일반화
  - 파일: `backend/scripts/verifyBuild.ts`, `backend/test/scripts/verifyBuild.member.test.ts` (신규)
  - 변경: 명세 `{ logicalId, bundleFile, requiredSdkMarkers, runtimeBehaviorInput }`를 받도록 바꾼다. **`ReportFunction` 명세는 현재 값 그대로** (`report.mjs`, Bedrock 런타임 SDK, `validateReportRequest` 비교). Bedrock SDK 포함 검사는 `ReportFunction`과 (3단계) `MemberReportFunction`에만 적용하고, `MeFunction`은 DynamoDB SDK, `AccountDeletionFunction`은 DynamoDB와 Cognito SDK 포함을 같은 방식(외부 import 금지, 번들 포함)으로 검사한다. `runtime-behavior`는 AWS를 호출하지 않는 입력(인증 정보 없는 요청이 `401`)을 쓴다. `isMainModule` 판별과 `verify-build` 스크립트도 점검한다
  - 요구사항: 17.1~17.3, 4.8
  - 선행: 0.1
  - 검증: `BT test/scripts/verifyBuild.test.ts` (**기존 테스트 무수정 통과**), `BT test/scripts/verifyBuild.member.test.ts`, `BTC`
  - 게이트: V-M11 (각 함수가 초기화 시 AWS 클라이언트를 만들지 않아야 한다. 만들면 초기화를 지연시키거나 import 검사만 수행)

- [x] 0.4 `deploy.ts`가 함수 목록을 순회해 `verifyBuild`를 호출
  - 파일: `backend/scripts/deploy.ts`, `backend/scripts/lib/deployPlan.ts` (필요 시), `backend/test/deploy.member.test.ts` (신규)
  - 변경: 함수 목록(템플릿에서 읽음)을 순회하고 **한 함수라도 실패하면 AWS 호출과 배포를 막는** 현재 규칙을 유지한다. 별도 `deployMember.ts`는 만들지 않는다. 순서(로컬 검사 → `sam validate --lint` → `sam build` → 함수별 빌드 검증 → 계정·리전 검사 → `Model_Verification` → 증거 확인 → `sam deploy`)는 그대로
  - 요구사항: 17.1, 4.8
  - 선행: 0.3
  - 검증: `BT test/deploy.test.ts` (**무수정 통과**), `BT test/deploy.member.test.ts`, `BTC`

- [x] 0.5 `template.test.ts`의 단언을 공개 리소스 기준으로 좁힘 (강도 유지)
  - 파일: `backend/test/template.test.ts` (**수정 예외 1**), `backend/test/template.property.test.ts`는 변경 없음
  - 변경: design 1.5의 표대로 "템플릿 전체를 세는 단언"을 "공개 리소스(`ReportFunction`, `ReportFunctionRole`, `ReportApi`, 두 로그 그룹, 기존 경보, 예산, 기존 파라미터 10개, 출력 `ApiBaseUrl`)에 대한 같은 강도의 단언"으로 옮긴다. 현재 템플릿에 대해 **그대로 통과**해야 하며(단언을 약화하지 않는다), 이후 회원 리소스가 추가되어도 깨지지 않는 형태여야 한다. 회원 리소스 단언은 1.30에서 별도 파일로 추가한다
  - 요구사항: 17.1~17.3, 17.11
  - 선행: 0.1
  - 검증: `BT test/template.test.ts`, `BT test/template.property.test.ts`. 변경 전후로 공개 리소스에 대한 단언 개수가 줄지 않았음을 diff로 확인

- [x] 0.6 `guestPolicy.test.ts` 추가 (공개 리소스에 회원 요소 없음)
  - 파일: `backend/test/guestPolicy.test.ts` (신규)
  - 변경: `ReportApi`, `ReportFunction`, `ReportFunctionRole`에 `AWS::DynamoDB`, `AWS::Cognito`, `dynamodb:`, `cognito-idp:`, Authorizer가 없고 정책과 설정이 기존과 같음을 단언한다
  - 요구사항: 17.11, 17.3
  - 선행: 0.5
  - 검증: `BT test/guestPolicy.test.ts`

- [x] 0.7 `dependencyDirection.test.ts` 추가 (의존 방향: 신규 → 기존)
  - 파일: `backend/test/dependencyDirection.test.ts` (신규)
  - 변경: `backend/src/handlers/createHandler.ts`, `report.ts`, `backend/src/pipeline/*`, `bedrock/client.ts`, `config/modelConfig.ts`, `log/logger.ts`가 `member/` 모듈을 import하지 않음을 정적으로 단언한다. `backend/shared/` 순수성 테스트는 신규 파일에도 적용됨을 확인한다
  - 요구사항: 17.1, 17.3
  - 선행: 0.1
  - 검증: `BT test/dependencyDirection.test.ts`, `BT test` 중 기존 `shared` 순수성 테스트

- [x] 0.8 `backend/package.json`에 의존성 3개 추가
  - 파일: `backend/package.json`, `backend/package-lock.json`
  - 변경: `@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb`, `@aws-sdk/client-cognito-identity-provider`. 프런트엔드 `package.json`은 바꾸지 않는다. 기존 스크립트 유지
  - 요구사항: 15 (최소 의존성)
  - 선행: 0.1
  - 검증: `npm --prefix backend ls @aws-sdk/lib-dynamodb`, `BTC`, `BT` 전체 (기존 테스트 영향 없음). `git diff --stat`로 변경이 `backend/` 두 파일에 한정됨을 확인

- [x] 0.9 공유 계약과 한도 (순수 타입과 함수)
  - 파일: `backend/shared/memberContract.ts`, `backend/shared/memberLimits.ts`, `backend/shared/memberRecords.ts`, `backend/shared/memberConsent.ts` (타입만, 판정 함수는 1.1), `backend/test/memberContract.test.ts`
  - 변경: 기록 종류 `archetype｜mission｜goal｜fortune`, 활성 단계 목록(코드의 한 곳, 1단계에서는 `goal` 비활성), 종류별 생성 본문 스키마(6.2.1, 정의되지 않은 필드 거부), 한도 상수, 날짜 형식 검증, 카드 번호 0..21 검증(`majorArcana.ts` 읽기만). 기존 `apiContract.ts`는 수정하지 않는다
  - 요구사항: 5, 6, 8, 11.3, 15
  - 선행: 0.1
  - 검증: `BT test/memberContract.test.ts`, 기존 순수성 테스트, `BTC`

- [x] 0.10 공통 오류 응답 (`401/403/404/409/422` 확장)
  - 파일: `backend/shared/memberContract.ts` (오류 코드 추가), `backend/src/member/http/errors.ts`, `backend/test/member/errors.test.ts`
  - 변경: 기존 오류 규격(`400/413/415/429/500/502/503`)과 같은 모양에 `UNAUTHORIZED`, `CONSENT_REQUIRED`, `NOT_FOUND`, `CONFLICT`(`reason`: `PURGE_IN_PROGRESS`, `PURGE_LIMIT`), `VERSION_CONFLICT`(`currentVersion`), `INVALID_TRANSITION`, `ACCOUNT_DELETING`를 추가한다. 응답에 서버 내부 메시지, 사용자 식별자를 넣지 않는다
  - 요구사항: 15, 4, 18.4
  - 선행: 0.9
  - 검증: `BT test/member/errors.test.ts`

- [x] 0.11 회원 요청 봉투 처리 복사와 동등성 테스트
  - 파일: `backend/src/member/http/envelope.ts`, `backend/test/member/envelope.equivalence.test.ts`
  - 변경: `createHandler.ts` 내부의 Content-Type, 크기, base64, JSON 검사를 **복사**해 쓴다 (`createHandler.ts`는 수정하지 않는다). 같은 입력에 공개 핸들러와 같은 결과(상태 코드, 코드)가 나옴을 동등성 테스트로 확인한다. 공유 모듈로 추출하는 리팩터링은 하지 않는다
  - 요구사항: 15, 17
  - 선행: 0.10
  - 검증: `BT test/member/envelope.equivalence.test.ts`, `BT test/dependencyDirection.test.ts`

- [x] 0.12 인증 주체 추출 (`MemberContext`)
  - 파일: `backend/src/member/auth/context.ts`, `backend/test/member/context.test.ts`
  - 변경: API Gateway JWT Authorizer가 넣은 클레임에서 `sub`를 꺼내 `MemberContext`를 만든다. `sub`가 없거나 비어 있으면 `401`. **요청 본문, 경로, 쿼리의 어떤 사용자 식별자도 읽지 않는다.** `token_use`와 `client_id`/`aud` 검증은 V-M1 결과에 따라 한 곳에서 조정할 수 있게 한다. `sub`는 로그 인자로 전달되지 않게 한다
  - 요구사항: 4.1~4.4, 15
  - 선행: 0.10
  - 검증: `BT test/member/context.test.ts` (클레임 없음, 빈 `sub`, 본문에 다른 사용자 ID가 있어도 무시)
  - 게이트: V-M1 (배포 후 실제 토큰 확인)

- [x] 0.13 저장소 포트 인터페이스 (읽기, 쓰기, 삭제 실행자 분리)
  - 파일: `backend/src/member/recordStore.ts`, `backend/test/member/ports.types.test.ts`
  - 변경: design 5.3의 `RecordWriter`, `OwnerReader`, `PersonalizationReader`, `DeletionExecutor`를 타입으로 정의한다. 함수별로 필요한 포트만 주입한다 (`MemberReportFunction`은 `PersonalizationReader`만, `AccountDeletionFunction`은 `DeletionExecutor`만). 타입 테스트(`// @ts-expect-error`)로 권한 밖 호출이 컴파일 단계에서 막힘을 확인한다
  - 요구사항: 3.7, 3.8, 3.10, 4.8
  - 선행: 0.9
  - 검증: `BTC`, `BT test/member/ports.types.test.ts`

- [x] 0.14 `InMemoryRecordStore` 코어와 결정적 스케줄러
  - 파일: `backend/src/member/inMemoryRecordStore.ts`, `backend/test/member/inMemoryStore.test.ts`
  - 변경: 단일 테이블 의미(`pk/sk`, 조건부 쓰기, 트랜잭션 원자성, 직렬화와 `TransactionConflict` 모사)를 구현하고, 단계 사이에 다른 요청을 끼워 넣는 결정적 스케줄러를 둔다. 이후 모든 쓰기 경로 테스트의 기반이다. 0.2의 문서 확인 결과를 모사 규칙에 반영하고 모사의 한계를 파일 주석에 적는다
  - 요구사항: 14.11, 4.12
  - 선행: 0.13, 0.2
  - 검증: `BT test/member/inMemoryStore.test.ts` (같은 항목 동시 트랜잭션, 조건 실패 시 전부 롤백, 스케줄러 재현성)
  - 게이트: V-M12

- [x] 0.15 키 설계, 항목 매퍼, `RetentionPolicy`
  - 파일: `backend/src/member/keys.ts`, `backend/src/member/items.ts`, `backend/src/member/retention.ts`, `backend/test/member/keys.test.ts`, `backend/test/member/retention.property.test.ts`
  - 변경: `pk = USER#<sub>`, `sk` 접두사(`META`, `TOMB`, `CONSENT#`, `ARCH#`, `MSN#`, `GOAL#`, `FORT#`), `PENDING` 파티션 키, 항목 정의(4.3), `computeExpiresAt(kind, createdAt, policy)`. **보존 기간 값은 주입**하며 코드에 운영 기본값을 두지 않는다 (종류별 정책 분리, 보존 연장 소급 없음). `PENDING` 항목 생성 함수는 `expiresAt`을 만들지 않는다 (T-11). 커서에는 파티션 키를 담지 않고 `sk`가 요청한 `kind` 접두사와 맞지 않으면 거부한다
  - 요구사항: 4.1, 11.3, 16.1, 16.2, 14.12
  - 선행: 0.9
  - 검증: `BT test/member/keys.test.ts`, `BT test/member/retention.property.test.ts` (종류별 독립, 커서 변조 거부, T-11)
  - 게이트: D-04는 불필요 (값 주입)

- [x] 0.16 `DynamoRecordStore` 골격과 트랜잭션 취소 사유 해석
  - 파일: `backend/src/member/dynamoRecordStore.ts`, `backend/src/member/transact.ts`, `backend/test/member/transact.test.ts`
  - 변경: DocumentClient 생성(핸들러 초기화 시 지연 생성), 공통 `transactWrite` 헬퍼, 취소 사유에서 응답을 고르는 규칙(3.7.5: 사유에 현재 값이 없으면 `META`를 `ConsistentRead`로 다시 읽어 응답만 고른다. 안전 판정은 이미 트랜잭션이 했다). 이 시점에는 메서드 본문을 채우지 않는다. **DynamoDB 쓰기는 이 클래스에서만 일어난다** (정적 테스트는 1.22)
  - 요구사항: 14.11, 4.8
  - 선행: 0.8, 0.13, 0.15
  - 검증: `BT test/member/transact.test.ts` (가짜 클라이언트로 취소 사유 파싱), `BTC`
  - 게이트: V-M12

### Phase 0 완료 조건
- 기존 `npm run test`, `npm run lint`, `npm run build`, `npm --prefix backend run test`, `BTC`가 **기존 테스트 수정 없이**(0.5 예외 제외) 통과한다.
- `verifyBuild.test.ts`, `deploy.test.ts`가 무수정 통과하고 함수별 명세가 동작한다.
- `guestPolicy.test.ts`, `dependencyDirection.test.ts`가 통과한다.
- `template.yaml`에는 아직 회원 리소스가 없고 `ReportApi` 관련 diff가 없다.
- V-M12, V-M13의 문서 확인 결과가 사용자에게 보고되었다.

---

## Phase 1. 게스트 경험과 회원 기록 기반

범위: design 15.2의 1단계. `goal`은 비활성이다. **게스트 경로는 어떤 작업에서도 변경하지 않는다.** 미션 PATCH(1.13)는 `[HOLD: D-08]`, 계정 삭제의 운영 배포는 `[DEPLOY-HOLD: D-21]`이다.

### 1-A. 동의와 계정 상태

- [x] 1.1 동의 판정 함수 (처리별 요건표)
  - 파일: `backend/shared/memberConsent.ts`, `backend/test/memberConsent.property.test.ts`
  - 변경: design 3.2의 표를 코드의 단일 근거로 구현한다. 처리 `STORE_RECORD`, `RULE_PERSONALIZATION`, `AI_ANALYSIS`, 조회, 삭제 × 저장 동의 × 분석 동의 × 문구 버전(최소 버전 미만이면 새 목적에 쓰지 않음) 전수 판정. 한 동의로 다른 동의를 자동 결정하지 않는다
  - 요구사항: 3.2, 3.4, 3.7, 3.8, 3.11, 13.8
  - 선행: 0.9
  - 검증: `BT test/memberConsent.property.test.ts` (모든 조합 전수), 순수성 테스트

- [x] 1.2 읽기 포트 분리와 `listForPersonalization`의 동의 검증
  - 파일: `backend/src/member/readers.ts`, `backend/test/member/readers.test.ts`
  - 변경: `listForOwner`/`getForOwner`는 만료(`expiresAt`)와 활성 purge 범위(`createdAt <= cutoff`, 범위 안)를 제외한다. `listForPersonalization(purpose)`는 `META`와 `TOMB`를 강한 일관성으로 읽고 **동의가 부족하면 기록을 `Query`하지 않는다** (저장소 호출 횟수 0). 철회된 저장 동의의 기록은 개인화 입력에서 제외한다
  - 요구사항: 3.7, 3.8, 3.10, 13.8, 9.2, 12.11
  - 선행: 0.13, 0.14, 1.1
  - 검증: `BT test/member/readers.test.ts` (동의 없음/저장만/저장+분석/분석만/구버전 × 목적, 호출 횟수 0)

- [x] 1.3 `META`, `TOMB`, `CONSENT#` 항목과 계정 상태 판정
  - 파일: `backend/src/member/accountState.ts`, `backend/test/member/accountState.test.ts`
  - 변경: 상태 `NONE`(META 없음), `ACTIVE`, `DELETING`, `TOMB`를 판정하는 순수 함수와 조건 표현식 상수(3.7.3: `WRITE_GUARD`, `ACTIVE_GUARD`). `META`가 없어도 동의 없음으로 응답하며 읽기에서 `META`를 만들지 않는다
  - 요구사항: 2.4, 14.10, 14.11
  - 선행: 0.15
  - 검증: `BT test/member/accountState.test.ts`

- [x] 1.4 `setConsent` (첫 동의의 `META` 생성, 이력, 철회) 구현
  - 파일: `backend/src/member/inMemoryRecordStore.ts`, `backend/src/member/dynamoRecordStore.ts`, `backend/test/member/setConsent.test.ts`
  - 변경: 첫 동의는 `META` Put + 동의 이력 + `TOMB` 부재 `ConditionCheck`를 한 트랜잭션으로, 이후는 `META` 조건부 Update로 처리한다. 저장 동의와 분석 동의는 **독립 항목**이다. 저장 동의가 없는 상태의 분석 동의는 `AI_ANALYSIS` 판정에서 거짓이다(상태 변경 없음). 이력에는 문구 버전과 시각만 남기고 사용자 입력 내용은 남기지 않는다
  - 요구사항: 3.5, 3.6, 3.11, 13.1, 13.8
  - 선행: 0.14, 0.16, 1.1, 1.3, 0.2
  - 검증: `BT test/member/setConsent.test.ts` (INMEMORY 기준. `TOMB` 있으면 `META` 재생성 불가, 철회 후 재동의, 독립 관리)
  - 게이트: V-M13 (미확인이면 착수 전 사용자 보고)

- [x] 1.5 `GET /me`
  - 파일: `backend/src/member/routes/me.ts`, `backend/test/member/getMe.test.ts`
  - 변경: 계정 상태, 동의 요약, 요구 문구 버전, `activePurges`(`jobId`, `kind`, `from`, `to`, `requestedAt`). `META`를 만들지 않는다. `DELETING`이면 `409 ACCOUNT_DELETING`. `?include=consentHistory`면 이력 최근 50건
  - 요구사항: 2.4, 3.1, 14.10
  - 선행: 1.3, 1.4
  - 검증: `BT test/member/getMe.test.ts`

- [x] 1.6 `PUT /me/consent/{kind}` (`storage`｜`analysis`, 철회의 `KEEP`)
  - 파일: `backend/src/member/routes/consent.ts`, `backend/test/member/consentRoute.test.ts`
  - 변경: 본인 요청만 처리. 철회 시 `existingRecords: 'KEEP'`이면 purge를 만들지 않고 기록을 개인화 입력에서만 제외한다. `'DELETE'` 경로는 1.16에서 연결한다. 저장 철회가 분석 동의 상태를 자동으로 바꾸지 않는다
  - 요구사항: 3.5, 13.1~13.8
  - 선행: 1.4
  - 검증: `BT test/member/consentRoute.test.ts`
  - 게이트: D-15 (기본 독립 관리)

- [x] 1.7 `MeFunction` 라우터와 핸들러 팩토리
  - 파일: `backend/src/member/createMeHandler.ts`, `backend/src/handlers/me.ts`, `backend/test/member/meHandler.test.ts`
  - 변경: `createMeHandler(deps)`(`{ store, config, logger, now, policy }`). 경로·메서드 라우팅, `{kind}` 단계 게이트(비활성 `kind`는 `400 VALIDATION_FAILED`, `field: kind`), 오류 매핑, 초기화 오류 시 모든 요청 500(`report.ts`와 같은 패턴). 로거는 기존 `createLogger`를 그대로 쓰고 허용 키를 늘리지 않는다. `DELETING`이면 `DELETE /me/account`를 뺀 모든 `/me/*`가 `409`, `TOMB`이면 `401`
  - 요구사항: 4.8, 14.10, 15
  - 선행: 0.10, 0.11, 0.12, 1.3
  - 검증: `BT test/member/meHandler.test.ts`, `BT test/dependencyDirection.test.ts`

### 1-B. 기록 생성, 조회, 삭제

- [x] 1.8 `putRecord` 공통 경로와 아키타입 기록 생성
  - 파일: `backend/src/member/*Store.ts`, `backend/src/member/routes/records.ts`, `backend/test/member/archetypeRecord.test.ts`
  - 변경: `POST /me/records/archetype` (`{ cardId: 0..21 }` → `201 { id, cardId, achievedAt }`, 시각은 서버). `META` `WRITE_GUARD` `ConditionCheck`와 `Put`을 한 트랜잭션으로. 저장 동의가 없으면 `403 CONSENT_REQUIRED`. 정의되지 않은 필드는 거부
  - 요구사항: 5, 3.7, 14.11
  - 선행: 1.7, 0.14, 0.16
  - 검증: `BT test/member/archetypeRecord.test.ts`

- [x] 1.9 운세 기록 생성
  - 파일: `backend/src/member/routes/records.ts`, `backend/test/member/fortuneRecord.test.ts`
  - 변경: `POST /me/records/fortune` (`{ category, cardId }`, 분야 5개 고정 목록). 해석 문구는 저장하지 않는다. `cardId`는 범위 검증만 하고 개인화 근거로 쓰지 않는다 (7.4)
  - 요구사항: 8, 15
  - 선행: 1.8
  - 검증: `BT test/member/fortuneRecord.test.ts`

- [x] 1.10 미션 기록 생성 (멱등, 초기 상태 `PROPOSED`, `version = 1`)
  - 파일: `backend/src/member/routes/records.ts`, `backend/test/member/missionRecord.test.ts`
  - 변경: `{ date, cardId, category, difficulty, origin }`. 정렬 키가 결정적이므로 `attribute_not_exists(sk)`로 멱등: 새로 만들면 `201`, 이미 있으면 `getForOwner`로 읽어 `200`. 그 항목이 활성 purge 범위이면 `409 CONFLICT`(`reason: PURGE_IN_PROGRESS`). `category`와 `difficulty`는 임시로 `^[a-z0-9-]{1,24}$`만 검증하며 허용 목록 교체 지점을 한 곳으로 둔다. `origin`은 저장만 하고 어떤 집계에도 쓰지 않는다. 클라이언트가 초기 상태를 정하지 못한다
  - 요구사항: 6.1, 6.2, 6.10, 6.12, 12.11
  - 선행: 1.8
  - 검증: `BT test/member/missionRecord.test.ts` (같은 날 중복, purge 범위 충돌, `cutoff` 뒤 재생성은 가려지지 않음)
  - 게이트: D-08 (임시 값으로 진행, 분야·난이도·시간대는 G3에서 확정)

- [x] 1.11 `GET /me/records/{kind}` 목록과 `GET /me/records/{kind}/{id}` 단건
  - 파일: `backend/src/member/routes/records.ts`, `backend/test/member/listRecords.test.ts`
  - 변경: `from`, `to`, `status`, `cursor`, `limit`(상한 적용). 없음·만료·활성 purge 범위는 모두 `404`/제외. 커서 검증(1.15 테스트 포함). 동의 요건 없음(조회는 철회 후에도 가능, 3.2). 모든 응답이 본인 파티션만 `Query`한다
  - 요구사항: 11.1~11.8, 12.11, 4.1
  - 선행: 1.2, 1.8
  - 검증: `BT test/member/listRecords.test.ts`, `BT test/member/keys.test.ts`

- [x] 1.12 `DELETE /me/records/{kind}/{id}` 단건 삭제
  - 파일: `backend/src/member/routes/records.ts`, `backend/test/member/deleteRecord.test.ts`
  - 변경: 멱등 `204`. 저장 동의는 요구하지 않고 `META.state = ACTIVE` 확인(`ACTIVE_GUARD`)만 같은 트랜잭션에서. 없는 항목도 `204`. 다른 사용자의 ID는 `404`가 아니라 같은 `204`(존재 여부를 알리지 않는다) 또는 설계된 응답을 따른다 (4.4)
  - 요구사항: 12.4, 12.5, 4.1
  - 선행: 1.8
  - 검증: `BT test/member/deleteRecord.test.ts`

- [ ]* 1.13 미션 `PATCH` (상태 전이, 피드백, `expectedVersion`) `[HOLD: D-08]`
  - 파일: `backend/src/member/routes/patchMission.ts`, `backend/shared/memberRecords.ts` (전이 표), `backend/test/member/patchMission.test.ts`, `backend/test/member/transitions.property.test.ts`
  - 변경: **D-08 해소 전에는 구현하지 않는다.** 해소 후 design 6.2.2의 처리 순서(검증 → `getForOwner` → 멱등 판정 → 버전 비교 → 전이 검증 → 피드백 검증 → `TransactWriteItems`)를 그대로 구현한다. 전이 표는 `backend/shared/`의 데이터 한 곳에 두어 표 변경이 코드 한 곳이 되게 한다. `archetype`과 `fortune`의 `PATCH`는 `400`. 요구사항 6.4의 문구를 표에 맞게 정리하는 일은 별도 승인 후의 문서 작업이다
  - 요구사항: 6.4, 6.8, 6.12, 6.13, 6.14
  - 선행: 1.10, **D-08 결정**
  - 검증: `BT test/member/transitions.property.test.ts` (현재×요청 전수), `BT test/member/patchMission.test.ts` (동시 PATCH 하나만 성공, 성공마다 `version` +1, 멱등 재요청은 `version` 유지, 피드백은 `COMPLETED`만)
  - 게이트: **D-08 (G1)**. 이 작업이 막혀도 1.14~1.30은 진행한다

- [x] 1.14 `GET /me/export` 내보내기
  - 파일: `backend/src/member/routes/export.ts`, `backend/test/member/export.test.ts`
  - 변경: design 6.3 형식(`exportVersion`, `consent`, `archetypes`, `missions`, `goals`(1단계 빈 배열), `fortunes`). `listForOwner`로 읽어 purge 범위와 만료 제외. `TOMB`와 `PENDING`은 제외, `pk`, `sk`, `expiresAt`, `schemaVersion`도 제외. `cardName`은 `MAJOR_ARCANA`에서 조회. 이메일은 포함하지 않는다. 동의 요건 없음
  - 요구사항: 12.1~12.3, 12.7, 11.8
  - 선행: 1.11
  - 검증: `BT test/member/export.test.ts`

### 1-C. 대량 삭제와 계정 삭제

- [x] 1.15 `beginPurge`와 `DELETE /me/records/{kind}` (202)
  - 파일: `backend/src/member/*Store.ts`, `backend/src/member/routes/purge.ts`, `backend/test/member/beginPurge.test.ts`
  - 변경: `META.purges`에 범위와 `cutoff`를 기록하고 `PENDING` `PURGE` 작업을 등록하는 **한 트랜잭션**. `202 { job }`. 같은 `scopeKey`가 진행 중이면 기존 작업 반환(기준 시각 유지), 상한 `MAX_ACTIVE_PURGES` 초과는 `409 CONFLICT`(`reason: PURGE_LIMIT`). `{kind}=all`은 `confirm=all` 필수. 요청 안에서 삭제하지 않는다. `AccountDeletionFunction` 비동기 호출은 best-effort(실패해도 주기 재시도가 처리)
  - 요구사항: 12.6~12.10, 13.13
  - 선행: 1.4, 1.11, 0.2
  - 검증: `BT test/member/beginPurge.test.ts` (반복 요청 동일 작업, 범위 다름 동시 허용, 상한, `cutoff` 이후 기록은 가려지지 않음)
  - 게이트: V-M13

- [x] 1.16 저장 동의 철회 `existingRecords: 'DELETE'`를 purge 흐름에 연결
  - 파일: `backend/src/member/routes/consent.ts`, `backend/test/member/withdrawDelete.test.ts`
  - 변경: 1.6의 `'DELETE'` 분기가 1.15의 `beginPurge`와 **같은 응답 계약**(`202 { job }`)과 같은 `PENDING` 흐름을 쓴다. 철회 후 삭제도 요청 시각 이전 기록만 대상
  - 요구사항: 13.3, 13.13, 12.10
  - 선행: 1.6, 1.15
  - 검증: `BT test/member/withdrawDelete.test.ts`

- [x] 1.17 `PENDING` 작업 모델과 상태기계 (임대, 백오프, 반복 실패)
  - 파일: `backend/src/member/pendingJobs.ts`, `backend/src/member/*Store.ts` (`DeletionExecutor` 구현 일부), `backend/test/member/pendingJobs.test.ts`
  - 변경: 9.6.2~9.6.3의 `listJobs`(모든 페이지 순회), `tryAcquireLease`, `extendLease`, `recordFailure`, 상태 `QUEUED｜RUNNING｜FAILED｜NEEDS_ATTENTION`. **수치(임대 시간, 백오프, 연속 실패 한도, `BACKOFF_CAP`)는 모두 설정 객체로 주입**하고 코드에 운영 값을 박지 않는다. 앞쪽 작업이 반복 실패해도 같은 호출에서 뒤쪽 작업을 실행한다. `PENDING` 항목에는 `expiresAt`이 없다
  - 요구사항: 14.6, 14.12
  - 선행: 0.14, 0.15, 0.16
  - 검증: `BT test/member/pendingJobs.test.ts` (T-04 동시 임대 하나만 성공, 임대 만료 인수와 이전 워커 쓰기 실패, T-06, T-11)
  - 게이트: D-11 수치는 G3

- [x] 1.18 `AccountDeletionFunction`의 purge 실행 (`runPurgeSlice`, `completePurge`)
  - 파일: `backend/src/member/deletionRunner.ts`, `backend/src/handlers/accountDeletion.ts`, `backend/test/member/purgeRunner.test.ts`
  - 변경: `createDeletionHandler(deps)`가 `DeletionExecutor`만 받는다. `cutoff` 뒤 `PURGE_START_DELAY`가 지난 다음 시작. 페이지 단위 조건부 삭제(`createdAt <= cutoff`)와 `resumeSk` 저장, 전 페이지 처리. 완료 시 `META.purges.<scopeKey>` 제거와 `PENDING` 삭제. 호출 경로: 비동기 호출과 EventBridge 1시간 주기 두 가지
  - 요구사항: 12.7~12.10, 13.13, 14.6
  - 선행: 1.15, 1.17
  - 검증: `BT test/member/purgeRunner.test.ts` (T-05 작은 페이지 크기로 순회, T-07, 중간 실패 뒤 재실행 동일 결과)

- [x] 1.19 계정 삭제 실행 (`runAccountSlice`: 기록 → Cognito → 최종 정리 + `TOMB`) `[DEPLOY-HOLD: D-21]`
  - 파일: `backend/src/member/deletionRunner.ts`, `backend/src/member/cognitoAdmin.ts`, `backend/test/member/accountDeleteRunner.test.ts`
  - 변경: 단계 `RECORDS → COGNITO → FINALIZE`. `AdminDeleteUser`만 호출(다른 Cognito 관리 작업 금지). `finalizeAccount`는 `TOMB` Put + `META` Delete + `PENDING` Delete의 한 트랜잭션이며 **중복 최종 정리가 `TOMB`의 `deletedAt`, `expiresAt`을 덮어쓰지 않는다**. `TOMB`에는 `sub`, `deletedAt`, `expiresAt`만 쓴다. `TOMB.expiresAt >=` 토큰 최대 유효 시간 + 여유(주입). 완료 시 그 사용자의 `PURGE` 작업이 남지 않는다. 실패 주입(기록 삭제 중, Cognito 삭제 직후, 최종 정리 직전)마다 `PENDING`이 남고 재시도로 완료
  - 요구사항: 14.1~14.7, 14.12
  - 선행: 1.17, 1.18
  - 검증: `BT test/member/accountDeleteRunner.test.ts` (T-10, 단계별 실패 주입, `TOMB` 허용 속성 단언)
  - 게이트: **D-01 (토큰 유효 시간 값)**, D-21 (구현은 가능, **배포 금지**)

- [x] 1.20 `requestAccountDeletion`과 `DELETE /me/account`
  - 파일: `backend/src/member/*Store.ts`, `backend/src/member/routes/account.ts`, `backend/test/member/accountDeleteRoute.test.ts`
  - 변경: `META` upsert(`DELETING`) + `PENDING(ACCOUNT_DELETE)` Put + `TOMB` 부재 확인. `META` 없이도 최소 `DELETING` `META`를 만들어 처리. 반복 호출은 같은 `jobId`와 현재 상태를 반환(T-03). 삭제 중에 허용되는 유일한 회원 API. `TOMB`가 있으면 `401`
  - 요구사항: 14.1, 14.10, 14.11
  - 선행: 1.4, 1.17, 1.19, 0.2
  - 검증: `BT test/member/accountDeleteRoute.test.ts` (T-03, `META` 없음 상태)
  - 게이트: V-M13, D-21 (배포 금지)

### 1-D. 보증 테스트

- [x] 1.21 삭제 상태 차단 테스트 (T-02)
  - 파일: `backend/test/member/deletingGate.test.ts`
  - 변경: 3.7.4 추적표의 모든 행(`putRecord`, `patchRecord`, `deleteRecord`, `beginPurge`, `setConsent` 첫 동의와 이후, `requestAccountDeletion`)을 `ACTIVE`, `DELETING`, `TOMB`, `META` 없음 상태에서 호출해 기대 응답표와 대조한다. `patchRecord`는 1.13 완료 후 행을 채운다 (그 전에는 `todo` 표시)
  - 요구사항: 14.10, 14.11
  - 선행: 1.4, 1.8, 1.12, 1.15, 1.20
  - 검증: `BT test/member/deletingGate.test.ts`

- [x] 1.22 쓰기 경로 정적 테스트와 경쟁 테스트 (T-01)
  - 파일: `backend/test/member/writePaths.static.test.ts`, `backend/test/member/deleteWriteRace.test.ts`
  - 변경: (정적) `src/handlers`, `src/member`에서 DynamoDB 쓰기가 `DynamoRecordStore`에서만 일어나고, 쓰기 경로가 상태를 별도 읽기로 판정하지 않고 같은 요청의 조건으로 확인함을 단언한다. (경쟁) 결정적 스케줄러로 삭제 시작을 쓰기의 앞, 사이, 뒤에 놓은 모든 순서에서 (a) 삭제 시작이 먼저면 쓰기 실패, (b) 쓰기가 먼저면 삭제 완료 뒤 그 기록이 남지 않음, (c) 삭제 완료 뒤 어떤 쓰기도 기록을 만들지 못함
  - 요구사항: 14.11
  - 선행: 1.21, 1.19
  - 검증: `BT test/member/writePaths.static.test.ts`, `BT test/member/deleteWriteRace.test.ts`
  - 게이트: V-M12 (InMemory 모사의 한계를 테스트 주석에 표기)

- [x] 1.23 사용자 격리 테스트 (계정 A와 B)
  - 파일: `backend/test/member/isolation.test.ts`
  - 변경: `{kind}`의 모든 종류와 모든 메서드(조회, 단건, 수정, 삭제, 대량 삭제, 내보내기, 동의, 계정 삭제)를 계정 A가 B의 ID와 커서로 호출해도 B의 데이터가 보이지 않고 바뀌지 않음을 순회로 확인한다. 본문, 경로, 쿼리에 B의 사용자 식별자가 있어도 무시됨
  - 요구사항: 4.1~4.4, 4.12
  - 선행: 1.11, 1.12, 1.14, 1.15
  - 검증: `BT test/member/isolation.test.ts`

- [x] 1.24 동의 시나리오 테스트 (저장 동의와 AI 분석 동의의 구별)
  - 파일: `backend/test/member/consentMatrix.test.ts`
  - 변경: 동의 없음, 저장만, 저장+분석, 분석만(저장 없음), 구버전 동의를 `STORE_RECORD`, `RULE_PERSONALIZATION`, `AI_ANALYSIS`, 조회, 삭제에 대해 기대 결과표로 단언한다. 저장 철회 `KEEP`/`DELETE`, 모든 쓰기(PATCH 포함, 1.13 이후)가 저장 동의 없이 거부됨, 회원가입·로그인 자체는 동의가 아님. 한 동의의 상태가 다른 동의를 바꾸지 않음
  - 요구사항: 3.2, 3.4, 3.11, 13.8
  - 선행: 1.6, 1.8, 1.16
  - 검증: `BT test/member/consentMatrix.test.ts`

- [x] 1.25 로그 안전성 테스트 (회원 핸들러 전 경로)
  - 파일: `backend/test/member/logSafety.property.test.ts`
  - 변경: 기존 로그 안전성 속성 테스트(Property 3)와 같은 방식으로 `MeFunction`과 `AccountDeletionFunction`의 모든 경로에서 로그에 `sub`, 이메일, 기록 필드, 요청 본문, 오류 원문이 나오지 않음을 확인한다. 허용 키 목록이 늘지 않았음을 단언
  - 요구사항: 15
  - 선행: 1.7, 1.18
  - 검증: `BT test/member/logSafety.property.test.ts`, 기존 `BT test` 중 로거 테스트

### 1-E. SAM 리소스 (정의만, 배포 없음)

- [x] 1.26 DynamoDB 테이블과 상태 있는 리소스 보호
  - 파일: `backend/template.yaml` (**추가만**, 기존 리소스 불변), `backend/test/memberTemplate.test.ts` (신규)
  - 변경: 테이블 1개(GSI 없음, TTL `expiresAt`, 온디맨드, PITR 비활성, `DeletionProtectionEnabled`), `DeletionPolicy: Retain`과 `UpdateReplacePolicy: Retain`. 물리 이름은 고정하지 않는다. 템플릿 안에 보존 기간 운영 값을 박지 않는다 (애플리케이션이 주입)
  - 요구사항: 4.8, 16.7, 14.7
  - 선행: 0.5, 0.6
  - 검증: `SAMV`, `BT test/memberTemplate.test.ts`, `BT test/template.test.ts`, `BT test/guestPolicy.test.ts`
  - 게이트: D-03, D-05, D-04, D-13은 G3

- [x] 1.27 Cognito 사용자 풀과 클라이언트, Hosted UI 도메인
  - 파일: `backend/template.yaml`, `backend/test/memberTemplate.test.ts`
  - 변경: design 2.3 표(이메일 로그인, 이메일 확인, 길이 10 이상, MFA 끔(추천안), 공개 클라이언트(시크릿 없음), 인증 코드 부여만, `PreventUserExistenceErrors`, 삭제 보호, 기본 이메일 발송), 콜백/로그아웃 URL과 도메인 접두사는 파라미터. `Retain` 정책. 소셜 로그인 없음
  - 요구사항: 2.1~2.3
  - 선행: 1.26
  - 검증: `SAMV`, `BT test/memberTemplate.test.ts` (공개 클라이언트, 시크릿 없음, `PreventUserExistenceErrors`)
  - 게이트: **D-01 (토큰 유효 시간 값)**, D-12는 G3

- [x] 1.28 `MemberApi`(HTTP API)와 JWT Authorizer, `MeFunction`과 그 역할
  - 파일: `backend/template.yaml`, `backend/test/memberTemplate.test.ts`
  - 변경: 별도 `MemberApi`(`ReportApi`와 분리된 리소스)에만 JWT Authorizer. 경로 10개(design 6.2의 1단계)와 `MeFunction`, `MeFunctionRole`(5.2의 DynamoDB 7개 작업 + `lambda:InvokeFunction`은 `AccountDeletionFunction` 하나 + 자기 로그 그룹), 로그 그룹 보존 14일 이하, CORS는 허용 출처 파라미터(와일드카드 없음), 스로틀. `esbuild` 메타데이터는 `ReportFunction`과 같은 형식. **`DELETE /me/account` 경로는 D-21 해소 전까지 템플릿에 두되 배포 승인 시점에 포함 여부를 정한다** (배포 전 체크리스트 5.8에 명시)
  - 요구사항: 4.8, 17.1, 17.3
  - 선행: 1.27, 1.7
  - 검증: `SAMV`, `BT test/memberTemplate.test.ts` (Authorizer가 `MemberApi`에만 있고 `ReportApi`에는 없음, `Resource: "*"` 없음, `dynamodb:Scan` 없음, 인덱스 ARN 없음, `bedrock:` 없음), `BT test/guestPolicy.test.ts`
  - 게이트: V-M1, V-M2는 배포 후

- [x] 1.29 `AccountDeletionFunction`, 역할, EventBridge 1시간 규칙, 경보
  - 파일: `backend/template.yaml`, `backend/test/memberTemplate.test.ts`
  - 변경: `AccountDeletionFunctionRole`(5.2: DynamoDB 7개 작업 + `cognito-idp:AdminDeleteUser` 사용자 풀 하나 + 로그), EventBridge 1시간 주기, 반복 실패 경보, 회원 API 5xx 경보, 회원 Lambda 오류 경보. `cognito-idp:` 작업은 이 역할의 `AdminDeleteUser` 하나뿐
  - 요구사항: 14.6, 14.12, 4.8
  - 선행: 1.28, 1.19
  - 검증: `SAMV`, `BT test/memberTemplate.test.ts`
  - 게이트: D-11 수치 G3, **D-21 (계정 삭제 배포 금지)**

- [x] 1.30 회원 템플릿 단언 마무리와 `verifyBuild` 명세 등록
  - 파일: `backend/test/memberTemplate.test.ts`, `backend/scripts/verifyBuild.ts` (명세 항목만 추가)
  - 변경: 1.26~1.29의 단언을 한 파일에서 점검한다 (역할 개수와 허용 작업, `Retain` 두 개, 삭제 보호, 테이블 TTL, GSI 없음, PITR 비활성, 리전 문자열, 로그 보존 14일 이하). `MeFunction`, `AccountDeletionFunction`을 0.3의 함수별 명세에 등록하고 `esbuild` 엔트리를 `src/handlers/me.ts`, `src/handlers/accountDeletion.ts`로 연결
  - 요구사항: 4.8, 17.1
  - 선행: 1.29, 0.3, 0.4
  - 검증: `BT test/memberTemplate.test.ts`, `BT test/scripts/verifyBuild.test.ts`, `BT test/deploy.test.ts`, `SAMV`

### Phase 1 완료 조건
- 1.13을 제외한 1.1~1.30이 통과한다 (1.13은 D-08 해소 후 별도 완료).
- 게스트 경로와 공개 `POST /report`가 변경 없이 동작한다 (`guestPolicy`, `dependencyDirection`, 기존 테스트 전체).
- 두 계정 격리, 동의 시나리오, 삭제 단계별 실패, 삭제와 쓰기의 경쟁 테스트가 통과한다.
- `template.yaml`의 공개 리소스 diff가 없고, 회원 리소스는 추가만 있다.
- **배포 가능 여부 구분**:
  - 배포 후보: 동의, 아키타입·미션 생성·운세 기록, 조회, 단건·대량 삭제, 내보내기 (G3 결정과 aws-backend Task 13 완료 후).
  - 배포 보류: 미션 `PATCH`(`[HOLD: D-08]`), 계정 삭제(`[DEPLOY-HOLD: D-21]`).

---

## Phase 2. 목표와 규칙 기반 개인화

범위: design 15.3. 새 AWS 리소스 없음 (`MeFunction` 확장). AI를 호출하지 않는다.

- [ ]* 2.1 `goal` 종류 활성화와 생성 스키마 `[HOLD: D-10]`
  - 파일: `backend/shared/memberContract.ts`(활성 단계 목록), `backend/src/member/routes/records.ts`, `backend/test/member/goalRecord.test.ts`
  - 변경: `{ title(1..60자), source, linkedMissionIds?(최대 10) }`. 상태 `ACTIVE`(초기). `description`과 소감 필드는 만들지 않는다. 제목은 AI 입력에 기본 제외. 연결 ID가 가리키는 항목이 없으면 조회 응답에서 제외. 리포트 연결(`linkedReportId`)은 만들지 않는다
  - 요구사항: 7.1, 7.2, 7.6, 15
  - 선행: 1.8
  - 검증: `BT test/member/goalRecord.test.ts`
  - 게이트: D-10 (G1)

- [ ]* 2.2 목표 `PATCH`(`ACTIVE｜ACHIEVED｜ON_HOLD｜ABANDONED`, `expectedVersion`)
  - 파일: `backend/src/member/routes/patchGoal.ts`, `backend/test/member/patchGoal.test.ts`
  - 변경: 낙관적 동시성 `version`, 멱등 재요청, `statusChangedAt`은 서버 시각. 미션 `PATCH`와 코드 공유는 전이 표 부분을 제외하고 허용 (미션 쪽은 D-08 보류이므로 이 작업은 독립적으로 구현)
  - 요구사항: 7.3, 7.4
  - 선행: 2.1
  - 검증: `BT test/member/patchGoal.test.ts`
  - 게이트: D-10

- [ ]* 2.3 목표 조회·삭제·내보내기 반영과 `kind=goal` 격리
  - 파일: `backend/src/member/routes/*.ts`, `backend/test/member/goalRead.test.ts`
  - 변경: 1.11, 1.12, 1.14가 `goal`에서도 같은 규칙으로 동작함을 확인하고 내보내기의 `goals` 배열을 채운다. 격리 테스트(1.23)를 `goal`까지 확장
  - 요구사항: 7, 11, 12, 4.12
  - 선행: 2.1, 1.23
  - 검증: `BT test/member/goalRead.test.ts`, `BT test/member/isolation.test.ts`

- [~] 2.4 `buildActivitySummary` (순수 함수)
  - 파일: `backend/shared/memberRecommendation.ts`, `backend/test/memberRecommendation.property.test.ts`
  - 변경: design 7.2의 `ActivitySummary`. 집계값만 포함하고 `origin`, `fortune.cardId`, 개별 시각, 기록 ID, 목표 제목, 사용자 식별자를 담지 않는다. 운세는 분야별 건수와 합계만. 같은 입력이면 같은 출력
  - 요구사항: 9.4, 9.13, 15
  - 선행: 0.9, 1.9, 1.10
  - 검증: `BT test/memberRecommendation.property.test.ts` (`origin`이나 `fortune.cardId`만 다른 두 기록 집합이 같은 요약), 순수성 테스트

- [~] 2.5 개인화 입력 읽기 (`listForPersonalization(RULE_PERSONALIZATION)`)
  - 파일: `backend/src/member/personalizationInput.ts`, `backend/test/member/personalizationInput.test.ts`
  - 변경: 입력 범위(추천값: 미션 최근 30일, 아키타입 최근 1건, 목표 상태별 개수, 운세 분야별 건수)를 설정으로 분리. 저장 동의가 없으면 기록을 읽지 않는다. 철회된 기록과 활성 purge 범위의 기록, 만료 기록은 입력에서 제외
  - 요구사항: 9.1~9.4, 13.8
  - 선행: 1.2, 2.4
  - 검증: `BT test/member/personalizationInput.test.ts` (purge 범위 제외, 저장소 호출 횟수 0)
  - 게이트: D-07의 입력 범위는 추천값으로 시작 (G1 아님)

- [~] 2.6 `RecommendationStrategy` 계약과 `RuleStrategy` 틀
  - 파일: `backend/shared/memberRecommendation.ts`, `backend/src/member/recommend/ruleStrategy.ts`, `backend/test/member/ruleStrategy.test.ts`
  - 변경: `RecommendationRequest`, `Recommendation`, `RecommendationBasis`, `RecommendationResponse`, `RecommendationStrategy`(`sendsRecordsToAi`). **규칙 본문 없이** 계약과 불변식 테스트(입력이 같으면 출력이 같다, `cardId`는 0..21, `category`와 `difficulty`는 허용 목록 안)만 둔다. 동의 검사 코드는 전략 안에 두지 않는다
  - 요구사항: 9.5~9.8
  - 선행: 2.4
  - 검증: `BT test/member/ruleStrategy.test.ts`, 순수성 테스트

- [~] 2.7 `excludeCardIds` 검증과 처리
  - 파일: `backend/shared/memberRecommendation.ts`, `backend/test/memberRecommendation.exclude.test.ts`
  - 변경: 0..21의 중복 없는 정수만 허용. 전략은 목록의 카드를 결과에서 제외한다. **서버는 제시 이력을 저장하지 않고 클라이언트 값을 그대로 쓴다.** 22장 모두 제외한 경우의 응답은 D-07이 정하기 전까지 임시로 `422`를 반환하고 한 함수에 모은다 (교체 지점을 한 곳으로)
  - 요구사항: 9.9
  - 선행: 2.6
  - 검증: `BT test/memberRecommendation.exclude.test.ts` (22장 조합 경계, 중복·범위 밖·비정수 거부)
  - 게이트: D-07 (후보 소진 응답 확정은 G3)

- [ ]* 2.8 규칙 기반 추천 본문 `[HOLD: D-07, D-19]`
  - 파일: `backend/src/member/recommend/ruleStrategy.ts`, `backend/test/member/ruleStrategy.rules.test.ts`
  - 변경: D-07이 알고리즘, 입력 범위, `ReasonCode` 코드표, 운세 집계의 규칙 사용 여부를 정한 뒤 구현한다. `mission.cardId`, `category`, `difficulty`를 근거로 쓰기 전에 D-19(서버가 정한 값인지 확인할 수단 없음)의 범위를 확인한다
  - 요구사항: 9.5~9.7, 9.13
  - 선행: 2.6, 2.7, **D-07, D-19 결정**
  - 검증: `BT test/member/ruleStrategy.rules.test.ts`
  - 게이트: **D-07, D-19 (G1)**. 막혀도 2.9 이후는 틀을 대상으로 진행 가능

- [~] 2.9 `POST /me/recommendations` 라우트
  - 파일: `backend/src/member/routes/recommendations.ts`, `backend/test/member/recommendRoute.test.ts`
  - 변경: 저장 동의가 없으면 기록을 읽지 않고 `GUEST_FALLBACK`(`recommendation: null`, 클라이언트가 게스트와 같은 미션을 만든다). 동의가 있으면 `RULE`. 응답 `basis`에 `usedKinds`, `aiUsed: false`, `window`. 추천 결과는 저장하지 않는다. 게이트 목록에 `POST /me/recommendations`를 추가(2단계 활성)
  - 요구사항: 9.1~9.8
  - 선행: 2.5, 2.6, 2.7
  - 검증: `BT test/member/recommendRoute.test.ts`

- [~] 2.10 추천 경로의 동의 구별 테스트와 정적 접근 테스트
  - 파일: `backend/test/member/recommendConsent.test.ts`, `backend/test/member/recommendBoundary.static.test.ts`
  - 변경: (a) 저장만 있음 → 규칙 기반 가능, **AI는 호출되지 않음**, (b) 분석만 있음(저장 없음) → 기록 읽기 0건과 `GUEST_FALLBACK`, (c) 저장+분석 → 규칙 기반 가능, (d) 저장 철회 `KEEP` 후 개인화 입력에서 제외. 정적: 추천 모듈이 `OwnerReader`를 import하지 못하고 `PersonalizationReader`만 쓴다. `RuleStrategy`가 `BedrockPort`를 import하지 않는다
  - 요구사항: 3.2, 3.11, 9.2, 9.14
  - 선행: 2.9
  - 검증: `BT test/member/recommendConsent.test.ts`, `BT test/member/recommendBoundary.static.test.ts`

### Phase 2 완료 조건
- 목표 CRUD, `ActivitySummary`, `excludeCardIds`, `POST /me/recommendations`가 통과한다.
- `ActivitySummary`가 `origin`, `fortune.cardId`, 개별 시각, 제목에 영향받지 않음이 테스트로 확인된다.
- 저장 동의와 AI 분석 동의를 구별하는 테스트가 통과하고 AI는 호출되지 않는다.
- 규칙 본문(2.8)은 D-07, D-19 결정 전까지 보류되어도 Phase 2 완료로 본다. 단 추천 품질의 완료는 아니다 (결과 보고에 명시).

---

## Phase 3. AI 개인화

범위: design 15.4. 새 함수 `MemberReportFunction`. 읽기 전용 DynamoDB와 Bedrock 권한을 한 함수에 두되 **쓰기 권한은 주지 않는다.** `POST /me/report`는 D-09, 사용자별 사용량 제한은 D-16 결정이 필요하다.

- [~] 3.1 AI 경로의 포트 주입과 권한 경계 타입
  - 파일: `backend/src/member/createMemberReportHandler.ts`, `backend/test/member/memberReportPorts.types.test.ts`
  - 변경: `createMemberReportHandler(deps)`는 `PersonalizationReader`와 `BedrockPort`만 받는다. 쓰기 포트를 받지 않음을 타입 테스트로 확인. 기존 `createBedrockPort`, `loadModelConfig`, `mapBedrockError`는 **수정 없이 import**
  - 요구사항: 10, 17.4, 4.8
  - 선행: 0.13, 1.2
  - 검증: `BTC`, `BT test/member/memberReportPorts.types.test.ts`, `BT test/dependencyDirection.test.ts`

- [~] 3.2 `buildMemberPrompt`와 프롬프트 데이터 영역 격리
  - 파일: `backend/src/pipeline/memberPrompt.ts` (신규, 기존 `prompt.ts` 수정 없음), `backend/test/member/memberPrompt.property.test.ts`
  - 변경: `system = base.system + MEMBER_ADDENDUM`, `userText = base.userText + '\n' + <activity_summary>…`. 인자의 `summary` 타입은 `AI_ANALYSIS`로 검증된 입력에서 만든 `ActivitySummary`만. 원본 기록 배열을 받지 않는다. `<`, `>` 이스케이프
  - 요구사항: 10.7, 10.8
  - 선행: 2.4
  - 검증: `BT test/member/memberPrompt.property.test.ts` (기존 Property 9를 `activity_summary` 블록까지 확장, 기존 프롬프트 테스트는 무수정 통과)

- [ ]* 3.3 `POST /me/report` 요청 검증 (`records` 필수) `[HOLD: D-09]`
  - 파일: `backend/src/member/routes/memberReport.ts`, `backend/test/member/memberReportValidation.test.ts`
  - 변경: 본문에서 `records`를 분리하고 나머지를 **그대로** `validateReportRequest`에 넣는다. `records`는 `kinds`(1..4개, 중복 불가), `from ≤ to`, 기간 최대 366일(추천값). `records`가 없으면 `400 VALIDATION_FAILED`(`field: records`)
  - 요구사항: 10.1, 10.4, 10.5
  - 선행: 3.1, **D-09 결정**
  - 검증: `BT test/member/memberReportValidation.test.ts`
  - 게이트: **D-09 (G1)**

- [ ]* 3.4 동의 검증 후 읽기 (`listForPersonalization(AI_ANALYSIS)`)와 403
  - 파일: `backend/src/member/routes/memberReport.ts`, `backend/test/member/memberReportConsent.test.ts`
  - 변경: 저장 동의와 AI 분석 동의가 모두 있을 때만 기록을 `Query`한다. 부족하면 기록을 읽지 않고 `403 CONSENT_REQUIRED`(`missingConsent`). 종류별 조회 상한 2,000건
  - 요구사항: 10.2, 3.7, 3.8, 3.10
  - 선행: 3.3, 1.2
  - 검증: `BT test/member/memberReportConsent.test.ts` (저장만, 분석만, 둘 다, 구버전, 저장소 호출 횟수 0)
  - 게이트: D-09

- [ ]* 3.5 AI 전송 직전 동의 재검증
  - 파일: `backend/src/member/routes/memberReport.ts`, `backend/src/member/recommend/aiStrategy.ts`(3.8과 공유하는 함수), `backend/test/member/confirmConsent.race.test.ts`
  - 변경: 요약 생성 후 Bedrock 호출 **직전에** `META`를 강한 일관성으로 다시 읽어 두 동의, 계정 상태(`ACTIVE`), 활성 purge를 재확인한다. 이 사이에 분석 동의 철회, 저장 철회, 삭제 시작이 끼어들면 호출하지 않는다 (가짜 `BedrockPort` 호출 0). 결과를 저장하지 않는다
  - 요구사항: 10.2, 13.8, 14.10
  - 선행: 3.4
  - 검증: `BT test/member/confirmConsent.race.test.ts` (결정적 스케줄러로 읽기와 호출 사이에 철회 삽입)
  - 게이트: D-09, V-M12

- [ ]* 3.6 리포트 집계 `buildReportSummary` (월별, 4KB 한도)
  - 파일: `backend/shared/memberRecommendation.ts`(또는 `memberReportSummary.ts`), `backend/test/memberReportSummary.property.test.ts`
  - 변경: 기간, 아키타입·미션 카드, 상태·분야·난이도별 개수, 월별 완료 수, 목표 상태별 개수, 운세 분야별 건수. 직렬화 4KB 초과 시 **오래된 월부터 결정적으로 제거**. 목표 제목은 기본 제외 (`includeGoalTitles`는 D-09가 정한 경우에만)
  - 요구사항: 10.3, 10.6
  - 선행: 2.4
  - 검증: `BT test/memberReportSummary.property.test.ts`
  - 게이트: D-09

- [ ]* 3.7 `POST /me/report` 응답, 오류 매핑, 로그
  - 파일: `backend/src/member/routes/memberReport.ts`, `backend/src/handlers/memberReport.ts`, `backend/test/member/memberReportHandler.test.ts`
  - 변경: 기존 `parseReportResult`, `mapBedrockError`를 그대로 사용. 응답 `{ result, basis }`에서 `basis`는 서버가 만든다(`{ method: 'AI', usedKinds, window, aiUsed: true }`). 모델 출력 형식 오류는 `502`, 호출 실패는 공개 API와 같은 매핑. 활동 기록 원문, 모델 요청과 응답은 로그에 남기지 않는다. 공개 `ReportFunction`과 `reportClient.ts`는 변경하지 않는다
  - 요구사항: 10.9~10.11, 17.4~17.7
  - 선행: 3.2, 3.5, 3.6
  - 검증: `BT test/member/memberReportHandler.test.ts`, `BT test/member/logSafety.property.test.ts` (3.14에서 확장)
  - 게이트: D-09

- [ ]* 3.8 AI 기반 추천 `AiStrategy`와 `POST /me/recommendations/ai`
  - 파일: `backend/src/member/recommend/aiStrategy.ts`, `backend/src/member/routes/aiRecommendations.ts`, `backend/test/member/aiStrategy.test.ts`
  - 변경: `ActivitySummary`(집계값)만 데이터 영역에 넣어 모델에 전달하고 `Recommendation`을 같은 스키마로 검증. **분석 동의가 없으면 AI를 호출하지 않고** 규칙 기반 결과로 `basis.degradedFrom='AI'`. 검증 실패 시 규칙 기반 폴백. `excludeCardIds`는 AI 출력 검증에서도 적용. `sendsRecordsToAi`를 보고 동의 목적(`AI_ANALYSIS`)을 고르는 코드는 라우트에 한 곳으로
  - 요구사항: 9.3, 9.8, 9.10, 9.12, 9.14
  - 선행: 3.2, 3.5, 2.9, **D-07의 AI 폴백 정책**
  - 검증: `BT test/member/aiStrategy.test.ts`
  - 게이트: **D-07 (G1)**

- [ ]* 3.9 사용자별 AI 사용량 제한 `[HOLD: D-16]`
  - 파일: D-16 결정에 따름 (읽기 전용 `MemberReportFunction`과 쓰기가 필요한 카운터의 권한 충돌을 해소하는 방식)
  - 변경: **결정 전에는 구현하지 않는다.** 결정안(카운터 전용 함수, `MeFunction` 사전 호출 등)에 따라 권한 모델과 템플릿 단언을 같은 작업에서 갱신한다. `MemberReportFunctionRole`에 쓰기 권한을 추가하는 안은 5.2의 원칙과 충돌하므로 사용자가 명시적으로 승인한 경우에만 선택한다
  - 요구사항: 10.2 (사용량), 4.8
  - 선행: **D-16 결정**, 3.7
  - 검증: 결정 후 정의
  - 게이트: **D-16 (G1)**. 3.10~3.14는 이 작업과 독립으로 진행

- [ ]* 3.10 `MemberReportFunction`, 읽기 전용 역할, 경로 2개, 로그 그룹, 경보
  - 파일: `backend/template.yaml`, `backend/test/memberTemplate.test.ts`
  - 변경: `MemberReportFunctionRole`은 `dynamodb:GetItem`, `dynamodb:Query` **만**(테이블 ARN 하나), `bedrock:InvokeModel` **만**(`arn:aws:bedrock:us-east-1::foundation-model/${ModelId}` 하나), 자기 로그 그룹. 경로 `POST /me/recommendations/ai`, `POST /me/report`. AI 경로 스로틀(추천값 0.5/초, 버스트 2)과 예약 동시성은 선택 파라미터. 기존 `ModelId` 파라미터를 재사용
  - 요구사항: 4.8, 10, 17.4
  - 선행: 1.30, 3.7, 3.8
  - 검증: `SAMV`, `BT test/memberTemplate.test.ts` (`MemberReportFunctionRole`에 쓰기 작업 없음, `bedrock:` 작업은 이 역할의 `InvokeModel` 하나뿐), `BT test/template.test.ts`, `BT test/guestPolicy.test.ts`
  - 게이트: V-M7 (스로틀 소수 허용, `SAMV`로 확인), V-M8은 배포 시

- [ ]* 3.11 `verifyBuild` 명세에 `MemberReportFunction` 추가
  - 파일: `backend/scripts/verifyBuild.ts`, `backend/test/scripts/verifyBuild.member.test.ts`
  - 변경: 번들에 Bedrock 런타임 SDK와 DynamoDB SDK가 포함됨을 확인. 실행 검사는 인증 정보 없는 요청 `401`
  - 요구사항: 17.1~17.3
  - 선행: 3.10, 0.3
  - 검증: `BT test/scripts/verifyBuild.member.test.ts`, `BT test/scripts/verifyBuild.test.ts` (무수정 통과)

- [ ]* 3.12 권한 분리 정적 테스트
  - 파일: `backend/test/member/permissionBoundary.static.test.ts`
  - 변경: `MeFunction`의 소스가 `bedrock`을 import하지 않고, `MemberReportFunction` 소스가 `RecordWriter`, `DeletionExecutor`, DynamoDB 쓰기 명령을 import하지 않으며, `AccountDeletionFunction`만 Cognito 관리 SDK를 import함을 확인한다
  - 요구사항: 4.8
  - 선행: 3.8, 3.7
  - 검증: `BT test/member/permissionBoundary.static.test.ts`

- [ ]* 3.13 AI 동의 구별 테스트 (가짜 `BedrockPort` 호출 횟수)
  - 파일: `backend/test/member/aiConsent.test.ts`
  - 변경: 저장만, 분석만(저장 없음), 둘 다, 분석 철회 직후, 저장 철회(`KEEP`와 `DELETE`) 각각에서 AI 추천과 AI 리포트의 `BedrockPort` 호출 횟수와 `basis`(`degradedFrom`, `missingConsent`, `aiUsed`)를 단언한다. 규칙 기반 추천은 분석 동의 없이 동작함
  - 요구사항: 3.2, 3.11, 9.14, 10.2, 13.8
  - 선행: 3.7, 3.8
  - 검증: `BT test/member/aiConsent.test.ts`

- [ ]* 3.14 로그 안전성과 프롬프트 격리 확장
  - 파일: `backend/test/member/logSafety.property.test.ts` (1.25 확장), `backend/test/member/memberPrompt.property.test.ts`
  - 변경: `MemberReportFunction` 전 경로(성공, 검증 실패, 동의 부족, 모델 오류, 파서 실패)에서 활동 요약, 모델 입출력, 사용자 식별자가 로그에 없음을 확인
  - 요구사항: 10.10, 15
  - 선행: 3.7, 3.8
  - 검증: `BT test/member/logSafety.property.test.ts`, `BT test/member/memberPrompt.property.test.ts`

### Phase 3 완료 조건
- 3.9를 제외한 3.1~3.14가 통과한다 (3.3~3.7은 D-09 결정 후, 3.8은 D-07 폴백 정책 결정 후).
- `MemberReportFunctionRole`에 쓰기 작업이 없고 Bedrock과 DynamoDB 읽기만 있음을 템플릿 테스트가 단언한다.
- 분석 동의 없이는 `BedrockPort`가 호출되지 않는다.
- 공개 `ReportFunction`, `reportClient.ts`, `prompt.ts`는 변경되지 않았다.
- 3.9는 D-16 결정까지 `[HOLD]`이며, 그 결과 AI 경로의 **사용자별** 제한이 없는 상태로는 3단계를 운영에 배포하지 않는다.

---

## Phase 4. 프런트엔드 통합

범위: design 10절. **게스트 경로는 `MemberSession` 없이 그대로 동작해야 한다.** 프런트엔드는 AWS SDK와 Bedrock을 쓰지 않으며 `localStorage`, 쿠키에 아무것도 저장하지 않는다. 의존성은 추가하지 않는다. 디자인은 기존 색상 토큰 5개, 글꼴 규칙, 카드 표면 규칙, `aria-hidden` 규칙을 따른다. UI 화면 세부는 후속 UI Spec 범위와 겹치면 사용자와 확인한다.

- [~] 4.1 `config.ts` 확장과 `.env.example` 이름 추가
  - 파일: `src/api/config.ts`, `.env.example`, `src/test/apiConfig.test.ts`(기존이 있으면 확장)
  - 변경: `VITE_MEMBER_API_BASE_URL`, `VITE_COGNITO_DOMAIN`, `VITE_COGNITO_CLIENT_ID`를 읽는다. `import.meta.env`는 이 파일에서만. `.env.example`에는 **이름만**(빈 값) 추가하고 실제 URL이나 ID는 쓰지 않는다
  - 요구사항: 18.7
  - 선행: 0.1
  - 검증: `FT src/test/apiConfig.test.ts`, `npm run lint`

- [~] 4.2 `sourceRules.test.ts` 규칙 확장 (**수정 예외 2**)
  - 파일: `src/test/sourceRules.test.ts`
  - 변경: (1) `fetch(`는 `src/api/`에서만(기존), (2) `import.meta.env`는 `config.ts`만이며 허용 변수 목록에 위 3개 추가, (3) `sessionStorage`는 `src/api/auth/pkceStore.ts` 한 파일만 예외, `localStorage`와 `document.cookie`는 전면 금지 유지, (4) `aws`, `amplify`, `bedrock` 금지 유지. 기존 규칙은 같은 강도, 예외는 파일 단위로 좁게
  - 요구사항: 18.7, 2.11
  - 선행: 4.1
  - 검증: `FT src/test/sourceRules.test.ts`
  - 게이트: D-02 (G1)

- [~] 4.3 PKCE 값 생성 (`pkce.ts`)
  - 파일: `src/api/auth/pkce.ts`, `src/test/auth/pkce.test.ts`
  - 변경: Web Crypto로 `state`, `nonce`, `code_verifier`, S256 `code_challenge`. 변수와 주석에 `aws`, `amplify`, `bedrock` 문자열을 쓰지 않는다
  - 요구사항: 2.1, 2.2
  - 선행: 4.2
  - 검증: `FT src/test/auth/pkce.test.ts` (RFC 7636 예시 벡터, 길이와 문자 집합)
  - 게이트: D-02

- [~] 4.4 임시 값 저장 (`pkceStore.ts`)
  - 파일: `src/api/auth/pkceStore.ts`, `src/test/auth/pkceStore.test.ts`
  - 변경: `sessionStorage`의 키 **세 개**(`state`, `nonce`, `code_verifier`)만, 수명 10분(추천값), `consume` 후 삭제. 성공과 실패(교환 실패, `state` 불일치, 오류 콜백)에서 모두 삭제. 토큰은 여기에 쓰지 않는다
  - 요구사항: 2.1, 18.7
  - 선행: 4.3
  - 검증: `FT src/test/auth/pkceStore.test.ts`, `FT src/test/sourceRules.test.ts`
  - 게이트: D-02

- [~] 4.5 인증 클라이언트 (`authClient.ts`)
  - 파일: `src/api/auth/authClient.ts`, `src/test/auth/authClient.test.ts`
  - 변경: 인가 URL 구성, 토큰 교환과 갱신(`fetch`만), 로그아웃 URL. 오류는 일반 코드로 정규화하고 서버 본문을 노출하지 않는다. 브라우저가 접근하는 것은 Hosted UI와 `/oauth2/token`뿐
  - 요구사항: 2.1~2.3, 18.4
  - 선행: 4.4, 4.1
  - 검증: `FT src/test/auth/authClient.test.ts`
  - 게이트: D-02, D-12(콜백 URL, G3)

- [~] 4.6 `MemberSession` 컨텍스트 (메모리 전용)
  - 파일: `src/member/MemberSession.tsx`, `src/test/member/MemberSession.test.tsx`
  - 변경: 토큰, 계정, 동의 상태를 메모리에만 보관하고 로그아웃 시 모두 제거. 새로고침 시 재로그인. 상태 라이브러리를 추가하지 않는다. 컴포넌트와 컨텍스트 훅은 `react-refresh` 규칙에 맞춰 파일을 나눈다
  - 요구사항: 2.5, 11.8, 18
  - 선행: 4.5
  - 검증: `FT src/test/member/MemberSession.test.tsx`, `npm run lint`

- [~] 4.7 회원 API 클라이언트 (`memberClient.ts`)
  - 파일: `src/api/memberClient.ts`, `src/test/memberClient.test.ts`
  - 변경: 토큰 첨부, `401` → 세션 만료, 오류를 `invalid｜unauthorized｜consent_required｜not_found｜conflict｜rate_limited｜unavailable｜network`로 정규화, 서버 오류 본문 반환 금지. **기존 `reportClient.ts`는 수정하지 않는다.** 로그인하지 않은 상태의 `submitReport`가 `Authorization` 헤더를 보내지 않음을 테스트
  - 요구사항: 2.11, 17.10, 18.4
  - 선행: 4.6
  - 검증: `FT src/test/memberClient.test.ts`, `FT src/test/reportClient.test.ts` (무수정 통과), `FT src/test/sharedParity.test.ts`

- [~] 4.8 콜백 페이지와 라우트
  - 파일: `src/pages/AuthCallbackPage.tsx`, `src/routes.ts`, `src/router.tsx`, `src/test/pages/AuthCallbackPage.test.tsx`
  - 변경: `/auth/callback` 처리(`state` 검증, 교환, 오류 시 일반 안내 후 게스트 상태 복귀). 경로 상수에 추가하고 `caseSensitive: true` 유지. 문서 제목 형식(`formatTitle`) 적용. 인증 실패가 게스트 이용을 막지 않는다
  - 요구사항: 2.1~2.4, 1.3
  - 선행: 4.6, 4.7
  - 검증: `FT src/test/pages/AuthCallbackPage.test.tsx`, 기존 라우트 테스트 무수정 통과
  - 게이트: D-02

- [ ]* 4.9 헤더의 로그인·로그아웃 진입과 로그인 이동 전 안내
  - 파일: `src/components/Header.tsx`, `src/components/MobileMenu.tsx`, `src/components/LoginIntro.tsx`, `src/test/components/LoginIntro.test.tsx`
  - 변경: 로그인은 선택 사항이며 강제 화면, 차단 대화상자, 이용 횟수 안내가 없다. 이동 전에 (a) 가입은 동의가 아님, (b) 이동하면 현재 화면의 메모리 데이터가 사라질 수 있음을 안내한다. 화면 문구에 "CORE", "SECONDARY", "핵심 기능"을 쓰지 않는다. 모바일 메뉴와 데스크톱 헤더 모두 같은 동작
  - 요구사항: 1.3, 1.9, 2.7, 18.1
  - 선행: 4.8
  - 검증: `FT src/test/components/LoginIntro.test.tsx`, 기존 `Header`·`MobileMenu` 테스트 무수정 통과, `FALL`
  - 게이트: **D-14 (안내 문구 본문, G1)**. 확정 전에는 문구를 상수 한 곳에 두고 자리표시 문구로 구현하지 않는다 (문구 확정 후 작업)

- [~] 4.10 계정 화면 골격 (`AccountPage`)과 라우트
  - 파일: `src/pages/AccountPage.tsx`, `src/routes.ts`, `src/router.tsx`, `src/test/pages/AccountPage.test.tsx`
  - 변경: 로그인 상태가 아니면 안내만 보여 주고 다른 기능은 막지 않는다. `GET /me` 결과(동의 요약, 진행 중 purge, `DELETING`이면 삭제 진행 안내)를 메모리 상태로 표시
  - 요구사항: 18.1, 14.10
  - 선행: 4.7, 4.8
  - 검증: `FT src/test/pages/AccountPage.test.tsx`

- [ ]* 4.11 동의 관리 UI
  - 파일: `src/components/ConsentPanel.tsx`, `src/test/components/ConsentPanel.test.tsx`
  - 변경: 저장 동의와 AI 분석 동의를 **별도 항목**으로, 미리 선택하지 않고, 묶음 동의 없이 표시한다. 항목마다 저장·사용하는 것, 목적, 보존 기간, 철회와 삭제 방법을 쉬운 한국어로 적고 규칙 기반과 AI 분석을 구분한다. 저장 동의 철회 시 "기록을 보관하기 / 모두 삭제하기"를 **반드시 선택**하게 한다. 동의하지 않아도 다른 기능은 게스트와 같다
  - 요구사항: 3.1~3.4, 3.16~3.18, 13.3
  - 선행: 4.10
  - 검증: `FT src/test/components/ConsentPanel.test.tsx` (기본 미선택, 선택 없이 철회 불가)
  - 게이트: **D-14 (문구 본문, G1)**, D-15

- [~] 4.12 기록 조회 UI (종류별, 기간별, 빈 상태)
  - 파일: `src/components/RecordList.tsx`, `src/test/components/RecordList.test.tsx`
  - 변경: 종류 선택, `from`/`to`, 커서 페이지 이동. 조회 결과는 컴포넌트 상태(메모리)에만 둔다. 기록이 없거나 동의가 없으면 빈 상태 안내. 카드와 텍스트에 고정 높이와 내부 스크롤을 쓰지 않는다
  - 요구사항: 11.1~11.8, 18.1
  - 선행: 4.10
  - 검증: `FT src/test/components/RecordList.test.tsx`

- [~] 4.13 내보내기 UI
  - 파일: `src/components/ExportButton.tsx`, `src/test/components/ExportButton.test.tsx`
  - 변경: `GET /me/export` 응답을 메모리 `Blob`으로 내려받게 한다. 파일 저장 외에 브라우저 저장소에 쓰지 않는다
  - 요구사항: 12.1~12.3
  - 선행: 4.12
  - 검증: `FT src/test/components/ExportButton.test.tsx`

- [~] 4.14 단건·대량 삭제 UI와 purge 진행 표시
  - 파일: `src/components/DeleteRecords.tsx`, `src/test/components/DeleteRecords.test.tsx`
  - 변경: 삭제 전 **확인 단계**(요구사항 12.6). 대량 삭제는 `202` 후 `activePurges`로 진행 표시(완료는 목록에서 사라짐으로 판단, 작업 조회 API 없음). `PURGE_LIMIT`, `PURGE_IN_PROGRESS`의 일반 안내 문구
  - 요구사항: 12.4~12.6, 12.9, 12.10
  - 선행: 4.12
  - 검증: `FT src/test/components/DeleteRecords.test.tsx`

- [~] 4.15 계정 삭제 UI `[DEPLOY-HOLD: D-21]`
  - 파일: `src/components/DeleteAccount.tsx`, `src/test/components/DeleteAccount.test.tsx`
  - 변경: 확인 단계 후 `DELETE /me/account`, 반복 호출에 같은 작업 상태 표시, 삭제 중 안내, 완료 뒤 로그아웃과 게스트 복귀. 구현과 테스트는 하되 **백엔드에서 계정 삭제가 배포되기 전에는 화면에 노출하지 않는 플래그**를 둔다 (플래그 값은 환경 변수가 아니라 코드 상수 한 곳, 배포 승인 시 켠다)
  - 요구사항: 14.1~14.6, 14.10
  - 선행: 4.10
  - 검증: `FT src/test/components/DeleteAccount.test.tsx`
  - 게이트: D-21 (노출 금지)

- [ ]* 4.16 기능별 저장 연결 훅 (결과 저장 선택 버튼)
  - 파일: `src/member/useSaveRecord.ts`, `src/components/SaveRecordButton.tsx`, `src/test/member/SaveRecordButton.test.tsx`
  - 변경: `MemberSession`이 있고 저장 동의가 있을 때만 "결과 저장" 선택 버튼을 보여 주는 재사용 컴포넌트와 훅. 아키타입, 미션, 운세 각 `POST /me/records/{kind}`를 호출. 게스트일 때는 렌더링하지 않는다. **기존 `PlaceholderPage`와 네 기능 화면은 이 계획에서 바꾸지 않는다** (실제 결과 화면이 생기는 후속 UI 작업에서 덧붙인다. D-17)
  - 요구사항: 5, 6, 8, 18.1, 1.3
  - 선행: 4.7, 4.11
  - 검증: `FT src/test/member/SaveRecordButton.test.tsx` (게스트에서 미렌더링, 동의 없음에서 안내)

- [ ]* 4.17 규칙 기반 추천 연결과 근거 표시
  - 파일: `src/components/RecommendationBasis.tsx`, `src/api/memberClient.ts`(함수 추가), `src/test/components/RecommendationBasis.test.tsx`
  - 변경: `POST /me/recommendations` 호출과 `basis`(사용한 기록 종류, AI 사용 여부, 폴백 여부) 표시. `recommendation: null`이면 게스트와 같은 방식으로 클라이언트가 미션을 만든다. 규칙 기반은 기록을 AI에 보내지 않는다고 표시
  - 요구사항: 9.8, 17.7, 18
  - 선행: 2.9, 4.16
  - 검증: `FT src/test/components/RecommendationBasis.test.tsx`

- [ ]* 4.18 회원 리포트 방식 선택과 `memberReportClient.ts`
  - 파일: `src/api/memberReportClient.ts`, `src/components/ReportModeChooser.tsx`, `src/test/memberReportClient.test.ts`, `src/test/components/ReportModeChooser.test.tsx`
  - 변경: 공개 방식과 기록 사용 방식을 선택하게 하고(회원도 공개 방식 선택 가능), 기록 사용 시 포함할 종류와 기간, 미리 보기를 표시. `429`는 기존 `parseRetryAfter` 재사용. 두 동의가 없으면 공개 방식을 안내. 기존 `reportClient.ts`는 수정하지 않는다
  - 요구사항: 10.1~10.4, 17.6, 17.7
  - 선행: 3.7, 4.11
  - 검증: `FT src/test/memberReportClient.test.ts`, `FT src/test/components/ReportModeChooser.test.tsx`, `FT src/test/reportClient.test.ts`
  - 게이트: D-09

- [~] 4.19 안내 문구와 일반 오류 화면
  - 파일: `src/data/memberCopy.ts`, `src/components/ReflectionNotice.tsx`, `src/test/components/ReflectionNotice.test.tsx`
  - 변경: 점괘와 추천이 자기 성찰을 위한 참고라는 문구와 서버 메시지를 노출하지 않는 일반 오류 문구. 색은 `@theme` 토큰 이름으로만
  - 요구사항: 18.4, 18.6
  - 선행: 4.7
  - 검증: `FT src/test/components/ReflectionNotice.test.tsx`

- [~] 4.20 모바일·데스크톱·접근성·reduced motion 점검
  - 파일: `src/test/**` (점검 테스트), 수동 점검 체크리스트를 PR에 첨부
  - 변경: 새 화면의 키보드 이동, 포커스 표시, `aria-live` 알림, 모바일 폭과 데스크톱 폭 레이아웃, 모션의 reduced motion 대응, `#` HEX 색 리터럴 없음, 외부 CDN과 글꼴 없음을 확인한다
  - 요구사항: 18.1, 18.5
  - 선행: 4.9~4.19
  - 검증: `FALL`, 수동 점검 체크리스트

### Phase 4 완료 조건
- 게스트가 로그인 없이 네 기능을 이전과 같이 이용하며, 게스트 경로가 `Authorization` 헤더를 보내지 않는다.
- `sessionStorage`가 `pkceStore.ts` 한 파일의 키 세 개에만 쓰이고, `localStorage`와 쿠키에는 쓰지 않는다.
- 토큰, 기록, 동의 상태는 메모리에만 있다.
- 4.9, 4.11은 D-14 문구 확정 후에 끝난다. 4.15는 D-21 승인 전까지 노출되지 않는다.
- `npm run test`, `npm run lint`, `npm run build`가 통과한다.

---

## Phase 5. 통합 검증 및 배포 준비

범위: 오프라인 통합 검증과 배포 전 체크리스트. **이 Phase에서도 실제 AWS 접근과 배포는 사용자의 별도 승인 후에만 수행한다.** 아래 5.9, 5.10은 승인 후 작업이다.

- [~] 5.1 백엔드 전체 테스트와 타입 검사
  - 파일: 없음 (실행)
  - 변경: 실패한 테스트는 원인을 고친 뒤 재실행한다. 기존 테스트를 약화하지 않는다
  - 요구사항: 전체
  - 선행: Phase 0~3 완료분
  - 검증: `BT` (backend 전체), `BTC`

- [~] 5.2 프런트엔드 전체 검증
  - 파일: 없음 (실행)
  - 변경: 기존 테스트 무수정 통과(4.2 예외 제외), 새 테스트 통과
  - 요구사항: 18
  - 선행: Phase 4
  - 검증: `FALL`

- [~] 5.3 공개 `/report` 회귀 모음
  - 파일: `backend/test/regression.public.test.ts` (신규, 기존 테스트를 묶는 목록과 단언)
  - 변경: `guestPolicy`, `dependencyDirection`, `template`, 기존 `createHandler` 테스트, `verifyBuild`, `deploy`, 프런트 `reportClient`, `sharedParity`가 통과함을 확인한다. 공개 리소스의 템플릿 diff가 0줄임을 `git diff -- backend/template.yaml`로 사람이 확인한다 (추가만 있어야 한다)
  - 요구사항: 17.1~17.11, 2.11
  - 선행: 5.1, 5.2
  - 검증: `BT test/regression.public.test.ts`, `BT test/guestPolicy.test.ts`, `FT src/test/reportClient.test.ts`

- [ ]* 5.4 사용자 격리 통합 테스트 (전 kind × 전 메서드)
  - 파일: `backend/test/member/isolation.full.test.ts`
  - 변경: 1.23, 2.3의 순회에 추천, 내보내기, AI 경로(가짜 `BedrockPort`)를 포함해 확장한다
  - 요구사항: 4.12
  - 선행: 2.10, 3.13
  - 검증: `BT test/member/isolation.full.test.ts`

- [ ]* 5.5 동의 시나리오 통합 매트릭스
  - 파일: `backend/test/member/consentMatrix.full.test.ts`
  - 변경: 1.24, 2.10, 3.13을 하나의 기대 결과표로 통합하고 AI 호출 횟수 0을 모든 비AI 경로에서 단언한다
  - 요구사항: 3, 9.14, 10.2, 13
  - 선행: 3.13
  - 검증: `BT test/member/consentMatrix.full.test.ts`

- [~] 5.6 삭제·purge 동시성 속성 테스트 (T-01 ~ T-11)
  - 파일: `backend/test/member/deletion.properties.test.ts`
  - 변경: 13.1의 T-01~T-11을 결정적 스케줄러로 한 파일에서 점검한다 (T-09는 1.13 완료 후 활성화). 모든 읽기 경로(목록, 단건, PATCH 사전 읽기, POST 멱등 응답, 내보내기, 규칙 추천 입력, AI 입력)가 purge 범위의 기록을 반환하지 않음을 순회로 확인. **InMemory 모사가 실제 DynamoDB와 다를 수 있다는 한계(V-M12, V-M13)를 파일 상단에 명시**
  - 요구사항: 12.10, 12.11, 13.13, 14.6, 14.10~14.12
  - 선행: 1.22, 1.13(T-09만)
  - 검증: `BT test/member/deletion.properties.test.ts`
  - 게이트: **D-08 (T-09 기대값, G2)**, D-11 수치 (재시도 시나리오의 기대값, G2)

- [~] 5.7 빌드, 템플릿, 함수 번들 검증 (로컬, AWS 불필요)
  - 파일: 없음 (실행)
  - 변경: `sam validate --lint` 후 `sam build`(로컬 번들), 함수별 `verify-build`. 로컬 빌드만 하며 `sam deploy`는 실행하지 않는다
  - 요구사항: 17.1, 4.8
  - 선행: 1.30, 3.11 (3단계 포함 시)
  - 검증: `SAMV`, `sam build --template-file backend/template.yaml`, `npm --prefix backend run verify-build`

- [~] 5.8 AWS 배포 전 체크리스트 문서
  - 파일: `backend/README.md`의 회원 배포 절(기존 README 구조를 따라 추가). 별도 승인 후 수행
  - 변경: 다음을 점검 항목으로 적는다: (1) aws-backend Task 13(공개 스택 첫 배포)이 끝났는가, (2) G3 결정(D-01, D-03, D-04, D-05, D-11, D-12, D-13, D-14, D-21)이 확정되었는가, (3) D-21 미승인이면 `DELETE /me/account`와 `AccountDeletionFunction`의 계정 삭제 경로를 배포에서 제외했는가, (4) 변경 세트에서 공개 리소스에 `Replacement`/`Remove`가 없는가(V-M9), (5) 종료 보호 설정 절차와 `Retain` 정리 절차(V-M10), (6) 배포 주체 권한 정의(`deployer-verify-policy.json`은 현재 Bedrock 검증 권한만 있어 회원 리소스용 권한이 정의되어 있지 않다), (7) 3단계 배포 시 D-16 해소, (8) 보존 기간 값 주입, (9) `.env.example`에 실제 값이 없음, (10) 프런트 환경 변수와 콜백 URL 정합
  - 요구사항: 14.7, 16, 17
  - 선행: 5.1~5.7
  - 검증: 체크리스트 항목별 상태 표. 문서 검토

- [~] 5.9 배포 후 수동 검증 목록 작성 (실행은 승인 후)
  - 파일: `backend/README.md` (같은 절)
  - 변경: V-M1(JWT Authorizer가 액세스 토큰을 받는가), V-M2(`401`/`429` 응답의 CORS 헤더), V-M3, V-M12, V-M13(실제 DynamoDB 트랜잭션과 동시 요청, 삭제 시작과 쓰기의 경쟁), V-M4(TTL 지연), V-M6(삭제 후 토큰), V-M9, V-M10 항목별로 명령, 기대 결과, 실패 시 대안(design 12.1)을 적는다. **이 작업에서는 AWS에 접속하지 않는다**
  - 요구사항: 4.8, 14.11
  - 선행: 5.8
  - 검증: 문서 검토

- [ ]* 5.10 문서·steering 동기화 (사용자 승인 후)
  - 파일: `.kiro/steering/structure.md`, `.kiro/steering/tech.md`, `.kiro/steering/product.md`, `arcana-aws-backend` Spec 문서
  - 변경: design 11.4의 후속 문서 정리를 수행한다: 새 폴더(`src/member/`, `src/api/auth/`, `backend/src/member/`), 새 의존성, 확장된 `verify-build`, `product.md`의 "알려진 충돌(미결)" 해결 방향, aws-backend 요구사항 2.9, 5.1, 5.8, 6.2, 7.6의 "게스트 이용에 적용" 명시. **승인 없이 이 문서들을 수정하지 않는다**
  - 요구사항: 17
  - 선행: 사용자 승인, 구현 완료분
  - 검증: 문서 diff 검토, `FALL`

- [ ]* 5.11 첫 회원 리소스 배포 (**사용자의 별도 승인 후에만**)
  - 파일: 없음
  - 변경: 이 계획의 범위 밖 작업이다. 5.8 체크리스트가 모두 충족되고 사용자가 배포를 승인한 경우에만, 기존 `deploy.ts` 흐름으로 수행한다. 승인 없이는 시작하지 않는다
  - 요구사항: 17
  - 선행: 5.8, 5.9, aws-backend Task 13, 사용자 승인
  - 검증: 승인 후 정의

### Phase 5 완료 조건
- 백엔드와 프런트엔드의 모든 오프라인 테스트, 타입 검사, 린트, 빌드, `sam validate --lint`, 함수별 `verify-build`가 통과한다.
- 공개 `/report` 회귀가 통과하고 공개 리소스의 템플릿 diff에 변경이 없다.
- 격리, 동의 매트릭스, 삭제·purge 동시성 테스트가 통과한다 (T-09는 D-08 해소 후).
- 배포 전 체크리스트와 배포 후 검증 목록이 작성되었다. **실제 AWS 접근과 배포(5.11)는 사용자 승인 전까지 수행하지 않는다.**
