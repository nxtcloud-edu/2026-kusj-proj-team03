# AI에게 맡기는 환경 구축과 실행 가이드

이 문서는 GitHub에서 저장소를 받은 사람이 **AI 코딩 도구(Kiro, Claude Code 등)에게 "이 문서대로 ARCANA를 실행해 줘"라고 맡기기 위한** 실행 절차서다. 사람이 읽어도 된다. 서비스가 무엇인지는 [ARCHITECTURE.md](ARCHITECTURE.md)를 먼저 읽는다.

사용 예: 저장소를 받은 폴더에서 AI에게 이렇게 말한다.
> `docs/SETUP_FOR_AI.md`를 읽고 단계 A(로컬 실행)까지 해 줘. AWS는 건드리지 마.

---

## 0. AI가 지킬 규칙

1. **AWS를 바꾸는 명령은 사용자 승인 없이 실행하지 않는다.** 사용자가 그 작업을 명시적으로 지시했다면(예: "이 버킷에 배포해줘") 그 지시가 가리키는 범위가 승인이다. 지시하지 않은 리소스는 승인되지 않은 것이다. IAM 역할, Lambda, S3, EC2 서비스, 보안 그룹을 만들거나 바꾸거나 지우는 명령이 해당한다. 하기 전에 "무엇을, 어느 계정과 리전에, 어떤 이름으로" 할지 목록으로 보여 주고 승인을 받는다. 읽기 명령(`describe`, `get`, `list`)은 자격 증명이 있을 때 확인용으로 쓸 수 있다.
2. 이미 있는 리소스(같은 이름의 버킷, Lambda)를 **덮어쓰기 전에 반드시 사용자에게 확인**한다. 덮어쓰기 전 현재 내용을 백업한다(예: 기존 Lambda 코드를 내려받아 보관).
3. 비밀 값(자격 증명, 토큰)을 출력, 로그, 커밋에 남기지 않는다. `.env`, `.env.*`는 git이 무시한다(`.env.example`만 추적). 환경 변수 값을 화면에 출력할 때는 가린다.
4. 단계마다 검증 명령을 실행하고 기대 결과를 확인한 뒤 다음으로 넘어간다. 실패하면 원인을 보고하고 임의로 우회하지 않는다. 테스트를 약화하거나 삭제해서 통과시키지 않는다.
5. 커밋과 푸시는 사용자가 시킬 때만 한다.
6. 개발 서버처럼 끝나지 않는 명령은 백그라운드로 실행하고 로그 파일로 확인한다(`setsid nohup ... > /tmp/x.log 2>&1 < /dev/null &`). 프로세스 이름으로 일괄 종료하는 `pkill -f`는 자기 셸까지 끊을 수 있으니 PID를 지정해 종료한다.

## 1. 먼저 사용자에게 물어볼 것

| 질문 | 왜 필요한가 |
|---|---|
| 어디까지 할까? **A) 내 컴퓨터에서 실행만**, **B) 실제 Nova(AI)까지 확인**, **C) AWS에 배포(S3, EC2, Lambda)** | 단계마다 필요한 권한이 다르다. A는 AWS가 필요 없다 |
| (B, C) 사용할 AWS 계정, 프로필, 리전 | 이 서비스는 **us-east-1** 기준이다(모델 ID와 호출 코드가 리전을 고정). 확인되지 않으면 진행하지 않는다 |
| (C) 만들 리소스 이름: S3 버킷, Lambda 함수, IAM 역할 | 버킷 이름은 전 세계에서 유일해야 한다 |
| (C) 기존 리소스를 재사용하거나 덮어쓸지 | 규칙 2 |
| (C) EC2를 새로 만들지, 이미 있는 인스턴스를 쓸지 | 서비스 등록에 sudo와 systemd가 필요하다 |

## 2. 준비물

| 도구 | 버전 | 용도 | 필요한 단계 |
|---|---|---|---|
| Node.js, npm | 22 이상(22에서 검증) | 프런트엔드, 백엔드 | A, B, C |
| Python 3 | 3.12 권장 | Lambda 코드 일치 테스트, Lambda zip 만들기 | A(테스트), B, C |
| AWS CLI v2 | 최신 | AWS 확인과 배포 | B, C |
| git | | | A |

