import assert from "node:assert/strict";
import { test } from "node:test";
import { MemoryDisplay, mib } from "../web/telemetry.mjs";

const sample = (overrides = {}) => ({ sample_id: 1, observed_at: "2026-11-16T12:00:00+00:00",
  source: "cgroup_v2", usage_bytes: 80 * 1048576, limit_bytes: 128 * 1048576,
  limit_status: "limited", players: 2, experiment_bytes: 48 * 1048576,
  per_player_bytes: 24 * 1048576, ...overrides });

test("container usage percentage is measured separately from experiment buffers", () => {
  const model = new MemoryDisplay(); model.reset(); model.accept(sample(), 100);
  const view = model.view(100);
  assert.equal(view.usage, "80 MiB"); assert.equal(view.limit, "128 MiB");
  assert.equal(view.percent, 62.5); assert.equal(view.badge, "여유 있음");
  assert.equal(view.experiment, "시연용 추가 메모리 합계: 48 MiB");
  assert.equal(view.players, "2명 접속");
});

test("thresholds change color without diagnosing an OOM", () => {
  const model = new MemoryDisplay(); model.reset();
  for (const [sample_id, ratio, tone] of [[1, 0.8, "elevated"], [2, 0.95, "high"], [3, 0.2, "live"]]) {
    model.accept(sample({ sample_id, usage_bytes: Math.round(128 * 1048576 * ratio) }), sample_id);
    assert.equal(model.view(sample_id).tone, tone);
    assert.doesNotMatch(JSON.stringify(model.view(sample_id)), /OOMKilled/);
  }
});

test("duplicate or late sample ids do not keep old data live", () => {
  const model = new MemoryDisplay(); model.reset(); model.accept(sample({ sample_id: 2 }), 0);
  assert.equal(model.accept(sample({ sample_id: 2 }), 3000), false);
  assert.equal(model.accept(sample({ sample_id: 1 }), 3500), false);
  const view = model.view(4000);
  assert.equal(view.badge, "업데이트 지연"); assert.equal(view.tone, "stale");
  assert.equal(view.age, 4); assert.match(view.freshness, /현재 값 아님/);
});

test("disconnect preserves last observation as stale, reconnect waits for new data", () => {
  const model = new MemoryDisplay(); model.reset(); model.accept(sample(), 0);
  model.disconnect();
  assert.equal(model.view(2000).badge, "이전 값");
  assert.equal(model.view(2000).usage, "80 MiB");
  assert.match(model.view(2000).summary, /마지막 수신 2초 전/);
  model.reset();
  assert.equal(model.view(3000).badge, "수신 대기");
  assert.equal(model.view(3000).usage, "—");
  // A restarted server may restart its sample counter too.
  assert.equal(model.accept(sample({ usage_bytes: 20 * 1048576, limit_bytes: 256 * 1048576 }), 4000), true);
  assert.equal(model.view(4000).limit, "256 MiB");
  assert.equal(model.view(4000).badge, "여유 있음");
});

test("RSS fallback never divides process usage by a container limit", () => {
  const model = new MemoryDisplay(); model.reset();
  model.accept(sample({ source: "process_rss" }), 0);
  const view = model.view(0);
  assert.equal(view.usage, "80 MiB"); assert.equal(view.percent, null);
  assert.equal(view.limit, "확인 불가"); assert.match(view.source, /게임 서버 프로그램/);
});

test("unlimited or unknown limits are displayed explicitly without a percentage", () => {
  const model = new MemoryDisplay(); model.reset();
  model.accept(sample({ limit_status: "unlimited", limit_bytes: null }), 0);
  assert.equal(model.view(0).limit, "제한 없음"); assert.equal(model.view(0).percent, null);
  model.accept(sample({ sample_id: 2, limit_status: "unavailable", limit_bytes: null }), 1);
  assert.equal(model.view(1).limit, "확인 불가"); assert.equal(model.view(1).percent, null);
});

test("unavailable measurements are not represented as zero memory", () => {
  const model = new MemoryDisplay(); model.reset();
  model.accept(sample({ source: "unavailable", usage_bytes: null, limit_bytes: null }), 0);
  assert.equal(model.view(0).usage, "—"); assert.equal(model.view(0).badge, "측정 불가");
  assert.equal(model.view(0).percent, null);
});

test("zero usage and a disabled experiment are legitimate values", () => {
  const model = new MemoryDisplay(); model.reset();
  model.accept(sample({ usage_bytes: 0, experiment_bytes: 0, per_player_bytes: 0 }), 0);
  assert.equal(model.view(0).usage, "0 MiB"); assert.equal(model.view(0).percent, 0);
  assert.equal(model.view(0).perPlayer, "Player당 0 MiB 사용");
});

test("invalid samples do not overwrite a usable previous observation", () => {
  const model = new MemoryDisplay(); model.reset(); model.accept(sample(), 0);
  for (const data of [null, {}, sample({ sample_id: -1 }), sample({ observed_at: "bad" }),
    sample({ source: "made-up" })]) assert.equal(model.accept(data, 1), false);
  assert.equal(model.view(1).usage, "80 MiB");
  assert.equal(mib(NaN), "—"); assert.equal(mib(-1), "—"); assert.equal(mib(null), "—");
});


test("compact player labels use the configured allocation", () => {
  const model = new MemoryDisplay(); model.reset(); model.accept(sample(), 0);
  assert.equal(model.view(0).players, "2명 접속");
  assert.equal(model.view(0).perPlayer, "Player당 24 MiB 사용");
});
