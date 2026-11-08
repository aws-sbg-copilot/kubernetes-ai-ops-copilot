"""Application errors without transport-specific behavior."""


class AgentUnavailableError(Exception):
    """Agent or an upstream service is unavailable."""
