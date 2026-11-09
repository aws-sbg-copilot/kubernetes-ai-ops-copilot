"""Frontend request and separate success/error response models."""
from typing import Annotated, Literal
from pydantic import BaseModel, ConfigDict, Field, StrictStr, field_validator
from app.agent.schemas import AnalysisResult


class ChatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    question: Annotated[StrictStr, Field(min_length=1, max_length=1000)]
    namespace: StrictStr

    @field_validator("question", mode="before")
    @classmethod
    def strip_question(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class ChatResponse(AnalysisResult):
    status: Literal["answered", "insufficient_evidence"]
    trace_id: str


class ErrorDetail(BaseModel):
    code: Literal[
        "FORBIDDEN_NAMESPACE", "NOT_FOUND", "METHOD_NOT_ALLOWED",
        "UNSUPPORTED_MEDIA_TYPE", "VALIDATION_ERROR", "INTERNAL_ERROR",
        "LLM_UNAVAILABLE", "MCP_UNAVAILABLE", "REQUEST_TIMEOUT",
    ]
    message: str = Field(min_length=1)


class ErrorResponse(AnalysisResult):
    trace_id: str
    status: Literal["error"] = "error"
    error: ErrorDetail
