"""Frontend contract models."""
from typing import Annotated
from pydantic import BaseModel, Field, StrictStr, field_validator
from app.agent.schemas import AnalysisResult


class ChatRequest(BaseModel):
    question: Annotated[StrictStr, Field(min_length=1, max_length=1000)]
    namespace: StrictStr

    @field_validator("question")
    @classmethod
    def require_non_whitespace(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Question must contain non-whitespace characters")
        return value


class ChatResponse(AnalysisResult):
    trace_id: str
