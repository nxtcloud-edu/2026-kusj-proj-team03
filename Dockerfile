FROM python:3.12-slim

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .
# 공유 결과(SQLite)는 /app/data에 저장된다. 유지하려면 볼륨을 연결한다.
VOLUME ["/app/data"]
EXPOSE 8000

RUN useradd -m app && chown -R app /app
USER app
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000"]
