import json

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from cellverse.game import Game
from cellverse.server import Settings, create_app


def join(socket, name):
    socket.send_json({"type": "join", "nickname": name})
    message = socket.receive_json()
    assert message["type"] == "welcome" and message["protocol"] == 2
    return message["id"]


def until(socket, predicate):
    for _ in range(30):
        message = socket.receive_json()
        if predicate(message):
            return message
    raise AssertionError("Expected state not received")


def test_two_players_share_world_movement_and_cleanup():
    app = create_app(game=Game(food_count=0, seed=5))
    with TestClient(app) as client:
        assert client.get("/healthz").json() == {"status": "ok", "players": 0}
        with client.websocket_connect("/ws") as a:
            a_id = join(a, "alpha")
            with client.websocket_connect("/ws") as b:
                b_id = join(b, "beta")
                first = until(b, lambda s: len(s["players"]) == 2)
                assert {p["id"] for p in first["players"]} == {a_id, b_id}
                x = next(p["x"] for p in first["players"] if p["id"] == a_id)
                a.send_json({"type": "input", "dx": -1, "dy": 0})
                until(b, lambda s: any(p["id"] == a_id and p["x"] < x for p in s["players"]))
            after = until(a, lambda s: len(s["players"]) == 1)
            assert after["players"][0]["id"] == a_id
        assert client.get("/healthz").json()["players"] == 0


@pytest.mark.parametrize("raw", ["not json", "[]", '{"type":"join","nickname":""}',
                                  '{"type":"input","dx":0,"dy":0}', "x" * 513])
def test_bad_join_closes_without_creating_player(raw):
    with TestClient(create_app()) as client:
        with client.websocket_connect("/ws") as socket:
            socket.send_text(raw)
            with pytest.raises(WebSocketDisconnect) as error:
                socket.receive_json()
            assert error.value.code == 1008
        assert client.get("/healthz").json()["players"] == 0


@pytest.mark.parametrize("message", [
    {"type": "input", "dx": float("nan"), "dy": 0},
    {"type": "input", "dx": True, "dy": 0},
    {"type": "input", "dx": 0, "dy": 0, "mass": 9000},
    {"type": "join", "nickname": "again"}, {"type": "teleport", "x": 0},
])
def test_invalid_game_input_closes_and_removes_player(message):
    with TestClient(create_app()) as client:
        with client.websocket_connect("/ws") as socket:
            join(socket, "cell")
            socket.send_text(json.dumps(message))
            with pytest.raises(WebSocketDisconnect) as error:
                while True:
                    socket.receive_json()
            assert error.value.code == 1008
        assert client.get("/healthz").json()["players"] == 0


def test_origin_rejection_and_capacity():
    with TestClient(create_app(Settings(max_players=2))) as client:
        with pytest.raises(WebSocketDisconnect):
            with client.websocket_connect("/ws", headers={"origin": "https://untrusted.example"}):
                pass
        with client.websocket_connect("/ws", headers={"origin": "http://localhost:8080"}) as a:
            join(a, "a")
            with client.websocket_connect("/ws") as b:
                join(b, "b")
                with client.websocket_connect("/ws") as c:
                    with pytest.raises(WebSocketDisconnect) as error:
                        c.receive_json()
                    assert error.value.code == 1013


def test_message_rate_limit():
    with TestClient(create_app()) as client:
        with client.websocket_connect("/ws") as socket:
            join(socket, "cell")
            for _ in range(61):
                socket.send_json({"type": "input", "dx": 0, "dy": 0})
            with pytest.raises(WebSocketDisconnect) as error:
                while True:
                    socket.receive_json()
            assert error.value.code == 1008


def test_respawn_protocol_and_health_after_lifespan():
    game = Game(food_count=0)
    with TestClient(create_app(game=game)) as client:
        with client.websocket_connect("/ws") as socket:
            player_id = join(socket, "cell")
            # Test-only setup; production clients cannot mutate authoritative mass/alive.
            game.players[player_id].cells.clear()
            until(socket, lambda s: not s["players"][0]["alive"])
            socket.send_json({"type": "respawn"})
            after = until(socket, lambda s: s["players"][0]["alive"])
            assert after["players"][0]["shield"]
