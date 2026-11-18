import assert from "node:assert/strict";
import { test } from "node:test";
import { GameConnection, loadNickname, normalizeNickname, saveNickname, resumeStore } from "../web/connection.mjs";
import { loadWebsocketAddress } from "../web/urls.mjs";

// Only fake sockets and clocks: no server, browser or real network required.
const settle = () => new Promise(setImmediate);
const welcome = (id = "player-1") => ({ type: "welcome", protocol: 2, id });

function harness(options = {}) {
  const sockets = [], timers = new Map(), statuses = [], welcomes = [], states = [];
  let nextTimer = 0;
  class Socket {
    constructor(url) { this.url = url; this.listeners = {}; this.sent = []; sockets.push(this); }
    addEventListener(type, callback) { this.listeners[type] = callback; }
    emit(type, data = {}) { this.listeners[type]?.(data); }
    message(data) { this.emit("message", { data: JSON.stringify(data) }); }
    send(data) { this.sent.push(JSON.parse(data)); }
    close() { this.closed = true; this.emit("close", { code: 1000 }); }
  }
  const connection = new GameConnection({
    url: async () => "ws://game.test/ws", Socket, random: () => 0,
    setTimer(callback, delay) { const id = ++nextTimer; timers.set(id, { callback, delay }); return id; },
    clearTimer(id) { timers.delete(id); },
    onStatus(data) { statuses.push(data); },
    onWelcome(data, session) { welcomes.push({ data, session }); },
    onState(data) { states.push(data); },
    ...options,
  });
  return {
    connection, sockets, timers, statuses, welcomes, states,
    async join(name = "세포") {
      connection.start(name); await settle();
      sockets.at(-1).emit("open"); sockets.at(-1).message(welcome());
    },
    async fireTimer() {
      assert.equal(timers.size, 1, "Exactly one timeout or retry should be scheduled");
      const [id, timer] = [...timers][0];
      timers.delete(id); timer.callback(); await settle();
      return timer.delay;
    },
  };
}

test("reconnect refetches config under the same public prefix", async () => {
  const requests = [];
  const base = "https://demo.example/container-1/game/";
  const fetcher = async (url) => {
    requests.push(url);
    return { ok: true, json: async () => ({ base_path: "/container-1/game/", ws_url: "/container-1/game/ws" }) };
  };
  const h = harness({ url: (signal) => loadWebsocketAddress(base, base, signal, fetcher) });
  await h.join();
  h.sockets[0].emit("close", { code: 1006 }); await h.fireTimer();
  h.sockets[1].emit("open"); h.sockets[1].message(welcome("new-player"));
  assert.deepEqual(requests, [`${base}game-config.json`, `${base}game-config.json`]);
  assert.ok(h.sockets.every((ws) => ws.url === "wss://demo.example/container-1/game/ws"));
  assert.equal(h.welcomes.at(-1).session.reconnected, true);
  h.connection.stop();
});

test("default timer wrappers preserve the browser global receiver", async (t) => {
  const pending = new Map();
  let nextId = 0;
  // Browsers reject a GameConnection instance as the native timer receiver.
  // Node's normal timers and our injected fake clocks do not catch this bug.
  t.mock.method(globalThis, "setTimeout", function (callback, delay) {
    assert.equal(this, globalThis);
    const id = ++nextId; pending.set(id, { callback, delay }); return id;
  });
  t.mock.method(globalThis, "clearTimeout", function (id) {
    assert.equal(this, globalThis);
    pending.delete(id);
  });
  const h = harness({ setTimer: undefined, clearTimer: undefined });
  await h.join();
  assert.equal(h.welcomes.length, 1);
  assert.equal(pending.size, 0);
  h.sockets[0].emit("close", { code: 1006 });
  assert.equal(pending.size, 1);
  const [id, timer] = [...pending][0]; pending.delete(id);
  timer.callback(); await settle();
  assert.equal(h.sockets.length, 2);
  h.connection.stop();
  assert.equal(pending.size, 0);
});

