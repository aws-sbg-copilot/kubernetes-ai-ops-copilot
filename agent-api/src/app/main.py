"""ASGI application factory with startup-time settings validation."""
from collections.abc import Callable
from contextlib import asynccontextmanager
from uuid import uuid4
from threading import Lock
from fastapi import FastAPI, Request
from app.agent.schemas import AnalysisProgress
from app.agent.orchestrator import AgentOrchestrator
from app.agent.runtime import RuntimeOrchestrator
from app.api.routes.chat import router as chat_router
from app.api.routes.config import router as config_router
from app.api.routes.health import router as health_router
from app.core.config import Settings, load_settings
from app.core.exception.handlers import register_exception_handlers, unexpected_error_handler


def create_app(
    *,
    settings_loader: Callable[[], Settings] = load_settings,
    orchestrator_factory: Callable[[Settings], AgentOrchestrator] | None = None,
) -> FastAPI:

    #Fast API life span 정의
    @asynccontextmanager
    async def lifespan(application: FastAPI):
        settings = settings_loader()
        application.state.settings = settings
        application.state.analysis_slot = Lock()
        application.state.orchestrator = (
            orchestrator_factory(settings)
            if orchestrator_factory is not None
            else RuntimeOrchestrator(settings)
        )
        try:
            yield
        finally:
            del application.state.orchestrator
            del application.state.settings
            del application.state.analysis_slot

    #Fast API 인스턴스 생성
    application = FastAPI(title="Kubernetes AI Ops Agent API", lifespan=lifespan)

    register_exception_handlers(application)

    #인스턴스에 middleware 규칙 추가
    @application.middleware("http")
    async def assign_trace_id(request: Request, call_next):
        request.state.trace_id = str(uuid4())
        request.state.progress = AnalysisProgress()
        try:
            response = await call_next(request)
        except Exception as exc:
            response = await unexpected_error_handler(request, exc)
        response.headers["X-Trace-ID"] = request.state.trace_id
        return response

    #인스턴스에 router 지정
    application.include_router(health_router)
    application.include_router(config_router)
    application.include_router(chat_router)
    return application


app = create_app()