확인: `node -v && npm -v && python3 --version`. Python이 없으면 백엔드의 `novaLambda.test.ts`가 자동으로 건너뛰어진다(실패하지 않는다).

---

## 단계 A. 로컬 실행 (AWS 불필요)

네 기능 중 아키타입, 미션, 운세는 이 단계에서 완전히 동작한다. 리포트는 가짜 AI 응답으로 동작한다.

### A-1. 설치와 검증

```bash
# 저장소 루트에서
npm ci
npm --prefix backend ci

npm run test                       # 프런트엔드 테스트: 24개 파일, 389개 안팎 통과
npm run lint                       # 오류 0개
npm run build                      # 타입 검사 후 dist/ 생성
npm --prefix backend run typecheck # 오류 없음
npm --prefix backend run test      # 백엔드 테스트: 41개 파일, 903개 안팎 통과
```

숫자는 기능을 더하면 늘어난다. 중요한 것은 **실패 0개**다. 실패하면 먼저 Node와 Python 버전을 확인한다.

### A-2. 개발 서버 실행

터미널 두 개(또는 백그라운드 두 개)가 필요하다.

```bash
# 1) 개발 API: 가짜 AI 응답. http://127.0.0.1:8787
cd backend && DEV_API_MOCK=1 npm run dev-api

# 2) 프런트엔드. 개발 중에는 /api 요청을 개발 API로 넘긴다.
echo 'VITE_API_BASE_URL=/api' > .env.development      # 저장소 루트. git이 무시하는 파일
npm run dev                                            # http://localhost:5173
```

`.env.development`가 없으면 `/report`가 "지금은 리포트를 만들 수 없습니다"로 끝난다(API 주소가 비어 있기 때문).

### A-3. 확인

```bash
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:5173/            # 200
curl -s -X POST http://localhost:5173/api/report -H 'content-type: application/json' \
  -d '{"achievements":"a","regrets":"b","goals":"c"}' | head -c 120        # {"analysis":{...
```

브라우저에서 `http://localhost:5173`을 열어 네 기능을 눌러 본다.
- `/archetype`: 질문 7개에 답하면 카드와 해석이 나온다.
- `/mission`: 분야와 난이도를 고르고 "카드 펼치기"를 누르면 뒷면 카드 22장이 펼쳐진다. 한 장을 고르면 미션이 나온다.
- `/fortune`: 분야를 고르고 "카드 펼치기", 카드를 고르면 해석이 나온다. "다시 뽑기"는 카드를 새로 섞어 펼친다.
- `/report`: 세 칸을 채우고 "리포트 받기"(가짜 응답이 나온다).

### A-4. 원격 서버에서 실행할 때의 문제

- 개발 서버를 원격 머신에서 띄우고 브라우저로 접속하려면 `npm run dev -- --host 0.0.0.0`을 쓰고, 방화벽(보안 그룹)에서 그 포트를 허용하거나 SSH 터널(`ssh -L 5173:localhost:5173 <서버>`)을 쓴다.
- code-server 같은 도구의 `/proxy/5173/` 경로로 접속하면 **흰 화면**이 나온다. 앱이 `/src/main.tsx`처럼 루트 기준 절대 경로로 파일을 요청하기 때문이다. 포트를 직접 열거나 SSH 터널을 쓴다.

---

## 단계 B. 실제 Nova(AI) 확인

두 가지 방법이 있다. 사용자에게 골라 달라고 한다.

**방법 1. 로컬 개발 API가 Bedrock을 직접 호출**: 실행 환경(컴퓨터, EC2)의 자격 증명에 아래 권한이 있어야 한다.

```json
{ "Effect": "Allow", "Action": "bedrock:InvokeModel",
  "Resource": "arn:aws:bedrock:us-east-1::foundation-model/amazon.nova-lite-v1:0" }
```

