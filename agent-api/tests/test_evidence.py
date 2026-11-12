"""Synthetic provenance tests; no Kubernetes or LLM access."""
from copy import deepcopy

import pytest

from app.agent.ports import ConservativeResultPolicy, Observation
from app.agent.schemas import Evidence
from app.evidence.builder import EvidenceBuilder
from app.evidence.validator import EvidenceValidator


def observation():
    return Observation("call_1", "get_pod", {"namespace": "demo", "pod_name": "backend-x"}, {
        "schema_version": "1.0", "ok": True, "namespace": "demo", "observed_at": "2026-01-01T00:00:00Z",
        "data": {"name": "backend-x", "containers": [
            {"name": "app", "restartCount": 3, "lastTerminationReason": "OOMKilled", "memoryLimit": "128Mi"},
            {"name": "sidecar", "restartCount": 0, "lastTerminationReason": None},
        ]},
    })


def test_build_actual_container_fields_and_preserve_input():
    item = observation()
    before = deepcopy(item)
    facts = EvidenceBuilder().build(item)
    paths = {fact.field: fact.value for fact in facts}
    assert paths["status.containerStatuses[app].lastState.terminated.reason"] == "OOMKilled"
    assert paths["status.containerStatuses[sidecar].lastState.terminated.reason"] is None
    assert paths["spec.containers[app].resources.limits.memory"] == "128Mi"
    assert "status.containerStatuses[app].lastState.terminated.exitCode" not in paths
    assert item == before
    assert ConservativeResultPolicy().evidence(item) == facts


@pytest.mark.parametrize("alteration", ["value", "field", "resource", "tool", "type"])
def test_reject_fabricated_evidence(alteration):
    item = observation()
    candidate = next(e for e in EvidenceBuilder().build(item) if e.value == 3)
    changes = {"value": {"value": 137}, "field": {"field": "invented"},
               "resource": {"resource": "Pod/demo/other"}, "tool": {"tool": "list_pods"},
               "type": {"value": 3.0}}
    candidate = Evidence(**{**candidate.model_dump(), **changes[alteration]})
    assert not EvidenceValidator().validate(candidate, call_id="call_1", observations=[item])


def test_invocation_identity_and_ambiguous_ids():
    first = observation()
    second_payload = deepcopy(first.payload)
    second_payload["data"]["containers"][0]["restartCount"] = 4
    second = Observation("call_2", first.tool, first.arguments, second_payload)
    candidate = next(e for e in EvidenceBuilder().build(first) if e.value == 3)
    validator = EvidenceValidator()
    assert validator.validate(candidate, call_id="call_1", observations=[first, second])
    assert not validator.validate(candidate, call_id="call_2", observations=[first, second])
    assert not validator.validate(candidate, call_id="missing", observations=[first])
    assert not validator.validate(candidate, call_id="call_1", observations=[first, first])


@pytest.mark.parametrize("field,value", [("ok", False), ("ok", 1), ("namespace", "other"),
                                          ("schema_version", "2.0"), ("data", None)])
def test_invalid_or_failed_payload(field, value):
    item = observation()
    item.payload[field] = value
    assert EvidenceBuilder().build(item) == []


def test_no_oom_inference_from_exit_code_or_current_reason():
    item = observation()
    item.payload["data"]["containers"] = [
        {"name": "app", "lastExitCode": 137, "currentReason": "OOMKilled", "currentState": "Terminated"}]
    facts = EvidenceBuilder().build(item)
    assert not any(f.field.endswith("lastState.terminated.reason") for f in facts)
    assert any(f.field.endswith("state.terminated.reason") for f in facts)


def test_wrong_pod_and_ambiguous_containers():
    item = observation()
    item.arguments["pod_name"] = "other"
    assert not EvidenceBuilder().build(item)
    item.arguments["pod_name"] = "backend-x"
    item.payload["data"]["containers"] *= 2
    assert not any("container" in f.field for f in EvidenceBuilder().build(item))


def test_missing_is_not_explicit_null():
    item = observation()
    candidate = next(e for e in EvidenceBuilder().build(item) if e.value is None)
    del item.payload["data"]["containers"][1]["lastTerminationReason"]
    assert not EvidenceValidator().validate(candidate, call_id=item.call_id, observations=[item])


@pytest.mark.parametrize("tool,data,args,expected", [
    ("list_pods", {"items": [{"name": "p", "phase": "Running"}]}, {}, "status.phase"),
    ("get_deployment", {"name": "backend", "replicas": {"ready": 1}},
     {"deployment_name": "backend"}, "status.readyReplicas"),
    ("get_replicasets", {"items": [{"name": "rs", "ownerReferences": [{"kind": "Deployment", "name": "backend"}]}]},
     {}, "metadata.ownerReferences[0].name"),
    ("list_events", {"events": [{"type": "Warning", "reason": "BackOff", "message": "sensitive"}]},
     {}, "events[0].reason"),
])
def test_other_tool_mappings(tool, data, args, expected):
    base = observation()
    item = Observation("call_2", tool, {"namespace": "demo", **args}, {**base.payload, "data": data})
    facts = EvidenceBuilder().build(item)
    assert any(f.field == expected for f in facts)
    assert all(f.value != "sensitive" for f in facts)


def test_logs_not_published_before_masking_integration():
    item = observation()
    logs = Observation(item.call_id, "get_pod_logs", item.arguments, {
        **item.payload, "data": {"podName": "backend-x", "logs": "sensitive"}})
    assert EvidenceBuilder().build(logs) == []
