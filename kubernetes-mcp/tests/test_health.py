import pytest

pytest.importorskip("mcp")
from starlette.testclient import TestClient
from mcp_service import server as module


def test_health_returns_200():
    client = TestClient(module.app)
    res = client.get("/health")
    assert res.status_code == 200
    assert res.text == "OK"
