"""Injection boundaries for modules that are implemented independently of the loop."""

from dataclasses import dataclass
from typing import Any, Literal, Protocol

from openai.types.responses.function_tool_param import FunctionToolParam

from app.agent.schemas import AnalysisResult, Evidence
from app.llm.schemas import FunctionCall, LLMResult


class RejectedToolCall(ValueError):
    """Adapter rejected untrusted arguments; never expose the exception text."""


@dataclass(frozen=True)
class Observation:
    call_id: str
    tool: str
    arguments: dict[str, Any]
    payload: dict[str, Any]


class MCPClient(Protocol):
    """Concrete implementation owns SDK transport, not the Agent."""

    async def list_tools(self) -> list[dict[str, Any]]: ...

    async def call_tool(self, name: str, arguments: dict[str, Any]) -> object: ...


class ToolAdapter(Protocol):
    def definitions(self, discovered: list[dict[str, Any]]) -> list[FunctionToolParam]: ...

    def arguments(self, call: FunctionCall, definition: FunctionToolParam) -> dict[str, Any]:
        """Parse JSON and validate against the complete discovered input schema.

        Raise RejectedToolCall on invalid input; do not invent required arguments.
        """
        ...

    def payload(self, raw: object, *, namespace: str, tool: str,
                arguments: dict[str, Any]) -> dict[str, Any]:
        """Validate the envelope and tool-specific data against the original arguments.

        Mask sensitive data and bound size. Return the complete JSON-serializable
        envelope, not just data. The loop retains call_id; no last-call state here.
        """
        ...


StopReason = Literal["final", "llm_limit", "mcp_limit"]


class ResultPolicy(Protocol):
    """Evidence layer: implementations must be stateless across requests."""

    def evidence(self, observation: Observation) -> list[Evidence]:
        """Only verified field/value pairs from this exact observation."""
        ...

    def finish(
        self, *, question: str, observations: list[Observation],
        response: LLMResult | None, reason: StopReason,
    ) -> AnalysisResult:
        """Validate final claims or compose a deterministic limit fallback; no LLM calls."""
        ...


class ConservativeResultPolicy(ResultPolicy):
    """Extract observed evidence and validate final diagnosis references."""

    def evidence(self, observation: Observation) -> list[Evidence]:
        from app.evidence.builder import EvidenceBuilder

        return EvidenceBuilder().build(observation)

    def finish(self, *, question, observations, response, reason) -> AnalysisResult:
        from app.agent.result_policy import finish_diagnosis

        return finish_diagnosis(observations=observations, response=response, reason=reason)
