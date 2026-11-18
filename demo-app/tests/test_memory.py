"""Memory lifecycle regression tests; running these does not trigger an OOM."""

import mmap

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from cellverse import memory
from cellverse.game import Game
from cellverse.memory import MIB, PlayerMemory
from cellverse.server import Settings, create_app
from test_server import join, until


@pytest.fixture
def mappings(monkeypatch):
    created = []

    class Mapping:
        def __init__(self, fd, size, *, flags):
            assert fd == -1 and flags == mmap.MAP_PRIVATE
            self.size, self.writes, self.closed = size, {}, False
            created.append(self)

        def __setitem__(self, offset, value):
            self.writes[offset] = value

        def close(self):
            self.closed = True

    monkeypatch.setattr(memory.mmap, "mmap", Mapping)
    return created


def test_default_mode_does_not_allocate(mappings):
    pool = PlayerMemory()
    pool.allocate("a")
    pool.release("a")
    pool.close()
    assert mappings == []
    assert pool.count == pool.allocated_bytes == 0


def test_each_player_gets_one_buffer_with_every_page_written(mappings):
    pool = PlayerMemory(2)
    pool.allocate("a")
    pool.allocate("b")
    assert pool.count == 2 and pool.allocated_bytes == 4 * MIB
    assert all(buffer.size == 2 * MIB for buffer in mappings)
    expected = dict.fromkeys(range(0, 2 * MIB, mmap.PAGESIZE), 1)
    assert all(buffer.writes == expected for buffer in mappings)
    with pytest.raises(ValueError, match="already"):
        pool.allocate("a")
    assert len(mappings) == 2
    pool.release("a")
    assert mappings[0].closed and not mappings[1].closed
    assert pool.count == 1 and pool.allocated_bytes == 2 * MIB
    pool.release("a")  # Cleanup is safe when repeated.
    pool.close()
    pool.close()
    assert mappings[1].closed and pool.allocated_bytes == 0


def test_partial_page_write_failure_closes_the_mapping(monkeypatch):
    class FailedMapping:
        closed = False

        def __setitem__(self, offset, value):
            raise MemoryError("synthetic page allocation failure")

        def close(self):
            self.closed = True

    buffer = FailedMapping()
    monkeypatch.setattr(memory.mmap, "mmap", lambda *args, **kwargs: buffer)
    pool = PlayerMemory(1)
    with pytest.raises(MemoryError):
        pool.allocate("a")
    assert buffer.closed
    assert pool.count == pool.allocated_bytes == 0


def test_memory_setting_is_opt_in_and_configurable(monkeypatch):
    monkeypatch.delenv("CELLVERSE_PLAYER_MEMORY_MIB", raising=False)
    assert Settings.from_env().player_memory_mib == 0
    for value in (0, 1, 24, 64):
        monkeypatch.setenv("CELLVERSE_PLAYER_MEMORY_MIB", str(value))
        assert Settings.from_env().player_memory_mib == value


@pytest.mark.parametrize("value", ["-1", "65", "1.5", "true", "", "invalid"])
def test_invalid_memory_env_fails_at_startup(monkeypatch, value):
    monkeypatch.setenv("CELLVERSE_PLAYER_MEMORY_MIB", value)
    with pytest.raises(ValueError, match="CELLVERSE_PLAYER_MEMORY_MIB"):
        Settings.from_env()


@pytest.mark.parametrize("value", [-1, 65, 1.5, True])
def test_invalid_direct_memory_setting_is_rejected(value):
    with pytest.raises(ValueError, match="CELLVERSE_PLAYER_MEMORY_MIB"):
        Settings(player_memory_mib=value)
    with pytest.raises(ValueError, match="CELLVERSE_PLAYER_MEMORY_MIB"):
        PlayerMemory(value)


def test_join_leave_rejoin_and_capacity_manage_only_active_buffers(mappings):
    app = create_app(Settings(max_players=2, player_memory_mib=1))
    pool = app.state.player_memory
    with TestClient(app) as client:
        with client.websocket_connect("/ws") as a:
            old_id = join(a, "same-name")
            with client.websocket_connect("/ws") as b:
                join(b, "second")
                assert pool.count == 2 and pool.allocated_bytes == 2 * MIB
                with client.websocket_connect("/ws") as full:
                    with pytest.raises(WebSocketDisconnect) as error:
                        full.receive_json()
                    assert error.value.code == 1013
                assert len(mappings) == 2
            # A new state with one player proves the second session's finally ran.
            until(a, lambda s: len(s["players"]) == 1)
            assert pool.count == 1 and mappings[1].closed
        with client.websocket_connect("/ws") as fresh:
            fresh_id = join(fresh, "same-name")
            assert fresh_id != old_id
            until(fresh, lambda s: len(s["players"]) == 1)
            assert pool.count == 1 and pool.allocated_bytes == MIB
    assert pool.count == 0 and all(buffer.closed for buffer in mappings)


def test_invalid_join_allocates_nothing(mappings):
    app = create_app(Settings(player_memory_mib=1))
    with TestClient(app) as client:
        with client.websocket_connect("/ws") as socket:
            socket.send_json({"type": "join", "nickname": ""})
            with pytest.raises(WebSocketDisconnect):
                socket.receive_json()
    assert mappings == []
    assert app.state.player_memory.count == 0


def test_game_death_and_respawn_keep_the_same_connection_buffer(mappings):
    game = Game(food_count=0, hazard_count=0)
    app = create_app(Settings(player_memory_mib=1), game)
    with TestClient(app) as client:
        with client.websocket_connect("/ws") as socket:
            player_id = join(socket, "cell")
            game.players[player_id].cells.clear()
            until(socket, lambda s: not s["players"][0]["alive"])
            assert app.state.player_memory.count == 1
            socket.send_json({"type": "respawn"})
            until(socket, lambda s: s["players"][0]["alive"])
            assert len(mappings) == 1 and not mappings[0].closed
    assert mappings[0].closed


def test_protocol_error_releases_player_buffer(mappings):
    app = create_app(Settings(player_memory_mib=1))
    with TestClient(app) as client:
        with client.websocket_connect("/ws") as socket:
            join(socket, "cell")
            socket.send_json({"type": "unknown"})
            with pytest.raises(WebSocketDisconnect) as error:
                while True:
                    socket.receive_json()
            assert error.value.code == 1008
    assert app.state.player_memory.count == 0
    assert mappings[0].closed


@pytest.mark.parametrize("failure", [MemoryError, OSError])
def test_allocation_failure_rejects_join_and_removes_player(monkeypatch, failure):
    app = create_app(Settings(player_memory_mib=1))

    def fail(player_id):
        raise failure("synthetic allocation failure, not an OOM kill")

    monkeypatch.setattr(app.state.player_memory, "allocate", fail)
    with TestClient(app) as client:
        with client.websocket_connect("/ws") as socket:
            socket.send_json({"type": "join", "nickname": "cell"})
            with pytest.raises(WebSocketDisconnect) as error:
                socket.receive_json()
            assert error.value.code == 1013
    assert app.state.game.players == {}
    assert app.state.player_memory.count == 0


def test_lifespan_cleanup_closes_remaining_buffers(mappings):
    app = create_app(Settings(player_memory_mib=1))
    with TestClient(app):
        app.state.player_memory.allocate("test-only")
        assert app.state.player_memory.count == 1
    assert app.state.player_memory.count == 0 and mappings[0].closed
