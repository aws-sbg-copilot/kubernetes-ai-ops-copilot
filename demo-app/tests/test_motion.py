"""Motion regression cases; intentionally not executed during this change."""

import math

import pytest

from cellverse.game import Cell, Game, MERGE_DELAY


def test_split_inherits_momentum_and_preserves_mass_centre():
    game = Game(food_count=0, hazard_count=0)
    player = game.join("split", now=0)
    parent = player.cells[0]
    parent.x, parent.y, parent.mass = 800, 700, 1201
    parent.vx, parent.vy = 70, 30
    game._split(player, parent, now=4)
    assert len(player.cells) == 2 and player.mass == parent.mass
    assert (player.x, player.y) == pytest.approx((parent.x, parent.y))
    assert sum(c.mass * c.vx for c in player.cells) == pytest.approx(parent.mass * parent.vx)
    assert sum(c.mass * c.vy for c in player.cells) == pytest.approx(parent.mass * parent.vy)
    assert any(c.id == parent.id for c in player.cells)
    assert any(c.origin_id == parent.id for c in player.cells)
    assert all(c.merge_at == 4 + MERGE_DELAY for c in player.cells)


def test_cohesion_changes_velocity_without_snapping_position():
    game = Game(food_count=0, hazard_count=0)
    player = game.join("spring", now=0)
    player.cells = [Cell("a", 600, 700, 100, merge_at=100),
                    Cell("b", 1000, 700, 100, merge_at=100)]
    game._cohere(player, now=4, dt=0.05)
    assert [c.x for c in player.cells] == [600, 1000]
    assert player.cells[0].vx > 0 > player.cells[1].vx


def test_zero_time_does_not_advance_split_impulse():
    game = Game(food_count=0, hazard_count=0)
    player = game.join("pause", now=0)
    player.cells[0].mass = 800
    game._split(player, player.cells[0], now=4)
    before = [(c.x, c.y, c.vx, c.vy) for c in player.cells]
    game.step(0, now=5)
    assert [(c.x, c.y, c.vx, c.vy) for c in player.cells] == before


def test_wall_contact_removes_outward_velocity():
    cell = Cell("edge", 1, 800, vx=-100, vy=25)
    cell.clamp()
    assert cell.x == cell.radius and cell.vx == 0 and cell.vy == 25


def test_small_physics_steps_are_consistent_across_tick_sizes():
    def setup():
        game = Game(food_count=0, hazard_count=0)
        player = game.join("tick", now=0)
        player.cells = [Cell("a", 800, 700, 100, merge_at=100),
                        Cell("b", 840, 700, 100, merge_at=100)]
        game.move(player.id, 1, 0, now=0)
        return game, player

    a, pa = setup()
    b, pb = setup()
    a.step(0.1, now=0.1)
    b.step(0.05, now=0.05)
    b.step(0.05, now=0.1)
    for ca, cb in zip(pa.cells, pb.cells):
        assert (ca.x, ca.y, ca.vx, ca.vy) == pytest.approx((cb.x, cb.y, cb.vx, cb.vy))


def test_merge_waits_for_proximity_and_keeps_momentum():
    game = Game(food_count=0, hazard_count=0)
    player = game.join("merge", now=0)
    a, b = Cell("a", 800, 700, 600, merge_at=4, vx=40), Cell("b", 1000, 700, 200, merge_at=4, vx=20)
    player.cells = [a, b]
    game._merge_ready(player, now=4)
    assert len(player.cells) == 2  # Timer expiry alone never teleports cells.
    b.x = a.x + 5
    momentum = a.mass * a.vx + b.mass * b.vx
    game._merge_ready(player, now=4)
    assert len(player.cells) == 1 and player.mass == 800
    assert player.cells[0].mass * player.cells[0].vx == pytest.approx(momentum)
    assert math.isfinite(player.x)