test("reconnect joins with the same nickname and accepts only the new socket's state", async () => {
  const h = harness(); await h.join("닉네임");
  const old = h.sockets[0];
  assert.deepEqual(old.sent, [{ type: "join", nickname: "닉네임" }]);
  old.emit("close", { code: 1006 });
  assert.equal(h.statuses.at(-1).phase, "waiting");
  assert.equal(await h.fireTimer(), 1000);
  const fresh = h.sockets[1]; fresh.emit("open"); fresh.message(welcome("player-2"));
  assert.deepEqual(fresh.sent, old.sent);
  assert.equal(h.welcomes.at(-1).session.reconnected, true);
  assert.equal(h.welcomes.at(-1).data.id, "player-2");
  old.message(welcome("stale")); old.message({ type: "state", tick: 1 });
  old.emit("close", { code: 1006 });
  fresh.message({ type: "state", tick: 2 });
  assert.equal(h.welcomes.length, 2);
  assert.deepEqual(h.states, [{ type: "state", tick: 2 }]);
  assert.equal(h.timers.size, 0);
});

test("retries back off to ten seconds and reset after recovery", async () => {
  const h = harness(); await h.join();
  for (const delay of [1000, 2000, 4000, 8000, 10000, 10000]) {
    // Capacity errors remain retryable after a successful session too.
    h.sockets.at(-1).emit("close", { code: 1013 });
    assert.equal(h.statuses.at(-1).delay, delay);
    assert.equal(await h.fireTimer(), delay);
  }
  h.sockets.at(-1).message(welcome("recovered"));
  h.sockets.at(-1).emit("close", { code: 1001 });
  assert.equal(h.statuses.at(-1).delay, 1000);
});

test("jitter spreads retries without exceeding the ten-second cap", async () => {
  const h = harness({ random: () => 0.8 }); await h.join();
  for (const delay of [1200, 2400, 4800, 9600, 10000]) {
    h.sockets.at(-1).emit("close", { code: 1006 });
    assert.equal(await h.fireTimer(), delay);
  }
});

test("leaving cancels a scheduled retry and ignores late events", async () => {
  const h = harness(); await h.join();
  h.sockets[0].emit("close", { code: 1006 });
  h.connection.stop();
  h.sockets[0].message(welcome()); h.sockets[0].emit("close", { code: 1006 });
  assert.equal(h.timers.size, 0);
  assert.equal(h.welcomes.length, 1);
  assert.equal(h.connection.active, false);
});

test("leaving or starting again invalidates an unresolved config request", async () => {
  const requests = [];
  const h = harness({ url: (signal) => new Promise((resolve) => requests.push({ signal, resolve })) });
  h.connection.start("old"); h.connection.stop();
  assert.equal(requests[0].signal.aborted, true);
  h.connection.start("new");
  requests[0].resolve("ws://old.test/ws"); await settle();
  assert.equal(h.sockets.length, 0);
  requests[1].resolve("ws://new.test/ws"); await settle();
  h.sockets[0].emit("open");
  assert.deepEqual(h.sockets[0].sent, [{ type: "join", nickname: "new" }]);
});

test("leaving during a pending handshake prevents a late welcome", async () => {
  const h = harness(); h.connection.start("세포"); await settle();
  const ws = h.sockets[0]; h.connection.stop();
  ws.emit("open"); ws.message(welcome());
  assert.equal(ws.closed, true);
  assert.deepEqual(ws.sent, []);
  assert.deepEqual(h.welcomes, []);
  assert.equal(h.timers.size, 0);
});

test("offline waits without timers and online resumes just one connection", async () => {
  const h = harness(); await h.join();
  h.sockets[0].emit("close", { code: 1006 });
  h.connection.setOnline(false);
  assert.equal(h.timers.size, 0);
  assert.equal(h.statuses.at(-1).phase, "offline");
  h.connection.setOnline(true); h.connection.setOnline(true); await settle();
  assert.equal(h.sockets.length, 2);
  assert.equal(h.statuses.at(-1).phase, "reconnecting");
  h.connection.stop(); h.connection.setOnline(true); await settle();
  assert.equal(h.sockets.length, 2);
});

