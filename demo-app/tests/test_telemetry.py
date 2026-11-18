"""Synthetic filesystem and sampler tests; no real cgroup, ps or cluster calls."""

import subprocess
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from cellverse import telemetry
from cellverse.server import Settings, create_app
from cellverse.telemetry import MemoryReader, byte_count, cgroup_directories
from test_server import join, until


def setup_cgroup(tmp_path, *, version=2, member="/", root="/"):
    proc = tmp_path / "proc"
    (proc / "self").mkdir(parents=True)
    group = tmp_path / "cgroup"
    group.mkdir()
    membership = f"0::{member}" if version == 2 else f"5:memory,cpu:{member}"
    filesystem = "cgroup2 cgroup rw" if version == 2 else "cgroup cgroup rw,memory"
    (proc / "self/cgroup").write_text(membership)
    (proc / "self/mountinfo").write_text(f"29 24 0:26 {root} {group} rw - {filesystem}\n")
    return proc, group


def test_v2_samples_usage_and_limit_from_matching_group(tmp_path):
    proc, group = setup_cgroup(tmp_path, member="/demo/game")
    leaf = group / "demo/game"
    leaf.mkdir(parents=True)
    (leaf / "memory.current").write_text("83886080\n")
    (leaf / "memory.max").write_text("134217728\n")
    reader = MemoryReader(proc)
    result = reader.sample()
    assert result["source"] == "cgroup_v2"
    assert result["usage_bytes"] == 80 * 1048576
    assert result["limit_bytes"] == 128 * 1048576
    assert result["limit_status"] == "limited"
    assert result["observed_at"].endswith("+00:00")
    (leaf / "memory.current").write_text("41943040")
    (leaf / "memory.max").write_text("268435456")
    next_result = reader.sample()
    assert next_result["usage_bytes"] < result["usage_bytes"]
    assert next_result["limit_bytes"] == 256 * 1048576
    assert next_result["sample_id"] > result["sample_id"]


@pytest.mark.parametrize("member,root", [("/docker/game", "/docker/game"), ("/", "/docker/game")])
def test_mount_root_and_container_namespace_resolve_to_mounted_group(tmp_path, member, root):
    proc, group = setup_cgroup(tmp_path, member=member, root=root)
    assert cgroup_directories(proc) == [("cgroup_v2", group)]


def test_escaped_mountpoint_is_decoded(tmp_path):
    proc, group = setup_cgroup(tmp_path)
    escaped = str(group).replace("cgroup", "cgroup\\040space")
    (proc / "self/mountinfo").write_text(f"29 24 0:26 / {escaped} rw - cgroup2 cgroup rw")
    assert str(cgroup_directories(proc)[0][1]).endswith("cgroup space")


@pytest.mark.parametrize("member,root", [("/outside", "/other"), ("/../outside", "/")])
def test_unrelated_or_traversing_membership_does_not_use_mount_root(tmp_path, member, root):
    proc, _ = setup_cgroup(tmp_path, member=member, root=root)
    assert cgroup_directories(proc) == []


@pytest.mark.parametrize("version,raw_limit", [(2, "max"), (1, "9223372036854771712")])
def test_unlimited_memory_is_not_a_fabricated_finite_limit(tmp_path, version, raw_limit):
    proc, group = setup_cgroup(tmp_path, version=version)
    usage, limit = ("memory.current", "memory.max") if version == 2 else (
        "memory.usage_in_bytes", "memory.limit_in_bytes")
    (group / usage).write_text("4096")
    (group / limit).write_text(raw_limit)
    result = MemoryReader(proc).sample()
    assert result["source"] == f"cgroup_v{version}"
    assert result["usage_bytes"] == 4096
    assert result["limit_bytes"] is None and result["limit_status"] == "unlimited"


