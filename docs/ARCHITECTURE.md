# ARCANA 기능과 구조

ARCANA는 타로를 진입점으로 삼아 대학생의 자기성찰과 목표 설정을 돕는 웹 서비스다. 22장의 메이저 아르카나를 쓰는 네 가지 기능을 로그인 없이 제공한다. 이 문서는 서비스가 무엇을 하고 어떻게 만들어졌는지 설명한다. 환경을 구축하고 실행하는 절차는 [SETUP_FOR_AI.md](SETUP_FOR_AI.md)에 있다.

## 1. 기능

| 기능 | 경로 | 동작 | AI 사용 |
|---|---|---|---|
| 나의 운명 아키타입 | `/archetype` | 질문 7개(각 4지선다)에 답하면 22장 중 나를 상징하는 카드 1장과 해석(별칭, 성향, 살리면 좋은 점, 조심할 점, 이번 주 해 볼 일)을 보여 준다 | 없음 |
| 오늘의 운명 미션 | `/mission` | 분야(학업, 관계, 건강, 성장, 휴식)와 난이도(가볍게 5분, 보통 15분, 도전 30분)를 고르면 카드를 섞는 모션 뒤에 뒷면 카드 22장이 아치 모양으로 펼쳐지고, 사용자가 마음이 가는 한 장을 직접 고른다. 고른 카드의 키워드를 반영한 오늘의 미션을 준다. 카드 순서는 펼칠 때마다 새로 섞인다 | 없음 |
| AI 신년 리포트 | `/report` | 올해의 성과, 아쉬움, 새해 목표를 적으면(각 600자, 합계 1500자 이하) 올해 분석(요약, 잘한 점 2, 배운 점 2)과 새해 목표 3개(제목, 이유, 실천 과제 2)를 돌려준다 | Amazon Nova (`amazon.nova-lite-v1:0`) |
| 분야별 타로 운세 | `/fortune` | 연애운, 금전운, 학업운, 진로운, 대인관계운 중 하나를 고르면 카드를 섞는 모션 뒤에 뒷면 카드 22장이 아치 모양으로 펼쳐지고, 사용자가 한 장을 직접 고르면 그 카드의 해당 분야 해석(22장 x 5분야 = 110개 문구)을 보여 준다. 다시 뽑기(새로 섞어 다시 펼침) 가능 | 없음 |

### 이용 정책
- 로그인, 회원가입, 사용자별 기록 저장은 **없다**(범위에서 제외). 모든 사용자가 같은 방식으로 쓴다.
- 입력과 결과는 화면의 메모리에만 있다. 서버 저장소와 브라우저 저장소(`localStorage`, `sessionStorage`, 쿠키)에 쓰지 않는다. 리포트 입력도 저장하지 않는다.
- 결과 화면마다 "점괘와 추천은 자신을 돌아보기 위한 참고일 뿐 미래를 예언하거나 결정을 대신하지 않는다"는 안내를 보여 준다.
- AI는 리포트에만 쓴다. 아키타입, 미션, 운세는 서버나 모델을 부르지 않는다.

## 2. 전체 구조

```
                        ┌────────────────────────────────────────────┐
 브라우저 ──(정적 파일)──> │ S3 정적 웹사이트 (React 앱)                  │
    │                    └────────────────────────────────────────────┘
    │  아키타입, 미션, 운세는 여기서 끝난다(브라우저 안에서 계산)
    │
    └─ POST /report ──> EC2 API 서버 (Node, 포트 8000)
                          · 허용 출처 검사(CORS), 본문 16KB 제한
                          · IP당 분당 6회, 동시 8건 제한
                          · Lambda Invoke (IAM 인증)
                             └──> Lambda (Python, boto3)
                                    · 입력 검증, 프롬프트 생성
                                    · Amazon Bedrock Converse -> Nova
                                    · 응답 형식 검증, 형식 오류면 1회 재시도
```

