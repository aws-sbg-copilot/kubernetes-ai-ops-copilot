import asyncio
import socket

import pytest
from mcp import Client
from mcp.server import Server
from mcp.types import CallToolResult, ListToolsResult, TextContent, Tool
import uvicorn

from app.agent.ports import RejectedToolCall
from app.core.config import Settings
from app.core.exception.exceptions import MCPUnavailableError
from app.mcp.client import StreamableMCPClient


SCHEMA = {"type": "object", "properties": {"namespace": {"type": "string"}},
          "required": ["namespace"], "additionalProperties": False}
TOOL = Tool(name="list_pods", description="Synthetic pods", input_schema=SCHEMA)


def payload(**changes):
    return {"schema_version": "1.0", "ok": True, "namespace": "demo",
            "observed_at": "2026-11-14T00:00:00Z", "data": {"items": [], "optional": None},
            **changes}


def settings(**changes):
    return Settings(llm_model="synthetic", target_namespace="demo", **changes)


class FakeSDK:
    def __init__(self):
        self.session = self
        self.pages = {None: ListToolsResult(tools=[TOOL])}
        self.result = CallToolResult(content=[], structured_content=payload())
        self.entered = self.closed = self.calls = 0
        self.delay = 0
        self.error = None

    def __call__(self, url):
        assert url == "http://localhost:8000/mcp"
        return self

    async def __aenter__(self):
        self.entered += 1
        return self

    async def __aexit__(self, *args):
        self.closed += 1

    async def list_tools(self, *, cursor=None):
        if self.error:
            raise self.error
        return self.pages[cursor]

    async def call_tool(self, name, arguments):
        self.calls += 1
        await asyncio.sleep(self.delay)
        if self.error:
            raise self.error
        return self.result


def test_pagination_filter_and_snapshot():
    async def run():
        sdk = FakeSDK()
        sdk.pages = {None: ListToolsResult(tools=[TOOL], next_cursor="next"),
                     "next": ListToolsResult(tools=[Tool(name="delete_pod", input_schema=SCHEMA)])}
        client = StreamableMCPClient(settings(), client_factory=sdk)
        found = await client.list_tools()
        assert [item["name"] for item in found] == ["list_pods"]
        assert found[0]["inputSchema"] == SCHEMA
        found[0]["inputSchema"]["required"] = []
        result = await client.call_tool("list_pods", {"namespace": "demo"})
        assert result.structured_content["data"]["optional"] is None
        assert sdk.calls == 1 and sdk.entered == sdk.closed == 2
    asyncio.run(run())


@pytest.mark.parametrize("name,args,discover", [
    ("delete_pod", {"namespace": "demo"}, True),
    ("get_pod", {"namespace": "demo"}, True),
    ("list_pods", {"namespace": "other"}, True),
    ("list_pods", {"namespace": "demo", "extra": 1}, True),
    ("list_pods", {}, True),
    ("list_pods", {"namespace": "demo"}, False),
])
def test_rejection_before_transport(name, args, discover):
    async def run():
        sdk = FakeSDK()
        client = StreamableMCPClient(settings(), client_factory=sdk)
        if discover:
            await client.list_tools()
        entered = sdk.entered
        with pytest.raises(RejectedToolCall):
            await client.call_tool(name, args)
        assert sdk.calls == 0 and sdk.entered == entered
    asyncio.run(run())


@pytest.mark.parametrize("changes,is_error", [
    ({"schema_version": "2.0"}, False), ({"namespace": "other"}, False),
    ({"ok": 1}, False), ({"observed_at": "invalid"}, False),
    ({"observed_at": "2026-11-14T00:00:00"}, False),
    ({"data": []}, False), ({}, True),
])
def test_invalid_results(changes, is_error):
    async def run():
        sdk = FakeSDK()
        sdk.result = CallToolResult(content=[], structured_content=payload(**changes), is_error=is_error)
        client = StreamableMCPClient(settings(), client_factory=sdk)
        await client.list_tools()
        with pytest.raises(MCPUnavailableError, match="Kubernetes 조회"):
            await client.call_tool("list_pods", {"namespace": "demo"})
    asyncio.run(run())


@pytest.mark.parametrize("is_error", [True, False])
def test_application_error_is_not_service_failure(is_error):
    async def run():
        sdk = FakeSDK()
        failure = payload(ok=False, error={"code": "NOT_FOUND", "message": "Missing"})
        del failure["data"]
        sdk.result = CallToolResult(content=[], structured_content=failure, is_error=is_error)
        client = StreamableMCPClient(settings(), client_factory=sdk)
        await client.list_tools()
        assert (await client.call_tool("list_pods", {"namespace": "demo"})).structured_content == failure
        failure["error"]["code"] = "K8S_UNAVAILABLE"
        sdk.result = CallToolResult(content=[], structured_content=failure, is_error=True)
        with pytest.raises(MCPUnavailableError):
            await client.call_tool("list_pods", {"namespace": "demo"})
    asyncio.run(run())


