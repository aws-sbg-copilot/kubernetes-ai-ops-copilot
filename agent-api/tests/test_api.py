"""HTTP contract tests using synthetic Agent results only."""
import asyncio
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.agent.schemas import AnalysisResult, Evidence, ToolCall
from app.api.dependencies import get_orchestrator
from app.core.config import Settings
from app.core.exceptions import AgentUnavailableError, LLMUnavailableError, MCPUnavailableError
from app.main import create_app


class FakeAgent:
    def __init__(self, result=None, error=None, delay=0):
        self.result = result or AnalysisResult(
            status="insufficient_evidence", answer="관측된 근거가 부족합니다."
        )
        self.error = error
        self.delay = delay
        self.calls = []
        self.cancelled = False

    async def analyze(self, **kwargs):
        kwargs.pop("progress")
        self.calls.append(kwargs)
        try:
            await asyncio.sleep(self.delay)
        except asyncio.CancelledError:
            self.cancelled = True
            raise
        if self.error:
            raise self.error
        return self.result


@pytest.fixture
def settings():
    return Settings(llm_model="synthetic-model", target_namespace="demo", _env_file=None)


def make_app(settings, agent):
    return create_app(settings_loader=lambda: settings, orchestrator_factory=lambda _: agent)


def test_lifespan_loads_once_and_health_does_not_call_agent(settings):
    loader = Mock(return_value=settings)
    agent = FakeAgent(error=RuntimeError("must not run"))
    factory = Mock(return_value=agent)
    app = create_app(settings_loader=loader, orchestrator_factory=factory)
    loader.assert_not_called()
    with TestClient(app) as client:
        for _ in range(2):
            response = client.get("/healthz")
            assert response.status_code == 200
            assert response.json() == {"status": "ok"}
        loader.assert_called_once_with()
        factory.assert_called_once_with(settings)
    assert agent.calls == []
    assert not hasattr(app.state, "settings")


def test_invalid_settings_fail_at_startup(monkeypatch):
    monkeypatch.setenv("LLM_MODEL", " ")
    app = create_app()
    with pytest.raises(ValidationError):
        with TestClient(app):
            pytest.fail("invalid configuration must not serve requests")


@pytest.mark.parametrize("status", ["answered", "insufficient_evidence"])
@pytest.mark.parametrize("value", ["OOMKilled", 3, 1.5, True, None])
def test_chat_contract_and_trace(settings, status, value):
    result = AnalysisResult(
        status=status, answer="합성 테스트 결과입니다.",
        evidence=[Evidence(tool="get_pod", resource="Pod/demo/synthetic",
                           field="synthetic.field", value=value)],
        tool_calls=[ToolCall(tool="get_pod", status="success")],
    )
    agent = FakeAgent(result=result)
    with TestClient(make_app(settings, agent)) as client:
        response = client.post("/api/chat", json={"question": "왜?", "namespace": "demo"})
    assert response.status_code == 200
    body = response.json()
    assert set(body) == {"trace_id", "status", "answer", "evidence", "tool_calls"}
    assert body == {**result.model_dump(), "trace_id": body["trace_id"]}
    assert body["trace_id"] == response.headers["X-Trace-ID"]
    assert agent.calls == [{"question": "왜?", "namespace": "demo", "trace_id": body["trace_id"]}]
    assert type(body["evidence"][0]["value"]) is type(value)


@pytest.mark.parametrize("body", [
    {}, {"question": "?"}, {"namespace": "demo"},
    {"question": "", "namespace": "demo"},
    {"question": " \t\n", "namespace": "demo"},
    {"question": "x" * 1001, "namespace": "demo"},
    {"question": " \t" + "가" * 1001 + "\n ", "namespace": "demo"},
    {"question": " " * 1001, "namespace": "demo"},
    {"question": 123, "namespace": "demo"},
    {"question": None, "namespace": "demo"},
    {"question": "?", "namespace": 123},
    {"question": "?", "namespace": "demo", "unexpected": "synthetic-secret"},
])
def test_invalid_input_never_invokes_agent(settings, body):
    agent = FakeAgent()
    with TestClient(make_app(settings, agent)) as client:
        response = client.post("/api/chat", json=body)
    assert response.status_code == 422
    assert response.json() == {
        "trace_id": response.headers["X-Trace-ID"],
        "status": "error",
        "answer": "요청 데이터 형식이 올바르지 않습니다.",
        "evidence": [],
        "tool_calls": [],
        "error": {
            "code": "VALIDATION_ERROR",
            "message": "요청 데이터 형식이 올바르지 않습니다.",
        },
    }
    assert agent.calls == []