확인(읽기 전용에 가까운 호출 한 번): 
```bash
aws bedrock-runtime converse --region us-east-1 --model-id amazon.nova-lite-v1:0 \
  --messages '[{"role":"user","content":[{"text":"한 단어로 인사"}]}]' \
  --inference-config '{"maxTokens":20}' --query 'output.message.content[0].text' --output text
```
`AccessDeniedException`이면 권한이 없는 것이다. 사용자에게 알리고, 임의로 IAM을 고치지 않는다(규칙 1). 계정에서 Nova 모델 사용이 허용되어 있지 않으면 Bedrock 콘솔의 모델 액세스에서 먼저 켜야 한다.

권한이 확인되면 가짜 응답 없이 개발 API를 다시 띄운다: `cd backend && npm run dev-api`.

**방법 2. 단계 C-1의 Lambda를 만들고 그 주소를 개발 서버에 연결**:
```bash
DEV_API_TARGET=https://<function-url> npm run dev     # vite가 서버 쪽에서 Lambda로 넘기므로 CORS 설정이 필요 없다
```
(Function URL 대신 EC2 API 서버 주소 `http://<EC2>:8000`을 `DEV_API_TARGET`으로 쓸 수도 있다. 이때 vite 프록시가 브라우저의 `Origin` 헤더를 그대로 전달하므로, EC2의 `ALLOWED_ORIGINS`에 개발 서버 출처(예: `http://localhost:5173`)도 넣어야 한다. 없으면 `403 FORBIDDEN_ORIGIN`이다.)

확인: `/report`에서 실제 문장이 나온다. 같은 입력에 매번 다르게 나오는 것이 정상이다(temperature 0.4).

---

## 단계 C. AWS 배포 (S3 + EC2 + Lambda)

구조는 `브라우저 → S3(정적 파일)`, `브라우저 → EC2(:8000) → Lambda → Bedrock(Nova)`이다. **모든 AWS 변경은 규칙 1을 따른다.** 아래 이름(`arcana-report`, `<bucket>` 등)은 예시이며 사용자가 정한 이름으로 바꾼다.

### C-1. Lambda (리포트 처리)

```bash
# 코드 zip 만들기 -> backend/build/nova_lambda.zip
npm --prefix backend run pack-nova-lambda
```

실행 역할(최소 권한: 모델 하나에 대한 호출과 로그 쓰기만):

```bash
cat > /tmp/trust.json <<'EOF'
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}
EOF
aws iam create-role --role-name arcana-report-role --assume-role-policy-document file:///tmp/trust.json
aws iam attach-role-policy --role-name arcana-report-role \
  --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
cat > /tmp/nova.json <<'EOF'
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":"bedrock:InvokeModel","Resource":"arn:aws:bedrock:us-east-1::foundation-model/amazon.nova-lite-v1:0"}]}
EOF
aws iam put-role-policy --role-name arcana-report-role --policy-name invoke-nova --policy-document file:///tmp/nova.json
sleep 10   # 역할이 전파될 때까지 잠시 기다린다
```

함수 만들기:

```bash
ROLE_ARN=$(aws iam get-role --role-name arcana-report-role --query Role.Arn --output text)
aws lambda create-function --region us-east-1 --function-name arcana-report \
  --runtime python3.12 --handler lambda_function.lambda_handler --role "$ROLE_ARN" \
  --zip-file fileb://backend/build/nova_lambda.zip --timeout 30 --memory-size 256 \
  --environment 'Variables={MODEL_ID=amazon.nova-lite-v1:0}'
```

이미 있는 함수의 코드를 바꾸려면 `aws lambda update-function-code --function-name <이름> --zip-file fileb://backend/build/nova_lambda.zip`을 쓴다(**덮어쓰기: 먼저 사용자 확인과 기존 코드 백업**).

검증(함수를 직접 호출, 공개 URL 불필요):

```bash
cat > /tmp/ev.json <<'EOF'
{"version":"2.0","headers":{"content-type":"application/json"},"body":"{\"achievements\":\"발표를 마쳤다\",\"regrets\":\"수면이 부족했다\",\"goals\":\"규칙적인 생활\"}","isBase64Encoded":false,"requestContext":{"http":{"method":"POST"}}}
EOF
aws lambda invoke --region us-east-1 --function-name arcana-report \
  --cli-binary-format raw-in-base64-out --payload file:///tmp/ev.json --log-type Tail \
  --query LogResult --output text /tmp/out.json | base64 -d | grep '^status='
python3 -c "import json;r=json.load(open('/tmp/out.json'));print(r['statusCode']);print(r['body'][:150])"
# 기대: status=200, 200, {"analysis": {...
```

