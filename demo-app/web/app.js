import { loadWebsocketAddress } from "./urls.mjs";
import { GameConnection, loadNickname, normalizeNickname, saveNickname } from "./connection.mjs";
import { MemoryDisplay } from "./telemetry.mjs";

const $ = (id) => document.getElementById(id);
const canvas = $("arena");
const ctx = canvas.getContext("2d");
const mini = $("minimap").getContext("2d");
const palette = ["#c8f76b", "#8acaff", "#ffb888", "#c8a6ff", "#ff92b4", "#6ee7ce"];
let socket = null, myId = null, state = null, joined = false, connecting = false;
const defaultWorld = { width: 2940, height: 1960 };
let width = innerWidth, height = innerHeight;
const camera = { x: defaultWorld.width / 2, y: defaultWorld.height / 2, zoom: 0.8 };
let pointer = null, touch = null, noticeTimer = null;
let devGrowth = false, secretTaps = 0, secretStart = 0;
const keys = new Set(), drawn = new Map();
const memoryDisplay = new MemoryDisplay();
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
let lastRenderTime = 0;
$("open-help").addEventListener("click", () => {
  $("nickname").blur();
  $("help-dialog").showModal();
});
$("close-help").addEventListener("click", () => $("help-dialog").close());
$("mass-trigger").addEventListener("click", () => {
  if (!devGrowth || !canMove()) return;
  const now = performance.now();
  if (secretTaps === 0 || now - secretStart > 2000) { secretTaps = 0; secretStart = now; }
  if (++secretTaps === 5) {
    secretTaps = 0; resetInput(); $("dev-dialog").showModal();
  }
});
$("close-dev").addEventListener("click", () => $("dev-dialog").close());
for (const [id, action] of [["dev-boost", "boost"], ["dev-max", "max"]]) {
  $(id).addEventListener("click", () => {
    if (devGrowth && joined && socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({type: "dev_grow", action}));
    }
  });
}

function clearDevMenu() {
  devGrowth = false; secretTaps = secretStart = 0;
  $("mass-trigger").disabled = true;
  $("dev-dialog").close();
}

