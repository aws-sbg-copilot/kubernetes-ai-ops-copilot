"""Validated Agent output shared with the HTTP boundary."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class Evidence(BaseModel):
    model_config = ConfigDict(strict=True, allow_inf_nan=False)

    tool: str
    resource: str
    field: str
    value: str | int | float | bool | None


class ToolCall(BaseModel):
    tool: str
    status: Literal["success", "error"]


class AnalysisResult(BaseModel):
    """The Orchestrator must verify evidence against observed Tool results."""

    status: Literal["answered", "insufficient_evidence", "error"]
    answer: str
    evidence: list[Evidence] = Field(default_factory=list)
    tool_calls: list[ToolCall] = Field(default_factory=list)
