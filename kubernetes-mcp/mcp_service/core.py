"""Read-only Kubernetes query core; deliberately independent of the MCP transport."""
from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any, Callable

SCHEMA_VERSION = "1.0"
NAME_RE = re.compile(r"^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$")
SELECTOR_RE = re.compile(r"^[A-Za-z0-9_./,= !()\-]+$")


def v(obj: Any, *keys: str, default: Any = None) -> Any:
    for key in keys:
        if obj is None:
            return default
        obj = obj.get(key) if isinstance(obj, dict) else getattr(obj, key, None)
    return default if obj is None else obj


def iso(dt: Any) -> str | None:
    if dt is None:
        return None
    if isinstance(dt, datetime):
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
    return str(dt)


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def owners(meta: Any) -> list[dict[str, str]]:
    return [{"kind": v(o, "kind"), "name": v(o, "name")} for o in (v(meta, "owner_references", default=[]) or [])]


def containers(pod: Any) -> list[dict[str, Any]]:
    specs = {v(c, "name"): c for c in (v(pod, "spec", "containers", default=[]) or [])}
    statuses = {v(s, "name"): s for s in (v(pod, "status", "container_statuses", default=[]) or [])}
    result = []
    for name in dict.fromkeys([*specs, *statuses]):
        spec = specs.get(name)
        status = statuses.get(name)
        state = v(status, "state")
        current = next((k.title() for k in ("waiting", "running", "terminated") if v(state, k) is not None), None)
        waiting = v(state, "waiting")
        terminated = v(state, "terminated")
        last = v(status, "last_state", "terminated")
        resource = v(spec, "resources")
        result.append({
            "name": name,
            "ready": v(status, "ready"),
            "restartCount": v(status, "restart_count"),
            "currentState": current,
            "currentReason": v(waiting, "reason") or v(terminated, "reason"),
            "lastTerminationReason": v(last, "reason"),
            "lastExitCode": v(last, "exit_code"),
            "lastFinishedAt": iso(v(last, "finished_at")),
            "memoryRequest": v(resource, "requests", default={}).get("memory") if isinstance(v(resource, "requests", default={}), dict) else None,
            "memoryLimit": v(resource, "limits", default={}).get("memory") if isinstance(v(resource, "limits", default={}), dict) else None,
            "cpuRequest": v(resource, "requests", default={}).get("cpu") if isinstance(v(resource, "requests", default={}), dict) else None,
            "cpuLimit": v(resource, "limits", default={}).get("cpu") if isinstance(v(resource, "limits", default={}), dict) else None,
        })
    return result


def pod_data(pod: Any) -> dict[str, Any]:
    meta = v(pod, "metadata")
    return {
        "name": v(meta, "name"),
        "phase": v(pod, "status", "phase"),
        "node": v(pod, "spec", "node_name"),
        "labels": v(meta, "labels", default={}) or {},
        "ownerReferences": owners(meta),
        "containers": containers(pod),
    }


def pod_summary(pod: Any) -> dict[str, Any]:
    """Pod 목록용 계약: 상세 데이터 중 합의된 조회 항목만 노출."""
    item = pod_data(pod)
    return {
        "name": item["name"],
        "phase": item["phase"],
        "labels": item["labels"],
        "ownerReferences": item["ownerReferences"],
        "containers": [
            {field: container[field] for field in ("name", "ready", "restartCount", "currentReason")}
            for container in item["containers"]
        ],
    }


def condition_data(conditions: Any) -> list[dict[str, Any]]:
    return [{"type": v(c,"type"), "status": v(c,"status"), "reason": v(c,"reason")} for c in (conditions or [])]


def dep_data(obj: Any) -> dict[str, Any]:
    spec = v(obj,"spec")
    status = v(obj,"status")
    template = v(spec,"template","spec","containers", default=[]) or []
    return {
        "name": v(obj,"metadata","name"),
        "replicas": {
            "desired": v(spec, "replicas"),
            "ready": v(status, "ready_replicas", default=0),
            "available": v(status, "available_replicas", default=0),
        },
        "selector": {"matchLabels": v(spec, "selector", "match_labels", default={}) or {}},
        "containers": [{
            "name": v(c, "name"),
            "image": v(c, "image"),
            "cpuRequest": (v(c, "resources", "requests", default={}) or {}).get("cpu"),
            "cpuLimit": (v(c, "resources", "limits", default={}) or {}).get("cpu"),
            "memoryRequest": (v(c, "resources", "requests", default={}) or {}).get("memory"),
            "memoryLimit": (v(c, "resources", "limits", default={}) or {}).get("memory"),
        } for c in template],
        "conditions": condition_data(v(status,"conditions")),
    }


