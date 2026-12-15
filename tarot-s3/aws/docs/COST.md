# 비용 산정 예시

버지니아 북부에서 월 730시간을 가동한다고 가정한 예산입니다. 아래 숫자는 비교용 단가로 계산한 금액입니다. 실습 계정의 크레딧, 약정, 실제 견적이나 청구서는 조회하지 않았습니다. 운영 전 [AWS 요금 계산기](https://calculator.aws/)에서 변경된 단가를 확인하세요.

| 월 항목 | 예시 설정 · NAT 인스턴스 | 기본 변수 · NAT Gateway |
|---|---:|---:|
| API EC2 Linux 온디맨드 | t3.micro × $0.0104/h = $7.59 | t4g.micro × $0.0084/h = $6.13 |
| API EBS gp3 16GB | $1.28 | $1.28 |
| 단일 AZ MySQL db.t4g.micro | $0.016/h × 730 = $11.68 | $11.68 |
| RDS gp3 20GB | $2.30 | $2.30 |
| NAT 1대 | t3.nano $3.80 + 8GB $0.64 | $0.045/h × 730 = $32.85 |
| 공인 IPv4 2개 | 2 × $0.005/h × 730 = $7.30 | $7.30 |
| Secrets Manager 5개 | 5 × $0.40 = $2.00 | $2.00 |
| **위 항목 합계** | **$36.59** | **$63.54** |

비밀 5개는 RDS 관리자, 앱, 워커, Gemini 키, 인증서입니다. 기존 인증서를 함께 쓰면 실제 신규 비용은 다를 수 있습니다. 두 구성은 EC2 종류도 다릅니다. `terraform.tfvars.example` 파일을 그대로 복사하면 NAT 인스턴스 설정이며 운영용 TLS 값을 추가해야 합니다.

CloudShell 21판은 기본 API 인스턴스 t4g.micro와 NAT 인스턴스를 조합합니다. 표의 단가로 월 약 $35.13입니다. 학과의 기존 m5.large 및 공용 자원과는 별도입니다. 새 인프라와 실제 AI 호출은 아직 실행하지 않았습니다.

## 사용량에 따라 더해지는 비용

- NAT Gateway 처리량을 GB당 $0.045로 가정하면 10GB당 $0.45가 추가됩니다. 인터넷 송신, AZ 간 통신과 공인 DNS 비용은 별도입니다.
- 모델별 입력·출력 토큰 수를 각각 100만으로 나누고 각 단가를 곱해 더합니다. 예를 들어 월 1,000회 × 입력 1,500·출력 400 토큰이면 입력 150만·출력 40만 토큰입니다. 두 모델 사용 비율로 나눠 적용하세요. Google API 비용은 별도입니다.
- Lambda 요청 및 실행 시간, S3 저장·요청, CloudFront 전송·함수, 로그·경보·메트릭, Secrets Manager 호출, 스냅샷, DNS·인증서, 세금, CPU 크레딧은 합계에서 제외했습니다. 실제 총액은 달라집니다.

## 절감 순서

1. 로컬 Mock AI로 기능 검증을 마친 뒤 실습 기간에만 인프라를 사용합니다. 실습 크레딧을 무료로 가정하지 않습니다.
2. NAT 인스턴스는 패치·가용성·장애 대응을 직접 맡습니다. 가용성이 중요하면 관리형 NAT를 검토합니다. EC2만 중지해도 NAT Gateway, EBS, IPv4, 스냅샷 비용이 남을 수 있습니다.
3. 동시성과 IP별 호출 한도, 로그 보관 기간을 제한합니다. `alarm_email`과 양수 예산을 함께 지정하면 실제 80%, 예측 100% 알림을 구성합니다. 예산은 지출을 자동 차단하지 않습니다.

[EC2](https://aws.amazon.com/ec2/pricing/on-demand/) · [RDS MySQL](https://aws.amazon.com/rds/mysql/pricing/) · [EBS](https://aws.amazon.com/ebs/pricing/) · [VPC와 IPv4](https://aws.amazon.com/vpc/pricing/) · [Secrets Manager](https://aws.amazon.com/secrets-manager/pricing/) · [Bedrock](https://aws.amazon.com/bedrock/pricing/) · [Gemini](https://ai.google.dev/gemini-api/docs/pricing)
