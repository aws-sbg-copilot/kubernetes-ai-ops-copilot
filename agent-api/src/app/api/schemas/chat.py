"""Frontend request and success response models."""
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
