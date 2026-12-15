# 장애 대응

로그 위치
- Express: CloudWatch `/tarot-gg-prod/backend` (EC2 안에서는 `/var/log/tarot-gg/backend.log`), 초기 설정 로그 `/var/log/tarot-gg-bootstrap.log`
- Lambda: `/aws/lambda/tarot-gg-prod-gemini`, `/aws/lambda/tarot-gg-prod-nova`
- 응답 헤더 `x-request-id`(CloudFront 요청 ID)로 Express 로그를 찾습니다. AI 요청은 `request_id`로 Express·Lambda 로그를 함께 찾습니다.

```powershell
# 최근 30분 Lambda 실패 로그
aws logs filter-log-events --log-group-name /aws/lambda/tarot-gg-prod-gemini --filter-pattern '"AI_READING_FAILED"' --start-time ([DateTimeOffset]::UtcNow.AddMinutes(-30).ToUnixTimeMilliseconds())
# EC2 접속(SSH 없이)
aws ssm start-session --target <ec2_instance_id>
sudo systemctl status tarot-gg; sudo tail -n 100 /var/log/tarot-gg/backend.log
```

## 증상별 대응

| 증상 | 가능한 원인 | 확인 | 조치 |
|---|---|---|---|
| 사이트 전체 502/504 | Express가 꺼짐, EC2 중지, 보안 그룹 변경 | `systemctl status tarot-gg`, CloudFront 오류 로그, EC2 상태 점검 | `sudo systemctl restart tarot-gg`. 시작 직후 꺼지면 backend.log의 `migrate_failed`·DB 오류 확인 |
| `/api/health`가 503 `db: unreachable` | RDS 중지·재부팅·장애 조치, 보안 그룹, TLS 설정 | RDS 콘솔 상태, Express 로그의 DB 오류 메시지 | RDS를 시작하거나 기다린다. 보안 그룹 `rds_from_ec2` 규칙 확인 |
| 모든 API가 403 `forbidden` | CloudFront 비밀 헤더와 EC2 `ORIGIN_VERIFY_SECRET` 불일치 | `/etc/tarot-gg/backend.env`와 CloudFront 오리진 사용자 지정 헤더 비교 | `terraform apply`로 둘을 다시 맞추고(EC2 교체) `deploy-backend.ps1` |
| `/r/{id}`를 새로고침하면 403/404 | CloudFront Function 미연결 | 배포 동작의 viewer-request 함수 | `terraform apply` |
| 프론트가 옛 화면 | 캐시 | `index.html`의 Cache-Control | `deploy-frontend.ps1` 재실행(무효화 포함) |
| AI 해석이 `pending`에서 멈춘 뒤 2분 후 "시간 초과" | Lambda가 이벤트를 받지 못함, 스로틀, VPC ENI 생성 대기, Lambda가 DB에 연결 못함 | Lambda 지표 Invocations·Throttles·Errors, Lambda 로그 | 스로틀이면 `lambda_reserved_concurrency` 상향. DB 연결 오류면 Lambda·RDS 보안 그룹과 `DB_SSL_CA` 확인 |
| `processing`에서 멈춘 뒤 시간 초과 | AI 호출이 Lambda Timeout(30초)을 넘김, NAT 경로 없음 | Lambda 로그의 `Task timed out`, Duration 지표 | NAT Gateway·Private 라우팅 테이블 확인. 모델 응답이 느리면 `lambda_timeout_seconds` 상향(최대 900) |
| Gemini만 `failed`: "API key not valid", 403 | Secrets Manager 값 누락·오타·만료 | `aws secretsmanager get-secret-value --secret-id <arn> --query SecretString`(출력 주의) | DEPLOYMENT.md 5단계로 다시 넣고 함수 설정 갱신(캐시 초기화) |
| Gemini `failed`: 429 / RESOURCE_EXHAUSTED | Gemini 할당량 초과 | Google AI Studio 사용량 | 요금제 상향, `AI_RATE_LIMIT_PER_MINUTE` 하향, 사용자에게 Nova 선택 안내 |
| Nova `failed`: AccessDeniedException | 모델 액세스 미허용, IAM 리소스 ARN 불일치(추론 프로필 ID 사용 시) | Lambda 로그 메시지의 ARN | Bedrock 모델 액세스 허용. `bedrock_model_id`가 프로필이면 리전 접두사(`us.`) 확인 |
| Nova `failed`: ValidationException "on-demand throughput isn't supported" | 해당 모델의 직접 호출이 지원되지 않음 | preflight-lab.ps1과 Bedrock 콘솔 | 리전 간 처리가 허용되면 추론 프로필 ID(`us.amazon.nova-lite-v1:0`)로 바꾸고 `terraform apply` |
| Nova `failed`: ThrottlingException | Bedrock 계정 할당량 | Service Quotas의 Bedrock On-demand 요청 수 | 할당량 증가 요청, 동시 실행 상한 조정 |
| `failed`: "AI 응답에서 JSON을 찾지 못했습니다" | 모델이 형식을 지키지 않음 | Lambda 로그 | 재요청. 자주 나오면 `reading-prompt.txt` 보강 또는 모델 변경(규격 유지) |
| 502 `dispatch_failed` | EC2 역할에 `lambda:InvokeFunction` 없음, 함수 이름 오타, 리전 불일치 | Express 로그 `lambda_dispatch_failed` | IAM 정책(`InvokeAiLambdas`)과 backend.env의 함수 이름·`AWS_REGION` 확인 |
| Function URL 모드에서 "HTTP 403" | SigV4 서명 리전·자격 증명 오류, `lambda:InvokeFunctionUrl`/`InvokeFunction` 권한 누락 | Express 로그 `function_url_error` | `LAMBDA_URL_AUTH=iam`, `AWS_REGION` 확인, IAM 정책 확인 |
| 429 `rate_limited`가 여러 사용자에게 동시에 | 프록시 IP로 제한이 묶임 | `TRUST_PROXY_HOPS`가 1인지 | backend.env `TRUST_PROXY_HOPS=1`(CloudFront 한 단계) |
| 퀴즈 중 410 "세션이 만료" | 1시간 초과, 직접 DB 정리 | `quiz_sessions.expires_at` | 정상 동작. 시간을 늘리려면 `SESSION_TTL_SECONDS` |
| 배포 중 "health check failed, rolling back" | 새 버전 시작 실패 | SSM 명령 출력, backend.log | 로그의 오류 수정 후 다시 배포(이전 버전은 자동 복구됨) |
| 마이그레이션 실패 | SQL 오류, 권한 | backend.log `migrate_failed` | 실패한 파일은 `schema_migrations`에 기록되지 않으므로 고친 뒤 다시 배포하면 이어서 적용 |
| RDS 저장 공간 경보 | 데이터 증가, 로그 | `FreeStorageSpace` | `max_allocated_storage`까지 자동 확장됨. 그 이상이면 `db_allocated_storage` 상향 |
| EC2 시스템 점검 실패 경보 | 하드웨어 장애 | EC2 상태 점검 | 경보 동작으로 자동 복구(같은 EIP 유지). 실패하면 `terraform apply -replace=aws_instance.api` 후 백엔드 배포 |

