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
    answer: str = Field(min_length=1)
    evidence: list[Evidence] = Field(default_factory=list)
    tool_calls: list[ToolCall] = Field(default_factory=list)


class AnalysisProgress(BaseModel):
    """Per-request journal. Only append verified, safe evidence and actual calls.

    The Agent/Evidence layer verifies provenance before adding evidence here.
    Never store raw LLM claims or unmasked logs. Do not share between requests.
    """

    evidence: list[Evidence] = Field(default_factory=list)
    tool_calls: list[ToolCall] = Field(default_factory=list)
