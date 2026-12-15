# Requirements Document

## Introduction

ARCANA는 타로를 진입점으로 삼아 사용자의 자기 성찰, 실제 행동, 목표 설정을 돕는 웹 서비스다. 이 Spec은 **게스트 우선(Guest-first) + 선택적 회원가입(Optional Account)** 정책을 바탕으로, 로그인한 사용자가 동의한 범위에서 활동 기록을 누적하고, 그 기록을 개인화 미션 추천과 AI 신년 리포트에 활용하는 기능의 요구사항을 정의한다.

### 배경과 범위

- 이 단계에서는 요구사항 문서(`requirements.md`)만 작성한다. 설계, 작업 목록, 코드, 인프라, 테스트는 다루지 않는다.
- 기존 `arcana-aws-backend` Spec은 수정하지 않는다. 그 Spec의 "사용자 입력 미저장"(요구사항 5.1), "브라우저 저장소 미사용"(5.8), "DynamoDB 미도입"(2.9, 7.6), "`POST /report`가 유일한 업무 경로"(6.2)는 **게스트 이용에 계속 적용**된다. 회원 기록 기능이 이 항목과 충돌하는 부분은 이 Spec이 승인된 뒤 후속 단계에서 `arcana-aws-backend` Spec을 수정해 정리한다. 그 전까지 현재 구현은 기존 정책을 따른다.
- 이 Spec은 목표 이용 경험과 보호 요건을 정한다. 구현 방식(인증 서비스 설정, 저장소 구조, 토큰 저장, 추천 알고리즘 등)은 확정하지 않으며, 해당 항목은 "미결정 기술 사항"에 모아 `design.md`에서 결정한다.
- 아키타입 질문지, 카드 배정 알고리즘, 미션 콘텐츠와 분야, 난이도의 구체적인 값은 이 Spec에서 정하지 않는다.

### 제품 맥락

| 기능 | 게스트 | 로그인 사용자 |
|---|---|---|
| 나의 운명 아키타입 | 체험 가능 | 체험 및 동의한 결과 기록 |
| 오늘의 운명 미션 | 체험 및 수행 가능 | 수행 이력 누적 및 개인화 추천 |
| AI 신년 리포트 | 기존 공개 방식으로 이용 | 동의한 활동 기록을 활용하는 개인화 리포트 |
| 타로 운세 | 체험 가능 | 동의한 이용 이력 기록 |
| 여러 세션에 걸친 기록 | 제공하지 않음 | 동의 후 제공 |
| 여러 기기 간 기록 연동 | 제공하지 않음 | 제공 |

활동 기록은 "아키타입으로 자신을 이해하고, 미션으로 오늘의 행동을 정하고, 시간이 쌓이면 그 기록이 한 해를 돌아보는 재료가 되어 신년 리포트의 목표 설정으로 이어진다"는 경험을 가능하게 하는 재료다. 활동 기록이 없어도 네 기능은 모두 게스트로 쓸 수 있어야 한다.

## Glossary

- **ARCANA_Frontend**: `src/`의 React 웹 애플리케이션.
- **Guest**: 로그인하지 않고 ARCANA를 이용하는 사용자.
- **Member**: 자발적으로 계정을 만들고 로그인한 사용자.
- **Account**: Member의 계정. 로그인 식별 정보와 동의 상태, 활동 기록의 소유 단위다.
- **Public_API**: 기존 `arcana-aws-backend`가 제공하는 인증 없는 API. 현재 `POST /report` 하나다.
- **Member_API**: 인증된 Member만 호출할 수 있는 별도 API. Public_API와 경로 및 권한 구분이 분리된다. 같은 API 게이트웨이를 공유할지 별도로 둘지는 design.md에서 정한다.
- **Public_Report**: Public_API의 `POST /report`. Guest를 위한 기존 신년 리포트.
- **Member_Report**: Member_API가 제공하는 개인화 신년 리포트. Member가 동의한 활동 기록을 입력 자료로 포함할 수 있다.
- **Activity_Record**: Member의 활동 하나를 나타내는 기록 단위. 종류는 Archetype_Record, Mission_Record, Goal_Record, Fortune_Record다.
- **Archetype_Record**: 아키타입 결과 기록. 배정된 메이저 아르카나 카드와 시점을 포함한다.
- **Mission_Record**: 미션 하나의 생성, 수락, 수행, 완료, 건너뜀 상태와 시점을 담은 기록.
- **Goal_Record**: Member가 세운 목표와 진행 상태를 담은 기록.
- **Fortune_Record**: 타로 운세 이용 이력. 선택한 분야와 카드, 시점을 포함한다.
- **Free_Text**: Member가 직접 입력한 자유 서술 내용(미션 수행 소감, 목표 설명, 회고 문장 등).
- **Storage_Consent**: 개인 활동 기록의 저장과 누적에 대한 동의. 저장된 기록을 규칙 기반 개인화 추천에 사용하는 것도 이 동의 범위에 속한다.
- **Analysis_Consent**: 저장된 활동 기록을 AI 모델을 통한 분석(AI 기반 추천과 Member_Report 생성 포함)에 사용하는 것에 대한 동의. Storage_Consent와 독립된 동의이며, AI 분석에는 두 동의가 모두 필요하다.
- **Consent_State**: Account가 가진 Storage_Consent와 Analysis_Consent의 현재 값, 동의 문구 버전, 변경 시각.
- **Rule_Based_Personalization**: 저장된 활동 기록을 AI 모델 없이 사전에 정한 규칙(집계, 필터, 조건 매칭 등)만으로 처리해 다음 미션이나 목표를 추천하는 처리. 기록을 AI 모델에 전달하지 않는다.
- **AI_Analysis**: 저장된 활동 기록을 생성형 AI 모델에 입력으로 전달하는 처리. AI 기반 미션 추천과 Member_Report 생성이 여기에 속한다.
- **Personalization**: Rule_Based_Personalization과 AI_Analysis를 아우르는 상위 용어. 활동 기록을 입력으로 삼아 다음 미션이나 목표를 추천하거나 Member_Report를 생성하는 처리.
- **Retention_Period**: Activity_Record를 보관하는 기간. 구체값은 design.md에서 정한다.
- **Data_Export**: Member가 자신의 Activity_Record를 내려받는 기능.
- **Sensitive_Data**: Free_Text, AI 응답 원문, 이메일 주소 등 개인을 식별하거나 내면의 내용을 담을 수 있는 값.
- **Log_Sink**: 서비스 로그가 기록되는 곳(현재 CloudWatch Logs).
- **Major_Arcana**: 22장의 메이저 아르카나 카드 데이터(`backend/shared/tarot/majorArcana.ts`).
- **Fortune_Category**: 타로 운세 다섯 분야(연애운, 금전운, 학업운, 진로운, 대인관계운).