실패 시 로그 한 줄의 `detail=`이 원인이다: `ThrottlingException`(요청 제한), `AccessDeniedException`(역할 권한), `invalid_output:...`(모델이 형식을 어김, 어느 필드인지만 나온다).

Function URL은 **만들지 않는다**(EC2가 IAM `Invoke`로 부르므로 필요 없고, 인증 없이 열린 주소는 누구나 모델 비용을 쓰게 한다). 개발 서버에서 Lambda를 직접 쓰고 싶을 때만 임시로 만들고 끝나면 지운다.

### C-2. EC2 API 서버

사전 조건
- EC2에 Node 22 이상, 이 저장소가 있다. 인스턴스 역할(또는 자격 증명)에 `lambda:InvokeFunction`(대상: 위 Lambda의 ARN)이 있다.
- 보안 그룹에서 **TCP 8000**을 연다(가능하면 접속할 IP로 제한). S3 웹사이트는 AWS가 80으로 제공한다.

```bash
cd backend && npm ci && npm run build-api-server       # build/apiServer.mjs 생성

sudo tee /etc/arcana-api.env >/dev/null <<'EOF'
LAMBDA_FUNCTION_NAME=arcana-report
ALLOWED_ORIGINS=http://<bucket>.s3-website-us-east-1.amazonaws.com
PORT=8000
RATE_LIMIT_PER_MINUTE=6
MAX_CONCURRENT=8
EOF
```

`ALLOWED_ORIGINS`는 프런트엔드 출처(스킴과 호스트, 경로와 끝 슬래시 없음, 와일드카드 불가)다. 값이 잘못되면 서버가 시작하지 않는다.

systemd 서비스: `backend/deploy/arcana-api.service`의 **경로를 환경에 맞게 고친 뒤** 등록한다. 바꿀 항목은 `User`, `WorkingDirectory`(이 저장소의 `backend` 절대 경로), `ExecStart`(`which node`로 나온 node 절대 경로)다.

```bash
sudo cp backend/deploy/arcana-api.service /etc/systemd/system/arcana-api.service
sudo systemctl daemon-reload && sudo systemctl enable --now arcana-api
systemctl is-active arcana-api                       # active
curl -s http://localhost:8000/health                 # {"status":"ok"}
sudo journalctl -u arcana-api -n 5 --no-pager        # "api server: http://0.0.0.0:8000 -> lambda ..." 
```

### C-3. S3 (프런트엔드)

버킷이 없다면 만든다(이름은 전 세계 유일, us-east-1). 정적 웹사이트로 공개하려면 퍼블릭 액세스 차단을 풀고 읽기 정책을 붙인다. **누구나 읽을 수 있는 버킷이 되므로 사용자 확인을 받는다.**

```bash
aws s3api create-bucket --bucket <bucket> --region us-east-1
aws s3api put-public-access-block --bucket <bucket> --public-access-block-configuration \
  BlockPublicAcls=false,IgnorePublicAcls=false,BlockPublicPolicy=false,RestrictPublicBuckets=false
aws s3api put-bucket-policy --bucket <bucket> --policy '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":"*","Action":"s3:GetObject","Resource":"arn:aws:s3:::<bucket>/*"}]}'
```

빌드하고 올린다. `VITE_API_BASE_URL`은 **브라우저가 접근할 EC2 주소**(끝 슬래시 없음)다.

```bash
EC2=http://<EC2 공개 주소>:8000
VITE_API_BASE_URL=$EC2 npm run build:s3                # dist/ 생성, dist/error.html = dist/index.html 복사
aws s3 sync dist s3://<bucket> --delete --cache-control "no-cache"     # 기존 파일 덮어씀: 사용자 확인
aws s3 website s3://<bucket> --index-document index.html --error-document error.html
```