def test_v1_finite_limit_and_usage(tmp_path):
    proc, group = setup_cgroup(tmp_path, version=1)
    (group / "memory.usage_in_bytes").write_text("12345")
    (group / "memory.limit_in_bytes").write_text("67108864")
    result = MemoryReader(proc).sample()
    assert result["source"] == "cgroup_v1"
    assert result["usage_bytes"] == 12345 and result["limit_bytes"] == 64 * 1048576


def test_usage_without_readable_limit_still_reports_usage(tmp_path):
    proc, group = setup_cgroup(tmp_path)
    (group / "memory.current").write_text("0")
    result = MemoryReader(proc).sample()
    assert result["usage_bytes"] == 0 and result["source"] == "cgroup_v2"
    assert result["limit_bytes"] is None and result["limit_status"] == "unavailable"


def test_rss_fallback_does_not_mix_in_an_unreadable_cgroups_limit(tmp_path, monkeypatch):
    proc, group = setup_cgroup(tmp_path)
    (group / "memory.current").write_text("not a number")
    (group / "memory.max").write_text("67108864")
    reader = MemoryReader(proc)
    monkeypatch.setattr(reader, "process_rss", lambda: 8192)
    result = reader.sample()
    assert result["source"] == "process_rss" and result["usage_bytes"] == 8192
    assert result["limit_bytes"] is None and result["limit_status"] == "unavailable"


def test_missing_sources_are_reported_as_unavailable(tmp_path, monkeypatch):
    reader = MemoryReader(tmp_path)
    monkeypatch.setattr(reader, "process_rss", lambda: None)
    result = reader.sample()
    assert result["source"] == "unavailable"
    assert result["usage_bytes"] is None and result["limit_bytes"] is None


def test_linux_rss_uses_current_vmrss_not_peak(tmp_path, monkeypatch):
    (tmp_path / "self").mkdir()
    (tmp_path / "self/status").write_text("VmHWM:\t9000 kB\nVmRSS:\t1024 kB\n")
    monkeypatch.setattr(telemetry.sys, "platform", "linux")
    assert MemoryReader(tmp_path).process_rss() == 1048576


def test_macos_current_rss_uses_bounded_ps_call(tmp_path, monkeypatch):
    monkeypatch.setattr(telemetry.sys, "platform", "darwin")

    def ps(arguments, **options):
        assert arguments[:3] == ["/bin/ps", "-o", "rss="]
        assert options["timeout"] == 0.5 and options["check"] is True
        assert "shell" not in options
        return SimpleNamespace(stdout="  2048\n")

    monkeypatch.setattr(telemetry.subprocess, "run", ps)
    reader = MemoryReader(tmp_path)
    assert reader.process_rss() == 2 * 1048576

    def timeout(*args, **kwargs):
        raise subprocess.TimeoutExpired("synthetic ps", 0.5)

    monkeypatch.setattr(telemetry.subprocess, "run", timeout)
    assert reader.process_rss() is None


@pytest.mark.parametrize("value", ["", "-1", "1.2", "invalid", "٩", "9" * 100])
def test_invalid_byte_counts_are_unavailable(value):
    assert byte_count(value) is None


def test_telemetry_is_sent_with_game_state_without_changing_health_contract():
    class Reader:
        sample_id = 0

        def sample(self):
            self.sample_id += 1
            return {"sample_id": self.sample_id, "observed_at": "2026-11-16T12:00:00+00:00",
                    "source": "cgroup_v2", "usage_bytes": 80 * 1048576,
                    "limit_bytes": 128 * 1048576, "limit_status": "limited"}

    app = create_app(Settings(player_memory_mib=0), memory_reader=Reader())
    with TestClient(app) as client:
        with client.websocket_connect("/ws") as socket:
            join(socket, "cell")
            result = until(socket, lambda s: (s.get("telemetry") or {}).get("players") == 1)["telemetry"]
            assert result["usage_bytes"] == 80 * 1048576
            assert result["experiment_bytes"] == result["per_player_bytes"] == 0
            assert client.get("/healthz").json() == {"status": "ok", "players": 1}
