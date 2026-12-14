# 2026-kusj-proj-team03

This repository is for the Korea University Sejong AI Team Project - Team 03.

## 문서

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): 서비스 기능과 구조(S3, EC2, Lambda, Nova)
- [docs/SETUP_FOR_AI.md](docs/SETUP_FOR_AI.md): 저장소를 받아 환경을 구축하고 실행하는 절차서. AI 코딩 도구에게 "이 문서대로 실행해 줘"라고 맡길 수 있다
- [backend/deploy/README.md](backend/deploy/README.md), [backend/nova_lambda/README.md](backend/nova_lambda/README.md): 배포와 Lambda 세부

## ARCANA 실행 방법

```bash
npm install        # 의존성 설치
npm run dev        # 개발 서버 실행
npm run build      # 타입 검사 후 프로덕션 빌드
npm run lint       # ESLint 실행
npm run test       # 테스트 실행
```

정적 호스팅에서 새로고침을 지원하려면 모든 경로를 `/index.html`로 보내는 SPA fallback이 필요합니다.

## 업로드 과정에서 제외한 파일들

node_modules, dist, backend/build, backend/.aws-sam: 다시 만들 수 있고 용량이 커 제외. 새 컴퓨터에서 npm ci와 npm --prefix backend ci로 설치.

## 로컬에서 네 기능 확인하기

아키타입, 오늘의 미션, 타로 운세는 브라우저에서만 동작합니다. AI 신년 리포트는 로컬 개발 API가 필요합니다.

```bash
# 1) 개발 API (가짜 AI 응답). 실제 Bedrock을 쓰려면 DEV_API_MOCK=1을 빼고 실행 환경에 bedrock:InvokeModel 권한을 준다.
cd backend && npm ci && DEV_API_MOCK=1 npm run dev-api      # http://127.0.0.1:8787

# 2) 프런트엔드. .env.development 에 VITE_API_BASE_URL=/api 를 둔다(vite proxy가 /api를 개발 API로 넘김).
echo 'VITE_API_BASE_URL=/api' > .env.development
npm run dev
```

배포된 Python Lambda(`backend/nova_lambda`, 실제 Nova 호출)를 쓰려면 개발 서버를 `DEV_API_TARGET=https://<function-url> npm run dev`로 실행합니다. 자세한 내용은 `backend/nova_lambda/README.md`를 보세요.

사용 모델은 `amazon.nova-lite-v1:0`(us-east-1)이며 `backend/template.yaml`의 `ModelId` 기본값과 같습니다.