`error.html`이 앱 화면의 복사본이어야 `/archetype` 같은 주소에서 새로고침해도 앱이 열린다(S3는 없는 주소에 오류 문서를 404 상태로 내려준다. 화면은 정상).

### C-4. 배포 검증

```bash
S=http://<bucket>.s3-website-us-east-1.amazonaws.com
E=http://<EC2 공개 주소>:8000

for p in / /archetype /mission /report /fortune; do curl -s -o /dev/null -w "$p %{http_code}\n" $S$p; done
#  / 200, 나머지는 404(오류 문서가 앱 화면을 내려줌). 본문에 <div id="root">가 있으면 정상

curl -s -i -X OPTIONS $E/report -H "Origin: $S" -H 'Access-Control-Request-Method: POST' \
  -H 'Access-Control-Request-Headers: content-type' | grep -iE '^HTTP|access-control-allow-origin'
#  204, Access-Control-Allow-Origin: <S3 출처>

curl -s -m 60 -X POST $E/report -H "Origin: $S" -H 'content-type: application/json' \
  -d '{"achievements":"발표를 마쳤다","regrets":"수면 부족","goals":"규칙적인 생활"}' | head -c 150
#  {"analysis": {...   (S3 -> EC2 -> Lambda -> Nova 전체 경로)

curl -s -o /dev/null -w "%{http_code}\n" -X POST $E/report -H 'Origin: http://evil.example.test' \
  -H 'content-type: application/json' -d '{}'
#  403
```

마지막으로 사람이 브라우저로 `$S`를 열어 `/report`에서 실제 리포트가 나오는지 확인하도록 안내한다(curl로는 브라우저의 CORS 동작을 완전히 대신하지 못한다).

### C-5. EC2 공개 주소가 바뀌었을 때 (프런트엔드 재배포)

탄력적 IP를 쓰지 않으면 EC2를 재시작할 때 공개 IP가 바뀐다. **IP는 S3에 올라간 빌드 안에만 들어 있다.** 코드, EC2 서비스 설정(`/etc/arcana-api.env`), Lambda 어디에도 IP가 없으므로 바뀐 IP에 대해 할 일은 프런트엔드를 새 주소로 다시 빌드해 올리는 것뿐이다. 스크립트 하나가 전부 처리한다.

```bash
scripts/redeploy-frontend.sh <bucket>              # EC2에서 실행하면 현재 공개 IP를 자동으로 읽는다
scripts/redeploy-frontend.sh <bucket> --dry-run    # 빌드까지만 하고 S3는 바꾸지 않는다(변경 예정 목록만 출력)
scripts/redeploy-frontend.sh <bucket> --host <주소> # 다른 머신에서 실행하거나 도메인을 쓸 때
scripts/redeploy-frontend.sh <bucket> --verify-only # 올리지 않고 배포된 사이트만 검증(주소, 앱 화면, 카드 이미지 22장)
```

스크립트가 하는 일: 주소 결정과 형식 확인, API 서버의 `/health`와 CORS(사이트 출처 허용) 확인, 새 주소로 빌드(`dist/error.html` = `dist/index.html`), 빌드 결과에 새 주소만 들어 있는지 확인, S3 동기화와 오류 문서 설정, 배포 후 검증. **API 서버에 닿지 않으면 빌드와 업로드 전에 멈춘다**(잘못된 주소로 정상 사이트를 덮어쓰지 않는다).

중단되면 메시지가 원인이다.
- `health가 200이 아닙니다`: EC2 서비스가 꺼져 있거나 보안 그룹이 8000 포트를 막고 있다. `systemctl is-active arcana-api`가 `active`가 아니면 `sudo systemctl start arcana-api`로 시작한다(재부팅 후에는 `enable`되어 있어 자동으로 시작된다). 포트는 보안 그룹에서 확인한다.
- `사이트 출처를 허용하지 않습니다`: `/etc/arcana-api.env`의 `ALLOWED_ORIGINS`가 `http://<bucket>.s3-website-us-east-1.amazonaws.com`과 다르다. 고친 뒤 `sudo systemctl restart arcana-api`.

