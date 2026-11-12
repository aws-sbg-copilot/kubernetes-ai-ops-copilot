"""One asynchronous Responses API invocation, with no automatic tool execution."""

import asyncio
import json
import math
from typing import Protocol, cast

from openai import APIConnectionError, APIError, APIStatusError, APITimeoutError, AsyncOpenAI
from openai.types.responses import Response, ResponseInputParam
from openai.types.responses.function_tool_param import FunctionToolParam
from pydantic import ValidationError

from app.core.config import Settings
from app.core.exception.exceptions import LLMUnavailableError
from app.llm.schemas import FunctionCall, LLMResult


class LLMClient(Protocol):
    async def generate(
        self, *, instructions: str, input_items: ResponseInputParam,
        tools: list[FunctionToolParam], timeout_seconds: float,
    ) -> LLMResult: ...


class OpenAILLMClient(LLMClient):
    def __init__(self, settings: Settings, *, sdk_client: AsyncOpenAI | None = None) -> None:
        self._model = settings.llm_model
        self._timeout = settings.agent_request_timeout_seconds
        self._owns_client = sdk_client is None
        if sdk_client is None:
            if settings.openai_api_key is None:
                raise ValueError("OPENAI_API_KEY is required for the real LLM client")
            sdk_client = AsyncOpenAI(
                api_key=settings.openai_api_key.get_secret_value(),
                max_retries=0, timeout=self._timeout,
            )
        self._client = sdk_client

    async def generate(
        self, *, instructions: str, input_items: ResponseInputParam,
        tools: list[FunctionToolParam], timeout_seconds: float,
    ) -> LLMResult:
        """Caller supplies remaining request time and owns history/call budgets.

        Instructions must come from the Agent, never from external Tool results.
        Cancellation propagates so the API's overall deadline can produce 504.
        """
        if not math.isfinite(timeout_seconds) or timeout_seconds <= 0:
            raise ValueError("timeout_seconds must be positive and finite")
        timeout = min(timeout_seconds, self._timeout)
        try:
            async with asyncio.timeout(timeout):
                response = await self._client.with_options(
                    max_retries=0, timeout=timeout,
                ).responses.create(
                    model=self._model, instructions=instructions, input=input_items,
                    tools=tools, store=False, include=["reasoning.encrypted_content"],
                )
        except (APITimeoutError, TimeoutError) as exc:
            raise self._error("timeout") from exc
        except APIConnectionError as exc:
            raise self._error("connection") from exc
        except APIStatusError as exc:
            raise self._error(f"http_{exc.status_code}") from exc
        except (APIError, json.JSONDecodeError) as exc:
            raise self._error("invalid_response") from exc
        try:
            response = Response.model_validate(response.model_dump())
        except ValidationError as exc:
            raise self._error("invalid_response") from exc
        return self._normalize(response)

    def _error(self, reason: str) -> LLMUnavailableError:
        return LLMUnavailableError(model=self._model, reason=reason)

    def _normalize(self, response: Response) -> LLMResult:
        if response.status != "completed":
            raise self._error("response_not_completed")
        calls: list[FunctionCall] = []
        refusals: list[str] = []
        seen: set[str] = set()
        for item in response.output:
            if item.type == "function_call":
                if (not item.call_id or not item.name or not isinstance(item.arguments, str)
                        or item.call_id in seen or item.status not in (None, "completed")):
                    raise self._error("invalid_function_call")
                seen.add(item.call_id)
                calls.append(FunctionCall(item.call_id, item.name, item.arguments))
            elif item.type == "message":
                if item.status != "completed":
                    raise self._error("response_not_completed")
                refusals.extend(part.refusal for part in item.content if part.type == "refusal")
            elif item.type != "reasoning":
                raise self._error("unsupported_output")
        if not calls and not response.output_text.strip() and not refusals:
            raise self._error("empty_response")
        return LLMResult(
            text=response.output_text, function_calls=tuple(calls),
            output_items=cast(ResponseInputParam, [
                item.model_dump(mode="json", exclude_none=True) for item in response.output
            ]), refusals=tuple(refusals),
        )

    async def aclose(self) -> None:
        """Injected SDK clients are closed by their owner."""
        if self._owns_client:
            await self._client.close()

    async def __aenter__(self) -> "OpenAILLMClient":
        return self

    async def __aexit__(self, *_: object) -> None:
        await self.aclose()
