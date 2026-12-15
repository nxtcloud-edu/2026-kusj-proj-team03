# TAROT.GG 21판 · 실습 계정 배포

## 실습 대상 설정

이 안내는 별도 인프라를 구성하는 21판에 해당합니다. [S3 공개판](../public/README.md)은 아래 절차 없이 실행할 수 있습니다.

본인의 실습 계정에서만 실행하세요. 리전은 us-east-1입니다. 아래 네 값을 CloudShell 세션에서 지정합니다. 각 값은 인증 정보가 아닌 대상 식별자입니다. IAM 사용자 이름은 실습 자원 접두사와 일치해야 합니다. 보호 대상에는 기존 수업용 EC2와 RDS 식별자를 사용합니다.

```bash
export TAROT_AWS_ACCOUNT_ID='본인 계정 번호 12자리'
export TAROT_AWS_USER='본인 실습 IAM 사용자 이름'
export TAROT_LAB_EC2_ID='기존 수업용 인스턴스 ID'
export TAROT_LAB_RDS_ID='수업용 데이터베이스 식별자'
```

설정이 빠졌거나 STS에서 확인한 IAM 사용자가 일치하지 않으면 작업을 중단합니다. `--offline`은 이 설정 없이 실행할 수 있습니다.

## 지금 할 일

웨일에서 로그인한 본인의 실습 계정, 버지니아 북부 us-east-1의 AWS CloudShell을 엽니다. 이전에 tarot19.zip을 실행한 터미널입니다. 창 위쪽 **작업(Actions) → 파일 업로드(Upload file)** 에서 **tarot21.zip**을 선택합니다. 압축을 풀지 않습니다. 파일을 다시 올렸다면 업로드된 이름을 확인합니다.

```bash
python3 ~/tarot21.zip
```

파일 확인 후 배포에 필요한 메타데이터, 모델 카탈로그, 권한 시뮬레이션과 EC2 DryRun을 확인합니다. 인프라를 만들거나 기존 수업 자원을 변경하지 않습니다. 비밀값을 읽거나 AI를 호출하지 않습니다. 파일을 로컬에서만 검사하려면 끝에 `--offline`을 붙입니다. ZIP에 실습 계정과 서버 식별자가 있어 이 패키지를 공개 S3나 공개 저장소에 올리면 안 됩니다.

| 출력 | 다음 판단 |
|---|---|
| BUILD_OK | 압축 안의 배포 파일이 내부 해시 목록과 일치합니다. AWS 연결은 별도입니다. |
| STOP · WRONG_ACCOUNT | 계정이 다릅니다. 지정한 실습 사용자로만 진행합니다. |
| STS_EXPIRED 또는 STS_DENIED | AWS 콘솔의 실습 세션을 확인합니다. 비밀번호와 인증 토큰은 전달하지 않습니다. |
| DENIED가 권한 시뮬레이션 아래에 표시됨 | 시뮬레이터 조회가 거절되어 실제 권한은 미확인입니다. 관리자에게 필요한 작업을 확인합니다. |
| EC2 DryRun에서 DENIED | 그 요청의 권한이 없습니다. 전용 환경 생성은 보류합니다. |
| 기존 RDS public True 또는 기존 URL NONE | 수업용 자원 현황입니다. 기존 Lambda나 공유 RDS의 설정을 변경하지 않습니다. |
| MISSING | 신규 전용 자원은 배포 전까지 없을 수 있습니다. |
| TAROT21_CHECK_DONE | 조회가 끝났습니다. 리소스 생성이나 과금 모델 검증은 별도입니다. |

## 현재와 목표

| 구간 | 19판의 실습 경로 | 21판의 전용 배포 경로 |
|---|---|---|
| 접속 | SSM 터널을 연 PC의 127.0.0.1:3117 | CloudFront HTTPS |
| 정적 화면 | 실습용 S3 릴리스를 EC2가 검사하고 제공 | 비공개 S3와 OAC |
| API | EC2 내부 127.0.0.1:3111 | 전용 EC2, HTTPS 원본, CloudFront IP와 검증 헤더 |
| DB | 수업 RDS의 기존 개인 스키마, 두 타로 테이블 | 별도 비공개 RDS, TLS, API·워커 사용자 분리 |
| AI | 서버에서 요청 차단 | SDK Event, VPC Lambda 두 개, 30초 제한 |
| 운영 | 임시 프로세스와 세션 터널 | systemd, CloudWatch, 경보와 선택적인 이메일 |

공유 실습 DB의 타로 기록은 원래 위치에 보존됩니다. 새 환경은 빈 DB에서 시작하며 기존 데이터가 자동 복제되지 않습니다. 이전이 필요하면 원본 소유자와 범위를 확인한 뒤 백업과 별도 복원 검증을 진행합니다. 기존 SQLite 공유 결과용 이관 스크립트는 AWS MySQL 복제 도구가 아닙니다.

## 학교 승인과 비용 확인 후에만 진행하는 단계

전용 환경은 새 AWS 자원을 만들며 비용이 발생합니다. [예산과 비용 절감](COST.md)을 확인합니다. 실습 계정에 새 VPC·서브넷, SG, NAT 인스턴스와 API 인스턴스, EIP, 비공개 RDS, S3, CloudFront, Route 53, IAM·PassRole, VPC Lambda·Layer, Secrets Manager, CloudWatch·SNS, SSM Run Command 권한과 할당량이 필요합니다. 실습 환경에 권한이 없으면 해당 자원에 한정해 관리자의 지원을 받습니다. 계정을 바꾸지 않습니다.

