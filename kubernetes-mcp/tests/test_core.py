from datetime import datetime, timezone
from types import SimpleNamespace as NS

import pytest

from mcp_service.core import KubernetesTools, clip_utf8


def ns(**x):
    return NS(**x)


def sample_pod():
    return ns(
        metadata=ns(name="backend-abc123", labels={"app": "backend"},
                    owner_references=[ns(kind="ReplicaSet", name="backend-6bd87")]),
        spec=ns(node_name="node-a", containers=[
            ns(name="backend", resources=ns(requests={"memory":"64Mi","cpu":"50m"},limits={"memory":"128Mi"})),
            ns(name="sidecar", resources=None),
        ]),
        status=ns(phase="Running", container_statuses=[
            ns(name="backend", ready=False, restart_count=5,
               state=ns(waiting=ns(reason="CrashLoopBackOff"),running=None,terminated=None),
               last_state=ns(terminated=ns(reason="OOMKilled",exit_code=137,
                   finished_at=datetime(2026,11,11,1,0,tzinfo=timezone.utc)))),
            ns(name="sidecar", ready=True, restart_count=0,
               state=ns(waiting=None,running=ns(started_at=None),terminated=None),last_state=ns(terminated=None)),
        ]),
    )


class FakeApiError(Exception):
    def __init__(self, status):
        self.status = status
        super().__init__("super sensitive: bearer-token-goes-here")


class FakeCore:
    def __init__(self):
        self.pod = sample_pod()
        self.calls=[]
        self.error=None

    def list_namespaced_pod(self, **kwargs):
        self.calls.append(("list_pod",kwargs))
        if self.error: raise self.error
        return ns(items=[self.pod])

    def read_namespaced_pod(self, **kwargs):
        self.calls.append(("read_pod",kwargs))
        if self.error: raise self.error
        return self.pod

    def read_namespaced_pod_log(self, **kwargs):
        self.calls.append(("logs",kwargs))
        if self.error: raise self.error
        return "Authorization: Bearer super-secret\npassword=hello\n" + "한글"*7000

    def list_namespaced_event(self, **kwargs):
        self.calls.append(("events",kwargs))
        if self.error: raise self.error
        return ns(items=[ns(type="Warning", reason="BackOff",message="retry", involved_object=ns(kind="Pod",name="backend-abc123"),
                            last_timestamp=datetime(2026,11,11,1,10,tzinfo=timezone.utc)),
                         ns(type="Normal",reason="Started",message="started",involved_object=ns(kind="Pod",name="backend-abc123"),
                            last_timestamp=datetime(2026,11,11,1,0,tzinfo=timezone.utc))])


class FakeApps:
    def __init__(self):
        self.calls=[]
        self.error=None

    def read_namespaced_deployment(self, **kwargs):
        self.calls.append(("dep",kwargs))
        if self.error: raise self.error
        return ns(metadata=ns(name="backend"),
            spec=ns(replicas=2,selector=ns(match_labels={"app":"backend"}),
                template=ns(spec=ns(containers=[ns(name="backend",image="backend:v1",
                    resources=ns(requests={"memory":"64Mi"},limits={"memory":"128Mi"}))]))),
            status=ns(ready_replicas=1,available_replicas=1,
                      conditions=[ns(type="Available",status="False",reason="MinimumReplicasUnavailable")]))

    def list_namespaced_replica_set(self, **kwargs):
        self.calls.append(("rs",kwargs))
        if self.error: raise self.error
        return ns(items=[
            ns(metadata=ns(name="backend-6bd87", labels={},owner_references=[ns(kind="Deployment",name="backend")]),
               spec=ns(replicas=1),status=ns(ready_replicas=0)),
            ns(metadata=ns(name="other-rs",labels={},owner_references=[ns(kind="Deployment",name="other")]),
               spec=ns(replicas=1),status=ns(ready_replicas=1)),
        ])


@pytest.fixture
def env():
    core,apps=FakeCore(),FakeApps()
    return KubernetesTools(core,apps,"demo"),core,apps


def test_list_pods_real_fields(env):
    svc,core,_=env
    out=svc.call("list_pods",namespace="demo",label_selector="app=backend")
    assert out["ok"] is True
    assert out["schema_version"]=="1.0" and out["namespace"]=="demo"
    assert out["observed_at"].endswith("Z")
    assert len(out["data"]["items"])==1
    summary = out["data"]["items"][0]
    assert summary["containers"][0]["currentReason"]=="CrashLoopBackOff"
    assert set(summary)=={"name","phase","labels","ownerReferences","containers"}
    assert core.calls[0][1]["label_selector"]=="app=backend"


def test_get_pod_all_containers_and_last_state(env):
    svc,_,_=env
    pod=svc.call("get_pod",namespace="demo",pod_name="backend-abc123")["data"]
    assert pod["phase"]=="Running"
    assert pod["ownerReferences"]==[{"kind":"ReplicaSet","name":"backend-6bd87"}]
    backend,sidecar=pod["containers"]
    assert backend["ready"] is False and backend["restartCount"]==5
    assert backend["currentReason"]=="CrashLoopBackOff"
    assert backend["lastTerminationReason"]=="OOMKilled"
    assert backend["lastExitCode"]==137 and backend["lastFinishedAt"].endswith("Z")
    assert backend["memoryLimit"]=="128Mi"
    assert sidecar["restartCount"]==0 and sidecar["lastTerminationReason"] is None


