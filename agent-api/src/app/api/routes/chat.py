"""Validate HTTP input and delegate to the Agent."""
import asyncio
from typing import Annotated
from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse
from app.agent.orchestrator import AgentOrchestrator
from app.api.dependencies import get_orchestrator, get_settings, get_trace_id
from app.api.exception_handlers import error_response
from app.api.routing import JsonContentTypeRoute
from app.api.schemas.chat import ChatRequest, ChatResponse, ErrorResponse
from app.core.config import Settings
from app.core.exceptions import RequestTimeoutError

router = APIRouter(route_class=JsonContentTypeRoute)


@router.post(
    "/api/chat", response_model=ChatResponse,
    responses={code: {"model": ErrorResponse} for code in (403, 404, 405, 415, 422, 500, 502, 503, 504)},
)
async def chat(
    body: ChatRequest,
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
    orchestrator: Annotated[AgentOrchestrator, Depends(get_orchestrator)],
    trace_id: Annotated[str, Depends(get_trace_id)],
) -> ChatResponse | JSONResponse:
    if body.namespace != settings.target_namespace:
        return error_response(request, 403)
    deadline = asyncio.timeout(settings.agent_request_timeout_seconds)
    try:
        async with deadline:
            result = await orchestrator.analyze(
                question=body.question, namespace=body.namespace, trace_id=trace_id,
                progress=request.state.progress,
            )
            if result.status == "error":
                # Untyped Agent failures are internal errors, not assumed LLM failures.
                if result.evidence:
                    request.state.progress.evidence = list(result.evidence)
                if result.tool_calls:
                    request.state.progress.tool_calls = list(result.tool_calls)
                return error_response(request, 500)
            return ChatResponse.model_validate({**result.model_dump(), "trace_id": trace_id})
    except TimeoutError as exc:
        if deadline.expired():
            raise RequestTimeoutError from exc
        # An individual operation timeout is not the overall request deadline.
        raise
