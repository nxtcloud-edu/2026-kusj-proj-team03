# 배포: S3(프런트엔드) → EC2(API 서버) → Lambda(Nova)

```
브라우저 ──http──> S3 정적 웹사이트 (kusj-dl-28-s3)
브라우저 ──http──> EC2 :8000  POST /report   (허용 출처 검사, IP별 요청 제한, 동시 처리 상한)
EC2      ──IAM───> Lambda kusj-dl-28-nova (Invoke)  ──> Amazon Nova (amazon.nova-lite-v1:0)
```

아키타입, 오늘의 미션, 타로 운세는 브라우저 안에서만 동작하므로 EC2나 Lambda를 거치지 않습니다. `/report`(AI 신년 리포트)만 EC2를 거칩니다.

## 1. EC2 API 서버

로컬 검증은 끝났습니다(`npm --prefix backend run test`). 서버를 서비스로 올리는 순서입니다.

```bash
# 1) 빌드 (backend/build/apiServer.mjs)
cd backend && npm ci && npm run build-api-server

# 2) 설정 파일. ALLOWED_ORIGINS에는 프런트엔드 출처(경로, 끝 슬래시 없음)를 쉼표로 적는다.
sudo tee /etc/arcana-api.env >/dev/null <<'EOF'
LAMBDA_FUNCTION_NAME=kusj-dl-28-nova
ALLOWED_ORIGINS=http://kusj-dl-28-s3.s3-website-us-east-1.amazonaws.com
PORT=8000
RATE_LIMIT_PER_MINUTE=6
MAX_CONCURRENT=8
EOF

# 3) 서비스 등록과 시작
sudo cp backend/deploy/arcana-api.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now arcana-api
curl -s http://localhost:8000/health        # {"status":"ok"}
journalctl -u arcana-api -f                 # 요청마다 한 줄(경로, 상태, 시간). 본문과 주소는 남기지 않는다
```

EC2 인스턴스 역할에 `lambda:InvokeFunction`(대상: `kusj-dl-28-nova`)이 필요합니다. 보안 그룹은 8000 포트를 열어야 합니다(현재 80, 8000, 8080, 8501, 9080이 열려 있음).

| 환경 변수 | 기본값 | 설명 |
|---|---|---|
| `LAMBDA_FUNCTION_NAME` | (필수) | 호출할 Lambda |
| `ALLOWED_ORIGINS` | (필수) | 허용할 프런트엔드 출처. 와일드카드, 경로 불가 |
| `PORT`, `HOST` | `8000`, `0.0.0.0` | |
| `RATE_LIMIT_PER_MINUTE` | `6` | IP당 분당 리포트 요청 수. 넘으면 429와 `Retry-After` |
| `MAX_CONCURRENT` | `8` | 동시에 처리할 요청 수. 넘으면 429 |
| `UPSTREAM_TIMEOUT_MS` | `28000` | Lambda 호출 제한 시간 |

## 2. 프런트엔드를 S3에 올리기

**EC2 공개 IP가 바뀌었다면** 아래 수동 절차 대신 `scripts/redeploy-frontend.sh <bucket>`을 실행하면 된다(주소 자동 감지, API 서버 확인, 빌드, 업로드, 검증). 자세한 내용은 `docs/SETUP_FOR_AI.md`의 C-5.

`VITE_API_BASE_URL`에는 **브라우저가 접근할 EC2 주소**를 넣습니다(끝 슬래시 없음). 프런트엔드는 `<주소>/report`로 POST합니다. 공개 IP가 바뀌면 이 값으로 다시 빌드해서 올려야 합니다.

```bash
# 현재 공개 IP 확인
TOKEN=$(curl -s -X PUT http://169.254.169.254/latest/api/token -H "X-aws-ec2-metadata-token-ttl-seconds: 60")
IP=$(curl -s -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/latest/meta-data/public-ipv4)

# 빌드. dist/error.html을 dist/index.html의 복사본으로 만든다.
VITE_API_BASE_URL=http://$IP:8000 npm run build:s3

# 버킷의 기존 파일을 새 빌드로 바꾼다(--delete는 새 빌드에 없는 파일을 지운다)
aws s3 sync dist s3://kusj-dl-28-s3 --delete --cache-control "no-cache"

# 오류 문서 지정(처음 한 번만 하면 된다)
aws s3 website s3://kusj-dl-28-s3 --index-document index.html --error-document error.html
```

접속 주소는 `http://kusj-dl-28-s3.s3-website-us-east-1.amazonaws.com` 입니다.

**`error.html`이 `index.html`과 같은 내용인 이유:** S3 정적 웹사이트는 없는 주소를 요청받으면 오류 문서를 대신 내려줍니다. 이 앱의 `/archetype`, `/report` 같은 주소는 S3에 파일이 없고 브라우저 안에서 라우팅되므로, 해당 주소에서 새로고침하면 S3가 `error.html`을 내려줍니다. 이 파일이 앱 화면이어야 새로고침해도 앱이 열립니다. 이때 HTTP 상태는 404이지만 화면은 정상 표시됩니다(상태 코드까지 200으로 만들려면 CloudFront가 필요합니다). 별도의 "페이지 없음" 문서로 바꾸면 새로고침할 때마다 오류 화면이 나옵니다.

## 3. 알아 둘 점

- **HTTPS가 없습니다.** S3 웹사이트 주소와 EC2 직접 주소가 모두 `http://`라 회고 내용이 암호화되지 않고 EC2까지 갑니다(EC2에서 Lambda까지는 AWS 내부 호출). HTTPS가 필요하면 CloudFront(프런트엔드)와 로드 밸런서 또는 도메인과 인증서(API)를 추가해야 합니다.
- **공개 IP가 바뀔 수 있습니다.** 탄력적 IP가 없으면 인스턴스를 재시작할 때 주소가 바뀌므로, 바뀔 때마다 위 2번 절차(빌드와 `sync`)를 다시 해야 합니다.
- **Lambda Function URL이 아직 인증 없이 열려 있습니다.** EC2의 요청 제한은 이 URL을 직접 부르면 우회됩니다. EC2 경로가 동작하는 것을 확인한 뒤, Function URL을 삭제하거나 `AWS_IAM` 인증으로 바꾸세요. 이 서버는 공개 URL이 아니라 IAM 인증된 `Invoke`로 호출하므로 Function URL을 닫아도 영향이 없습니다.
- 요청 제한은 서버 메모리에 있어서 서비스를 재시작하면 초기화됩니다. 서버를 여러 대로 늘리면 대수만큼 한도가 늘어납니다.
