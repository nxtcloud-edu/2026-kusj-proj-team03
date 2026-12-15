# TAROT.GG · S3 공개용

웨일에서 us-east-1 본인의 실습 계정의 AWS CloudShell을 연 뒤 tarot26.zip을 그대로 업로드합니다.
CloudShell에서 다음 세 환경 변수를 본인의 실습 값으로 지정합니다. 실제 값은 커밋하지 않습니다.

```bash
export TAROT_AWS_ACCOUNT_ID='본인의 12자리 AWS 계정 번호'
export TAROT_AWS_USER='본인의 IAM 사용자 이름'
export TAROT_WEBSITE_BUCKET="${TAROT_AWS_USER}-s3"
```

홈에서 python3 ~/tarot26.zip --apply 를 한 번 실행합니다.
권한과 설정이 확인되면 기존 공개 이미지 84개를 검증한 뒤 HTML 문서 하나를 게시합니다.
기존 첫 화면이 있으면 /tarot/ 를 사용합니다. 기존 객체는 덮어쓰지 않습니다.
홈페이지 기능이 꺼져 있고 설정 권한이 있는 경우 버킷의 정적 웹사이트 호스팅을 켭니다.
기존 라우팅, 버킷 정책, 퍼블릭 액세스 차단, ACL, DB, EC2, Lambda 설정은 변경하지 않습니다.

TAROT26_ONLINE 오른쪽의 HTTP 주소가 S3 웹사이트 주소입니다.
S3_REST_HTTPS 또는 REST_OK는 같은 정적 문서의 S3 HTTPS 객체 주소입니다. REST_OK만 표시되면 웹사이트 주소는 확인되지 않은 상태입니다.
재확인은 python3 ~/tarot26.zip --status 로 합니다. --check 는 인터넷 연결 없이 파일만 검사합니다.
STOP이 나오면 표시된 오류 코드만 확인합니다. 키나 IAM 인증 정보는 공유하지 않습니다.
S3 저장 및 조회, 다운로드에는 사용량에 따라 비용이 발생할 수 있습니다.

퀴즈와 기본 해석은 브라우저에서 동작합니다. 개인용 AI와 DB API를 호출하지 않습니다.
공유 링크의 # 뒤에는 주제, 퀴즈 점수, 카드와 방향이 들어갑니다. 개인 질문이나 로그인 정보는 입력하지 않습니다.
S3 정적 웹사이트는 HTTP로 열리므로 로그인이나 결제를 연결하지 마세요.
기존 이미지 경로 tarot-gg/releases/0f160b9d413317ccedcf06f6/ 는 유지합니다.