#### 사용자가 AI에게 이렇게 지시하면 된다
> 지금 이 폴더에 있는 서비스가 정상 작동하도록 EC2의 IP 주소가 필요한 부분을 현재 공개 IP로 바꿔서 배포해줘. S3는 `<bucket>`, Lambda는 `<lambda>`야. 그리고 서비스를 실행해줘.

AI는 다음 순서로 처리한다.
1. `systemctl is-active arcana-api`로 API 서버 상태를 본다. 꺼져 있으면 시작한다(`sudo systemctl start arcana-api`). Lambda 이름은 `/etc/arcana-api.env`의 `LAMBDA_FUNCTION_NAME`과 같은지만 확인한다(바꿀 필요는 없다).
2. `scripts/redeploy-frontend.sh <bucket>`을 실행한다(필요하면 먼저 `--dry-run`).
3. 스크립트의 "배포 검증"이 전부 OK인지 확인한다. 이어서 C-4의 `curl` 검증(실제 리포트 요청 포함)으로 `S3 → EC2 → Lambda → Nova` 전체 경로를 확인한다.
4. 사용자에게 사이트 주소와 새 공개 IP를 알리고, 브라우저에서 `/report`를 한 번 써 보도록 안내한다.

---

## 3. 자주 생기는 문제

| 증상 | 원인과 해결 |
|---|---|
| `/report`가 "지금은 리포트를 만들 수 없습니다" | (개발) `.env.development`가 없거나 개발 API가 꺼져 있다. (배포) `VITE_API_BASE_URL`이 비었거나 EC2가 꺼져 있다. 브라우저 개발자 도구의 네트워크 탭에서 요청 주소와 상태를 본다 |
| 브라우저에서만 `/report`가 실패하고 curl은 성공 | CORS. EC2의 `ALLOWED_ORIGINS`가 브라우저 주소 표시줄의 출처와 정확히 같은지 본다(`http`/`https`, 포트, 끝 슬래시) |
| EC2가 `403 FORBIDDEN_ORIGIN` | 위와 같은 원인. 프런트엔드가 서비스되는 주소와 `ALLOWED_ORIGINS`가 다르다 |
| EC2가 `503 MODEL_UNAVAILABLE` | EC2에서 Lambda를 부르지 못한다. 인스턴스 역할의 `lambda:InvokeFunction`, 함수 이름, 리전(us-east-1)을 확인한다. `sudo journalctl -u arcana-api`에는 원인 이름 없이 상태만 남는다. Lambda를 직접 호출(C-1 검증)해 먼저 Lambda가 정상인지 가른다 |
| Lambda 로그에 `AccessDeniedException` | 실행 역할에 `bedrock:InvokeModel`이 없다. 모델 ID와 리전이 정책의 리소스와 같은지 본다 |
| `502 MODEL_OUTPUT_INVALID`가 가끔 | 모델이 형식을 어긴 것이다. Lambda가 한 번 재시도한다. 자주 나면 로그의 `detail=invalid_output:...`로 어느 필드인지 보고 프롬프트(`backend/nova_lambda/lambda_function.py`와 `backend/src/pipeline/prompt.ts`를 같이)를 고친다 |
| `429` | 요청 제한(EC2 IP당 분당 6회) 또는 모델 스로틀. 응답의 `Retry-After`만큼 기다린다 |
| 새로고침하면 흰 화면 | S3 오류 문서가 `error.html`이 아니거나 `error.html`이 `index.html` 복사본이 아니다. `npm run build:s3`로 다시 빌드한다 |
| 개발 서버가 흰 화면 | A-4 참고 |
| `npm --prefix backend run test`에서 Python 테스트가 건너뛰어짐 | `python3`가 없다. 설치하면 실행된다 |

## 4. 정리(삭제)

배포한 리소스를 지울 때도 규칙 1을 따른다. 순서: EC2 서비스 중지(`sudo systemctl disable --now arcana-api`, `/etc/systemd/system/arcana-api.service`와 `/etc/arcana-api.env` 삭제), 보안 그룹 8000 규칙 삭제, S3 비우기와 버킷 삭제(`aws s3 rm s3://<bucket> --recursive`), Lambda 삭제, IAM 역할 정책 분리 후 삭제.