| 구성 요소 | 위치 | 설명 |
|---|---|---|
| 프런트엔드 | `src/` | React 19, TypeScript, Vite 8, Tailwind 4, react-router 7, motion. 빌드하면 정적 파일(`dist/`)이 되어 S3에 올린다 |
| EC2 API 서버 | `backend/src/gateway/`, `backend/scripts/apiServer.ts` | `/report` 앞단. 브라우저와 Lambda 사이에서 출처 검사, 크기 제한, 요청 제한을 한다. 요청 본문은 있는 그대로 Lambda에 넘긴다 |
| 리포트 Lambda | `backend/nova_lambda/lambda_function.py` | 리포트의 실제 처리. 검증, 프롬프트, 모델 호출, 응답 검증 |
| 공통 타입과 규칙 | `backend/shared/` | 글자 수 한도, 입력 검증, 오류 코드, 카드 데이터, 운세 문구. 프런트엔드도 여기를 import한다 |
| TypeScript 리포트 핸들러 | `backend/src/handlers/`, `backend/src/pipeline/`, `backend/src/bedrock/` | Python Lambda와 같은 계약의 TS 구현. **로컬 개발 서버와 테스트 기준**으로 쓰이고, SAM 템플릿(`backend/template.yaml`)으로 배포하는 대안 경로이기도 하다. 현재 배포 구조에서는 Python Lambda를 쓴다 |
| 로컬 개발 서버 | `backend/scripts/devServer.ts` | 개발 중 `/report`를 받는 로컬 서버. `DEV_API_MOCK=1`이면 가짜 AI 응답을 준다 |

## 3. 리포트 요청의 흐름과 계약

1. 프런트엔드(`src/api/reportClient.ts`)가 `POST <VITE_API_BASE_URL>/report`로 `{achievements, regrets, goals}`를 JSON으로 보낸다. 보내기 전에 같은 규칙으로 한 번 검증한다.
2. EC2 서버가 출처, Content-Type, 크기, 요청 횟수를 확인하고 Lambda를 호출한다.
3. Lambda가 입력을 검증하고(`validateReportRequest`와 같은 규칙), 사용자 글을 `<retrospective>` 데이터 블록에 넣은 프롬프트(꺾쇠는 `&lt;`, `&gt;`로 치환)로 Nova를 부른다. 시스템 지시문은 사용자 입력과 무관하다.
4. 모델 응답을 스키마로 검증한다. 맞지 않으면 한 번 더 호출하고, 그래도 맞지 않으면 `502 MODEL_OUTPUT_INVALID`다.
5. 응답은 `{analysis: {summary, achievements[2], lessons[2]}, goals: [{title, reason, tasks[2]} x3]}`이다.

| 상태 | 코드 | 의미 |
|---|---|---|
| 200 | | 성공 |
| 400 | `VALIDATION_FAILED`, `INVALID_JSON` | 입력 오류(위반 필드와 규칙만 알려 준다) |
| 413, 415 | `PAYLOAD_TOO_LARGE`, `UNSUPPORTED_MEDIA_TYPE` | 크기, 형식 |
| 429 | `MODEL_THROTTLED` | 요청이 많음. `Retry-After` 헤더가 있다 |
| 502, 503, 500 | `MODEL_OUTPUT_INVALID`, `MODEL_UNAVAILABLE`, `INTERNAL` | 모델 응답 오류, 모델 이용 불가, 내부 오류 |
| 403 | `FORBIDDEN_ORIGIN` | (EC2) 허용되지 않은 출처 |

프런트엔드는 서버가 보낸 메시지를 화면에 쓰지 않고, 코드별로 정한 한국어 문구만 보여 준다.

## 4. 프라이버시와 로그
- 입력, 모델 응답, 오류 메시지를 저장하지 않는다. DB가 없다.
- EC2 로그는 요청마다 `{route, status, upstreamStatus, durationMs}` 한 줄이다. 본문과 클라이언트 주소는 남기지 않는다.
- Lambda 로그는 `status=200`, `status=429 detail=ThrottlingException`, `status=502 detail=invalid_output:goals:count=2!=3` 같은 한 줄이다. 어느 규칙을 어겼는지(경로, 글자 수, 개수)만 있고 내용은 없다.

## 5. 저장소 구조