def rs_data(obj: Any) -> dict[str, Any]:
    return {
        "name": v(obj,"metadata","name"),
        "ownerReferences": owners(v(obj,"metadata")),
        "desiredReplicas": v(obj,"spec","replicas"),
        "readyReplicas": v(obj,"status","ready_replicas",default=0),
    }


def event_data(obj: Any) -> dict[str, Any]:
    return {
        "type": v(obj,"type"), "reason": v(obj,"reason"),
        "message": protect_log(v(obj,"message") or ""),
        "involvedObject": {"kind":v(obj,"involved_object","kind"),"name":v(obj,"involved_object","name")},
        "lastSeenAt": iso(v(obj,"last_timestamp") or v(obj,"event_time") or v(obj,"metadata","creation_timestamp")),
    }


class ToolFault(Exception):
    def __init__(self, code: str, message: str):
        self.code, self.message = code, message
        super().__init__(message)


def protect_log(text: str) -> str:
    """Best-effort masking only; do not assume all sensitive data is eliminated."""
    text = re.sub(r"(?i)(authorization\s*[:=]\s*bearer\s+)\S+", r"\1[REDACTED]", text)
    text = re.sub(r"(?i)\b(api[_-]?key|password|passwd|token|secret)\s*[:=]\s*([^\s,;]+)", r"\1=[REDACTED]", text)
    return text


def clip_utf8(s: str, limit: int = 16 * 1024) -> tuple[str, bool]:
    raw = s.encode("utf-8")
    if len(raw) <= limit:
        return s, False
    return raw[:limit].decode("utf-8", errors="ignore"), True