test("offline invalidates a live socket before reconnecting", async () => {
  const h = harness(); await h.join();
  h.connection.setOnline(false);
  assert.equal(h.sockets[0].closed, true);
  assert.equal(h.timers.size, 0);
  h.connection.setOnline(true); await settle();
  assert.equal(h.sockets.length, 2);
});

test("initial failure is shown in the lobby without an automatic retry", async () => {
  const h = harness(); h.connection.start("세포"); await settle();
  h.sockets[0].emit("close", { code: 1013 });
  assert.equal(h.statuses.at(-1).phase, "failed");
  assert.equal(h.statuses.at(-1).code, 1013);
  assert.equal(h.connection.active, false);
  assert.equal(h.timers.size, 0);
});

test("starting offline fails without creating a socket", async () => {
  const h = harness({ online: false }); h.connection.start("세포"); await settle();
  assert.equal(h.statuses.at(-1).phase, "failed");
  assert.equal(h.connection.active, false);
  assert.equal(h.sockets.length, 0);
});

test("config failure or timeout releases the initial attempt", async () => {
  const failed = harness({ url: async () => { throw new Error("unavailable"); } });
  failed.connection.start("세포"); await settle();
  assert.equal(failed.statuses.at(-1).phase, "failed");
  assert.equal(failed.timers.size, 0);
  let signal;
  const hung = harness({ url: (value) => { signal = value; return new Promise(() => {}); } });
  hung.connection.start("세포");
  assert.equal(await hung.fireTimer(), 10000);
  assert.equal(signal.aborted, true);
  assert.equal(hung.connection.active, false);
});

test("a retry handshake timeout keeps the session retrying", async () => {
  const h = harness(); await h.join();
  h.sockets[0].emit("close", { code: 1006 }); await h.fireTimer();
  assert.equal(await h.fireTimer(), 10000);
  assert.equal(h.sockets[1].closed, true);
  assert.equal(h.statuses.at(-1).phase, "waiting");
  assert.equal(h.statuses.at(-1).delay, 2000);
});

test("protocol and policy errors stop automatic retries", async () => {
  for (const code of [1002, 1003, 1007, 1008, 1009]) {
    const h = harness(); await h.join();
    h.sockets[0].emit("close", { code });
    assert.equal(h.statuses.at(-1).phase, "failed");
    assert.equal(h.connection.active, false);
    assert.equal(h.timers.size, 0);
  }
});

test("malformed JSON and incompatible welcome messages stop reconnecting", async () => {
  for (const data of ["bad json", "null", JSON.stringify({ ...welcome(), protocol: 1 })]) {
    const h = harness(); h.connection.start("세포"); await settle();
    h.sockets[0].emit("message", { data });
    assert.equal(h.statuses.at(-1).code, 1002);
    assert.equal(h.timers.size, 0);
  }
});

test("nickname storage normalizes valid names and tolerates blocked storage", () => {
  const items = new Map();
  const storage = () => ({ getItem: (key) => items.get(key), setItem: (key, value) => items.set(key, value) });
  saveNickname("  세포  ", storage);
  assert.equal(loadNickname(storage), "세포");
  saveNickname("x".repeat(17), storage);
  assert.equal(loadNickname(storage), "세포");
  items.set("cellverse.nickname", "bad\nname");
  assert.equal(loadNickname(storage), "");
  const blocked = () => { throw new Error("Storage disabled"); };
  assert.doesNotThrow(() => saveNickname("세포", blocked));
  assert.equal(loadNickname(blocked), "");
  assert.equal(normalizeNickname("🟢".repeat(16)), "🟢".repeat(16));
});


function checkpointMemory() {
  const items = new Map();
  return resumeStore(() => ({ getItem: (key) => items.get(key),
    setItem: (key, value) => items.set(key, value), removeItem: (key) => items.delete(key) }));
}
const personal = (mass) => ({ color: "cyan", cells: [[500, 600, mass, 0]] });
const resumableWelcome = (state, resumed = false) => ({ ...welcome(),
  features: { personal_resume: true }, resume_state: state, resumed });