function resize() {
  const viewport = window.visualViewport;
  width = Math.round(viewport?.width || document.documentElement.clientWidth);
  height = Math.round(viewport?.height || innerHeight);
  $("app").dataset.short = String(height < 500);
  const root = document.documentElement.style;
  root.setProperty("--app-width", `${width}px`);
  root.setProperty("--app-height", `${height}px`);
  root.setProperty("--view-left", `${viewport?.offsetLeft || 0}px`);
  root.setProperty("--view-top", `${viewport?.offsetTop || 0}px`);
  const dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
addEventListener("resize", resize); resize();
window.visualViewport?.addEventListener("resize", resize);
window.visualViewport?.addEventListener("scroll", resize);

function status(label, mode = "") {
  $("connection").className = `connection ${mode}`;
  $("connection").querySelector("span").textContent = label;
}

function updateTelemetry() {
  const view = memoryDisplay.view(performance.now());
  $("memory-panel").dataset.tone = view.tone;
  $("memory-badge").textContent = view.badge;
  $("memory-headline").hidden = view.percent === null;
  $("memory-headline").textContent = view.percent === null ? "" : `${Math.round(view.percent)}% 사용`;
  $("memory-usage").textContent = view.usage;
  $("memory-limit").textContent = view.limit;
  $("memory-players").textContent = view.players;
  $("memory-per-player").textContent = view.perPlayer;
  $("memory-freshness").textContent = view.freshness;
  $("memory-freshness").hidden = !view.stale || !view.hasSample;
  const known = view.percent !== null;
  $("memory-meter").classList.toggle("unknown", !known);
  $("memory-fill").style.width = `${known ? Math.min(100, view.percent) : 0}%`;
  $("memory-meter").setAttribute("aria-valuetext", `${view.badge} · ${view.usage} / ${view.limit}`);
  if (known) $("memory-meter").setAttribute("aria-valuenow", Math.min(100, view.percent).toFixed(1));
  else $("memory-meter").removeAttribute("aria-valuenow");
  $("result-memory").hidden = joined || !view.hasSample;
  $("result-memory-value").textContent = view.summary;
  $("result-memory-source").textContent = `${view.source} · 현재 값 아님`;
}
setInterval(updateTelemetry, 1000);

async function websocketURL(signal) {
  return loadWebsocketAddress(document.baseURI, location.href, signal);
}

$("nickname").value = loadNickname();
const connection = new GameConnection({
  url: websocketURL,
  online: navigator.onLine,
  onStatus({ phase, hadJoined, code, delay }) {
    socket = null; joined = false;
    memoryDisplay.disconnect(); updateTelemetry();
    connecting = phase !== "failed";
    $("play").disabled = connecting;
    clearDevMenu(); resetInput();
    clearTimeout(noticeTimer); $("notice").hidden = true;
    if (!hadJoined) {
      status(phase === "connecting" ? "서버 연결 중" : "연결 실패", phase === "failed" ? "offline" : "");
      if (phase === "failed") $("form-error").textContent = code === 1013
        ? "지금은 서버에 입장할 수 없어요. 잠시 후 다시 접속해 주세요."
        : "접속하지 못했어요. 네트워크와 게임 서버 설정을 확인해 주세요.";
      return;
    }
    $("player-count").textContent = `마지막 관측 · ${state?.players.length || 0}명`;
    $("back").textContent = phase === "failed" ? "입장 화면으로" : "재접속 중단 · 입장 화면으로";
    if (phase === "failed") {
      status("재접속 중단", "offline");
      showResult("CONNECTION CLOSED", "접속을 확인해 주세요.",
        "서버가 연결을 거부했거나 통신 규칙이 맞지 않아요. 설정을 확인한 뒤 입장 화면에서 다시 접속해 주세요.", false);
    } else {
      const offline = phase === "offline";
      status(offline ? "네트워크 연결 대기" : "자동 재접속 중", "offline");
      const detail = offline ? "인터넷 연결이 돌아오면 다시 접속해요."
        : phase === "waiting" ? `${Math.ceil(delay / 1000)}초 후 다시 접속해요.` : "게임 서버에 다시 연결하고 있어요.";
      showResult("RECONNECTING", "연결이 끊겼어요.",
        `${detail} 연결되면 저장된 개인 상태 복원을 시도해요. 종료 원인은 아직 확인되지 않았어요.`, false);
    }
  },
  onWelcome(data, { reconnected, nickname, socket: ws }) {
    socket = ws; myId = data.id; joined = true; connecting = false; state = null; drawn.clear();
    memoryDisplay.reset(); $("memory-panel").hidden = false; updateTelemetry();
    saveNickname(nickname); $("nickname").value = nickname;
    clearDevMenu(); devGrowth = data.features?.dev_growth === true;
    $("mass-trigger").disabled = !devGrowth;
    $("lobby").hidden = true; $("ranking").hidden = false; $("hud").hidden = false;
    $("minimap-panel").hidden = false;
    $("result").hidden = true; $("play").disabled = false; $("back").textContent = "입장 화면으로";
    $("mass").textContent = "—"; $("shield-note").hidden = true;
    $("leaders").replaceChildren(); $("player-count").textContent = "게임 상태 수신 중";
    document.body.classList.add("playing");
    resetInput(); status("서버 연결됨", "online"); canvas.focus();
    if (reconnected || data.resumed) {
      $("notice").textContent = data.resumed ? "최근 저장한 크기와 위치를 복원했어요." : "다시 연결됐어요. 복구 정보가 없어 새 게임을 시작해요.";
      $("notice").hidden = false;
      noticeTimer = setTimeout(() => { $("notice").hidden = true; }, 4000);
    }
  },
  onState(data) {
    state = data; updateHUD();
    if (memoryDisplay.accept(data.telemetry, performance.now())) updateTelemetry();
  },
});
addEventListener("offline", () => connection.setOnline(false));
addEventListener("online", () => connection.setOnline(true));
// Close the old socket before a page is cached; reconnect on back/forward return.
addEventListener("pagehide", () => connection.setOnline(false));
addEventListener("pageshow", () => connection.setOnline(navigator.onLine));

$("join-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (connecting || joined) return;
  const nickname = normalizeNickname($("nickname").value);
  if (!nickname) {
    $("form-error").textContent = "닉네임은 제어 문자 없이 1~16자로 입력해 주세요."; return;
  }
  $("nickname").value = nickname; $("form-error").textContent = "";
  $("nickname").blur();
  connection.start(nickname);
});

