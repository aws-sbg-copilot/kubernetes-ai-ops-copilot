"""Regression test for MCP HTTP transport security."""

import pytest

pytest.importorskip("mcp")

from starlette.testclient import TestClient
from mcp_service import server as module


def test_http_transport_host_and_origin_policy():
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
    }

    allowed_hosts = [
        "127.0.0.1:8000",
        "127.0.0.1:18000",
        "localhost:8000",
        "[::1]:8000",
        "kubernetes-mcp:8000",
        "kubernetes-mcp.copilot-system:8000",
        "kubernetes-mcp.copilot-system.svc:8000",
        "kubernetes-mcp.copilot-system.svc.cluster.local:8000",
    ]

    with TestClient(module.app) as client:

        # Allowed hosts should pass Host validation.
        for host in allowed_hosts:
            response = client.post(
                "/mcp",
                headers={**headers, "Host": host},
                content="invalid-json",
            )

            assert response.status_code == 400, (
                host, response.status_code, response.text
            )

        # Unknown hosts must remain blocked.
        response = client.post(
            "/mcp",
            headers={
                **headers,
                "Host": "untrusted.example:8000",
            },
            content="invalid-json",
        )

        assert response.status_code == 421

        # Untrusted browser origins must remain blocked.
        response = client.post(
            "/mcp",
            headers={
                **headers,
                "Host": "kubernetes-mcp:8000",
                "Origin": "https://untrusted.example",
            },
            content="invalid-json",
        )

        assert response.status_code == 403