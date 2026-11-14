"""Local contracts: validate without defaults, coercion, or invented observations."""
from jsonschema import Draft202012Validator, validators

Validator = validators.extend(Draft202012Validator, type_checker=
    Draft202012Validator.TYPE_CHECKER.redefine("integer", lambda _, value: type(value) is int))


def obj(properties, required=()):
    return {"type": "object", "properties": properties, "required": list(required),
            "additionalProperties": False}


def array(items, maximum=200):
    return {"type": "array", "items": items, "maxItems": maximum}


NAME = {"type": "string", "minLength": 1, "maxLength": 253,
        "pattern": r"^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$"}
TEXT = {"type": ["string", "null"]}
COUNT = {"type": ["integer", "null"], "minimum": 0}
BOOL = {"type": ["boolean", "null"]}
LABELS = {"type": "object", "additionalProperties": {"type": "string"}}
OWNERS = array(obj({"kind": {"type": "string"}, "name": NAME}, ("kind", "name")))
RESOURCES = {key: TEXT for key in ("cpuRequest", "cpuLimit", "memoryRequest", "memoryLimit")}
SUMMARY_CONTAINER = {"name": NAME, "ready": BOOL, "restartCount": COUNT, "currentReason": TEXT}
DETAIL_CONTAINER = {**SUMMARY_CONTAINER, **RESOURCES,
    "currentState": {"enum": ["Waiting", "Running", "Terminated", None]},
    "lastTerminationReason": TEXT, "lastExitCode": {"type": ["integer", "null"]},
    "lastFinishedAt": TEXT}


def pod(container, *, detail=False):
    fields = {"name": NAME, "phase": TEXT, "labels": LABELS, "ownerReferences": OWNERS,
              "containers": array(obj(container, ("name",)))}
    if detail:
        fields["node"] = TEXT
    return obj(fields, ("name", "containers", "ownerReferences"))


DATA_SCHEMAS = {
    "list_pods": obj({"items": array(pod(SUMMARY_CONTAINER))}, ("items",)),
    "get_pod": pod(DETAIL_CONTAINER, detail=True),
    "get_pod_logs": obj({"podName": NAME, "container": {"anyOf": [NAME, {"type": "null"}]},
                         "previous": {"type": "boolean"}, "logs": {"type": "string"},
                         "truncated": {"type": "boolean"}},
                        ("podName", "container", "previous", "logs", "truncated")),
    "list_events": obj({"events": array(obj({
        "type": TEXT, "reason": TEXT, "message": {"type": "string"},
        "involvedObject": obj({"kind": TEXT, "name": TEXT}, ("kind", "name")),
        "lastSeenAt": TEXT,
    }, ("involvedObject",)), 50)}, ("events",)),
    "get_deployment": obj({"name": NAME,
        "replicas": obj({key: COUNT for key in ("desired", "ready", "available")}),
        "selector": obj({"matchLabels": LABELS}, ("matchLabels",)),
        "containers": array(obj({"name": NAME, "image": TEXT, **RESOURCES}, ("name",))),
        "conditions": array(obj({"type": TEXT, "status": TEXT, "reason": TEXT})),
    }, ("name", "replicas", "selector", "containers", "conditions")),
    "get_replicasets": obj({"items": array(obj({"name": NAME, "ownerReferences": OWNERS,
        "desiredReplicas": COUNT, "readyReplicas": COUNT}, ("name", "ownerReferences")))}, ("items",)),
}

NAMESPACE = {"type": "string", "minLength": 1, "maxLength": 63,
             "pattern": r"^[a-z0-9]([-a-z0-9]*[a-z0-9])?$"}


def inputs(properties=None, required=()):
    return obj({"namespace": NAMESPACE, **(properties or {})}, ("namespace", *required))


INPUT_SCHEMAS = {
    "list_pods": inputs({"label_selector": {"type": "string", "maxLength": 256}}),
    "get_pod": inputs({"pod_name": NAME}, ("pod_name",)),
    "get_pod_logs": inputs({"pod_name": NAME, "container": NAME,
        "tail_lines": {"type": "integer", "minimum": 1, "maximum": 200},
        "previous": {"type": "boolean"}}, ("pod_name",)),
    "list_events": inputs({"resource_name": NAME, "limit": {"type": "integer", "minimum": 1, "maximum": 50}}),
    "get_deployment": inputs({"deployment_name": NAME}, ("deployment_name",)),
    "get_replicasets": inputs({"deployment_name": NAME}),
}

ERROR_MESSAGES = {
    "INVALID_ARGUMENT": "Tool 조회 인자가 올바르지 않습니다.",
    "FORBIDDEN": "Kubernetes 조회 권한이 없습니다.",
    "NOT_FOUND": "요청한 Kubernetes 리소스가 존재하지 않습니다.",
    "K8S_UNAVAILABLE": "Kubernetes 조회 서비스를 사용할 수 없습니다.",
    "TIMEOUT": "Tool 조회 시간이 초과되었습니다.",
    "INTERNAL_ERROR": "Tool 조회 결과를 처리하지 못했습니다.",
}
