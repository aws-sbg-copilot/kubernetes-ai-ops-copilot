"""Resolve application-scoped dependencies."""
from fastapi import Request
from app.agent.orchestrator import AgentOrchestrator
from app.core.config import Settings


def get_settings(request: Request) -> Settings:
    return request.app.state.settings


def get_orchestrator(request: Request) -> AgentOrchestrator:
    return request.app.state.orchestrator


def get_trace_id(request: Request) -> str:
    return request.state.trace_id
