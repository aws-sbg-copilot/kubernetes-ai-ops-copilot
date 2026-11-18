"""Demo-only personal checkpoints kept in the browser; no persistence service."""

import math
import time
from dataclasses import dataclass
from uuid import uuid4

from .game import Cell, COLORS, HEIGHT, MAX_CELLS, MAX_MASS, MERGE_DELAY, WIDTH


@dataclass(frozen=True)
class PersonalState:
    color: str
    cells: tuple[tuple[float, float, int, int], ...]


def checkpoint(player, *, now=None) -> dict:
    now = time.monotonic() if now is None else now
    return {"color": player.color,
            "cells": [[round(c.x, 2), round(c.y, 2), c.mass,
                       min(int(MERGE_DELAY * 1000), max(0, math.ceil((c.merge_at - now) * 1000)))]
                      for c in player.cells]}


def parse_checkpoint(data: object) -> PersonalState | None:
    """Accept ordinary demo state; reject malformed/out-of-game-range numbers."""
    if not isinstance(data, dict) or set(data) != {"color", "cells"}:
        return None
    color, cells = data["color"], data["cells"]
    if color not in COLORS or not isinstance(cells, list) or len(cells) > MAX_CELLS:
        return None
    try:
        for cell in cells:
            if not isinstance(cell, list) or len(cell) != 4:
                return None
            x, y, mass, merge = cell
            if (any(type(v) not in (int, float) or not math.isfinite(v) for v in (x, y))
                or not 0 <= x <= WIDTH or not 0 <= y <= HEIGHT
                or type(mass) is not int or not 1 <= mass <= MAX_MASS
                or type(merge) is not int or not 0 <= merge <= MERGE_DELAY * 1000):
                return None
        if sum(c[2] for c in cells) > MAX_MASS:
            return None
        return PersonalState(color, tuple(tuple(c) for c in cells))
    except (ValueError, TypeError, OverflowError):
        return None


def restore_player(game, player, state: PersonalState, *, now=None):
    """Keep mass/fragments and last positions; reset velocity, not the world."""
    now = time.monotonic() if now is None else now
    cells = [Cell(uuid4().hex, x, y, mass, now + merge / 1000)
             for x, y, mass, merge in state.cells]
    # Another player may now occupy the saved area. Move the group to a spawn
    # point in that case instead of restoring directly on top of that player.
    occupied = any(math.hypot(c.x - other.x, c.y - other.y) < c.radius + other.radius
                   for p in game.players.values() if p.id != player.id for other in p.cells for c in cells)
    if occupied and cells:
        total = sum(c.mass for c in cells)
        cx = sum(c.x * c.mass for c in cells) / total
        cy = sum(c.y * c.mass for c in cells) / total
        x, y = game._spawn()
        for cell in cells:
            cell.x += x - cx
            cell.y += y - cy
    for cell in cells:
        cell.clamp()
        cell.hazard_contacts = game._hazard_contacts(cell)
    player.cells, player.color = cells, state.color
