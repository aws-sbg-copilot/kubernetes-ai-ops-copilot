"""HTTP contract tests using synthetic Agent results only."""
import asyncio
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.agent.schemas import AnalysisResult, Evidence, ToolCall
from app.api.dependencies import get_orchestrator
from app.core.config import Settings
from app.core.exceptions import AgentUnavailableError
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
    {"question": 123, "namespace": "demo"},
    {"question": None, "namespace": "demo"},
    {"question": "?", "namespace": 123},
])
def test_invalid_input_never_invokes_agent(settings, body):
    agent = FakeAgent()
    with TestClient(make_app(settings, agent)) as client:
        response = client.post("/api/chat", json=body)
    assert response.status_code == 422
    assert "detail" in response.json()
    assert response.headers["X-Trace-ID"]
    assert agent.calls == []


@pytest.mark.parametrize("namespace", ["other", "", "Demo", " demo"])
def test_namespace_rejected_before_agent(settings, namespace):
    agent = FakeAgent()
    with TestClient(make_app(settings, agent)) as client:
        response = client.post("/api/chat", json={"question": "?", "namespace": namespace})
    assert response.status_code == 403
    assert response.json()["status"] == "error"
    assert agent.calls == []


def test_default_unavailable_and_malformed_json(settings):
    with TestClient(create_app(settings_loader=lambda: settings)) as client:
        response = client.post("/api/chat", json={"question": "?", "namespace": "demo"})
        assert response.status_code == 503
        assert response.json()["evidence"] == []
        assert response.json()["tool_calls"] == []
        invalid = client.post("/api/chat", content="{", headers={"Content-Type": "application/json"})
        assert invalid.status_code == 422


@pytest.mark.parametrize(("error", "status"), [
    (RuntimeError("synthetic-secret"), 500),
    (AgentUnavailableError("synthetic-secret"), 503),
    (TimeoutError("synthetic-secret"), 504),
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


def test_agent_error_result_uses_non_success_http_status(settings):
    agent = FakeAgent(result=AnalysisResult(status="error", answer="분석 실패"))
    with TestClient(make_app(settings, agent)) as client:
        response = client.post("/api/chat", json={"question": "?", "namespace": "demo"})
    assert response.status_code == 502
