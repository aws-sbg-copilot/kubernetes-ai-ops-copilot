"""Read the server's own cgroup or current process RSS; never query Kubernetes."""

import os
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath


def read_text(path: Path) -> str:
    try:
        return path.read_text().strip()
    except (OSError, UnicodeError):
        return ""


def byte_count(text: str) -> int | None:
    return int(text) if len(text) <= 20 and text.isascii() and text.isdecimal() else None


def mount_path(value: str) -> str:
    return re.sub(r"\\([0-7]{3})", lambda match: chr(int(match[1], 8)), value)


def cgroup_directories(proc: Path) -> list[tuple[str, Path]]:
    """Resolve membership against mount roots, including container namespaces."""
    memberships = {}
    for line in read_text(proc / "self/cgroup").splitlines():
        fields = line.split(":", 2)
        if len(fields) != 3:
            continue
        hierarchy, controllers, directory = fields
        if hierarchy == "0" and not controllers:
            memberships["cgroup_v2"] = directory
        elif "memory" in controllers.split(","):
            memberships["cgroup_v1"] = directory
    candidates = []
    for line in read_text(proc / "self/mountinfo").splitlines():
        before, separator, after = line.partition(" - ")
        mount, filesystem = before.split(), after.split()
        if not separator or len(mount) < 6 or len(filesystem) < 3:
            continue
        version = "cgroup_v2" if filesystem[0] == "cgroup2" else "cgroup_v1"
        if version == "cgroup_v1" and (
            filesystem[0] != "cgroup" or "memory" not in filesystem[2].split(",")
        ):
            continue
        if version not in memberships:
            continue
        member = PurePosixPath(memberships[version])
        root = PurePosixPath(mount_path(mount[3]))
        if not member.is_absolute() or ".." in member.parts or ".." in root.parts:
            continue
        try:
            relative = member.relative_to(root)
        except ValueError:
            # A cgroup namespace can report '/' while mountinfo retains the
            # host-side root of that same mounted container cgroup.
            if member != PurePosixPath("/"):
                continue
            relative = PurePosixPath(".")
        candidates.append((version, Path(mount_path(mount[4])) / str(relative)))
    return sorted(candidates, key=lambda item: item[0] != "cgroup_v2")


class MemoryReader:
    def __init__(self, proc: Path = Path("/proc")):
        self.proc = proc
        self.directories = cgroup_directories(proc)
        self.sample_id = 0

    def process_rss(self) -> int | None:
        if sys.platform.startswith("linux"):
            for line in read_text(self.proc / "self/status").splitlines():
                fields = line.split()
                if len(fields) == 3 and fields[0] == "VmRSS:" and fields[2] == "kB":
                    value = byte_count(fields[1])
                    return value * 1024 if value is not None else None
        elif sys.platform == "darwin":
            # macOS has no /proc. ps reports current RSS in KiB, unlike
            # getrusage().ru_maxrss, which is a historical peak.
            try:
                result = subprocess.run(
                    ["/bin/ps", "-o", "rss=", "-p", str(os.getpid())],
                    capture_output=True, text=True, check=True, timeout=0.5,
                )
                value = byte_count(result.stdout.strip())
                return value * 1024 if value is not None else None
            except (OSError, subprocess.SubprocessError, UnicodeError):
                pass
        return None

    def sample(self) -> dict:
        source, usage, limit, limit_status = "unavailable", None, None, "unavailable"
        for version, directory in self.directories:
            usage_file, limit_file = ("memory.current", "memory.max") if version == "cgroup_v2" else (
                "memory.usage_in_bytes", "memory.limit_in_bytes")
            measured = byte_count(read_text(directory / usage_file))
            if measured is None:
                continue
            source, usage = version, measured
            raw_limit = read_text(directory / limit_file)
            limit = byte_count(raw_limit)
            if raw_limit == "max" or (version == "cgroup_v1" and limit is not None and limit >= 2**60):
                limit, limit_status = None, "unlimited"
            elif limit is not None:
                limit_status = "limited"
            break
        if usage is None:
            usage = self.process_rss()
            source = "process_rss" if usage is not None else "unavailable"
            # A process RSS and a cgroup limit are different scopes. Do not
            # manufacture a percentage from that mismatched pair.
            limit, limit_status = None, "unavailable"
        self.sample_id += 1
        return {"sample_id": self.sample_id, "observed_at": datetime.now(timezone.utc).isoformat(),
                "source": source, "usage_bytes": usage, "limit_bytes": limit,
                "limit_status": limit_status}
