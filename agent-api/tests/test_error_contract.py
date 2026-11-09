"""Cross-cutting error contracts and request-local progress preservation."""
import asyncio
from uuid import UUID

import pytest
from fastapi import Depends, HTTPException
from fastapi.testclient import TestClient

from app.agent.schemas import AnalysisResult, Evidence, ToolCall
from app.core.config import Settings
from app.core.exceptions import LLMUnavailableError, MCPUnavailableError
from app.main import create_app


EVIDENCE = Evidence(
    tool="get_pod", resource="Pod/demo/synthetic",
    field="status.containerStatuses[backend].restartCount", value=3,
)


class ObservingAgent:
    def __init__(self, failure):
        self.failure = failure

    async def analyze(self, *, question, namespace, trace_id, progress):
        if question == "empty":
            raise MCPUnavailableError("synthetic-secret")
        # Synthetic verified observations, not an LLM-generated claim.
        progress.evidence.append(EVIDENCE)
        progress.tool_calls.append(ToolCall(tool="get_pod", status="success"))
        progress.tool_calls.append(ToolCall(tool="get_pod", status="error"))
        if self.failure == "timeout":
            await asyncio.sleep(10)
        elif self.failure == "result":
            return AnalysisResult(
                status="error", answer="synthetic-secret",
                evidence=progress.evidence, tool_calls=progress.tool_calls,
            )
        elif self.failure == "empty-result":
            return AnalysisResult(status="error", answer="synthetic-secret")
        else:
            raise self.failure("synthetic-secret")


def make_app(agent=None):
    settings = Settings(
        llm_model="synthetic", target_namespace="demo",
        agent_request_timeout_seconds=0.02, _env_file=None,
    )
    return create_app(
        settings_loader=lambda: settings,
        orchestrator_factory=(lambda _: agent) if agent else None,
    )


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


@pytest.mark.parametrize(("failure", "status", "code"), [
    (LLMUnavailableError, 502, "LLM_UNAVAILABLE"),
    (MCPUnavailableError, 503, "MCP_UNAVAILABLE"),
    (RuntimeError, 500, "INTERNAL_ERROR"),
    ("timeout", 504, "REQUEST_TIMEOUT"),
    ("result", 500, "INTERNAL_ERROR"),
    ("empty-result", 500, "INTERNAL_ERROR"),
])
def test_failure_retains_observed_progress_without_request_leakage(failure, status, code, caplog):
    with TestClient(make_app(ObservingAgent(failure))) as client:
        response = client.post("/api/chat", json={"question": "observe", "namespace": "demo"})
        body = assert_error(response, status, code)
        assert body["evidence"] == [EVIDENCE.model_dump()]
        assert body["tool_calls"] == [
            {"tool": "get_pod", "status": "success"},
            {"tool": "get_pod", "status": "error"},
        ]
        next_response = client.post("/api/chat", json={"question": "empty", "namespace": "demo"})
        next_body = assert_error(next_response, 503, "MCP_UNAVAILABLE")
        assert next_body["evidence"] == next_body["tool_calls"] == []
        assert next_body["trace_id"] != body["trace_id"]
    assert "synthetic-secret" not in caplog.text


@pytest.mark.parametrize(("method", "path", "kwargs", "status", "code"), [
    ("post", "/api/chat", {"json": {"question": "?", "namespace": "other"}}, 403, "FORBIDDEN_NAMESPACE"),
    ("get", "/unknown", {}, 404, "NOT_FOUND"),
    ("get", "/api/chat", {}, 405, "METHOD_NOT_ALLOWED"),
    ("post", "/api/chat", {"content": "synthetic-secret"}, 415, "UNSUPPORTED_MEDIA_TYPE"),
    ("post", "/api/chat", {"json": {}}, 422, "VALIDATION_ERROR"),
])
def test_client_error_envelopes(method, path, kwargs, status, code):
    with TestClient(make_app()) as client:
        response = client.request(method, path, **kwargs)
    body = assert_error(response, status, code)
    assert body["evidence"] == body["tool_calls"] == []
    if status == 405:
        assert "POST" in response.headers["allow"]


def test_global_failure_and_http_exception_do_not_leak_details(caplog):
    app = make_app()

    def broken_dependency():
        raise RuntimeError("synthetic-secret")

    @app.get("/dependency-failure")
    async def dependency_failure(value=Depends(broken_dependency)):
        return {}

    @app.get("/http-failure")
    async def http_failure():
        raise HTTPException(502, detail="synthetic-secret", headers={"X-Debug": "synthetic-secret"})

    with TestClient(app) as client:
        assert_error(client.get("/dependency-failure"), 500, "INTERNAL_ERROR")
        response = client.get("/http-failure")
        assert_error(response, 502, "LLM_UNAVAILABLE")
        assert "x-debug" not in response.headers
    assert "synthetic-secret" not in caplog.text


def test_every_documented_chat_error_uses_common_schema():
    with TestClient(make_app()) as client:
        schema = client.get("/openapi.json").json()
    responses = schema["paths"]["/api/chat"]["post"]["responses"]
    for status in (403, 404, 405, 415, 422, 500, 502, 503, 504):
        assert responses[str(status)]["content"]["application/json"]["schema"] == {
            "$ref": "#/components/schemas/ErrorResponse"
        }
