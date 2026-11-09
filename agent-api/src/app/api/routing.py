"""Content-Type enforcement before FastAPI parses the request body."""
from collections.abc import Awaitable, Callable
from fastapi import Request, Response
from fastapi.routing import APIRoute
from app.api.exception_handlers import error_response


class JsonContentTypeRoute(APIRoute):
    def get_route_handler(self) -> Callable[[Request], Awaitable[Response]]:
        original_handler = super().get_route_handler()

        async def require_json(request: Request) -> Response:
            content_types = request.headers.getlist("content-type")
            if (
                len(content_types) != 1
                or content_types[0].split(";", 1)[0].strip().lower() != "application/json"
            ):
                return error_response(request, 415)
            return await original_handler(request)

        return require_json
