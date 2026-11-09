"""Frontend contract models."""
from typing import Annotated, Literal
from pydantic import BaseModel, Field, StrictStr, field_validator
from app.agent.schemas import AnalysisResult


class ChatRequest(BaseModel):
    question: Annotated[StrictStr, Field(min_length=1, max_length=1000)]
    namespace: StrictStr

    @field_validator("question", mode="before")
    @classmethod
    def strip_question(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value


class ChatResponse(AnalysisResult):
    trace_id: str


class ValidationErrorDetail(BaseModel):
    code: Literal["VALIDATION_ERROR"] = "VALIDATION_ERROR"
    message: str


class ValidationErrorResponse(ChatResponse):
    status: Literal["error"] = "error"
    error: ValidationErrorDetail


class UnsupportedMediaTypeDetail(BaseModel):
    code: Literal["UNSUPPORTED_MEDIA_TYPE"] = "UNSUPPORTED_MEDIA_TYPE"
    message: str


class UnsupportedMediaTypeResponse(ChatResponse):
    status: Literal["error"] = "error"
    error: UnsupportedMediaTypeDetail
