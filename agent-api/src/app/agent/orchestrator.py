"""Bounded, request-local LLM/Tool loop with injectable external boundaries."""

import asyncio
import json
from copy import deepcopy
from datetime import datetime, timezone
from typing import Protocol

from app.agent.schemas import AnalysisProgress, AnalysisResult, ToolCall
from app.agent.ports import (
    ConservativeResultPolicy, MCPClient, Observation, RejectedToolCall,
    ResultPolicy, StopReason, ToolAdapter,
)
from app.agent.prompts import SYSTEM_PROMPT
from app.core.config import Settings
from app.core.exception.exceptions import (
    ForbiddenNamespaceError, InternalError, MCPUnavailableError, RequestTimeoutError,
)
from app.llm.client import LLMClient


ALLOWED_TOOLS = frozenset({
    "list_pods", "get_pod", "get_pod_logs", "list_events", "get_deployment", "get_replicasets",
})


class AgentOrchestrator(Protocol):
    async def analyze(
        self, *, question: str, namespace: str, trace_id: str, progress: AnalysisProgress
    ) -> AnalysisResult: ...


class UnavailableOrchestrator:
    async def analyze(
        self, *, question: str, namespace: str, trace_id: str, progress: AnalysisProgress
    ) -> AnalysisResult:
        raise InternalError(operation="orchestrator_not_configured")


class LoopOrchestrator(AgentOrchestrator):
    def __init__(
        self, *, settings: Settings, llm: LLMClient, mcp: MCPClient,
        adapter: ToolAdapter, result_policy: ResultPolicy | None = None,
    ) -> None:
        self.settings = settings
        self.llm = llm
        self.mcp = mcp
        self.adapter = adapter
        self.result_policy = result_policy or ConservativeResultPolicy()

    async def analyze(self, *, question, namespace, trace_id, progress) -> AnalysisResult:
        if namespace != self.settings.target_namespace:
            raise ForbiddenNamespaceError(
                requested_namespace=namespace, allowed_namespace=self.settings.target_namespace,
            )
        deadline = asyncio.timeout(self.settings.agent_request_timeout_seconds)
        try:
            async with deadline:
                return await self._run(question, namespace, progress, deadline.when())
        except TimeoutError as exc:
            if deadline.expired():
                raise RequestTimeoutError(
                    timeout_seconds=self.settings.agent_request_timeout_seconds,
                ) from exc
            raise

    async def _run(self, question, namespace, progress, expires_at):
        discovered = await self.mcp.list_tools()
        discovered = [tool for tool in discovered if tool.get("name") in ALLOWED_TOOLS]
        tools = self.adapter.definitions(discovered)
        names = {tool["name"] for tool in discovered}
        definitions = {tool["name"]: tool for tool in tools}
        if (len(definitions) != len(tools) or len(names) != len(discovered)
                or any(tool.get("type") != "function" or tool["name"] not in names for tool in tools)):
            raise InternalError(operation="invalid_tool_definitions")
        history = [{"role": "user", "content": json.dumps(
            {"question": question, "namespace": namespace}, ensure_ascii=False,
        )}]
        observations: list[Observation] = []
        attempts = 0
        seen_ids: set[str] = set()

        def finish(reason: StopReason, response=None):
            result = self.result_policy.finish(
                question=question, observations=deepcopy(observations), response=response, reason=reason,
            )
            # The policy cannot fabricate execution history or add unobserved evidence here.
            return AnalysisResult(
                status=result.status, answer=result.answer,
                evidence=deepcopy(progress.evidence), tool_calls=deepcopy(progress.tool_calls),
            )

        for _ in range(self.settings.agent_max_llm_calls):
            remaining = expires_at - asyncio.get_running_loop().time()
            if remaining <= 0:
                raise RequestTimeoutError(timeout_seconds=self.settings.agent_request_timeout_seconds)
            response = await self.llm.generate(
                instructions=SYSTEM_PROMPT, input_items=deepcopy(history),
                tools=deepcopy(tools), timeout_seconds=remaining,
            )
            if not response.function_calls:
                return finish("final", response)
            history.extend(deepcopy(response.output_items))
            for call in response.function_calls:
                if not call.call_id or call.call_id in seen_ids:
                    raise InternalError(operation="duplicate_or_missing_call_id")
                seen_ids.add(call.call_id)
                if attempts >= self.settings.agent_max_mcp_calls:
                    return finish("mcp_limit")
                try:
                    if call.name not in definitions:
                        raise RejectedToolCall()
                    arguments = self.adapter.arguments(call, deepcopy(definitions[call.name]))
                    if arguments.get("namespace") != namespace:
                        raise RejectedToolCall()
                except RejectedToolCall:
                    payload = self._failure(namespace, "INVALID_ARGUMENT", "Tool 요청이 거부되었습니다.")
                else:
                    attempts += 1
                    entry = ToolCall(tool=call.name, status="error")
                    progress.tool_calls.append(entry)
                    try:
                        async with asyncio.timeout(self.settings.mcp_tool_timeout_seconds):
                            raw = await self.mcp.call_tool(call.name, deepcopy(arguments))
                    except TimeoutError:
                        payload = self._failure(namespace, "TIMEOUT", "Tool 조회 시간이 초과되었습니다.")
                    else:
                        payload = self.adapter.payload(
                            raw, namespace=namespace, tool=call.name, arguments=deepcopy(arguments),
                        )
                    if payload.get("ok") is True:
                        entry.status = "success"
                    elif payload.get("ok") is not False:
                        raise MCPUnavailableError(operation="call_tool", reason="invalid_payload")
                    observation = Observation(call.call_id, call.name, deepcopy(arguments), deepcopy(payload))
                    observations.append(observation)
                    if payload["ok"]:
                        facts = self.result_policy.evidence(deepcopy(observation))
                        progress.evidence.extend(facts)
                        # Internal LLM context only; retain the original MCP observation.
                        payload = {**payload, "verified_evidence": [
                            {**fact.model_dump(), "citation": {
                                "call_id": call.call_id, "evidence_index": index,
                            }} for index, fact in enumerate(facts)
                        ]}
                history.append({
                    "type": "function_call_output", "call_id": call.call_id,
                    "output": json.dumps(payload, ensure_ascii=False, allow_nan=False),
                })
                if attempts >= self.settings.agent_max_mcp_calls:
                    return finish("mcp_limit")
        return finish("llm_limit")

    @staticmethod
    def _failure(namespace, code, message):
        return {
            "schema_version": "1.0", "ok": False,
            "observed_at": datetime.now(timezone.utc).isoformat(), "namespace": namespace,
            "error": {"code": code, "message": message},
        }
