# IAM 정책 예시

기본 Nova Lite 모델의 정책 예시입니다. 실제 모델 또는 추론 프로필에 맞춘 권한은 Terraform iam.tf를 기준으로 합니다.
`REGION`, `ACCOUNT_ID`, `XXXXXXXX`는 `terraform output` 값으로 바꿉니다.

| 역할 | 신뢰 정책 | 권한 정책 | AWS 관리형 정책 |
|---|---|---|---|
| EC2 (Express) | `ec2-trust-policy.json` | `ec2-app-policy.json` | `AmazonSSMManagedInstanceCore`, `CloudWatchAgentServerPolicy` |
| Gemini Lambda | `lambda-trust-policy.json` | `gemini-lambda-policy.json` | `AWSLambdaVPCAccessExecutionRole` |
| Nova Lambda | `lambda-trust-policy.json` | `nova-lambda-policy.json` | `AWSLambdaVPCAccessExecutionRole` |

최소 권한 원칙에 따라 정책을 나눴습니다.
- EC2는 두 AI Lambda를 호출하고(`InvokeFunction`, Function URL 모드면 `InvokeFunctionUrl`), DB·오리진 인증서 비밀과 릴리스를 읽습니다. 마이그레이션 시 관리자 비밀을 읽고 앱·워커 비밀을 초기화할 수 있습니다. AI 모델(Bedrock, Gemini Key)에는 접근하지 않습니다.
- Gemini Lambda는 DB 비밀과 Gemini Key 비밀만 읽습니다.
- Nova Lambda는 DB 비밀과 Amazon Nova 모델 호출 권한만 가집니다. 다른 회사 모델은 호출할 수 없습니다.
- 두 Lambda는 Function URL을 만들 때도 `AWS_IAM` 인증만 씁니다. 인증 없는 공개 호출(`NONE`)은 쓰지 않습니다.

21판의 EC2 예시에서 BOOTSTRAP_UNTIL_UTC는 실제 UTC 만료 시각으로 바꿉니다. Terraform은 초기 설정 권한을 4시간으로 제한합니다. 기본 SDK 방식에는 lambda:InvokeFunction을 사용하고 IAM 서명 URL 모드에서만 lambda:InvokeFunctionUrl 권한을 추가합니다.
