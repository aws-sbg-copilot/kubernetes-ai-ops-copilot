"""Server-authoritative game rules, including independently edible cell fragments."""

import math
import random
import time
import unicodedata
from dataclasses import dataclass, field
from uuid import uuid4

WIDTH, HEIGHT = 2940, 1960
START_MASS = 100
MAX_MASS = 40_000
FOOD_MASS, SUPER_FOOD_MASS, ULTRA_FOOD_MASS = 5, 50, 200
ULTRA_RESPAWN_DELAY = 60.0
SPAWN_SHIELD = 3.0
# One radius per map position, ordered row by row. Two positions use 2.5× radii.
HAZARD_RADII = (24, 32, 42, 24, 32, 105, 24, 80, 42)
MAX_CELLS = 8
MERGE_DELAY = 30.0
PHYSICS_STEP = 1 / 60
MOVE_RESPONSE = 12.0
STOP_RESPONSE = 16.0
COHESION_STRENGTH = 35.0
COHESION_DAMPING = 8.0
MAX_COHESION_ACCELERATION = 900.0
SPLIT_IMPULSE = 110.0
COLORS = ("#c8f76b", "#8acaff", "#ffb888", "#c8a6ff", "#ff92b4", "#6ee7ce")


def nickname(value: object) -> str:
    if not isinstance(value, str):
        raise ValueError("닉네임을 입력해 주세요.")
    value = unicodedata.normalize("NFC", value).strip()
    if not 1 <= len(value) <= 16 or any(
        unicodedata.category(char).startswith("C") for char in value
    ):
        raise ValueError("닉네임은 제어 문자 없이 1~16자로 입력해 주세요.")
    return value


@dataclass
class Cell:
    id: str
    x: float
    y: float
    mass: int = START_MASS
    merge_at: float = 0
    hazard_contacts: set[int] = field(default_factory=set)
    vx: float = 0
    vy: float = 0
    origin_id: str | None = None

    @property
    def radius(self) -> float:
        return 2 * math.sqrt(self.mass)

    def clamp(self):
        x = min(WIDTH - self.radius, max(self.radius, self.x))
        y = min(HEIGHT - self.radius, max(self.radius, self.y))
        if x != self.x:
            self.vx = 0
        if y != self.y:
            self.vy = 0
        self.x, self.y = x, y


@dataclass
class Player:
    id: str
    name: str
    color: str
    cells: list[Cell]
    dx: float = 0
    dy: float = 0
    last_input: float = 0
    shield_until: float = 0
    eaten_by: str | None = None

    @property
    def mass(self) -> int:
        return sum(cell.mass for cell in self.cells)

    @property
    def alive(self) -> bool:
        return bool(self.cells)

    @property
    def x(self) -> float:
        return sum(cell.x * cell.mass for cell in self.cells) / max(1, self.mass)

    @property
    def y(self) -> float:
        return sum(cell.y * cell.mass for cell in self.cells) / max(1, self.mass)

    @property
    def radius(self) -> float:
        return 2 * math.sqrt(self.mass)


