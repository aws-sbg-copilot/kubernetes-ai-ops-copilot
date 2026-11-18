"""Exercise the real SDK through synthetic HTTP; no network or real API keys."""

import asyncio
import json

import httpx
import pytest
from openai import AsyncOpenAI

from app.core.config import Settings
from app.core.exception.exceptions import LLMUnavailableError
from app.llm.client import OpenAILLMClient


def settings(**kwargs):
    return Settings(llm_model="synthetic-model", target_namespace="demo", _env_file=None, **kwargs)


def message(text="synthetic answer"):
    return {"id": "msg_1", "type": "message", "role": "assistant", "status": "completed",
            "content": [{"type": "output_text", "text": text, "annotations": []}]}


def response(output=None, status="completed"):
    return {"id": "resp_1", "object": "response", "created_at": 0, "status": status,
            "model": "synthetic-model", "output": [message()] if output is None else output,
            "parallel_tool_calls": True, "tool_choice": "auto", "tools": [],
            "error": None, "incomplete_details": None, "instructions": None,
            "metadata": {}, "temperature": 1, "top_p": 1}


def call(call_id="call_1", arguments='{"namespace":"demo"}'):
    return {"id": "fc_" + call_id, "type": "function_call", "call_id": call_id,
            "name": "list_pods", "arguments": arguments, "status": "completed"}


async def invoke(client, **kwargs):
    params = dict(instructions="Synthetic system instruction", input_items=[
        {"role": "user", "content": "Synthetic question"}], tools=[], timeout_seconds=30)
    params.update(kwargs)
    return await client.generate(**params)


def run(handler, operation=None):
    async def scenario():
        async with AsyncOpenAI(api_key="synthetic-test-key", base_url="https://synthetic.invalid/v1",
                               http_client=httpx.AsyncClient(transport=httpx.MockTransport(handler))) as sdk:
            client = OpenAILLMClient(settings(), sdk_client=sdk)
            return await (operation(client) if operation else invoke(client))
    return asyncio.run(scenario())


def test_request_and_multiple_round_history():
    requests = []
    reasoning = {"id": "rs_1", "type": "reasoning", "summary": [],
                 "encrypted_content": "synthetic-encrypted-state"}
    outputs = [reasoning, call(), call("call_2")]

    def handler(request):
        requests.append(json.loads(request.content))
        return httpx.Response(200, json=response(outputs if len(requests) == 1 else None))

    async def operation(client):
        first = await invoke(client)
        assert [c.call_id for c in first.function_calls] == ["call_1", "call_2"]
        assert first.function_calls[0].arguments == '{"namespace":"demo"}'
        history = [{"role": "user", "content": "Synthetic question"}, *first.output_items,
                   {"type": "function_call_output", "call_id": "call_1", "output": "{}"},
                   {"type": "function_call_output", "call_id": "call_2", "output": "{}"}]
        final = await invoke(client, input_items=history)
        assert final.text == "synthetic answer"
        assert final.function_calls == ()
        assert requests[1]["input"] == history
        assert first.output_items == outputs

    run(handler, operation)
    assert requests[0]["model"] == "synthetic-model"
    assert requests[0]["store"] is False
    assert requests[0]["include"] == ["reasoning.encrypted_content"]
    assert requests[0]["instructions"] == "Synthetic system instruction"


@pytest.mark.parametrize("status", [400, 401, 429, 500, 503])
def test_http_errors_are_safe_and_not_retried(status):
    attempts = []

    def handler(request):
        attempts.append(request)
        return httpx.Response(status, json={"error": {"message": "sensitive upstream content"}})

    with pytest.raises(LLMUnavailableError) as caught:
        run(handler)
    assert len(attempts) == 1
    assert caught.value.reason == f"http_{status}"
    assert "sensitive" not in str(caught.value)
    assert caught.value.__cause__ is not None


@pytest.mark.parametrize("error,reason", [(httpx.ConnectError, "connection"), (httpx.ReadTimeout, "timeout")])
def test_transport_failure(error, reason):
    def handler(request):
        raise error("synthetic failure", request=request)
    with pytest.raises(LLMUnavailableError) as caught:
        run(handler)
    assert caught.value.reason == reason


@pytest.mark.parametrize("payload,reason", [
    (response(status="incomplete"), "response_not_completed"),
    (response(status="failed"), "response_not_completed"),
    (response([]), "empty_response"),
    (response([message("  ")]), "empty_response"),
    (response([call(), call()]), "invalid_function_call"),
])
def test_unusable_response(payload, reason):
    with pytest.raises(LLMUnavailableError) as caught:
        run(lambda _: httpx.Response(200, json=payload))
    assert caught.value.reason == reason


def test_invalid_arguments_remain_untrusted_for_adapter():
    result = run(lambda _: httpx.Response(200, json=response([call(arguments="not JSON")])))
    assert result.function_calls[0].arguments == "not JSON"


def test_malformed_response():
    with pytest.raises(LLMUnavailableError) as caught:
        run(lambda _: httpx.Response(200, json={"status": "completed"}))
    assert caught.value.reason == "invalid_response"


def test_refusal_is_explicit():
    item = message()
    item["content"] = [{"type": "refusal", "refusal": "Synthetic refusal"}]
    result = run(lambda _: httpx.Response(200, json=response([item])))
    assert result.refusals == ("Synthetic refusal",)
    assert not result.text


def test_function_definition_is_forwarded_without_schema_rewriting():
    tool = {"type": "function", "name": "list_pods", "description": "Synthetic tool",
            "parameters": {"type": "object", "properties": {"namespace": {"type": "string"}},
                           "required": ["namespace"], "additionalProperties": False}, "strict": True}
    def handler(request):
        assert json.loads(request.content)["tools"] == [tool]
        assert request.extensions["timeout"]["read"] == 60
        return httpx.Response(200, json=response())
    async def operation(client):
        return await invoke(client, tools=[tool], timeout_seconds=120)
    run(handler, operation)


def test_deadline_and_external_cancellation():
    async def handler(_):
        await asyncio.Event().wait()

    async def operation(client):
        with pytest.raises(LLMUnavailableError) as caught:
            await invoke(client, timeout_seconds=0.01)
        assert caught.value.reason == "timeout"
        task = asyncio.create_task(invoke(client))
        await asyncio.sleep(0)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
    run(handler, operation)


@pytest.mark.parametrize("timeout", [0, -1, float("nan"), float("inf")])
def test_invalid_timeout_never_calls_transport(timeout):
    def handler(_):
        pytest.fail("unexpected request")
    async def operation(client):
        with pytest.raises(ValueError):
            await invoke(client, timeout_seconds=timeout)
    run(handler, operation)


def test_key_required_only_for_owned_client(monkeypatch):
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    with pytest.raises(ValueError, match="OPENAI_API_KEY"):
        OpenAILLMClient(settings())


def test_owned_client_lifecycle():
    async def operation():
        async with OpenAILLMClient(settings(openai_api_key="synthetic-test-key")) as client:
            sdk = client._client
            assert sdk.max_retries == 0
        assert sdk.is_closed()
    asyncio.run(operation())


def test_injected_client_is_not_closed():
    async def operation(client):
        await client.aclose()
        assert not client._client.is_closed()
    run(lambda _: httpx.Response(200, json=response()), operation)
