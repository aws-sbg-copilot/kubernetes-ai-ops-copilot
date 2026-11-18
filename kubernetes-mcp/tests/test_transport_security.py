"""Regression tests for MCP HTTP transport security."""

import pytest

pytest.importorskip("mcp")

from starlette.testclient import TestClient
from mcp_service import server as module


HEADERS = {
    "Content-Type": "application/json",
    "Accept": "application/json, text/event-stream",
}


@pytest.mark.parametrize(
    "service_namespace",
    [None, "container-1", "copilot-system"],
)
def test_http_transport_host_and_origin_policy(
    service_namespace, tmp_path
):
    namespace_file = tmp_path / "namespace"

    if service_namespace is not None:
        namespace_file.write_text(
            service_namespace + "\n",
            encoding="utf-8",
        )

    detected_namespace = module._service_namespace(namespace_file)

    assert detected_namespace == service_namespace

    test_server = module.Server(
        "Transport Security Test",
        on_list_tools=module.list_tools,
        on_call_tool=module.call_tool,
    )

    app = test_server.streamable_http_app(
        transport_security=module._build_transport_security(
            detected_namespace
        )
    )

    allowed_hosts = [
        "127.0.0.1:8000",
        "127.0.0.1:18000",
        "localhost:8000",
        "[::1]:8000",
        "kubernetes-mcp:8000",
    ]

    if service_namespace is not None:
        dns = f"kubernetes-mcp.{service_namespace}"

        allowed_hosts.extend([
            f"{dns}:8000",
            f"{dns}.svc:8000",
            f"{dns}.svc.cluster.local:8000",
        ])

    with TestClient(app) as client:

        # Allowed Hosts pass transport validation.
        for host in allowed_hosts:
            response = client.post(
                "/mcp",
                headers={**HEADERS, "Host": host},
                content="invalid-json",
            )

            assert response.status_code == 400, (
                host, response.status_code, response.text
            )

        # Unknown Hosts remain blocked.
        response = client.post(
            "/mcp",
            headers={
                **HEADERS,
                "Host": "untrusted.example:8000",
            },
            content="invalid-json",
        )

        assert response.status_code == 421

        # Service DNS from another Namespace is blocked.
        other_namespace = (
            "copilot-system"
            if service_namespace != "copilot-system"
            else "container-1"
        )

        response = client.post(
            "/mcp",
            headers={
                **HEADERS,
                "Host": (
                    f"kubernetes-mcp.{other_namespace}"
                    ".svc.cluster.local:8000"
                ),
            },
            content="invalid-json",
        )

        assert response.status_code == 421

        # Unknown browser Origins remain blocked.
        response = client.post(
            "/mcp",
            headers={
                **HEADERS,
                "Host": "kubernetes-mcp:8000",
                "Origin": "https://untrusted.example",
            },
            content="invalid-json",
        )

        assert response.status_code == 403

        # Local development Origins remain allowed.
        response = client.post(
            "/mcp",
            headers={
                **HEADERS,
                "Host": "localhost:8000",
                "Origin": "http://localhost:8000",
            },
            content="invalid-json",
        )

        assert response.status_code == 400


@pytest.mark.parametrize(
    "invalid_namespace",
    ["", "*", "team.example", "a" * 64],
)
def test_invalid_service_namespace_rejected(
    invalid_namespace,
):
    with pytest.raises(ValueError):
        module._build_transport_security(
            invalid_namespace
        )


def test_default_app_transport_policy():
    with TestClient(module.app) as client:
        response = client.post(
            "/mcp",
            headers={
                **HEADERS,
                "Host": "kubernetes-mcp:8000",
            },
            content="invalid-json",
        )

        assert response.status_code == 400

        response = client.post(
            "/mcp",
            headers={
                **HEADERS,
                "Host": "untrusted.example:8000",
            },
            content="invalid-json",
        )

        assert response.status_code == 421