## Requirements

### Requirement 1: 게스트 접근과 비회원 기능 이용

**User Story:** 첫 방문 사용자로서, 회원가입이나 로그인 없이 네 기능을 체험하고 싶다. 그래야 서비스를 부담 없이 알아볼 수 있다.

#### Acceptance Criteria

1. THE ARCANA_Frontend SHALL 첫 화면과 네 기능(아키타입, 미션, 신년 리포트, 운세)의 진입에 로그인이나 회원가입을 요구하지 않는다.
2. THE ARCANA_Frontend SHALL Guest가 네 기능을 로그인 없이 끝까지 체험할 수 있게 한다.
3. THE ARCANA_Frontend SHALL Guest에게 회원가입을 강제하는 화면, 차단 대화상자, 이용 횟수 제한 안내를 표시하지 않는다.
4. THE ARCANA_Frontend SHALL 회원가입과 로그인 진입점을 Guest가 원할 때 찾을 수 있는 선택 항목으로만 제공한다.
5. THE ARCANA_Frontend SHALL Guest 이용 중 생기는 임시 데이터를 현재 브라우저 실행 중 메모리에서만 관리하고 영구 저장하지 않는다.
6. THE Backend SHALL Guest의 활동을 개인별 서버 기록으로 자동 저장하지 않는다.
7. THE Backend SHALL Guest의 요청에서 개인을 식별하는 값을 만들거나 Activity_Record와 연결하지 않는다.
8. THE ARCANA_Frontend SHALL Guest 화면에서 Member 전용 기능(기록 조회, 개인화 추천, 개인화 리포트)이 로그인과 동의가 필요한 선택 기능임을 사용자에게 안내한다.
9. WHEN Guest가 로그인하거나 가입하면, THE ARCANA_Frontend SHALL 메모리에 있던 Guest 임시 데이터를 사용자 동의 없이 Account에 저장하지 않는다.

### Requirement 2: 선택적 회원가입과 로그인

**User Story:** 사용자로서, 기록을 쌓고 개인화 기능을 쓰고 싶을 때만 직접 계정을 만들고 싶다.

#### Acceptance Criteria

1. THE Member_API SHALL 사용자가 자발적으로 Account를 만드는 방법을 제공한다.
2. THE Member_API SHALL 인증된 Member만 Member 전용 기능을 사용하게 한다.
3. THE ARCANA_Frontend SHALL 회원가입과 로그인을 시작하기 전에 Member 기능이 선택 사항이며, 가입 자체가 기록 저장이나 AI 활용 동의를 뜻하지 않음을 알린다.
4. THE Account SHALL 가입 직후 Storage_Consent와 Analysis_Consent를 모두 "동의하지 않음" 상태로 시작한다.
5. WHEN Member가 로그인하면, THE ARCANA_Frontend SHALL Consent_State를 확인하고 두 동의가 모두 없는 경우에도 네 기능을 Guest와 같은 방식으로 이용하게 한다.
6. THE Backend SHALL 가입과 인증에 필요한 최소 식별 정보만 수집한다.
7. THE Backend SHALL 비밀번호 원문을 저장하거나 로그에 기록하지 않는다.
8. THE Backend SHALL 인증 토큰과 비밀번호를 Log_Sink에 기록하지 않는다.
9. IF 로그인에 실패하면, THEN THE ARCANA_Frontend SHALL 일반 오류 안내를 표시하고 서버 오류 메시지 원문과 계정 존재 여부를 노출하지 않는다.
10. WHEN Member가 로그아웃하면, THE ARCANA_Frontend SHALL 메모리에 있는 인증 정보와 조회한 Activity_Record를 제거한다.
11. THE ARCANA_Frontend SHALL 로그인 여부와 무관하게 기존 Public_API 호출과 Guest 경험을 바꾸지 않는다.
12. 소셜 로그인 지원 여부, 인증 흐름, 토큰의 저장과 갱신 방식은 이 Spec에서 확정하지 않으며 design.md에서 정한다.

### Requirement 3: 동의 관리 (저장 동의와 AI 분석 활용 동의의 분리)

**User Story:** Member로서, 내 기록을 저장하는 것과 AI가 분석하는 것을 각각 따로 허락하고 싶다. 그래야 내가 원하는 범위만 쓰이게 할 수 있다.

#### Acceptance Criteria

1. THE Backend SHALL Storage_Consent와 Analysis_Consent를 서로 독립된 두 동의로 취급하고 각각 따로 저장한다.
2. THE ARCANA_Frontend SHALL 두 동의를 각각 별도의 선택 항목으로 보여 주고, 하나를 묶어서 한 번에 동의하게 하는 UI를 제공하지 않는다.
3. THE ARCANA_Frontend SHALL 동의 항목마다 무엇을 저장하거나 사용하는지, 어떤 목적에 쓰는지, 얼마나 보관하는지, 철회와 삭제 방법을 쉬운 한국어로 안내한다.
4. THE ARCANA_Frontend SHALL 어느 동의에도 미리 선택된 상태를 두지 않는다.
5. THE Backend SHALL 로그인 또는 회원가입만으로 어떤 동의도 부여된 것으로 취급하지 않는다.
6. THE Backend SHALL 동의하지 않은 Member에게도 동의가 필요 없는 기능을 제한 없이 제공한다.
7. THE Backend SHALL Storage_Consent가 없으면 해당 Member의 Activity_Record를 저장하거나 누적하지 않는다.
8. THE Backend SHALL 저장된 Activity_Record를 사용하는 처리를 다음 표의 동의 요건에 따라서만 수행한다.

   | 처리 | Storage_Consent | Analysis_Consent |
   |---|---|---|
   | 규칙 기반 개인화 추천(Rule_Based_Personalization) | 필요 | 불필요 |
   | AI 모델을 통한 활동 기록 분석과 AI 기반 추천(AI_Analysis) | 필요 | 필요 |
   | Member_Report의 활동 기록 반영 | 필요 | 필요 |

