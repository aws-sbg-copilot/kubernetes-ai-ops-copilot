"""Independent static web server for local development (not production hosting)."""

import argparse
import json
import os
import io
import re
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

STATIC = Path(__file__).resolve().parent.parent / "web"


def normalize_base_path(value: str) -> str:
    normalized = value if value.endswith("/") else value + "/"
    if not value or not re.fullmatch(r"/(?:[A-Za-z0-9_-]+/)*", normalized):
        raise ValueError("CELLVERSE_BASE_PATH must be / or an absolute path such as /container-1/game/")
    return normalized


class Handler(SimpleHTTPRequestHandler):
    def send_head(self):
        if urlsplit(self.path).path in ("/", "/index.html"):
            body = (STATIC / "index.html").read_text().replace(
                '<base href="/">', f'<base href="{self.server.base_path}">', 1).encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            return io.BytesIO(body)
        return super().send_head()

    def end_headers(self):
        # This is a development server: HTML and imported modules must not
        # remain fresh in the browser after a local code change.
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self):
        if urlsplit(self.path).path == "/game-config.json":
            body = json.dumps({"ws_url": self.server.ws_url,
                               "base_path": self.server.base_path, "game_port": self.server.game_port}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()


def create_server(host="127.0.0.1", port=8080, game_port=8000, *, base_path=None, ws_url=None):
    base_path = normalize_base_path(base_path if base_path is not None else os.getenv("CELLVERSE_BASE_PATH", "/"))
    if not 1 <= game_port <= 65535:
        raise ValueError("game_port must be between 1 and 65535")
    server = ThreadingHTTPServer((host, port), partial(Handler, directory=str(STATIC)))
    server.game_port = game_port
    server.base_path = base_path
    server.ws_url = ws_url if ws_url is not None else os.getenv("CELLVERSE_WS_URL", "")
    return server


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8080)
    parser.add_argument("--game-port", type=int, default=8000)
    args = parser.parse_args()
    server = create_server(args.host, args.port, args.game_port)
    print(f"CELLVERSE web: http://{args.host}:{args.port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