class KubernetesTools:
    def __init__(self, core: Any, apps: Any, target_namespace: str):
        if not isinstance(target_namespace, str) or not NAME_RE.fullmatch(target_namespace):
            raise ValueError("TARGET_NAMESPACE must be a valid nonempty namespace")
        self.core, self.apps, self.target_namespace = core, apps, target_namespace

    def _ns(self, namespace: str) -> None:
        if not isinstance(namespace,str) or not namespace or not NAME_RE.fullmatch(namespace):
            raise ToolFault("INVALID_ARGUMENT", "유효하지 않은 Namespace입니다.")
        if namespace != self.target_namespace:
            raise ToolFault("FORBIDDEN", "허용되지 않은 Namespace입니다.")

    @staticmethod
    def _name(name: str, field: str) -> None:
        if not isinstance(name,str) or not NAME_RE.fullmatch(name):
            raise ToolFault("INVALID_ARGUMENT", f"{field} 값이 올바르지 않습니다.")

    @staticmethod
    def _selector(selector: str | None) -> None:
        if selector is not None and (not isinstance(selector,str) or len(selector)>256 or not SELECTOR_RE.fullmatch(selector)):
            raise ToolFault("INVALID_ARGUMENT", "label_selector 형식이 올바르지 않습니다.")

    def call(self, tool: str, namespace: str, **args: Any) -> dict[str, Any]:
        try:
            self._ns(namespace)
            data = getattr(self, f"_do_{tool}")(namespace=namespace, **args)
            return {"schema_version":SCHEMA_VERSION,"ok":True,"observed_at":now(),"namespace":namespace,"data":data}
        except ToolFault as e:
            return self._error(namespace, e.code, e.message)
        except Exception as e:
            # Avoid exposing SDK exceptions, request URLs, credentials, or raw log bodies.
            status = getattr(e,"status",None)
            if status in (400,422): code, message = "INVALID_ARGUMENT", "Kubernetes 조회 인자가 올바르지 않습니다."
            elif status in (401,403): code, message = "FORBIDDEN", "Kubernetes 조회 권한이 없습니다."
            elif status == 404: code, message = "NOT_FOUND", "요청한 Kubernetes 리소스가 존재하지 않습니다."
            elif status in (408,504) or isinstance(e,TimeoutError): code, message = "TIMEOUT", "Kubernetes 조회 시간이 초과되었습니다."
            elif status is not None or isinstance(e,(ConnectionError,OSError)):
                code, message = "K8S_UNAVAILABLE", "Kubernetes API를 조회할 수 없습니다."
            else:
                code, message = "INTERNAL_ERROR", "조회 결과를 처리하는 과정에서 오류가 발생했습니다."
            return self._error(namespace, code, message)

    @staticmethod
    def _error(namespace: Any, code: str, message: str) -> dict[str, Any]:
        return {"schema_version":SCHEMA_VERSION,"ok":False,"observed_at":now(),"namespace":namespace,
                "error":{"code":code,"message":message}}

    def _do_list_pods(self, namespace: str, label_selector: str | None = None) -> dict[str, Any]:
        self._selector(label_selector)
        result=self.core.list_namespaced_pod(namespace=namespace,label_selector=label_selector, _request_timeout=(3,8))
        pods=[pod_summary(p) for p in (v(result,"items",default=[]) or [])]
        return {"items":pods}

    def _do_get_pod(self, namespace: str, pod_name: str) -> dict[str, Any]:
        self._name(pod_name,"pod_name")
        pod=self.core.read_namespaced_pod(name=pod_name,namespace=namespace,_request_timeout=(3,8))
        return pod_data(pod)

    def _do_get_pod_logs(self, namespace: str, pod_name: str, container: str | None = None,
                         tail_lines: int = 100, previous: bool = False) -> dict[str, Any]:
        self._name(pod_name,"pod_name")
        if container is not None: self._name(container,"container")
        if type(tail_lines) is not int or not 1<=tail_lines<=200 or type(previous) is not bool:
            raise ToolFault("INVALID_ARGUMENT", "로그 조회 인자가 올바르지 않습니다.")
        log=self.core.read_namespaced_pod_log(name=pod_name,namespace=namespace,container=container,
                                               tail_lines=tail_lines, previous=previous,_request_timeout=(3,8))
        text, truncated=clip_utf8(protect_log(str(log or "")))
        return {"podName":pod_name,"container":container,"previous":previous,
                "logs":text,"truncated":truncated}

    def _do_list_events(self, namespace: str, resource_name: str | None = None,limit: int = 30) -> dict[str, Any]:
        if resource_name is not None: self._name(resource_name,"resource_name")
        if type(limit) is not int or not 1<=limit<=50:
            raise ToolFault("INVALID_ARGUMENT", "Event 조회 개수는 1~50개여야 합니다.")
        field_selector=f"involvedObject.name={resource_name}" if resource_name else None
        result=self.core.list_namespaced_event(namespace=namespace,field_selector=field_selector,_request_timeout=(3,8))
        events=sorted((v(result,"items",default=[]) or []),key=lambda o: iso(v(o,"last_timestamp") or v(o,"event_time") or v(o,"metadata","creation_timestamp")) or "",reverse=True)
        normalized=[event_data(e) for e in events[:limit]]
        return {"events":normalized}

    def _do_get_deployment(self,namespace: str,deployment_name: str) -> dict[str, Any]:
        self._name(deployment_name,"deployment_name")
        obj=self.apps.read_namespaced_deployment(name=deployment_name,namespace=namespace,_request_timeout=(3,8))
        return dep_data(obj)

    def _do_get_replicasets(self,namespace: str,deployment_name: str | None = None) -> dict[str, Any]:
        if deployment_name is not None: self._name(deployment_name,"deployment_name")
        result=self.apps.list_namespaced_replica_set(namespace=namespace,_request_timeout=(3,8))
        replicas=[rs_data(obj) for obj in (v(result,"items",default=[]) or [])]
        if deployment_name is not None:
            replicas=[r for r in replicas if any(o["kind"]=="Deployment" and o["name"]==deployment_name for o in r["ownerReferences"])]
        return {"items":replicas}
