"""Single-analysis admission with synthetic work and deterministic overlap."""
import asyncio
import json
from pathlib import Path
from uuid import UUID

import httpx
import pytest

from app.agent.schemas import AnalysisResult
from app.core.config import Settings
from app.core.exception.exceptions import LLMUnavailableError
from app.main import create_app


def make_app(agent, timeout=5):
    return create_app(
        settings_loader=lambda: Settings(
            llm_model="synthetic", target_namespace="demo", _env_file=None,
            agent_request_timeout_seconds=timeout,
        ),
        orchestrator_factory=lambda _: agent,
    )


class ControlledAgent:
    def __init__(self, outcome="success"):
        self.started = asyncio.Event()
        self.finish = asyncio.Event()
        self.calls = 0
        self.outcome = outcome

    async def analyze(self, **kwargs):
        self.calls += 1
        if self.calls == 1:
            self.started.set()
            await self.finish.wait()
            if self.outcome == "error":
                raise RuntimeError("synthetic-private-error")
            if self.outcome == "llm":
                raise LLMUnavailableError(model="synthetic", reason="unavailable")
        return AnalysisResult(status="answered", answer="Synthetic result")


def test_busy_response_matches_shared_fixture_and_preserves_validation_order():
    fixture = json.loads((Path(__file__).resolve().parents[2] /
        "tests/contracts/fixtures/chat_error_429.json").read_text(encoding="utf-8"))

    async def run():
        agent = ControlledAgent()
        app = make_app(agent)
        async with app.router.lifespan_context(app):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                first = asyncio.create_task(client.post("/api/chat", json=fixture["request"]))
                try:
                    await asyncio.wait_for(agent.started.wait(), 2)
                    for _ in range(3):
                        response = await asyncio.wait_for(client.post("/api/chat", json=fixture["request"]), 1)
                        assert response.status_code == fixture["http_status"]
                        body = response.json()
                        assert UUID(body["trace_id"]).version == 4
                        assert response.headers["x-trace-id"] == body["trace_id"]
                        assert {**body, "trace_id": fixture["response"]["trace_id"]} == fixture["response"]
                    assert agent.calls == 1
                    assert not first.done()
                    assert (await client.post("/api/chat", content="bad")).status_code == 415
                    assert (await client.post("/api/chat", json={})).status_code == 422
                    assert (await client.post("/api/chat", json={"question": "?", "namespace": "other"})).status_code == 403
                    assert (await client.get("/healthz")).status_code == 200
                    assert (await client.get("/api/config")).json() == {"target_namespace": "demo"}
                    assert agent.calls == 1
                finally:
                    agent.finish.set()
                    await first
                assert first.result().status_code == 200
                assert (await client.post("/api/chat", json=fixture["request"])).status_code == 200
                assert agent.calls == 2
    asyncio.run(run())


@pytest.mark.parametrize("outcome,status", [("error", 500), ("llm", 502), ("timeout", 504), ("cancel", None)])
def test_slot_released_after_failure_timeout_or_cancellation(outcome, status):
    async def run():
        agent = ControlledAgent(outcome)
        app = make_app(agent, timeout=0.05 if outcome == "timeout" else 5)
        payload = {"question": "?", "namespace": "demo"}
        async with app.router.lifespan_context(app):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                first = asyncio.create_task(client.post("/api/chat", json=payload))
                await asyncio.wait_for(agent.started.wait(), 2)
                if outcome == "cancel":
                    first.cancel()
                    with pytest.raises(asyncio.CancelledError):
                        await first
                else:
                    if outcome != "timeout":
                        agent.finish.set()
                    response = await asyncio.wait_for(first, 2)
                    assert response.status_code == status
                assert (await client.post("/api/chat", json=payload)).status_code == 200
                assert agent.calls == 2
    asyncio.run(run())
