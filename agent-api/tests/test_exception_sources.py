"""Verify source exceptions before HTTP handlers consume them."""
import asyncio
from threading import Lock
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from starlette.requests import Request

from app.agent.orchestrator import UnavailableOrchestrator
from app.agent.schemas import AnalysisProgress
from app.api.routes.chat import chat
from app.api.schemas.chat import ChatRequest
from app.core.config import Settings
from app.core.exception.exceptions import InternalError, LLMUnavailableError, MCPUnavailableError


def invoke_chat(agent):
    request = Request({"type": "http", "app": SimpleNamespace(
        state=SimpleNamespace(analysis_slot=Lock()),
    )})
    request.state.progress = AnalysisProgress()
    return asyncio.run(chat(
        body=ChatRequest(question="?", namespace="demo"),
        request=request,
        settings=Settings(llm_model="synthetic", target_namespace="demo", _env_file=None),
        orchestrator=agent,
        trace_id="synthetic",
    ))


def test_unconfigured_orchestrator_raises_explicit_internal_error():
    with pytest.raises(InternalError) as caught:
        asyncio.run(UnavailableOrchestrator().analyze(
            question="?", namespace="demo", trace_id="synthetic", progress=AnalysisProgress(),
        ))
    assert caught.value.operation == "orchestrator_not_configured"


@pytest.mark.parametrize("original", [RuntimeError("synthetic"), TimeoutError("synthetic")])
def test_untyped_execution_failures_preserve_cause(original):
    agent = Mock(analyze=AsyncMock(side_effect=original))
    with pytest.raises(InternalError) as caught:
        invoke_chat(agent)
    assert caught.value.operation == "chat"
    assert caught.value.__cause__ is original


@pytest.mark.parametrize("original", [
    LLMUnavailableError(model="synthetic", reason="connection"),
    MCPUnavailableError(operation="list_tools", reason="connection"),
])
def test_typed_upstream_failures_are_not_reclassified(original):
    with pytest.raises(type(original)) as caught:
        invoke_chat(Mock(analyze=AsyncMock(side_effect=original)))
    assert caught.value is original


def test_invalid_agent_result_is_an_internal_error_with_cause():
    with pytest.raises(InternalError) as caught:
        invoke_chat(Mock(analyze=AsyncMock(return_value=None)))
    assert isinstance(caught.value.__cause__, AttributeError)


def test_external_cancellation_is_not_converted_to_internal_error():
    with pytest.raises(asyncio.CancelledError):
        invoke_chat(Mock(analyze=AsyncMock(side_effect=asyncio.CancelledError())))
