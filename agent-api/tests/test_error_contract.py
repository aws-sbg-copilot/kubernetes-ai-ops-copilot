"""Synthetic HTTP checks for custom, framework and unexpected failures."""
import asyncio
from uuid import UUID

import pytest
from fastapi import Depends, HTTPException
from fastapi.testclient import TestClient

from app.agent.schemas import AnalysisResult, Evidence, ToolCall
from app.core.config import Settings
from app.core.exception.exceptions import (
    CopilotError, ForbiddenNamespaceError, InternalError, LLMUnavailableError,
    MCPUnavailableError, MethodNotAllowedError, RequestTimeoutError,
    RequestValidationError, RouteNotFoundError, UnsupportedMediaTypeError,
)
from app.main import create_app

EVIDENCE = Evidence(tool="get_pod", resource="Pod/demo/synthetic", field="restartCount", value=3)


def make_app(agent=None):
    settings = Settings(llm_model="synthetic", target_namespace="demo",
                        openai_api_key=None, agent_request_timeout_seconds=0.01, _env_file=None)
    return create_app(settings_loader=lambda: settings,
                      orchestrator_factory=(lambda _: agent) if agent else None)


def assert_error(response, status, code):
    assert response.status_code == status
    body = response.json()
    assert set(body) == {"trace_id", "status", "answer", "evidence", "tool_calls", "error"}
    assert body["status"] == "error"
    assert UUID(body["trace_id"]).version == 4
    assert body["trace_id"] == response.headers["x-trace-id"]
    assert body["answer"].strip()
    assert body["error"]["code"] == code
    assert body["error"]["message"].strip()
    assert "synthetic-secret" not in response.text
    return body


@pytest.mark.parametrize(("error", "status", "code"), [
    (ForbiddenNamespaceError(requested_namespace="other", allowed_namespace="demo"), 403, "FORBIDDEN_NAMESPACE"),
    (RouteNotFoundError(path="/synthetic-secret"), 404, "NOT_FOUND"),
    (MethodNotAllowedError(method="GET", path="/test", allowed_methods=("POST",)), 405, "METHOD_NOT_ALLOWED"),
    (UnsupportedMediaTypeError(content_types=("text/plain",)), 415, "UNSUPPORTED_MEDIA_TYPE"),
    (RequestValidationError(field="question", reason="missing"), 422, "VALIDATION_ERROR"),
    (InternalError(operation="analyze"), 500, "INTERNAL_ERROR"),
    (LLMUnavailableError(model="synthetic", reason="timeout"), 502, "LLM_UNAVAILABLE"),
    (MCPUnavailableError(operation="list_tools", reason="connection"), 503, "MCP_UNAVAILABLE"),
    (RequestTimeoutError(timeout_seconds=60), 504, "REQUEST_TIMEOUT"),
    (CopilotError(), 500, "INTERNAL_ERROR"),
])
def test_custom_errors(error, status, code, caplog):
    app = make_app()

    @app.get("/fail")
    async def fail():
        raise error from RuntimeError("synthetic-secret")

    with TestClient(app) as client:
        response = client.get("/fail")
    body = assert_error(response, status, code)
    assert body["evidence"] == body["tool_calls"] == []
    if status == 405:
        assert response.headers["allow"] == "POST"
    assert body["trace_id"] in caplog.text
    assert code in caplog.text
    assert "synthetic-secret" not in caplog.text


@pytest.mark.parametrize(("method", "path", "kwargs", "status", "code"), [
    ("GET", "/missing", {}, 404, "NOT_FOUND"),
    ("GET", "/api/chat", {}, 405, "METHOD_NOT_ALLOWED"),
    ("POST", "/api/config", {}, 405, "METHOD_NOT_ALLOWED"),
    ("POST", "/api/chat", {"json": {"question": "?", "namespace": "other"}}, 403, "FORBIDDEN_NAMESPACE"),
    ("POST", "/api/chat", {"json": {}}, 422, "VALIDATION_ERROR"),
    ("POST", "/api/chat", {"content": '{"question":"synthetic-secret",', "headers": {"Content-Type": "application/json"}}, 422, "VALIDATION_ERROR"),
    ("POST", "/api/chat", {"json": {"question": {"secret": "synthetic-secret"}, "namespace": "demo"}}, 422, "VALIDATION_ERROR"),
])
def test_framework_and_namespace_errors(method, path, kwargs, status, code):
    with TestClient(make_app()) as client:
        response = client.request(method, path, **kwargs)
    body = assert_error(response, status, code)
    assert body["evidence"] == body["tool_calls"] == []
    if status == 405:
        assert response.headers["allow"]