9. THE Backend SHALL Analysis_Consent가 없으면 Activity_Record를 AI 모델에 전달하지 않는다. 이 경우에도 Storage_Consent가 있으면 Rule_Based_Personalization은 수행할 수 있다.
10. THE Backend SHALL Storage_Consent가 없으면 Analysis_Consent가 있어도 저장된 Activity_Record를 어떤 개인화 처리의 입력으로도 사용하지 않는다.
11. THE Backend SHALL Storage_Consent와 Analysis_Consent의 값을 서로의 값에서 유도하지 않는다. 한 동의의 부여나 철회가 다른 동의의 값을 자동으로 바꾸는지는 이 Spec에서 확정하지 않으며, 바꾸려면 요구사항에 명시한다.
12. THE Backend SHALL 각 동의가 변경될 때 변경 후 값, 동의 문구 버전, 변경 시각을 Consent_State에 남긴다.
13. THE Backend SHALL Consent_State 변경을 인증된 해당 Member 본인의 요청으로만 허용한다.
14. WHEN 동의 문구가 의미 있게 바뀌면, THE Backend SHALL 새 문구 버전에 대한 재동의를 받기 전까지 기존 동의를 새 목적에 확장하지 않는다.
15. THE ARCANA_Frontend SHALL Member가 현재 동의 상태를 언제든 확인하고 바꿀 수 있는 화면을 제공한다.
16. THE ARCANA_Frontend SHALL 동의를 얻지 못했거나 철회된 기능을 이유로 다른 기능의 이용을 막거나 불이익을 주지 않는다.
17. THE ARCANA_Frontend SHALL 동의가 필요한 기능을 쓰려는 시점에 필요한 동의가 없으면 어떤 동의가 필요한지 안내하고, 동의 없이도 쓸 수 있는 방법(Guest 방식)을 함께 안내한다.
18. THE ARCANA_Frontend SHALL 규칙 기반 추천은 기록을 AI 모델에 보내지 않는다는 점과, AI 분석은 기록이 AI 모델에 전달된다는 점을 동의 안내에서 구분해 설명한다.

### Requirement 4: 사용자별 데이터 접근 통제

**User Story:** Member로서, 내 활동 기록을 다른 사람이 볼 수 없길 원한다.

#### Acceptance Criteria

1. THE Backend SHALL 모든 Activity_Record와 Consent_State를 소유한 Account에 연결해 저장하고 다른 Account의 데이터와 논리적으로 분리한다.
2. THE Member_API SHALL 모든 요청에서 인증 정보로부터 Account를 식별하고, 요청 본문이나 경로의 사용자 식별자를 소유자 판단에 쓰지 않는다.
3. THE Member_API SHALL 인증 정보가 없거나 유효하지 않은 요청을 거부하고 Activity_Record 존재 여부를 알려 주지 않는다.
4. THE Member_API SHALL Member가 자신의 Activity_Record만 조회, 수정, 삭제하게 한다.
5. IF 요청이 다른 Account의 Activity_Record를 가리키면, THEN THE Member_API SHALL 존재하지 않는 기록과 구분할 수 없는 응답을 반환한다.
6. THE Backend SHALL 서비스 운영자와 개발자의 계정이 Member의 Activity_Record 원문에 기본적으로 접근하지 못하도록 권한을 최소화한다.
7. THE Backend SHALL Member_API가 사용하는 실행 권한을 필요한 기록 작업에만 한정한다.
8. THE Member_API SHALL Public_API와 경로 및 인증 요건이 분리되어, Public_API를 호출해 Member 데이터에 접근할 수 없다.
9. THE Member_API SHALL 허용된 출처에서 오는 브라우저 요청만 처리하도록 CORS를 제한하고 와일드카드(`*`)를 쓰지 않는다.
10. THE Member_API SHALL 모든 요청 본문을 스키마로 검증하고, 정의되지 않은 필드, 허용 크기 초과, 잘못된 형식을 거부한다.
11. THE Member_API SHALL 요청 빈도 제한과 입력 길이 제한을 적용해 비용 악용을 막는다.
12. THE Backend SHALL 서로 다른 두 Account 사이의 데이터 격리를 검증하는 테스트를 가진다.

### Requirement 5: 아키타입 결과 기록

**User Story:** Member로서, 내가 발견한 아키타입 카드를 기록해 두고 시간이 지난 뒤 다시 보고 싶다.

#### Acceptance Criteria

1. THE ARCANA_Frontend SHALL Guest와 Member 모두 아키타입 체험을 로그인 없이 시작하고 결과를 확인하게 한다.
2. WHERE Member가 Storage_Consent를 부여했으면, THE ARCANA_Frontend SHALL 아키타입 결과를 기록으로 저장할지 Member가 결과 화면에서 선택하게 한다.
3. WHEN Member가 아키타입 결과 저장을 선택하면, THE Member_API SHALL Archetype_Record를 해당 Account에 저장한다.
4. THE Archetype_Record SHALL 배정된 카드(Major_Arcana 22장 중 하나)와 결과를 얻은 시각을 포함한다.
5. THE Archetype_Record SHALL 아키타입 질문에 대한 답변 원문을 기본 항목으로 포함하지 않는다. 답변이나 해석 문장을 저장할지는 데이터 최소 수집 원칙에 따라 design.md에서 정한다.
6. IF Storage_Consent가 없으면, THEN THE Member_API SHALL Archetype_Record 저장 요청을 거부한다.
7. THE Member_API SHALL Member가 같은 시점에 여러 Archetype_Record를 쌓아 시간에 따른 변화를 볼 수 있게 한다.
8. THE ARCANA_Frontend SHALL 저장 여부와 무관하게 결과 화면이 카드 이름과 키워드에 그치지 않고 자기 성찰을 돕는 해석을 제공하도록 한다. 질문지와 카드 배정 방식은 후속 설계에서 정한다.

### Requirement 6: 미션 생성, 수행, 완료, 건너뜀 이력

**User Story:** Member로서, 내가 받은 오늘의 미션과 수행 결과를 기록해 두고 싶다. 그래야 나의 실천이 쌓이는 것을 볼 수 있다.

#### Acceptance Criteria

