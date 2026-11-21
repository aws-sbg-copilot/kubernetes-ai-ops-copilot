import pytest

from cellverse.game import (Cell, Game, HEIGHT, MAX_CELLS, MAX_MASS, MERGE_DELAY, SUPER_FOOD_MASS,
                            ULTRA_FOOD_MASS, ULTRA_RESPAWN_DELAY, WIDTH)


def at_hazard(mass):
    game = Game(food_count=0, seed=42)
    player = game.join("cell", now=0)
    cell = player.cells[0]
    hazard = game.hazards[0]
    cell.x, cell.y, cell.mass = hazard["x"], hazard["y"], mass
    return game, player


@pytest.mark.parametrize("mass", [100, 144])
def test_small_or_equal_cells_can_hide_below_spikes(mass):
    game, player = at_hazard(mass)
    before = player.x, player.y, player.mass
    game.step(0, now=4)
    assert len(player.cells) == 1
    assert (player.x, player.y, player.mass) == before


def test_single_collision_bisects_only_once_and_preserves_odd_mass():
    game, player = at_hazard(1201)
    game.step(0, now=4)
    assert len(player.cells) == 2
    assert sorted(c.mass for c in player.cells) == [600, 601]
    assert len({c.id for c in player.cells}) == 2
    original_ids = {c.id for c in player.cells}
    for i in range(20):
        game.step(0.05, now=4.05 + i * 0.05)
    assert {c.id for c in player.cells} == original_ids
    assert player.mass == 1201
    assert game.snapshot(4)["players"][0]["merge_in"] == MERGE_DELAY


def test_one_fragment_reenters_and_splits_without_changing_sibling():
    game, player = at_hazard(1201)
    hazard = game.hazards[0]
    game.hazards = [hazard]  # Isolate exit/reentry from a different landmark.
    game.step(0, now=4)
    target, sibling = player.cells
    sibling_id, sibling_mass, sibling_merge = sibling.id, sibling.mass, sibling.merge_at
    target.x = hazard["x"] + 500
    game.step(0, now=5)
    target.x, target.y = hazard["x"], hazard["y"]
    game.step(0, now=6)
    assert len(player.cells) == 3
    assert target not in player.cells
    assert sibling in player.cells and sibling.id == sibling_id
    assert (sibling.mass, sibling.merge_at) == (sibling_mass, sibling_merge)
    children = [c for c in player.cells if c is not sibling]
    assert sum(c.mass for c in children) == target.mass
    assert all(c.merge_at == 6 + MERGE_DELAY for c in children)
    assert player.mass == 1201


def test_fragment_can_hit_another_hazard_while_merge_is_pending():
    game, player = at_hazard(1201)
    hazard = game.hazards[0]
    other = {"id": 99, "x": hazard["x"] + 500, "y": hazard["y"], "radius": 24}
    game.hazards = [hazard, other]
    game.step(0, now=4)
    target, sibling = player.cells
    before = sibling.id, sibling.mass, sibling.merge_at
    target.x, target.y = other["x"], other["y"]
    game.step(0, now=5)
    assert len(player.cells) == 3 and target not in player.cells
    assert (sibling.id, sibling.mass, sibling.merge_at) == before
    assert player.mass == 1201


def test_small_cell_growing_under_hazard_can_trigger_its_first_split():
    game, player = at_hazard(144)
    game.step(0, now=4)
    assert len(player.cells) == 1
    player.cells[0].mass += 1
    game.step(0, now=5)
    assert len(player.cells) == 2 and player.mass == 145


@pytest.mark.parametrize("mass", [145, 803, 40_000])
def test_birth_and_cluster_overlap_do_not_cascade_without_reentry(mass):
    game, player = at_hazard(mass)
    game.hazards = [game.hazards[0]]
    game.step(0, now=4)
    ids = {c.id for c in player.cells}
    assert len(ids) == 2
    for i in range(20):
        game.step(0.05, now=4.05 + i * 0.05)
    assert {c.id for c in player.cells} == ids
    assert player.mass == mass


def test_split_respects_cap_without_removing_cells_or_mass():
    game = Game(food_count=0, hazard_count=0)
    player = game.join("cap", now=0)
    player.cells = [Cell(str(i), 800 + i * 5, 800, 1000, merge_at=100)
                    for i in range(MAX_CELLS - 1)]
    before = player.mass
    assert game._split(player, player.cells[0], now=4)
    assert len(player.cells) == MAX_CELLS and player.mass == before
    ids = {c.id for c in player.cells}
    assert not game._split(player, player.cells[0], now=5)
    assert {c.id for c in player.cells} == ids and player.mass == before