@pytest.mark.parametrize("headers", [
    {}, {"Content-Type": ""}, {"Content-Type": "text/plain"},
    {"Content-Type": "application/problem+json"},
    [("Content-Type", "application/json"), ("Content-Type", "text/plain")],
])
def test_media_type_rejected_before_json_parsing(headers):
    with TestClient(make_app()) as client:
        response = client.post("/api/chat", content="synthetic-secret{", headers=headers)
    body = assert_error(response, 415, "UNSUPPORTED_MEDIA_TYPE")
    assert body["answer"] == "JSON 형식의 요청만 지원합니다."
    assert body["error"]["message"] == "Content-Type은 application/json이어야 합니다."


class ObservingAgent:
    def __init__(self, failure):
        self.failure = failure
        self.cancelled = False

    async def analyze(self, *, question, progress, **kwargs):
        if question == "empty":
            raise MCPUnavailableError(operation="list_tools", reason="connection")
        progress.evidence.append(EVIDENCE)
        progress.tool_calls.extend([
            ToolCall(tool="get_pod", status="success"),
            ToolCall(tool="get_pod", status="error"),
        ])
        if self.failure == "deadline":
            try:
                await asyncio.sleep(10)
            finally:
                self.cancelled = True
        if self.failure == "result":
            return AnalysisResult(status="error", answer="synthetic-secret")
        raise self.failure


@pytest.mark.parametrize(("failure", "status", "code"), [
    (LLMUnavailableError(model="synthetic", reason="connection"), 502, "LLM_UNAVAILABLE"),
    (MCPUnavailableError(operation="call_tool", reason="connection"), 503, "MCP_UNAVAILABLE"),
    (RuntimeError("synthetic-secret"), 500, "INTERNAL_ERROR"),
    (TimeoutError("synthetic-secret"), 500, "INTERNAL_ERROR"),
    ("deadline", 504, "REQUEST_TIMEOUT"),
    ("result", 500, "INTERNAL_ERROR"),
])
def test_failures_preserve_progress_and_isolate_requests(failure, status, code, caplog):
    agent = ObservingAgent(failure)
    with TestClient(make_app(agent)) as client:
        response = client.post("/api/chat", json={"question": "observe", "namespace": "demo"})
        body = assert_error(response, status, code)
        assert body["evidence"] == [EVIDENCE.model_dump()]
        assert body["tool_calls"] == [
            {"tool": "get_pod", "status": "success"}, {"tool": "get_pod", "status": "error"},
        ]
        empty = assert_error(client.post("/api/chat", json={"question": "empty", "namespace": "demo"}),
                             503, "MCP_UNAVAILABLE")
        assert empty["evidence"] == empty["tool_calls"] == []
        assert empty["trace_id"] != body["trace_id"]
    if failure == "deadline":
        assert agent.cancelled
    assert "synthetic-secret" not in caplog.text


def test_dependency_and_http_failures_are_safe(caplog):
    app = make_app()

    def broken():
        raise RuntimeError("synthetic-secret")

    @app.get("/dependency")
    async def dependency(value=Depends(broken)):
        return {}

    @app.get("/http")
    async def http():
        raise HTTPException(502, "synthetic-secret", headers={"X-Debug": "synthetic-secret"})

    with TestClient(app) as client:
        assert_error(client.get("/dependency"), 500, "INTERNAL_ERROR")
        response = client.get("/http")
        assert_error(response, 502, "LLM_UNAVAILABLE")
        assert "x-debug" not in response.headers
        # The default runtime reports a missing LLM key without contacting MCP.
        assert_error(client.post("/api/chat", json={"question": "?", "namespace": "demo"}),
                     502, "LLM_UNAVAILABLE")
    assert "synthetic-secret" not in caplog.text


def test_openapi_documents_error_envelope():
    with TestClient(make_app()) as client:
        schema = client.get("/openapi.json").json()
    responses = schema["paths"]["/api/chat"]["post"]["responses"]
    for status in (403, 404, 405, 415, 422, 429, 500, 502, 503, 504):
        assert responses[str(status)]["content"]["application/json"]["schema"] == {
            "$ref": "#/components/schemas/ErrorResponse",
        }
