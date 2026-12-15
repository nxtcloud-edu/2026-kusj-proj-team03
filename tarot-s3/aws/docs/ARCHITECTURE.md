# TAROT.GG 아키텍처

아래 그림은 배포 대상 설계입니다. 리소스의 현재 상태는 [검증 기록](VALIDATION.md)에 정리했습니다.

```mermaid
flowchart TB
    User["사용자 브라우저"] -->|HTTPS| CF["CloudFront"]
    CF -->|OAC| S3["비공개 S3 · React 정적 파일"]
    subgraph Network["VPC · 두 가용 영역"]
      subgraph Pub["퍼블릭 서브넷"]
        API["EC2 · Express"]
        NAT["NAT 출구"]
      end
      subgraph Priv["프라이빗 서브넷"]
        G["Gemini Lambda · Node.js"]
        N["Nova Lambda · Python"]
        DB[("RDS MySQL · tarotapp")]
      end
      API -->|세션과 결과| DB
      API -->|비동기 호출| G
      API -->|비동기 호출| N
      G -->|상태와 결과| DB
      N -->|상태와 결과| DB
      G --> NAT
      N --> NAT
    end
    CF -->|"HTTPS /api/*"| API
    NAT -->|HTTPS| Google["Google Gemini"]
    NAT -->|Converse| Nova["Amazon Bedrock Nova"]
```

## 요청과 데이터

1. CloudFront는 기본 화면에 `about.html`을 반환합니다. `/play`, `/classic`, `/r/{id}`는 React로 연결합니다. 정적 파일은 OAC로 읽고 API는 캐시하지 않습니다.
2. Express는 퀴즈 순서와 응답 시간을 서버에서 확인하고 카드 선택을 기록합니다. 클래식은 질문과 카드 배열을 별도 세션에 저장합니다. DB 쿼리에는 매개변수를 사용하며 중복 선택은 잠금으로 제어합니다.
3. 해석 요청을 받으면 생성 세션을 확인하고 요청 UUID를 발급합니다. `pending` 또는 `processing` 중 추가 요청은 409입니다. SDK 모드에서는 Lambda 비동기 호출이 접수된 후 202를 반환합니다. 선택 사항인 IAM Function URL 모드는 서명을 마친 뒤 전송을 시작하고 202를 반환하므로 AWS의 접수 보장 시점이 다릅니다.
4. 두 함수는 `readingId`, `requestId`를 검증하고 요청 ID가 일치하는 `pending` 행만 `processing`으로 바꿉니다. 변경된 행이 없으면 추론을 생략합니다. 성공과 실패도 같은 요청 ID와 진행 상태를 확인하고 기록합니다. Lambda의 기본 시간 제한은 30초입니다.
5. 브라우저는 10초 간격으로 상태를 조회하고 완료·실패 때 멈춥니다. 120초 이상 갱신되지 않은 실행은 상태 확인 또는 재요청 때 만료 처리합니다. 원본 카드와 기본 해석은 보존됩니다. 재해석은 최신 AI 응답만 보관합니다.

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> pending
    pending --> processing
    pending --> failed
    processing --> completed
    processing --> failed
    failed --> pending
    completed --> pending
```

## 접근 제어와 운영

- 브라우저 인증은 익명 세션 기반입니다. IAM은 서버·Lambda 간 권한에 적용합니다. 랭크 공유 ID는 공개 조회용입니다. 클래식 조회는 `X-Reading-Session`을 받습니다. 세션 수명은 기본 1시간이고 만료 레코드는 새 세션 생성 시 정리됩니다. 결과 행 자체는 별도 보존되므로 즉시 삭제를 보장하지 않습니다.
- CloudFront에서 API까지 TLS를 사용하려면 Route 53 DNS와 공개 인증기관의 체인이 필요합니다. EC2 인바운드는 CloudFront 원본용 주소 대역의 API 포트로 제한하며 Express도 전용 헤더를 검사합니다. 상태 확인 경로는 헤더 검사 예외입니다. 운영 CORS는 지정 HTTPS 출처만 허용합니다.
- MySQL은 외부에 공개하지 않습니다. 3306은 EC2와 두 Lambda의 보안 그룹에서만 접근합니다. 프라이빗 서브넷에는 NAT를 통한 송신 경로가 있습니다. Lambda에서 Secrets Manager와 Bedrock 공개 API에도 이 경로를 사용합니다. EC2 API와 두 Lambda의 보안 그룹은 외부 TCP 443 및 전용 RDS 보안 그룹으로 향하는 TCP 3306 송신만 허용합니다.
- `tarot_api`와 `tarot_worker` MySQL 계정은 DDL 권한이 없습니다. API는 리딩 및 세션을 갱신하고 워커는 결과 관련 열만 갱신합니다. RDS 관리자 자격증명은 마이그레이션·초기화 시에 사용합니다. CloudShell 배포에서는 초기화용 비밀 읽기·쓰기 권한에 최초 적용 시점부터 4시간의 만료 조건을 둡니다. 이 시간 동안은 앱과 초기화 작업이 같은 인스턴스 역할을 사용합니다. 일반적인 재배포로는 시간이 연장되지 않습니다.
- Gemini는 자체 API 키만 추가로 읽고 Nova는 선택한 모델의 `bedrock:InvokeModel` 권한으로 Converse를 호출합니다. SDK가 기본이고 URL 생성 시 `AWS_IAM`만 허용합니다. 공개 무서명 호출은 로컬 에뮬레이터 전용입니다.
- 시스템 로그와 지표는 CloudWatch에 모읍니다. API 5xx, Lambda 오류·제한·실패, EC2 상태, RDS CPU·여유 공간을 확인합니다. 이메일을 지정한 경우 SNS 구독 확인이 필요합니다.
- 실습 비용을 위해 EC2 한 대, 단일 AZ RDS, NAT 한 대를 가정합니다. 이 구성에는 인스턴스나 AZ 장애 시 중단 위험이 있습니다. 복구 시험 후 필요 시 다중 AZ 및 로드 밸런서 구성을 검토하세요.

[CloudFront 원본 인증서](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-https-cloudfront-to-custom-origin.html) · [Function URL 권한](https://docs.aws.amazon.com/lambda/latest/dg/urls-auth.html) · [VPC 연결 Lambda의 인터넷 접근](https://docs.aws.amazon.com/lambda/latest/dg/configuration-vpc-internet.html)