def test_denied_namespace_fails_before_api_call(env):
    svc,core,_=env
    out=svc.call("list_pods",namespace="kube-system")
    assert out["ok"] is False and out["error"]["code"]=="FORBIDDEN"
    assert core.calls==[]


@pytest.mark.parametrize("args",[
    {"namespace":"demo","pod_name":""},
    {"namespace":"demo","pod_name":"../../secrets"},
    {"namespace":"demo","pod_name":"pod","tail_lines":201},
    {"namespace":"demo","pod_name":"pod","tail_lines":True},
    {"namespace":"demo","pod_name":"pod","previous":"true"},
])
def test_invalid_logs_arguments_fail_without_api_call(env,args):
    svc,core,_=env
    out=svc.call("get_pod_logs",**args)
    assert not out["ok"] and out["error"]["code"]=="INVALID_ARGUMENT"
    assert core.calls==[]


def test_logs_redaction_and_utf8_truncation(env):
    svc,_,_=env
    data=svc.call("get_pod_logs",namespace="demo",pod_name="backend-abc123",previous=True)["data"]
    assert data["truncated"] is True
    assert len(data["logs"].encode("utf-8"))<=16*1024
    assert "super-secret" not in data["logs"] and "password=hello" not in data["logs"]
    assert data["previous"] is True


def test_events_filter_sort_and_limit(env):
    svc,core,_=env
    data=svc.call("list_events",namespace="demo",resource_name="backend-abc123",limit=1)["data"]
    assert len(data["events"])==1 and data["events"][0]["reason"]=="BackOff"
    assert core.calls[-1][1]["field_selector"]=="involvedObject.name=backend-abc123"


def test_deployment_fields(env):
    svc,_,_=env
    dep=svc.call("get_deployment",namespace="demo",deployment_name="backend")["data"]
    assert dep["replicas"]=={"desired":2,"ready":1,"available":1}
    assert dep["selector"]=={"matchLabels":{"app":"backend"}}
    assert dep["containers"][0]["memoryLimit"]=="128Mi"
    assert dep["containers"][0]["memoryRequest"]=="64Mi"
    assert dep["containers"][0]["cpuRequest"] is None
    assert dep["conditions"][0]["status"]=="False"


def test_rs_owner_reference_filter(env):
    svc,_,_=env
    data=svc.call("get_replicasets",namespace="demo",deployment_name="backend")["data"]
    assert [x["name"] for x in data["items"]]==["backend-6bd87"]
    assert data["items"][0]["ownerReferences"][0]["name"]=="backend"


def test_not_found_and_access_denied_are_safe(env):
    svc,core,_=env
    for status,code in [(404,"NOT_FOUND"),(403,"FORBIDDEN"),(500,"K8S_UNAVAILABLE")]:
        core.error=FakeApiError(status)
        out=svc.call("get_pod",namespace="demo",pod_name="backend-abc123")
        assert out["ok"] is False and out["error"]["code"]==code
        assert "bearer-token" not in str(out)


def test_no_event_does_not_erase_oom_evidence(env):
    svc,core,_=env
    core.list_namespaced_event=lambda **kwargs: ns(items=[])
    assert svc.call("list_events",namespace="demo")["data"]["events"]==[]
    assert svc.call("get_pod",namespace="demo",pod_name="backend-abc123")["data"]["containers"][0]["lastTerminationReason"]=="OOMKilled"


def test_clip_does_not_split_multibyte_character():
    clipped,yes=clip_utf8("한글"*10,limit=4)
    assert yes and clipped=="한" and len(clipped.encode("utf-8"))<=4


def test_missing_status_does_not_fabricate_oom(env):
    svc,core,_=env
    core.pod.status=ns(phase="Pending",container_statuses=None)
    out=svc.call("get_pod",namespace="demo",pod_name="backend-abc123")
    assert out["data"]["containers"][0]["lastTerminationReason"] is None

@pytest.mark.parametrize(
    "tool, arguments",
    [
        ("list_pods", {}),
        ("get_pod", {
            "pod_name": "backend-abc123",
        }),
        ("get_pod_logs", {
            "pod_name": "backend-abc123",
            "container": "backend",
            "previous": True,
        }),
        ("list_events", {}),
        ("get_deployment", {
            "deployment_name": "backend",
        }),
        ("get_replicasets", {
            "deployment_name": "backend",
        }),
    ],
)
def test_container1_namespace_scope(tool, arguments):
    core, apps = FakeCore(), FakeApps()

    svc = KubernetesTools(
        core, apps, "container-1"
    )

    # Every Tool must reject other Namespaces
    # before calling the Kubernetes API.
    for denied_namespace in (
        "demo",
        "default",
        "kube-system",
    ):
        denied = svc.call(
            tool,
            namespace=denied_namespace,
            **arguments,
        )

        assert denied["ok"] is False
        assert denied["error"]["code"] == "FORBIDDEN"
        assert core.calls == []
        assert apps.calls == []

    # The configured Namespace must remain accessible.
    allowed = svc.call(
        tool,
        namespace="container-1",
        **arguments,
    )

    assert allowed["ok"] is True
    assert allowed["namespace"] == "container-1"

    calls = core.calls + apps.calls

    assert calls
    assert all(
        kwargs["namespace"] == "container-1"
        for _, kwargs in calls
    )