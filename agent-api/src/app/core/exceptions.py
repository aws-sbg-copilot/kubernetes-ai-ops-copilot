"""Service failures; HTTP mapping belongs to the API layer."""


class AgentUnavailableError(Exception):
    """Legacy MCP-unavailable signal; prefer MCPUnavailableError in new clients."""


class MCPUnavailableError(AgentUnavailableError):
    """MCP or Kubernetes query service is unavailable."""


class LLMUnavailableError(Exception):
    """LLM service invocation failed."""


class RequestTimeoutError(Exception):
    """The overall request deadline was exceeded."""
