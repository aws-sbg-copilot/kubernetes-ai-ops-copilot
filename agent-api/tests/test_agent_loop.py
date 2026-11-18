"""Synthetic loop tests; adapters/policies here are not production implementations."""
import asyncio
import json
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from app.agent.orchestrator import LoopOrchestrator
from app.agent.ports import ConservativeResultPolicy, RejectedToolCall
from app.agent.schemas import AnalysisProgress, AnalysisResult, Evidence
from app.core.config import Settings
from app.core.exception.exceptions import (
    ForbiddenNamespaceError, InternalError, LLMUnavailableError,
    MCPUnavailableError, RequestTimeoutError,
)
from app.llm.schemas import FunctionCall, LLMResult
from app.main import create_app


def turn(*calls, text=""):
    return LLMResult(text, tuple(calls), [
        {"type": "function_call", "call_id": c.call_id, "name": c.name, "arguments": c.arguments}
        for c in calls
    ])


def call(i=1, name="list_pods", namespace="demo"):
    return FunctionCall(f"call_{i}", name, json.dumps({"namespace": namespace}))


class Adapter:
    def definitions(self, discovered):
        return [{"type": "function", "name": d["name"], "parameters": {}} for d in discovered]

    def arguments(self, invocation, definition):
        try:
            value = json.loads(invocation.arguments)
        except ValueError:
            raise RejectedToolCall() from None
        if not isinstance(value, dict):
            raise RejectedToolCall()
        return value

    def payload(self, raw, *, namespace, tool, arguments):
        return raw


class Policy(ConservativeResultPolicy):
    def evidence(self, observation):
        return [Evidence(tool=observation.tool, resource="Pod/demo/synthetic",
                         field="status.containerStatuses[app].restartCount", value=3)]

    def finish(self, *, question, observations, response, reason):
        return AnalysisResult(status="answered" if observations else "insufficient_evidence",
                              answer=response.text if response and response.text else reason)


def setup(responses, policy=None, **overrides):
    settings = Settings(llm_model="synthetic", target_namespace="demo", **overrides)
    llm = AsyncMock()
    llm.generate.side_effect = responses
    mcp = AsyncMock()
    mcp.list_tools.return_value = [{"name": "list_pods"}, {"name": "delete_pod"}]
    mcp.call_tool.return_value = {"schema_version": "1.0", "ok": True, "namespace": "demo",
                                  "observed_at": "2026-01-01T00:00:00Z", "data": {"pods": []}}
    agent = LoopOrchestrator(settings=settings, llm=llm, mcp=mcp, adapter=Adapter(), result_policy=policy)
    return agent, llm, mcp


def run(agent, progress=None, namespace="demo"):
    return asyncio.run(agent.analyze(question="synthetic", namespace=namespace, trace_id="trace",
                                     progress=progress if progress is not None else AnalysisProgress()))


def test_round_trip_empty_prompt_and_history():
    agent, llm, mcp = setup([turn(call(), call(2)), turn(text="synthetic answer")], Policy())
    result = run(agent)
    assert result.status == "answered"
    assert len(result.tool_calls) == 2
    assert len(result.evidence) == 2
    first, second = [entry.kwargs for entry in llm.generate.call_args_list]
    from app.agent.prompts import SYSTEM_PROMPT

    assert SYSTEM_PROMPT
    assert first["instructions"] == second["instructions"] == SYSTEM_PROMPT
    assert [t["name"] for t in first["tools"]] == ["list_pods"]
    assert len(first["input_items"]) == 1
    assert [item["call_id"] for item in second["input_items"] if item.get("type") == "function_call_output"] == ["call_1", "call_2"]
    assert 0 < second["timeout_seconds"] <= first["timeout_seconds"]


@pytest.mark.parametrize("invocation", [call(name="delete_pod"), call(namespace="other"),
                                       FunctionCall("call_bad", "list_pods", "not JSON")])
def test_rejected_calls_never_execute_or_enter_history(invocation):
    agent, llm, mcp = setup([turn(invocation), turn(text="done")])
    result = run(agent)
    mcp.call_tool.assert_not_called()
    assert result.tool_calls == []
    assert json.loads(llm.generate.call_args.kwargs["input_items"][-1]["output"])["ok"] is False


def test_namespace_rejected_before_discovery():
    agent, llm, mcp = setup([])
    with pytest.raises(ForbiddenNamespaceError):
        run(agent, namespace="other")
    mcp.list_tools.assert_not_called()
    llm.generate.assert_not_called()


def test_llm_limit_does_not_make_extra_final_call():
    agent, llm, mcp = setup([turn(call()), turn(call(2))], Policy(), agent_max_llm_calls=2)
    result = run(agent)
    assert result.answer == "llm_limit"
    assert llm.generate.call_count == mcp.call_tool.call_count == 2


def test_mcp_limit_counts_individual_calls():
    agent, llm, mcp = setup([turn(call(), call(2), call(3))], Policy(), agent_max_mcp_calls=2)
    result = run(agent)
    assert result.answer == "mcp_limit"
    assert len(result.tool_calls) == mcp.call_tool.call_count == 2
    assert llm.generate.call_count == 1


