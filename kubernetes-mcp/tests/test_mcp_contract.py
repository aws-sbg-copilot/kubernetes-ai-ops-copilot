"""Real MCP wire-object smoke test; runs when optional mcp SDK is installed."""
import asyncio
import json
from types import SimpleNamespace as NS

import pytest

mcp = pytest.importorskip("mcp")
from mcp import Client
from mcp_service import server as module
from mcp_service.core import KubernetesTools


class FakeCore:
    def list_namespaced_pod(self, **kwargs):
        return NS(items=[NS(metadata=NS(name="demo-app",labels={},owner_references=[]),
                            spec=NS(node_name="n1",containers=[]),
                            status=NS(phase="Running",container_statuses=[]))])


class FakeApps:
    pass


def test_sdk_tools_list_and_error_envelope(monkeypatch):
    monkeypatch.setattr(module, "_runtime", lambda: KubernetesTools(FakeCore(),FakeApps(),"demo"))

    async def exercise():
        async with Client(module.server) as client:
            items=await client.list_tools()
            advertised=items.tools if hasattr(items,"tools") else items
            assert {x.name for x in advertised}=={
                "list_pods","get_pod","get_pod_logs","list_events","get_deployment","get_replicasets"
            }
            ok=await client.call_tool("list_pods",{"namespace":"demo"})
            assert ok.is_error is False
            assert ok.structured_content["data"]["items"][0]["name"]=="demo-app"
            assert json.loads(ok.content[0].text)==ok.structured_content

            denied=await client.call_tool("list_pods",{"namespace":"kube-system"})
            assert denied.is_error is True
            assert denied.structured_content["error"]["code"]=="FORBIDDEN"
            assert json.loads(denied.content[0].text)==denied.structured_content

            bad=await client.call_tool("list_pods",{"namespace":"demo","unexpected":"value"})
            assert bad.is_error is True
            assert bad.structured_content["error"]["code"]=="INVALID_ARGUMENT"

    asyncio.run(exercise())
