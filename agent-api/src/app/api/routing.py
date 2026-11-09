"""Content-Type enforcement before FastAPI parses the request body."""
from collections.abc import Awaitable, Callable

from fastapi import Request, Response
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute

from app.api.schemas.chat import UnsupportedMediaTypeDetail, UnsupportedMediaTypeResponse


class JsonContentTypeRoute(APIRoute):
    def get_route_handler(self) -> Callable[[Request], Awaitable[Response]]:
        original_handler = super().get_route_handler()

        async def require_json(request: Request) -> Response:
            content_types = request.headers.getlist("content-type")
            if (
                len(content_types) != 1
                or content_types[0].split(";", 1)[0].strip().lower() != "application/json"
            ):
                body = UnsupportedMediaTypeResponse(
                    trace_id=request.state.trace_id,
                    answer="JSON 형식의 요청만 지원합니다.",
                    error=UnsupportedMediaTypeDetail(
                        message="Content-Type은 application/json이어야 합니다."
                    ),
                )
                return JSONResponse(status_code=415, content=body.model_dump(mode="json"))
            return await original_handler(request)

        return require_json