@pytest.mark.parametrize("namespace", ["other", "", "Demo", " demo"])
def test_namespace_rejected_before_agent(settings, namespace):
    agent = FakeAgent()
    with TestClient(make_app(settings, agent)) as client:
        response = client.post("/api/chat", json={"question": "?", "namespace": namespace})
    assert response.status_code == 403
    assert response.json()["status"] == "error"
    assert agent.calls == []


@pytest.mark.parametrize(("question", "expected"), [
    (" \t왜?\n ", "왜?"),
    ("\u3000가\u00a0", "가"),
    (" \t" + "가" * 1000 + "\n ", "가" * 1000),
    ("  Pod  상태\n알려줘  ", "Pod  상태\n알려줘"),
])
def test_question_is_trimmed_before_length_validation(settings, question, expected):
    agent = FakeAgent()
    with TestClient(make_app(settings, agent)) as client:
        response = client.post("/api/chat", json={"question": question, "namespace": "demo"})
    assert response.status_code == 200
    assert len(agent.calls) == 1
    assert agent.calls[0]["question"] == expected


def test_default_unavailable_and_malformed_json(settings):
    with TestClient(create_app(settings_loader=lambda: settings)) as client:
        response = client.post("/api/chat", json={"question": "?", "namespace": "demo"})
        assert response.status_code == 503
        assert response.json()["evidence"] == []
        assert response.json()["tool_calls"] == []
        invalid = client.post("/api/chat", content="{", headers={"Content-Type": "application/json"})
        assert invalid.status_code == 422
        assert invalid.json()["error"]["code"] == "VALIDATION_ERROR"
        assert "detail" not in invalid.json()


@pytest.mark.parametrize(("error", "status"), [
    (RuntimeError("synthetic-secret"), 500),
    (AgentUnavailableError("synthetic-secret"), 503),
    (LLMUnavailableError("synthetic-secret"), 502),
    (MCPUnavailableError("synthetic-secret"), 503),
    (TimeoutError("synthetic-secret"), 500),
])
def test_errors_do_not_expose_exception_details(settings, caplog, error, status):
    with TestClient(make_app(settings, FakeAgent(error=error))) as client:
        response = client.post("/api/chat", json={"question": "?", "namespace": "demo"})
    assert response.status_code == status
    assert response.json()["status"] == "error"
    assert "synthetic-secret" not in response.text + caplog.text


def test_request_deadline_cancels_agent(settings):
    settings = settings.model_copy(update={"agent_request_timeout_seconds": 0.01})
    agent = FakeAgent(delay=10)
    with TestClient(make_app(settings, agent)) as client:
        response = client.post("/api/chat", json={"question": "?", "namespace": "demo"})
    assert response.status_code == 504
    assert agent.cancelled


def test_dependency_override_and_question_boundary(settings):
    app = create_app(settings_loader=lambda: settings)
    agent = FakeAgent()
    app.dependency_overrides[get_orchestrator] = lambda: agent
    with TestClient(app) as client:
        first = client.post("/api/chat", json={"question": "x" * 1000, "namespace": "demo"})
        second = client.post("/api/chat", json={"question": "x", "namespace": "demo"})
        schema = client.get("/openapi.json").json()
    assert first.status_code == second.status_code == 200
    assert first.json()["trace_id"] != second.json()["trace_id"]
    assert {"/api/chat", "/healthz"} <= set(schema["paths"])
    assert schema["paths"]["/api/chat"]["post"]["responses"]["422"]["content"]["application/json"]["schema"] == {
        "$ref": "#/components/schemas/ErrorResponse"
    }
    assert schema["paths"]["/api/chat"]["post"]["responses"]["415"]["content"]["application/json"]["schema"] == {
        "$ref": "#/components/schemas/ErrorResponse"
    }


