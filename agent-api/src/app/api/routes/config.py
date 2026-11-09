"""Expose only the configured analysis namespace without upstream calls."""

from typing import Annotated

from fastapi import APIRouter, Depends

from app.api.dependencies import get_settings
from app.api.schemas.config import ConfigResponse
from app.api.schemas.chat import ErrorResponse
from app.core.config import Settings

router = APIRouter()


@router.get("/api/config", response_model=ConfigResponse, responses={500: {"model": ErrorResponse}})
async def get_config(settings: Annotated[Settings, Depends(get_settings)]) -> ConfigResponse:
    return ConfigResponse(target_namespace=settings.target_namespace)
