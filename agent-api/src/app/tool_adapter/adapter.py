"""Request-scoped, network-free MCP-to-Responses adapter."""
import json
from copy import deepcopy
from datetime import datetime, timedelta
from typing import Any

from mcp.types import CallToolResult
from openai.types.responses.function_tool_param import FunctionToolParam

from app.agent.ports import RejectedToolCall
from app.core.config import Settings
from app.core.exception.exceptions import MCPUnavailableError
from app.llm.schemas import FunctionCall
from app.tool_adapter.sanitizer import clip_log, sanitize
from app.tool_adapter.schemas import DATA_SCHEMAS, ERROR_MESSAGES, INPUT_SCHEMAS, Validator


def _json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, allow_nan=False, sort_keys=True, separators=(",", ":"))


def _pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate JSON key")
        result[key] = value
    return result


def _constant(value):
    raise ValueError("Non-finite JSON number")


def _parse(value: str):
    return json.loads(value, object_pairs_hook=_pairs, parse_constant=_constant)


def _output_validator(schema):
    # This MVP does not support reference resolution, including remote fetches.
    def check(value):
        if isinstance(value, dict):
            if {"$ref", "$dynamicRef", "$recursiveRef"} & value.keys():
                raise ValueError("Schema references are unsupported")
            for item in value.values():
                check(item)
        elif isinstance(value, list):
            for item in value:
                check(item)
    check(schema)
    Validator.check_schema(schema)
    return Validator(schema)


def _input_schema(schema, tool):
    """Support the six tools' flat primitive parameters without dropping keywords."""
    if not isinstance(schema, dict):
        raise ValueError("Object schema required")
    allowed = {"type", "properties", "required", "additionalProperties", "description", "title"}
    if set(schema) - allowed or schema.get("type") != "object":
        raise ValueError("Unsupported input schema")
    if "additionalProperties" in schema and type(schema["additionalProperties"]) is not bool:
        raise ValueError("Nested additional-property schemas are unsupported")
    properties = schema.get("properties", {})
    contract = INPUT_SCHEMAS[tool]
    if (not isinstance(properties, dict) or set(properties) - contract["properties"].keys()
            or not set(contract["required"]).issubset(schema.get("required", []))):
        raise ValueError("Input contract mismatch")
    primitive = {"type", "description", "title", "default", "enum", "const",
                 "minLength", "maxLength", "pattern", "minimum", "maximum",
                 "exclusiveMinimum", "exclusiveMaximum", "multipleOf"}
    for name, definition in properties.items():
        if (not isinstance(definition, dict) or set(definition) - primitive
                or definition.get("type") != contract["properties"][name]["type"]):
            raise ValueError("Unsupported parameter schema")
    Validator.check_schema(schema)
    if not set(schema.get("required", [])).issubset(properties):
        raise ValueError("Required field has no definition")