```
src/                         프런트엔드
  pages/                     화면: MainPage, ArchetypePage, MissionPage, FortunePage, ReportPage, NotFound, RouteError
  components/                공통 UI(Header, TarotCard(카드 앞면 이미지), CardSpread(뒷면 카드를 아치로 펼침), OptionGroup, PageFrame, ReflectionNotice, ...)
  data/                      콘텐츠: archetypeQuestions, archetypeReadings, missionTemplates, tarotImages(카드 번호 -> 이미지 파일), features, notice, theme
  lib/                       로직: archetype(점수 계산), mission(고른 카드로 미션 문구 만들기), fortune(고른 카드로 해석 찾기), spread(22장 섞기), fanLayout(아치 배치 계산), random(균등 난수), reportMessages
  api/                       reportClient(리포트 호출), config(환경 변수 읽기), reportResult(응답 검증)
  test/                      프런트엔드 테스트
backend/
  nova_lambda/               Python 리포트 Lambda와 README
  src/gateway/               EC2 API 서버의 본체(출처 검사, 요청 제한, Lambda 호출)
  scripts/                   apiServer(EC2 서버), devServer(로컬 개발 서버), 배포 보조 스크립트
  shared/                    프런트엔드와 백엔드가 같이 쓰는 규칙, 카드와 운세 데이터
  deploy/                    EC2 systemd 서비스 파일과 배포 안내
  template.yaml              (대안) SAM 템플릿: API Gateway + TS Lambda + 경보 + 예산
  test/                      백엔드 테스트(Python과 TS 구현의 일치 테스트 포함)
docs/                        이 문서와 실행 가이드
.kiro/                       Kiro(AI 도구) 설정: steering(제품, 구조, 기술)과 스펙 문서
```

`.kiro/specs/arcana-user-records/`는 로그인과 회원 기록 기능의 스펙이며 **중단**되었다(범위에서 제외). 참고용으로만 남아 있다. `.kiro/steering/structure.md`는 초기 메인 화면 시점의 구조라서 현재와 다르다. 이 문서가 최신이다.

### 카드 앞면 이미지
- 이미지는 `public/tarot/00_Major/`의 메이저 아르카나 22장이다(JPEG 1200x2000, 3:5 비율, 장당 약 1MB, 합계 약 21MB). 파일 이름 앞의 두 자리 번호가 카드 번호(0~21)와 같다. 번호와 파일의 연결은 `src/data/tarotImages.ts`의 표 하나뿐이다.
- 결과 화면(아키타입, 미션, 운세)은 `TarotCard`가 **고른 카드의 이미지 한 장만** 불러와 보여 주고, 아래에 이름과 키워드를 적는다. 다른 카드의 이미지는 불러오지 않는다.
- 이미지를 불러오지 못하면 번호, 이름, 키워드만 있는 대체 앞면을 보여 준다. 해석은 그대로 읽을 수 있다.
- 카드 뒷면도 같은 3:5 비율로 그려서 앞뒤가 어긋나지 않는다(`CARD_ASPECT`와 `TAROT_IMAGE_ASPECT`가 같아야 하며 테스트가 확인한다).
- 이미지 파일의 라이선스와 출처는 저장소에서 확인되지 않는다. 공개 서비스로 배포하기 전에 팀에서 확인한다.
- 이미지를 바꾸려면 같은 이름 규칙(`NN_이름.jpg`)으로 `public/tarot/00_Major/`의 파일을 교체한다. 해상도나 비율을 바꾸면 `tarotImages.ts`의 상수와 테스트도 함께 고친다.