@pytest.mark.parametrize("content_type", [
    None, "", "text/plain", "application/x-www-form-urlencoded",
    "multipart/form-data; boundary=synthetic", "application/xml",
    "application/problem+json", "application/json-invalid",
])
@pytest.mark.parametrize("content", [
    '{"question":"synthetic-secret","namespace":"demo"}',
    '{"question":"synthetic-secret",',
])
def test_unsupported_media_type_precedes_body_validation(settings, caplog, content_type, content):
    agent = FakeAgent()
    headers = {} if content_type is None else {"Content-Type": content_type}
    with TestClient(make_app(settings, agent)) as client:
        response = client.post("/api/chat", content=content, headers=headers)
    assert response.status_code == 415
    assert response.headers["content-type"].startswith("application/json")
    assert response.json() == {
        "trace_id": response.headers["X-Trace-ID"],
        "status": "error",
        "answer": "JSON 형식의 요청만 지원합니다.",
        "evidence": [],
        "tool_calls": [],
        "error": {
            "code": "UNSUPPORTED_MEDIA_TYPE",
            "message": "Content-Type은 application/json이어야 합니다.",
        },
    }
    assert agent.calls == []
    assert "synthetic-secret" not in response.text + caplog.text


@pytest.mark.parametrize("content_type", [
    "application/json", "application/json; charset=utf-8", "Application/JSON",
])
def test_json_media_type_reaches_agent(settings, content_type):
    agent = FakeAgent()
    with TestClient(make_app(settings, agent)) as client:
        response = client.post(
            "/api/chat", content='{"question":"test","namespace":"demo"}',
            headers={"Content-Type": content_type},
        )
    assert response.status_code == 200
    assert len(agent.calls) == 1


def test_duplicate_content_type_rejected_and_other_routes_unaffected(settings):
    agent = FakeAgent()
    with TestClient(make_app(settings, agent)) as client:
        response = client.post(
            "/api/chat", content="{}",
            headers=[("Content-Type", "application/json"), ("Content-Type", "text/plain")],
        )
        assert response.status_code == 415
        assert client.get("/healthz").status_code == 200
        assert client.get("/openapi.json").status_code == 200
        assert client.get("/api/chat").status_code == 405
        assert client.post("/unknown", content="{}").status_code == 404
    assert agent.calls == []


@pytest.mark.parametrize("content", [
    '{"question": "synthetic-secret",',
    '{"question": {"credential": "synthetic-secret"}, "namespace": "demo"}',
    '[]',
    '',
])
def test_validation_error_is_safe_and_does_not_execute_agent(settings, caplog, content):
    agent = FakeAgent()
    with TestClient(make_app(settings, agent)) as client:
        response = client.post(
            "/api/chat", content=content, headers={"Content-Type": "application/json"}
        )
    body = response.json()
    assert response.status_code == 422
    assert response.headers["content-type"].startswith("application/json")
    assert body["trace_id"] == response.headers["X-Trace-ID"]
    assert body["status"] == "error"
    assert body["error"]["code"] == "VALIDATION_ERROR"
    assert body["answer"] and body["error"]["message"]
    assert body["evidence"] == body["tool_calls"] == []
    assert "detail" not in body
    assert "synthetic-secret" not in response.text + caplog.text
    assert agent.calls == []


def test_agent_error_result_uses_non_success_http_status(settings):
    agent = FakeAgent(result=AnalysisResult(status="error", answer="분석 실패"))
    with TestClient(make_app(settings, agent)) as client:
        response = client.post("/api/chat", json={"question": "?", "namespace": "demo"})
    assert response.status_code == 500
    assert response.json()["error"]["code"] == "INTERNAL_ERROR"
