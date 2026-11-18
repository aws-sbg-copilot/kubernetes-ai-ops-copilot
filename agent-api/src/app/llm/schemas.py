"""Internal LLM results, not verified diagnostic facts or HTTP DTOs."""

from dataclasses import dataclass

from openai.types.responses import ResponseInputParam


@dataclass(frozen=True)
class FunctionCall:
    call_id: str
    name: str
    # Untrusted JSON: the Tool Adapter must parse, authorize and validate it.
    arguments: str


@dataclass(frozen=True)
class LLMResult:
    text: str
    function_calls: tuple[FunctionCall, ...]
    # Append ALL output items before function_call_output, including reasoning.
    output_items: ResponseInputParam
    refusals: tuple[str, ...] = ()
