"""Validate HTTP input and delegate to the Agent."""
import asyncio
import logging
from typing import Annotated
from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
from app.agent.orchestrator import AgentOrchestrator
from app.api.dependencies import get_orchestrator, get_settings, get_trace_id
from app.api.routing import JsonContentTypeRoute
from app.api.schemas.chat import (
    ChatRequest, ChatResponse, UnsupportedMediaTypeResponse, ValidationErrorResponse,
)
from app.core.config import Settings
from app.core.exceptions import AgentUnavailableError

router = APIRouter(route_class=JsonContentTypeRoute)
logger = logging.getLogger(__name__)


def error_response(code: int, trace_id: str, message: str) -> JSONResponse:
    body = ChatResponse(trace_id=trace_id, status="error", answer=message)
    return JSONResponse(status_code=code, content=body.model_dump(mode="json"))


@router.post(
    "/api/chat", response_model=ChatResponse,
    responses={
        **{code: {"model": ChatResponse} for code in (403, 500, 502, 503, 504)},
        415: {"model": UnsupportedMediaTypeResponse, "description": "JSON Content-Type required"},
        422: {"model": ValidationErrorResponse, "description": "Invalid request data"},
    },
)
async def chat(
    body: ChatRequest,
    settings: Annotated[Settings, Depends(get_settings)],
    orchestrator: Annotated[AgentOrchestrator, Depends(get_orchestrator)],
    trace_id: Annotated[str, Depends(get_trace_id)],
) -> ChatResponse | JSONResponse:
    if body.namespace != settings.target_namespace:
        return error_response(403, trace_id, "허용되지 않은 Namespace입니다.")
    try:
        async with asyncio.timeout(settings.agent_request_timeout_seconds):
            result = await orchestrator.analyze(
                question=body.question, namespace=body.namespace, trace_id=trace_id
            )
            response = ChatResponse.model_validate(
                {**result.model_dump(), "trace_id": trace_id}
            )
        if response.status == "error":
            return JSONResponse(status_code=502, content=response.model_dump(mode="json"))
        return response
    except AgentUnavailableError:
        return error_response(503, trace_id, "분석 서비스를 사용할 수 없습니다.")
    except TimeoutError:
        return error_response(504, trace_id, "분석 요청 제한 시간을 초과했습니다.")
    except Exception:
        # Never log exception text, request data, or upstream credentials.
        logger.error("Agent request failed trace_id=%s", trace_id)
        return error_response(500, trace_id, "분석 요청을 처리하지 못했습니다.")
