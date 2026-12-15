# TAROT.GG · 검은 고양이 타로

| 버전 | 실행 방법 | 동작 |
|---|---|---|
| [S3 공개판](public/README.md) | `frontend`에서 `npm ci`, `npm run build:website` 후 패키징 | 브라우저에서 카드·퀴즈·기본 해석 처리. AI와 DB에 연결하지 않음 |
| AWS 전체판 | 아래 Docker Compose로 실행 | React, Express, MySQL, Gemini와 Nova. 로컬 기본값은 모의 AI |

전체판은 별도의 AWS 인프라를 위한 21판 소스입니다. 학교 실습용 EC2에서 별도로 적용한 설정과 다를 수 있습니다. [CloudShell 실행 안내](docs/CLOUDSHELL.md)와 [이전 검증 기록](docs/VALIDATION.md)을 참고하세요. GitHub에 푸시해도 AWS 배포가 실행되지는 않습니다.

## 바로 실행하기

Docker Desktop의 Linux 컨테이너와 Compose v2가 있는 환경에서 저장소의 `aws` 폴더에서 실행합니다. 처음에는 이미지와 패키지를 다운로드합니다. AWS 키와 Gemini 키는 필요 없습니다.

```powershell
docker compose up --build
```

| 주소 | 기능 |
|---|---|
| [시작 화면](http://localhost:5173/) | 기존 서비스 소개와 진입 화면 |
| [랭크 타로](http://localhost:5173/play) | 배치고사 10문제, 6개 티어, 4개 주제와 점술가, 카드 9장 중 한 장 선택, 해석과 결과 공유 |
| [클래식 타로](http://localhost:5173/classic) | 질문 입력, 한 장 또는 과거·현재·미래 3장, 세션 전용 결과 |
| [상태](http://localhost:5173/api/health) | API와 MySQL 연결 확인 |

두 모델은 기본적으로 모의 응답을 사용합니다. 해석 버튼을 누르면 상태가 바뀌며 10초마다 조회합니다. 종료는 `docker compose down`입니다. MySQL 볼륨은 유지됩니다. 이 작업 PC에는 Docker가 설치되어 있지 않아 Compose 기동은 별도 확인이 필요합니다.

## 범위와 원본

- GitHub `work/tarot-gg`의 `83ff86ab24449daaef8aa727987454bfd0389263`을 비교 기준으로 삼았습니다. 외장 드라이브의 별도 `tarot-aws` 프로젝트를 확장했고 FastAPI 버전의 카드 78장, 퀴즈, 캐릭터, 티어 데이터를 대조했습니다. 기존 FastAPI 소스는 저장소 루트에 보존했습니다.
- 학습 노트 예시에서 제시한 구조를 타로에 적용했습니다. 데이터는 `tarotapp.readings`와 `quiz_sessions`에 저장합니다. 분석 결과는 한국어 해석·조언·키워드입니다. 일반 학습 노트 CRUD 및 검색은 포함하지 않습니다.
- 랭크 결과는 링크를 알면 조회할 수 있습니다. 클래식 질문과 해석은 생성 세션에만 열립니다. 브라우저를 새로 고치면 현재 메모리의 세션을 잃을 수 있습니다. 외부 AI 선택 시 해당 공급자에게 카드 정보와 질문이 전송됩니다. 민감한 내용은 입력하지 마세요.
- 실습 계정과 버지니아 북부 리전에 배포 대상을 제한했습니다. 다른 계정이나 기존 공유 RDS에 자동 연결하지 않습니다. 실습 대상 식별자는 환경 변수로 설정합니다. 실제 인증 정보와 DB 파일을 커밋하지 마세요.

## 개발 환경 설정

PowerShell 7.2 이상, Node.js 22.13 이상, Python 3.13, Terraform 1.7 이상과 tar를 준비합니다. 실제 배포에는 AWS CLI v2가 필요합니다.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r lambda/bedrock/requirements.txt
npm --prefix frontend ci
npm --prefix backend ci
npm --prefix lambda/gemini ci
.\scripts\test-all.ps1
```

전체 검사는 격리된 테스트용 MySQL 바이너리와 Terraform 공급자를 받습니다. 인터넷과 로컬 통신이 가능한 개발 PC에서 실행하세요. 기존 운영 DB를 테스트에 지정하지 마세요. `frontend/.env.example`, `backend/.env.example`과 Lambda 설정 예시를 참고하세요. `VITE_SERVER_URL=/api`가 배포 빌드 기준입니다. 브라우저에는 비밀값을 넣지 않습니다.

Docker가 없는 환경에서는 위 의존성을 설치한 뒤 `npm --prefix backend run build`와 `node scripts/local/start-local.mjs`를 순서대로 실행하는 방법도 있습니다. 이 모드는 임시 MySQL을 내려받으며 종료 시 데이터가 사라집니다. 로컬 포트 통신이 필요합니다. 소개 화면은 [about.html](http://localhost:5173/about.html)에서 확인합니다.

## 구성과 안내

| 폴더 또는 문서 | 내용 |
|---|---|
| [아키텍처](docs/ARCHITECTURE.md) | 요청 흐름, IAM, 네트워크와 개인정보 |
| [API 명세](docs/API.md) | HTTP 경로, 상태 코드, Lambda 이벤트와 결과 |
| [검증 기록](docs/VALIDATION.md) | 통과 범위 및 미검증 항목 |
| [배포 순서](docs/DEPLOYMENT.md) | 사전 점검, TLS, 배포, 데이터 이전, 복구 |
| [비용](docs/COST.md) · [장애 대응](docs/TROUBLESHOOTING.md) | 월 추산, 비용 절감과 오류별 점검 |
| `frontend`, `backend`, `lambda` | React + Vite + Tailwind, Express + TypeScript, Gemini와 Nova 함수 |
| `database`, `infrastructure` | MySQL 스키마와 마이그레이션, Terraform, IAM 예시 |
| `scripts`, `tests` | 패키징과 배포 스크립트, 로컬 모의 서버, API 및 SQL 검증 |
| `frontend/dist`, `build` | 정적 사이트, EC2 배포 묶음, Lambda 2종 및 PyMySQL 레이어 ZIP |

빌드 산출물은 소스와 함께 제공됩니다. 실제 배포 시 스크립트가 소스에서 다시 빌드합니다. 원본 공유 데이터는 [이전 절차](docs/DEPLOYMENT.md)에 따라 별도 이전합니다.