1. THE ARCANA_Frontend SHALL Guest와 Member 모두 로그인 없이 미션을 받고 수행하게 한다.
2. WHERE Member가 Storage_Consent를 부여했으면, THE Member_API SHALL 미션의 생성, 수락, 완료, 건너뜀 상태 변화를 Mission_Record로 저장한다.
3. THE Mission_Record SHALL 연결된 카드(Major_Arcana), 미션의 분야와 난이도, 상태, 상태가 바뀐 시각을 포함한다.
4. THE Mission_Record SHALL 상태를 "제안됨", "진행 중", "완료", "건너뜀" 중 하나로 가지며, 허용된 순서대로만 바뀌게 한다. 상태 이름과 전이 규칙의 세부는 design.md에서 정한다.
5. WHEN Member가 미션을 완료하거나 건너뛰면, THE Member_API SHALL 그 결과와 시각을 해당 Mission_Record에 기록한다.
6. WHERE Member가 수행 소감을 입력하면, THE Backend SHALL 소감 Free_Text를 선택 입력으로만 받고 소감 없이도 완료할 수 있게 한다.
7. THE Backend SHALL 미션 수행 소감 Free_Text의 길이를 제한하고 저장 여부와 형태를 design.md에서 정한 규칙에 따른다.
8. THE Member_API SHALL Member가 같은 미션의 상태를 되돌리거나 잘못 기록한 항목을 수정하거나 삭제하게 한다.
9. IF Storage_Consent가 없으면, THEN THE Member_API SHALL Mission_Record 저장 요청을 거부하고 Member는 Guest와 같은 방식으로 미션을 계속 수행할 수 있다.
10. THE Member_API SHALL 한 Member가 같은 날 받은 같은 미션을 중복 기록하지 않도록 멱등하게 처리한다.
11. 미션의 입력 데이터, 분야와 난이도의 구체값, 날짜별 갱신 방식은 이 Spec에서 확정하지 않는다.
12. THE Member_API SHALL 새 Mission_Record를 정해진 초기 상태와 초기 기록 버전으로 만들고, 상태나 피드백을 바꾸는 모든 요청에서 요청이 가정한 기록 버전이 현재 버전과 같을 때만 변경하며 성공한 변경마다 기록 버전을 올린다. 같은 버전을 가정한 동시 변경 중 하나만 성공하고 나머지는 버전 충돌로 응답한다. 초기 상태의 값과 허용된 전이는 design.md에서 정한다.
13. THE Member_API SHALL 미션 완료에 대한 구조화된 피드백을 완료 상태의 Mission_Record에서만 받고 저장한다. 다른 상태로 되돌리면 그 피드백을 제거한다.
14. WHEN 요청이 만들 결과가 Mission_Record의 현재 값과 같으면, THE Member_API SHALL 기록을 바꾸지 않고 성공으로 응답한다.

### Requirement 7: 사용자 목표와 진행 상태 기록

**User Story:** Member로서, 내가 세운 목표와 진행 상황을 기록하고 갱신하고 싶다. 그래야 미션과 리포트가 내 목표로 이어진다.

#### Acceptance Criteria

1. WHERE Member가 Storage_Consent를 부여했으면, THE Member_API SHALL 목표를 만들고 Goal_Record로 저장하게 한다.
2. THE Goal_Record SHALL 목표 제목, 출처(직접 입력, 추천 수락 등), 생성 시각, 진행 상태, 상태 변경 시각을 포함한다.
3. THE Goal_Record SHALL 진행 상태를 "진행 중", "달성", "보류", "포기" 등 제한된 값으로 가지며, 목록의 구체값은 design.md에서 정한다.
4. THE Member_API SHALL Member가 목표를 수정하고 진행 상태를 바꾸고 삭제하게 한다.
5. THE Goal_Record SHALL 하나 이상의 Mission_Record나 Member_Report 결과와 선택적으로 연결될 수 있다. 연결 방식은 design.md에서 정한다.
6. WHEN Member가 목표 설명 Free_Text를 입력하면, THE Backend SHALL 길이를 제한하고 정의된 스키마로만 받는다.
7. IF Storage_Consent가 없으면, THEN THE Member_API SHALL Goal_Record 저장 요청을 거부한다.
8. THE ARCANA_Frontend SHALL 목표 진행 상태를 Member가 쉽게 확인하고 바꿀 수 있는 화면 흐름을 제공한다.

### Requirement 8: 타로 운세 이용 이력

**User Story:** Member로서, 내가 본 운세 이력을 기록해 두고 싶다. 운세는 가볍게 시작해 나중에 자기 성찰의 재료가 될 수 있어야 한다.

#### Acceptance Criteria

1. THE ARCANA_Frontend SHALL Guest와 Member 모두 로그인 없이 Fortune_Category 다섯 분야의 운세를 보게 한다.
2. WHERE Member가 Storage_Consent를 부여했으면, THE Member_API SHALL 운세 이용 이력을 Fortune_Record로 저장하게 한다.
3. THE Fortune_Record SHALL 선택한 Fortune_Category, 해당 카드(Major_Arcana), 이용 시각을 포함한다.
4. THE Fortune_Record SHALL 운세 해석 문구 원문을 포함하지 않는다. 카드와 분야로부터 같은 해석을 다시 찾을 수 있기 때문이다.
5. IF Storage_Consent가 없으면, THEN THE Member_API SHALL Fortune_Record 저장 요청을 거부한다.
6. THE ARCANA_Frontend SHALL 운세 결과를 아키타입, 미션, 신년 리포트로 이어지는 보완 진입점으로 연결할 수 있게 한다. 구체적인 연결 방식은 후속 설계에서 정한다.
7. 운세에서 카드를 정하는 방식은 이 Spec에서 확정하지 않는다.

### Requirement 9: 활동 이력을 활용한 미션 추천

**User Story:** Member로서, 내가 해 온 활동에 맞는 다음 미션과 목표를 추천받고 싶다. 그래야 미션이 매일 무작위 문구가 아니라 내 실천으로 이어진다.

#### Acceptance Criteria

1. THE Backend SHALL 미션 추천에서 저장된 Activity_Record를 규칙만으로 사용하는 처리(Rule_Based_Personalization)와 AI 모델에 전달해 분석하는 처리(AI_Analysis)를 구분한다.
2. WHERE Member가 Storage_Consent를 부여했으면, THE Member_API SHALL 저장된 Activity_Record를 입력으로 삼아 Rule_Based_Personalization으로 다음 미션과 목표를 추천할 수 있다. 이 처리는 Analysis_Consent를 요구하지 않으며, 기록을 AI 모델에 전달하지 않는다.
3. WHERE Member가 Storage_Consent와 Analysis_Consent를 모두 부여했으면, THE Member_API SHALL 저장된 Activity_Record를 AI_Analysis의 입력으로 사용해 다음 미션과 목표를 추천할 수 있다.
4. THE 추천 SHALL 최근 Mission_Record의 완료와 건너뜀 경향, Goal_Record의 진행 상태, Archetype_Record의 카드 중 design.md에서 정한 범위만 입력으로 사용한다.
5. IF Storage_Consent가 없으면, THEN THE Backend SHALL Rule_Based_Personalization과 AI_Analysis를 모두 수행하지 않고, 해당 요청에는 Guest와 같은 방식의 미션을 제공한다.
6. IF Storage_Consent는 있고 Analysis_Consent가 없으면, THEN THE Backend SHALL Activity_Record를 AI 모델에 전달하지 않고, Rule_Based_Personalization 또는 Guest와 같은 방식의 미션으로 응답한다.
7. THE 추천 결과 SHALL 22장 Major_Arcana 중 카드와 연결되어, 타로 경험과 실천 과제가 이어지게 한다.
8. THE ARCANA_Frontend SHALL 추천이 기록에 기반했음을 사용자에게 알리고, 어떤 종류의 기록이 사용되었는지, 그리고 AI 모델이 사용되었는지 여부를 확인할 수 있게 한다.
9. THE ARCANA_Frontend SHALL Member가 추천을 거절하거나 다른 미션을 요청하게 한다.
10. THE Backend SHALL 추천 처리에서 Free_Text 원문을 기본 입력에 포함하지 않는다. 포함 여부와 범위는 design.md에서 정하며, AI_Analysis에 포함하려면 Analysis_Consent 범위 안이어야 한다.
11. THE Backend SHALL 추천 과정에서 Sensitive_Data를 Log_Sink에 기록하지 않는다.
12. IF 추천 생성에 실패하면, THEN THE ARCANA_Frontend SHALL 일반 오류 안내를 표시하고 Guest 방식 미션으로 이어서 쓸 수 있게 한다.
13. THE 요구사항 SHALL 추천 알고리즘이 확정되지 않은 상태에서 규칙 기반 방식과 AI 방식을 모두 허용한다. 어느 방식(규칙 기반, AI, 혼합)을 쓸지와 입력 형식은 이 Spec에서 확정하지 않으며 design.md에서 정한다.
14. WHERE 추천이 규칙 기반과 AI를 혼합하면, THE Backend SHALL AI 모델에 활동 기록이 전달되는 단계에만 AI_Analysis의 동의 요건(두 동의)을 적용하고, 기록이 AI 모델에 전달되지 않는 단계에는 Rule_Based_Personalization의 동의 요건(Storage_Consent)을 적용한다.