function showResult(label, title, text, canRespawn) {
  $("dev-dialog").close();
  $("result-label").textContent = label; $("result-title").textContent = title;
  $("reconnect-notice").hidden = label !== "RECONNECTING";
  $("result-text").textContent = text; $("respawn").hidden = !canRespawn;
  $("result").hidden = false;
}

function updateHUD() {
  const me = state.players.find((player) => player.id === myId);
  if (!me) return;
  $("mass").textContent = me.mass.toLocaleString();
  $("dev-mass").textContent = me.mass.toLocaleString();
  $("player-count").textContent = `${state.players.length}명 연결됨`;
  const note = me.shield ? "보호 중" : me.cells.length > 1
    ? `${me.cells.length}조각 · ${me.merge_in > 0 ? `합체까지 ${Math.ceil(me.merge_in)}초` : "합체 중"}` : "";
  $("shield-note").textContent = note;
  $("shield-note").hidden = !note;
  $("shield-note").parentElement.classList.toggle("no-status", !note);
  $("leaders").replaceChildren(...state.leaderboard.map((player, index) => {
    const li = document.createElement("li");
    li.className = player.id === myId ? "me" : "";
    const rank = document.createElement("span"); rank.className = "place"; rank.textContent = `0${index + 1}`;
    const name = document.createElement("span"); name.className = "name"; name.textContent = player.name;
    const score = document.createElement("strong"); score.textContent = player.mass.toLocaleString();
    li.append(rank, name, score); return li;
  }));
  if (!me.alive) {
    resetInput();
    showResult("THE CIRCLE OF LIFE", "다시, 작은 시작.", `${me.eaten_by} 세포에게 흡수됐어요. 작아져도 괜찮아. 다시 자라면 돼.`, true);
  } else {
    $("result").hidden = true;
  }
}

$("respawn").addEventListener("click", () => {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "respawn" }));
});
$("back").addEventListener("click", () => {
  connection.stop(); socket = null;
  clearTimeout(noticeTimer); $("notice").hidden = true;
  joined = connecting = false; state = null; myId = null; drawn.clear(); resetInput();
  memoryDisplay.reset(); $("memory-panel").hidden = true; $("result-memory").hidden = true;
  clearDevMenu();
  $("lobby").hidden = false; $("ranking").hidden = true; $("hud").hidden = true;
  $("minimap-panel").hidden = true;
  $("result").hidden = true; $("play").disabled = false; $("back").textContent = "입장 화면으로";
  document.body.classList.remove("playing"); status("입장 대기"); $("nickname").focus();
});

function resetInput() { pointer = touch = null; keys.clear(); $("joystick").hidden = true; }
function canMove() { return joined && $("result").hidden && !$("dev-dialog").open; }
const movementKeys = new Set(["arrowup", "arrowdown", "arrowleft", "arrowright", "w", "a", "s", "d"]);
addEventListener("keydown", (event) => {
  if (!canMove() || !movementKeys.has(event.key.toLowerCase())) return;
  event.preventDefault(); keys.add(event.key.toLowerCase());
});
addEventListener("keyup", (event) => keys.delete(event.key.toLowerCase()));
addEventListener("blur", resetInput);
document.addEventListener("visibilitychange", () => { if (document.hidden) resetInput(); });
canvas.addEventListener("pointerdown", (event) => {
  if (!canMove()) return;
  if (event.pointerType !== "mouse") {
    if (touch) return;
    canvas.setPointerCapture(event.pointerId);
    const bounds = canvas.getBoundingClientRect();
    touch = { id: event.pointerId, x: event.clientX, y: event.clientY, dx: 0, dy: 0 };
    $("joystick").style.left = `${Math.max(55, Math.min(width - 55, event.clientX - bounds.left))}px`;
    $("joystick").style.top = `${Math.max(55, Math.min(height - 55, event.clientY - bounds.top))}px`;
    $("joystick").hidden = false; $("stick").style.transform = "translate(0,0)";
  } else { pointer = { x: event.clientX, y: event.clientY }; }
});
canvas.addEventListener("pointermove", (event) => {
  if (!canMove()) return;
  if (event.pointerType === "mouse") { pointer = { x: event.clientX, y: event.clientY }; }
  else if (touch?.id === event.pointerId) {
    touch.dx = event.clientX - touch.x; touch.dy = event.clientY - touch.y;
    const length = Math.max(1, Math.hypot(touch.dx, touch.dy) / 35);
    $("stick").style.transform = `translate(${touch.dx / length}px,${touch.dy / length}px)`;
  }
});
function release(event) { if (touch?.id === event.pointerId) resetInput(); }
canvas.addEventListener("pointerup", release); canvas.addEventListener("pointercancel", release);
canvas.addEventListener("lostpointercapture", release);
canvas.addEventListener("pointerleave", () => { pointer = null; });

