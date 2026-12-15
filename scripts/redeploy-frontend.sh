#!/usr/bin/env bash
# EC2 공개 IP가 바뀐 뒤 프런트엔드를 새 주소로 다시 빌드해 S3에 올린다.
#
#   scripts/redeploy-frontend.sh <bucket> [--host <주소>] [--port 8000] [--dry-run | --verify-only]
#
# - <bucket>   프런트엔드를 올릴 S3 버킷(us-east-1, 정적 웹사이트로 설정됨)
# - --host     브라우저가 접근할 EC2 주소. 없으면 이 인스턴스의 현재 공개 IP를 메타데이터에서 읽는다
# - --port     EC2 API 서버 포트(기본 8000)
# - --dry-run  AWS를 바꾸지 않는다. 빌드는 하고, S3는 변경 예정 목록만 보여 준다
# - --verify-only  빌드와 업로드 없이 이미 배포된 사이트만 검증한다(5단계만 실행)
#
# 하는 일: (1) 주소 결정과 형식 확인 (2) API 서버 상태 확인 (3) 새 주소로 빌드 (dist/error.html = dist/index.html)
#         (4) S3 동기화와 웹사이트 설정 (5) 배포 결과 검증
# 바꾸지 않는 것: EC2 서비스 설정(/etc/arcana-api.env)은 IP와 무관하므로 건드리지 않는다.
set -euo pipefail

BUCKET=""
HOST=""
PORT="8000"
DRY_RUN=0
VERIFY_ONLY=0
REGION="us-east-1"

die() { echo "오류: $*" >&2; exit 1; }
step() { echo; echo "== $*"; }

while [ $# -gt 0 ]; do
  case "$1" in
    --host) [ $# -ge 2 ] || die "--host 값이 없습니다"; HOST="$2"; shift 2 ;;
    --port) [ $# -ge 2 ] || die "--port 값이 없습니다"; PORT="$2"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    --verify-only) VERIFY_ONLY=1; shift ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    -*) die "알 수 없는 옵션: $1" ;;
    *) [ -z "$BUCKET" ] || die "버킷은 하나만 지정합니다"; BUCKET="$1"; shift ;;
  esac
done

[ "$DRY_RUN" = "0" ] || [ "$VERIFY_ONLY" = "0" ] || die "--dry-run과 --verify-only는 함께 쓸 수 없습니다"
[ -n "$BUCKET" ] || die "버킷 이름이 필요합니다. 예: scripts/redeploy-frontend.sh my-bucket"
[[ "$BUCKET" =~ ^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$ ]] || die "버킷 이름 형식이 올바르지 않습니다"
[[ "$PORT" =~ ^[0-9]{1,5}$ ]] && [ "$PORT" -ge 1 ] && [ "$PORT" -le 65535 ] || die "포트가 올바르지 않습니다"

cd "$(dirname "$0")/.."
command -v aws >/dev/null || die "aws CLI가 없습니다"
command -v npm >/dev/null || die "npm이 없습니다"