### Requirement 10: 활동 이력을 활용한 AI 신년 리포트

**User Story:** Member로서, 내가 동의한 한 해의 활동 기록을 바탕으로 개인화된 신년 리포트를 받고 싶다.

#### Acceptance Criteria

1. THE Member_Report SHALL 기존 Public_Report와 같은 구조의 결과(회고 분석, 새해 목표 추천, 실천 과제)를 제공하고, 활동 기록에서 얻은 근거를 추가로 반영할 수 있다.
2. WHERE Member가 Storage_Consent와 Analysis_Consent를 모두 부여했으면, THE Member_API SHALL 요청한 기간의 Activity_Record를 Member_Report 생성 자료로 포함할 수 있다. 둘 중 하나라도 없으면 Activity_Record를 Member_Report 생성 자료로 포함하지 않는다.
3. THE ARCANA_Frontend SHALL Member_Report 요청 전에 어떤 종류의 기록이 어떤 기간에 대해 포함되는지 Member에게 보여 주고, 포함할 기록 종류를 Member가 선택하거나 제외하게 한다.
4. IF Storage_Consent 또는 Analysis_Consent가 없으면, THEN THE Member_API SHALL Activity_Record를 포함하지 않고, Member가 직접 입력한 회고만으로 Member_Report를 요청하게 하거나 Public_Report 방식을 안내한다.
5. THE Member_API SHALL Member가 직접 입력한 회고 필드의 길이와 개수를 Public_Report와 같은 방식으로 검증한다.
6. THE Backend SHALL 활동 기록을 AI 입력으로 넘길 때 크기 한도를 두고, 한도를 넘으면 요약이나 선별 규칙을 적용한다. 한도와 규칙은 design.md에서 정한다.
7. THE Backend SHALL 사용자 입력과 활동 기록을 모델 지시문과 구분되는 데이터 영역에 넣어 지시문 삽입을 완화한다.
8. THE Backend SHALL 생성된 Member_Report 결과를 응답 형식에 맞는 경우에만 사용자에게 전달한다.
9. THE Backend SHALL 생성된 Member_Report와 AI 응답 원문을 저장할지 여부를 Member의 선택 없이 기본 저장하지 않는다. 저장 여부와 범위는 design.md에서 정한다.
10. THE Backend SHALL 활동 기록 원문, 모델 요청, 모델 응답을 Log_Sink에 기록하지 않는다.
11. IF 모델 호출이 실패하거나 제한되면, THEN THE Member_API SHALL Public_Report와 같은 의미의 오류 구분(제한, 서비스 불가, 형식 오류)으로 응답한다.
12. 신년 리포트에 포함할 활동 기록의 구체적인 범위는 이 Spec에서 확정하지 않는다.

### Requirement 11: 기록 조회와 기간별 확인

**User Story:** Member로서, 내 기록을 시간순으로 훑어보고 기간별로 돌아보고 싶다.

#### Acceptance Criteria

1. THE Member_API SHALL 인증된 Member가 자신의 Activity_Record를 종류별로 조회하게 한다.
2. THE Member_API SHALL 기간(시작일과 종료일)을 지정한 조회를 지원한다.
3. THE Member_API SHALL 조회 결과를 최신순으로 제공하고 많은 기록에도 응답 크기가 제한되도록 나누어 제공한다.
4. THE ARCANA_Frontend SHALL 기록을 월별 또는 연도별로 확인하는 화면을 제공한다.
5. THE ARCANA_Frontend SHALL 활동 기록 화면에서 완료한 미션 수, 목표 진행 상태 등 요약 정보를 보여 준다. 요약 항목은 후속 설계에서 정한다.
6. IF Member가 Storage_Consent를 철회했거나 기록이 없으면, THEN THE ARCANA_Frontend SHALL 빈 상태를 안내하고 새 기록을 만들기 위한 동의 절차를 선택적으로 안내한다.
7. THE Member_API SHALL Storage_Consent가 철회된 경우에도 철회 전에 저장된 본인의 기록 조회, 내보내기, 삭제를 허용한다.
8. THE ARCANA_Frontend SHALL 조회한 기록을 브라우저의 `localStorage`, `sessionStorage`, 쿠키에 저장하지 않고 메모리에서만 유지한다. 인증 정보의 보관 방식은 design.md에서 정하며 이 항목과 충돌하면 그 이유와 범위를 design.md에 명시한다.

### Requirement 12: 기록 내보내기와 개별 삭제

**User Story:** Member로서, 내 기록을 내려받고, 필요 없는 기록을 직접 지우고 싶다.

#### Acceptance Criteria

