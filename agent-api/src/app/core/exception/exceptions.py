"""Application exceptions, independent of HTTP handler implementation.

Context attributes are internal diagnostic data, not public response fields.
Do not pass credentials, request bodies or raw upstream messages. Preserve an
upstream exception with ``raise ... from exc`` instead.
"""

from typing import ClassVar


class CopilotError(Exception):
    """Common catch boundary with a stable code and public-safe message."""

    code: ClassVar[str] = "INTERNAL_ERROR"
    message: ClassVar[str] = "분석 요청을 처리하지 못했습니다."

    def __init__(self) -> None:
        super().__init__(self.message)


class ForbiddenNamespaceError(CopilotError):
    code = "FORBIDDEN_NAMESPACE"
    message = "허용되지 않은 Namespace입니다."

    def __init__(self, *, requested_namespace: str, allowed_namespace: str) -> None:
        self.requested_namespace = requested_namespace
        self.allowed_namespace = allowed_namespace
        super().__init__()


class RouteNotFoundError(CopilotError):
    """An HTTP route was not found; not a missing Kubernetes resource."""

    code = "NOT_FOUND"
    message = "요청한 API 경로를 찾을 수 없습니다."

    def __init__(self, *, path: str) -> None:
        self.path = path
        super().__init__()


class MethodNotAllowedError(CopilotError):
    code = "METHOD_NOT_ALLOWED"
    message = "지원하지 않는 HTTP 메서드입니다."

    def __init__(self, *, method: str, path: str, allowed_methods: tuple[str, ...]) -> None:
        self.method = method
        self.path = path
        self.allowed_methods = allowed_methods
        super().__init__()


class UnsupportedMediaTypeError(CopilotError):
    code = "UNSUPPORTED_MEDIA_TYPE"
    message = "Content-Type은 application/json이어야 합니다."

    def __init__(self, *, content_types: tuple[str, ...]) -> None:
        # Empty tuple represents a missing header; retain duplicates for diagnosis.
        self.content_types = content_types
        super().__init__()


class RequestValidationError(CopilotError):
    """Input rejection context without retaining the rejected input value."""

    code = "VALIDATION_ERROR"
    message = "요청 데이터 형식이 올바르지 않습니다."

    def __init__(self, *, field: str, reason: str) -> None:
        self.field = field
        self.reason = reason
        super().__init__()


class TooManyRequestsError(CopilotError):
    """Another analysis already occupies this application's single slot."""

    code = "TOO_MANY_REQUESTS"
    message = "다른 분석을 처리 중입니다. 잠시 후 다시 시도해주세요."


class InternalError(CopilotError):
    def __init__(self, *, operation: str) -> None:
        self.operation = operation
        super().__init__()


class LLMUnavailableError(CopilotError):
    code = "LLM_UNAVAILABLE"
    message = "AI 분석 서비스를 사용할 수 없습니다."

    def __init__(self, *, model: str, reason: str) -> None:
        self.model = model
        self.reason = reason
        super().__init__()


class MCPUnavailableError(CopilotError):
    """Service unavailability, not an individual Tool's unsuccessful result."""

    code = "MCP_UNAVAILABLE"
    message = "Kubernetes 조회 서비스를 사용할 수 없습니다."

    def __init__(self, *, operation: str, reason: str) -> None:
        self.operation = operation
        self.reason = reason
        super().__init__()


class RequestTimeoutError(CopilotError):
    """Overall request deadline, not an individual Tool timeout."""

    code = "REQUEST_TIMEOUT"
    message = "분석 요청 제한 시간을 초과했습니다."

    def __init__(self, *, timeout_seconds: float) -> None:
        self.timeout_seconds = timeout_seconds
        super().__init__()
