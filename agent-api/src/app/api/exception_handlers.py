"""Safe HTTP error responses without echoing request contents."""
from fastapi import Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app.api.schemas.chat import ValidationErrorDetail, ValidationErrorResponse


async def request_validation_error_handler(
    request: Request, exc: RequestValidationError
) -> JSONResponse:
    message = "요청 데이터 형식이 올바르지 않습니다."
    body = ValidationErrorResponse(
        trace_id=request.state.trace_id,
        answer=message,
        error=ValidationErrorDetail(message=message),
    )
    # Validation errors can contain the original body and sensitive input values.
    # Never serialize or log exc.body or exc.errors() here.
    return JSONResponse(status_code=422, content=body.model_dump(mode="json"))
