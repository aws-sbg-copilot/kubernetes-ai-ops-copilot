const NICKNAME_KEY = "cellverse.nickname";
const FATAL_CODES = new Set([1002, 1003, 1007, 1008, 1009]);

export function normalizeNickname(value) {
  if (typeof value !== "string") return "";
  const name = value.normalize("NFC").trim();
  return name && [...name].length <= 16 && !/\p{C}/u.test(name) ? name : "";
}

export function loadNickname(storage = () => globalThis.localStorage) {
  try { return normalizeNickname(storage().getItem(NICKNAME_KEY)); } catch { return ""; }
}

export function saveNickname(name, storage = () => globalThis.localStorage) {
  const normalized = normalizeNickname(name);
  if (!normalized) return;
  try { storage().setItem(NICKNAME_KEY, normalized); } catch { /* Storage is optional. */ }
}

// One active attempt owns its socket, timeout and config request. Stale callbacks
// cannot join again after leaving the game or starting a different session.
export class GameConnection {
  constructor({ url, onStatus, onWelcome, onState, online = true,
    Socket = globalThis.WebSocket,
    setTimer = (callback, delay) => globalThis.setTimeout(callback, delay),
    clearTimer = (id) => globalThis.clearTimeout(id),
    random = Math.random }) {
    Object.assign(this, { url, onStatus, onWelcome, onState, online, Socket, setTimer, clearTimer, random });
    this.active = false;
    this.hadJoined = false;
    this.attempt = null;
    this.retryTimer = null;
    this.retryCount = 0;
    this.socket = null;
  }

  start(nickname) {
    this.stop();
    this.nickname = nickname;
    this.active = true;
    this.hadJoined = false;
    this.retryCount = 0;
    void this.connect();
  }

  stop() {
    this.active = false;
    this.clearTimer(this.retryTimer);
    this.retryTimer = null;
    this.cancelAttempt();
  }

  cancelAttempt() {
    const old = this.attempt;
    this.attempt = null;
    this.socket = null;
    if (!old) return;
    this.clearTimer(old.timer);
    old.controller.abort();
    old.socket?.close();
  }

  setOnline(online) {
    this.online = online;
    if (!this.active) return;
    if (!online) {
      this.clearTimer(this.retryTimer);
      this.retryTimer = null;
      this.cancelAttempt();
      if (!this.hadJoined) this.active = false;
      this.notify(this.hadJoined ? "offline" : "failed");
    } else if (!this.attempt) {
      this.clearTimer(this.retryTimer);
      this.retryTimer = null;
      void this.connect();
    }
  }

  notify(phase, details = {}) {
    this.onStatus({ phase, hadJoined: this.hadJoined, ...details });
  }

  async connect() {
    if (!this.active || this.attempt) return;
    if (!this.online) { this.setOnline(false); return; }
    const attempt = { controller: new AbortController(), socket: null, welcomed: false };
    this.attempt = attempt;
    this.notify(this.hadJoined ? "reconnecting" : "connecting");
    // Include config fetch and WebSocket handshake in the same deadline.
    attempt.timer = this.setTimer(() => this.fail(attempt), 10000);
    try {
      const address = await this.url(attempt.controller.signal);
      if (this.attempt !== attempt) return;
      const ws = new this.Socket(address);
      attempt.socket = this.socket = ws;
      ws.addEventListener("open", () => {
        if (this.attempt !== attempt) return;
        ws.send(JSON.stringify({ type: "join", nickname: this.nickname }));
      });
      ws.addEventListener("message", (event) => {
        if (this.attempt !== attempt) return;
        let data;
        try { data = JSON.parse(event.data); } catch { this.fail(attempt, 1002); return; }
        if (!data || typeof data !== "object") { this.fail(attempt, 1002); return; }
        if (data.type === "welcome") {
          if (attempt.welcomed || data.protocol !== 2 || typeof data.id !== "string") {
            this.fail(attempt, 1002); return;
          }
          this.clearTimer(attempt.timer);
          const reconnected = this.hadJoined;
          attempt.welcomed = this.hadJoined = true;
          this.retryCount = 0;
          this.onWelcome(data, { reconnected, nickname: this.nickname, socket: ws });
        } else if (data.type === "state" && attempt.welcomed) {
          this.onState(data);
        }
      });
      ws.addEventListener("close", (event) => this.fail(attempt, event.code));
      // Browser transport errors are followed by close, which supplies its code.
      ws.addEventListener("error", () => {});
    } catch {
      this.fail(attempt);
    }
  }

  fail(attempt, code = 1006) {
    if (this.attempt !== attempt) return;
    this.cancelAttempt();
    if (!this.hadJoined || FATAL_CODES.has(code)) {
      this.active = false;
      this.notify("failed", { code });
      return;
    }
    if (!this.online) { this.notify("offline"); return; }
    // Jitter spreads audience reconnects; the delay always stays within 1–10 s.
    const base = Math.min(10000, 1000 * 2 ** Math.min(this.retryCount, 4));
    const delay = Math.min(10000, Math.round(base * (1 + this.random() * 0.25)));
    this.retryCount += 1;
    this.notify("waiting", { code, delay });
    this.retryTimer = this.setTimer(() => {
      this.retryTimer = null;
      void this.connect();
    }, delay);
  }
}