## 로컬 개발

| 증상 | 조치 |
|---|---|
| 테스트가 `The database exited early … ibdata1` 로 실패 | `mysql-memory-server` 임시 폴더가 깨졌습니다. `%TEMP%\mysqlmsn` 아래 데이터 폴더를 지우고 다시 실행합니다(바이너리 폴더는 남겨도 됨) |
| 첫 테스트가 오래 걸림 | MySQL 8.4 바이너리(약 300MB)를 한 번 내려받습니다 |
| Python 출력이 `UnicodeDecodeError: cp949` | `$env:PYTHONUTF8 = '1'` |
| PowerShell 출력의 한글이 깨짐 | 콘솔 인코딩 문제이며 결과에는 영향이 없습니다. `[Console]::OutputEncoding = [Text.Encoding]::UTF8` |
| `docker compose`에서 backend가 바로 종료 | `migrate` 서비스 로그 확인(`docker compose logs migrate`) |

## 이 실습에서 먼저 구분할 오류

| 증상 | 점검과 대응 |
|---|---|
| 웨일 창을 찾았지만 창 소유자 확인 실패 | 자동화 연결 문제입니다. 이 상태로 콘솔 로그인이나 IAM 거부 여부를 판정할 수 없습니다. 웨일 연결 복구 후 실습 사용자와 리전을 확인합니다. |
| `signin.aws.amazon.com/v1/token` 연결 실패 | DNS·아웃바운드 HTTPS와 로그인 세션 갱신 상태를 확인합니다. STS 본인 확인이 되기 전에는 배포하지 않습니다. |
| DryRun 결과가 `UnauthorizedOperation` 또는 명시적 거부 | 관리자에게 거부된 작업과 정책을 전달하고 실습용 권한 범위 또는 전용 네트워크를 확인합니다. |
| Terraform 공급자 `GetProviderSchema` 응답 없음 | 공급자와 CLI의 로컬 통신 및 실행이 가능한 승인된 개발 환경에서 `terraform init -backend=false`, `validate`, `test`를 다시 수행합니다. |
| CloudFront에서 정적 파일 정상, API만 502 | Origin의 DNS, 공개 신뢰 체인, 키와 인증서 쌍, TLS 1.2, API 포트와 EC2 상태를 확인합니다. |
| 클래식 링크 403 또는 410 | 생성 세션이 없는 공유·새로고침과 만료를 구분합니다. 세션 ID를 URL에 덧붙이지 않습니다. |
| 마이그레이션 후 로그인 실패 | 앱·워커 비밀의 AWSCURRENT와 DB 사용자 권한을 확인합니다. 이미 존재하는 사용자의 암호는 초기화 코드가 무단 변경하지 않습니다. |