class KubernetesToolAdapter:
    """Create per analysis. Returned definitions and payloads never alias inputs.

    Total JSON is limited to 64 KiB by default. Oversized non-log results fail
    closed; logs alone have a contracted truncation flag and may be clipped.
    """

    def __init__(self, settings: Settings, *, max_result_bytes: int = 64 * 1024):
        if type(max_result_bytes) is not int or max_result_bytes <= 0:
            raise ValueError("max_result_bytes must be positive")
        self._namespace = settings.target_namespace
        self._max_bytes = max_result_bytes
        self._definitions: dict[str, FunctionToolParam] = {}
        self._outputs: dict[str, Any] = {}

    def definitions(self, discovered: list[dict[str, Any]]) -> list[FunctionToolParam]:
        self._definitions, self._outputs = {}, {}
        definitions, outputs = {}, {}
        try:
            for tool in discovered:
                name = tool["name"]
                if name not in INPUT_SCHEMAS:
                    continue
                if name in definitions:
                    raise ValueError("Duplicate tool")
                schema = deepcopy(tool["inputSchema"])
                _input_schema(schema, name)
                definition = {"type": "function", "name": name, "parameters": schema, "strict": False}
                if "description" in tool:
                    if not isinstance(tool["description"], str):
                        raise ValueError("Invalid description")
                    definition["description"] = tool["description"]
                definitions[name] = definition
                if "outputSchema" in tool:
                    outputs[name] = _output_validator(deepcopy(tool["outputSchema"]))
                if len(_json(definition).encode("utf-8")) > self._max_bytes:
                    raise ValueError("Definition too large")
        except Exception as exc:
            raise MCPUnavailableError(operation="tool_definitions", reason="invalid_schema") from exc
        self._definitions, self._outputs = definitions, outputs
        return deepcopy(list(definitions.values()))

    def _validate_arguments(self, name, arguments):
        if name not in self._definitions or not isinstance(arguments, dict):
            raise ValueError("Unknown tool or invalid arguments")
        if arguments.get("namespace") != self._namespace:
            raise ValueError("Namespace mismatch")
        Validator(INPUT_SCHEMAS[name]).validate(arguments)
        Validator(self._definitions[name]["parameters"]).validate(arguments)

    def arguments(self, call: FunctionCall, definition: FunctionToolParam) -> dict[str, Any]:
        try:
            if (not call.call_id or call.name not in self._definitions
                    or definition != self._definitions[call.name]
                    or len(call.arguments.encode("utf-8")) > 16 * 1024):
                raise ValueError("Unregistered function call")
            arguments = _parse(call.arguments)
            self._validate_arguments(call.name, arguments)
            return arguments
        except Exception as exc:
            raise RejectedToolCall() from exc

    def payload(self, raw: object, *, namespace: str, tool: str,
                arguments: dict[str, Any]) -> dict[str, Any]:
        try:
            self._validate_arguments(tool, arguments)
            if namespace != self._namespace or not isinstance(raw, CallToolResult):
                raise ValueError("Unexpected result source")
            # Bound the complete SDK wrapper before parsing duplicated text content.
            if len(_json(raw.model_dump(mode="json")).encode("utf-8")) > self._max_bytes * 4:
                raise ValueError("Raw result too large")
            payload = deepcopy(raw.structured_content)
            self._envelope(payload, namespace, raw.is_error)
            serialized = _json(payload)
            for item in raw.content:
                if item.type != "text" or _json(_parse(item.text)) != serialized:
                    raise ValueError("Conflicting content")
            if not payload["ok"]:
                code = payload["error"]["code"]
                if code == "K8S_UNAVAILABLE":
                    raise ValueError("Kubernetes unavailable")
                payload["error"]["message"] = ERROR_MESSAGES[code]
            else:
                if tool in self._outputs:
                    self._outputs[tool].validate(payload)
                Validator(DATA_SCHEMAS[tool]).validate(payload["data"])
                self._match_result(tool, payload["data"], arguments)
                payload["data"] = sanitize(payload["data"])
                if tool == "get_pod_logs":
                    data = payload["data"]
                    data["logs"], clipped = clip_log(data["logs"], arguments.get("tail_lines", 100))
                    data["truncated"] = data["truncated"] or clipped
            if len(_json(payload).encode("utf-8")) > self._max_bytes:
                raise ValueError("Result too large")
            return payload
        except Exception as exc:
            raise MCPUnavailableError(operation="tool_payload", reason="invalid_or_unavailable_result") from exc

    @staticmethod
    def _envelope(payload, namespace, is_error):
        if (not isinstance(payload, dict) or payload.get("schema_version") != "1.0"
                or payload.get("namespace") != namespace or type(payload.get("ok")) is not bool):
            raise ValueError("Invalid envelope")
        expected = {"schema_version", "ok", "observed_at", "namespace", "data" if payload["ok"] else "error"}
        if set(payload) != expected:
            raise ValueError("Unexpected envelope fields")
        if datetime.fromisoformat(payload["observed_at"]).utcoffset() != timedelta(0):
            raise ValueError("UTC timestamp required")
        if payload["ok"]:
            if is_error:
                raise ValueError("Conflicting success flag")
        else:
            error = payload["error"]
            if (not isinstance(error, dict) or set(error) != {"code", "message"}
                    or error["code"] not in ERROR_MESSAGES or not isinstance(error["message"], str)):
                raise ValueError("Invalid error")

    @staticmethod
    def _match_result(tool, data, arguments):
        field = {"get_pod": ("name", "pod_name"), "get_deployment": ("name", "deployment_name"),
                 "get_pod_logs": ("podName", "pod_name")}.get(tool)
        if field and data[field[0]] != arguments[field[1]]:
            raise ValueError("Resource mismatch")
        if tool == "get_pod_logs":
            if (data["previous"] != arguments.get("previous", False)
                    or ("container" in arguments and data["container"] != arguments["container"])):
                raise ValueError("Log source mismatch")
        if tool == "list_events":
            if len(data["events"]) > arguments.get("limit", 30):
                raise ValueError("Event limit exceeded")
            if "resource_name" in arguments and any(
                event["involvedObject"]["name"] != arguments["resource_name"] for event in data["events"]
            ):
                raise ValueError("Event resource mismatch")
        if tool == "get_replicasets" and "deployment_name" in arguments:
            if any(not any(owner["kind"] == "Deployment" and owner["name"] == arguments["deployment_name"]
                           for owner in item["ownerReferences"]) for item in data["items"]):
                raise ValueError("ReplicaSet owner mismatch")
        items = data["items"] if tool in {"list_pods", "get_replicasets"} else [data]
        for group in [items, *(item["containers"] for item in items if "containers" in item)]:
            names = [item["name"] for item in group if "name" in item]
            if len(names) != len(set(names)):
                raise ValueError("Ambiguous resource identity")