1. THE Member_API SHALL Member가 자신의 모든 Activity_Record와 Consent_State를 일반적으로 읽을 수 있는 형식의 파일로 내려받게 한다(Data_Export).
2. THE Data_Export SHALL 본인의 데이터만 포함하고 다른 Account의 정보를 포함하지 않는다.
3. THE Data_Export SHALL 내부 식별자나 보안 정보를 제외하고 Member가 이해할 수 있는 필드 이름과 값을 사용한다.
4. THE Member_API SHALL Member가 Activity_Record를 하나씩 선택해 삭제하게 한다.
5. THE Member_API SHALL Member가 종류별 또는 기간별로 여러 Activity_Record를 한 번에 삭제하게 한다.
6. THE ARCANA_Frontend SHALL 삭제 전에 확인 단계를 제공하고, 삭제가 되돌릴 수 없는 작업임을 알린다.
7. WHEN Member가 기록을 삭제하면, THE Backend SHALL 해당 기록을 이후 조회, 추천, 리포트 입력에서 즉시 제외한다.
8. THE Backend SHALL 삭제된 Activity_Record가 보존 기간(백업 포함)이 끝난 뒤에는 복구할 수 없게 되도록 한다. 백업과 복구 정책의 구체값은 design.md에서 정한다.
9. THE Backend SHALL 삭제 요청이 이미 삭제된 기록에 대해 반복되어도 같은 결과를 내도록 멱등하게 처리한다.
10. WHEN Member가 종류별, 기간별, 전체 대량 삭제를 요청하면, THE Backend SHALL 요청 시각을 기준 시각으로 정하고 기준 시각 이전에 생성된 기록만 삭제 대상으로 삼는다. 기준 시각 이후에 생성된 기록은 삭제 대상에 포함하지 않으며 조회에서 가려지지도 않는다.
11. THE Backend SHALL 대량 삭제의 처리가 끝나기 전에도 삭제 대상 기록을 조회, 단건 조회, 수정, 중복 생성 요청에 대한 기존 기록 응답, 내보내기, 추천, AI 분석 입력에서 제외한다.

### Requirement 13: 동의 철회

**User Story:** Member로서, 한 번 한 동의를 언제든 철회하고 싶다. 철회한 뒤에는 그 목적으로 내 기록이 쓰이지 않길 원한다.

#### Acceptance Criteria

1. THE ARCANA_Frontend SHALL Member가 Storage_Consent와 Analysis_Consent를 각각 독립적으로, 언제든 철회하게 하고, 철회 절차를 동의 절차만큼 쉽게 만든다.
2. WHEN Member가 Storage_Consent를 철회하면, THE Backend SHALL 새 Activity_Record의 저장과 누적을 즉시 중단한다.
3. WHEN Member가 Storage_Consent를 철회하면, THE ARCANA_Frontend SHALL 이미 저장된 기록을 계속 보관할지, 삭제할지 Member가 선택하게 한다.
4. WHEN Member가 Storage_Consent를 철회하면서 기록 삭제를 선택하면, THE Backend SHALL 해당 Account의 모든 Activity_Record를 삭제한다.
5. WHEN Member가 Storage_Consent를 철회하면서 기존 기록 보관을 선택하면, THE Backend SHALL 그 기록을 Member의 조회, 내보내기, 삭제 용도로만 유지하고, Storage_Consent를 다시 부여하기 전까지 Rule_Based_Personalization과 AI_Analysis의 입력으로 사용하지 않는다.
6. WHEN Member가 Analysis_Consent를 철회하면, THE Backend SHALL 이후의 모든 AI 분석, AI 기반 추천, Member_Report의 활동 기록 반영에서 기존 Activity_Record를 사용하지 않는다.
7. WHEN Member가 Analysis_Consent를 철회해도, THE Backend SHALL Storage_Consent를 변경하지 않으며 새 기록의 저장과 기존 기록의 보관을 유지한다. 이때 Storage_Consent가 있으면 Rule_Based_Personalization은 계속 사용할 수 있다.
8. THE Backend SHALL Storage_Consent 철회만으로 Analysis_Consent가 자동으로 철회되는지 여부를 이 Spec에서 확정하지 않는다. 이 항목은 미결정 사항으로 두며, 확정 전까지 Analysis_Consent의 값은 Member가 직접 바꾸기 전에는 바뀌지 않는다. 다만 요구사항 3.10에 따라 Storage_Consent가 없으면 Analysis_Consent가 있어도 AI 분석은 수행되지 않는다.
9. THE Backend SHALL 철회 시각과 철회한 동의 종류를 Consent_State에 남긴다.
10. THE Backend SHALL 철회 이후 들어오는 요청이 철회 이전 상태로 처리되지 않도록 요청마다 최신 Consent_State를 확인한다.
11. THE ARCANA_Frontend SHALL 철회가 이미 생성된 개인화 결과에 어떤 영향을 주는지(Member가 이미 내려받은 파일, 화면에 표시된 결과)를 안내한다.
12. 동의 철회의 구체적인 구현 방식은 이 Spec에서 확정하지 않는다.
13. WHEN Member가 Storage_Consent를 철회하면서 기록 삭제를 선택하면, THE Backend SHALL 13.4의 삭제 대상을 철회 요청 시각 이전에 생성된 기록으로 한정한다. 철회 뒤 Member가 다시 동의해 저장한 기록은 이 삭제에 포함하지 않는다. 기준 시각과 처리 완료 전 제외는 요구사항 12.10, 12.11과 같다.

### Requirement 14: 계정 삭제와 관련 기록 삭제

**User Story:** Member로서, 계정을 삭제하면 나와 관련된 모든 기록도 함께 사라지길 원한다.

#### Acceptance Criteria

1. THE Member_API SHALL Member가 자신의 Account를 직접 삭제하게 한다.
2. WHEN Member가 Account 삭제를 요청하면, THE ARCANA_Frontend SHALL 삭제될 데이터 범위와 되돌릴 수 없음을 안내하고 확인을 받는다.
3. THE ARCANA_Frontend SHALL 계정 삭제 전에 Data_Export를 먼저 내려받을 수 있음을 안내한다.
4. WHEN Account 삭제가 확정되면, THE Backend SHALL 해당 Account의 모든 Activity_Record와 Consent_State, 인증 식별 정보를 삭제한다.
5. THE Backend SHALL 계정 삭제 후 같은 인증 정보로 이전 기록에 접근하지 못하게 한다.
6. THE Backend SHALL 계정 삭제 요청이 일부 실패하면 남은 데이터를 삭제 완료까지 다시 시도하고, 삭제가 끝나기 전에는 해당 Account가 삭제 진행 중임을 알 수 있게 한다.
7. THE Backend SHALL 삭제 완료 후 Account 관련 데이터가 Log_Sink 보존 기간을 제외하고 남지 않도록 한다. 로그에는 Sensitive_Data가 없어야 한다(요구사항 15).
8. THE Backend SHALL 계정 삭제 요청의 처리 완료 목표 기간을 design.md에서 정한다.
9. THE ARCANA_Frontend SHALL 삭제가 완료되면 Member를 로그아웃시키고 Guest 상태로 돌려보낸다.
10. WHILE Account 삭제가 진행 중이면, THE Member_API SHALL 해당 Account의 모든 Member 요청을 거부한다. 단 같은 계정 삭제 요청의 재호출에는 기존 삭제 작업의 상태를 반환한다.
11. THE Backend SHALL 계정 삭제가 시작된 뒤에는 해당 Account의 기록 저장과 수정이 성공하지 않게 하고, 삭제 시작 전에 성공한 기록은 삭제 대상에 포함한다. 삭제 시작과 기록 저장이 동시에 요청되어도 삭제가 끝난 뒤에는 해당 Account의 기록이 남지 않는다.
12. THE Backend SHALL 완료되지 않은 삭제 작업이 시간이 지났다는 이유만으로 사라지지 않게 유지하고, 반복해서 실패하면 운영자가 알 수 있게 한다.

