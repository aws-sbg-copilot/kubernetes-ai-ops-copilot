"""Loopback HTTP checks; the prefix-stripping proxy is a test double, not Nginx."""

import json
import threading
from contextlib import contextmanager
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urljoin

import pytest

from cellverse.web import create_server, normalize_base_path


@contextmanager
def running(server):
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}"
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)


def get(origin, path):
    connection = HTTPConnection("127.0.0.1", int(origin.rsplit(":", 1)[1]), timeout=3)
    try:
        connection.request("GET", path)
        response = connection.getresponse()
        return response.status, dict(response.getheaders()), response.read()
    finally:
        connection.close()


@pytest.mark.parametrize("base", ["/", "/container-1/game/"])
def test_assets_and_config_through_root_or_prefix_proxy(base):
    web = create_server(port=0, base_path=base, ws_url="", game_port=18000)
    forwarded = []

    class Proxy(BaseHTTPRequestHandler):
        def do_GET(self):
            if not self.path.startswith(base):
                self.send_error(404)
                return
            internal = "/" + self.path[len(base):]
            forwarded.append(internal)
            status, headers, body = get(upstream, internal)
            self.send_response(status)
            self.send_header("Content-Type", headers.get("Content-Type", ""))
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    with running(web) as upstream:
        with running(ThreadingHTTPServer(("127.0.0.1", 0), Proxy)) as public:
            status, _, html = get(public, base)
            assert status == 200
            assert f'<base href="{base}">'.encode() in html
            assert b'href="style.css"' in html and b'src="app.js"' in html
            assert b'class="brand" href="./"' in html
            for asset in ["style.css", "app.js", "connection.mjs", "telemetry.mjs", "urls.mjs"]:
                assert get(public, urljoin(base, asset))[0] == 200
            status, _, body = get(public, base + "game-config.json?v=test")
            assert status == 200
            assert json.loads(body) == {"base_path": base, "game_port": 18000, "ws_url": ""}
            assert "/game-config.json?v=test" in forwarded
            assert get(public, base + "missing.js")[0] == 404
        # The actual upstream deliberately still serves only internal root paths.
        status, headers, _ = get(upstream, "/?v=refresh")
        assert status == 200 and headers["Cache-Control"] == "no-store"
        assert get(upstream, "/app.js?v=refresh")[0] == 200


def test_env_is_applied_once_to_web_server(monkeypatch):
    monkeypatch.setenv("CELLVERSE_BASE_PATH", "/container-1/game")
    monkeypatch.setenv("CELLVERSE_WS_URL", "/container-1/game/ws")
    with running(create_server(port=0)) as origin:
        config = json.loads(get(origin, "/game-config.json")[2])
        assert config["base_path"] == "/container-1/game/"
        assert config["ws_url"] == "/container-1/game/ws"
        assert b'<base href="/container-1/game/">' in get(origin, "/index.html")[2]


def test_default_root_config(monkeypatch):
    monkeypatch.delenv("CELLVERSE_BASE_PATH", raising=False)
    monkeypatch.delenv("CELLVERSE_WS_URL", raising=False)
    server = create_server(port=0)
    try:
        assert server.base_path == "/" and server.ws_url == ""
    finally:
        server.server_close()


@pytest.mark.parametrize("path", ["", "relative", "//host/", "/../", "/x?y", "/x#y", '/x"/', "/%2e%2e/", "/a//b/"])
def test_invalid_base_path_is_rejected_before_binding(path):
    with pytest.raises(ValueError, match="CELLVERSE_BASE_PATH"):
        create_server(port=0, base_path=path)


def test_base_normalization_and_port_validation():
    assert normalize_base_path("/") == "/"
    assert normalize_base_path("/container-1/game") == "/container-1/game/"
    with pytest.raises(ValueError, match="game_port"):
        create_server(port=0, game_port=0)
