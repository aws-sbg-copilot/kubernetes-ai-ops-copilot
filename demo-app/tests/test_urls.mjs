import assert from "node:assert/strict";
import { test } from "node:test";
import { configURL, websocketAddress, loadWebsocketAddress } from "../web/urls.mjs";

test("root local development keeps LAN host and configurable game port", () => {
  const page = "http://192.168.1.20:8080/?v=old";
  assert.equal(configURL(new URL("/", page)), "http://192.168.1.20:8080/game-config.json");
  assert.equal(websocketAddress({ game_port: 8000 }, page), "ws://192.168.1.20:8000/ws");
  assert.equal(websocketAddress({ base_path: "/", game_port: 18000 }, page), "ws://192.168.1.20:18000/ws");
});

test("deployment uses current origin and prefix for HTTP and HTTPS", () => {
  for (const [scheme, ws] of [["http", "ws"], ["https", "wss"]]) {
    const page = `${scheme}://game.example:8443/container-1/game/?v=x`;
    const base = new URL("/container-1/game/", page);
    assert.equal(configURL(base), `${scheme}://game.example:8443/container-1/game/game-config.json`);
    assert.equal(websocketAddress({ base_path: base.pathname, game_port: 8000 }, page),
      `${ws}://game.example:8443/container-1/game/ws`);
    assert.equal(websocketAddress({ base_path: base.pathname, ws_url: "/container-1/game/ws" }, page),
      `${ws}://game.example:8443/container-1/game/ws`);
  }
});

test("configured relative and absolute WebSocket URLs are preserved", () => {
  const page = "https://game.example/container-1/game/";
  assert.equal(websocketAddress({ base_path: "/container-1/game/", ws_url: "ws" }, page),
    "wss://game.example/container-1/game/ws");
  assert.equal(websocketAddress({ ws_url: "wss://other.example/socket" }, page), "wss://other.example/socket");
});

test("invalid base paths, ports, protocols, credentials and mixed content are rejected", () => {
  for (const config of [{ base_path: "//other.example/" }, { base_path: "/../" }, { game_port: 0 },
    { game_port: "8000" }, { ws_url: "javascript:alert(1)" }, { ws_url: "wss://user:secret@host/ws" },
    { ws_url: "ws://insecure.example/ws" }]) {
    assert.throws(() => websocketAddress(config, "https://game.example/"));
  }
});

test("config fetch uses the public base, no-store and cancellation signal", async () => {
  const signal = new AbortController().signal;
  const base = "https://game.example/container-1/game/";
  const fetcher = async (url, options) => {
    assert.equal(url, `${base}game-config.json`);
    assert.equal(options.signal, signal); assert.equal(options.cache, "no-store");
    return { ok: true, json: async () => ({ base_path: "/container-1/game/" }) };
  };
  assert.equal(await loadWebsocketAddress(base, base, signal, fetcher), "wss://game.example/container-1/game/ws");
  await assert.rejects(loadWebsocketAddress(base, base, signal, async () => ({ ok: false })), /설정/);
});
