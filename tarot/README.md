# 검은 고양이 타로

78장 라이더-웨이트 덱, 원카드/쓰리카드, 검은 고양이 카드 뒷면.

## 실행
```powershell
cd tarot
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
uvicorn app:app --reload
```
http://127.0.0.1:8000 에서 확인합니다.

## AI 해석 (선택)
OpenAI 호환 API 키를 환경변수로 넣으면 "AI 해석 듣기" 버튼이 나타납니다.
```powershell
$env:LLM_API_KEY = "sk-..."
# 선택: $env:LLM_BASE_URL, $env:LLM_MODEL
```
