"""Convert application and framework exceptions to the shared HTTP contract."""
import logging
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError as FastAPIValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException

from app.agent.schemas import AnalysisProgress
from app.api.schemas.chat import ErrorDetail, ErrorResponse
from app.core.exception.exceptions import (
    CopilotError, ForbiddenNamespaceError, InternalError, LLMUnavailableError,
    MCPUnavailableError, MethodNotAllowedError, RequestTimeoutError,
    RequestValidationError, RouteNotFoundError, UnsupportedMediaTypeError,
)

logger = logging.getLogger(__name__)
ERROR_TYPES = {
    403: ForbiddenNamespaceError,
    404: RouteNotFoundError,
    405: MethodNotAllowedError,
    415: UnsupportedMediaTypeError,
    422: RequestValidationError,
    500: InternalError,
    502: LLMUnavailableError,
    503: MCPUnavailableError,
    504: RequestTimeoutError,
}


def _response(request: Request, status: int, exc: Exception, *, headers=None) -> JSONResponse:
    error_type = ERROR_TYPES[status]
    trace_id = getattr(request.state, "trace_id", None) or str(uuid4())
    request.state.trace_id = trace_id
    progress = getattr(request.state, "progress", None) or AnalysisProgress()
    body = ErrorResponse(
        trace_id=trace_id,
        answer="JSON 형식의 요청만 지원합니다." if status == 415 else error_type.message,
        evidence=progress.evidence if status >= 500 else [],
        tool_calls=progress.tool_calls if status >= 500 else [],
        error=ErrorDetail(code=error_type.code, message=error_type.message),
    )
    # Log correlation and exception types, never raw messages, inputs or context.
    logger.log(
        logging.ERROR if status >= 500 else logging.WARNING,
        "request_failed trace_id=%s code=%s status=%s exception=%s cause=%s",
        trace_id, error_type.code, status, type(exc).__name__,
        type(exc.__cause__).__name__ if exc.__cause__ is not None else "none",
    )
    return JSONResponse(
        status_code=status, content=body.model_dump(mode="json"),
        headers={**(headers or {}), "X-Trace-ID": trace_id},
    )


async def copilot_error_handler(request: Request, exc: CopilotError) -> JSONResponse:
    status = next(
        (status for status, error_type in ERROR_TYPES.items() if isinstance(exc, error_type)),
        500,
    )
    headers = None
    if isinstance(exc, MethodNotAllowedError):
        headers = {"Allow": ", ".join(exc.allowed_methods)}
    return _response(request, status, exc, headers=headers)


async def validation_error_handler(request: Request, exc: FastAPIValidationError) -> JSONResponse:
    return _response(request, 422, exc)


async def http_error_handler(request: Request, exc: HTTPException) -> JSONResponse:
    # Only documented statuses are mapped; unknown HTTP failures are internal errors.
    status = exc.status_code if exc.status_code in ERROR_TYPES else 500
    headers = {
        key: value for key, value in (exc.headers or {}).items()
        if status == 405 and key.lower() == "allow"
    }
    return _response(request, status, exc, headers=headers)


async def unexpected_error_handler(request: Request, exc: Exception) -> JSONResponse:
    return _response(request, 500, exc)


def register_exception_handlers(application: FastAPI) -> None:
    application.add_exception_handler(CopilotError, copilot_error_handler)
    application.add_exception_handler(FastAPIValidationError, validation_error_handler)
    application.add_exception_handler(HTTPException, http_error_handler)
    application.add_exception_handler(Exception, unexpected_error_handler)
