"""Validate HTTP input and delegate to the Agent."""
import asyncio
from typing import Annotated
from fastapi import APIRouter, Depends, Request
from app.agent.orchestrator import AgentOrchestrator
from app.api.dependencies import get_orchestrator, get_settings, get_trace_id
from app.api.routing import JsonContentTypeRoute
from app.api.schemas.chat import ChatRequest, ChatResponse
from app.core.config import Settings
from app.core.exception.responses import CHAT_ERROR_RESPONSES
from app.core.exception.exceptions import (
    CopilotError, ForbiddenNamespaceError, InternalError, RequestTimeoutError,
    TooManyRequestsError,
)

router = APIRouter(route_class=JsonContentTypeRoute)


@router.post(
    "/api/chat", response_model=ChatResponse,
    responses=CHAT_ERROR_RESPONSES,
)
async def chat(
    body: ChatRequest,
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
    orchestrator: Annotated[AgentOrchestrator, Depends(get_orchestrator)],
    trace_id: Annotated[str, Depends(get_trace_id)],
) -> ChatResponse:

    # namespace 검증
    if body.namespace != settings.target_namespace:
        raise ForbiddenNamespaceError(
            requested_namespace=body.namespace, allowed_namespace=settings.target_namespace,
        )

    # timeout 검증
    deadline = asyncio.timeout(settings.agent_request_timeout_seconds)
    # Atomic, non-blocking admission: never queue another analysis.
    slot = request.app.state.analysis_slot
    if not slot.acquire(blocking=False):
        raise TooManyRequestsError()
    try:
        async with deadline:
            #Agent의 실행과 결과 처리
            result = await orchestrator.analyze(
                question=body.question, namespace=body.namespace, trace_id=trace_id,
                progress=request.state.progress,
            )
            if result.status == "error":
                # Only the explicitly verified progress journal is trusted on failure.
                raise InternalError(operation="analyze")
            return ChatResponse.model_validate({**result.model_dump(), "trace_id": trace_id})
    except TimeoutError as exc:
        if deadline.expired():
            raise RequestTimeoutError(
                timeout_seconds=settings.agent_request_timeout_seconds,
            ) from exc
        raise InternalError(operation="chat") from exc
    except CopilotError:
        raise
    except Exception as exc:
        raise InternalError(operation="chat") from exc
    finally:
        # Also runs for cancellation and timeout, after runtime cleanup.
        slot.release()
