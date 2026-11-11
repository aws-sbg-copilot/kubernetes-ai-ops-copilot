import math

import pytest

from cellverse.game import Game, HEIGHT, MAX_MASS, START_MASS, WIDTH, nickname


@pytest.mark.parametrize("value", ["", " " * 4, "x" * 17, "a\nb", "a\u200bb", None, 123])
def test_invalid_nickname(value):
    with pytest.raises(ValueError):
        nickname(value)


def test_nickname_normalization_and_plain_text():
    assert nickname("  세포  ") == "세포"
    assert nickname("<b>cell</b>") == "<b>cell</b>"


def test_diagonal_speed_matches_straight_and_stale_input_brakes():
    game = Game(hazard_count=0, food_count=0, seed=1)
    diagonal, straight = game.join("diagonal", now=0), game.join("straight", now=0)
    diagonal.cells[0].x = diagonal.cells[0].y = 500
    straight.cells[0].x, straight.cells[0].y = 500, 1000
    game.move(diagonal.id, 1, 1, now=0)
    game.move(straight.id, 1, 0, now=0)
    game.step(0.1, now=0.1)
    distance = math.hypot(diagonal.x - 500, diagonal.y - 500)
    assert 0 < distance < 19  # Accelerates instead of instantly reaching top speed.
    assert distance == pytest.approx(straight.x - 500)
    speed = math.hypot(diagonal.cells[0].vx, diagonal.cells[0].vy)
    game.step(0.1, now=1)
    assert math.hypot(diagonal.cells[0].vx, diagonal.cells[0].vy) < speed
    for i in range(20):
        game.step(0.05, now=1.05 + i * 0.05)
    assert math.hypot(diagonal.cells[0].vx, diagonal.cells[0].vy) < 0.01


@pytest.mark.parametrize("dx,dy", [(float("nan"), 0), (0, float("inf")), (True, 0),
                                    ("1", 0), (1.01, 0), (10**500, 0)])
def test_invalid_movement(dx, dy):
    game = Game(hazard_count=0, food_count=0)
    player = game.join("cell", now=0)
    with pytest.raises((ValueError, OverflowError)):
        game.move(player.id, dx, dy, now=0)


def test_food_grows_cell_and_replenishes_without_mutating_previous_snapshot():
    game = Game(hazard_count=0, food_count=1, seed=1)
    player = game.join("cell", now=0)
    game.food[0].update(x=player.x, y=player.y, mass=5, kind="normal")
    before = game.snapshot(0)
    game.step(0.05, now=0.05)
    assert player.mass == START_MASS + 5
    assert len(game.food) == 1
    assert before["food"][0]["x"] == player.x
    assert game.food[0] != before["food"][0]


def test_absorption_requires_size_overlap_and_expired_shields():
    game = Game(hazard_count=0, food_count=0)
    big, small = game.join("big", now=0), game.join("small", now=0)
    big.cells[0].x = small.cells[0].x = 500
    big.cells[0].y = small.cells[0].y = 500
    big.cells[0].mass = 200
    game.step(0, now=1)
    assert small.alive
    game.step(0, now=4)
    assert not small.alive and small.eaten_by == "big"
    assert big.mass == 300
    assert [p["name"] for p in game.snapshot(4)["leaderboard"]] == ["big"]
    game.respawn(small.id, now=5)
    assert small.alive and small.mass == START_MASS and small.shield_until == 8
    game.respawn(small.id, now=6)
    assert small.shield_until == 8  # Can't renew a shield by spamming respawn.


def test_similar_size_and_partial_contact_do_not_absorb():
    game = Game(hazard_count=0, food_count=0)
    a, b = game.join("a", now=0), game.join("b", now=0)
    a.cells[0].x = b.cells[0].x = a.cells[0].y = b.cells[0].y = 500
    a.cells[0].mass = 124
    game.step(0, now=4)
    assert a.alive and b.alive
    a.cells[0].mass = 200
    b.cells[0].x += a.radius
    game.step(0, now=4)
    assert b.alive


def test_world_bounds_mass_cap_and_disconnect_cleanup():
    game = Game(hazard_count=0, food_count=1)
    player = game.join("cell", now=0)
    player.cells[0].mass = MAX_MASS
    player.cells[0].x, player.cells[0].y = WIDTH, HEIGHT
    game.move(player.id, 1, 1, now=0)
    game.step(10, now=0.1)
    assert player.x <= WIDTH - player.radius
    assert player.y <= HEIGHT - player.radius
    game.food[0].update(x=player.x, y=player.y, mass=5, kind="normal")
    game.step(0, now=0.1)
    assert player.mass == MAX_MASS
    game.remove(player.id)
    assert not game.snapshot(1)["players"]


def test_large_cells_move_slower():
    game = Game(hazard_count=0, food_count=0)
    a, b = game.join("a", now=0), game.join("b", now=0)
    a.cells[0].x, a.cells[0].y, b.cells[0].x, b.cells[0].y, b.cells[0].mass = 100, 100, 100, 1000, 1000
    for player in (a, b):
        game.move(player.id, 1, 0, now=0)
    game.step(0.1, now=0.1)
    assert a.x > b.x > 100
