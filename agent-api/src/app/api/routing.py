"""Reject unsupported media types before parsing the chat request body."""
from fastapi import Request
from fastapi.routing import APIRoute

from app.core.exception.exceptions import UnsupportedMediaTypeError


class JsonContentTypeRoute(APIRoute):
    def get_route_handler(self):
        original_handler = super().get_route_handler()

        async def require_json(request: Request):
            content_types = tuple(request.headers.getlist("content-type"))
            if (
                len(content_types) != 1
                or content_types[0].split(";", 1)[0].strip().lower() != "application/json"
            ):
                raise UnsupportedMediaTypeError(content_types=content_types)
            return await original_handler(request)

        return require_json
