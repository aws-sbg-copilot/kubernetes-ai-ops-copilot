"""Request-scoped MCP client; no LLM calls, retries, or Kubernetes access.

Each operation owns its SDK context in the calling task. This also guarantees
cleanup on cancellation without sharing AnyIO cancel scopes across HTTP tasks.
The caller's overall deadline includes discovery and connection setup.
"""

import asyncio
import json
from copy import deepcopy
from datetime import datetime, timedelta
from typing import Any

from jsonschema import Draft202012Validator
from mcp import Client
from mcp.types import CallToolResult

from app.agent.ports import RejectedToolCall
from app.core.config import Settings
from app.core.exception.exceptions import MCPUnavailableError


ALLOWED_TOOLS = frozenset({
    "list_pods", "get_pod", "get_pod_logs", "list_events",
    "get_deployment", "get_replicasets",
})


def _unavailable(operation: str, reason: str) -> MCPUnavailableError:
    return MCPUnavailableError(operation=operation, reason=reason)


def _validator(schema: dict) -> Draft202012Validator:
    # Never resolve server-supplied remote schema references over the network.
    def check(value):
        if isinstance(value, dict):
            for key, item in value.items():
                if key in {"$ref", "$dynamicRef"} and (
                    not isinstance(item, str) or not item.startswith("#")
                ):
                    raise ValueError("External schema reference")
                check(item)
        elif isinstance(value, list):
            for item in value:
                check(item)
    check(schema)
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema)


class StreamableMCPClient:
    """Create one instance per analysis; list_tools must precede call_tool.

    Returns SDK CallToolResult to the Tool Adapter. Envelope/outputSchema checks
    here do not replace per-tool data validation, masking or size limits there.
    """

    def __init__(self, settings: Settings, *, client_factory=None):
        self._settings = settings
        self._factory = client_factory or Client
        self._tools: dict[str, dict[str, Any]] = {}

    async def list_tools(self) -> list[dict[str, Any]]:
        self._tools = {}
        found = {}
        try:
            async with asyncio.timeout(self._settings.mcp_tool_timeout_seconds):
                async with self._factory(str(self._settings.mcp_server_url)) as client:
                    cursor = None
                    seen = set()
                    for _ in range(100):
                        page = await client.list_tools(cursor=cursor)
                        for tool in page.tools:
                            if tool.name not in ALLOWED_TOOLS:
                                continue
                            if tool.name in found:
                                raise ValueError("Duplicate tool")
                            definition = tool.model_dump(mode="json", by_alias=True, exclude_none=True)
                            _validator(definition["inputSchema"])
                            if "outputSchema" in definition:
                                _validator(definition["outputSchema"])
                            found[tool.name] = definition
                        cursor = page.next_cursor
                        if cursor is None:
                            break
                        if cursor in seen:
                            raise ValueError("Repeated cursor")
                        seen.add(cursor)
                    else:
                        raise ValueError("Too many pages")
        except Exception as exc:
            raise _unavailable("list_tools", "discovery_failed") from exc
        self._tools = found
        return deepcopy(list(found.values()))

    async def call_tool(self, name: str, arguments: dict[str, Any]) -> CallToolResult:
        definition = self._tools.get(name)
        if definition is None or not isinstance(arguments, dict):
            raise RejectedToolCall()
        arguments = deepcopy(arguments)
        if arguments.get("namespace") != self._settings.target_namespace:
            raise RejectedToolCall()
        try:
            _validator(definition["inputSchema"]).validate(arguments)
        except Exception as exc:
            raise RejectedToolCall() from exc
        try:
            async with asyncio.timeout(self._settings.mcp_tool_timeout_seconds):
                async with self._factory(str(self._settings.mcp_server_url)) as client:
                    # Low-level SDK method performs exactly one Tool request:
                    # no high-level input-required retries outside Agent budgets.
                    result = await client.session.call_tool(name, arguments)
        except TimeoutError:
            # LoopOrchestrator records a per-tool TIMEOUT and can continue.
            raise
        except Exception as exc:
            raise _unavailable("call_tool", "transport_or_protocol") from exc
        try:
            self._validate_result(result, definition)
        except Exception as exc:
            raise _unavailable("call_tool", "invalid_result") from exc
        payload = result.structured_content
        if payload["ok"] is False and payload["error"]["code"] == "K8S_UNAVAILABLE":
            raise _unavailable("call_tool", "kubernetes_unavailable")
        return result

    def _validate_result(self, result: CallToolResult, definition: dict) -> None:
        payload = result.structured_content
        if not isinstance(payload, dict):
            raise ValueError("Structured envelope required")
        for content in result.content:
            if content.type != "text" or json.loads(content.text) != payload:
                raise ValueError("Content does not match structured envelope")
        if (payload.get("schema_version") != "1.0"
                or payload.get("namespace") != self._settings.target_namespace
                or type(payload.get("ok")) is not bool):
            raise ValueError("Invalid envelope")
        observed = datetime.fromisoformat(payload["observed_at"])
        if observed.utcoffset() != timedelta(0):
            raise ValueError("UTC timestamp required")
        if payload["ok"]:
            if result.is_error or not isinstance(payload.get("data"), dict) or "error" in payload:
                raise ValueError("Invalid success")
            if "outputSchema" in definition:
                _validator(definition["outputSchema"]).validate(payload)
        else:
            error = payload.get("error")
            if ("data" in payload or not isinstance(error, dict)
                    or error.get("code") not in {
                        "INVALID_ARGUMENT", "FORBIDDEN", "NOT_FOUND",
                        "K8S_UNAVAILABLE", "TIMEOUT", "INTERNAL_ERROR",
                    } or not isinstance(error.get("message"), str)):
                raise ValueError("Invalid failure")
