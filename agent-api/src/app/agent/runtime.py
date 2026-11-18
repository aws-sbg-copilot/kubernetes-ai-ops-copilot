"""Compose real dependencies per analysis; constructing the runtime performs no I/O."""

from app.agent.orchestrator import LoopOrchestrator
from app.agent.schemas import AnalysisProgress, AnalysisResult
from app.core.config import Settings
from app.core.exception.exceptions import ForbiddenNamespaceError, LLMUnavailableError
from app.llm.client import OpenAILLMClient
from app.mcp.client import StreamableMCPClient
from app.tool_adapter.adapter import KubernetesToolAdapter


class RuntimeOrchestrator:
    """Application-scoped settings, request-scoped clients and tool registries.

    The HTTP route's deadline includes construction, analysis and cleanup.
    Injected test orchestrators remain owned by their injector.
    """

    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    async def analyze(
        self, *, question: str, namespace: str, trace_id: str, progress: AnalysisProgress,
    ) -> AnalysisResult:
        if namespace != self._settings.target_namespace:
            raise ForbiddenNamespaceError(
                requested_namespace=namespace, allowed_namespace=self._settings.target_namespace,
            )
        if self._settings.openai_api_key is None:
            raise LLMUnavailableError(model=self._settings.llm_model, reason="missing_api_key")
        async with OpenAILLMClient(self._settings) as llm:
            loop = LoopOrchestrator(
                settings=self._settings, llm=llm,
                mcp=StreamableMCPClient(self._settings),
                adapter=KubernetesToolAdapter(self._settings),
            )
            return await loop.analyze(
                question=question, namespace=namespace, trace_id=trace_id, progress=progress,
            )
