"""Finite per-connection memory overhead for the OOM demo, not a game mechanic."""

import mmap

MIB = 1024 * 1024
MAX_PLAYER_MEMORY_MIB = 64


def validate_player_memory_mib(value: int) -> None:
    if type(value) is not int or not 0 <= value <= MAX_PLAYER_MEMORY_MIB:
        raise ValueError("CELLVERSE_PLAYER_MEMORY_MIB must be an integer between 0 and 64")


class PlayerMemory:
    """Hold one private anonymous mapping per joined WebSocket on macOS/Linux."""

    def __init__(self, per_player_mib: int = 0):
        validate_player_memory_mib(per_player_mib)
        self.bytes_per_player = per_player_mib * MIB
        self._buffers: dict[str, mmap.mmap] = {}

    @property
    def count(self) -> int:
        return len(self._buffers)

    @property
    def allocated_bytes(self) -> int:
        # Experiment buffers only: this is not RSS or container memory usage.
        return self.count * self.bytes_per_player

    def allocate(self, player_id: str) -> None:
        if player_id in self._buffers:
            raise ValueError("Player already has an experiment buffer")
        if not self.bytes_per_player:
            return
        buffer = mmap.mmap(-1, self.bytes_per_player, flags=mmap.MAP_PRIVATE)
        try:
            # Reserving virtual address space alone is not enough. Write to
            # every page so the allocation actually faults in writable memory.
            for offset in range(0, self.bytes_per_player, mmap.PAGESIZE):
                buffer[offset] = 1
            self._buffers[player_id] = buffer
        except BaseException:
            buffer.close()
            raise

    def release(self, player_id: str) -> None:
        buffer = self._buffers.pop(player_id, None)
        if buffer is not None:
            # Unmap now, rather than waiting for Python's allocator/GC to shrink.
            buffer.close()

    def close(self) -> None:
        for player_id in tuple(self._buffers):
            self.release(player_id)
