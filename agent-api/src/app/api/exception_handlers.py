"""One safe error envelope for request, routing and execution failures."""
from fastapi import Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException

from app.api.schemas.chat import ErrorDetail, ErrorResponse

ERRORS = {
    403: ("FORBIDDEN_NAMESPACE", "허용되지 않은 Namespace입니다."),
    404: ("NOT_FOUND", "요청한 API 경로를 찾을 수 없습니다."),
    405: ("METHOD_NOT_ALLOWED", "지원하지 않는 HTTP 메서드입니다."),
    415: ("UNSUPPORTED_MEDIA_TYPE", "Content-Type은 application/json이어야 합니다."),
    422: ("VALIDATION_ERROR", "요청 데이터 형식이 올바르지 않습니다."),
    500: ("INTERNAL_ERROR", "분석 요청을 처리하지 못했습니다."),
    502: ("LLM_UNAVAILABLE", "AI 분석 서비스를 사용할 수 없습니다."),
    503: ("MCP_UNAVAILABLE", "Kubernetes 조회 서비스를 사용할 수 없습니다."),
    504: ("REQUEST_TIMEOUT", "분석 요청 제한 시간을 초과했습니다."),
}


def error_response(request: Request, status: int, *, headers=None) -> JSONResponse:
    code, message = ERRORS.get(status, ERRORS[500])
    progress = request.state.progress
    body = ErrorResponse(
        trace_id=request.state.trace_id,
        answer="JSON 형식의 요청만 지원합니다." if status == 415 else message,
        evidence=progress.evidence if status >= 500 else [],
        tool_calls=progress.tool_calls if status >= 500 else [],
        error=ErrorDetail(code=code, message=message),
    )
    return JSONResponse(
        status_code=status, content=body.model_dump(mode="json"), headers=headers,
    )


async def request_validation_error_handler(
    request: Request, exc: RequestValidationError
) -> JSONResponse:
    # Never expose/log exc.body, exc.errors(), or arbitrary exception text.
    return error_response(request, 422)


async def http_error_handler(request: Request, exc: HTTPException) -> JSONResponse:
    # Retain protocol metadata, not arbitrary exception headers or details.
    headers = {}
    if exc.status_code == 405 and exc.headers:
        headers = {key: value for key, value in exc.headers.items() if key.lower() == "allow"}
    return error_response(request, exc.status_code, headers=headers)
