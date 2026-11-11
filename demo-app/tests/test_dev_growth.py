import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from cellverse.game import Cell, Game, MAX_MASS
from cellverse.server import Settings, create_app
from test_server import join, until


def test_dev_mode_must_be_explicitly_enabled(monkeypatch):
    monkeypatch.delenv("CELLVERSE_DEV_MODE", raising=False)
    assert not Settings.from_env().dev_mode
    monkeypatch.setenv("CELLVERSE_DEV_MODE", "1")
    assert Settings.from_env().dev_mode
    monkeypatch.setenv("CELLVERSE_DEV_MODE", "0")
    assert not Settings.from_env().dev_mode
    monkeypatch.setenv("CELLVERSE_DEV_MODE", "true")
    with pytest.raises(ValueError, match="CELLVERSE_DEV_MODE"):
        Settings.from_env()


def test_normal_server_blocks_even_direct_dev_messages():
    game = Game(food_count=0, hazard_count=0)
    with TestClient(create_app(Settings(dev_mode=False), game)) as client:
        with client.websocket_connect("/ws") as socket:
            socket.send_json({"type": "join", "nickname": "normal"})
            welcome = socket.receive_json()
            assert welcome["features"]["dev_growth"] is False
            player = game.players[welcome["id"]]
            socket.send_json({"type": "dev_grow", "action": "max"})
            with pytest.raises(WebSocketDisconnect) as error:
                while True:
                    socket.receive_json()
            assert error.value.code == 1008
            assert player.mass == 100


def test_dev_growth_only_changes_sender_and_respects_cap():
    game = Game(food_count=0, hazard_count=0)
    with TestClient(create_app(Settings(dev_mode=True), game)) as client:
        with client.websocket_connect("/ws") as a, client.websocket_connect("/ws") as b:
            a_id, b_id = join(a, "tester"), join(b, "other")
            a.send_json({"type": "dev_grow", "action": "boost"})
            until(b, lambda s: any(p["id"] == a_id and p["mass"] == 1100 for p in s["players"]))
            assert game.players[b_id].mass == 100
            a.send_json({"type": "dev_grow", "action": "max"})
            until(a, lambda s: any(p["id"] == a_id and p["mass"] == MAX_MASS for p in s["players"]))
            a.send_json({"type": "dev_grow", "action": "boost"})
            assert until(a, lambda s: any(p["id"] == a_id and p["mass"] == MAX_MASS for p in s["players"]))
            assert game.players[b_id].mass == 100


@pytest.mark.parametrize("message", [
    {"type": "dev_grow", "action": "max", "player_id": "someone-else"},
    {"type": "dev_grow", "action": "boost", "amount": 99999},
    {"type": "dev_grow", "action": "arbitrary"},
])
def test_dev_server_rejects_extra_fields_and_unknown_actions(message):
    with TestClient(create_app(Settings(dev_mode=True))) as client:
        with client.websocket_connect("/ws") as socket:
            join(socket, "tester")
            socket.send_json(message)
            with pytest.raises(WebSocketDisconnect) as error:
                while True:
                    socket.receive_json()
            assert error.value.code == 1008


def test_testing_growth_preserves_parts_timers_and_does_not_revive():
    game = Game(food_count=0, hazard_count=0)
    player = game.join("parts", now=0)
    player.cells = [Cell("big", 1000, 700, 600, merge_at=44),
                    Cell("small", 1050, 700, 200, merge_at=46)]
    game.grow_for_testing(player.id)
    assert player.mass == 1800 and len(player.cells) == 2
    assert [c.merge_at for c in player.cells] == [44, 46]
    game.grow_for_testing(player.id, maximum=True)
    assert player.mass == MAX_MASS
    player.cells.clear()
    game.grow_for_testing(player.id, maximum=True)
    assert not player.alive
