FROM python:3.12-slim
WORKDIR /app
COPY pyproject.toml ./
COPY mcp_service/ ./mcp_service/
RUN pip install --no-cache-dir . && useradd --create-home --uid 10001 appuser
USER appuser
EXPOSE 8000
ENV K8S_CONFIG_MODE=incluster PYTHONUNBUFFERED=1
CMD ["python", "-m", "uvicorn", "mcp_service.server:app", "--host", "0.0.0.0", "--port", "8000"]
