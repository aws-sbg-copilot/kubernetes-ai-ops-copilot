"""Personal-state tests; no actual OOM, Docker or Kubernetes calls."""
import json

import pytest
from fastapi.testclient import TestClient

from cellverse.game import Cell, Game, HEIGHT, START_MASS, WIDTH
from cellverse.resume import checkpoint, parse_checkpoint, restore_player
from cellverse.server import Settings, create_app, decode_message
from test_server import until


def sample_player():
    game = Game(food_count=0, seed=1)
    player = game.join("세포", now=100)
    player.cells = [Cell("one", 500, 600, 1600, merge_at=125),
                    Cell("two", 700, 600, 400, merge_at=120)]
    return game, player


def test_roundtrip_fragments_positions_color_and_merge_delay():
    game, player = sample_player()
    saved = parse_checkpoint(checkpoint(player, now=100))
    game.remove(player.id)
    fresh = game.join(player.name, now=200)
    restore_player(game, fresh, saved, now=200)
    assert fresh.id != player.id and fresh.color == player.color
    assert [(c.x, c.y, c.mass, c.merge_at) for c in fresh.cells] == [
        (500, 600, 1600, 225), (700, 600, 400, 220)]
    assert all(c.vx == c.vy == 0 for c in fresh.cells)


@pytest.mark.parametrize("data", [None, "old-signed-token", {}, [],
    {"color": "invalid", "cells": []},
    {"color": [], "cells": []},
    {"color": "#42e8e0", "cells": None}])
def test_malformed_state_is_ignored(data):
    assert parse_checkpoint(data) is None


@pytest.mark.parametrize("index,value", [(0, float("nan")), (0, float("inf")),
    (0, -1), (0, WIDTH + 1), (1, HEIGHT + 1), (0, True), (2, 0), (2, 40001),
    (2, 1.5), (2, True), (3, -1), (3, 30001), (3, "30")])
def test_bad_numbers_are_rejected(index, value):
    _, player = sample_player()
    data = checkpoint(player, now=100)
    data["cells"][0][index] = value
    assert parse_checkpoint(data) is None


def test_cell_count_and_total_mass_are_bounded():
    _, player = sample_player()
    data = checkpoint(player)
    data["cells"] = [[500, 600, 100, 0]] * 9
    assert parse_checkpoint(data) is None
    data["cells"] = [[500, 600, 30000, 0]] * 2
    assert parse_checkpoint(data) is None


def test_largest_checkpoint_fits_join_and_normal_message_limit_is_unchanged():
    _, player = sample_player()
    player.cells = [Cell(str(i), 1999.99, 1299.99, 5000, merge_at=130) for i in range(8)]
    state = checkpoint(player, now=100)
    raw = json.dumps({"type": "join", "nickname": "세" * 16, "resume_state": state})
    assert len(raw.encode()) <= 1024
    assert decode_message(raw, joining=True)["resume_state"] == state
    with pytest.raises(ValueError):
        decode_message(raw.ljust(600))
    with pytest.raises(ValueError):
        decode_message(json.dumps({"type": "join", "nickname": "x", "padding": "x" * 600}), joining=True)


def test_dead_state_remains_dead():
    game, player = sample_player()
    player.cells = []
    restore_player(game, player, parse_checkpoint(checkpoint(player)))
    assert not player.alive


def test_occupied_location_relocates_but_preserves_mass():
    game, player = sample_player()
    saved = parse_checkpoint(checkpoint(player))
    other = game.join("other")
    other.cells = [Cell("occupied", 500, 600, 100)]
    restore_player(game, player, saved)
    assert player.mass == 2000
    assert (player.cells[0].x, player.cells[0].y) != (500, 600)


def test_fresh_server_restores_state_without_keys_and_allocates_fresh_buffer(monkeypatch):
    from cellverse.memory import PlayerMemory
    allocated, released = [], []
    monkeypatch.setattr(PlayerMemory, "allocate", lambda self, pid: allocated.append(pid))
    monkeypatch.setattr(PlayerMemory, "release", lambda self, pid: released.append(pid))
    _, player = sample_player()
    saved = checkpoint(player)
    app = create_app(Settings(player_memory_mib=24), game=Game(food_count=0, seed=7))
    with TestClient(app) as client:
        with client.websocket_connect("/ws") as socket:
            socket.send_json({"type": "join", "nickname": player.name, "resume_state": saved})
            welcome = socket.receive_json()
            assert welcome["resumed"] and welcome["features"]["personal_resume"]
            new_id = welcome["id"]
            assert new_id != player.id
            restored = app.state.game.players[new_id]
            assert restored.mass == 2000
            assert [(c.x, c.y) for c in restored.cells] == [(500, 600), (700, 600)]
            assert parse_checkpoint(welcome["resume_state"])
            client.portal.call(app.state.game.grow_for_testing, new_id)
            state = until(socket, lambda s: s.get("resume_state") != welcome["resume_state"])
            saved = state["resume_state"]
            assert parse_checkpoint(saved)
            assert allocated == [new_id]
        assert new_id in released and app.state.game.players == {}
    second = create_app(game=Game(food_count=0, seed=8))
    with TestClient(second) as client:
        with client.websocket_connect("/ws") as socket:
            socket.send_json({"type": "join", "nickname": player.name, "resume_state": saved})
            assert socket.receive_json()["resumed"]


@pytest.mark.parametrize("saved", [None, "bad-state", {"cells": "bad"}])
def test_missing_or_invalid_state_starts_fresh(saved):
    app = create_app(game=Game(food_count=0))
    with TestClient(app) as client:
        with client.websocket_connect("/ws") as socket:
            socket.send_json({"type": "join", "nickname": "세포", "resume_state": saved})
            welcome = socket.receive_json()
            assert welcome["resumed"] is False
            assert welcome["features"]["personal_resume"] is True
            assert app.state.game.players[welcome["id"]].mass == START_MASS
            assert parse_checkpoint(welcome["resume_state"])
