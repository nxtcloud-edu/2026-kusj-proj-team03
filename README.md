# TAROT.GG

넌센스 퀴즈 배치고사로 티어를 받고, 티어에 맞는 말투로 타로 해석을 듣는 웹 서비스.
78장 라이더-웨이트 덱.

## 화면
| 주소 | 내용 |
|---|---|
| `/` | TAROT.GG 소개 페이지. 버튼으로 서비스(`/play`)로 이동 |
| `/play` | 본 서비스: 배치고사 → 티어 → 주제 → 카드 선택 → 해석 |
| `/r/{id}` | 결과 공유 페이지 |
| `/classic` | 퀴즈 없이 78장에서 원카드/쓰리카드를 뽑는 화면 |

## 실행
```powershell
cd tarot
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
uvicorn app:app --reload
```
http://127.0.0.1:8000

## AI 해석 (선택, Gemini)
`tarot/.env` 파일에 `GEMINI_API_KEY=발급받은키` 한 줄을 적으면 됩니다(`.env`는 git과 Docker 이미지에서 제외됩니다).
README 같은 문서에는 키를 적지 마세요. 터미널에서 임시로 쓰려면 아래처럼 설정할 수도 있습니다.
```powershell
$env:GEMINI_API_KEY = "..."
# 선택: $env:GEMINI_MODEL = "gemini-3.1-flash-lite"  (기본값)
```
키가 없거나 호출이 실패하면 카드 키워드로 만든 기본 해석을 씁니다.
LLM 호출은 IP당 시간당 30회로 제한하며, 초과하면 기본 해석으로 대체합니다.

## 구조
- `app.py` API와 페이지 라우팅. 정답·채점·티어·카드 추첨은 서버가 처리합니다.
- `quiz.py` 문제와 티어. `reading.py` 해석 생성. `llm.py` Gemini 호출.
- `store.py` 세션(메모리, 1시간)과 공유 결과(SQLite `data/shares.db`).
- `cards.py` 78장 데이터와 카드 이미지 찾기. 이미지는 `static/cards/{00_Major,01_Wands,02_Cups,03_Swords,04_Pentacles}/`에 있고 `/cards/{번호}`로 제공됩니다.
- `static/tarot-gg.css` 공통 스타일, `static/common.js` 공통 그림 함수, `static/tarot-gg.js` 소개 페이지, `static/play.js` 서비스.

## 배포(Docker)
```powershell
docker build -t tarot-gg .
docker run -p 8000:8000 -e GEMINI_API_KEY=... -v tarot-data:/app/data tarot-gg
```

## 알아둘 점
- 세션은 메모리에 있어서 서버를 여러 대 띄우거나 재시작하면 진행 중인 퀴즈가 사라집니다.
- 공유 링크는 SQLite에 저장되므로 `data/`를 유지하면 재시작 후에도 열립니다.
- 오락과 자기 성찰용 콘텐츠이며 지능검사나 예언이 아닙니다.
