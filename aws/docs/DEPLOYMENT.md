# AWS 실습 계정 배포 절차

이 절차는 새 전용 환경을 생성합니다. 실습용 19판이 별도로 동작합니다. 21판 전용 환경은 아직 생성하지 않았습니다. 사전 빌드 파일로 진행하려면 [CloudShell 순서](CLOUDSHELL.md)를 따르세요. 아래는 소스로 빌드하는 별도 방법입니다. 실습 환경에서 네트워크나 IAM 생성이 금지되어 있으면 적용을 중단하고 관리자에게 확인합니다. 공유 리소스를 임의로 바꾸거나 다른 계정으로 전환하지 마세요.

## 1. 자격과 모델 확인

전체 로컬 테스트와 패키지 검사를 먼저 통과시킵니다. 외부 접속이 가능한 PowerShell 7.2 이상에서 프로젝트 루트를 기준으로 실행합니다. AWS CLI는 지정한 실습 프로필만 선택합니다. 실제 명령을 실행하기 전 웨일에서 실습 콘솔의 로그인 사용자와 리전을 대조합니다.

```powershell
$env:TAROT_AWS_ACCOUNT_ID = '본인 AWS 계정 번호 12자리'
$env:TAROT_AWS_USER = '본인 실습 IAM 사용자 이름'
$env:TF_VAR_lab_account_id = $env:TAROT_AWS_ACCOUNT_ID
$env:TF_VAR_lab_iam_user = $env:TAROT_AWS_USER
$env:AWS_PROFILE = 'default'
$env:AWS_REGION = 'us-east-1'
.\scripts\preflight-lab.ps1
```

스크립트는 STS로 지정된 IAM 사용자와 일치하는지 확인하고 VPC 생성·주소 할당 DryRun, AMI 조회, MySQL 8.4 및 Nova Lite 카탈로그를 확인합니다. 사용 가능한 모델 목록만으로 실제 추론 권한을 판정할 수 없습니다. 다음 작업도 실습 계정에 허용되어야 합니다.

- VPC와 서브넷, 보안 그룹, 라우팅, 인터넷 게이트웨이, EIP, NAT, EC2 생성과 SSM 파라미터 조회·명령 전송
- RDS 생성과 DB 서브넷, IAM 실행 역할 생성 및 제한된 PassRole, Lambda·레이어, Secrets Manager, S3, CloudFront, Route 53, CloudWatch와 SNS 관리. 알림 설정에 따라 Budgets 권한도 필요합니다.
- 실습 정책에 명시적 거부가 있으면 관리자가 정책을 정리하거나 전용 리소스를 사전 구성해야 합니다. 후자의 경우 제공된 ID로 Terraform 참조를 변경하고 계획을 다시 검토해야 합니다. 이 패키지는 기존 학과 공용 인프라를 자동으로 가져오지 않습니다.
- [Nova Lite 모델 카드](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-lite.html)의 버지니아 북부 지원 여부와 [Gemini Flash Lite 모델 문서](https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-lite)를 확인합니다. 기본값은 `amazon.nova-lite-v1:0`과 `gemini-3.1-flash-lite`입니다. 교차 리전 추론은 데이터 처리 범위가 달라지므로 허용된 경우에만 선택합니다.

## 2. 빌드와 로컬 검증

[README](../README.md)의 개발 환경 설정 후 실행합니다. 테스트 DB는 격리된 임시 인스턴스를 사용합니다. 실습 RDS를 테스트 설정에 넣지 마세요.

```powershell
.\scripts\test-all.ps1
.\scripts\deploy-frontend.ps1 -DryRun
.\scripts\deploy-backend.ps1 -DryRun
.\scripts\deploy-lambdas.ps1 -DryRun
```

Lambda 패키징은 런타임 라이브러리, 공통 프롬프트, RDS CA를 묶습니다. `build` 아래에 Gemini ZIP, Nova ZIP, PyMySQL 레이어 ZIP이 필요합니다. RDS CA 갱신은 공식 [신뢰 저장소](https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem)를 사용합니다. 배포 스크립트는 기본적으로 다시 빌드합니다.

## 3. HTTPS 오리진과 Terraform

실습 계정의 공개 Route 53 영역과 미사용 호스트가 필요합니다. 그 이름이 SAN에 포함된 공개 신뢰 인증서 체인과 개인키를 실습 계정 Secrets Manager의 JSON `cert`, `key` 속성에 각각 PEM 문자열로 보관합니다. 호스트가 다르거나 체인이 불완전하면 CloudFront가 502를 반환할 수 있습니다. 키를 채팅이나 저장소, tfvars에 붙여 넣지 마세요. 인증서 갱신 시 비밀을 교체하고 EC2 서비스를 재시작해 적용합니다.

```powershell
Push-Location infrastructure/terraform
if (!(Test-Path terraform.tfvars)) { Copy-Item terraform.tfvars.example terraform.tfvars }
```

`terraform.tfvars`의 `origin_tls` 예시 블록 주석을 풀고 `zone_id`, `hostname`, `secret_arn`을 실제 값으로 바꿉니다. `environment="prod"`와 DB 삭제 방지는 유지합니다. TLS가 없는 `lab` 분기는 비민감 테스트 전용입니다. 기본 배포는 SDK 비동기 모드입니다. `url`을 선택하면 서명된 IAM Function URL 2개가 생성됩니다. 예약 동시성 한도가 부족하면 실제 계정 한도를 확인하고 `-1`로 예약을 해제하거나 관리자에게 문의합니다.

