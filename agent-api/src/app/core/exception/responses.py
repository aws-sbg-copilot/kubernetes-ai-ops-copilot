"""Shared HTTP error mapping and OpenAPI response definitions."""
from app.core.exception.schemas import ErrorResponse
from app.core.exception.exceptions import (
    ForbiddenNamespaceError, InternalError, LLMUnavailableError,
    MCPUnavailableError, MethodNotAllowedError, RequestTimeoutError,
    RequestValidationError, RouteNotFoundError, UnsupportedMediaTypeError,
    TooManyRequestsError,
)

ERROR_TYPES = {
    403: ForbiddenNamespaceError,
    404: RouteNotFoundError,
    405: MethodNotAllowedError,
    415: UnsupportedMediaTypeError,
    422: RequestValidationError,
    429: TooManyRequestsError,
    500: InternalError,
    502: LLMUnavailableError,
    503: MCPUnavailableError,
    504: RequestTimeoutError,
}

CHAT_ERROR_RESPONSES = {
    status: {
        "model": ErrorResponse,
        "description": f"{error_type.code}: {error_type.message}",
    }
    for status, error_type in ERROR_TYPES.items()
}
