"""Public configuration exposed to the Frontend."""

from pydantic import BaseModel


class ConfigResponse(BaseModel):
    target_namespace: str