상태 파일과 계획에 오리진 검증 값이 들어갑니다. 팀은 미리 승인된 암호화·버전 관리·공개 차단 S3 상태 저장소를 구성합니다. `versions.tf`의 S3 잠금 파일 예시는 Terraform 1.10 이상에서 사용합니다. 상태와 계획을 공유 폴더나 Git에 올리지 마세요.

```powershell
terraform init
terraform fmt -check -recursive
terraform validate
terraform test
terraform plan -out=review.tfplan
terraform show review.tfplan
```

실습 계정과 리전, 비용, 새 리소스 이름, DB 비공개, Lambda의 IAM 인증, 보안 그룹과 삭제·교체 대상을 검토합니다. 계획에 공용 자원 변경이 있거나 권한 오류가 발생하면 적용하지 않습니다. 아래부터 비용이 발생할 수 있습니다.

```powershell
terraform apply review.tfplan
terraform output site_url
terraform output gemini_secret_arn
Pop-Location
```

## 4. AI 키 등록과 앱 배포

DB 초기 설정에 필요한 EC2 IAM 권한은 Terraform 최초 적용부터 4시간 동안만 유지됩니다. 이 시간 안에 초기 배포를 완료하세요. 이후 스키마가 그대로라면 `.\scripts\deploy-backend.ps1 -AppOnly`로 배포합니다. DB 이관이 더 필요하면 [제한 시간 갱신](CLOUDSHELL.md)을 확인하세요.

웨일 AWS 콘솔에서 출력한 Gemini 비밀을 열고 `GEMINI_API_KEY` 필드로 값을 등록합니다. RDS 관리자 비밀번호는 RDS가 관리합니다. EC2 초기화 로그와 SSM Online 상태를 확인하고 실행합니다.

```powershell
.\scripts\deploy-backend.ps1
.\scripts\deploy-frontend.ps1
$base = terraform -chdir=infrastructure/terraform output -raw site_url
Invoke-RestMethod "$base/api/health"
Invoke-RestMethod "$base/api/config"
```

백엔드는 아티팩트 버킷을 거쳐 SSM에서 마이그레이션과 DB 사용자 생성을 수행합니다. 프론트는 정적 파일을 S3에 업로드하고 CloudFront를 무효화합니다. 최초 Lambda 배포는 Terraform 전체 적용에 포함됩니다. 코드만 갱신할 때 `.\scripts\deploy-lambdas.ps1`로 대상 변경을 검토할 수 있으며, 이후 전체 `terraform plan`으로 차이를 확인합니다. 설정 변경으로 EC2가 교체되면 백엔드를 다시 배포합니다.

## 5. 기존 공유 링크 이전

1. 원본 앱 쓰기를 잠시 멈추거나 SQLite 백업 API로 일관된 사본을 만듭니다. 운영 파일은 직접 수정하지 않습니다. 복구 가능한 사본과 RDS 스냅샷을 먼저 확보합니다.
2. 공유 결과가 포함되므로 지정한 실습 환경으로의 전송이 허용되는지 확인합니다. 백업 파일을 대상으로 아래 명령을 실행합니다. 단독으로 실행하며 같은 S3 경로에 동시 업로드하지 않습니다.

```powershell
.\scripts\import-legacy.ps1 -SqlitePath 'C:\backup\shares.db'
```

3. 가져온 건수, 중복, 유효하지 않은 행과 샘플 `/r/{id}`를 비교합니다. 기존 ID와 충돌한 행은 덮어쓰지 않습니다. 실패 시 아티팩트 버킷에 `backend/legacy/shares.db`가 남아 있는지 점검합니다. 원본 데이터와 구서비스를 먼저 삭제하지 마세요. 같은 경로가 유지되어도 기존 호스트를 연결하기 전에는 URL의 도메인이 다릅니다.

## 6. 운영 확인과 복구

- 웨일에서 `/`, `/play`, `/classic`과 공개 공유 링크를 열고 가상 질문으로 두 모델 각각 202, 진행, 완료, 한글 표시를 확인합니다. 실패·재요청, 다른 세션 403, 중복 409, 마지막 응답 이후 폴링 종료를 확인합니다.
- AWS 환경에서 RDS 공개 접근 해제, 3306 출처 2개, API 인증서 체인, IAM 미서명 호출 거절, CloudWatch 로그와 비용 알림을 확인합니다. SNS 이메일을 쓴 경우 구독도 확인합니다.
- 백엔드 상태 확인 실패 시 이전 릴리스가 있으면 링크를 되돌립니다. 스키마를 자동으로 되돌리지 않습니다. 프론트는 직전 정상 버전의 빌드 파일을 복원하고 캐시를 무효화합니다. Lambda는 이전 소스·ZIP의 해시로 계획을 검토하고 다시 적용합니다. 데이터 복구는 스냅샷을 새 인스턴스로 복원해 검증한 뒤 전환합니다.
- 실습 종료 시 비용과 백업 보존 기간을 검토합니다. 자동 삭제는 포함하지 않습니다. 종료 계획에는 NAT, IPv4, 디스크, DB 스냅샷, 로그, 상태 및 S3 아티팩트를 포함하세요.
