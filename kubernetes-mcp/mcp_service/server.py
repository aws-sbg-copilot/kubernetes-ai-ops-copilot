"""MCP v2 low-level adapter to preserve both error flag and structured envelope.

The official low-level Server is used intentionally: MCPServer's convenient
@tool result conversion does not give precise is_error/structured_content
control on expected application faults.
"""
from __future__ import annotations

import re
from pathlib import Path

import json
import os
from functools import lru_cache
from typing import Any

import anyio
from jsonschema import Draft202012Validator
from mcp.server import Server, ServerRequestContext
from mcp.types import (
    CallToolRequestParams, CallToolResult, ListToolsResult,
    PaginatedRequestParams, TextContent, Tool,
)
from starlette.requests import Request
from starlette.responses import PlainTextResponse
from starlette.routing import Route
from .core import KubernetesTools
from mcp.server.transport_security import TransportSecuritySettings



def _schema(properties: dict[str, Any], required: list[str]) -> dict[str, Any]:
    return {"type":"object","properties":properties,"required":required,"additionalProperties":False}

S = {"type":"string","minLength":1}
N = {"type":"string"}
I200 = {"type":"integer","minimum":1,"maximum":200}
I50 = {"type":"integer","minimum":1,"maximum":50}

TOOL_DEFS = {
    "list_pods": ("지정 Namespace의 Pod 목록, 상태 및 컨테이너 재시작 정보를 조회합니다.",
                  _schema({"namespace":S,"label_selector":N},["namespace"])),
    "get_pod": ("Pod의 컨테이너별 현재/직전 종료 상태 및 소유 관계를 조회합니다.",
                _schema({"namespace":S,"pod_name":S},["namespace","pod_name"])),
    "get_pod_logs": ("Pod의 현재 또는 이전 컨테이너 로그를 제한된 크기로 조회합니다.",
                     _schema({"namespace":S,"pod_name":S,"container":N,"tail_lines":I200,"previous":{"type":"boolean"}},["namespace","pod_name"])),
    "list_events": ("Namespace의 최근 Kubernetes Events를 조회합니다. 장애 원인 판정의 보조 자료입니다.",
                    _schema({"namespace":S,"resource_name":N,"limit":I50},["namespace"])),
    "get_deployment": ("Deployment replica 및 컨테이너 자원 제한 설정을 조회합니다.",
                       _schema({"namespace":S,"deployment_name":S},["namespace","deployment_name"])),
    "get_replicasets": ("ReplicaSet 목록 및 소유 Deployment 관계를 조회합니다.",
                       _schema({"namespace":S,"deployment_name":N},["namespace"])),
}

TOOLS = [Tool(name=name,description=description,input_schema=schema)
         for name,(description,schema) in TOOL_DEFS.items()]


@lru_cache(maxsize=1)
def _runtime() -> KubernetesTools:
    from .k8s_gateway import build_clients
    target = os.environ["TARGET_NAMESPACE"]
    core, apps = build_clients()
    return KubernetesTools(core,apps,target)


async def list_tools(ctx: ServerRequestContext, params: PaginatedRequestParams | None) -> ListToolsResult:
    return ListToolsResult(tools=TOOLS)


def _result(payload: dict[str, Any]) -> CallToolResult:
    return CallToolResult(
        content=[TextContent(type="text", text=json.dumps(payload,ensure_ascii=False,separators=(",",":")))],
        structured_content=payload,
        is_error=not payload["ok"],
    )


async def call_tool(ctx: ServerRequestContext, params: CallToolRequestParams) -> CallToolResult:
    namespace = (params.arguments or {}).get("namespace")
    if params.name not in TOOL_DEFS:
        # An unknown MCP Tool is not an application-level Kubernetes failure.
        from mcp import MCPError
        from mcp.types import METHOD_NOT_FOUND
        raise MCPError(code=METHOD_NOT_FOUND,message="Unknown MCP Tool")
    _,schema=TOOL_DEFS[params.name]
    validator=Draft202012Validator(schema)
    errors=list(validator.iter_errors(params.arguments or {}))
    if errors:
        return _result(KubernetesTools._error(namespace,"INVALID_ARGUMENT","Tool 입력 형식이 올바르지 않습니다."))
    try:
        payload=await anyio.to_thread.run_sync(lambda: _runtime().call(params.name,**params.arguments))
    except Exception:
        payload=KubernetesTools._error(namespace,"K8S_UNAVAILABLE","Kubernetes 조회 연결을 초기화하지 못했습니다.")
    return _result(payload)


server = Server(
    "Kubernetes AI Ops Copilot",
    on_list_tools=list_tools,
    on_call_tool=call_tool,
)

def _service_namespace(
    namespace_file: Path = Path(
        "/var/run/secrets/kubernetes.io/serviceaccount/namespace"
    ),
) -> str | None:
    """Read the actual Namespace of the MCP Server Pod."""
    try:
        return namespace_file.read_text(encoding="utf-8").strip()
    except FileNotFoundError:
        # Local development outside Kubernetes.
        return None


def _build_transport_security(
    service_namespace: str | None,
) -> TransportSecuritySettings:
    """Allow local access and the MCP Service's internal DNS names."""

    allowed_hosts = [
        # Local development and port forwarding
        "127.0.0.1:*",
        "localhost:*",
        "[::1]:*",

        # Kubernetes internal short Service DNS
        "kubernetes-mcp:8000",
    ]

    if service_namespace is not None:
        if not re.fullmatch(
            r"[a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?",
            service_namespace,
        ):
            raise ValueError("Invalid MCP Service Namespace")

        service_dns = f"kubernetes-mcp.{service_namespace}"

        allowed_hosts.extend([
            f"{service_dns}:8000",
            f"{service_dns}.svc:8000",
            f"{service_dns}.svc.cluster.local:8000",
        ])

    return TransportSecuritySettings(
        enable_dns_rebinding_protection=True,
        allowed_hosts=allowed_hosts,
        allowed_origins=[
            "http://127.0.0.1:*",
            "http://localhost:*",
            "http://[::1]:*",
        ],
    )


transport_security = _build_transport_security(
    _service_namespace()
)

app = server.streamable_http_app(
    transport_security=transport_security,
)


async def health(request: Request) -> PlainTextResponse:
    """Kubernetes probe용. MCP 프로토콜과 무관한 단순 GET에 200을 반환한다."""
    return PlainTextResponse("OK")

app.router.routes.append(Route("/health", health, methods=["GET"]))
