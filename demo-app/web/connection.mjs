const NICKNAME_KEY = "cellverse.nickname";
const RESUME_KEY = "cellverse.personal.v2";
const validState = (value) => value && typeof value === "object" &&
  Array.isArray(value.cells) && value.cells.length <= 8 && JSON.stringify(value).length <= 768;

// Tab-local storage prevents two ordinary tabs from sharing a live player.
// Storage is optional: private mode/quota errors must never prevent gameplay.
export function resumeStore(storage = () => globalThis.sessionStorage) {
  let previous = null;
  return {
    load(address, name) {
      try {
        const raw = storage().getItem(RESUME_KEY);
        if (!raw || raw.length > 2048) return null;
        const saved = JSON.parse(raw);
        return saved.address === address && saved.name === name && validState(saved.state) ? saved.state : null;
      } catch { return null; }
    },
    save(address, name, state) {
      if (!validState(state)) return;
      const raw = JSON.stringify({ address, name, state });
      if (raw === previous) return;
      try { storage().setItem(RESUME_KEY, raw); previous = raw; } catch { /* optional */ }
    },
    clear() { previous = null; try { storage().removeItem(RESUME_KEY); } catch { /* optional */ } },
  };
}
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
    random = Math.random, checkpoints = resumeStore() }) {
    Object.assign(this, { url, onStatus, onWelcome, onState, online, Socket, setTimer, clearTimer, random, checkpoints });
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
    this.resumeRejected = false;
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
        const message = { type: "join", nickname: this.nickname };
        const state = !this.resumeRejected && this.checkpoints.load(address, this.nickname);
        if (state) { message.resume_state = state; attempt.sentResume = true; }
        ws.send(JSON.stringify(message));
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
          attempt.resumeEnabled = data.features?.personal_resume === true;
          if (attempt.resumeEnabled) this.checkpoints.save(address, this.nickname, data.resume_state);
          else this.checkpoints.clear();
          this.onWelcome(data, { reconnected, nickname: this.nickname, socket: ws });
        } else if (data.type === "state" && attempt.welcomed) {
          if (attempt.resumeEnabled) this.checkpoints.save(address, this.nickname, data.resume_state);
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
    // A previous server version may reject the optional join field. Retry once
    // without it. The in-memory flag also bounds retries if storage clear fails.
    if (!attempt.welcomed && attempt.sentResume && !this.resumeRejected && (code === 1008 || code === 1009)) {
      this.resumeRejected = true;
      this.checkpoints.clear();
      void this.connect();
      return;
    }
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
