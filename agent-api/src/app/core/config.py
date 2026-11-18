"""Validated runtime settings; importing this module performs no I/O."""

from pathlib import Path
from typing import Annotated

from pydantic import Field, HttpUrl, SecretStr, StringConstraints, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Environment configuration shared by the API and Agent components."""

    #setting 클래스의 configuration
    model_config = SettingsConfigDict(
        env_file=None,
        case_sensitive=False,
        extra="ignore",
        frozen=True,
        hide_input_in_errors=True,
        allow_inf_nan=False,
    )

    #setting 클래스에서 사용할 field
    llm_model: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
    # Mock development does not require credentials. The real LLM client must
    # require a key when it is constructed.
    openai_api_key: SecretStr | None = Field(default=None, repr=False, exclude=True)
    target_namespace: Annotated[
        str,
        StringConstraints(
            min_length=1,
            max_length=63,
            pattern=r"^[a-z0-9]([-a-z0-9]*[a-z0-9])?$",
        ),
    ]
    mcp_server_url: HttpUrl = Field(default="http://localhost:8000/mcp", repr=False)
    agent_max_llm_calls: int = Field(default=6, gt=0)
    agent_max_mcp_calls: int = Field(default=8, gt=0)
    agent_request_timeout_seconds: float = Field(default=60, gt=0)
    mcp_tool_timeout_seconds: float = Field(default=10, gt=0)

    #field에 대한 추가 검증
    @field_validator("openai_api_key", mode="before")
    @classmethod
    def normalize_empty_key(cls, value: object) -> object:
        if isinstance(value, str) and not value.strip():
            return None
        return value

    @field_validator("mcp_server_url")
    @classmethod
    def validate_mcp_url(cls, value: HttpUrl) -> HttpUrl:
        if value.username is not None or value.password is not None:
            raise ValueError("MCP URL must not contain credentials")
        if value.fragment is not None:
            raise ValueError("MCP URL must not contain a fragment")
        return value


def load_settings(env_file: str | Path | None = None) -> Settings:
    """Load on demand; process environment overrides an explicitly supplied file.

    Application lifespan calls this once and injects the result.
    No implicit dotenv search or global settings cache is used.
    """
    return Settings(_env_file="../.env", _env_file_encoding="utf-8")