setInterval(() => {
  if (!joined || socket?.readyState !== WebSocket.OPEN || socket.bufferedAmount > 4096) return;
  let dx = 0, dy = 0;
  if (canMove() && !document.hidden) {
    if (keys.size) {
      dx = Number(keys.has("d") || keys.has("arrowright")) - Number(keys.has("a") || keys.has("arrowleft"));
      dy = Number(keys.has("s") || keys.has("arrowdown")) - Number(keys.has("w") || keys.has("arrowup"));
    } else if (touch) { dx = touch.dx / 45; dy = touch.dy / 45; }
    else if (pointer) {
      const bounds = canvas.getBoundingClientRect();
      dx = (pointer.x - bounds.left - width / 2) / 120;
      dy = (pointer.y - bounds.top - height / 2) / 120;
    }
  }
  const length = Math.max(1, Math.hypot(dx, dy));
  socket.send(JSON.stringify({ type: "input", dx: dx / length, dy: dy / length }));
}, 50);

function circle(x, y, radius, fill) {
  ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill();
}

function drawHazard(hazard, seconds) {
  const rotation = seconds * (hazard.id % 2 ? -1 : 1) * (12 / hazard.radius);
  ctx.beginPath();
  for (let i = 0; i < 48; i++) {
    const angle = i * Math.PI / 24 + rotation;
    const radius = hazard.radius * (i % 2 ? 0.83 : 1);
    const x = hazard.x + Math.cos(angle) * radius;
    const y = hazard.y + Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath(); ctx.fillStyle = "#377f69"; ctx.fill();
  ctx.strokeStyle = "#81dfb0"; ctx.lineWidth = 2; ctx.stroke();
  circle(hazard.x, hazard.y, hazard.radius * 0.42, "#245f51");
  ctx.beginPath();
  for (let i = 0; i < 3; i++) {
    const angle = rotation + i * Math.PI * 2 / 3;
    ctx.moveTo(hazard.x + Math.cos(angle) * hazard.radius * 0.2,
      hazard.y + Math.sin(angle) * hazard.radius * 0.2);
    ctx.lineTo(hazard.x + Math.cos(angle) * hazard.radius * 0.61,
      hazard.y + Math.sin(angle) * hazard.radius * 0.61);
  }
  ctx.strokeStyle = "#92e3b977"; ctx.lineWidth = 3; ctx.stroke();
}

function jellyPath(x, y, radius, phase, seconds, vx = 0, vy = 0) {
  const direction = Math.atan2(vy, vx);
  const stretch = Math.min(0.035, Math.hypot(vx, vy) * 0.0004);
  const points = Array.from({length: 28}, (_, i) => {
    const angle = i / 28 * Math.PI * 2;
    const wobble = reducedMotion ? 0 : 0.035 * Math.sin(angle * 3 + seconds * 2.2 + phase)
      + 0.018 * Math.sin(angle * 5 - seconds * 3.1 + phase);
    const r = radius * (1 + wobble + stretch * Math.cos(2 * (angle - direction)));
    return {x: x + Math.cos(angle) * r, y: y + Math.sin(angle) * r};
  });
  ctx.beginPath();
  const first = points[0], last = points.at(-1);
  ctx.moveTo((last.x + first.x) / 2, (last.y + first.y) / 2);
  points.forEach((point, i) => {
    const next = points[(i + 1) % points.length];
    ctx.quadraticCurveTo(point.x, point.y, (point.x + next.x) / 2, (point.y + next.y) / 2);
  });
  ctx.closePath();
}

function drawMinimap(world, players) {
  const sx = 360 / world.width, sy = 240 / world.height;
  mini.fillStyle = "#111c16"; mini.fillRect(0, 0, 360, 240);
  for (const hazard of state?.hazards || []) {
    const radiusX = Math.max(3, hazard.radius * sx);
    const radiusY = Math.max(3, hazard.radius * sy);
    mini.fillStyle = "#498b70";
    mini.fillRect(hazard.x * sx - radiusX, hazard.y * sy - radiusY, 2 * radiusX, 2 * radiusY);
  }
  for (const food of state?.food || []) {
    if (food.kind === "normal") continue;
    const size = food.kind === "ultra" ? 7 : 4;
    mini.fillStyle = food.kind === "ultra" ? "#ff9fe5" : "#ffd568";
    mini.fillRect(food.x * sx - size / 2, food.y * sy - size / 2, size, size);
  }
  const left = Math.max(0, camera.x - width / camera.zoom / 2);
  const top = Math.max(0, camera.y - height / camera.zoom / 2);
  const right = Math.min(world.width, camera.x + width / camera.zoom / 2);
  const bottom = Math.min(world.height, camera.y + height / camera.zoom / 2);
  mini.fillStyle = "#ffffff08"; mini.strokeStyle = "#ffffff66"; mini.lineWidth = 2;
  mini.fillRect(left * sx, top * sy, (right - left) * sx, (bottom - top) * sy);
  mini.strokeRect(left * sx, top * sy, (right - left) * sx, (bottom - top) * sy);
  for (const player of players) {
    for (const cell of player.cells) {
      mini.beginPath(); mini.arc(cell.x * sx, cell.y * sy, player.id === myId ? 6 : 4, 0, Math.PI * 2);
      mini.fillStyle = player.id === myId ? "#c8f76b" : "#f4f2e9aa"; mini.fill();
      if (player.id === myId) { mini.strokeStyle = "#ffffff"; mini.lineWidth = 2; mini.stroke(); }
    }
  }
}

function render(timestamp = 0) {
  const dt = lastRenderTime ? Math.max(0.001, Math.min(0.05, (timestamp - lastRenderTime) / 1000)) : 1 / 60;
  lastRenderTime = timestamp;
  const seconds = reducedMotion ? 0 : timestamp / 1000;
  ctx.clearRect(0, 0, width, height); ctx.fillStyle = "#111815"; ctx.fillRect(0, 0, width, height);
  const players = state?.players || [];
  const me = players.find((player) => player.id === myId);
  const factor = 1 - Math.exp(-dt / 0.07);
  const cells = players.flatMap((player) => player.cells.map((cell) => ({...cell, player})));
  const liveIds = new Set(cells.map((cell) => cell.id));
  for (const cell of cells) {
    const origin = cell.origin_id && drawn.get(cell.origin_id);
    const previous = drawn.get(cell.id) || {
      x: origin?.x ?? cell.x, y: origin?.y ?? cell.y,
      radius: origin ? Math.min(origin.radius, cell.radius) * 0.65 : cell.radius,
      alpha: origin && !reducedMotion ? 0.4 : 1,
    };
    const oldX = previous.x, oldY = previous.y;
    for (const key of ["x", "y", "radius"]) previous[key] += (cell[key] - previous[key]) * factor;
    previous.vx = (previous.x - oldX) / dt; previous.vy = (previous.y - oldY) / dt;
    previous.alpha += (1 - previous.alpha) * factor;
    drawn.set(cell.id, previous);
  }
  for (const id of drawn.keys()) if (!liveIds.has(id)) drawn.delete(id);
  const mine = me?.cells || [];
  const spanX = mine.length ? Math.max(...mine.map((c) => c.x + c.radius)) - Math.min(...mine.map((c) => c.x - c.radius)) : 40;
  const spanY = mine.length ? Math.max(...mine.map((c) => c.y + c.radius)) - Math.min(...mine.map((c) => c.y - c.radius)) : 40;
  const targetZoom = Math.min((width < 600 ? 0.9 : 1) / Math.max(1, (me?.radius || 20) / 65),
    width * 0.7 / Math.max(1, spanX), height * 0.6 / Math.max(1, spanY));
  const zoomFactor = 1 - Math.exp(-dt / 0.25);
  const followFactor = 1 - Math.exp(-dt / 0.10);
  camera.zoom += (targetZoom - camera.zoom) * zoomFactor;
  const world = state?.world || defaultWorld;
  camera.x += ((me?.alive ? me.x : world.width / 2) - camera.x) * followFactor;
  camera.y += ((me?.alive ? me.y : world.height / 2) - camera.y) * followFactor;
  ctx.save(); ctx.translate(width / 2, height / 2); ctx.scale(camera.zoom, camera.zoom); ctx.translate(-camera.x, -camera.y);
  ctx.fillStyle = "#152019"; ctx.fillRect(0, 0, world.width, world.height);
  ctx.strokeStyle = "#ffffff07"; ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= world.width; x += 60) { ctx.moveTo(x, 0); ctx.lineTo(x, world.height); }
  for (let y = 0; y <= world.height; y += 60) { ctx.moveTo(0, y); ctx.lineTo(world.width, y); }
  ctx.stroke(); ctx.strokeStyle = "#c8f76b33"; ctx.lineWidth = 3; ctx.strokeRect(0, 0, world.width, world.height);
  for (const food of state?.food || []) {
    if (food.kind === "super" || food.kind === "ultra") {
      const ultra = food.kind === "ultra";
      circle(food.x, food.y, ultra ? 23 : 14, ultra ? "#ff9fe525" : "#ffd56820");
      circle(food.x, food.y, ultra ? 12 : 8, ultra ? "#ff9fe5" : "#ffd568");
      ctx.fillStyle = ultra ? "#65315a" : "#604419"; ctx.font = `bold ${ultra ? 17 : 12}px system-ui`; ctx.textAlign = "center";
      ctx.textBaseline = "middle"; ctx.fillText(ultra ? "✧" : "✦", food.x, food.y);
    } else circle(food.x, food.y, 4, palette[food.color]);
  }
  for (const cell of cells.sort((a, b) => a.mass - b.mass)) {
    const player = cell.player;
    const { x, y, radius, vx, vy } = drawn.get(cell.id);
    ctx.globalAlpha = drawn.get(cell.id).alpha;
    const phase = (parseInt(cell.id.slice(0, 6), 16) || 0) % 100;
    const fill = ctx.createRadialGradient(x - radius * 0.3, y - radius * 0.35, 0, x, y, radius);
    fill.addColorStop(0, "#f5ffdd"); fill.addColorStop(0.4, player.color);
    fill.addColorStop(0.88, `${player.color}b0`); fill.addColorStop(1, `${player.color}ee`);
    jellyPath(x, y, radius, phase, seconds, vx, vy);
    ctx.fillStyle = fill; ctx.fill();
    ctx.strokeStyle = `${player.color}dd`; ctx.lineWidth = Math.max(1, radius * 0.035); ctx.stroke();
    const nucleusX = x + Math.sin(seconds * 1.1 + phase) * radius * 0.1;
    const nucleusY = y + Math.cos(seconds * 0.9 + phase) * radius * 0.1;
    jellyPath(nucleusX, nucleusY, radius * 0.34, phase + 2, seconds * 0.7);
    ctx.fillStyle = "#19361e16"; ctx.fill();
    ctx.beginPath(); ctx.ellipse(x - radius * 0.3, y - radius * 0.4, radius * 0.23, radius * 0.1, -0.65, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff50"; ctx.fill();
    if (player.shield || player.id === myId) {
      ctx.beginPath(); ctx.arc(x, y, radius + 5, 0, Math.PI * 2);
      ctx.strokeStyle = player.shield ? "#ffffff99" : "#ffffff44";
      ctx.lineWidth = 1.5; ctx.setLineDash(player.shield ? [5, 5] : []); ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = `600 ${Math.max(10, Math.min(22, radius * 0.5))}px system-ui`;
    ctx.fillStyle = "#132019"; ctx.fillText(player.name, x, y, radius * 1.7);
    if (player.id === myId) {
      ctx.font = "9px system-ui"; ctx.fillStyle = "#d9e8d9"; ctx.fillText("YOU", x, y - radius - 16);
    }
    ctx.globalAlpha = 1;
  }
  // Landmarks are foreground objects: smaller cells can hide underneath them.
  for (const hazard of state?.hazards || []) drawHazard(hazard, seconds);
  ctx.restore();
  if (state) drawMinimap(world, players);
  requestAnimationFrame(render);
}
requestAnimationFrame(render);
