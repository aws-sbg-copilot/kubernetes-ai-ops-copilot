"""Exercise the default HTTP wiring with real SDKs and synthetic transports."""
import asyncio
import json
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient
from mcp import Client
from mcp.server import Server
from mcp.types import CallToolResult, ListToolsResult, Tool
from openai import AsyncOpenAI

from app.agent import runtime
from app.agent.schemas import AnalysisProgress
from app.core.config import Settings
from app.llm import client as llm_module
from app.main import create_app


def settings(**overrides):
    return Settings(**{ "llm_model": "synthetic-model", "target_namespace": "demo",
        "openai_api_key": "synthetic-test-key", "agent_request_timeout_seconds": 5,
        "mcp_tool_timeout_seconds": 2, **overrides})


def wire(monkeypatch, mode="ok"):
    record = SimpleNamespace(sdks=[], adapters=[], mcps=[], requests=[], calls=[], discoveries=0)

    async def listing(ctx, params):
        record.discoveries += 1
        if mode == "discovery_error":
            raise RuntimeError("synthetic-sensitive-discovery-error")
        return ListToolsResult(tools=[Tool(name="get_pod", input_schema={
            "type": "object", "properties": {"namespace": {"type": "string"}, "pod_name": {"type": "string"}},
            "required": ["namespace", "pod_name"], "additionalProperties": False})])

    async def calling(ctx, params):
        record.calls.append(params.arguments)
        if mode == "timeout":
            await asyncio.sleep(10)
        return CallToolResult(content=[], structured_content={
            "schema_version": "1.0", "ok": True, "namespace": "demo",
            "observed_at": "2026-11-14T00:00:00Z", "data": {
                "name": params.arguments["pod_name"], "ownerReferences": [],
                "containers": [{"name": "app", "lastTerminationReason": "OOMKilled", "restartCount": 3}]}})

    server = Server("synthetic-chat", on_list_tools=listing, on_call_tool=calling)

    async def respond(request):
        body = json.loads(request.content)
        record.requests.append(body)
        # Allow concurrent requests to overlap, exposing shared state mistakes.
        await asyncio.sleep(0.01)
        has_results = any(item.get("type") == "function_call_output" for item in body["input"])
        if mode == "llm_error" or (mode == "llm_after_tool" and has_results):
            return httpx.Response(503, json={"error": {"message": "synthetic-sensitive-upstream"}})
        pod_name = json.loads(body["input"][0]["content"])["question"]
        output = [{"id": "fc_1", "type": "function_call", "call_id": "call_" + pod_name,
                   "name": "get_pod", "arguments": json.dumps({"namespace": "demo", "pod_name": pod_name}),
                   "status": "completed"}]
        if has_results:
            final_text = "unverified synthetic answer"
            if mode == "diagnosis":
                result_item = next(item for item in body["input"] if item.get("type") == "function_call_output")
                facts = json.loads(result_item["output"])["verified_evidence"]
                index = next(i for i, fact in enumerate(facts) if fact["value"] == "OOMKilled")
                final_text = json.dumps({"status": "answered", "answer": f"{pod_name}/app의 직전 종료 사유는 OOMKilled입니다.",
                    "citations": [{"call_id": result_item["call_id"], "evidence_index": index}]})
            output = [{"id": "msg_1", "type": "message", "role": "assistant", "status": "completed",
                       "content": [{"type": "output_text", "text": final_text, "annotations": []}]}]
        return httpx.Response(200, json={
            "id": "resp_1", "object": "response", "created_at": 0, "status": "completed",
            "model": "synthetic-model", "output": output, "parallel_tool_calls": False,
            "tool_choice": "auto", "tools": [], "error": None, "incomplete_details": None,
            "instructions": None, "metadata": {}, "temperature": 1, "top_p": 1})

    def sdk_factory(**kwargs):
        sdk = AsyncOpenAI(**kwargs, base_url="https://synthetic.invalid/v1",
                          http_client=httpx.AsyncClient(transport=httpx.MockTransport(respond)))
        record.sdks.append(sdk)
        return sdk

    original_mcp, original_adapter = runtime.StreamableMCPClient, runtime.KubernetesToolAdapter

    def mcp_factory(config):
        client = original_mcp(config, client_factory=lambda _: Client(server))
        record.mcps.append(client)
        return client

    def adapter_factory(config):
        adapter = original_adapter(config)
        record.adapters.append(adapter)
        return adapter

    monkeypatch.setattr(llm_module, "AsyncOpenAI", sdk_factory)
    monkeypatch.setattr(runtime, "StreamableMCPClient", mcp_factory)
    monkeypatch.setattr(runtime, "KubernetesToolAdapter", adapter_factory)
    return record


