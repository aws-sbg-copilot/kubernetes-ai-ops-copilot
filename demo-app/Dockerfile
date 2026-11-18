FROM python:3.12-slim

WORKDIR /app
ENV PYTHONUNBUFFERED=1

# 1) 의존성 먼저 (캐시용)
COPY requirements.txt constraints.txt ./
RUN pip install --no-cache-dir -r requirements.txt -c constraints.txt

# 2) 코드 복사
COPY cellverse/ ./cellverse/
COPY web/ ./web/

# 3) non-root
RUN useradd --create-home --uid 10001 appuser
USER appuser

EXPOSE 8000 8080
# 기본은 게임 서버. 정적 서버는 run할 때 명령을 덮어써서 실행
CMD ["python", "-m", "uvicorn", "cellverse.server:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1", "--ws-max-size", "1024", "--ws-max-queue", "8"]
