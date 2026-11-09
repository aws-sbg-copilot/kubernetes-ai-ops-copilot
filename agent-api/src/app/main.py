"""ASGI application factory with startup-time settings validation."""
from collections.abc import Callable
from contextlib import asynccontextmanager
from uuid import uuid4
import logging
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from starlette.exceptions import HTTPException
from app.api.exception_handlers import error_response, http_error_handler, request_validation_error_handler
from app.agent.schemas import AnalysisProgress
from app.core.exceptions import AgentUnavailableError, LLMUnavailableError, RequestTimeoutError
from app.agent.orchestrator import AgentOrchestrator, UnavailableOrchestrator
from app.api.routes.chat import router as chat_router
from app.api.routes.config import router as config_router
from app.api.routes.health import router as health_router
from app.core.config import Settings, load_settings


def create_app(
    *,
    settings_loader: Callable[[], Settings] = load_settings,
    orchestrator_factory: Callable[[Settings], AgentOrchestrator] | None = None,
) -> FastAPI:
    @asynccontextmanager
    async def lifespan(application: FastAPI):
        settings = settings_loader()
        application.state.settings = settings
        application.state.orchestrator = (
            orchestrator_factory(settings)
            if orchestrator_factory is not None
            else UnavailableOrchestrator()
        )
        try:
            yield
        finally:
            del application.state.orchestrator
            del application.state.settings

    application = FastAPI(title="Kubernetes AI Ops Agent API", lifespan=lifespan)
    application.add_exception_handler(
        RequestValidationError, request_validation_error_handler
    )
    application.add_exception_handler(HTTPException, http_error_handler)

    @application.middleware("http")
    async def assign_trace_id(request: Request, call_next):
        request.state.trace_id = str(uuid4())
        request.state.progress = AnalysisProgress()
        try:
            response = await call_next(request)
        except LLMUnavailableError:
            response = error_response(request, 502)
        except AgentUnavailableError:
            response = error_response(request, 503)
        except RequestTimeoutError:
            response = error_response(request, 504)
        except Exception:
            logging.getLogger(__name__).error(
                "Request failed trace_id=%s", request.state.trace_id
            )
            response = error_response(request, 500)
        response.headers["X-Trace-ID"] = request.state.trace_id
        return response

    application.include_router(health_router)
    application.include_router(config_router)
    application.include_router(chat_router)
    return application


app = create_app()