def test_shield_prevents_splitting_then_expiration_allows_it():
    game, player = at_hazard(800)
    game.step(0, now=1)
    assert len(player.cells) == 1
    game.step(0, now=4)
    assert len(player.cells) == 2


def test_wait_then_automatic_convergence_and_merge_conserves_mass():
    game, player = at_hazard(803)
    game.step(0, now=4)
    game.hazards.clear()  # Isolate merging from hitting a spike again afterwards.
    for now in (14, 24, 33.99):
        game.step(0.1, now=now)
    assert len(player.cells) == 2 and player.mass == 803
    assert game.snapshot(4)["players"][0]["merge_in"] == 30
    # Thirty seconds unlocks merging; pieces must then converge physically.
    for i in range(160):
        game.step(0.05, now=34 + i * 0.05)
    assert len(player.cells) == 1 and player.mass == 803


def test_fragments_are_individually_edible_and_only_last_loss_ends_game():
    game = Game(food_count=0, hazard_count=0)
    prey, predator = game.join("prey", now=0), game.join("predator", now=0)
    prey.cells = [Cell(str(i), 500 + i * 200, 500, 200, merge_at=30) for i in range(4)]
    predator.cells[0].x, predator.cells[0].y, predator.cells[0].mass = 500, 500, 300
    game.step(0, now=4)
    assert prey.alive and len(prey.cells) == 3 and prey.mass == 600
    assert predator.mass == 500
    for part in list(prey.cells):
        predator.cells[0].x, predator.cells[0].y = part.x, part.y
        game.step(0, now=5)
    assert not prey.alive and prey.eaten_by == "predator"
    game.respawn(prey.id, now=6)
    assert len(prey.cells) == 1 and prey.mass == 100


def test_super_food_is_rare_replenishes_as_super_and_gives_tenfold_growth():
    game = Game(food_count=360, hazard_count=0, seed=10)
    assert sum(f["kind"] == "super" for f in game.food) == 8
    assert sum(f["kind"] == "ultra" for f in game.food) == 2
    assert sum(f["kind"] == "normal" for f in game.food) == 350
    player = game.join("lucky", now=0)
    # Isolate a single super pellet from unrelated nearby food.
    pellet = next(f for f in game.food if f["kind"] == "super")
    game.food = [pellet]
    pellet["x"], pellet["y"] = player.x, player.y
    game.step(0, now=1)
    assert player.mass == 100 + SUPER_FOOD_MASS
    assert game.food[0]["kind"] == "super" and game.food[0]["mass"] == 50


def test_split_pieces_and_landmarks_are_in_snapshot_and_cleanup():
    game, player = at_hazard(800)
    game.step(0, now=4)
    state = game.snapshot(4)
    assert len(state["hazards"]) == 9
    assert len(state["players"][0]["cells"]) == 2
    assert state["leaderboard"][0]["mass"] == sum(c["mass"] for c in state["players"][0]["cells"])
    game.remove(player.id)
    assert not game.snapshot(5)["players"]


def test_wall_split_merge_and_total_mass_cap():
    game, player = at_hazard(MAX_MASS)
    original = player.cells[0]
    original.x = original.y = original.radius
    game._split(player, original, now=4)
    assert 1 < len(player.cells) <= MAX_CELLS
    assert player.mass == 40_000
    for cell in player.cells:
        assert cell.radius <= cell.x and cell.radius <= cell.y
    game._grow(player, player.cells[0], 50)
    assert player.mass == 40_000
    game.hazards.clear()
    for i in range(200):
        game.step(0.1, now=4 + MERGE_DELAY + i / 10)
    assert len(player.cells) == 1 and player.mass == 40_000
    assert player.x >= player.radius and player.y >= player.radius


def test_ultra_food_reward_is_hidden_until_rare_respawn():
    game = Game(food_count=360, hazard_count=0, seed=10)
    player = game.join("rare", now=0)
    game.food = [next(f for f in game.food if f["kind"] == "ultra")]
    game.food[0].update(x=player.x, y=player.y)
    game.step(0, now=1)
    assert player.mass == 100 + ULTRA_FOOD_MASS
    assert not game.snapshot(1)["food"]
    player.cells[0].x, player.cells[0].y = game.food[0]["x"], game.food[0]["y"]
    game.step(0, now=2)
    assert player.mass == 100 + ULTRA_FOOD_MASS  # Hidden pellets cannot be eaten.
    assert not game.snapshot(ULTRA_RESPAWN_DELAY + 0.99)["food"]
    assert game.snapshot(ULTRA_RESPAWN_DELAY + 1)["food"][0]["kind"] == "ultra"
    game.step(0, now=ULTRA_RESPAWN_DELAY + 1)
    assert player.mass == 100 + 2 * ULTRA_FOOD_MASS


