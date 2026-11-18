"""Validate final LLM output and its references without additional model calls.

Reference validation proves provenance, not semantic correctness of arbitrary prose.
The prompt remains responsible for separating observations and hypotheses.
"""
import json
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.agent.schemas import AnalysisResult
from app.evidence.builder import EvidenceBuilder
from app.tool_adapter.sanitizer import mask


class Citation(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    call_id: str = Field(min_length=1)
    evidence_index: int = Field(ge=0)


class Diagnosis(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    status: Literal["answered", "insufficient_evidence"]
    answer: str = Field(min_length=1, max_length=8000)
    citations: list[Citation] = Field(max_length=100)


def _unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate key")
        result[key] = value
    return result


def finish_diagnosis(*, observations, response, reason) -> AnalysisResult:
    def fallback(message):
        return AnalysisResult(status="insufficient_evidence", answer=message)

    if reason != "final":
        return fallback("실행 횟수 제한에 도달해 진단을 완료하지 못했습니다. 관측된 근거를 확인하고 질문 범위를 좁혀 다시 조회해 주세요.")
    if response is None or response.refusals or response.function_calls:
        return fallback("LLM의 최종 진단 응답을 확보하지 못했습니다. 관측된 근거를 확인해 주세요.")
    try:
        if len(response.text) > 32000:
            raise ValueError("Oversized response")
        diagnosis = Diagnosis.model_validate(json.loads(response.text, object_pairs_hook=_unique_object))
        if not diagnosis.answer.strip():
            raise ValueError("Empty answer")
    except (ValueError, ValidationError, RecursionError):
        return fallback("최종 진단 응답의 형식을 확인할 수 없습니다. 관측된 근거를 확인하고 다시 질문해 주세요.")

    builder = EvidenceBuilder()
    cited = []
    for citation in diagnosis.citations:
        matches = [item for item in observations if item.call_id == citation.call_id]
        if len(matches) != 1:
            return fallback("진단이 참조한 Tool 호출을 확인할 수 없어 결론을 확정하지 못했습니다.")
        facts = builder.build(matches[0])
        if citation.evidence_index >= len(facts):
            return fallback("진단이 참조한 필드를 실제 Tool 결과에서 확인할 수 없습니다.")
        cited.append(facts[citation.evidence_index])

    if diagnosis.status == "answered" and not cited:
        return fallback("진단을 뒷받침하는 관측 근거가 부족합니다. 대상 리소스의 상태를 추가로 조회해 주세요.")
    # Fail closed for OOM wording without a direct, cited termination reason.
    # This deliberately also rejects negative OOM wording; the prompt asks the
    # model to use '직전 종료 원인 미확인' when no direct OOM evidence exists.
    if "oom" in diagnosis.answer.lower() and not any(
        fact.tool == "get_pod" and fact.field.endswith(".lastState.terminated.reason")
        and fact.value == "OOMKilled" for fact in cited
    ):
        return fallback("직전 종료 원인을 확정할 직접 근거가 부족합니다. get_pod로 컨테이너의 직전 종료 상태를 확인해 주세요.")
    return AnalysisResult(status=diagnosis.status, answer=mask(diagnosis.answer.strip()))