def test_default_chat_runs_real_dependency_chain_and_closes_clients(monkeypatch):
    record = wire(monkeypatch)
    app = create_app(settings_loader=settings)
    with TestClient(app) as client:
        response = client.post("/api/chat", json={"question": "backend", "namespace": "demo"})
        assert response.status_code == 200
        body = response.json()
        assert body["status"] == "insufficient_evidence"
        assert "unverified synthetic answer" not in body["answer"]
        assert body["tool_calls"] == [{"tool": "get_pod", "status": "success"}]
        assert any(e["value"] == "OOMKilled" and e["resource"] == "Pod/demo/backend" for e in body["evidence"])
        assert response.headers["x-trace-id"] == body["trace_id"]
        assert len(record.sdks) == 1 and record.sdks[0].is_closed()
    assert not hasattr(app.state, "orchestrator")
    assert len(record.requests) == 2
    outputs = [item for item in record.requests[1]["input"] if item.get("type") == "function_call_output"]
    assert outputs[0]["call_id"] == "call_backend"


def test_default_chat_returns_grounded_llm_diagnosis(monkeypatch):
    record = wire(monkeypatch, mode="diagnosis")
    with TestClient(create_app(settings_loader=settings)) as client:
        response = client.post("/api/chat", json={"question": "backend", "namespace": "demo"})
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "answered"
    assert body["answer"] == "backend/app의 직전 종료 사유는 OOMKilled입니다."
    assert "citations" not in body
    assert body["tool_calls"] == [{"tool": "get_pod", "status": "success"}]
    assert any(fact["value"] == "OOMKilled" for fact in body["evidence"])
    assert len(record.requests) == 2


def test_liveness_config_invalid_input_and_namespace_never_create_clients(monkeypatch):
    record = wire(monkeypatch)
    with TestClient(create_app(settings_loader=settings)) as client:
        assert client.get("/healthz").status_code == 200
        assert client.get("/api/config").json() == {"target_namespace": "demo"}
        assert client.post("/api/chat", json={"question": "backend", "namespace": "other"}).status_code == 403
        assert client.post("/api/chat", json={"question": "", "namespace": "demo"}).status_code == 422
        assert client.post("/api/chat", content="invalid").status_code == 415
    assert record.sdks == record.mcps == record.adapters == []


def test_missing_key_is_safe_502_without_external_work(monkeypatch):
    record = wire(monkeypatch)
    with TestClient(create_app(settings_loader=lambda: settings(openai_api_key=None))) as client:
        assert client.get("/healthz").status_code == 200
        response = client.post("/api/chat", json={"question": "backend", "namespace": "demo"})
    assert response.status_code == 502
    assert response.json()["error"]["code"] == "LLM_UNAVAILABLE"
    assert response.json()["tool_calls"] == []
    assert record.sdks == record.mcps == []


