"""Shared HTTP error response models."""
from typing import Literal

from pydantic import BaseModel, Field

from app.agent.schemas import AnalysisResult


class ErrorDetail(BaseModel):
    code: Literal[
        "FORBIDDEN_NAMESPACE", "NOT_FOUND", "METHOD_NOT_ALLOWED",
        "UNSUPPORTED_MEDIA_TYPE", "VALIDATION_ERROR", "INTERNAL_ERROR",
        "LLM_UNAVAILABLE", "MCP_UNAVAILABLE", "REQUEST_TIMEOUT",
        "TOO_MANY_REQUESTS",
    ]
    message: str = Field(min_length=1)


class ErrorResponse(AnalysisResult):
    trace_id: str
    status: Literal["error"] = "error"
    error: ErrorDetail
