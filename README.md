# 2026 KUSJ AI Team Project — Team 03

고려대학교 세종캠퍼스 AI 팀 프로젝트 3조의 통합 저장소입니다.

본 프로젝트는 타로 카드를 활용하여 자기성찰과 목표 설정을 돕는 **ARCANA**와, 넌센스 퀴즈 및 티어 시스템을 타로에 접목한 **TAROT.GG**를 소개합니다. 두 웹 서비스와 각각의 소개 페이지는 독립적으로 구성되어 있습니다.

## 1. 프로젝트 구성

| 구분 | 프로젝트 | 개발 브랜치 | 통합 폴더 |
| --- | --- | --- | --- |
| 웹 서비스 | ARCANA | [`feature/taro`](https://github.com/nxtcloud-edu/2026-kusj-proj-team03/tree/feature/taro) | `taro/` |
| 소개 페이지 | ARCANA 서비스 소개 | [`feature/tarot-service-intro`](https://github.com/nxtcloud-edu/2026-kusj-proj-team03/tree/feature/tarot-service-intro) | `tarot-service-intro/` |
| 웹 서비스 | TAROT.GG | [`work/tarot-gg`](https://github.com/nxtcloud-edu/2026-kusj-proj-team03/tree/work/tarot-gg) | `tarot-gg/` |
| 소개 페이지 | TAROT.GG 게임형 서비스 소개 | [`feature/tarot-game-intro`](https://github.com/nxtcloud-edu/2026-kusj-proj-team03/tree/feature/tarot-game-intro) | `tarot-game-intro/` |

> 통합 폴더는 각 브랜치를 독립된 하위 디렉터리로 병합하는 구성을 기준으로 합니다. 아래 실행 경로 역시 이 폴더 구조를 전제로 합니다. 병합 전에는 각 브랜치의 원본 파일을 참고하세요.

## 2. ARCANA — 타로 기반 자기성찰 서비스

**개발 브랜치:** `feature/taro` · **통합 폴더:** `taro/`

ARCANA는 대학생이 타로를 통해 자신의 성향을 살펴보고, 일상에서 실천할 행동과 앞으로의 목표를 구체화하도록 돕는 웹 서비스입니다. 메이저 아르카나 22장을 활용하며 별도의 회원가입 없이 이용할 수 있습니다.

### 주요 기능

| 기능 | 설명 | AI 사용 |
| --- | --- | --- |
| 나의 운명 아키타입 | 7개의 선택형 질문에 답하고 자신을 상징하는 카드와 성향, 강점, 주의점, 실천 제안을 확인 | 미사용 |
| 오늘의 운명 미션 | 학업·관계·건강·성장·휴식 중 분야와 난이도를 선택한 뒤 카드를 뽑아 실천 과제 확인 | 미사용 |
| AI 신년 리포트 | 한 해의 성과, 아쉬움, 새해 목표를 입력하면 AI가 회고 내용과 새해 목표, 실천 과제를 제안 | Amazon Nova |
| 분야별 타로 운세 | 연애·금전·학업·진로·대인관계 중 주제를 골라 카드별 해석 확인 | 미사용 |

### 기술 및 서비스 구조

- 프런트엔드: React 19, TypeScript, Vite 8, Tailwind CSS 4
- 정적 웹 호스팅: Amazon S3
- 리포트 API: Amazon EC2의 Node.js 서버, AWS Lambda(Python)
- 생성형 AI: Amazon Bedrock / `amazon.nova-lite-v1:0` (`us-east-1`)
- 아키타입, 미션, 운세 기능은 브라우저에서 처리되며, AI 신년 리포트만 API를 호출합니다.
- 사용자 계정이나 개인별 이용 기록을 별도로 저장하지 않습니다.

### 로컬 실행

통합 저장소 루트에서 실행합니다.

```bash
cd taro
npm install
npm run dev
```

AI 신년 리포트까지 확인하려면 별도 터미널에서 개발 API를 실행합니다. 다음은 Bash 기준 모의 응답 모드입니다.

```bash
cd taro/backend
npm ci
DEV_API_MOCK=1 npm run dev-api
```

프런트엔드의 `taro/.env.development`에 다음 설정을 추가하고 프런트엔드를 실행합니다.

```dotenv
VITE_API_BASE_URL=/api
```

실제 Bedrock 호출에는 AWS 권한과 백엔드 설정이 필요합니다. 정적 호스팅에서는 SPA 하위 경로 처리를 위한 fallback 설정이 필요합니다.

**상세 문서:** [브랜치 README](https://github.com/nxtcloud-edu/2026-kusj-proj-team03/blob/feature/taro/README.md) · [아키텍처](https://github.com/nxtcloud-edu/2026-kusj-proj-team03/blob/feature/taro/docs/ARCHITECTURE.md) · [실행 가이드](https://github.com/nxtcloud-edu/2026-kusj-proj-team03/blob/feature/taro/docs/SETUP_FOR_AI.md)

## 3. ARCANA 서비스 소개 페이지

**개발 브랜치:** `feature/tarot-service-intro` · **통합 폴더:** `tarot-service-intro/`

ARCANA의 목적과 네 가지 기능을 처음 접하는 사용자에게 전달하는 정적 웹페이지입니다. 실제 서비스 화면을 재구성한 예시를 통해 이용자가 기능별 입력과 결과의 형태를 미리 살펴볼 수 있습니다.

### 주요 구성

- ARCANA의 서비스 콘셉트와 이용 방식 소개
- 아키타입, 오늘의 미션, AI 신년 리포트, 분야별 타로 운세 안내
- 기능별 탭 및 입력·결과 예시 전환
- 이용 방법과 결과 해석에 관한 FAQ

### 기술 및 실행

HTML, CSS, JavaScript 기반의 소개 페이지이며, 별도 API 서버 없이 브라우저에서 열 수 있습니다. 실제 응답을 수집하거나 사용자별 결과를 생성하는 서비스 본체는 아닙니다.

- 진입 파일: `tarot-service-intro/index.html`
- 실행 방법: 해당 HTML 파일을 브라우저에서 열거나 정적 웹 호스팅에 게시합니다.
- 원본: [브랜치 README](https://github.com/nxtcloud-edu/2026-kusj-proj-team03/blob/feature/tarot-service-intro/README.md) · [소개 페이지 HTML](https://github.com/nxtcloud-edu/2026-kusj-proj-team03/blob/feature/tarot-service-intro/index.html)

## 4. TAROT.GG — 랭크 기반 게임형 타로 서비스

**개발 브랜치:** [`work/tarot-gg`](https://github.com/nxtcloud-edu/2026-kusj-proj-team03/tree/work/tarot-gg) (원본) · [`work/tarot-s3`](https://github.com/nxtcloud-edu/2026-kusj-proj-team03/tree/work/tarot-s3) (AWS 확장판)  
**통합 폴더:** `tarot-gg/` (원본 기준)

TAROT.GG는 넌센스 퀴즈와 랭크 시스템, 점술가 캐릭터를 결합한 오락형 타로 웹 게임입니다. 라이더-웨이트 타로 78장을 활용하며, 퀴즈 성적과 선택한 주제·카드에 따라 해석 방식과 실천 과제를 제공합니다. 퀴즈 없이 이용할 수 있는 클래식 타로도 지원합니다.

### 주요 기능

| 기능 | 설명 |
| --- | --- |
| 넌센스 배치고사 | 10문제의 퀴즈에 문제당 3초 이내로 응답하고 정답 수에 따라 6단계 티어 결정 |
| 티어별 타로 해석 | 주제별 점술가와 대화하고 펼쳐진 카드 9장 중 한 장을 선택하여 티어에 맞는 해석과 오늘의 퀘스트 확인 |
| 클래식 타로 | 퀴즈 없이 오늘의 카드 한 장 또는 과거·현재·미래를 나타내는 세 장의 카드로 해석 확인 |
| 결과 공유 | 랭크 타로 결과를 링크로 공유. S3 공개판은 주제, 점수, 카드 번호 및 방향을 바탕으로 기본 해석 재현 |
| AI 추가 해석 | AI 실습판에서 Google Gemini 또는 Amazon Nova Lite를 선택하여 한국어 해석과 행동 조언, 핵심 단어 확인 |

### 랭크 시스템 및 점술가

| 티어 | 정답 수 | 해석 방식 |
| --- | --- | --- |
| BRONZE | 0~1개 | 핵심 단어와 짧은 조언 |
| SILVER | 2~3개 | 일상적인 표현으로 설명 |
| GOLD | 4~5개 | 구체적인 행동과 연결 |
| DIAMOND | 6~7개 | 주요 변수와 대응 전략 제시 |
| MASTER | 8~9개 | 카드의 상징과 현실 적용 방법 제안 |
| CHALLENGER | 10개 | 불확실한 상황에서 스스로 결정할 수 있는 행동 제안 |

주제별로 루나(연애 랭크전), 벨라(재물 파밍), 오린(인생 전직 퀘스트), 소피(오늘의 일일 퀘스트)가 등장합니다. 티어는 게임 내 오락용 등급이며 실제 지능이나 참가자 간 순위를 평가하지 않습니다.

### 기술 및 서비스 구조

| 구분 | 원본 (`work/tarot-gg`) | AWS 확장판 (`work/tarot-s3`) |
| --- | --- | --- |
| 프런트엔드 | 정적 CSS, JavaScript | React, TypeScript, Vite |
| 백엔드 | Python, FastAPI, Uvicorn | Amazon EC2 / Express, AWS Lambda (Node.js, Python) |
| 생성형 AI | Google Gemini (선택적 사용) | Google Gemini, Amazon Bedrock Nova Lite (AI 실습판) |
| 데이터 관리 | 서버 메모리(세션), SQLite(공유 결과) | Amazon RDS MySQL (AI 실습판) |
| 배포 및 접속 | Docker 지원 | Amazon S3 정적 호스팅 설계 / AWS Systems Manager(SSM) 실습 접속 |

AWS 확장판은 두 가지 독립적인 이용 환경으로 구성됩니다.

- **S3 공개판:** 퀴즈, 카드 선택, 기본 해석 및 랭크 결과 공유를 브라우저에서 처리하며 별도 API 서버나 AI 호출이 필요하지 않습니다.
- **AI 실습판:** EC2의 Express 서버가 AI 추가 해석 요청을 접수하고, 선택한 모델에 대응하는 Lambda를 호출합니다. React 화면은 처리 상태를 조회하고, 결과는 RDS MySQL에 저장됩니다. AI 처리 실패 시 기본 해석과 재시도 버튼을 제공합니다.

### 로컬 실행

원본은 통합 저장소 루트에서 다음 명령으로 실행합니다(Windows PowerShell).

```powershell
cd tarot-gg/tarot
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
uvicorn app:app --reload
```

실행 후 <http://127.0.0.1:8000>에 접속합니다. Gemini 기능을 사용하려면 `tarot-gg/tarot/.env`에 `GEMINI_API_KEY`를 설정합니다. 실제 API 키는 Git에 커밋하지 않습니다.

AWS 확장판의 공개판은 `work/tarot-s3` 브랜치의 저장소 루트에서 실행합니다(Node.js 22.13 이상, Python 3.10 이상).

```bash
cd aws/frontend
npm ci
npm run build:website
cd ../public
python package_site.py
python -m http.server 8026 --bind 127.0.0.1 --directory work/t26/preview
```

실행 후 <http://127.0.0.1:8026/>에 접속합니다.

### 구현 및 검증 현황

공개판의 로컬 동작과 S3 배포 모의 시험은 통과했으며, AI 실습판에서는 Nova Lite 결과 저장을 1회 확인했습니다. 실제 공개 URL 접속, Gemini 응답 및 결과 저장은 아직 확인되지 않았습니다. Lambda의 Event 호출 기반 비동기 처리 구조는 목표 구성으로, 전체 동작 검증이 필요합니다.

**상세 문서:** [원본 README](https://github.com/nxtcloud-edu/2026-kusj-proj-team03/blob/work/tarot-gg/README.md) · [AWS 확장판](https://github.com/nxtcloud-edu/2026-kusj-proj-team03/tree/work/tarot-s3) · [공개판 실행 안내](https://github.com/nxtcloud-edu/2026-kusj-proj-team03/blob/work/tarot-s3/aws/public/README.md) · [API 명세](https://github.com/nxtcloud-edu/2026-kusj-proj-team03/blob/work/tarot-s3/aws/docs/API.md)

## 5. TAROT.GG 게임형 서비스 소개 페이지

**개발 브랜치:** `feature/tarot-game-intro` · **통합 폴더:** `tarot-game-intro/`

TAROT.GG의 게임형 타로 콘셉트를 점술가 캐릭터와 랭크 시스템, 서비스 이용 화면 및 해석 예시를 중심으로 전달하는 소개 페이지입니다. 누구나 즐길 수 있는 가벼운 오락형 타로 경험을 제안합니다.

### 주요 구성

- 게임 시작 화면과 점술가 캐릭터를 활용한 서비스 소개
- 넌센스 퀴즈에서 카드 선택과 해석으로 이어지는 게임 흐름 안내
- 배치고사 성적에 따른 6단계 티어 시스템 소개
- 같은 타로 카드에 대한 티어별 대사 및 해석 예시
- 연애, 재물, 진로, 오늘의 운세 등 타로 주제 소개

이 페이지에서 소개하는 랭크는 퀴즈 성적에 따른 오락용 등급이며 실시간 순위표나 실제 지능검사를 의미하지 않습니다. 서비스 본체와는 별도의 소개용 HTML입니다.

### 기술 및 실행

- 기술: HTML, CSS, JavaScript
- 진입 파일: `tarot-game-intro/TAROT.GG_game_ver_intro.html`
- 실행 방법: 원본 브랜치의 파일 및 관련 리소스 구조를 유지한 채 HTML을 브라우저에서 열거나 정적 웹 호스팅에 게시합니다.
- 원본: [브랜치 README](https://github.com/nxtcloud-edu/2026-kusj-proj-team03/blob/feature/tarot-game-intro/README.md) · [소개 페이지 HTML](https://github.com/nxtcloud-edu/2026-kusj-proj-team03/blob/feature/tarot-game-intro/TAROT.GG_game_ver_intro.html)

## 6. 서비스 비교

| 구분 | ARCANA | TAROT.GG |
| --- | --- | --- |
| 핵심 목적 | 자기성찰과 목표 설정 | 게임 요소를 활용한 타로 경험 |
| 카드 구성 | 메이저 아르카나 22장 | 라이더-웨이트 78장 |
| 개인화 방식 | 질문 응답, 분야·난이도, 회고 입력 | 퀴즈 티어, 주제, 카드 선택 |
| 생성형 AI | Amazon Nova — 신년 리포트 | Gemini — 선택적 타로 해석 |
| 별도 소개 페이지 | `feature/tarot-service-intro` | `feature/tarot-game-intro` |

## 7. 통합 저장소 구조

아래는 각 브랜치를 지정된 폴더에 통합했을 때의 주요 구조입니다. 세부 파일은 각 브랜치 문서를 참고하세요.

```text
2026-kusj-proj-team03/
├── README.md
├── taro/                         # ARCANA 서비스
│   ├── README.md
│   ├── src/
│   ├── backend/
│   └── docs/
├── tarot-service-intro/          # ARCANA 소개 페이지
│   ├── README.md
│   └── index.html
├── tarot-gg/                     # TAROT.GG 서비스
│   ├── README.md
│   └── tarot/
└── tarot-game-intro/             # TAROT.GG 게임형 소개 페이지
    ├── README.md
    └── TAROT.GG_game_ver_intro.html
```

## 8. 이용 안내

두 서비스는 오락 및 자기성찰을 위한 콘텐츠를 제공하며, 실제 지능을 평가하거나 미래를 예언하는 도구가 아닙니다. 타로 해석과 AI의 제안은 참고 자료로 활용하며 중요한 결정은 이용자 본인의 판단에 따릅니다.
