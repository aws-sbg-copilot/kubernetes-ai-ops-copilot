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

from .game import Game, nickname
from .memory import PlayerMemory, validate_player_memory_mib
from .telemetry import MemoryReader
from .resume import checkpoint, parse_checkpoint, restore_player

# Inherit Uvicorn's console handler so INFO evidence appears in container logs.
logger = logging.getLogger("uvicorn.error.cellverse")
MAX_MESSAGE_BYTES = 512
MAX_JOIN_BYTES = 1024


@dataclass(frozen=True)
class Settings:
    allowed_origins: tuple[str, ...] = ("http://localhost:8080", "http://127.0.0.1:8080")
    max_players: int = 32
    dev_mode: bool = False
    player_memory_mib: int = 0

    def __post_init__(self):
        if not 2 <= self.max_players <= 64:
            raise ValueError("CELLVERSE_MAX_PLAYERS must be between 2 and 64")
        validate_player_memory_mib(self.player_memory_mib)

    @classmethod
    def from_env(cls):
        dev_mode = os.getenv("CELLVERSE_DEV_MODE", "0")
        if dev_mode not in ("0", "1"):
            raise ValueError("CELLVERSE_DEV_MODE must be 0 or 1")
        try:
            player_memory_mib = int(os.getenv("CELLVERSE_PLAYER_MEMORY_MIB", "0"))
        except ValueError:
            raise ValueError("CELLVERSE_PLAYER_MEMORY_MIB must be an integer between 0 and 64") from None
        return cls(
            allowed_origins=tuple(s.strip() for s in os.getenv(
                "CELLVERSE_ALLOWED_ORIGINS", "http://localhost:8080,http://127.0.0.1:8080"
            ).split(",") if s.strip()),
            max_players=int(os.getenv("CELLVERSE_MAX_PLAYERS", "32")),
            dev_mode=dev_mode == "1",
            player_memory_mib=player_memory_mib,
        )


@dataclass
class Session:
    socket: WebSocket
    player_id: str | None = None
    checkpoint: dict | None = None
    checkpoint_at: float = 0
    checkpoint_alive: bool | None = None
    outgoing: asyncio.Queue = field(default_factory=lambda: asyncio.Queue(maxsize=1))


def decode_message(text: str, *, joining=False) -> dict:
    size = len(text.encode("utf-8"))
    if size > (MAX_JOIN_BYTES if joining else MAX_MESSAGE_BYTES):
        raise ValueError("Message too large")
    message = json.loads(text)
    if not isinstance(message, dict):
        raise ValueError("Expected object")
    if size > MAX_MESSAGE_BYTES and not (joining and set(message) == {"type", "nickname", "resume_state"}
                                          and message.get("type") == "join"):
        raise ValueError("Message too large")
    return message


def create_app(settings: Settings | None = None, game: Game | None = None,
               memory_reader: MemoryReader | None = None) -> FastAPI:
    settings = settings or Settings.from_env()
    game = game or Game()
    sessions: dict[int, Session] = {}
    player_memory = PlayerMemory(settings.player_memory_mib)
    memory_reader = memory_reader or MemoryReader()
    telemetry = None

    async def sample_memory():
        nonlocal telemetry
        while True:
            # The macOS fallback launches ps; keep sampling off the game loop.
            sample = await asyncio.to_thread(memory_reader.sample)
            telemetry = {**sample, "players": len(game.players),
                         "experiment_bytes": player_memory.allocated_bytes,
                         "per_player_bytes": player_memory.bytes_per_player}
            await asyncio.sleep(1)

    async def simulate():
        previous = time.monotonic()
        while True:
            await asyncio.sleep(0.05)
            now = time.monotonic()
            game.step(now - previous, now)
            previous = now
            if game.tick % 2:
                continue
            snapshot = game.snapshot(now)
            snapshot["telemetry"] = telemetry
            for session in tuple(sessions.values()):
                if session.player_id is None:
                    continue
                if session.outgoing.full():
                    session.outgoing.get_nowait()
                player = game.players[session.player_id]
                if now >= session.checkpoint_at or session.checkpoint_alive != player.alive:
                    session.checkpoint = checkpoint(player, now=now)
                    session.checkpoint_at, session.checkpoint_alive = now + 1, player.alive
                outgoing = json.dumps({**snapshot, "resume_state": session.checkpoint},
                                      ensure_ascii=False, separators=(",", ":"))
                session.outgoing.put_nowait(outgoing)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        task = asyncio.create_task(simulate())
        memory_task = asyncio.create_task(sample_memory())
        logger.info("memory_experiment per_player_mib=%d max_players=%d enabled=%s",
                    settings.player_memory_mib, settings.max_players, settings.player_memory_mib > 0)
        try:
            yield
        finally:
            task.cancel()
            memory_task.cancel()
            try:
                await asyncio.gather(task, memory_task, return_exceptions=True)
            finally:
                player_memory.close()

    app = FastAPI(title="CELLVERSE game server", lifespan=lifespan)
    app.state.game = game
    app.state.player_memory = player_memory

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
            message = decode_message(raw, joining=True)
            if (not {"type", "nickname"} <= set(message)
                or set(message) - {"type", "nickname", "resume_state"} or message["type"] != "join"):
                raise ValueError("Join first")
            name = nickname(message["nickname"])
            saved = parse_checkpoint(message.get("resume_state"))
            player = game.join(name)
            if saved:
                restore_player(game, player, saved)
            session.player_id = player.id
            # Log before touching pages: an actual kernel OOM kill cannot run
            # Python exception handlers or reliably produce a final log line.
            logger.info("player_memory_allocating players=%d per_player_mib=%d experiment_bytes=%d",
                        len(game.players), settings.player_memory_mib, player_memory.allocated_bytes)
            try:
                player_memory.allocate(player.id)
            except (MemoryError, OSError):
                logger.warning("player_memory_allocation_failed players=%d per_player_mib=%d",
                               len(game.players), settings.player_memory_mib)
                await socket.close(code=1013, reason="Memory allocation unavailable")
                return
            logger.info("player_join players=%d experiment_buffers=%d experiment_bytes=%d",
                        len(game.players), player_memory.count, player_memory.allocated_bytes)
            session.checkpoint = checkpoint(player)
            session.checkpoint_at = time.monotonic() + 1
            session.checkpoint_alive = player.alive
            welcome = {"type": "welcome", "id": player.id, "protocol": 2,
                       "resumed": saved is not None, "resume_state": session.checkpoint,
                       "features": {"dev_growth": settings.dev_mode, "personal_resume": True}}
            await asyncio.wait_for(socket.send_json(welcome), timeout=2)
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
                player_memory.release(session.player_id)
                game.remove(session.player_id)
                logger.info("player_leave players=%d experiment_buffers=%d experiment_bytes=%d",
                            len(game.players), player_memory.count, player_memory.allocated_bytes)
            for task in tasks:
                task.cancel()
            # ASGI servers/test clients may cancel the request during disconnect.
            # Finish draining child tasks even inside an AnyIO cancellation scope.
            with anyio.CancelScope(shield=True):
                await asyncio.gather(*tasks, return_exceptions=True)

    return app


app = create_app()
