# TAROT.GG 검증 기록

2026년 12월 15일 한국 시간 기준입니다. 화면과 카드 연출이 반영된 실습용 19판과 이번에 빌드한 전용 배포용 21판을 구분합니다.

## 기존 실습 환경에서 확인한 범위

- 사용자 CloudShell 기록에서 16단계의 두 영구 테이블 생성, Express와 RDS TLS 연결, 17·19단계의 S3 정적 파일 89개 해시 대조 및 API 검사 성공을 확인했습니다. 19판 릴리스 ID는 6cece61a0a5160e0660d32f2입니다. 19판은 AI 요청이 차단된 구성입니다.
- 이번 작업 중 이 PC에서 SSM 터널의 http://127.0.0.1:3117/api/health 응답이 status=ok, db=ok였음을 재확인했습니다. 주소는 해당 터널을 유지하는 PC에서만 유효합니다.
- 두 기존 수업 Lambda의 Invoke DryRun 성공은 새 전용 Lambda의 실행 권한이나 모델 응답을 보장하지 않습니다. 이전 점검에서 기존 함수 URL 인증이 NONE이고 공개 허용 정책이 있었으며 공용 RDS는 공개 설정이었습니다. 기존 정책을 변경하거나 이 함수에 사용자 질문을 보내지 않았습니다.

## 21판 로컬 검증

| 검사 | 통과 | 확인한 내용 |
|---|---:|---|
| React · Vitest | 23 | 카드 펼침, 선택 잠금과 해제, 클래식, AI 화면과 폴링 등 |
| Express · Vitest | 62 | 격리 MySQL 8.4.9, 마이그레이션, 세션, 중복 요청, 실패 처리, SDK와 URL 서명 |
| Gemini · Node test | 13 | 입력, 파싱, 공통 결과, 요청 경합, 예외 정보 보호 |
| Nova · pytest | 13 | Converse 모의 응답, 결과 저장, 예외 정보 보호, 요청 경합 |
| 전체 흐름 | 14 | 실제 Express와 MySQL, 양쪽 Lambda 코드, 모의 추론, 로컬 SDK 수신기, 중복 전달, 재시도, 오프라인 장애 |
| Terraform 모의 계획 | 6 | 두 NAT 선택지, 전용 자원, IAM URL, 잘못된 설정, 운영 평문 원본 거부 |
| CloudShell 실행기 오프라인 검사 | 6 | 계정 불일치, 조회 전용, 보호 조건, 준비, 게시, 유료 시험 흐름을 가짜 응답으로 확인 |
| **합계** | **137** | 테스트 도구의 개별 사례와 전체 흐름 단계 수를 합산했습니다. AWS 실서버 시험 수가 아닙니다. |

TypeScript 컴파일, Vite 빌드, Terraform fmt·validate, 두 Lambda와 PyMySQL 레이어 압축 해제 및 잘못된 입력 400 응답 검사, CloudFront 경로 함수와 78개 카드·캐릭터 4개 실제 파일 검사, Express 오프라인 검사를 별도로 통과했습니다. 21판 화면 빌드는 원래 소개 페이지를 포함해 91개 파일입니다.

최초 통합 시험에서 클래식 질문이 즉시 만료되는 오류를 재현했습니다. Express와 두 워커의 MySQL 세션 시간대를 UTC로 통일하고 한 장·세 장과 이후 재요청을 재검증했습니다. SDK 테스트는 실제 라이브러리를 사용하되 테스트 전용 키와 127.0.0.1의 Lambda 대역을 사용합니다. 모델 추론은 Mock AI로 대체했습니다. 외부에 질문을 전송하지 않았습니다.

## 남은 확인

1. PC의 AWS CLI 인증 조회가 성공하지 않았고 웨일은 창 소유자 확인 오류로 자동 제어할 수 없었습니다. [CloudShell 조회](CLOUDSHELL.md)를 실행해 지정한 IAM 사용자와 리전, 현재 권한과 할당량을 확인해야 합니다.
2. 전용 AWS 자원 생성, Route 53과 HTTPS 인증서, 비공개 S3·RDS, Secrets Manager 등록, IAM 권한, CloudWatch 로그와 경보 수신, 실제 SSM 배포와 비용은 미확인입니다. 실습 계정의 납부 조건이나 크레딧은 가정하지 않았습니다.
3. Gemini와 Bedrock 실모델을 호출하지 않았습니다. 실습 계정의 Nova 모델 접근과 Gemini 키는 별도 실검증이 필요합니다. 기존 데이터의 새 DB 이관과 복구 시험도 실행하지 않았습니다.
4. Docker 실행 파일이 없어 Compose 기동은 미검증입니다. 같은 PC에서 MySQL 서버와 Node·Python 프로세스를 직접 실행해 통합 테스트를 수행했습니다. 외장 드라이브 원본과 GitHub는 변경하지 않았습니다.

## 재실행

[개발 환경 설정](../README.md) 후 PowerShell 7에서 `.\scripts\test-all.ps1`을 실행합니다. 실제 운영 DB를 테스트에 사용하지 않습니다. 외부 임시 DB를 쓸 경우 백엔드 테스트에는 로컬의 tarotapp_test와 tarotapp_migrate_test 전용 권한이 필요합니다. 전체 흐름 테스트는 기본적으로 임시 MySQL을 생성합니다. 기존 격리 서버를 재사용할 때만 환경변수 TAROT_E2E_MYSQL_PORT와 TAROT_E2E_MYSQL_PASSWORD로 127.0.0.1의 tester 계정과 tarotapp_e2e_test를 지정할 수 있습니다.