class Game:
    def __init__(self, *, food_count: int = 360, hazard_count: int = 9,
                 seed: int | None = None):
        self.rng = random.Random(seed)
        self.players: dict[str, Player] = {}
        # Separate random stream: adding food does not move the landmarks.
        landmarks = random.Random(seed)
        self.hazards = [
            {"id": i, "x": (i % 3 + 1) * WIDTH / 4 + landmarks.uniform(-80, 80),
             "y": (i // 3 + 1) * HEIGHT / 4 + landmarks.uniform(-60, 60),
             "radius": radius}
            for i, radius in enumerate(HAZARD_RADII[:max(0, hazard_count)])
        ]
        self.food = [self._food(i, kind=("ultra" if food_count >= 60 and i >= food_count - 2
                                       else "super" if i % 45 == 0 else "normal"))
                     for i in range(food_count)]
        self.tick = 0

    def _food(self, index: int, *, kind: str = "normal") -> dict:
        # Eight super slots and two cooldown-limited ultra slots in the default map.
        # Keep food away from hazards so hiding under a spike is never required.
        while True:
            x, y = self.rng.randint(12, WIDTH - 12), self.rng.randint(12, HEIGHT - 12)
            if all(math.hypot(x - h["x"], y - h["y"]) > h["radius"] + 14
                   for h in self.hazards):
                break
        return {"id": index, "x": x, "y": y, "color": index % len(COLORS),
                "kind": kind,
                "mass": {"normal": FOOD_MASS, "super": SUPER_FOOD_MASS,
                         "ultra": ULTRA_FOOD_MASS}[kind]}

    def _spawn(self) -> tuple[float, float]:
        candidates = [(self.rng.uniform(80, WIDTH - 80),
                       self.rng.uniform(80, HEIGHT - 80)) for _ in range(30)]
        return max(candidates, key=lambda pos: min(
            (math.hypot(pos[0] - c.x, pos[1] - c.y) - c.radius
             for p in self.players.values() for c in p.cells), default=WIDTH))

    def join(self, name: object, now: float | None = None) -> Player:
        name = nickname(name)
        now = time.monotonic() if now is None else now
        x, y = self._spawn()
        player = Player(uuid4().hex, name, COLORS[len(self.players) % len(COLORS)],
                        [Cell(uuid4().hex, x, y)], shield_until=now + SPAWN_SHIELD)
        self.players[player.id] = player
        return player

    def remove(self, player_id: str) -> None:
        self.players.pop(player_id, None)

    def respawn(self, player_id: str, now: float) -> None:
        player = self.players[player_id]
        if player.alive:
            return
        x, y = self._spawn()
        player.cells = [Cell(uuid4().hex, x, y)]
        player.dx = player.dy = 0
        player.eaten_by = None
        player.shield_until = now + SPAWN_SHIELD

    def move(self, player_id: str, dx: object, dy: object, now: float) -> None:
        if any(isinstance(v, bool) or not isinstance(v, (int, float))
               or abs(v) > 1 or not math.isfinite(v) for v in (dx, dy)):
            raise ValueError("이동 입력은 -1~1 사이의 유한한 숫자여야 합니다.")
        player = self.players[player_id]
        length = max(1, math.hypot(dx, dy))
        player.dx, player.dy = dx / length, dy / length
        player.last_input = now

    def _grow(self, player: Player, cell: Cell, amount: int):
        cell.mass += min(amount, max(0, MAX_MASS - player.mass))
        cell.clamp()

    def grow_for_testing(self, player_id: str, *, maximum: bool = False):
        """Transport must authorize developer mode before calling this helper."""
        player = self.players[player_id]
        if not player.alive:
            return
        cell = max(player.cells, key=lambda c: c.mass)
        self._grow(player, cell, MAX_MASS if maximum else 1000)

    def _split(self, player: Player, cell: Cell, now: float):
        if len(player.cells) >= MAX_CELLS or cell.mass < 2:
            return False
        player.cells.remove(cell)
        base, remainder = divmod(cell.mass, 2)
        # Bud sideways to the current trajectory, inheriting the parent's inertia.
        angle = math.atan2(cell.vy, cell.vx) + math.pi / 2 if math.hypot(cell.vx, cell.vy) > 1 else 0
        nx, ny = math.cos(angle), math.sin(angle)
        for i, mass in enumerate((base + remainder, base)):
            sign = 1 if i == 0 else -1
            # Mass weighting preserves the parent's centre and total momentum.
            weight = 2 * (cell.mass - mass) / cell.mass
            offset = sign * cell.radius * 0.30 * weight
            kick = sign * SPLIT_IMPULSE * weight
            part = Cell(cell.id if i == 0 else uuid4().hex,
                        cell.x + nx * offset, cell.y + ny * offset,
                        mass, merge_at=now + MERGE_DELAY,
                        vx=cell.vx + nx * kick, vy=cell.vy + ny * kick,
                        origin_id=None if i == 0 else cell.id)
            part.clamp()
            part.hazard_contacts = cell.hazard_contacts | self._hazard_contacts(part)
            player.cells.append(part)
        return True

    def _hazard_contacts(self, cell: Cell) -> set[int]:
        return {hazard["id"] for hazard in self.hazards
                if cell.radius > hazard["radius"]
                and math.hypot(cell.x - hazard["x"], cell.y - hazard["y"])
                < cell.radius + hazard["radius"]}

    def _cohere(self, player: Player, now: float, dt: float):
        """Soft damped springs, not fixed slots or position teleportation."""
        ready = all(now >= cell.merge_at for cell in player.cells)
        neighbours = max(1, len(player.cells) - 1)
        for i, a in enumerate(player.cells):
            for b in player.cells[i + 1:]:
                dx, dy = b.x - a.x, b.y - a.y
                distance = math.hypot(dx, dy)
                if distance < 0.001:
                    # Deterministic fallback only for exactly coincident centres.
                    angle = sum(map(ord, a.id + b.id)) * 0.1
                    nx, ny, distance = math.cos(angle), math.sin(angle), 0.001
                else:
                    nx, ny = dx / distance, dy / distance
                rest = 0 if ready else max((a.radius + b.radius) * 0.82,
                                          max(a.radius, b.radius) - min(a.radius, b.radius) * 0.25)
                relative_speed = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny
                force = COHESION_STRENGTH * (distance - rest) + COHESION_DAMPING * relative_speed
                impulse = max(-MAX_COHESION_ACCELERATION,
                              min(MAX_COHESION_ACCELERATION, force)) * dt / neighbours
                total = a.mass + b.mass
                a.vx += nx * impulse * b.mass / total
                a.vy += ny * impulse * b.mass / total
                b.vx -= nx * impulse * a.mass / total
                b.vy -= ny * impulse * a.mass / total

    def _advance(self, player: Player, dt: float, now: float):
        speed = max(70, 190 * (START_MASS / max(1, player.mass)) ** 0.18)
        steps = max(1, math.ceil(dt / PHYSICS_STEP))
        sub_dt = dt / steps
        moving = bool(player.dx or player.dy)
        response = 1 - math.exp(-(MOVE_RESPONSE if moving else STOP_RESPONSE) * sub_dt)
        for _ in range(steps):
            for cell in player.cells:
                cell.vx += (player.dx * speed - cell.vx) * response
                cell.vy += (player.dy * speed - cell.vy) * response
            self._cohere(player, now, sub_dt)
            for cell in player.cells:
                cell.x += cell.vx * sub_dt
                cell.y += cell.vy * sub_dt
                cell.clamp()

    def _merge_ready(self, player: Player, now: float):
        if len(player.cells) < 2 or any(now < c.merge_at for c in player.cells):
            return
        ordered = sorted(player.cells, key=lambda c: (-c.mass, c.id))
        for i, a in enumerate(ordered):
            for b in ordered[i + 1:]:
                if math.hypot(a.x - b.x, a.y - b.y) > max(a.radius, b.radius) * 0.35:
                    continue
                total = a.mass + b.mass
                a.x = (a.x * a.mass + b.x * b.mass) / total
                a.y = (a.y * a.mass + b.y * b.mass) / total
                a.vx = (a.vx * a.mass + b.vx * b.mass) / total
                a.vy = (a.vy * a.mass + b.vy * b.mass) / total
                a.mass = total
                a.hazard_contacts.update(b.hazard_contacts)
                player.cells.remove(b)
                a.clamp()
                return  # At most one pair per tick, so the whole group doesn't pop.

    def _absorb(self, now: float):
        ordered = sorted(((p, c) for p in self.players.values() for c in p.cells),
                         key=lambda pair: (-pair[1].mass, pair[1].id))
        for predator, big in ordered:
            if big not in predator.cells or now < predator.shield_until:
                continue
            for prey, small in ordered:
                if (prey is predator or small not in prey.cells
                        or now < prey.shield_until or big.mass < small.mass * 1.25):
                    continue
                if math.hypot(big.x - small.x, big.y - small.y) + small.radius * 0.6 < big.radius:
                    self._grow(predator, big, small.mass)
                    prey.cells.remove(small)
                    if not prey.alive:
                        prey.eaten_by = predator.name
                        prey.dx = prey.dy = 0

    def step(self, dt: float, now: float) -> None:
        dt = min(max(dt, 0), 0.1)
        self.tick += 1
        for player in self.players.values():
            if now - player.last_input > 0.4:
                player.dx = player.dy = 0
            # Shared desired velocity plus per-cell inertia and soft cohesion.
            self._advance(player, dt, now)
            self._merge_ready(player, now)
            for cell in list(player.cells):
                for index, food in enumerate(self.food):
                    if now < food.get("available_at", 0):
                        continue
                    if math.hypot(cell.x - food["x"], cell.y - food["y"]) <= cell.radius:
                        self._grow(player, cell, food["mass"])
                        self.food[index] = self._food(index, kind=food["kind"])
                        if food["kind"] == "ultra":
                            self.food[index]["available_at"] = now + ULTRA_RESPAWN_DELAY
                if now < player.shield_until:
                    cell.hazard_contacts.clear()
                    continue
                contacts = self._hazard_contacts(cell)
                entered = contacts - cell.hazard_contacts
                cell.hazard_contacts = contacts
                if entered:
                    self._split(player, cell, now)
        self._absorb(now)

    def snapshot(self, now: float) -> dict:
        players = [{"id": p.id, "name": p.name, "color": p.color,
                    "x": round(p.x, 2), "y": round(p.y, 2), "mass": p.mass,
                    "radius": round(p.radius, 2), "alive": p.alive,
                    "shield": now < p.shield_until, "eaten_by": p.eaten_by,
                    "merge_in": round(max(0, max((c.merge_at - now for c in p.cells), default=0)), 1),
                    "cells": [{"id": c.id, "x": round(c.x, 2), "y": round(c.y, 2),
                               "mass": c.mass, "radius": round(c.radius, 2),
                               "origin_id": c.origin_id} for c in p.cells]}
                   for p in self.players.values()]
        leaders = sorted((p for p in players if p["alive"]),
                         key=lambda p: (-p["mass"], p["id"]))[:5]
        return {"type": "state", "tick": self.tick,
                "world": {"width": WIDTH, "height": HEIGHT},
                "players": players,
                "food": [{k: v for k, v in f.items() if k != "available_at"}
                         for f in self.food if now >= f.get("available_at", 0)],
                "hazards": self.hazards.copy(),
                "leaderboard": [{"id": p["id"], "name": p["name"], "mass": p["mass"]}
                                for p in leaders]}
