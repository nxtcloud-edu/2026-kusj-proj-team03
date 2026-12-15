# TAROT.GG · 공개 웹사이트

퀴즈 10문제, 6단계 티어, 네 점술가와의 대화, 카드가 펼쳐진 뒤 한 장 선택, 기본 해석과 퀘스트를 제공합니다. 클래식 모드에서는 한 장 또는 세 장을 뽑을 수 있습니다. 결과 링크는 주소의 해시에 주제·점수·카드 번호·방향만 담습니다. 브라우저가 계산한 점수는 공식 순위에 사용하지 마세요.

[React 소스](../frontend/website/)와 [그림 84개](../frontend/public/)를 저장소에서 직접 읽습니다. 별도의 소스 ZIP, DB 또는 AI 키가 필요 없습니다. 전체판과 공개판은 npm 의존성을 공유합니다.

## 실행과 검증

Node.js 22.13 이상과 Python 3.10 이상을 준비하세요. 저장소 루트에서 실행합니다.

```bash
cd aws/frontend
npm ci
npm run build:website
npm test
cd ../public
python package_site.py
node work/t26/verify.cjs
python work/t26/deploy_test.py
python -m http.server 8026 --bind 127.0.0.1 --directory work/t26/preview
```

[미리보기](http://127.0.0.1:8026/)에서 퀴즈와 카드 해석을 확인하세요. 공개판은 HTML 안에 JS와 CSS를 포함하며 CSP로 원격 API 요청을 차단합니다. 위의 로컬 검증은 AWS에 요청하지 않습니다.

## S3 게시

[CloudShell 게시 절차](work/t26/README.md)를 참고하세요. 게시 대상은 버지니아 북부의 기존 실습 버킷입니다. 공개 이미지 84개가 이미 `tarot-gg/releases/0f160b9d413317ccedcf06f6/` 경로에 있어야 합니다. 게시 프로그램은 각 파일의 SHA-256이 일치할 때 HTML 한 개를 추가합니다. 기존 객체를 덮어쓰지 않습니다. 브라우저에서 서버에 연결하는 전체판의 `dist`나 소스 ZIP은 업로드하지 마세요.

S3 웹사이트의 HTTP 주소는 전송 중 무결성을 보장하지 않습니다. 로그인, 결제, 개인 질문을 받지 마세요.
