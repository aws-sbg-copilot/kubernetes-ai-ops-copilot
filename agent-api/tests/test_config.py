"""Configuration contract tests with synthetic values only."""

import pytest
from pydantic import ValidationError

from app.core.config import Settings, load_settings


@pytest.fixture(autouse=True)
def isolated_environment(monkeypatch):
    import os

    names = {name.lower() for name in Settings.model_fields}
    for name in os.environ:
        if name.lower() in names:
            monkeypatch.delenv(name)


def test_defaults_allow_mock_without_credentials(monkeypatch):
    monkeypatch.setenv("LLM_MODEL", " synthetic-model ")
    monkeypatch.setenv("TARGET_NAMESPACE", "demo")
    settings = load_settings()
    assert settings.llm_model == "synthetic-model"
    assert settings.openai_api_key is None
    assert settings.target_namespace == "demo"
    assert str(settings.mcp_server_url) == "http://localhost:8000/mcp"
    assert (settings.agent_max_llm_calls, settings.agent_max_mcp_calls) == (6, 8)
    assert settings.agent_request_timeout_seconds == 60
    assert settings.mcp_tool_timeout_seconds == 10


def test_model_is_required(monkeypatch):
    monkeypatch.setenv("TARGET_NAMESPACE", "demo")
    with pytest.raises(ValidationError):
        load_settings()


def test_namespace_is_required(monkeypatch):
    monkeypatch.setenv("LLM_MODEL", "synthetic-model")
    with pytest.raises(ValidationError) as error:
        load_settings()
    assert error.value.errors()[0]["loc"] == ("target_namespace",)


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("LLM_MODEL", "  "),
        ("TARGET_NAMESPACE", ""),
        ("TARGET_NAMESPACE", "Other_Namespace"),
        ("TARGET_NAMESPACE", "-demo"),
        ("TARGET_NAMESPACE", "x" * 64),
        ("MCP_SERVER_URL", "file:///tmp/mcp"),
        ("MCP_SERVER_URL", "http://user:synthetic-password@localhost/mcp"),
        ("MCP_SERVER_URL", "http://localhost/mcp#fragment"),
        ("AGENT_MAX_LLM_CALLS", "0"),
        ("AGENT_MAX_MCP_CALLS", "-1"),
        ("AGENT_MAX_MCP_CALLS", "1.5"),
        ("AGENT_REQUEST_TIMEOUT_SECONDS", "0"),
        ("MCP_TOOL_TIMEOUT_SECONDS", "-1"),
        ("MCP_TOOL_TIMEOUT_SECONDS", "NaN"),
        ("AGENT_REQUEST_TIMEOUT_SECONDS", "inf"),
    ],
)
def test_invalid_environment_is_rejected(monkeypatch, name, value):
    monkeypatch.setenv("LLM_MODEL", "synthetic-model")
    monkeypatch.setenv("TARGET_NAMESPACE", "demo")
    monkeypatch.setenv(name, value)
    with pytest.raises(ValidationError) as error:
        load_settings()
    assert "synthetic-password" not in str(error.value)


def test_environment_overrides_explicit_dotenv(monkeypatch, tmp_path):
    dotenv = tmp_path / "settings.env"
    dotenv.write_text(
        "LLM_MODEL=file-model\nTARGET_NAMESPACE=demo\n"
        "AGENT_MAX_LLM_CALLS=4\nAGENT_MAX_MCP_CALLS=5\n"
        "AGENT_REQUEST_TIMEOUT_SECONDS=2.5\nMCP_TOOL_TIMEOUT_SECONDS=10\n"
        "MCP_SERVER_URL=http://kubernetes-mcp:8000/mcp\n"
        "OPENAI_API_KEY=\nUNRELATED_COMPONENT_SETTING=allowed\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("LLM_MODEL", "environment-model")
    settings = load_settings(dotenv)
    assert settings.llm_model == "environment-model"
    assert settings.agent_max_llm_calls == 4
    assert settings.agent_max_mcp_calls == 5
    assert settings.agent_request_timeout_seconds == 2.5
    # The orchestrator must cap the individual timeout at remaining request time.
    assert settings.mcp_tool_timeout_seconds == 10
    assert str(settings.mcp_server_url) == "http://kubernetes-mcp:8000/mcp"
    assert settings.openai_api_key is None


def test_dotenv_is_not_implicitly_loaded(monkeypatch, tmp_path):
    (tmp_path / ".env").write_text("LLM_MODEL=file-model\n", encoding="utf-8")
    monkeypatch.chdir(tmp_path)
    with pytest.raises(ValidationError):
        load_settings()


def test_secret_is_excluded_from_serialization(monkeypatch):
    monkeypatch.setenv("LLM_MODEL", "synthetic-model")
    monkeypatch.setenv("TARGET_NAMESPACE", "demo")
    monkeypatch.setenv("OPENAI_API_KEY", "synthetic-test-secret")
    settings = load_settings()
    assert settings.openai_api_key.get_secret_value() == "synthetic-test-secret"
    assert "synthetic-test-secret" not in repr(settings)
    assert "openai_api_key" not in settings.model_dump()
    assert "synthetic-test-secret" not in settings.model_dump_json()