### 카드를 고르는 방식 (미션과 운세)
1. 분야(와 난이도)를 고르고 "카드 펼치기"를 누르면 22장의 순서를 무작위로 섞는다(`src/lib/spread.ts`, Fisher-Yates, 브라우저의 `crypto.getRandomValues`). 순서는 화면에 드러나지 않고 매번 새로 섞인다.
2. **섞기 모션**(약 1.7초): 카드 덱이 가운데에서 좌우로 갈라졌다 합쳐진다. 이 동안 카드는 숨겨져 있고 누를 수 없다.
3. **펼치기 모션**(약 1.3초): 가운데의 덱에서 카드가 하나씩 시차를 두고 제자리로 펼쳐진다. 다 펼쳐질 때까지는 누를 수 없다.
4. **배치**(`src/components/CardSpread.tsx`, 계산은 `src/lib/fanLayout.ts`의 순수 함수): 카드가 **아치(반원) 모양의 원호** 위에 부채꼴로 펼쳐지고, 카드의 윗면이 원의 바깥쪽을 향해 기울어진다(1줄일 때 양 끝은 -78도, +78도). 이웃 카드와는 카드 너비의 약 30%(좁은 화면 25%) 겹치고 오른쪽 카드가 위에 쌓인다. 카드 크기는 "가장 긴 줄이 영역 안에 들어가는 가장 큰 크기"로 정해지며 화면 너비에 따라 줄 수가 달라진다: 900px 이상 **1줄 아치**(1072px에서 카드 약 85x128px), 560px 이상 2줄 아치(약 70~90px), 그보다 좁으면 4줄 아치(약 56~67px). 줄이 여러 개이면 같은 곡률의 아치를 아래로 쌓고 아래 줄이 위 줄을 일부 가린다. 영역 너비는 `ResizeObserver`로 재서 창 크기가 바뀌면 다시 계산한다.
5. 마우스를 올리거나 키보드 포커스가 가면 그 카드가 바깥쪽(카드의 윗방향)으로 살짝 올라온다.
6. 사용자가 한 장을 고르면 그 카드가 **바깥쪽으로 튀어 올랐다가 자리를 잡고**(금색 테두리), 나머지는 흐려지고 비활성이 된다. 그 자리의 카드가 결과가 된다. "다시 뽑기"는 새로 섞어 섞기 모션부터 다시 보여 준다.
7. 접근성: 카드는 실제 버튼이고 이름은 "N번째 카드"뿐이라 정체를 드러내지 않는다. 섞고 펼치는 동안은 비활성이며 상태 문구("카드를 섞고 있어요…" 등)가 읽힌다. 탭 이동 지점은 하나이고 방향키, Home, End로 옮기며 Enter나 Space로 고른다.
8. `prefers-reduced-motion: reduce`(움직임 줄이기)이면 섞기와 펼치기를 건너뛰고 바로 고를 수 있으며, 고른 카드는 움직임 없이 위로 올라온 상태만 보여 준다. 모션 길이는 `src/components/cardSpreadTiming.ts`, 모양은 `src/index.css`(`deck-*`, `card-pop`)에서 바꾼다.

## 6. 콘텐츠를 바꾸려면

| 바꿀 것 | 파일 | 주의 |
|---|---|---|
| 아키타입 질문과 선택지, 카드 연결 | `src/data/archetypeQuestions.ts` | 바꾼 뒤 `src/test/lib/archetype.test.ts`가 "22장 모두 도달 가능, 한 카드 12% 미만"을 확인한다 |
| 카드별 아키타입 해석 | `src/data/archetypeReadings.ts` | 22장 모두, 항목별 글자 수 제한(테스트가 확인) |
| 미션 분야, 난이도, 문구 | `src/data/missionTemplates.ts` | 문구의 `{kw}`는 카드 키워드로 바뀐다. 문구 속 "N분"은 난이도의 분과 같아야 한다(테스트) |
| 운세 문구 | `backend/shared/tarot/fortune.ts` | 22장 x 5분야 |
| 리포트 프롬프트 | `backend/src/pipeline/prompt.ts` **와** `backend/nova_lambda/lambda_function.py` | 두 곳의 시스템 프롬프트는 글자까지 같아야 한다(`backend/test/novaLambda.test.ts`가 비교) |

## 7. 알려진 한계
- S3 웹사이트 주소와 EC2 주소가 모두 `http://`다. HTTPS가 필요하면 CloudFront와 도메인, 인증서가 있는 로드 밸런서를 추가해야 한다.
- S3 정적 웹사이트는 `/archetype` 같은 하위 주소에서 새로고침하면 `error.html`(앱 화면의 복사본)을 HTTP 404 상태로 내려준다. 화면은 정상이다.
- EC2 공개 IP가 바뀌면 프런트엔드를 새 주소로 다시 빌드해 올려야 한다. IP는 S3에 올라간 빌드에만 들어 있고 서버 설정에는 없다. `scripts/redeploy-frontend.sh <bucket>` 한 번으로 처리한다.
- 요청 제한은 EC2 프로세스 메모리에 있어서 재시작하면 초기화된다.
- Lambda Function URL을 만들었다면 인증이 없어서 EC2를 거치지 않고 호출할 수 있다. EC2는 IAM `Invoke`로 부르므로 Function URL은 만들지 않거나 닫아도 된다.
- 아키타입 질문, 해석, 미션 문구는 초안이다.
- 카드 이미지는 장당 약 1MB다. 느린 연결에서는 결과 카드가 나타나기까지 시간이 걸릴 수 있다(고른 카드 한 장만 받는다). 필요하면 웹용으로 줄인 이미지를 만들어 교체한다.