@pytest.mark.parametrize("mode,status,code", [
    ("llm_error", 502, "LLM_UNAVAILABLE"),
    ("llm_after_tool", 502, "LLM_UNAVAILABLE"),
    ("discovery_error", 503, "MCP_UNAVAILABLE"),
    ("timeout", 504, "REQUEST_TIMEOUT"),
])
def test_failure_mapping_cleanup_and_verified_progress(monkeypatch, mode, status, code):
    record = wire(monkeypatch, mode)
    config = settings(agent_request_timeout_seconds=0.15 if mode == "timeout" else 5)
    with TestClient(create_app(settings_loader=lambda: config)) as client:
        response = client.post("/api/chat", json={"question": "backend", "namespace": "demo"})
    assert response.status_code == status
    body = response.json()
    assert body["error"]["code"] == code
    assert "synthetic-sensitive" not in response.text
    assert len(record.sdks) == 1 and record.sdks[0].is_closed()
    if mode == "llm_after_tool":
        assert body["tool_calls"] == [{"tool": "get_pod", "status": "success"}]
        assert any(e["value"] == "OOMKilled" for e in body["evidence"])
    elif mode == "timeout":
        assert body["tool_calls"] == [{"tool": "get_pod", "status": "error"}]
    else:
        assert body["tool_calls"] == [] and body["evidence"] == []


def test_concurrent_http_requests_have_separate_registries_history_and_clients(monkeypatch):
    record = wire(monkeypatch)
    app = create_app(settings_loader=settings)

    async def run():
        async with app.router.lifespan_context(app):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                responses = await asyncio.gather(*[
                    client.post("/api/chat", json={"question": name, "namespace": "demo"})
                    for name in ("alpha", "beta")])
        for name, response in zip(("alpha", "beta"), responses):
            assert response.status_code == 200
            assert {e["resource"] for e in response.json()["evidence"]} == {f"Pod/demo/{name}"}
            assert len(response.json()["tool_calls"]) == 1
        assert responses[0].json()["trace_id"] != responses[1].json()["trace_id"]
    asyncio.run(run())
    for instances in (record.sdks, record.mcps, record.adapters):
        assert len(instances) == 2 and instances[0] is not instances[1]
    assert all(sdk.is_closed() for sdk in record.sdks)
    for request in record.requests:
        name = json.loads(request["input"][0]["content"])["question"]
        assert all(item["call_id"] == "call_" + name for item in request["input"] if "call_id" in item)


def test_external_cancellation_closes_owned_llm_client(monkeypatch):
    record = wire(monkeypatch, "timeout")

    async def run():
        task = asyncio.create_task(runtime.RuntimeOrchestrator(settings()).analyze(
            question="backend", namespace="demo", trace_id="synthetic", progress=AnalysisProgress()))
        async with asyncio.timeout(2):
            while not record.calls:
                await asyncio.sleep(0.005)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        assert record.sdks[0].is_closed()
    asyncio.run(run())


def test_individual_tool_timeout_is_not_overall_http_timeout(monkeypatch):
    record = wire(monkeypatch, "timeout")
    config = settings(mcp_tool_timeout_seconds=0.05)
    with TestClient(create_app(settings_loader=lambda: config)) as client:
        response = client.post("/api/chat", json={"question": "backend", "namespace": "demo"})
    assert response.status_code == 200
    assert response.json()["status"] == "insufficient_evidence"
    assert response.json()["tool_calls"] == [{"tool": "get_pod", "status": "error"}]
    assert response.json()["evidence"] == []
    assert record.sdks[0].is_closed()


def test_construction_failure_closes_already_created_llm(monkeypatch):
    record = wire(monkeypatch)
    def broken_adapter(config):
        raise RuntimeError("synthetic-sensitive-initialization")
    monkeypatch.setattr(runtime, "KubernetesToolAdapter", broken_adapter)
    with TestClient(create_app(settings_loader=settings)) as client:
        response = client.post("/api/chat", json={"question": "backend", "namespace": "demo"})
    assert response.status_code == 500
    assert "synthetic-sensitive" not in response.text
    assert record.sdks[0].is_closed()
    assert record.discoveries == 0