def test_timeout_cancel_cleanup_and_no_retry():
    async def run():
        sdk = FakeSDK()
        client = StreamableMCPClient(settings(mcp_tool_timeout_seconds=0.02), client_factory=sdk)
        await client.list_tools()
        sdk.delay = 10
        with pytest.raises(TimeoutError):
            await client.call_tool("list_pods", {"namespace": "demo"})
        task = asyncio.create_task(client.call_tool("list_pods", {"namespace": "demo"}))
        await asyncio.sleep(0.001)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        assert sdk.calls == 2 and sdk.entered == sdk.closed
    asyncio.run(run())


def test_failed_refresh_clears_registry_and_hides_error():
    async def run():
        sdk = FakeSDK()
        client = StreamableMCPClient(settings(), client_factory=sdk)
        await client.list_tools()
        sdk.error = RuntimeError("synthetic-sensitive-error")
        with pytest.raises(MCPUnavailableError) as exc:
            await client.list_tools()
        assert "synthetic-sensitive" not in str(exc.value)
        with pytest.raises(RejectedToolCall):
            await client.call_tool("list_pods", {"namespace": "demo"})
        assert sdk.entered == sdk.closed
    asyncio.run(run())


@pytest.mark.parametrize("kind", ["duplicate", "cursor", "external_schema", "output"])
def test_schema_and_discovery_failures(kind):
    async def run():
        sdk = FakeSDK()
        if kind == "duplicate":
            sdk.pages[None] = ListToolsResult(tools=[TOOL, TOOL])
        elif kind == "cursor":
            sdk.pages = {None: ListToolsResult(tools=[], next_cursor="loop"),
                         "loop": ListToolsResult(tools=[], next_cursor="loop")}
        elif kind == "external_schema":
            sdk.pages[None] = ListToolsResult(tools=[Tool(name="list_pods", input_schema={"$ref": "https://invalid/schema"})])
        else:
            sdk.pages[None] = ListToolsResult(tools=[Tool(name="list_pods", input_schema=SCHEMA,
                output_schema={"type": "object", "required": ["absent"]})])
        client = StreamableMCPClient(settings(), client_factory=sdk)
        with pytest.raises(MCPUnavailableError):
            await client.list_tools()
            await client.call_tool("list_pods", {"namespace": "demo"})
    asyncio.run(run())


def test_real_sdk_in_memory_server():
    async def listing(ctx, params):
        return ListToolsResult(tools=[TOOL])

    async def calling(ctx, params):
        assert params.name == "list_pods" and params.arguments == {"namespace": "demo"}
        return CallToolResult(content=[], structured_content=payload())

    server = Server("synthetic", on_list_tools=listing, on_call_tool=calling)

    async def run():
        client = StreamableMCPClient(settings(), client_factory=lambda _: Client(server))
        assert (await client.list_tools())[0]["name"] == "list_pods"
        result = await client.call_tool("list_pods", {"namespace": "demo"})
        assert result.structured_content == payload()
    asyncio.run(run())


def test_real_streamable_http():
    async def listing(ctx, params):
        return ListToolsResult(tools=[TOOL])

    async def calling(ctx, params):
        return CallToolResult(content=[], structured_content=payload())

    server = Server("synthetic-http", on_list_tools=listing, on_call_tool=calling)

    async def run():
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
            web = uvicorn.Server(uvicorn.Config(server.streamable_http_app(), log_level="error"))
            task = asyncio.create_task(web.serve(sockets=[sock]))
            try:
                async with asyncio.timeout(5):
                    while not web.started:
                        if task.done():
                            await task
                        await asyncio.sleep(0.01)
                client = StreamableMCPClient(settings(mcp_server_url=f"http://127.0.0.1:{port}/mcp"))
                assert (await client.list_tools())[0]["name"] == "list_pods"
                assert (await client.call_tool("list_pods", {"namespace": "demo"})).structured_content == payload()
            finally:
                web.should_exit = True
                await asyncio.wait_for(task, 5)
    asyncio.run(run())


def test_transport_failure_and_conflicting_content():
    async def run():
        sdk = FakeSDK()
        client = StreamableMCPClient(settings(), client_factory=sdk)
        await client.list_tools()
        sdk.error = ConnectionError("synthetic-secret")
        with pytest.raises(MCPUnavailableError) as exc:
            await client.call_tool("list_pods", {"namespace": "demo"})
        assert "synthetic-secret" not in str(exc.value)
        sdk.error = None
        sdk.result = CallToolResult(content=[TextContent(type="text", text='{"ok":false}')],
                                    structured_content=payload())
        with pytest.raises(MCPUnavailableError):
            await client.call_tool("list_pods", {"namespace": "demo"})
        assert sdk.entered == sdk.closed
    asyncio.run(run())
