FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
# 공유 결과(SQLite)는 /app/data에 저장된다. 권한을 준 뒤에 VOLUME을 선언해야 적용된다.
RUN useradd --create-home appuser && mkdir -p /app/data && chown -R appuser /app/data
VOLUME ["/app/data"]
USER appuser
EXPOSE 8000
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000"]
