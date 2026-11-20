"""Synthetic final diagnosis and provenance checks; no external services."""
import json

import pytest

from app.agent.ports import ConservativeResultPolicy, Observation
from app.evidence.builder import EvidenceBuilder
from app.llm.schemas import LLMResult


def observation(reason="OOMKilled", call_id="call_1"):
    return Observation(call_id, "get_pod", {"namespace": "demo", "pod_name": "backend"}, {
        "schema_version": "1.0", "ok": True, "namespace": "demo",
        "data": {"name": "backend", "containers": [
            {"name": "app", "lastTerminationReason": reason, "lastExitCode": 137}]}})


def finish(items=None, *, status="answered", answer="app의 직전 종료 사유는 OOMKilled입니다.",
           citations=None, text=None, reason="final", refusals=(), answer_kind=None):
    body = {"status": status, "answer": answer, "citations": citations if citations is not None else [
        {"call_id": "call_1", "evidence_index": 1}]}
    if answer_kind is not None:
        body["answer_kind"] = answer_kind
    response = LLMResult(text if text is not None else json.dumps(body), (), [], refusals)
    return ConservativeResultPolicy().finish(question="왜 재시작돼?",
        observations=[observation()] if items is None else items, response=response, reason=reason)


def test_returns_model_diagnosis_with_observed_termination_reason():
    result = finish()
    assert result.status == "answered"
    assert result.answer == "app의 직전 종료 사유는 OOMKilled입니다."
    assert result.evidence == result.tool_calls == []  # Loop owns both journals.


@pytest.mark.parametrize("citations", [[], [{"call_id": "invented", "evidence_index": 1}],
    [{"call_id": "call_1", "evidence_index": 99}], [{"call_id": "call_1", "evidence_index": -1}],
    [{"call_id": "call_1", "evidence_index": True}]])
def test_rejects_missing_or_invalid_references(citations):
    assert finish(citations=citations).status == "insufficient_evidence"


@pytest.mark.parametrize("text", ["plain invented diagnosis", "{}", "[]", "null", "{",
    '{"status":"answered","status":"insufficient_evidence"}', "x" * 32001])
def test_malformed_output_is_safe_fallback(text):
    result = finish(text=text)
    assert result.status == "insufficient_evidence"
    assert result.answer != text


def test_no_oom_from_exit_137_or_another_containers_unrelated_fact():
    assert finish([observation(None)]).status == "insufficient_evidence"
    assert finish(citations=[{"call_id": "call_1", "evidence_index": 2}]).status == "insufficient_evidence"


def test_failed_and_ambiguous_invocations_do_not_support_answers():
    failed = observation()
    failed.payload["ok"] = False
    assert finish([failed]).status == "insufficient_evidence"
    assert finish([observation(), observation()]).status == "insufficient_evidence"


def test_partial_failure_can_still_answer_from_successful_call():
    failed = observation(call_id="call_2")
    failed.payload["ok"] = False
    assert finish([observation(), failed]).status == "answered"


def test_insufficient_evidence_preserves_model_explanation():
    result = finish([], status="insufficient_evidence", answer="대상을 확인하지 못했습니다.", citations=[])
    assert result.status == "insufficient_evidence"
    assert result.answer == "대상을 확인하지 못했습니다."


def test_normal_observation_and_sensitive_output_masking():
    result = finish(answer="backend를 조회했습니다. token=synthetic-private-value",
                    citations=[{"call_id": "call_1", "evidence_index": 0}])
    assert result.status == "answered"
    assert "synthetic-private-value" not in result.answer
    assert "[REDACTED]" in result.answer


@pytest.mark.parametrize("reason", ["llm_limit", "mcp_limit"])
def test_limits_do_not_publish_pending_diagnosis(reason):
    result = finish(reason=reason)
    assert result.status == "insufficient_evidence"
    assert "실행 횟수 제한" in result.answer


def test_refusal_blank_answer_and_request_isolation():
    assert finish(refusals=("refused",)).status == "insufficient_evidence"
    assert finish(answer="  ").status == "insufficient_evidence"
    assert finish().status == "answered"
    assert finish([]).status == "insufficient_evidence"


@pytest.mark.parametrize("state, expected", [
    ("Terminated", "answered"),
    ("Waiting", "insufficient_evidence"),
])
def test_current_oom_requires_a_cited_terminated_state(state, expected):
    pod = observation(None)
    pod.payload["data"]["containers"][0].update(
        currentState=state, currentReason="OOMKilled", ready=False, restartCount=0,
    )
    facts = EvidenceBuilder().build(pod)
    index = next(i for i, fact in enumerate(facts) if fact.value == "OOMKilled")
    result = finish([pod], answer="app이 OOMKilled로 종료되어 멈춰 있습니다.",
                    citations=[{"call_id": pod.call_id, "evidence_index": index}])
    assert result.status == expected


@pytest.mark.parametrize("ready", [True, False])
def test_recovery_question_renders_only_verified_current_status(ready):
    pods = Observation("call_1", "list_pods", {"namespace": "demo"}, {
        "schema_version": "1.0", "ok": True, "namespace": "demo",
        "data": {"items": [{"name": "backend", "phase": "Running", "containers": [
            {"name": "app", "ready": ready, "restartCount": 0},
        ]}]},
    })
    facts = EvidenceBuilder().build(pods)
    citations = [{"call_id": pods.call_id, "evidence_index": i}
                 for i, fact in enumerate(facts) if fact.field.endswith((".ready", ".restartCount"))]
    assert len(citations) == 2
    result = finish([pods], answer="직전 OOM 여부는 확인되지 않았습니다.",
                    citations=citations, answer_kind="current_status")
    assert result.status == "answered"
    state = "준비됨 (Ready)" if ready else "준비되지 않음 (Not Ready)"
    assert f"Pod/demo/backend/app — {state}, 재시작 0회" in result.answer
    assert "OOM" not in result.answer


def test_current_status_requires_cited_readiness():
    result = finish(answer="", answer_kind="current_status")
    assert result.status == "insufficient_evidence"