test("personal state survives reconnect and page reload in the same tab", async () => {
  const checkpoints = checkpointMemory();
  const h = harness({ checkpoints });
  h.connection.start("세포"); await settle(); h.sockets[0].emit("open");
  h.sockets[0].message(resumableWelcome(personal(100)));
  h.sockets[0].message({ type: "state", resume_state: personal(1200) });
  h.sockets[0].emit("close", { code: 1006 }); await h.fireTimer(); h.sockets[1].emit("open");
  assert.deepEqual(h.sockets[1].sent[0].resume_state, personal(1200));
  h.sockets[0].message({ type: "state", resume_state: personal(1) });
  h.sockets[1].message(resumableWelcome(personal(1200), true)); h.connection.stop();
  const reload = harness({ checkpoints }); reload.connection.start("세포"); await settle();
  reload.sockets[0].emit("open");
  assert.deepEqual(reload.sockets[0].sent[0].resume_state, personal(1200)); reload.connection.stop();
});

test("personal state is scoped to nickname and websocket address", () => {
  const store = checkpointMemory(); store.save("ws://a/ws", "alpha", personal(100));
  assert.deepEqual(store.load("ws://a/ws", "alpha"), personal(100));
  assert.equal(store.load("ws://b/ws", "alpha"), null);
  assert.equal(store.load("ws://a/ws", "beta"), null);
  store.save("ws://a/ws", "alpha", "old-signed-token");
  assert.deepEqual(store.load("ws://a/ws", "alpha"), personal(100));
  store.clear(); assert.equal(store.load("ws://a/ws", "alpha"), null);
});

test("storage errors do not interrupt gameplay", async () => {
  const checkpoints = resumeStore(() => { throw new Error("blocked"); });
  const h = harness({ checkpoints }); await h.join();
  h.sockets[0].message({ type: "state", resume_state: personal(100) });
  assert.equal(h.states.length, 1); h.connection.stop();
});

test("legacy server rejection retries once without optional state", async () => {
  const checkpoints = checkpointMemory(); checkpoints.save("ws://game.test/ws", "세포", personal(100));
  const h = harness({ checkpoints }); h.connection.start("세포"); await settle();
  h.sockets[0].emit("open"); assert.deepEqual(h.sockets[0].sent[0].resume_state, personal(100));
  h.sockets[0].emit("close", { code: 1008 }); await settle();
  h.sockets[1].emit("open"); assert.deepEqual(h.sockets[1].sent[0], { type: "join", nickname: "세포" });
  h.sockets[1].emit("close", { code: 1008 });
  assert.equal(h.statuses.at(-1).phase, "failed"); assert.equal(h.sockets.length, 2);
});

test("fresh welcome replaces state; a legacy welcome clears it", async () => {
  const checkpoints = checkpointMemory(); checkpoints.save("ws://game.test/ws", "세포", personal(200));
  const h = harness({ checkpoints }); h.connection.start("세포"); await settle();
  h.sockets[0].emit("open"); h.sockets[0].message(resumableWelcome(personal(100), false));
  assert.deepEqual(checkpoints.load("ws://game.test/ws", "세포"), personal(100));
  h.sockets[0].emit("close", { code: 1006 }); await h.fireTimer(); h.sockets[1].message(welcome());
  assert.equal(checkpoints.load("ws://game.test/ws", "세포"), null); h.connection.stop();
});

test("legacy fallback stays bounded even if clearing storage fails", async () => {
  const h = harness({ checkpoints: { load: () => personal(100), save() {}, clear() {} } });
  h.connection.start("세포"); await settle(); h.sockets[0].emit("open");
  h.sockets[0].emit("close", { code: 1009 }); await settle(); h.sockets[1].emit("open");
  assert.equal(h.sockets[1].sent[0].resume_state, undefined);
  h.sockets[1].emit("close", { code: 1009 }); await settle();
  assert.equal(h.sockets.length, 2); assert.equal(h.statuses.at(-1).phase, "failed");
});
