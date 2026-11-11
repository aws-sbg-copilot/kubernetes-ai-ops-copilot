"""Injectable boundary; the LLM/MCP execution loop is not implemented yet."""

from typing import Protocol

from app.agent.schemas import AnalysisProgress, AnalysisResult


class AgentOrchestrator(Protocol):
    async def analyze(
        self, *, question: str, namespace: str, trace_id: str, progress: AnalysisProgress
    ) -> AnalysisResult: ...


class UnavailableOrchestrator:
    async def analyze(
        self, *, question: str, namespace: str, trace_id: str, progress: AnalysisProgress
    ) -> AnalysisResult:
        raise NotImplementedError
