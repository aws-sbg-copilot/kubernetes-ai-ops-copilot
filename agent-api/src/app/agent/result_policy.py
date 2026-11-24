"""Validate final LLM output and its references without additional model calls.

Reference validation proves provenance, not semantic correctness of arbitrary prose.
The prompt remains responsible for separating observations and hypotheses.
"""
import json
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.agent.schemas import AnalysisResult, Evidence
from app.evidence.builder import EvidenceBuilder
from app.tool_adapter.sanitizer import mask


class Citation(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    call_id: str = Field(min_length=1)
    evidence_index: int = Field(ge=0)


class Diagnosis(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    status: Literal["answered", "insufficient_evidence"]
    answer_kind: Literal["diagnosis", "current_status"] = "diagnosis"
    answer: str = Field(default="", max_length=8000)
    citations: list[Citation] = Field(max_length=100)


def _unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate key")
        result[key] = value
    return result


def _current_status(cited: list[Evidence]) -> str | None:
    containers: dict[tuple[str, str], dict[str, bool | int]] = {}
    for fact in cited:
        prefix, _, field = fact.field.partition("].")
        if (fact.tool not in ("list_pods", "get_pod")
                or not prefix.startswith("status.containerStatuses[")
                or field not in ("ready", "restartCount") or fact.value is None):
            continue
        container = prefix.removeprefix("status.containerStatuses[")
        fields = containers.setdefault((fact.resource, container), {})
        if field in fields and fields[field] != fact.value:
            return None
        fields[field] = fact.value

    lines = []
    for (resource, container), fields in containers.items():
        if "ready" not in fields:
            continue
        state = "준비됨 (Ready)" if fields["ready"] else "준비되지 않음 (Not Ready)"
        restarts = fields.get("restartCount")
        restart_summary = f", 재시작 {restarts}회" if restarts is not None else ""
        lines.append(f"- {resource}/{container} — {state}{restart_summary}")
    if not lines:
        return None
    return "조회 시점의 Kubernetes 컨테이너 상태입니다.\n\n" + "\n".join(lines)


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
        if diagnosis.answer_kind == "diagnosis" and not diagnosis.answer.strip():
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
    if diagnosis.answer_kind == "current_status":
        summary = _current_status(cited)
        if summary is None:
            return fallback("현재 준비 상태를 확인할 근거가 부족하거나 조회 결과가 서로 다릅니다.")
        return AnalysisResult(status=diagnosis.status, answer=mask(summary))

    # Free-text OOM diagnoses need a direct, cited termination reason.
    if "oom" in diagnosis.answer.lower() and not any(
        fact.tool == "get_pod"
        and fact.field.endswith(("].state.terminated.reason", "].lastState.terminated.reason"))
        and fact.value == "OOMKilled" for fact in cited
    ):
        return fallback("메모리 부족 종료를 확인할 직접 근거가 부족합니다. get_pod에서 해당 컨테이너의 현재 또는 직전 종료 사유를 확인해 주세요.")
    return AnalysisResult(status=diagnosis.status, answer=mask(diagnosis.answer.strip()))
