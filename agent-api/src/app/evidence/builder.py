"""Extract explicit scalar fields from adapter-validated, normalized payloads.

This is not a replacement for MCP payload validation or log sanitization.
Free-text logs, Event messages, labels and annotations are intentionally omitted.
"""
import re
from typing import TYPE_CHECKING

from pydantic import ValidationError

from app.agent.schemas import Evidence

if TYPE_CHECKING:
    from app.agent.ports import Observation


def _name(value: object) -> bool:
    return isinstance(value, str) and bool(re.fullmatch(r"[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?", value))


class EvidenceBuilder:
    def build(self, observation: "Observation") -> list[Evidence]:
        payload = observation.payload
        namespace = payload.get("namespace")
        if (not observation.call_id or payload.get("schema_version") != "1.0"
                or payload.get("ok") is not True or not _name(namespace)
                or observation.arguments.get("namespace") != namespace
                or not isinstance(payload.get("data"), dict)):
            return []
        data = payload["data"]
        result: list[Evidence] = []

        def add(resource, source, key, path, expected):
            if key not in source:
                return
            value = source[key]
            if value is not None and type(value) is not expected:
                return
            if isinstance(value, str) and len(value) > 256:
                return
            try:
                result.append(Evidence(tool=observation.tool, resource=resource, field=path, value=value))
            except ValidationError:
                pass

        tool = observation.tool
        if tool == "list_events":
            events = data.get("events", [])
            if isinstance(events, list):
                for i, event in enumerate(events[:50]):
                    if isinstance(event, dict):
                        for key in ("type", "reason"):
                            add(f"EventList/{namespace}", event, key, f"events[{i}].{key}", str)
            return result
        if tool == "get_pod_logs":
            return []  # A verified masking boundary is required before publishing free text.
        kinds = {"get_pod": "Pod", "list_pods": "Pod", "get_deployment": "Deployment",
                 "get_replicasets": "ReplicaSet"}
        if tool not in kinds:
            return []
        items = data.get("items", []) if tool in ("list_pods", "get_replicasets") else [data]
        if not isinstance(items, list):
            return []
        item_names = [item.get("name") for item in items if isinstance(item, dict)]
        for item in items:
            if not isinstance(item, dict) or not _name(item.get("name")):
                continue
            name = item["name"]
            if item_names.count(name) != 1:
                continue
            arg = {"get_pod": "pod_name", "get_deployment": "deployment_name"}.get(tool)
            if arg and observation.arguments.get(arg) != name:
                continue
            kind = kinds[tool]
            resource = f"{kind}/{namespace}/{name}"
            add(resource, item, "name", "metadata.name", str)
            if kind == "Pod":
                add(resource, item, "phase", "status.phase", str)
                add(resource, item, "node", "spec.nodeName", str)
            replicas = item.get("replicas", {}) if kind == "Deployment" else item
            if isinstance(replicas, dict):
                fields = ({"desired": "spec.replicas", "ready": "status.readyReplicas",
                           "available": "status.availableReplicas"} if kind == "Deployment" else
                          {"desiredReplicas": "spec.replicas", "readyReplicas": "status.readyReplicas"})
                if kind != "Pod":
                    for key, path in fields.items():
                        add(resource, replicas, key, path, int)
            owners = item.get("ownerReferences", [])
            if isinstance(owners, list):
                for index, owner in enumerate(owners):
                    if isinstance(owner, dict):
                        for key in ("kind", "name"):
                            add(resource, owner, key, f"metadata.ownerReferences[{index}].{key}", str)
            containers = item.get("containers", [])
            if not isinstance(containers, list):
                continue
            container_names = [c.get("name") for c in containers if isinstance(c, dict)]
            for container in containers:
                if not isinstance(container, dict) or not _name(container.get("name")):
                    continue
                cname = container["name"]
                if container_names.count(cname) != 1:
                    continue
                prefix = f"status.containerStatuses[{cname}]"
                if kind == "Pod":
                    fields = {"ready": ("ready", bool), "restartCount": ("restartCount", int)}
                    if tool == "get_pod":
                        fields.update({"lastTerminationReason": ("lastState.terminated.reason", str),
                                       "lastExitCode": ("lastState.terminated.exitCode", int),
                                       "lastFinishedAt": ("lastState.terminated.finishedAt", str)})
                    for key, (path, expected) in fields.items():
                        add(resource, container, key, f"{prefix}.{path}", expected)
                    state = container.get("currentState")
                    if state in ("Waiting", "Terminated"):
                        add(resource, container, "currentReason", f"{prefix}.state.{state.lower()}.reason", str)
                if kind in ("Pod", "Deployment"):
                    spec = "spec.template.spec" if kind == "Deployment" else "spec"
                    for key, suffix in {"cpuRequest": "requests.cpu", "cpuLimit": "limits.cpu",
                                        "memoryRequest": "requests.memory", "memoryLimit": "limits.memory"}.items():
                        add(resource, container, key, f"{spec}.containers[{cname}].resources.{suffix}", str)
        return result