### Requirement 15: 데이터 최소 수집과 로그 민감 정보 보호

**User Story:** 사용자로서, 서비스가 꼭 필요한 정보만 수집하고 로그에 내 내면의 이야기가 남지 않길 원한다.

#### Acceptance Criteria

1. THE Backend SHALL 각 기능에 필요한 최소한의 필드만 Activity_Record에 저장한다.
2. THE Backend SHALL 기록 종류마다 어떤 필드를 왜 저장하는지 목록으로 문서화한다(design.md에서 확정).
3. THE Backend SHALL 정의되지 않은 필드를 저장하지 않고 요청에서 거부한다.
4. THE Backend SHALL Free_Text, AI 응답 원문, 이메일 주소, 인증 토큰, 비밀번호를 Log_Sink에 기록하지 않는다.
5. THE Backend SHALL 로그에 요청 ID, 경로, 상태 코드, 처리 시간, 오류 코드, 입력 글자 수 같은 비식별 항목만 기록한다.
6. THE Backend SHALL 로그에 Account 식별자를 남겨야 하는 경우 개인을 직접 알아볼 수 없는 형태로 제한한다.
7. THE Backend SHALL 오류 객체를 로그에 기록할 때 오류 이름과 코드만 남기고 메시지 본문을 제외한다.
8. THE Backend SHALL 사용자 지표와 모니터링 차원에 Account 식별자와 사용자 입력 내용을 넣지 않는다.
9. THE Backend SHALL 요청자 IP 원문을 Activity_Record에 저장하지 않는다.
10. THE Backend SHALL 접근 로그에 요청 본문과 응답 본문을 포함하지 않는다.
11. THE Backend SHALL AI 모델 호출 로깅을 켜지 않는다.
12. THE Backend SHALL 로그에 민감 정보가 없음을 확인하는 자동 테스트를 가진다.
13. THE ARCANA_Frontend SHALL 외부 분석, 광고, 추적 스크립트를 Member 기능에 추가하지 않는다.
14. THE Backend SHALL 저장과 전송 중 데이터를 암호화한다.
15. THE Backend SHALL 비밀 값과 인증 정보를 소스 코드와 저장소에 포함하지 않는다.
16. 자유 서술형 데이터와 AI 응답의 저장 여부는 이 Spec에서 확정하지 않으며 design.md에서 정한다. 저장하는 경우에도 요구사항 3, 12, 13, 14를 만족해야 한다.

### Requirement 16: 기록 보존과 만료 정책

**User Story:** 운영자로서, 기록을 필요한 기간만 보관하고 싶다. Member도 얼마나 보관되는지 알고 싶다.

#### Acceptance Criteria

1. THE Backend SHALL 각 Activity_Record에 적용되는 Retention_Period를 정하고, 기간이 지난 기록을 자동으로 삭제하거나 사용할 수 없게 한다.
2. THE Retention_Period SHALL 기록 종류별로 다를 수 있으며, 구체값은 design.md에서 정한다.
3. THE ARCANA_Frontend SHALL 동의를 받을 때 Retention_Period를 Member에게 쉬운 말로 알린다.
4. THE Backend SHALL 만료된 기록을 이후 조회, 추천, 리포트 입력에서 제외한다.
5. THE Backend SHALL 장기간 활동이 없는 Account의 처리 방식(안내, 기록 삭제, 계정 삭제)을 정하고 design.md에 명시한다.
6. THE Backend SHALL 보존 기간을 늘리는 변경을 기존 기록에 소급 적용하려면 Member에게 알리고 재동의를 받는다.
7. THE Backend SHALL 백업, 특정 시점 복구, 만료 삭제의 관계가 삭제 요구(요구사항 12, 14)를 약화하지 않도록 설계한다.
8. 보존 기간의 구체값, 자동 만료 방식, 백업과 복구 정책은 이 Spec에서 확정하지 않는다.

### Requirement 17: 비회원용 기존 Report API와 회원용 Report API의 구분

**User Story:** 기존 사용자와 운영자로서, 현재 공개 리포트 기능이 그대로 유지되고, 회원 기능이 그것과 섞이지 않길 원한다.

#### Acceptance Criteria

1. THE Public_API SHALL `POST /report`를 인증 없이 계속 제공하고 요청과 응답 규격을 이 Spec 때문에 바꾸지 않는다.
2. THE Public_Report SHALL 사용자별 기록을 서버에 저장하지 않으며 요청에서 Account 정보를 읽지 않는다.
3. THE Member_Report SHALL Member_API를 통해서만 제공하고, Public_API에 Member 전용 입력이나 인증 정보를 받는 필드를 추가하지 않는다.
4. THE Member_API SHALL Public_API의 경로와 구분되는 별도 경로 체계와 인증 요건을 가진다.
5. THE Member_API SHALL 인증되지 않은 요청에 Member_Report를 생성하지 않는다.
6. THE ARCANA_Frontend SHALL Guest에게는 Public_Report 흐름을, 동의가 있는 Member에게는 선택적으로 Member_Report 흐름을 제공하며, Member도 원하면 Public_Report 방식으로 이용하게 한다.
7. THE ARCANA_Frontend SHALL 신년 리포트 화면에서 현재 어떤 방식(기록 미사용 / 동의한 기록 사용)으로 생성되는지 사용자가 알 수 있게 한다.
8. THE Backend SHALL Public_API와 Member_API의 호출 한도, 실행 권한, 로그 정책을 서로 독립적으로 관리한다.
9. THE Backend SHALL Public_Report의 AI 모델 호출 제한과 오류 응답 규격(`429`, `502`, `503` 구분)을 Member_Report가 의미를 유지한 채 재사용하거나 대응되게 한다.
10. WHEN Member_API가 추가되어도, THE ARCANA_Frontend SHALL 기존 Public_Report 화면과 `src/api/`의 기존 호출이 인증 없이 계속 동작하게 한다.
11. THE Backend SHALL 이 Spec의 구현이 기존 `arcana-aws-backend` 요구사항 중 Guest 이용에 해당하는 항목(입력 미저장, 브라우저 저장소 미사용 등)을 약화하지 않음을 확인하는 테스트를 가진다.