키와 인증서 원문은 이 파일에 넣지 않습니다. 허가된 공개 Route 53 영역, 사용하지 않는 API 도메인, 그 호스트의 공개 신뢰 인증서 체인과 개인키가 담긴 전용 Secrets Manager 비밀을 준비합니다. 인증서 비밀 형식은 [배포 절차](DEPLOYMENT.md)를 참고합니다. 사용자 접속 주소는 CloudFront가 제공합니다. Gemini 키는 생성된 전용 비밀에만 사용합니다. 기존 수업 함수의 키는 추출하지 않습니다.

### 1. 준비와 계획

AWS CLI v2와 Terraform이 설치된 환경에서 같은 실습 계정과 리전을 사용합니다. AWS CloudShell에 Terraform이 없다면 공식 [Terraform 설치 문서](https://developer.hashicorp.com/terraform/install)를 따르거나 실습용으로 승인된 단말에서 진행합니다. 명령은 Bash 기준입니다. 공급자 설치와 상태 저장 공간이 부족하면 작업을 중단하고 승인된 지속 저장소를 사용합니다. 설치 경로가 같을 때만 다음 명령을 사용합니다.

```bash
python3 ~/tarot21.zip --prepare
cd ~/tarot21/infrastructure/terraform
umask 077
terraform version
```

준비 단계는 새 폴더를 만들며 기존 폴더가 있으면 멈춥니다. 그 안의 terraform.tfvars.json에서 기본값을 유지합니다. **tls.auto.tfvars.json** 파일을 아래 구조로 추가합니다. 아래 값은 예시이며 해당 계정의 실제 값으로 교체합니다.

```json
{
  "origin_tls": {
    "zone_id": "ZTEST123",
    "hostname": "tarot-api.example.org",
    "secret_arn": "arn:aws:secretsmanager:us-east-1:123456789012:secret:tarot-tls-Ab1234"
  }
}
```

예산 알림을 원하면 같은 파일에 허가된 `alarm_email`과 `monthly_budget_usd`를 추가하고 SNS 구독을 확인합니다. 예산 알림으로 소비가 자동 중단되지는 않습니다. 조직의 암호화·버전 관리가 적용된 비공개 상태 저장소를 먼저 설정합니다. Terraform 상태와 계획에는 민감한 오리진 검증 값이 포함됩니다. 채팅에 붙여넣지 않습니다.

```bash
terraform init
terraform validate
terraform plan -out=review.tfplan
terraform show review.tfplan
```

계획에 본인 전용 ${TAROT_AWS_USER}-tarot 자원만 있는지 확인합니다. 기존 자원 변경·삭제·교체가 있거나 비용 및 권한이 확인되지 않으면 적용하지 않습니다.

### 2. 승인한 유료 자원 생성과 첫 배포

```bash
terraform apply review.tfplan
terraform output bootstrap_until
terraform output gemini_secret_arn
```

AWS 콘솔에서 출력에 해당하는 전용 비밀에 GEMINI_API_KEY 값을 등록하고, EC2 SSM Online과 CloudFront 배포가 끝날 때까지 기다립니다. 본인의 Secret 원문은 공유하지 않습니다. 이 ZIP의 최초 게시 기능은 전용 SDK 모드, 미변경 Lambda 코드, 전용 SG 두 개와 비공개 버킷만 허용합니다. 19판 EC2에는 설치되지 않습니다.

```bash
python3 ~/tarot21.zip --publish
```

SSM을 통해 전용 EC2에 앱 설치, 데이터베이스 마이그레이션과 전용 사용자 생성, 상태 검사를 수행합니다. S3에 이미 다른 내용이 있으면 덮어쓰지 않습니다. 해시가 같은 파일은 재사용합니다. CloudFront의 첫 화면과 두 진입 경로가 일치하면 TAROT21_ONLINE과 주소가 표시됩니다. 운영 업데이트는 소스의 배포 스크립트를 사용합니다.

### 3. 검증

```bash
python3 ~/tarot21.zip --verify
```

전용 자원 설정, HTTPS, 카드 3장과 DB 상태를 확인합니다. 실제 모델과 DB 쓰기까지 시험하려면 비용과 테스트 데이터 저장을 승인받은 후 다음 명령을 사용합니다.

```bash
python3 ~/tarot21.zip --test-ai
```

LIVE를 입력한 경우 전용 RDS에 예제 리딩을 만들고 각 모델에 한 번씩 요청합니다. HTTP 202와 같은 요청 ID, 10초 간격 조회, completed, 한국어 응답을 검사합니다. 한 모델에서 실패하면 그 자리에서 종료합니다. 실제 완료는 각 모델에 LIVE_OK가 표시된 경우입니다.

### 제한 시간 갱신

초기 DB 권한은 Terraform의 최초 생성 시각을 기준으로 4시간 동안만 유지됩니다. 이후 일반 앱 갱신은 PowerShell의 `deploy-backend.ps1 -AppOnly`를 사용합니다. 초기화가 중단됐거나 스키마를 변경해야 한다면 승인된 관리자가 `terraform plan -replace=terraform_data.bootstrap -out=renew.tfplan`을 검토하고 시각 정보와 해당 IAM 조건만 바뀌는지 확인합니다. 범위가 맞을 때만 `terraform apply renew.tfplan`으로 새 4시간을 부여합니다. 기존 인스턴스·RDS·버킷을 교체하지 않습니다.

### 실패 시

SSM에서 실패했다면 명령 실행 상태를 확인합니다. 새 환경의 첫 배포가 실패해도 원래 19판은 유지됩니다. Terraform 적용 중 거부되면 일부 자원이 먼저 생성됐을 수 있습니다. 상태 파일과 생성 목록, 청구 내역을 관리자와 확인합니다. 공용 자원을 대상으로 삭제나 재설정을 실행하지 않습니다.
