"""FastAPI transport: one in-memory world and a bounded queue per connection."""

import asyncio
import json
import logging
import os
import time
from contextlib import asynccontextmanager, suppress
from dataclasses import dataclass, field

import anyio
from fastapi import FastAPI, WebSocket, WebSocketDisconnect

from .game import Game

logger = logging.getLogger("cellverse")
MAX_MESSAGE_BYTES = 512


@dataclass(frozen=True)
class Settings:
    allowed_origins: tuple[str, ...] = ("http://localhost:8080", "http://127.0.0.1:8080")
    max_players: int = 32
    dev_mode: bool = False

    def __post_init__(self):
        if not 2 <= self.max_players <= 64:
            raise ValueError("CELLVERSE_MAX_PLAYERS must be between 2 and 64")

    @classmethod
    def from_env(cls):
        dev_mode = os.getenv("CELLVERSE_DEV_MODE", "0")
        if dev_mode not in ("0", "1"):
            raise ValueError("CELLVERSE_DEV_MODE must be 0 or 1")
        return cls(
            allowed_origins=tuple(s.strip() for s in os.getenv(
                "CELLVERSE_ALLOWED_ORIGINS", "http://localhost:8080,http://127.0.0.1:8080"
            ).split(",") if s.strip()),
            max_players=int(os.getenv("CELLVERSE_MAX_PLAYERS", "32")),
            dev_mode=dev_mode == "1",
        )


@dataclass
class Session:
    socket: WebSocket
    player_id: str | None = None
    outgoing: asyncio.Queue = field(default_factory=lambda: asyncio.Queue(maxsize=1))


def decode_message(text: str) -> dict:
    if len(text.encode("utf-8")) > MAX_MESSAGE_BYTES:
        raise ValueError("Message too large")
    message = json.loads(text)
    if not isinstance(message, dict):
        raise ValueError("Expected object")
    return message


def create_app(settings: Settings | None = None, game: Game | None = None) -> FastAPI:
    settings = settings or Settings.from_env()
    game = game or Game()
    sessions: dict[int, Session] = {}

    async def simulate():
        previous = time.monotonic()
        while True:
            await asyncio.sleep(0.05)
            now = time.monotonic()
            game.step(now - previous, now)
            previous = now
            if game.tick % 2:
                continue
            payload = json.dumps(game.snapshot(now), ensure_ascii=False, separators=(",", ":"))
            for session in tuple(sessions.values()):
                if session.player_id is None:
                    continue
                if session.outgoing.full():
                    session.outgoing.get_nowait()
                session.outgoing.put_nowait(payload)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        task = asyncio.create_task(simulate())
        yield
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task

    app = FastAPI(title="CELLVERSE game server", lifespan=lifespan)
    app.state.game = game

    @app.get("/healthz")
    async def health():
        return {"status": "ok", "players": len(game.players)}

    async def receive(session: Session):
        window, count = time.monotonic(), 0
        while True:
            raw = await asyncio.wait_for(session.socket.receive_text(), timeout=30)
            now = time.monotonic()
            if now - window >= 1:
                window, count = now, 0
            count += 1
            if count > 60:
                raise ValueError("Rate limit exceeded")
            message = decode_message(raw)
            match message:
                case {"type": "input", "dx": dx, "dy": dy} if set(message) == {"type", "dx", "dy"}:
                    game.move(session.player_id, dx, dy, now)
                case {"type": "respawn"} if len(message) == 1:
                    game.respawn(session.player_id, now)
                case {"type": "dev_grow", "action": action} if (
                    set(message) == {"type", "action"} and settings.dev_mode
                    and action in ("boost", "max")
                ):
                    game.grow_for_testing(session.player_id, maximum=action == "max")
                case _:
                    raise ValueError("Unknown message")

    async def send(session: Session):
        while True:
            payload = await session.outgoing.get()
            await asyncio.wait_for(session.socket.send_text(payload), timeout=2)

    @app.websocket("/ws")
    async def websocket(socket: WebSocket):
        origin = socket.headers.get("origin")
        if origin is not None and origin not in settings.allowed_origins:
            await socket.close(code=1008, reason="Origin not allowed")
            return
        await socket.accept()
        # Count pending joins too, so idle handshakes cannot grow without bound.
        if len(sessions) >= settings.max_players:
            await socket.close(code=1013, reason="Server full")
            return
        session = Session(socket)
        sessions[id(socket)] = session
        tasks = []
        try:
            raw = await asyncio.wait_for(socket.receive_text(), timeout=5)
            message = decode_message(raw)
            if set(message) != {"type", "nickname"} or message["type"] != "join":
                raise ValueError("Join first")
            player = game.join(message["nickname"])
            session.player_id = player.id
            logger.info("player_join players=%d", len(game.players))
            await asyncio.wait_for(socket.send_json({"type": "welcome", "id": player.id,
                                                    "protocol": 2,
                                                    "features": {"dev_growth": settings.dev_mode}}), timeout=2)
            tasks = [asyncio.create_task(receive(session)), asyncio.create_task(send(session))]
            done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                task.result()
        except WebSocketDisconnect:
            pass
        except (ValueError, KeyError, TypeError, OverflowError):
            with suppress(RuntimeError, OSError):
                await socket.close(code=1008, reason="Invalid game message")
        except (TimeoutError, OSError, RuntimeError):
            with suppress(RuntimeError, OSError):
                await socket.close(code=1001, reason="Connection ended")
        finally:
            sessions.pop(id(socket), None)
            if session.player_id is not None:
                game.remove(session.player_id)
                logger.info("player_leave players=%d", len(game.players))
            for task in tasks:
                task.cancel()
            # ASGI servers/test clients may cancel the request during disconnect.
            # Finish draining child tasks even inside an AnyIO cancellation scope.
            with anyio.CancelScope(shield=True):
                await asyncio.gather(*tasks, return_exceptions=True)

    return app


app = create_app()
