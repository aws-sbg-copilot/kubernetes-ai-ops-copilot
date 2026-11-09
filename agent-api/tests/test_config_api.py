"""Namespace discovery contracts using synthetic configuration only."""

from unittest.mock import AsyncMock, Mock
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.api.dependencies import get_orchestrator
from app.core.config import Settings
from app.main import create_app


@pytest.mark.parametrize("namespace", ["demo", "team-staging"])
def test_config_exposes_only_startup_namespace(monkeypatch, namespace):
    settings = Settings(
        llm_model="synthetic", target_namespace=namespace,
        openai_api_key="synthetic-secret", _env_file=None,
    )
    loader = Mock(return_value=settings)
    app = create_app(settings_loader=loader)
    agent_dependency = Mock(side_effect=AssertionError("must not resolve Agent"))
    app.dependency_overrides[get_orchestrator] = agent_dependency
    with TestClient(app) as client:
        # Changing process environment is not a runtime configuration reload.
        monkeypatch.setenv("TARGET_NAMESPACE", "changed")
        for _ in range(2):
            response = client.get("/api/config")
            assert response.status_code == 200
            assert response.json() == {"target_namespace": namespace}
            assert UUID(response.headers["x-trace-id"]).version == 4
        schema = client.get("/openapi.json").json()
    loader.assert_called_once_with()
    agent_dependency.assert_not_called()
    operation = schema["paths"]["/api/config"]["get"]
    assert "requestBody" not in operation
    assert operation["responses"]["200"]["content"]["application/json"]["schema"] == {
        "$ref": "#/components/schemas/ConfigResponse"
    }
    assert set(schema["components"]["schemas"]["ConfigResponse"]["properties"]) == {"target_namespace"}


@pytest.mark.parametrize("namespace", [None, "", " ", "Other_Namespace", "-demo", "x" * 64])
def test_invalid_namespace_prevents_startup(monkeypatch, namespace):
    import os

    for name in list(os.environ):
        if name.lower() in {"target_namespace", "llm_model"}:
            monkeypatch.delenv(name)
    monkeypatch.setenv("LLM_MODEL", "synthetic")
    if namespace is not None:
        monkeypatch.setenv("TARGET_NAMESPACE", namespace)
    with pytest.raises(ValidationError) as error:
        with TestClient(create_app()):
            pytest.fail("invalid namespace must prevent startup")
    assert error.value.errors()[0]["loc"] == ("target_namespace",)


def test_discovered_namespace_is_used_for_chat():
    settings = Settings(llm_model="synthetic", target_namespace="team-staging")
    agent = Mock(analyze=AsyncMock())
    app = create_app(settings_loader=lambda: settings, orchestrator_factory=lambda _: agent)
    with TestClient(app) as client:
        namespace = client.get("/api/config").json()["target_namespace"]
        rejected = client.post("/api/chat", json={"question": "상태?", "namespace": "demo"})
        assert rejected.status_code == 403
        agent.analyze.assert_not_awaited()
        from app.agent.schemas import AnalysisResult

        agent.analyze.return_value = AnalysisResult(status="insufficient_evidence", answer="근거 부족")
        accepted = client.post("/api/chat", json={"question": "상태?", "namespace": namespace})
        assert accepted.status_code == 200
        assert agent.analyze.await_args.kwargs["namespace"] == namespace
        unsupported = client.post("/api/config")
        assert unsupported.status_code == 405
        assert unsupported.json()["error"]["code"] == "METHOD_NOT_ALLOWED"