# (1) 주소 결정
step "1. EC2 주소 결정"
if [ -z "$HOST" ]; then
  TOKEN=$(curl -s -m 3 -X PUT http://169.254.169.254/latest/api/token -H "X-aws-ec2-metadata-token-ttl-seconds: 60" || true)
  [ -n "$TOKEN" ] || die "공개 IP를 읽지 못했습니다(EC2에서 실행 중이 아닐 수 있음). --host로 주소를 지정하세요"
  HOST=$(curl -s -m 3 -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/latest/meta-data/public-ipv4 || true)
  [ -n "$HOST" ] || die "이 인스턴스에 공개 IP가 없습니다. --host로 주소를 지정하세요"
  echo "메타데이터의 현재 공개 IP: $HOST"
fi
# 스킴, 경로, 포트가 섞이지 않게 호스트 이름이나 IPv4만 허용한다
[[ "$HOST" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$ ]] || die "주소 형식이 올바르지 않습니다(스킴, 포트, 경로 없이 IP나 호스트 이름만): $HOST"
API="http://$HOST:$PORT"
SITE="http://$BUCKET.s3-website-$REGION.amazonaws.com"
echo "API 주소: $API"
echo "사이트 주소: $SITE"

if [ "$VERIFY_ONLY" = "0" ]; then
  # (2) API 서버 확인: 새 주소로 실제 접근되고, 사이트 출처를 허용하는지 본다
  step "2. API 서버 확인"
  HEALTH=$(curl -s -m 8 -o /dev/null -w "%{http_code}" "$API/health" || true)
  [ "$HEALTH" = "200" ] || die "$API/health 가 200이 아닙니다($HEALTH). 서비스 상태(systemctl status arcana-api)와 보안 그룹의 $PORT 포트를 확인하세요"
  echo "health: 200"
  PREFLIGHT=$(curl -s -m 8 -i -X OPTIONS "$API/report" -H "Origin: $SITE" -H "Access-Control-Request-Method: POST" -H "Access-Control-Request-Headers: content-type" || true)
  echo "$PREFLIGHT" | tr -d '\r' | grep -qi "^access-control-allow-origin: $SITE\$" \
    || die "API가 사이트 출처($SITE)를 허용하지 않습니다. /etc/arcana-api.env 의 ALLOWED_ORIGINS를 확인하세요"
  echo "CORS: 사이트 출처 허용됨"

  # (3) 빌드. VITE_API_BASE_URL은 명령줄 환경 변수라 .env 파일보다 우선한다
  step "3. 새 주소로 프런트엔드 빌드"
  [ -d node_modules ] || npm ci
  rm -rf dist
  VITE_API_BASE_URL="$API" npm run -s build:s3
  [ -f dist/index.html ] && [ -f dist/error.html ] || die "dist/index.html 또는 dist/error.html이 없습니다"
  cmp -s dist/index.html dist/error.html || die "error.html이 index.html의 복사본이 아닙니다"
  grep -rqF "$API" dist/assets || die "빌드 결과에 $API 가 들어 있지 않습니다"
  if grep -rhoE "http://[0-9]{1,3}(\.[0-9]{1,3}){3}:[0-9]+" dist/assets | grep -vxF "$API" | grep -q .; then
    die "빌드 결과에 다른 IP 주소가 남아 있습니다"
  fi
  echo "빌드 완료: API 주소 $API 가 들어 있고 error.html은 index.html의 복사본입니다"

  # (4) S3
  step "4. S3 반영 ($BUCKET)"
  if [ "$DRY_RUN" = "1" ]; then
    echo "[dry-run] 변경 예정 목록(실제로는 아무것도 바뀌지 않습니다):"
    aws s3 sync dist "s3://$BUCKET" --delete --cache-control "no-cache" --dryrun
    echo "[dry-run] 오류 문서 설정(index.html / error.html)은 건너뜁니다"
    echo; echo "dry-run 끝. 실제로 올리려면 --dry-run 없이 다시 실행하세요."
    exit 0
  fi
  aws s3 sync dist "s3://$BUCKET" --delete --cache-control "no-cache"
  aws s3 website "s3://$BUCKET" --index-document index.html --error-document error.html

fi

# (5) 검증
step "5. 배포 검증"
FAIL=0
# 배포 직후에는 S3 웹사이트 엔드포인트가 잠시 이전 응답을 줄 수 있어서 항목마다 최대 5번(2초 간격) 다시 확인한다.
retry() { # 명령... : 성공할 때까지 반복
  local i
  for i in 1 2 3 4 5; do
    if "$@"; then return 0; fi
    sleep 2
  done
  return 1
}
status_is() { [ "$(curl -s -m 15 -o /dev/null -w "%{http_code}" "$2" || true)" = "$1" ]; }
shows_app() { curl -s -m 15 "$1" | grep -q '<div id="root"'; }
check() { # 설명, 기대 상태, URL
  if retry status_is "$2" "$3"; then echo "OK   $1 -> $2"; else echo "FAIL $1 -> $(curl -s -m 15 -o /dev/null -w "%{http_code}" "$3" || true) (기대 $2)"; FAIL=1; fi
}
check "사이트 /" 200 "$SITE/"
for p in archetype mission report fortune; do
  # 하위 주소는 S3가 error.html(앱 화면)을 404 상태로 내려준다. 본문에 앱 루트가 있어야 정상이다.
  if retry shows_app "$SITE/$p"; then echo "OK   사이트 /$p -> 앱 화면"; else echo "FAIL 사이트 /$p -> 앱 화면이 아님"; FAIL=1; fi
done
LIVE=$(curl -s -m 15 "$SITE/" | grep -o '/assets/index-[^"]*\.js' | head -1 || true)
if [ -n "$LIVE" ] && curl -s -m 15 "$SITE$LIVE" | grep -qF "$API"; then echo "OK   배포된 JS가 $API 를 가리킴"; else echo "FAIL 배포된 JS가 $API 를 가리키지 않음"; FAIL=1; fi
# 카드 이미지가 올라가 있는지(22장). 배포본에 들어 있는 이미지 경로 표를 기준으로 각각 JPEG로 내려오는지 본다.
if [ -n "$LIVE" ]; then
  IMGS=$(curl -s -m 15 "$SITE$LIVE" | grep -oE "[0-9]{2}_[A-Za-z_]+\.jpg" | sort -u || true)
  COUNT=$(echo "$IMGS" | grep -c . || true)
  if [ "$COUNT" -gt 0 ]; then
    BAD=0
    for f in $IMGS; do
      ct=$(curl -s -m 20 -o /dev/null -w "%{http_code} %{content_type}" "$SITE/tarot/00_Major/$f" || true)
      [ "$ct" = "200 image/jpeg" ] || { echo "FAIL 카드 이미지 $f -> $ct"; BAD=1; }
    done
    if [ "$BAD" = "0" ]; then echo "OK   카드 이미지 ${COUNT}장 -> 모두 200 image/jpeg"; else FAIL=1; fi
  fi
fi
[ "$FAIL" = "0" ] || die "검증에 실패한 항목이 있습니다"

echo
echo "완료: $SITE"
echo "AI 리포트(/report)는 브라우저에서 한 번 직접 써서 확인하세요."
