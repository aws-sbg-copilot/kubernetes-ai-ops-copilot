FROM python:3.12-slim

# uv 실행파일만 공식 이미지에서 가져옴
COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv

WORKDIR /app
ENV PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    PATH="/app/.venv/bin:$PATH"

# 1) 의존성만 먼저 설치 (캐시용)
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev --no-install-project

# 2) 코드 복사 후 프로젝트 설치
COPY README.md ./
COPY src/ ./src/
RUN uv sync --locked --no-dev

# 3) root 아닌 유저로 실행
RUN useradd --create-home --uid 10001 appuser
USER appuser

EXPOSE 8001
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8001"]