### Requirement 18: 프론트엔드 연동과 사용자 경험

**User Story:** 사용자로서, 기록 기능이 눈에 띄되 강요하지 않고, 쓰기 쉬운 방식으로 제공되길 원한다.

#### Acceptance Criteria

1. THE ARCANA_Frontend SHALL Member 전용 화면과 동의 화면을 기존 디자인 규칙(색상 토큰 5개, 접근성, reduced motion)에 맞춘다.
2. THE ARCANA_Frontend SHALL Member API 호출 코드를 `src/api/`에만 두고 기존 `sourceRules.test.ts`의 규칙을 유지한다.
3. THE ARCANA_Frontend SHALL 화면에 "CORE", "SECONDARY", "핵심 기능" 같은 내부 구분을 표시하지 않는다.
4. THE ARCANA_Frontend SHALL 인증, 동의, 기록 관련 오류를 일반 오류 안내로 표시하고 서버 오류 메시지 원문을 표시하지 않는다.
5. THE ARCANA_Frontend SHALL 로그인, 동의, 기록, 삭제 화면을 키보드와 스크린 리더로 조작할 수 있게 한다.
6. THE ARCANA_Frontend SHALL 점괘와 추천 결과가 단정적 예언이 아니라 자기 성찰을 위한 참고임을 알린다.
7. THE ARCANA_Frontend SHALL 프론트엔드가 AWS 리소스와 AI 모델을 직접 호출하지 않고 Member_API와 Public_API를 통해서만 기능을 이용하게 한다.

## 프로젝트 제약 및 개발 운영 원칙

이 절은 제품 기능 요구사항이 아니라 이 Spec의 작업 방식에 관한 제약이다. 이전 요구사항 19(브랜치 운영과 문서 관리)를 옮겼으며, 제품 기능의 인수 기준에 포함하지 않는다.

- **작업 브랜치**: 이 Spec과 이후 구현은 Git 브랜치 `feature/taro`에서만 작성하고 커밋한다.
- **문서 갱신 시점**: 이 Spec이 승인되면 `product.md`의 "후속 Spec에서 결정할 사항"과 `arcana-aws-backend` Spec의 해당 정책 항목을 후속 단계에서 갱신한다. 이 문서의 작성 단계에서는 두 문서를 수정하지 않는다.
- **갱신 전 유지 원칙**: 갱신 전까지 현재 구현은 기존 정책(Guest 이용 정책)을 따른다.
- **알려진 불일치**: `product.md`는 Analysis_Consent를 "저장된 활동 기록을 AI 분석과 개인화 추천에 사용하는 것에 대한 동의"로 적고 있다. 이 Spec은 규칙 기반 개인화 추천을 Storage_Consent 범위로, AI 모델을 통한 분석만 Analysis_Consent 범위로 구분한다. `product.md`의 갱신은 위 문서 갱신 시점에 함께 정리한다.

## 미결정 기술 사항 (design.md에서 결정)

다음 항목은 목적과 필요성만 이 Spec에서 정하고 구현 방식은 확정하지 않는다.

1. **인증**: Cognito 사용 여부와 세부 설정(사용자 풀, 클라이언트, 정책), 인증 흐름(PKCE 등), 토큰 저장과 갱신 방식, PKCE 임시 데이터의 `sessionStorage` 사용 여부, 소셜 로그인 지원 여부.
2. **저장소**: 데이터베이스 종류, 테이블 구조와 인덱스, 사용자별 분리 방식, 백업과 PITR 정책.
3. **보존**: Retention_Period 구체값, TTL 사용 여부와 값, 비활성 계정 처리 방식.
4. **API**: Member_API를 기존 API 게이트웨이에 둘지 별도로 둘지, 경로 체계, 호출 한도, 동의 변경 API.
5. **추천**: 미션 추천 알고리즘, 입력 형식, 추천에 쓰는 기록 범위.
6. **아키타입**: 질문의 개수와 내용, 답변 형식, 카드 배정 알고리즘, 카드별 해석 내용.
7. **미션**: 입력 데이터, 콘텐츠, 분야와 난이도의 구체값, 날짜별 갱신 방식, 상태 전이 규칙. **알려진 충돌(미결)**: 요구사항 6.4의 "허용된 순서대로만"과 design.md의 상태 전이표(제안됨에서 완료나 건너뜀으로의 직행을 허용)가 서로 맞는지 정해지지 않았다. 사용자 승인 전에는 전이 정책을 바꾸지 않으며, 이 결정은 1단계 구현의 선행 조건이다.
8. **신년 리포트**: 활동 기록 포함 범위, 입력 크기 한도와 요약 규칙, 생성 결과 저장 여부.
9. **자유 서술형 데이터와 AI 응답**: 저장 여부, 저장 형태, 길이 한도.
10. **운세**: 카드를 정하는 방식, 운세와 다른 기능의 연결 방식.
11. **기록 기능 간 연결**: 기능 사이에서 전달되는 데이터의 종류와 방식.
12. **삭제와 내보내기**: 파일 형식, 삭제 완료 목표 기간, 삭제 실패 재시도 방식.
13. **동의 문구**: 동의 문구의 구체적 내용과 버전 관리 방식.
14. **동의 간 연동**: Storage_Consent 철회 시 Analysis_Consent를 자동으로 철회할지 여부. 현재는 확정하지 않으며 두 동의를 독립적으로 관리한다(요구사항 13.8).
15. **추천 방식의 동의 경계**: 추천이 규칙 기반, AI, 혼합 중 무엇인지, 혼합이라면 어느 단계에서 기록이 AI 모델에 전달되는지(요구사항 9.13, 9.14).
16. **삭제 완료 후 남는 최소 보안 메타데이터와 요구사항 14.7**: design.md는 삭제된 계정의 만료 전 토큰 재사용을 막기 위해 삭제 완료 후에도 계정 식별자와 두 시각만 가진 표식(TOMB)을 토큰 만료 시점까지 보관한다. 이는 요구사항 14.7("삭제 완료 후 Account 관련 데이터가 Log_Sink 보존 기간을 제외하고 남지 않도록 한다")과 충돌한다. 이 Spec은 14.7을 완화하지 않았으며, 표식을 14.7의 예외로 인정할지는 사용자 승인 사항이다. 승인 전에는 계정 삭제 기능을 배포할 수 없다.
17. **삭제 작업의 재시도, 경보, 수동 복구 수치**: 재시도 간격과 횟수, 반복 실패 경보 기준, 운영자의 조회 방법은 design.md에서 정한다(요구사항 14.6, 14.8, 14.12).
