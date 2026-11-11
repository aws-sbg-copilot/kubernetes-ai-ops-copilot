"""Raise/catch contracts for application errors, without HTTP integration."""

import pytest

from app.core.exception.exceptions import (
    CopilotError,
    ForbiddenNamespaceError,
    InternalError,
    LLMUnavailableError,
    MCPUnavailableError,
    MethodNotAllowedError,
    RequestTimeoutError,
    RequestValidationError,
    RouteNotFoundError,
    UnsupportedMediaTypeError,
)


CASES = [
    (ForbiddenNamespaceError, "FORBIDDEN_NAMESPACE",
     {"requested_namespace": "other", "allowed_namespace": "demo"}),
    (RouteNotFoundError, "NOT_FOUND", {"path": "/missing"}),
    (MethodNotAllowedError, "METHOD_NOT_ALLOWED",
     {"method": "GET", "path": "/api/chat", "allowed_methods": ("POST",)}),
    (UnsupportedMediaTypeError, "UNSUPPORTED_MEDIA_TYPE", {"content_types": ()}),
    (RequestValidationError, "VALIDATION_ERROR", {"field": "question", "reason": "missing"}),
    (InternalError, "INTERNAL_ERROR", {"operation": "analyze"}),
    (LLMUnavailableError, "LLM_UNAVAILABLE", {"model": "synthetic", "reason": "timeout"}),
    (MCPUnavailableError, "MCP_UNAVAILABLE", {"operation": "list_tools", "reason": "connection"}),
    (RequestTimeoutError, "REQUEST_TIMEOUT", {"timeout_seconds": 60}),
]


@pytest.mark.parametrize(("error_type", "code", "context"), CASES)
def test_raise_is_caught_by_common_base_and_preserves_context(error_type, code, context):
    with pytest.raises(CopilotError) as caught:
        raise error_type(**context)
    error = caught.value
    assert type(error) is error_type
    assert error.code == code
    assert str(error) == error.message
    assert error.args == (error.message,)
    for name, value in context.items():
        assert getattr(error, name) == value


@pytest.mark.parametrize(("error_type", "code", "context"), CASES)
def test_each_context_argument_is_required_and_keyword_only(error_type, code, context):
    for missing in context:
        with pytest.raises(TypeError):
            error_type(**{key: value for key, value in context.items() if key != missing})
    with pytest.raises(TypeError):
        error_type(*context.values())


def test_cause_is_preserved_without_including_it_in_public_message():
    original = TimeoutError("synthetic-private-detail")
    with pytest.raises(LLMUnavailableError) as caught:
        try:
            raise original
        except TimeoutError as exc:
            raise LLMUnavailableError(model="synthetic", reason="timeout") from exc
    assert caught.value.__cause__ is original
    assert "synthetic-private-detail" not in str(caught.value)
    assert "synthetic-private-detail" not in repr(caught.value)


def test_diagnostic_context_is_not_interpolated_into_exception_message():
    error = RouteNotFoundError(path="/synthetic-private-path")
    assert error.path == "/synthetic-private-path"
    assert error.path not in str(error)
    assert error.path not in repr(error)