def test_two_ultra_slots_return_independently_after_sixty_seconds():
    game = Game(food_count=360, hazard_count=0, seed=10)
    player = game.join("rare", now=0)
    game.food = [f for f in game.food if f["kind"] == "ultra"]
    assert len(game.food) == 2
    game.food[0].update(x=player.x, y=player.y)
    game.food[1].update(x=100, y=100)
    game.step(0, now=1)
    player.cells[0].x = player.cells[0].y = 100
    game.step(0, now=2)
    assert player.mass == 500
    assert not game.snapshot(60.99)["food"]
    assert len(game.snapshot(61)["food"]) == 1
    assert len(game.snapshot(62)["food"]) == 2
    assert len(game.snapshot(1000)["food"]) == 2


@pytest.mark.parametrize("hazard_index", [0, 1, 2])
def test_each_hazard_uses_its_own_size_for_collision(hazard_index):
    game = Game(food_count=0, seed=42)
    hazard = game.hazards[hazard_index]
    player = game.join("cell", now=0)
    cell = player.cells[0]
    cell.x, cell.y = hazard["x"], hazard["y"]
    cell.mass = int((hazard["radius"] / 2) ** 2)
    game.step(0, now=4)
    assert len(player.cells) == 1
    cell.mass += 1
    game.step(0, now=5)
    assert len(player.cells) == 2


def test_unequal_fragments_share_drive_and_stay_a_group_without_rigid_offsets():
    import math

    game = Game(food_count=0, hazard_count=0)
    player = game.join("group", now=0)
    player.cells = [Cell("large", 800, 500, 900, merge_at=20),
                    Cell("small", 721.6, 500, 100, merge_at=20)]
    for i in range(120):
        now = 4 + i * 0.05
        game.move(player.id, 0.7, 0.7, now)
        game.step(0.05, now)
        a, b = player.cells
        assert math.hypot(a.x - b.x, a.y - b.y) < (a.radius + b.radius) * 1.3
    assert player.mass == 1000 and len(player.cells) == 2
    for i in range(160):
        game.step(0.05, now=20 + i * 0.05)
    assert len(player.cells) == 1 and player.mass == 1000


@pytest.mark.parametrize("at_wall", [False, True])
def test_cluster_physics_keeps_eight_fragments_finite_and_inside_world(at_wall):
    import math

    game = Game(food_count=0, hazard_count=0)
    player = game.join("cluster", now=0)
    x, y = (80, 80) if at_wall else (1000, 800)
    player.cells = [Cell(str(i), x + i * 20, y + i * 15, mass, merge_at=100)
                    for i, mass in enumerate([800, 400, 200, 100, 100, 80, 60, 40])]
    total = player.mass
    for i in range(160):
        now = 4 + i * 0.05
        game.move(player.id, -1 if at_wall else math.cos(i / 10),
                  -1 if at_wall else math.sin(i / 10), now)
        game.step(0.05, now)
        assert player.mass == total and len(player.cells) == 8
        for cell in player.cells:
            assert all(math.isfinite(v) for v in (cell.x, cell.y, cell.vx, cell.vy))
            assert cell.radius <= cell.x <= WIDTH - cell.radius
            assert cell.radius <= cell.y <= HEIGHT - cell.radius


@pytest.mark.parametrize("masses", [[200] * 8, [1000, 600, 200, 100, 80, 60, 40, 20]])
def test_scattered_fragments_converge_without_teleporting(masses):
    game = Game(food_count=0, hazard_count=0)
    player = game.join("bunch", now=0)
    player.cells = [Cell(str(i), 500 + i * 100, 700, mass, merge_at=100)
                    for i, mass in enumerate(masses)]
    total = player.mass
    before = [(c.x, c.y) for c in player.cells]
    game.step(0, now=4)
    assert [(c.x, c.y) for c in player.cells] == before
    initial_span = max(c.x for c in player.cells) - min(c.x for c in player.cells)
    for i in range(600):
        game.step(0.05, now=4 + i * 0.05)
    span = max(c.x for c in player.cells) - min(c.x for c in player.cells)
    assert span < initial_span * 0.5
    assert player.mass == total and len(player.cells) == 8