def test_progress_survives_llm_failure():
    error = LLMUnavailableError(model="synthetic", reason="connection")
    agent, _, _ = setup([turn(call()), error], Policy())
    progress = AnalysisProgress()
    with pytest.raises(LLMUnavailableError):
        run(agent, progress)
    assert len(progress.evidence) == len(progress.tool_calls) == 1


def test_individual_timeout_is_recoverable():
    agent, _, mcp = setup([turn(call()), turn(text="done")], mcp_tool_timeout_seconds=0.01)
    async def slow(*args):
        await asyncio.Event().wait()
    mcp.call_tool.side_effect = slow
    result = run(agent)
    assert result.tool_calls[0].status == "error"
    assert result.status == "insufficient_evidence"


@pytest.mark.parametrize("stage", ["list_tools", "call_tool"])
def test_overall_deadline_covers_discovery_and_execution(stage):
    agent, _, mcp = setup([turn(call())], agent_request_timeout_seconds=0.01)
    async def slow(*args):
        await asyncio.Event().wait()
    getattr(mcp, stage).side_effect = slow
    progress = AnalysisProgress()
    with pytest.raises(RequestTimeoutError):
        run(agent, progress)
    assert len(progress.tool_calls) == (stage == "call_tool")
    if progress.tool_calls:
        assert progress.tool_calls[0].status == "error"


def test_default_policy_does_not_publish_unverified_claims():
    agent, _, _ = setup([turn(text="invented OOMKilled")])
    result = run(agent)
    assert result.status == "insufficient_evidence"
    assert "OOMKilled" not in result.answer
    assert result.evidence == []


def test_list_pods_diagnosis_copies_reference_from_result_body():
    agent, llm, mcp = setup([])
    mcp.call_tool.return_value["data"] = {"items": [{"name": "synthetic-app", "phase": "Running",
        "containers": [{"name": "app", "ready": True, "restartCount": 1}]}]}

    async def generate(**kwargs):
        outputs = [item for item in kwargs["input_items"] if item.get("type") == "function_call_output"]
        if not outputs:
            return turn(FunctionCall("call_opaque_123", "list_pods", '{"namespace":"demo"}'))
        facts = json.loads(outputs[0]["output"])["verified_evidence"]
        restart = next(fact for fact in facts if fact["field"].endswith(".restartCount"))
        return turn(text=json.dumps({"status": "insufficient_evidence",
            "answer": "재시작 1회가 관측됐지만 직전 종료 원인은 미확인입니다.",
            "citations": [restart["citation"]]}))

    llm.generate.side_effect = generate
    result = run(agent)
    assert result.answer == "재시작 1회가 관측됐지만 직전 종료 원인은 미확인입니다."
    assert result.status == "insufficient_evidence"
    assert result.tool_calls[0].tool == "list_pods"
    assert any(fact.field.endswith(".restartCount") and fact.value == 1 for fact in result.evidence)


def test_api_injection_and_request_isolation():
    agent, _, _ = setup([turn(call()), turn(text="one"), turn(text="two")], Policy())
    app = create_app(settings_loader=lambda: agent.settings, orchestrator_factory=lambda _: agent)
    with TestClient(app) as client:
        first = client.post("/api/chat", json={"question": "one", "namespace": "demo"})
        second = client.post("/api/chat", json={"question": "two", "namespace": "demo"})
    assert first.status_code == second.status_code == 200
    assert len(first.json()["tool_calls"]) == 1
    assert second.json()["tool_calls"] == second.json()["evidence"] == []


def test_partial_tool_failure_then_success():
    agent, _, mcp = setup([turn(call(), call(2)), turn(text="done")], Policy())
    good = mcp.call_tool.return_value
    mcp.call_tool.side_effect = [{**good, "ok": False, "error": {"code": "NOT_FOUND"}}, good]
    result = run(agent)
    assert [c.status for c in result.tool_calls] == ["error", "success"]
    assert len(result.evidence) == 1


def test_fatal_mcp_error_preserves_attempt():
    agent, _, mcp = setup([turn(call())])
    mcp.call_tool.side_effect = MCPUnavailableError(operation="call_tool", reason="connection")
    progress = AnalysisProgress()
    with pytest.raises(MCPUnavailableError):
        run(agent, progress)
    assert progress.tool_calls[0].status == "error"


def test_external_cancellation_is_not_reclassified():
    agent, _, mcp = setup([turn(call())])
    mcp.call_tool.side_effect = asyncio.CancelledError()
    progress = AnalysisProgress()
    with pytest.raises(asyncio.CancelledError):
        run(agent, progress)
    assert progress.tool_calls[0].status == "error"


def test_duplicate_call_id_is_not_executed_twice():
    agent, _, mcp = setup([turn(call(), call())])
    with pytest.raises(InternalError):
        run(agent)
    assert mcp.call_tool.call_count == 1
